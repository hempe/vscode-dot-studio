using System.Text;
using System.Text.Json.Serialization;
using System.Xml.Linq;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Text;

namespace Shinobi.Refactorings;

/// <summary>
/// Generate TypeScript Interface: the types in a selection, under the cursor or in the whole file (<see cref="Start"/> null). `Indent` is
/// one level of indentation in the output (the TypeScript editor's).
/// </summary>
public sealed record TypeScriptRequest(
    [property: JsonPropertyName("start")] Position? Start,
    [property: JsonPropertyName("end")] Position? End,
    [property: JsonPropertyName("indent")] string? Indent = null);

/// <summary>
/// The TypeScript, the C# types it was asked for, and the property naming it used and why (the client says it in the user's language):
/// `Naming` camelCase, snake_case... or asIs; `NamingSource` options (a PropertyNamingPolicy in `NamingFile`), aspNetCore, web or default.
/// </summary>
public sealed record TypeScriptResult(
    [property: JsonPropertyName("typeScript")] string TypeScript,
    [property: JsonPropertyName("typeNames")] IReadOnlyList<string> TypeNames,
    [property: JsonPropertyName("naming")] string Naming,
    [property: JsonPropertyName("namingSource")] string NamingSource,
    [property: JsonPropertyName("namingFile")] string? NamingFile = null);

public sealed class TypeScriptInterfacesHandler : DocumentHandler<TypeScriptRequest, TypeScriptResult>
{
    public override Task<TypeScriptResult> ExecuteAsync(TypeScriptRequest message, Document document, CancellationToken cancellationToken)
        => TypeScriptInterfaces.GenerateAsync(document, message, cancellationToken);
}

/// <summary>How a property name is written: as it is (System.Text.Json's default), or by one of JsonNamingPolicy's policies.</summary>
public enum JsonNaming { AsIs, CamelCase, SnakeCaseLower, SnakeCaseUpper, KebabCaseLower, KebabCaseUpper }

/// <summary>When a member is left out of the JSON (JsonIgnoreCondition, the ones that matter for the shape).</summary>
public enum JsonOmit { Never, WhenWritingNull, WhenWritingDefault }

/// <summary>
/// What the serializer of the project (and of the projects that use it, an ASP.NET Core app with its API's types in a library) does with
/// the types: read from its source, as `JsonSerializerOptions` are written there.
/// </summary>
public sealed record JsonSettings(JsonNaming Naming, string NamingSource, string? NamingFile = null, bool EnumsAsStrings = false, JsonNaming EnumNaming = JsonNaming.AsIs, JsonOmit Omit = JsonOmit.Never);

public static class TypeScriptInterfaces
{
    public static async Task<TypeScriptResult> GenerateAsync(Document document, TypeScriptRequest message, CancellationToken cancellationToken)
    {
        var root = await document.GetSyntaxRootAsync(cancellationToken).ConfigureAwait(false) ?? throw new RefactoringRefusedException($"{document.Name} has no syntax tree.");
        var model = await document.GetSemanticModelAsync(cancellationToken).ConfigureAwait(false) ?? throw new RefactoringRefusedException($"{document.Name} has no semantic model.");
        var text = await document.GetTextAsync(cancellationToken).ConfigureAwait(false);
        var declarations = Declarations(root, text, message);
        var types = declarations
            .Select(d => model.GetDeclaredSymbol(d, cancellationToken))
            .OfType<INamedTypeSymbol>()
            .Where(TypeScriptWriter.CanEmit)
            .Distinct<INamedTypeSymbol>(SymbolEqualityComparer.Default)
            .ToList();
        if (types.Count == 0)
        {
            throw new RefactoringRefusedException(message.Start is null
                ? $"{document.Name} declares no class, record, struct, interface or enum to generate TypeScript for."
                : "Put the cursor in a class, record, struct, interface or enum, or select the types, to generate TypeScript for them.");
        }
        var settings = await ReadSettingsAsync(document.Project, cancellationToken).ConfigureAwait(false);
        var writer = new TypeScriptWriter(settings, string.IsNullOrEmpty(message.Indent) ? "  " : message.Indent!);
        return new TypeScriptResult(writer.Write(types), types.Select(t => t.Name).ToList(), Describe(settings.Naming), settings.NamingSource, settings.NamingFile);
    }

    /// <summary>The type declarations asked for: all of the file (also for a cursor outside every type), those in the selection, or the innermost one around the cursor.</summary>
    internal static IReadOnlyList<BaseTypeDeclarationSyntax> Declarations(SyntaxNode root, SourceText text, TypeScriptRequest message)
    {
        var all = root.DescendantNodes().OfType<BaseTypeDeclarationSyntax>().ToList();
        if (message.Start is null)
        {
            return all;
        }
        int Offset(Position p) => text.Lines.GetPosition(new LinePosition(Math.Min(p.Line, text.Lines.Count - 1), p.Character));
        var start = Offset(message.Start);
        var end = message.End is null ? start : Math.Max(start, Offset(message.End));
        if (start == end)
        {
            // Outside every type (the using lines): the whole file
            var around = all.Where(d => d.Span.Contains(start) || d.Span.End == start).OrderBy(d => d.Span.Length).FirstOrDefault();
            return around is null ? all : [around];
        }
        var selection = TextSpan.FromBounds(start, end);
        var touched = all.Where(d => d.Span.OverlapsWith(selection)).ToList();
        // A type around the whole selection only counts when no type inside it is selected: a selection of a nested type is that type
        return touched.Where(d => !(d.Span.Contains(selection) && touched.Any(inner => inner != d && d.Span.Contains(inner.Span)))).ToList();
    }

    /// <summary>
    /// The serializer's settings, as the source of the project and of the projects that reference it writes them: `PropertyNamingPolicy`,
    /// a `JsonStringEnumConverter` added to the options (with its naming policy), `DefaultIgnoreCondition`. Without a naming policy:
    /// camelCase in ASP.NET Core projects and with `JsonSerializerDefaults.Web`, else the names as they are (System.Text.Json's default).
    /// </summary>
    public static async Task<JsonSettings> ReadSettingsAsync(Project project, CancellationToken cancellationToken)
    {
        var solution = project.Solution;
        var projects = new[] { project }.Concat(solution.GetProjectDependencyGraph().GetProjectsThatTransitivelyDependOnThisProject(project.Id)
            .Select(solution.GetProject).OfType<Project>().OrderBy(p => p.Name, StringComparer.Ordinal)).ToList();
        JsonNaming? naming = null;
        string? namingFile = null;
        bool enumsAsStrings = false, web = false, aspNetCore = false;
        var enumNaming = JsonNaming.AsIs;
        JsonOmit? omit = null;
        foreach (var candidate in projects)
        {
            foreach (var document in candidate.Documents)
            {
                var text = (await document.GetTextAsync(cancellationToken).ConfigureAwait(false)).ToString();
                if (!(text.Contains("PropertyNamingPolicy") || text.Contains("JsonStringEnumConverter") || text.Contains("DefaultIgnoreCondition") || text.Contains("JsonSerializerDefaults")))
                {
                    continue;
                }
                var root = await document.GetSyntaxRootAsync(cancellationToken).ConfigureAwait(false);
                if (root is null) { continue; }
                foreach (var node in root.DescendantNodes())
                {
                    switch (node)
                    {
                        case AssignmentExpressionSyntax assignment when NameOf(assignment.Left) == "PropertyNamingPolicy" && naming is null:
                            naming = assignment.Right.IsKind(SyntaxKind.NullLiteralExpression) ? JsonNaming.AsIs : PolicyOf(assignment.Right);
                            namingFile = naming is null ? null : document.Name;
                            break;
                        case AssignmentExpressionSyntax assignment when NameOf(assignment.Left) == "DefaultIgnoreCondition" && omit is null:
                            omit = NameOf(assignment.Right) switch
                            {
                                "WhenWritingNull" => JsonOmit.WhenWritingNull,
                                "WhenWritingDefault" => JsonOmit.WhenWritingDefault,
                                _ => JsonOmit.Never,
                            };
                            break;
                        // A converter in the options (not in an attribute, which is about its own type or property)
                        case BaseObjectCreationExpressionSyntax creation when IsEnumConverter(creation) && creation.FirstAncestorOrSelf<AttributeSyntax>() is null:
                            if (!enumsAsStrings)
                            {
                                enumsAsStrings = true;
                                enumNaming = creation.ArgumentList?.Arguments.FirstOrDefault() is { } first ? PolicyOf(first.Expression) ?? JsonNaming.AsIs : JsonNaming.AsIs;
                            }
                            break;
                        case MemberAccessExpressionSyntax access when access.Name.Identifier.Text == "Web" && NameOf(access.Expression) == "JsonSerializerDefaults":
                            web = true;
                            break;
                    }
                }
            }
            if (!aspNetCore)
            {
                var compilation = await candidate.GetCompilationAsync(cancellationToken).ConfigureAwait(false);
                aspNetCore = compilation?.GetTypeByMetadataName("Microsoft.AspNetCore.Http.HttpContext") is not null;
            }
        }
        var (finalNaming, source) = naming is { } set ? (set, "options")
            : aspNetCore ? (JsonNaming.CamelCase, "aspNetCore")
            : web ? (JsonNaming.CamelCase, "web")
            : (JsonNaming.AsIs, "default");
        return new JsonSettings(finalNaming, source, namingFile, enumsAsStrings, enumNaming, omit ?? JsonOmit.Never);
    }

    private static string Describe(JsonNaming naming) => naming switch
    {
        JsonNaming.AsIs => "asIs",
        JsonNaming.CamelCase => "camelCase",
        JsonNaming.SnakeCaseLower => "snake_case",
        JsonNaming.SnakeCaseUpper => "SNAKE_CASE",
        JsonNaming.KebabCaseLower => "kebab-case",
        _ => "KEBAB-CASE",
    };

    private static string? NameOf(ExpressionSyntax expression) => expression switch
    {
        MemberAccessExpressionSyntax access => access.Name.Identifier.Text,
        IdentifierNameSyntax name => name.Identifier.Text,
        _ => null,
    };

    private static JsonNaming? PolicyOf(ExpressionSyntax expression) => NameOf(expression) switch
    {
        "CamelCase" => JsonNaming.CamelCase,
        "SnakeCaseLower" => JsonNaming.SnakeCaseLower,
        "SnakeCaseUpper" => JsonNaming.SnakeCaseUpper,
        "KebabCaseLower" => JsonNaming.KebabCaseLower,
        "KebabCaseUpper" => JsonNaming.KebabCaseUpper,
        _ => null,
    };

    private static bool IsEnumConverter(BaseObjectCreationExpressionSyntax creation) => creation is ObjectCreationExpressionSyntax { Type: var type }
        && (type is SimpleNameSyntax simple ? simple.Identifier.Text : type is QualifiedNameSyntax qualified ? qualified.Right.Identifier.Text : null) == "JsonStringEnumConverter";

    /// <summary>A name as System.Text.Json's naming policy writes it (the same rules as JsonNamingPolicy.CamelCase, SnakeCaseLower...).</summary>
    public static string Apply(JsonNaming naming, string name) => naming switch
    {
        JsonNaming.AsIs => name,
        JsonNaming.CamelCase => CamelCase(name),
        JsonNaming.SnakeCaseLower => Separated(name, '_', lower: true),
        JsonNaming.SnakeCaseUpper => Separated(name, '_', lower: false),
        JsonNaming.KebabCaseLower => Separated(name, '-', lower: true),
        _ => Separated(name, '-', lower: false),
    };

    private static string CamelCase(string name)
    {
        if (string.IsNullOrEmpty(name) || !char.IsUpper(name[0]))
        {
            return name;
        }
        var chars = name.ToCharArray();
        for (var i = 0; i < chars.Length; i++)
        {
            if (i == 1 && !char.IsUpper(chars[i]))
            {
                break;
            }
            var hasNext = i + 1 < chars.Length;
            // Stop when the next character is a space or a lower case letter: "URLValue" is "urlValue", "ABC Def" "abc Def"
            if (i > 0 && hasNext && !char.IsUpper(chars[i + 1]))
            {
                if (chars[i + 1] == ' ')
                {
                    chars[i] = char.ToLowerInvariant(chars[i]);
                }
                break;
            }
            chars[i] = char.ToLowerInvariant(chars[i]);
        }
        return new string(chars);
    }

    private enum SeparatorState { NotStarted, UppercaseLetter, LowercaseLetterOrDigit, SpaceSeparator }

    private static string Separated(string name, char separator, bool lower)
    {
        var result = new StringBuilder();
        var state = SeparatorState.NotStarted;
        for (var i = 0; i < name.Length; i++)
        {
            var current = name[i];
            switch (char.GetUnicodeCategory(current))
            {
                case System.Globalization.UnicodeCategory.UppercaseLetter:
                    switch (state)
                    {
                        case SeparatorState.LowercaseLetterOrDigit:
                        case SeparatorState.SpaceSeparator:
                            result.Append(separator);
                            break;
                        case SeparatorState.UppercaseLetter when i + 1 < name.Length && char.IsLower(name[i + 1]):
                            result.Append(separator);
                            break;
                    }
                    result.Append(lower ? char.ToLowerInvariant(current) : current);
                    state = SeparatorState.UppercaseLetter;
                    break;
                case System.Globalization.UnicodeCategory.LowercaseLetter:
                case System.Globalization.UnicodeCategory.DecimalDigitNumber:
                    if (state == SeparatorState.SpaceSeparator)
                    {
                        result.Append(separator);
                    }
                    result.Append(lower ? current : char.ToUpperInvariant(current));
                    state = SeparatorState.LowercaseLetterOrDigit;
                    break;
                case System.Globalization.UnicodeCategory.SpaceSeparator:
                    if (state != SeparatorState.NotStarted)
                    {
                        state = SeparatorState.SpaceSeparator;
                    }
                    break;
                default:
                    result.Append(current);
                    state = SeparatorState.NotStarted;
                    break;
            }
        }
        return result.ToString();
    }
}

/// <summary>Writes the TypeScript of types and of every type they use, each once, in the order they were met.</summary>
internal sealed class TypeScriptWriter(JsonSettings settings, string indent)
{
    private readonly Dictionary<INamedTypeSymbol, string> names = new(SymbolEqualityComparer.Default);
    private readonly HashSet<string> taken = new(StringComparer.Ordinal);
    private readonly Queue<INamedTypeSymbol> pending = new();

    /// <summary>Names TypeScript has itself: a C# type of such a name gets another one (a `Record` class would hide Record&lt;K, V&gt;).</summary>
    private static readonly HashSet<string> Reserved = new(StringComparer.Ordinal)
    {
        "Array", "Boolean", "Date", "Error", "Function", "Map", "Number", "Object", "Omit", "Partial", "Pick", "Promise", "Readonly",
        "ReadonlyArray", "Record", "Required", "Set", "String", "Symbol", "any", "boolean", "never", "number", "object", "string", "unknown",
    };

    /// <summary>A type of the solution's source that becomes an interface or enum of its own.</summary>
    public static bool CanEmit(INamedTypeSymbol type) =>
        type.TypeKind is TypeKind.Class or TypeKind.Struct or TypeKind.Interface or TypeKind.Enum
        && !type.IsStatic
        && type.Locations.Any(l => l.IsInSource);

    public string Write(IEnumerable<INamedTypeSymbol> roots)
    {
        foreach (var root in roots)
        {
            NameOf(root);
        }
        var blocks = new List<string>();
        while (pending.Count > 0)
        {
            blocks.Add(Emit(pending.Dequeue()));
        }
        return string.Join("\n", blocks);
    }

    private string NameOf(INamedTypeSymbol type)
    {
        type = type.OriginalDefinition;
        if (names.TryGetValue(type, out var known))
        {
            return known;
        }
        var containers = new List<string>();
        for (var outer = type.ContainingType; outer is not null; outer = outer.ContainingType)
        {
            containers.Insert(0, outer.Name);
        }
        var nameSpace = type.ContainingNamespace is { IsGlobalNamespace: false } ns ? ns.Name : "";
        var candidates = new[] { type.Name, string.Concat(containers) + type.Name, nameSpace + string.Concat(containers) + type.Name }
            .Where(c => !Reserved.Contains(c)).Distinct().ToList();
        var name = candidates.FirstOrDefault(c => !taken.Contains(c));
        if (name is null)
        {
            var stem = candidates.LastOrDefault() ?? type.Name;
            var n = 2;
            while (taken.Contains(stem + n) || Reserved.Contains(stem + n)) { n++; }
            name = stem + n;
        }
        taken.Add(name);
        names[type] = name;
        pending.Enqueue(type);
        return name;
    }

    private string Emit(INamedTypeSymbol type) => type.TypeKind == TypeKind.Enum ? EmitEnum(type) : EmitInterface(type);

    private string EmitEnum(INamedTypeSymbol type)
    {
        var name = names[type];
        var members = type.GetMembers().OfType<IFieldSymbol>().Where(f => f.HasConstantValue).ToList();
        var output = new StringBuilder(Doc(type, ""));
        if (EnumAsStrings(type, out var naming))
        {
            // A [Flags] enum is written "A, B" when several flags are set: any string
            var values = IsFlags(type) ? "string" : members.Count == 0 ? "never" : string.Join(" | ", members.Select(m => Quote(EnumName(m, naming))));
            return output.Append($"export type {name} = {values};\n").ToString();
        }
        output.Append($"export enum {name} {{\n");
        foreach (var member in members)
        {
            output.Append(Doc(member, indent)).Append(indent).Append(PropertyName(member.Name)).Append(" = ").Append(Convert.ToString(member.ConstantValue, System.Globalization.CultureInfo.InvariantCulture)).Append(",\n");
        }
        return output.Append("}\n").ToString();
    }

    private static bool IsFlags(INamedTypeSymbol type) => type.GetAttributes().Any(a => a.AttributeClass?.ToDisplayString() == "System.FlagsAttribute");

    /// <summary>The enum is written as its names: a JsonStringEnumConverter on the enum, or in the options</summary>
    private bool EnumAsStrings(INamedTypeSymbol type, out JsonNaming naming)
    {
        naming = settings.EnumNaming;
        if (HasStringEnumConverter(type.GetAttributes()))
        {
            naming = JsonNaming.AsIs;
            return true;
        }
        return settings.EnumsAsStrings;
    }

    private static bool HasStringEnumConverter(IEnumerable<AttributeData> attributes) => attributes.Any(a =>
        a.AttributeClass?.ToDisplayString() == "System.Text.Json.Serialization.JsonConverterAttribute"
        && a.ConstructorArguments.FirstOrDefault().Value is INamedTypeSymbol converter
        && converter.Name == "JsonStringEnumConverter");

    private static string EnumName(IFieldSymbol member, JsonNaming naming) =>
        Attribute(member, "System.Text.Json.Serialization.JsonStringEnumMemberNameAttribute")?.ConstructorArguments.FirstOrDefault().Value as string
        ?? TypeScriptInterfaces.Apply(naming, member.Name);

    private string EmitInterface(INamedTypeSymbol type)
    {
        var name = names[type];
        var typeParameters = type.TypeParameters.Length > 0 ? "<" + string.Join(", ", type.TypeParameters.Select(p => p.Name)) + ">" : "";
        var bases = new List<string>();
        var inherited = new List<ISymbol>();
        if (type.TypeKind == TypeKind.Interface)
        {
            bases.AddRange(type.Interfaces.Where(CanEmit).Select(i => Reference(i)));
        }
        else
        {
            // The first base of the solution's source is extended; the members of bases between (from a package) are written here
            for (var baseType = type.BaseType; baseType is not null && baseType.SpecialType is not (SpecialType.System_Object or SpecialType.System_ValueType); baseType = baseType.BaseType)
            {
                if (CanEmit(baseType))
                {
                    bases.Add(Reference(baseType));
                    break;
                }
                inherited.AddRange(baseType.GetMembers());
            }
        }
        var output = new StringBuilder(Doc(type, ""));
        output.Append($"export interface {name}{typeParameters}");
        if (bases.Count > 0)
        {
            output.Append(" extends ").Append(string.Join(", ", bases));
        }
        output.Append(" {\n");
        foreach (var member in type.GetMembers().Concat(inherited))
        {
            var line = Member(member, type);
            if (line is not null)
            {
                output.Append(Doc(member, indent)).Append(indent).Append(line).Append('\n');
            }
        }
        return output.Append("}\n").ToString();
    }

    /// <summary>The member's line, or null when the serializer leaves it out.</summary>
    private string? Member(ISymbol member, INamedTypeSymbol owner)
    {
        if (member.IsStatic || member.IsImplicitlyDeclared && member is IFieldSymbol)
        {
            return null;
        }
        var include = Attribute(member, "System.Text.Json.Serialization.JsonIncludeAttribute") is not null;
        ITypeSymbol type;
        bool isReadonly;
        switch (member)
        {
            case IPropertySymbol property when !property.IsIndexer && property.GetMethod is not null && property.ExplicitInterfaceImplementations.IsEmpty:
                if (!(property.DeclaredAccessibility == Accessibility.Public && property.GetMethod.DeclaredAccessibility == Accessibility.Public || include))
                {
                    return null;
                }
                // An override is in the base's interface already
                if (property.IsOverride && owner.TypeKind != TypeKind.Interface)
                {
                    return null;
                }
                type = property.Type;
                isReadonly = property.SetMethod is null || property.SetMethod.IsInitOnly || property.SetMethod.DeclaredAccessibility != Accessibility.Public && !include;
                break;
            case IFieldSymbol field when include && field.DeclaredAccessibility == Accessibility.Public && !field.IsConst:
                type = field.Type;
                isReadonly = field.IsReadOnly;
                break;
            default:
                return null;
        }
        if (Attribute(member, "System.Text.Json.Serialization.JsonExtensionDataAttribute") is not null)
        {
            return "[key: string]: unknown;";
        }
        var omit = settings.Omit;
        if (Attribute(member, "System.Text.Json.Serialization.JsonIgnoreAttribute") is { } ignore)
        {
            var condition = ignore.NamedArguments.FirstOrDefault(a => a.Key == "Condition").Value.Value;
            // JsonIgnoreCondition: Never 0, Always 1, WhenWritingDefault 2, WhenWritingNull 3
            switch (condition)
            {
                case null or 1: return null;
                case 0: omit = JsonOmit.Never; break;
                case 2: omit = JsonOmit.WhenWritingDefault; break;
                case 3: omit = JsonOmit.WhenWritingNull; break;
            }
        }
        var nullable = IsNullable(type);
        // `required` is about reading JSON: such a member is never optional here, unless the serializer leaves it out when it writes it
        var optional = omit == JsonOmit.WhenWritingDefault || omit == JsonOmit.WhenWritingNull && nullable;
        var name = Attribute(member, "System.Text.Json.Serialization.JsonPropertyNameAttribute")?.ConstructorArguments.FirstOrDefault().Value as string
            ?? TypeScriptInterfaces.Apply(settings.Naming, member.Name);
        string tsType;
        // A JsonStringEnumConverter on the property writes this enum's names
        if (Underlying(type) is INamedTypeSymbol { TypeKind: TypeKind.Enum } enumType && HasStringEnumConverter(member.GetAttributes()) && !EnumAsStrings(enumType, out _))
        {
            tsType = IsFlags(enumType) ? "string" : string.Join(" | ", enumType.GetMembers().OfType<IFieldSymbol>().Where(f => f.HasConstantValue).Select(f => Quote(EnumName(f, JsonNaming.AsIs))));
        }
        else
        {
            tsType = Bare(type);
        }
        // Left out when null: present means not null
        if (nullable && !optional)
        {
            tsType = Union(tsType, "null");
        }
        return $"{(isReadonly ? "readonly " : "")}{PropertyName(name)}{(optional ? "?" : "")}: {tsType};";
    }

    private static ITypeSymbol Underlying(ITypeSymbol type) =>
        type is INamedTypeSymbol { OriginalDefinition.SpecialType: SpecialType.System_Nullable_T } nullable ? nullable.TypeArguments[0] : type;

    /// <summary>Null is a value of it: Nullable&lt;T&gt;, or a reference type or type parameter annotated `?` (a nullable context; oblivious is not)</summary>
    private static bool IsNullable(ITypeSymbol type) =>
        type is INamedTypeSymbol { OriginalDefinition.SpecialType: SpecialType.System_Nullable_T }
        || !type.IsValueType && type.NullableAnnotation == NullableAnnotation.Annotated;

    /// <summary>The type with `| null` when null is a value of it</summary>
    private string Full(ITypeSymbol type) => IsNullable(type) ? Union(Bare(type), "null") : Bare(type);

    private static string Union(string type, string other) => type == "unknown" ? type : $"{type} | {other}";

    private static string Array(string element) => element.Contains(' ') ? $"({element})[]" : $"{element}[]";

    /// <summary>The type as System.Text.Json writes it, without null</summary>
    private string Bare(ITypeSymbol type)
    {
        switch (type)
        {
            case ITypeParameterSymbol parameter:
                return parameter.Name;
            case IArrayTypeSymbol array:
                // byte[] is written as Base64
                return array.ElementType.SpecialType == SpecialType.System_Byte && array.Rank == 1 ? "string" : Array(Full(array.ElementType));
            case INamedTypeSymbol named:
                return Named(named);
            default:
                return "unknown";
        }
    }

    private string Named(INamedTypeSymbol type)
    {
        if (type.OriginalDefinition.SpecialType == SpecialType.System_Nullable_T)
        {
            return Bare(type.TypeArguments[0]);
        }
        switch (type.SpecialType)
        {
            case SpecialType.System_String:
            case SpecialType.System_Char:
            case SpecialType.System_DateTime:
                return "string";
            case SpecialType.System_Boolean:
                return "boolean";
            case SpecialType.System_Byte:
            case SpecialType.System_SByte:
            case SpecialType.System_Int16:
            case SpecialType.System_UInt16:
            case SpecialType.System_Int32:
            case SpecialType.System_UInt32:
            case SpecialType.System_Int64:
            case SpecialType.System_UInt64:
            case SpecialType.System_Single:
            case SpecialType.System_Double:
            case SpecialType.System_Decimal:
                return "number";
            case SpecialType.System_Object:
                return "unknown";
        }
        var fullName = type.OriginalDefinition.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat).Replace("global::", "");
        switch (fullName)
        {
            case "System.DateTimeOffset":
            case "System.DateOnly":
            case "System.TimeOnly":
            case "System.TimeSpan":
            case "System.Guid":
            case "System.Uri":
            case "System.Version":
                return "string";
            case "System.Int128":
            case "System.UInt128":
            case "System.Half":
                return "number";
            case "System.Memory<T>":
            case "System.ReadOnlyMemory<T>":
                return type.TypeArguments[0].SpecialType == SpecialType.System_Byte ? "string" : Array(Full(type.TypeArguments[0]));
            case "System.Text.Json.Nodes.JsonObject":
                return "Record<string, unknown>";
            case "System.Text.Json.Nodes.JsonArray":
                return "unknown[]";
        }
        if (fullName.StartsWith("System.Text.Json.", StringComparison.Ordinal))
        {
            return "unknown"; // JsonElement, JsonDocument, JsonNode: any JSON
        }
        if (type.TypeKind == TypeKind.Enum && !CanEmit(type))
        {
            // An enum of a package: its values are numbers, or names when the options say so
            return settings.EnumsAsStrings ? "string" : "number";
        }
        if (CanEmit(type) && !IsCollection(type))
        {
            return Reference(type);
        }
        if (Dictionary(type) is { } dictionary)
        {
            return $"Record<{Key(dictionary.Key)}, {Full(dictionary.Value)}>";
        }
        if (Element(type) is { } element)
        {
            return Array(Full(element));
        }
        if (type.AllInterfaces.Any(i => i.ToDisplayString() == "System.Collections.IEnumerable"))
        {
            return "unknown[]";
        }
        return "unknown";
    }

    /// <summary>A type of the solution's source by its name, with its type arguments</summary>
    private string Reference(INamedTypeSymbol type)
    {
        var name = NameOf(type);
        return type.TypeArguments.Length == 0 ? name : $"{name}<{string.Join(", ", type.TypeArguments.Select(Full))}>";
    }

    /// <summary>Dictionary keys are written as strings; numbers stay numbers for TypeScript's index</summary>
    private static string Key(ITypeSymbol key) => key.SpecialType switch
    {
        SpecialType.System_Byte or SpecialType.System_SByte or SpecialType.System_Int16 or SpecialType.System_UInt16 or SpecialType.System_Int32
            or SpecialType.System_UInt32 or SpecialType.System_Int64 or SpecialType.System_UInt64 or SpecialType.System_Single or SpecialType.System_Double
            or SpecialType.System_Decimal => "number",
        _ => "string",
    };

    private static bool IsCollection(INamedTypeSymbol type) => Element(type) is not null;

    private static (ITypeSymbol Key, ITypeSymbol Value)? Dictionary(INamedTypeSymbol type)
    {
        foreach (var candidate in new[] { type }.Concat(type.AllInterfaces))
        {
            var name = candidate.OriginalDefinition.ToDisplayString();
            if (name is "System.Collections.Generic.IDictionary<TKey, TValue>" or "System.Collections.Generic.IReadOnlyDictionary<TKey, TValue>")
            {
                return (candidate.TypeArguments[0], candidate.TypeArguments[1]);
            }
        }
        return null;
    }

    /// <summary>The element of a collection (IEnumerable&lt;T&gt;, not a string)</summary>
    private static ITypeSymbol? Element(INamedTypeSymbol type)
    {
        if (type.SpecialType == SpecialType.System_String)
        {
            return null;
        }
        return new[] { type }.Concat(type.AllInterfaces)
            .FirstOrDefault(i => i.OriginalDefinition.SpecialType == SpecialType.System_Collections_Generic_IEnumerable_T)?.TypeArguments[0];
    }

    private static AttributeData? Attribute(ISymbol symbol, string name) =>
        symbol.GetAttributes().FirstOrDefault(a => a.AttributeClass?.ToDisplayString() == name);

    private static string PropertyName(string name) =>
        name.Length > 0 && (char.IsLetter(name[0]) || name[0] is '_' or '$') && name.All(c => char.IsLetterOrDigit(c) || c is '_' or '$') ? name : Quote(name);

    private static string Quote(string value) => "'" + value.Replace("\\", "\\\\").Replace("'", "\\'") + "'";

    /// <summary>The summary of the XML documentation as a JSDoc comment</summary>
    private static string Doc(ISymbol symbol, string indent)
    {
        var xml = symbol.GetDocumentationCommentXml();
        if (string.IsNullOrWhiteSpace(xml))
        {
            return "";
        }
        try
        {
            var summary = XElement.Parse(xml).Element("summary");
            if (summary is null)
            {
                return "";
            }
            // <see cref="T:App.User"/> reads as its name
            foreach (var see in summary.Descendants().Where(e => e.Name.LocalName is "see" or "seealso" or "paramref" or "typeparamref").ToList())
            {
                var reference = (string?)see.Attribute("cref") ?? (string?)see.Attribute("name") ?? (string?)see.Attribute("langword") ?? "";
                see.ReplaceWith(reference.Contains(':') ? reference[(reference.IndexOf(':') + 1)..].Split('.').Last() : reference);
            }
            var text = string.Join(" ", summary.Value.Split((char[])['\r', '\n', ' ', '\t'], StringSplitOptions.RemoveEmptyEntries)).Replace("*/", "*\\/");
            return text.Length == 0 ? "" : $"{indent}/** {text} */\n";
        }
        catch (System.Xml.XmlException)
        {
            return "";
        }
    }
}
