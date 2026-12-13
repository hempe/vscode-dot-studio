using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Text;

namespace Shinobi.Refactorings.Tests;

/// <summary>
/// Issue #6: Change Signature on <c>CustomFieldTable&lt;TTable, TTranslation&gt;.TryGetPropertyValue</c> once left that declaration as it was
/// (the interface, the other implementations and the calls changed). The shapes around it: generic classes and interfaces, explicit
/// implementations, partial classes, other and multi-targeted projects, linked files, a method inherited from a generic base, overloads;
/// started from the interface, the class and a call. Every declaration of the method must change, and the solution must compile.
/// </summary>
public class ChangeSignatureGenericFamilyTests
{
    /// <summary>A solution in memory of several projects; a project built for two frameworks is two projects with the same files.</summary>
    private sealed class Workspace
    {
        private static readonly Lazy<IReadOnlyList<MetadataReference>> References = new(() =>
            ((string)AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES")!).Split(Path.PathSeparator)
                .Where(p => Path.GetFileName(p) is { } n && (n.StartsWith("System.") || n is "netstandard.dll" or "mscorlib.dll"))
                .Select(p => (MetadataReference)MetadataReference.CreateFromFile(p)).ToList());

        public AdhocWorkspace Ws { get; } = new();
        private readonly Dictionary<string, string> texts = [];

        public ProjectId Project(string name, (string Path, string Text)[] files, params ProjectId[] references)
        {
            var info = ProjectInfo.Create(ProjectId.CreateNewId(), VersionStamp.Create(), name, name.Split(' ')[0], LanguageNames.CSharp,
                compilationOptions: new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary, nullableContextOptions: NullableContextOptions.Enable),
                parseOptions: new CSharpParseOptions(LanguageVersion.Latest),
                metadataReferences: References.Value,
                projectReferences: references.Select(r => new ProjectReference(r)));
            var project = Ws.AddProject(info);
            foreach (var (path, text) in files)
            {
                texts[path] = text;
                project = project.AddDocument(Path.GetFileName(path), SourceText.From(text), filePath: path).Project;
            }
            Assert.True(Ws.TryApplyChanges(project.Solution));
            return project.Id;
        }

        public Solution Solution => Ws.CurrentSolution;

        public Document Document(ProjectId project, string path) => Solution.GetProject(project)!.Documents.Single(d => d.FilePath == path);

        /// <summary>Runs Change Signature at <paramref name="at"/> in the file; returns the text of every file afterwards.</summary>
        public async Task<(ExtractInterfaceResult Result, Dictionary<string, string> After)> Change(ProjectId project, string path, string at, string name, params SignatureEdit[] edits)
        {
            var document = Document(project, path);
            var result = await ChangeSignatureEngine.RunAsync(document, new ChangeSignatureRequest(Harness.At(texts[path], at, name), edits), default);
            Assert.NotNull(result);
            Assert.True(result!.Errors is null, string.Join("\n", result.Errors ?? []));
            var after = texts.ToDictionary(t => t.Key, t => t.Value);
            after[path] = Harness.Apply(texts[path], result);
            foreach (var other in result.Others ?? [])
            {
                Assert.NotEqual(path, other.Path);
                after[other.Path] = Harness.Apply(texts[other.Path], new ExtractInterfaceResult(other.Edits, null, null));
            }

            // every project compiles with every copy of every file changed
            var solution = Solution;
            foreach (var d in solution.Projects.SelectMany(p => p.Documents).ToList())
            {
                solution = solution.WithDocumentText(d.Id, SourceText.From(after[d.FilePath!]));
            }
            foreach (var p in solution.Projects)
            {
                var errors = (await p.GetCompilationAsync())!.GetDiagnostics().Where(x => x.Severity == DiagnosticSeverity.Error).ToList();
                Assert.True(errors.Count == 0, $"{p.Name}: {string.Join("\n", errors)}");
            }
            return (result, after);
        }
    }

    private static SignatureEdit Keep(int index, string name, string type) => new(index, name, type, null, null);

    /// <summary>The (name, table) order of every declaration of TryGetPropertyValue with three parameters, in every file.</summary>
    private static void AllDeclarationsSwapped(Dictionary<string, string> after, int expected)
    {
        var declarations = after
            .SelectMany(f => CSharpSyntaxTree.ParseText(f.Value).GetRoot().DescendantNodes().OfType<MethodDeclarationSyntax>()
                .Where(m => m.Identifier.Text == "TryGetPropertyValue" && m.ParameterList.Parameters.Count == 3)
                .Select(m => (File: f.Key, Parameters: m.ParameterList.Parameters.Select(p => p.Identifier.Text).ToArray())))
            .ToList();
        Assert.Equal(expected, declarations.Count);
        foreach (var (file, parameters) in declarations)
        {
            Assert.True(parameters is ["name", "table", "value"], $"{file}: TryGetPropertyValue({string.Join(", ", parameters)})");
        }
    }

    private static readonly SignatureEdit[] Swap = [Keep(1, "name", "string"), Keep(0, "table", "TTable"), Keep(2, "value", "object?")];
    private static SignatureEdit[] SwapWith(string tableType) => [Keep(1, "name", "string"), Keep(0, "table", tableType), Keep(2, "value", "object?")];

    private const string Contract = """
        namespace Core;

        public interface ICustomFieldTable<TTable>
        {
            bool TryGetPropertyValue(TTable table, string name, out object? value);
        }
        """;

    private const string Generic = """
        namespace Core;

        public class CustomFieldTable<TTable, TTranslation> : ICustomFieldTable<TTable> where TTranslation : class
        {
            public bool TryGetPropertyValue(TTable table, string name, out object? value) { value = table; return name.Length > 0; }
        }
        """;

    private const string Plain = """
        namespace Core;

        public class PlainTable : ICustomFieldTable<string>
        {
            public bool TryGetPropertyValue(string table, string name, out object? value) { value = table + name; return true; }
        }
        """;

    private const string Use = """
        using Core;

        namespace App;

        public class Row { }
        public class RowText { }
        public class Use
        {
            public bool Go(ICustomFieldTable<Row> contract, CustomFieldTable<Row, RowText> table, PlainTable plain, Row row)
                => contract.TryGetPropertyValue(row, "a", out _) && table.TryGetPropertyValue(row, "b", out var v) && plain.TryGetPropertyValue("x", "c", out _);
        }
        """;

    private static void CallsSwapped(Dictionary<string, string> after, string path)
    {
        var use = Harness.Lf(after[path]);
        Assert.Contains("contract.TryGetPropertyValue(\"a\", row, out _)", use);
        Assert.Contains("table.TryGetPropertyValue(\"b\", row, out var v)", use);
        Assert.Contains("plain.TryGetPropertyValue(\"c\", \"x\", out _)", use);
    }

    public static TheoryData<string> Starts => new() { "interface", "class", "call on the class", "call on the interface", "other implementation" };

    private static Task<(ExtractInterfaceResult, Dictionary<string, string>)> StartAt(Workspace ws, string start, (ProjectId Id, string Path) contract, (ProjectId Id, string Path) generic, (ProjectId Id, string Path) plain, (ProjectId Id, string Path) use)
        => start switch
        {
            "interface" => ws.Change(contract.Id, contract.Path, "bool TryGetPropertyValue(TTable table", "TryGetPropertyValue", SwapWith("TTable")),
            "class" => ws.Change(generic.Id, generic.Path, "public bool TryGetPropertyValue(", "TryGetPropertyValue", Swap),
            "call on the class" => ws.Change(use.Id, use.Path, "table.TryGetPropertyValue(", "TryGetPropertyValue", Swap),
            "call on the interface" => ws.Change(use.Id, use.Path, "contract.TryGetPropertyValue(", "TryGetPropertyValue", Swap),
            "other implementation" => ws.Change(plain.Id, plain.Path, "public bool TryGetPropertyValue(", "TryGetPropertyValue", SwapWith("string")),
            _ => throw new ArgumentException(start),
        };

    [Theory]
    [MemberData(nameof(Starts))]
    public async Task A_generic_class_implementing_a_generic_interface_in_one_project(string start)
    {
        var ws = new Workspace();
        var core = ws.Project("Core", [("/Core/ICustomFieldTable.cs", Contract), ("/Core/CustomFieldTable.cs", Generic), ("/Core/PlainTable.cs", Plain), ("/Core/Use.cs", Use)]);
        var (_, after) = await StartAt(ws, start, (core, "/Core/ICustomFieldTable.cs"), (core, "/Core/CustomFieldTable.cs"), (core, "/Core/PlainTable.cs"), (core, "/Core/Use.cs"));
        AllDeclarationsSwapped(after, 3);
        CallsSwapped(after, "/Core/Use.cs");
    }

    [Theory]
    [MemberData(nameof(Starts))]
    public async Task The_generic_class_in_a_project_that_references_the_interface_and_the_calls_in_a_third(string start)
    {
        var ws = new Workspace();
        var core = ws.Project("Core", [("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain)]);
        var data = ws.Project("Data", [("/Data/CustomFieldTable.cs", Generic)], core);
        var app = ws.Project("App", [("/App/Use.cs", Use)], core, data);
        var (_, after) = await StartAt(ws, start, (core, "/Core/ICustomFieldTable.cs"), (data, "/Data/CustomFieldTable.cs"), (core, "/Core/PlainTable.cs"), (app, "/App/Use.cs"));
        AllDeclarationsSwapped(after, 3);
        CallsSwapped(after, "/App/Use.cs");
    }

    [Theory]
    [MemberData(nameof(Starts))]
    public async Task The_generic_class_in_a_multi_targeted_project(string start)
    {
        var ws = new Workspace();
        var core = ws.Project("Core", [("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain)]);
        var data8 = ws.Project("Data (net8.0)", [("/Data/CustomFieldTable.cs", Generic)], core);
        var data9 = ws.Project("Data (net9.0)", [("/Data/CustomFieldTable.cs", Generic)], core);
        var app = ws.Project("App", [("/App/Use.cs", Use)], core, data9);
        foreach (var data in new[] { data8, data9 })
        {
            var (_, after) = await StartAt(ws, start, (core, "/Core/ICustomFieldTable.cs"), (data, "/Data/CustomFieldTable.cs"), (core, "/Core/PlainTable.cs"), (app, "/App/Use.cs"));
            AllDeclarationsSwapped(after, 3);
            CallsSwapped(after, "/App/Use.cs");
        }
    }

    [Theory]
    [MemberData(nameof(Starts))]
    public async Task The_interface_in_a_multi_targeted_project_and_the_class_in_a_project_that_references_one_framework(string start)
    {
        var ws = new Workspace();
        var core8 = ws.Project("Core (net8.0)", [("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain)]);
        var core9 = ws.Project("Core (net9.0)", [("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain)]);
        var data = ws.Project("Data", [("/Data/CustomFieldTable.cs", Generic)], core9);
        var app = ws.Project("App", [("/App/Use.cs", Use)], core9, data);
        foreach (var core in new[] { core8, core9 })
        {
            var (_, after) = await StartAt(ws, start, (core, "/Core/ICustomFieldTable.cs"), (data, "/Data/CustomFieldTable.cs"), (core, "/Core/PlainTable.cs"), (app, "/App/Use.cs"));
            AllDeclarationsSwapped(after, 3);
            CallsSwapped(after, "/App/Use.cs");
        }
    }

    [Fact]
    public async Task The_methods_that_change_along_list_a_multi_targeted_declaration_once()
    {
        var ws = new Workspace();
        var core8 = ws.Project("Core (net8.0)", [("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain)]);
        ws.Project("Core (net9.0)", [("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain)]);
        var data8 = ws.Project("Data (net8.0)", [("/Data/CustomFieldTable.cs", Generic)], core8);
        ws.Project("Data (net9.0)", [("/Data/CustomFieldTable.cs", Generic)], core8);
        var document = ws.Document(core8, "/Core/ICustomFieldTable.cs");
        var info = await ChangeSignatureEngine.InfoAsync(document, Harness.At(Contract, "bool TryGetPropertyValue(TTable table", "TryGetPropertyValue"), true, default);
        Assert.Equal(["CustomFieldTable.TryGetPropertyValue", "PlainTable.TryGetPropertyValue"], info!.Related.Order().ToArray());
        var fromClass = await ChangeSignatureEngine.InfoAsync(ws.Document(data8, "/Data/CustomFieldTable.cs"), Harness.At(Generic, "public bool TryGetPropertyValue(", "TryGetPropertyValue"), true, default);
        Assert.Equal(["ICustomFieldTable.TryGetPropertyValue", "PlainTable.TryGetPropertyValue"], fromClass!.Related.Order().ToArray());
    }

    [Theory]
    [MemberData(nameof(Starts))]
    public async Task Every_project_multi_targeted(string start)
    {
        var ws = new Workspace();
        var core8 = ws.Project("Core (net8.0)", [("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain)]);
        var core9 = ws.Project("Core (net9.0)", [("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain)]);
        var data8 = ws.Project("Data (net8.0)", [("/Data/CustomFieldTable.cs", Generic)], core8);
        var data9 = ws.Project("Data (net9.0)", [("/Data/CustomFieldTable.cs", Generic)], core9);
        var app8 = ws.Project("App (net8.0)", [("/App/Use.cs", Use)], core8, data8);
        var app9 = ws.Project("App (net9.0)", [("/App/Use.cs", Use)], core9, data9);
        foreach (var (core, data, app) in new[] { (core8, data8, app8), (core9, data9, app9), (core8, data9, app8), (core9, data8, app9) })
        {
            var (_, after) = await StartAt(ws, start, (core, "/Core/ICustomFieldTable.cs"), (data, "/Data/CustomFieldTable.cs"), (core, "/Core/PlainTable.cs"), (app, "/App/Use.cs"));
            AllDeclarationsSwapped(after, 3);
            CallsSwapped(after, "/App/Use.cs");
        }
    }

    [Theory]
    [MemberData(nameof(Starts))]
    public async Task The_class_file_linked_into_a_second_project(string start)
    {
        var ws = new Workspace();
        var core = ws.Project("Core", [("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain)]);
        var data = ws.Project("Data", [("/Data/CustomFieldTable.cs", Generic)], core);
        ws.Project("Data.Legacy", [("/Data/CustomFieldTable.cs", Generic)], core);
        var app = ws.Project("App", [("/App/Use.cs", Use)], core, data);
        var (_, after) = await StartAt(ws, start, (core, "/Core/ICustomFieldTable.cs"), (data, "/Data/CustomFieldTable.cs"), (core, "/Core/PlainTable.cs"), (app, "/App/Use.cs"));
        AllDeclarationsSwapped(after, 3);
        CallsSwapped(after, "/App/Use.cs");
    }

    [Theory]
    [MemberData(nameof(Starts))]
    public async Task A_partial_generic_class_with_the_method_in_another_part(string start)
    {
        var ws = new Workspace();
        var core = ws.Project("Core", [
            ("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain),
            ("/Core/CustomFieldTable.cs", """
                namespace Core;

                public partial class CustomFieldTable<TTable, TTranslation> : ICustomFieldTable<TTable> where TTranslation : class
                {
                    public int Count { get; set; }
                }
                """),
            ("/Core/CustomFieldTable.Values.cs", """
                namespace Core;

                partial class CustomFieldTable<TTable, TTranslation>
                {
                    public bool TryGetPropertyValue(TTable table, string name, out object? value) { value = table; return name.Length > Count; }
                }
                """)]);
        var app = ws.Project("App", [("/App/Use.cs", Use)], core);
        var (_, after) = await StartAt(ws, start, (core, "/Core/ICustomFieldTable.cs"), (core, "/Core/CustomFieldTable.Values.cs"), (core, "/Core/PlainTable.cs"), (app, "/App/Use.cs"));
        AllDeclarationsSwapped(after, 3);
        CallsSwapped(after, "/App/Use.cs");
    }

    [Theory]
    [InlineData("interface")]
    [InlineData("class")]
    [InlineData("call on the interface")]
    public async Task An_explicit_implementation_in_the_generic_class(string start)
    {
        var ws = new Workspace();
        var core = ws.Project("Core", [
            ("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain),
            ("/Core/CustomFieldTable.cs", """
                namespace Core;

                public class CustomFieldTable<TTable, TTranslation> : ICustomFieldTable<TTable> where TTranslation : class
                {
                    bool ICustomFieldTable<TTable>.TryGetPropertyValue(TTable table, string name, out object? value) { value = table; return name.Length > 0; }
                }
                """),
            ("/Core/Use.cs", """
                namespace Core;

                public class Use
                {
                    public bool Go(ICustomFieldTable<int> contract) => contract.TryGetPropertyValue(1, "a", out _);
                }
                """)]);
        var (_, after) = start switch
        {
            "interface" => await ws.Change(core, "/Core/ICustomFieldTable.cs", "bool TryGetPropertyValue(TTable table", "TryGetPropertyValue", SwapWith("TTable")),
            "class" => await ws.Change(core, "/Core/CustomFieldTable.cs", ">.TryGetPropertyValue(", "TryGetPropertyValue", Swap),
            _ => await ws.Change(core, "/Core/Use.cs", "contract.TryGetPropertyValue(", "TryGetPropertyValue", Swap),
        };
        AllDeclarationsSwapped(after, 3);
        Assert.Contains("contract.TryGetPropertyValue(\"a\", 1, out _)", after["/Core/Use.cs"]);
    }

    [Theory]
    [InlineData("interface")]
    [InlineData("base")]
    [InlineData("call")]
    public async Task The_implementation_inherited_from_a_generic_base_class(string start)
    {
        var ws = new Workspace();
        var core = ws.Project("Core", [
            ("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain),
            ("/Core/CustomFieldTableBase.cs", """
                namespace Core;

                public abstract class CustomFieldTableBase<TTable>
                {
                    public bool TryGetPropertyValue(TTable table, string name, out object? value) { value = table; return name.Length > 0; }
                }
                """),
            ("/Core/CustomFieldTable.cs", """
                namespace Core;

                public class CustomFieldTable<TTable, TTranslation> : CustomFieldTableBase<TTable>, ICustomFieldTable<TTable> where TTranslation : class { }
                public sealed class RowTable : CustomFieldTable<int, string> { }
                """),
            ("/Core/Use.cs", """
                namespace Core;

                public class Use
                {
                    public bool Go(RowTable table, ICustomFieldTable<int> contract) => table.TryGetPropertyValue(1, "a", out _) && contract.TryGetPropertyValue(2, "b", out _);
                }
                """)]);
        var (_, after) = start switch
        {
            "interface" => await ws.Change(core, "/Core/ICustomFieldTable.cs", "bool TryGetPropertyValue(TTable table", "TryGetPropertyValue", SwapWith("TTable")),
            "base" => await ws.Change(core, "/Core/CustomFieldTableBase.cs", "public bool TryGetPropertyValue(", "TryGetPropertyValue", Swap),
            _ => await ws.Change(core, "/Core/Use.cs", "table.TryGetPropertyValue(", "TryGetPropertyValue", Swap),
        };
        AllDeclarationsSwapped(after, 3);
        var use = after["/Core/Use.cs"];
        Assert.Contains("table.TryGetPropertyValue(\"a\", 1, out _)", use);
        Assert.Contains("contract.TryGetPropertyValue(\"b\", 2, out _)", use);
    }

    [Theory]
    [InlineData("interface")]
    [InlineData("class")]
    [InlineData("derived")]
    public async Task A_virtual_method_of_the_generic_class_overridden_in_a_closed_derived_class(string start)
    {
        var ws = new Workspace();
        var core = ws.Project("Core", [
            ("/Core/ICustomFieldTable.cs", Contract), ("/Core/PlainTable.cs", Plain),
            ("/Core/CustomFieldTable.cs", """
                namespace Core;

                public abstract class CustomFieldTable<TTable, TTranslation> : ICustomFieldTable<TTable> where TTranslation : class
                {
                    public virtual bool TryGetPropertyValue(TTable table, string name, out object? value) { value = table; return name.Length > 0; }
                }
                """)]);
        var app = ws.Project("App", [("/App/RowTable.cs", """
            using Core;

            namespace App;

            public sealed class RowTable : CustomFieldTable<int, string>
            {
                public override bool TryGetPropertyValue(int table, string name, out object? value) => base.TryGetPropertyValue(table, name, out value);
            }
            """)], core);
        var (_, after) = start switch
        {
            "interface" => await ws.Change(core, "/Core/ICustomFieldTable.cs", "bool TryGetPropertyValue(TTable table", "TryGetPropertyValue", SwapWith("TTable")),
            "class" => await ws.Change(core, "/Core/CustomFieldTable.cs", "public virtual bool TryGetPropertyValue(", "TryGetPropertyValue", Swap),
            _ => await ws.Change(app, "/App/RowTable.cs", "public override bool TryGetPropertyValue(", "TryGetPropertyValue", SwapWith("int")),
        };
        AllDeclarationsSwapped(after, 4);
        Assert.Contains("base.TryGetPropertyValue(name, table, out value)", after["/App/RowTable.cs"]);
    }

    [Theory]
    [InlineData("interface")]
    [InlineData("class")]
    public async Task Overloads_with_another_parameter_count_or_type_parameters_stay(string start)
    {
        var ws = new Workspace();
        var core = ws.Project("Core", [
            ("/Core/ICustomFieldTable.cs", """
                namespace Core;

                public interface ICustomFieldTable<TTable>
                {
                    bool TryGetPropertyValue(TTable table, string name, out object? value);
                    bool TryGetPropertyValue(string name, out object? value);
                    bool TryGetPropertyValue<TValue>(TTable table, string name, out TValue? value);
                }
                """),
            ("/Core/CustomFieldTable.cs", """
                namespace Core;

                public class CustomFieldTable<TTable, TTranslation> : ICustomFieldTable<TTable> where TTranslation : class
                {
                    public bool TryGetPropertyValue(TTable table, string name, out object? value) { value = table; return name.Length > 0; }
                    public bool TryGetPropertyValue(string name, out object? value) { value = name; return true; }
                    public bool TryGetPropertyValue<TValue>(TTable table, string name, out TValue? value) { value = default; return table is not null; }
                }
                """),
            ("/Core/Use.cs", """
                namespace Core;

                public class Use
                {
                    public bool Go(CustomFieldTable<int, string> t) => t.TryGetPropertyValue(1, "a", out _) && t.TryGetPropertyValue("b", out _) && t.TryGetPropertyValue<int>(2, "c", out _);
                }
                """)]);
        var (_, after) = start == "interface"
            ? await ws.Change(core, "/Core/ICustomFieldTable.cs", "bool TryGetPropertyValue(TTable table", "TryGetPropertyValue", SwapWith("TTable"))
            : await ws.Change(core, "/Core/CustomFieldTable.cs", "public bool TryGetPropertyValue(TTable table", "TryGetPropertyValue", Swap);
        var classText = Harness.Lf(after["/Core/CustomFieldTable.cs"]);
        var contract = Harness.Lf(after["/Core/ICustomFieldTable.cs"]);
        Assert.Contains("public bool TryGetPropertyValue(string name, TTable table, out object? value)", classText);
        Assert.Contains("bool TryGetPropertyValue(string name, TTable table, out object? value);", contract);
        Assert.Contains("TryGetPropertyValue<TValue>(TTable table, string name, out TValue? value)", classText);
        Assert.Contains("TryGetPropertyValue<TValue>(TTable table, string name, out TValue? value);", contract);
        Assert.Contains("t.TryGetPropertyValue(\"a\", 1, out _) && t.TryGetPropertyValue(\"b\", out _) && t.TryGetPropertyValue<int>(2, \"c\", out _)", after["/Core/Use.cs"]);
    }
}
