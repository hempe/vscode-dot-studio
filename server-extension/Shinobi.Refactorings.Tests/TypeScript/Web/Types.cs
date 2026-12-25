// The types of an API with ASP.NET Core's JSON defaults (camelCase names, enums as numbers). Generate TypeScript Interface on this file
// must write expected.ts; Api.Samples serialized with Api.Options must be what samples.json holds, and each sample must be a value of
// its TypeScript type (src/test/unit/services/refactoring/typeScriptInterfaces.tsc.test.ts compiles them with tsc).
#nullable enable
using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Shop.Contracts;

/// <summary>A customer of the shop.</summary>
public class Customer
{
    /// <summary>Set by the database.</summary>
    public Guid Id { get; init; }
    public required string Name { get; set; }
    public string? Email { get; set; }
    public int? Age { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateOnly Birthday { get; set; }
    public decimal Balance { get; set; }
    public bool IsActive { get; set; }
    public Address HomeAddress { get; set; } = new("", "");
    public List<Order> Orders { get; set; } = [];
    public Dictionary<string, int> Points { get; set; } = [];
    public IReadOnlyList<string?> Tags { get; set; } = [];
    public Status Status { get; set; }
    public string FullName => Name + " (" + Id + ")";
    [JsonPropertyName("e-mail_verified")]
    public bool EmailVerified { get; set; }
    [JsonIgnore]
    public string Password { get; set; } = "";
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Nickname { get; set; }
    public byte[] Avatar { get; set; } = [];
    internal int Secret { get; set; }
    public static int Count { get; set; }
    public int URLCount { get; set; }
}

public record Address(string Street, string City)
{
    public string? Zip { get; init; }
}

public enum Status
{
    Active,
    Suspended = 5,
    Closed,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum Channel
{
    Web,
    Phone,
}

public class Entity
{
    public long Version { get; set; }
}

public class Order : Entity
{
    public int Number { get; set; }
    public Channel Channel { get; set; }
    [JsonConverter(typeof(JsonStringEnumConverter))]
    public Status Status { get; set; }
    public Money Total { get; set; }
    public Page<Line> Lines { get; set; } = new();
    public TimeSpan Duration { get; set; }
    public DateTimeOffset? ShippedAt { get; set; }
}

public readonly struct Money
{
    public Money(decimal amount, string currency) { Amount = amount; Currency = currency; }
    public decimal Amount { get; }
    public string Currency { get; }
}

public class Page<T>
{
    public List<T> Items { get; set; } = [];
    public int Total { get; set; }
    public T? First { get; set; }
}

public record Line(string Product, int Quantity);

public interface INamed
{
    string Name { get; }
}

public static class Api
{
    public static JsonSerializerOptions Options => new(JsonSerializerDefaults.Web);

    public static (string Type, object Value)[] Samples =>
    [
        ("Customer", new Customer
        {
            Id = Guid.Parse("3f2504e0-4f89-11d3-9a0c-0305e82c3301"),
            Name = "Ada",
            Email = null,
            Age = 36,
            CreatedAt = new DateTime(2026, 12, 24, 10, 30, 0, DateTimeKind.Utc),
            Birthday = new DateOnly(1990, 12, 10),
            Balance = 12.5m,
            IsActive = true,
            HomeAddress = new Address("Main Street 1", "Zurich") { Zip = "8000" },
            Orders =
            [
                new Order
                {
                    Version = 2, Number = 7, Channel = Channel.Phone, Status = Status.Suspended, Total = new Money(9.9m, "CHF"),
                    Lines = new Page<Line> { Items = [new Line("Tea", 2)], Total = 1, First = new Line("Tea", 2) },
                    Duration = TimeSpan.FromMinutes(90), ShippedAt = null,
                },
            ],
            Points = new() { ["2026"] = 3 },
            Tags = ["new", null],
            Status = Status.Closed,
            EmailVerified = true,
            Nickname = null,
            Avatar = [1, 2, 3],
            URLCount = 1,
        }),
        ("Page<Address>", new Page<Address> { Items = [new Address("A", "B")], Total = 1 }),
    ];
}
