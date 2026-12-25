using System.Text.Json.Nodes;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.Text;

namespace Shinobi.Refactorings.Tests;

/// <summary>
/// Remove Unused References. The assets files are restore's of src/__fixtures__/unused-references (trimmed): App uses Newtonsoft.Json and the
/// project Used, not Humanizer.Core and not the project Lib, and has the analyzer package StyleCop.Analyzers; Tests (xunit, test SDK,
/// collector, runner) uses xunit only, not its project reference App.
/// </summary>
public class UnusedReferencesTests
{
    private static readonly string Fixtures = Path.Combine(AppContext.BaseDirectory, "Fixtures", "UnusedReferences");
    private static readonly string ProjectDirectory = Path.Combine(Path.GetTempPath(), "fx", "App");

    private static string Assets(string project) => File.ReadAllText(Path.Combine(Fixtures, project + ".assets.json"));

    private static Dictionary<string, ReferenceVerdict> Analyze(string assets, string[] used, Func<string, string?>? assemblyOf = null, int frameworks = 1)
        => UnusedReferenceAnalysis.Analyze(assets, ProjectDirectory, used.ToHashSet(StringComparer.OrdinalIgnoreCase), assemblyOf ?? (_ => null), frameworks, 0)
            .References.ToDictionary(r => r.Name);

    [Fact]
    public void UsedPackageAndProjectStay_UnusedOnesGo()
    {
        var verdicts = Analyze(Assets("App"), ["System.Runtime", "System.Console", "Newtonsoft.Json", "Used"]);

        Assert.True(verdicts["Newtonsoft.Json"].Used);
        Assert.True(verdicts["Used"].Used);
        Assert.Equal(new ReferenceVerdict("package", "Humanizer.Core", null, false, null), verdicts["Humanizer.Core"]);
        Assert.False(verdicts["Lib"].Used);
        Assert.Null(verdicts["Lib"].KeepReason);
        Assert.Equal("project", verdicts["Lib"].Kind);
        Assert.Equal(Path.GetFullPath(Path.Combine(ProjectDirectory, "..", "Lib", "Lib.csproj")), verdicts["Lib"].Path);
    }

    [Fact]
    public void AnAnalyzerPackageIsKeptWithItsReason()
    {
        var verdicts = Analyze(Assets("App"), ["Newtonsoft.Json"]);

        Assert.False(verdicts["StyleCop.Analyzers"].Used);
        Assert.Equal("analyzers", verdicts["StyleCop.Analyzers"].KeepReason);
    }

    [Fact]
    public void TestSdkCollectorAndRunnerAreKeptForTheBuild_TheTestFrameworkIsUsed()
    {
        var verdicts = Analyze(Assets("Tests"), ["System.Runtime", "xunit.core", "xunit.assert"]);

        // xunit has no assembly of its own: its dependencies' xunit.core.dll and xunit.assert.dll are what the tests bind to
        Assert.True(verdicts["xunit"].Used);
        Assert.Equal("build", verdicts["Microsoft.NET.Test.Sdk"].KeepReason);
        Assert.Equal("build", verdicts["coverlet.collector"].KeepReason);
        Assert.Equal("build", verdicts["xunit.runner.visualstudio"].KeepReason);
        Assert.All(new[] { "Microsoft.NET.Test.Sdk", "coverlet.collector", "xunit.runner.visualstudio" }, name => Assert.False(verdicts[name].Used));
        Assert.False(verdicts["App"].Used);
        Assert.Null(verdicts["App"].KeepReason);
    }

    [Fact]
    public void AReferenceThatBringsInWhatTheCodeUsesIsUsed()
    {
        // The tests use Humanizer, which only comes through the project App: removing App would take it away
        var verdicts = Analyze(Assets("Tests"), ["xunit.core", "Humanizer"]);

        Assert.True(verdicts["App"].Used);
    }

    [Fact]
    public void WhatAUsedReferenceBringsInDoesNotKeepAnother()
    {
        // Newtonsoft.Json comes with the test SDK's test host too; the code uses it, but through App's own reference (App is used)
        var verdicts = Analyze(Assets("Tests"), ["xunit.core", "App", "Newtonsoft.Json"]);

        Assert.True(verdicts["App"].Used);
        Assert.False(verdicts["Microsoft.NET.Test.Sdk"].Used);
    }

    [Fact]
    public void AProjectIsMatchedByItsAssemblyName()
    {
        var lib = Path.GetFullPath(Path.Combine(ProjectDirectory, "..", "Lib", "Lib.csproj"));
        var verdicts = Analyze(Assets("App"), ["Contoso.Lib"], path => path == lib ? "Contoso.Lib" : null);

        Assert.True(verdicts["Lib"].Used);
        Assert.False(verdicts["Used"].Used);
    }

    [Fact]
    public void AFrameworkTheServerDidNotLoadKeepsTheUnusedOnes()
    {
        var verdicts = Analyze(Assets("App"), ["Newtonsoft.Json"], frameworks: 0);

        Assert.Equal("notAllFrameworks", verdicts["Humanizer.Core"].KeepReason);
        Assert.Equal("analyzers", verdicts["StyleCop.Analyzers"].KeepReason);
    }

    [Fact]
    public void IncludeAssetsWithoutCompileKeepsIt()
    {
        var assets = JsonNode.Parse(Assets("App"))!;
        assets["project"]!["frameworks"]!["net10.0"]!["dependencies"]!["Humanizer.Core"]!["include"] = "Runtime, Build";

        Assert.Equal("notCompiled", Analyze(assets.ToJsonString(), [])["Humanizer.Core"].KeepReason);
    }

    [Fact]
    public void AnSdkReferenceIsNotListed()
    {
        var assets = JsonNode.Parse(Assets("App"))!;
        assets["project"]!["frameworks"]!["net10.0"]!["dependencies"]!["Humanizer.Core"]!["autoReferenced"] = true;

        Assert.False(Analyze(assets.ToJsonString(), []).ContainsKey("Humanizer.Core"));
    }

    [Fact]
    public void ARunTimeOnlyPackageIsKept()
    {
        var assets = JsonNode.Parse(Assets("App"))!;
        var humanizer = assets["targets"]!["net10.0"]!["Humanizer.Core/2.14.1"]!.AsObject();
        humanizer.Remove("compile");
        humanizer["native"] = new JsonObject { ["runtimes/linux-x64/native/libe_sqlite3.so"] = new JsonObject() };

        Assert.Equal("noAssemblies", Analyze(assets.ToJsonString(), [])["Humanizer.Core"].KeepReason);
    }

    [Fact]
    public void OlderAssetsFilesKeyTheTargetByItsLongName()
    {
        var assets = JsonNode.Parse(Assets("App"))!.AsObject();
        var targets = assets["targets"]!.AsObject();
        var target = targets["net10.0"]!.DeepClone();
        targets.Remove("net10.0");
        targets[".NETCoreApp,Version=v10.0"] = target;
        var groups = assets["projectFileDependencyGroups"]!.AsObject();
        var group = groups["net10.0"]!.DeepClone();
        groups.Remove("net10.0");
        groups[".NETCoreApp,Version=v10.0"] = group;

        var verdicts = Analyze(assets.ToJsonString(), ["Newtonsoft.Json"]);

        Assert.True(verdicts["Newtonsoft.Json"].Used);
        Assert.False(verdicts["Humanizer.Core"].Used);
        Assert.Equal("analyzers", verdicts["StyleCop.Analyzers"].KeepReason);
    }

    [Fact]
    public async Task TheCompilerSaysWhichAssembliesTheCodeUses()
    {
        var harness = new Harness(("A.cs", "class A { string M() => System.Text.Json.JsonSerializer.Serialize(1); }"));
        var compilation = (await harness.Project.GetCompilationAsync())!;

        var used = UnusedReferencesHandler.UsedAssemblyNames(compilation).ToHashSet();

        Assert.Contains("System.Text.Json", used);
        Assert.DoesNotContain("System.Xml.ReaderWriter", used);
    }

    [Fact]
    public async Task TheHandlerAnalysesTheProjectOfTheDocument()
    {
        var folder = Directory.CreateTempSubdirectory("unused-refs-");
        try
        {
            var projectFile = Path.Combine(folder.FullName, "App", "App.csproj");
            var assetsPath = Path.Combine(folder.FullName, "project.assets.json");
            await File.WriteAllTextAsync(assetsPath, Assets("App"));
            var references = ((string)AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES")!).Split(Path.PathSeparator)
                .Where(p => Path.GetFileName(p) is { } n && (n.StartsWith("System.") || n is "netstandard.dll"))
                .Select(p => (MetadataReference)MetadataReference.CreateFromFile(p)).ToList();
            var workspace = new AdhocWorkspace();
            var project = workspace.AddProject(ProjectInfo.Create(ProjectId.CreateNewId(), VersionStamp.Create(), "App", "App", LanguageNames.CSharp,
                filePath: projectFile, compilationOptions: new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary), metadataReferences: references));
            var document = workspace.AddDocument(project.Id, "A.cs", SourceText.From("class A { }"));

            var result = await new UnusedReferencesHandler().ExecuteAsync(new UnusedReferencesRequest(assetsPath), document, CancellationToken.None);

            Assert.Equal(0, result.CompileErrors);
            Assert.Equal(1, result.AnalysedFrameworks);
            Assert.False(result.References.Single(r => r.Name == "Newtonsoft.Json").Used);
            Assert.Equal("analyzers", result.References.Single(r => r.Name == "StyleCop.Analyzers").KeepReason);
        }
        finally
        {
            folder.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task WithoutAnAssetsFileTheHandlerRefuses()
    {
        var workspace = new AdhocWorkspace();
        var project = workspace.AddProject(ProjectInfo.Create(ProjectId.CreateNewId(), VersionStamp.Create(), "P", "P", LanguageNames.CSharp, filePath: "/nowhere/P.csproj"));
        var document = workspace.AddDocument(project.Id, "A.cs", SourceText.From("class A { }"));

        var reply = await DocumentHandler<UnusedReferencesRequest, UnusedReferencesResult>.ReplyAsync(
            () => new UnusedReferencesHandler().ExecuteAsync(new UnusedReferencesRequest("/nowhere/obj/project.assets.json"), document, CancellationToken.None));

        Assert.NotNull(reply.Refusal);
    }
}
