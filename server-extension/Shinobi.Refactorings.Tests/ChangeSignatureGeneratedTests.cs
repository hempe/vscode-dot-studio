using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace Shinobi.Refactorings.Tests;

/// <summary>
/// A partial method whose implementation part a source generator writes (as [LoggerMessage] does): the generated part follows the
/// declaring part when the generator runs again, so the refactoring changes the declaration and the calls and leaves the generated file alone.
/// </summary>
public class ChangeSignatureGeneratedTests
{
    /// <summary>For every `static partial void Name(...);` of a static partial class: the implementation, with the same parameters.</summary>
    private sealed class PartialImplementations : IIncrementalGenerator
    {
        public void Initialize(IncrementalGeneratorInitializationContext context)
        {
            var methods = context.SyntaxProvider.CreateSyntaxProvider(
                (node, _) => node is MethodDeclarationSyntax m && m.Modifiers.Any(SyntaxKind.PartialKeyword) && m.Body is null && m.ExpressionBody is null,
                (ctx, _) => (MethodDeclarationSyntax)ctx.Node);
            context.RegisterSourceOutput(methods.Collect(), (output, all) =>
            {
                foreach (var group in all.GroupBy(m => ((ClassDeclarationSyntax)m.Parent!).Identifier.Text))
                {
                    var bodies = string.Join("\n", group.Select(m => $"    static partial void {m.Identifier.Text}{m.ParameterList} {{ }}"));
                    output.AddSource($"{group.Key}.g.cs", $"static partial class {group.Key}\n{{\n{bodies}\n}}\n");
                }
            });
        }
    }

    [Fact]
    public async Task A_partial_method_implemented_by_a_source_generator_changes_its_declaration_and_calls()
    {
        var h = new Harness(
            ("Log.cs", """
                static partial class Log
                {
                    static partial void LogStart(int id, string name);
                    public static void Run() => LogStart(1, "x");
                }
                """)).WithGenerator(new PartialImplementations());
        var document = h.Document("Log.cs");
        var text = (await document.GetTextAsync()).ToString();
        Assert.Empty((await h.Project.GetCompilationAsync())!.GetDiagnostics().Where(d => d.Severity == DiagnosticSeverity.Error));
        Assert.Single(await h.Project.GetSourceGeneratedDocumentsAsync());

        var result = await ChangeSignatureEngine.RunAsync(document, new ChangeSignatureRequest(Harness.At(text, "void LogStart(", "LogStart"),
            [new SignatureEdit(1, "name", "string", null, null), new SignatureEdit(0, "id", "int", null, null)]), default);

        Assert.NotNull(result);
        Assert.Null(result!.Errors);
        Assert.True(result.Others is null || result.Others.Count == 0, string.Join(", ", (result.Others ?? []).Select(o => o.Path)));
        var changed = Harness.Lf(Harness.Apply(text, result));
        Assert.Contains("static partial void LogStart(string name, int id);", changed);
        Assert.Contains("LogStart(\"x\", 1)", changed);
        Assert.Empty(await h.ErrorsAfter(document, result));
    }
}
