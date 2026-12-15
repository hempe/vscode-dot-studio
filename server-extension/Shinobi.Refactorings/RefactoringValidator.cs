using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.FindSymbols;
using Microsoft.CodeAnalysis.Text;

namespace Shinobi.Refactorings;

/// <summary>
/// What every refactoring of ours does before its edits are handed out: apply them to a copy of the solution, compile, and
/// compare the errors with those before. An edit that adds errors is not applied (the extension shows them): the Roslyn server's
/// own refactorings can produce code that does not compile, ours must not.
/// </summary>
public static class RefactoringValidator
{
    /// <summary>
    /// The result with the errors the edits would add (none: <c>Errors</c> stays null). The projects the edits touch are compiled, and
    /// <paramref name="alsoCheck"/>: projects without edits that the change can break (a derived class in another project that now has to
    /// implement an abstract member, a call in another project to a member that moved away).
    /// </summary>
    public static async Task<ExtractInterfaceResult> CheckAsync(Document document, ExtractInterfaceResult result, CancellationToken ct, IEnumerable<ProjectId>? alsoCheck = null)
    {
        var errors = (await NewDiagnosticsAsync(document, result, ct, alsoCheck).ConfigureAwait(false)).Added.Select(Describe).ToList();
        return errors.Count == 0 ? result : result with { Errors = errors };
    }

    public static async Task<IReadOnlyList<string>> NewErrorsAsync(Document document, ExtractInterfaceResult result, CancellationToken ct)
        => (await NewDiagnosticsAsync(document, result, ct).ConfigureAwait(false)).Added.Select(Describe).ToList();

    /// <summary>The document with the result applied (in its forked solution) and the errors the result adds to the projects it touches (and <paramref name="alsoCheck"/>).</summary>
    public static async Task<(Document? After, IReadOnlyList<Diagnostic> Added)> NewDiagnosticsAsync(Document document, ExtractInterfaceResult result, CancellationToken ct, IEnumerable<ProjectId>? alsoCheck = null)
    {
        var project = document.Project;
        var original = project.Solution;
        var text = await document.GetTextAsync(ct).ConfigureAwait(false);
        var solution = original.WithDocumentText(document.Id, text.WithChanges(Changes(text, result.Edits)));
        var projects = new HashSet<ProjectId> { project.Id };
        // a file of several projects (a project built for several frameworks, a linked file) is one file: every copy gets the edits
        foreach (var copy in original.Projects.SelectMany(p => p.Documents).Where(d => d.Id != document.Id && string.Equals(d.FilePath, document.FilePath, StringComparison.OrdinalIgnoreCase)))
        {
            var copyText = await copy.GetTextAsync(ct).ConfigureAwait(false);
            solution = solution.WithDocumentText(copy.Id, copyText.WithChanges(Changes(copyText, result.Edits)));
            projects.Add(copy.Project.Id);
        }
        foreach (var other in result.Others ?? [])
        {
            // every document of that path (a file linked into several projects is one file)
            foreach (var target in original.Projects.SelectMany(p => p.Documents).Where(d => string.Equals(d.FilePath, other.Path, StringComparison.OrdinalIgnoreCase)))
            {
                var otherText = await target.GetTextAsync(ct).ConfigureAwait(false);
                solution = solution.WithDocumentText(target.Id, otherText.WithChanges(Changes(otherText, other.Edits)));
                projects.Add(target.Project.Id);
            }
        }
        if (result.NewFilePath is { } path && result.NewFileContent is { } content && project.Documents.All(d => !string.Equals(d.FilePath, path, StringComparison.OrdinalIgnoreCase)))
        {
            solution = solution.AddDocument(DocumentId.CreateNewId(project.Id), Path.GetFileName(path), SourceText.From(content), filePath: path);
        }

        foreach (var id in alsoCheck ?? [])
        {
            if (original.GetProject(id) is not null) { projects.Add(id); }
        }

        var added = new List<Diagnostic>();
        foreach (var id in projects)
        {
            var before = await original.GetProject(id)!.GetCompilationAsync(ct).ConfigureAwait(false);
            var after = await solution.GetProject(id)!.GetCompilationAsync(ct).ConfigureAwait(false);
            if (before is null || after is null) { continue; }
            var known = Errors(before).GroupBy(Key).ToDictionary(g => g.Key, g => g.Count());
            foreach (var diagnostic in Errors(after))
            {
                var key = Key(diagnostic);
                if (known.TryGetValue(key, out var left) && left > 0) { known[key] = left - 1; continue; }
                added.Add(diagnostic);
            }
        }
        return (solution.GetDocument(document.Id), added);
    }

    /// <summary>
    /// The projects with these places in source: every project that has the file (a project built for several frameworks, a linked
    /// file, has one copy per project and each compiles on its own).
    /// </summary>
    public static IReadOnlyList<ProjectId> ProjectsOf(Solution solution, IEnumerable<Location> locations)
    {
        var paths = new HashSet<string>(locations.Where(l => l.IsInSource).Select(l => l.SourceTree!.FilePath).Where(p => !string.IsNullOrEmpty(p)), StringComparer.OrdinalIgnoreCase);
        return paths.Count == 0 ? [] : solution.Projects.Where(p => p.Documents.Any(d => d.FilePath is { } path && paths.Contains(path))).Select(p => p.Id).ToList();
    }

    /// <summary>
    /// The projects a change of <paramref name="type"/>'s members can break: those of the classes derived from it or implementing it (also through
    /// others: a new abstract or interface member has to be implemented by the first class that is not abstract) and those that use <paramref name="removed"/>.
    /// </summary>
    public static async Task<IReadOnlyList<ProjectId>> ProjectsAffectedAsync(Solution solution, INamedTypeSymbol type, IEnumerable<ISymbol> removed, CancellationToken ct)
    {
        var locations = new List<Location>();
        var derivedTypes = type.TypeKind == TypeKind.Interface
            ? await SymbolFinder.FindImplementationsAsync(type, solution, transitive: true, cancellationToken: ct).ConfigureAwait(false)
            : await SymbolFinder.FindDerivedClassesAsync(type, solution, transitive: true, cancellationToken: ct).ConfigureAwait(false);
        foreach (var derived in derivedTypes)
        {
            locations.AddRange(derived.Locations);
        }
        foreach (var symbol in removed)
        {
            foreach (var reference in await SymbolFinder.FindReferencesAsync(symbol, solution, ct).ConfigureAwait(false))
            {
                locations.AddRange(reference.Locations.Select(l => l.Location));
            }
        }
        return ProjectsOf(solution, locations);
    }

    private static List<TextChange> Changes(SourceText text, IEnumerable<TextEdit> edits)
        => edits
            .Select(e => new TextChange(TextSpan.FromBounds(text.Lines[e.StartLine].Start + e.StartCharacter, text.Lines[e.EndLine].Start + e.EndCharacter), e.NewText))
            .OrderBy(c => c.Span.Start)
            .ToList();

    public static string Describe(Diagnostic diagnostic)
    {
        var span = diagnostic.Location.GetLineSpan();
        return $"{Path.GetFileName(span.Path)}({span.StartLinePosition.Line + 1},{span.StartLinePosition.Character + 1}): {diagnostic.Id}: {diagnostic.GetMessage()}";
    }

    private static IEnumerable<Diagnostic> Errors(Compilation compilation)
        => compilation.GetDiagnostics().Where(d => d.Severity == DiagnosticSeverity.Error);

    // positions move with the edits: an error is the same one when it has the same code, message and file
    private static string Key(Diagnostic d) => $"{d.Id}|{Path.GetFileName(d.Location.GetLineSpan().Path)}|{d.GetMessage()}";
}
