using System.Runtime.CompilerServices;
using System.Runtime.Loader;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.CodeAnalysis;

namespace Shinobi.Refactorings.Tests;

/// <summary>
/// Generate TypeScript Interface. The fixtures in TypeScript/&lt;scenario&gt;/ are C# types with the TypeScript they must give (expected.ts)
/// and the JSON System.Text.Json really writes for samples of them (samples.json, from the fixture compiled and run here); the unit test (Vitest)
/// typeScriptInterfaces.tsc.test.ts compiles expected.ts with tsc and checks each sample against its type. UPDATE_TYPESCRIPT=1 rewrites both
/// files from the code (look at the diff before committing it).
/// </summary>
public class TypeScriptInterfacesTests
{
    private static string Folder(string scenario, [CallerFilePath] string here = "") => Path.Combine(Path.GetDirectoryName(here)!, "TypeScript", scenario);

    private static bool Update => Environment.GetEnvironmentVariable("UPDATE_TYPESCRIPT") == "1";

    private static async Task<TypeScriptResult> Generate(string source, TypeScriptRequest request)
    {
        var h = new Harness(("Types.cs", source));
        return await TypeScriptInterfaces.GenerateAsync(h.Document("Types.cs"), request, default);
    }

    private static void Same(string path, string actual)
    {
        if (Update)
        {
            File.WriteAllText(path, actual);
        }
        Assert.Equal(Harness.Lf(File.ReadAllText(path)), Harness.Lf(actual));
    }

    [Theory]
    [InlineData("Web")]
    [InlineData("Options")]
    public async Task The_whole_file_gives_the_expected_TypeScript(string scenario)
    {
        var source = File.ReadAllText(Path.Combine(Folder(scenario), "Types.cs"));
        var result = await Generate(source, new TypeScriptRequest(null, null));
        Same(Path.Combine(Folder(scenario), "expected.ts"), result.TypeScript);
    }

    /// <summary>The fixture compiled and run: its samples as its options serialize them (what the TypeScript must describe).</summary>
    [Theory]
    [InlineData("Web")]
    [InlineData("Options")]
    public async Task The_samples_are_what_System_Text_Json_writes(string scenario)
    {
        var source = File.ReadAllText(Path.Combine(Folder(scenario), "Types.cs"));
        var h = new Harness(("Types.cs", source));
        var compilation = (await h.Project.GetCompilationAsync())!;
        using var stream = new MemoryStream();
        var emitted = compilation.Emit(stream);
        Assert.True(emitted.Success, string.Join("\n", emitted.Diagnostics.Where(d => d.Severity == DiagnosticSeverity.Error)));
        var context = new AssemblyLoadContext(scenario, isCollectible: true);
        try
        {
            stream.Position = 0;
            var api = context.LoadFromStream(stream).GetTypes().Single(t => t.Name == "Api");
            var options = (JsonSerializerOptions)api.GetProperty("Options")!.GetValue(null)!;
            var samples = ((System.Collections.IEnumerable)api.GetProperty("Samples")!.GetValue(null)!).Cast<ITuple>().ToList();
            var written = new JsonArray(samples.Select(s => (JsonNode)new JsonObject
            {
                ["type"] = (string)s[0]!,
                ["json"] = JsonNode.Parse(JsonSerializer.Serialize(s[1], s[1]!.GetType(), options)),
            }).ToArray());
            Same(Path.Combine(Folder(scenario), "samples.json"), written.ToJsonString(new JsonSerializerOptions { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }) + "\n");
        }
        finally
        {
            context.Unload();
        }
    }

    [Fact]
    public async Task The_cursor_takes_the_innermost_type_around_it()
    {
        const string source = """
            namespace App;
            public class Outer
            {
                public int A { get; set; }
                public class Inner { public string B { get; set; } = ""; }
            }
            """;
        var inner = Harness.At(source, "class Inner", "Inner");
        Assert.Equal(["Inner"], (await Generate(source, new TypeScriptRequest(inner, inner))).TypeNames);
        var outer = Harness.At(source, "public int A", "A");
        var result = await Generate(source, new TypeScriptRequest(outer, outer));
        Assert.Equal(["Outer"], result.TypeNames);
        // Inner is not used by Outer: not written
        Assert.DoesNotContain("Inner", result.TypeScript);
        Assert.Contains("export interface Outer {\n  A: number;\n}", Harness.Lf(result.TypeScript));
    }

    [Fact]
    public async Task A_selection_takes_the_types_it_touches()
    {
        const string source = """
            namespace App;
            public class First { public int A { get; set; } }
            public class Second { public int B { get; set; } }
            public class Third { public int C { get; set; } }
            """;
        var start = Harness.At(source, "public int A", "A");
        var end = Harness.At(source, "public int B", "B");
        Assert.Equal(["First", "Second"], (await Generate(source, new TypeScriptRequest(start, end))).TypeNames);
    }

    [Fact]
    public async Task Outside_of_a_type_is_refused_with_the_reason()
    {
        const string source = "using System;\nnamespace App;\npublic static class Helpers { public static int Two => 2; }\n";
        var start = new Position(0, 0);
        var refusal = await Assert.ThrowsAsync<RefactoringRefusedException>(() => Generate(source, new TypeScriptRequest(start, start)));
        Assert.Contains("Put the cursor in a class", refusal.Message);
        await Assert.ThrowsAsync<RefactoringRefusedException>(() => Generate(source, new TypeScriptRequest(null, null)));
    }

    [Fact]
    public async Task The_indent_is_the_one_asked_for()
    {
        const string source = "namespace App;\npublic class A { public int B { get; set; } }\n";
        var result = await Generate(source, new TypeScriptRequest(null, null, "\t"));
        Assert.Equal("export interface A {\n\tB: number;\n}\n", Harness.Lf(result.TypeScript));
    }

    [Fact]
    public async Task Types_used_by_an_ASP_NET_Core_project_get_camelCase_names()
    {
        var (workspace, core) = Harness.Projects(
            ("Core", "Dto.cs", "namespace Core;\npublic class Dto { public int ItemCount { get; set; } }\n"),
            ("Web", "Http.cs", "namespace Microsoft.AspNetCore.Http { public abstract class HttpContext { } }\n"));
        var document = workspace.CurrentSolution.GetProject(core)!.Documents.Single();
        var result = await TypeScriptInterfaces.GenerateAsync(document, new TypeScriptRequest(null, null), default);
        Assert.Contains("itemCount: number;", result.TypeScript);
        Assert.Equal(("camelCase", "aspNetCore"), (result.Naming, result.NamingSource));
        // A library nobody's web project uses: the names as they are
        var alone = new Harness(("Dto.cs", "namespace Core;\npublic class Dto { public int ItemCount { get; set; } }\n"));
        var plain = await TypeScriptInterfaces.GenerateAsync(alone.Document("Dto.cs"), new TypeScriptRequest(null, null), default);
        Assert.Contains("ItemCount: number;", plain.TypeScript);
        Assert.Equal(("asIs", "default"), (plain.Naming, plain.NamingSource));
    }

    /// <summary>The naming policies are System.Text.Json's: the same names as its own policies give.</summary>
    [Theory]
    [InlineData("Name")]
    [InlineData("URLValue")]
    [InlineData("IOStream")]
    [InlineData("ID")]
    [InlineData("already")]
    [InlineData("HTMLToPDF2Go")]
    [InlineData("A")]
    [InlineData("Version2Count")]
    [InlineData("with space Inside")]
    [InlineData("snake_Case")]
    public void Naming_policies_match_System_Text_Json(string name)
    {
        Assert.Equal(JsonNamingPolicy.CamelCase.ConvertName(name), TypeScriptInterfaces.Apply(JsonNaming.CamelCase, name));
        Assert.Equal(JsonNamingPolicy.SnakeCaseLower.ConvertName(name), TypeScriptInterfaces.Apply(JsonNaming.SnakeCaseLower, name));
        Assert.Equal(JsonNamingPolicy.SnakeCaseUpper.ConvertName(name), TypeScriptInterfaces.Apply(JsonNaming.SnakeCaseUpper, name));
        Assert.Equal(JsonNamingPolicy.KebabCaseLower.ConvertName(name), TypeScriptInterfaces.Apply(JsonNaming.KebabCaseLower, name));
        Assert.Equal(JsonNamingPolicy.KebabCaseUpper.ConvertName(name), TypeScriptInterfaces.Apply(JsonNaming.KebabCaseUpper, name));
    }

    [Fact]
    public async Task The_handler_answers_through_the_reply()
    {
        var h = new Harness(("Types.cs", "namespace App;\npublic class A { public int B { get; set; } }\n"));
        var reply = await DocumentHandler<TypeScriptRequest, TypeScriptResult>.ReplyAsync(() =>
            new TypeScriptInterfacesHandler().ExecuteAsync(new TypeScriptRequest(null, null), h.Document("Types.cs"), default));
        Assert.Null(reply.Refusal);
        Assert.Equal(["A"], reply.Value!.TypeNames);
    }

    [Fact]
    public async Task A_cursor_outside_every_type_takes_the_whole_file()
    {
        const string source = "using System;\nnamespace App;\npublic class A { public int X { get; set; } }\npublic enum B { One }\n";
        var start = new Position(0, 2);
        Assert.Equal(["A", "B"], (await Generate(source, new TypeScriptRequest(start, start))).TypeNames);
    }

    /// <summary>The example of docs/enhanced-refactorings.md (Generate TypeScript Interface), in an ASP.NET Core project: what the page shows.</summary>
    [Fact]
    public async Task The_example_of_the_documentation()
    {
        const string source = """
            #nullable enable
            using System;
            using System.Collections.Generic;
            using System.Text.Json.Serialization;
            namespace Microsoft.AspNetCore.Http { public abstract class HttpContext { } }
            namespace Api
            {
                public class Customer
                {
                    public Guid Id { get; init; }
                    public required string Name { get; set; }
                    public string? Email { get; set; }
                    public List<Order> Orders { get; set; } = [];
                    [JsonIgnore] public string Password { get; set; } = "";
                }

                public record Order(int Number, decimal Total, DateTime? ShippedAt);
            }
            """;
        var at = Harness.At(source, "public class Customer", "Customer");
        var result = await Generate(source, new TypeScriptRequest(at, at));
        Assert.Equal("""
            export interface Customer {
              readonly id: string;
              name: string;
              email: string | null;
              orders: Order[];
            }

            export interface Order {
              readonly number: number;
              readonly total: number;
              readonly shippedAt: string | null;
            }

            """, Harness.Lf(result.TypeScript));
    }

    [Fact]
    public async Task A_naming_policy_in_the_options_wins_and_is_named()
    {
        var source = File.ReadAllText(Path.Combine(Folder("Options"), "Types.cs"));
        var result = await Generate(source, new TypeScriptRequest(null, null));
        Assert.Equal(("snake_case", "options", "Types.cs"), (result.Naming, result.NamingSource, result.NamingFile));
    }
}
