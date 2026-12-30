using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Microsoft.CodeAnalysis;

namespace Shinobi.Refactorings;

/// <summary>Remove Unused References: the project's restore output (its project.assets.json) to map the compiler's assemblies back to references.</summary>
public sealed record UnusedReferencesRequest([property: JsonPropertyName("assetsPath")] string AssetsPath);

/// <summary>
/// A package or project reference the project file names itself (the assets file's direct dependencies), and what the analysis says of it.
/// </summary>
public sealed record ReferenceVerdict(
    /// <summary>"package" or "project"</summary>
    [property: JsonPropertyName("kind")] string Kind,
    /// <summary>The package id, or the project's name</summary>
    [property: JsonPropertyName("name")] string Name,
    /// <summary>The referenced project file, full path (projects only)</summary>
    [property: JsonPropertyName("path"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Path,
    /// <summary>The code of the project uses it (one of its assemblies, or one it brings in)</summary>
    [property: JsonPropertyName("used")] bool Used,
    /// <summary>
    /// Not used by the code, but it may be needed all the same, so it is offered with Keep: "analyzers" (analyzers or source generators),
    /// "build" (MSBuild props/targets: test SDKs, collectors, runners), "notCompiled" (IncludeAssets without compile: its assemblies never
    /// reach the compiler), "noAssemblies" (run-time, native or content files only), "notAllFrameworks" (a framework of the project
    /// was not analysed); null when it can go
    /// </summary>
    [property: JsonPropertyName("keepReason"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? KeepReason);

public sealed record UnusedReferencesResult(
    [property: JsonPropertyName("references")] IReadOnlyList<ReferenceVerdict> References,
    /// <summary>Compiler errors in the project: a reference whose types do not bind (not restored) would look unused, so the caller refuses</summary>
    [property: JsonPropertyName("compileErrors")] int CompileErrors,
    /// <summary>The frameworks of the assets file, and how many of them the server had loaded (a compilation each)</summary>
    [property: JsonPropertyName("frameworks")] int Frameworks,
    [property: JsonPropertyName("analysedFrameworks")] int AnalysedFrameworks);

/// <summary>
/// Visual Studio's Remove Unused References for the project of the document: which of the package and project references it names
/// its code does not use. The compiler knows which of its assemblies the code bound to (<see cref="Compilation.GetUsedAssemblyReferences"/>);
/// restore's project.assets.json says which assemblies each reference gives the compiler, and what it brings in. One compilation per
/// framework of the project (the server loads a multi-targeted project once per framework); a reference used in any of them is used.
/// </summary>
public sealed class UnusedReferencesHandler : DocumentHandler<UnusedReferencesRequest, UnusedReferencesResult>
{
    public override async Task<UnusedReferencesResult> ExecuteAsync(UnusedReferencesRequest message, Document document, CancellationToken cancellationToken)
    {
        var project = document.Project;
        var file = project.FilePath ?? throw new RefactoringRefusedException($"{project.Name} has no project file.");
        if (!File.Exists(message.AssetsPath))
        {
            throw new RefactoringRefusedException($"{message.AssetsPath} does not exist: restore the project first.");
        }
        var assetsJson = await File.ReadAllTextAsync(message.AssetsPath, cancellationToken).ConfigureAwait(false);
        var solution = project.Solution;
        var same = solution.Projects.Where(p => string.Equals(p.FilePath, file, PathComparison)).ToList();
        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var errors = 0;
        foreach (var each in same)
        {
            var compilation = await each.GetCompilationAsync(cancellationToken).ConfigureAwait(false);
            if (compilation is null)
            {
                continue;
            }
            used.UnionWith(UsedAssemblyNames(compilation));
            errors += compilation.GetDiagnostics(cancellationToken).Count(d => d.Severity == DiagnosticSeverity.Error);
        }
        // The assembly name of each referenced project the server loaded (NuGet's placeholder is named after the project, not the assembly)
        string? AssemblyOf(string projectPath) => solution.Projects.FirstOrDefault(p => string.Equals(p.FilePath, projectPath, PathComparison))?.AssemblyName;
        return UnusedReferenceAnalysis.Analyze(assetsJson, Path.GetDirectoryName(file)!, used, AssemblyOf, same.Count, errors);
    }

    private static StringComparison PathComparison => OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

    /// <summary>The names of the assemblies the code of the compilation binds to (packages, projects, the framework).</summary>
    public static IEnumerable<string> UsedAssemblyNames(Compilation compilation)
    {
        foreach (var reference in compilation.GetUsedAssemblyReferences())
        {
            if (compilation.GetAssemblyOrModuleSymbol(reference) is IAssemblySymbol assembly)
            {
                yield return assembly.Identity.Name;
            }
            if (reference is PortableExecutableReference { FilePath: { } path })
            {
                yield return Path.GetFileNameWithoutExtension(path);
            }
        }
    }
}

/// <summary>The decision itself, on the assets file and the used assembly names (tests give both).</summary>
public static class UnusedReferenceAnalysis
{
    private sealed record Library(string Name, string Type, IReadOnlyList<string> Compile, IReadOnlyList<string> Dependencies, bool Build, bool OtherAssets);

    public static UnusedReferencesResult Analyze(string assetsJson, string projectDirectory, IReadOnlySet<string> usedAssemblies,
        Func<string, string?> assemblyOfProject, int analysedFrameworks, int compileErrors)
    {
        var assets = JsonNode.Parse(assetsJson, documentOptions: new JsonDocumentOptions { AllowTrailingCommas = true })?.AsObject()
            ?? throw new RefactoringRefusedException("project.assets.json is empty.");
        var libraries = assets["libraries"]?.AsObject() ?? [];
        var projectFrameworks = assets["project"]?["frameworks"]?.AsObject() ?? [];
        var groups = assets["projectFileDependencyGroups"]?.AsObject() ?? [];
        // Runtime-specific targets ("net10.0/linux-x64") repeat the framework's
        var targets = (assets["targets"]?.AsObject() ?? []).Where(t => !t.Key.Contains('/')).ToList();

        // The references the project file names, in the order of the first framework that has them; used when any framework uses them
        var direct = new List<(string Name, string Kind, string? Path)>();
        var verdicts = new Dictionary<string, (bool Used, string? Reason)>(StringComparer.OrdinalIgnoreCase);
        var autoReferenced = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (targetKey, targetNode) in targets)
        {
            var target = ReadTarget(targetNode?.AsObject());
            var frameworkKey = FrameworkOf(targetKey, groups, projectFrameworks);
            var dependencies = projectFrameworks[frameworkKey ?? ""]?["dependencies"]?.AsObject();
            var names = (groups[frameworkKey ?? targetKey] ?? groups[targetKey])?.AsArray().Select(n => DependencyName(n?.GetValue<string>())).OfType<string>().ToList() ?? [];

            // The assemblies each reference gives the compiler: its own, and the project's assembly name for project references
            IEnumerable<string> AssembliesOf(Library library)
            {
                foreach (var file in library.Compile)
                {
                    yield return Path.GetFileNameWithoutExtension(file);
                }
                if (library.Type == "project" && ProjectPath(library.Name) is { } path && assemblyOfProject(path) is { } assembly)
                {
                    yield return assembly;
                }
            }
            string? ProjectPath(string name)
            {
                var key = libraries.FirstOrDefault(l => l.Key.StartsWith(name + "/", StringComparison.OrdinalIgnoreCase));
                var relative = key.Value?["msbuildProject"]?.GetValue<string>() ?? key.Value?["path"]?.GetValue<string>();
                return relative is null ? null : Path.GetFullPath(Path.Combine(projectDirectory, relative.Replace('\\', Path.DirectorySeparatorChar)));
            }
            HashSet<string> Closure(Library library)
            {
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var queue = new Queue<string>([library.Name]);
                while (queue.TryDequeue(out var name))
                {
                    if (seen.Add(name) && target.TryGetValue(name, out var next))
                    {
                        foreach (var dependency in next.Dependencies)
                        {
                            queue.Enqueue(dependency);
                        }
                    }
                }
                return seen;
            }
            IEnumerable<string> ClosureAssemblies(Library library) => Closure(library).SelectMany(n => target.TryGetValue(n, out var l) ? AssembliesOf(l) : []);

            var references = names.Where(target.ContainsKey).Select(n => target[n]).ToList();
            // Used by the code itself: one of its own assemblies
            var usedDirectly = references.Where(r => AssembliesOf(r).Any(usedAssemblies.Contains)).ToList();
            // What those bring in is there anyway; what is used beyond that has to come through one of the others
            var covered = usedDirectly.SelectMany(ClosureAssemblies).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var left = usedAssemblies.Where(a => !covered.Contains(a)).ToHashSet(StringComparer.OrdinalIgnoreCase);

            foreach (var reference in references)
            {
                if (!verdicts.ContainsKey(reference.Name))
                {
                    var path = reference.Type == "project" ? ProjectPath(reference.Name) : null;
                    direct.Add((reference.Name, reference.Type, path));
                }
                // An SDK's own reference (NETStandard.Library): not in the project file, nothing to remove
                if (dependencies?[reference.Name]?["autoReferenced"]?.GetValue<bool>() == true)
                {
                    autoReferenced.Add(reference.Name);
                    verdicts[reference.Name] = (true, null);
                    continue;
                }
                var used = usedDirectly.Contains(reference) || ClosureAssemblies(reference).Any(left.Contains);
                var reason = used ? null : KeepReason(reference, libraries, dependencies?[reference.Name]?["include"]?.GetValue<string>());
                verdicts[reference.Name] = verdicts.TryGetValue(reference.Name, out var before)
                    ? (before.Used || used, before.Used || used ? null : before.Reason ?? reason)
                    : (used, reason);
            }
        }
        var allLoaded = analysedFrameworks >= targets.Count;
        var result = direct
            .Where(d => !autoReferenced.Contains(d.Name))
            .Select(d =>
            {
                var (used, reason) = verdicts[d.Name];
                return new ReferenceVerdict(d.Kind, d.Name, d.Path, used, used ? null : allLoaded ? reason : reason ?? "notAllFrameworks");
            })
            .ToList();
        return new UnusedReferencesResult(result, compileErrors, targets.Count, analysedFrameworks);
    }

    /// <summary>Why a reference the code does not use may still be needed; null when nothing says so.</summary>
    private static string? KeepReason(Library library, JsonObject libraries, string? include)
    {
        var files = libraries.FirstOrDefault(l => l.Key.StartsWith(library.Name + "/", StringComparison.OrdinalIgnoreCase)).Value?["files"]?.AsArray()
            .Select(f => f?.GetValue<string>() ?? "") ?? [];
        if (library.Type == "package" && files.Any(f => f.StartsWith("analyzers/", StringComparison.OrdinalIgnoreCase)))
        {
            return "analyzers";
        }
        if (library.Build)
        {
            return "build";
        }
        // IncludeAssets without compile: the compiler never sees its assemblies, so not using them says nothing
        if (include is not null && !include.Split(',', StringSplitOptions.TrimEntries).Any(f => f.Equals("Compile", StringComparison.OrdinalIgnoreCase) || f.Equals("All", StringComparison.OrdinalIgnoreCase)))
        {
            return "notCompiled";
        }
        if (library.Compile.Count == 0 && library.Type == "package" && library.Dependencies.Count == 0)
        {
            return library.OtherAssets ? "noAssemblies" : null;
        }
        return null;
    }

    /// <summary>The library entries of a target by name, without the placeholder `_._` of packages that give the compiler nothing for this framework.</summary>
    private static Dictionary<string, Library> ReadTarget(JsonObject? target)
    {
        var result = new Dictionary<string, Library>(StringComparer.OrdinalIgnoreCase);
        foreach (var (key, node) in target ?? [])
        {
            var slash = key.LastIndexOf('/');
            var name = slash < 0 ? key : key[..slash];
            var entry = node?.AsObject();
            var compile = (entry?["compile"]?.AsObject() ?? []).Select(c => c.Key).Where(f => !f.EndsWith("/_._", StringComparison.Ordinal) && f != "_._").ToList();
            var dependencies = (entry?["dependencies"]?.AsObject() ?? []).Select(d => d.Key).ToList();
            var build = new[] { "build", "buildMultiTargeting", "buildTransitive" }.Any(k => entry?[k]?.AsObject().Any(b => !b.Key.EndsWith("/_._", StringComparison.Ordinal)) == true);
            var other = new[] { "runtime", "native", "runtimeTargets", "contentFiles", "resource" }.Any(k => entry?[k]?.AsObject().Any(b => !b.Key.EndsWith("/_._", StringComparison.Ordinal)) == true);
            result[name] = new Library(name, entry?["type"]?.GetValue<string>() ?? "package", compile, dependencies, build, other);
        }
        return result;
    }

    /// <summary>"Newtonsoft.Json >= 13.0.3" → "Newtonsoft.Json"</summary>
    private static string? DependencyName(string? line) => line?.Split(' ', 2)[0] is { Length: > 0 } name ? name : null;

    /// <summary>
    /// The key of a target's framework in project.frameworks and projectFileDependencyGroups: the target's own key on current SDKs
    /// (the alias, "net10.0"); older ones key the target and the group by the long name (".NETCoreApp,Version=v8.0").
    /// </summary>
    private static string? FrameworkOf(string targetKey, JsonObject groups, JsonObject frameworks)
    {
        if (frameworks.ContainsKey(targetKey))
        {
            return targetKey;
        }
        if (groups.ContainsKey(targetKey))
        {
            // The dependency group has the long name too; the one framework of the project is the one (multi-targeting needs aliases)
            return frameworks.Count == 1 ? frameworks.First().Key : frameworks.FirstOrDefault(f => LongName(f.Key) == targetKey).Key;
        }
        return frameworks.FirstOrDefault(f => LongName(f.Key) == targetKey).Key;
    }

    private static string? LongName(string alias)
    {
        var match = System.Text.RegularExpressions.Regex.Match(alias, @"^net(\d)(\d)(\d)?$");
        if (match.Success)
        {
            return $".NETFramework,Version=v{match.Groups[1].Value}.{match.Groups[2].Value}{(match.Groups[3].Success ? "." + match.Groups[3].Value : "")}";
        }
        match = System.Text.RegularExpressions.Regex.Match(alias, @"^net(?:coreapp)?(\d+\.\d+)$");
        if (match.Success)
        {
            return $".NETCoreApp,Version=v{match.Groups[1].Value}";
        }
        match = System.Text.RegularExpressions.Regex.Match(alias, @"^netstandard(\d+\.\d+)$");
        return match.Success ? $".NETStandard,Version=v{match.Groups[1].Value}" : null;
    }
}
