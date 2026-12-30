// Types serialized with options of their own (snake_case names, enums as camelCase strings, null members left out). Generate TypeScript
// Interface on this file must write expected.ts; Api.Samples serialized with Api.Options must be what samples.json holds, and each sample
// must be a value of its TypeScript type (typeScriptInterfaces.tsc.test.ts).
using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Inventory;

#nullable enable
public class Item
{
    public string? Description { get; set; }
    public string Sku { get; set; } = "";
    public Color Color { get; set; }
    public Permissions Permissions { get; set; }
    public Dictionary<int, Record> History { get; set; } = [];
    public Warehouse.Item? Location { get; set; }
    [JsonInclude]
    public int Stock;
    [JsonExtensionData]
    public Dictionary<string, object>? Extra { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public string? Note { get; set; }
    public required string? Owner { get; set; }
}

public enum Color
{
    DarkRed,
    [JsonStringEnumMemberName("sky-blue")]
    SkyBlue,
}

[Flags]
public enum Permissions
{
    None = 0,
    Read = 1,
    Write = 2,
}

/// <summary>A change of the stock (its name is TypeScript's Record: it gets another one).</summary>
public class Record
{
    public int Delta { get; set; }
}

public class Warehouse
{
    public string Name { get; set; } = "";

    public class Item
    {
        public string Shelf { get; set; } = "";
    }
}
#nullable restore

#nullable disable
public class Legacy
{
    public string Text { get; set; }
    public int? Count { get; set; }
}
#nullable restore

public static class Api
{
    public static JsonSerializerOptions Options
    {
        get
        {
            var options = new JsonSerializerOptions();
            options.PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower;
            options.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
            options.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
            return options;
        }
    }

    public static (string Type, object Value)[] Samples =>
    [
        ("Item", new Item
        {
            Description = null,
            Sku = "A-1",
            Color = Color.SkyBlue,
            Permissions = Permissions.Read | Permissions.Write,
            History = new() { [1] = new Record { Delta = -2 } },
            Location = new Warehouse.Item { Shelf = "B3" },
            Stock = 4,
            Extra = new() { ["legacy_code"] = 7 },
            Note = null,
            Owner = null,
        }),
        ("Legacy", new Legacy { Text = "x", Count = null }),
        ("Warehouse", new Warehouse { Name = "North" }),
    ];
}
