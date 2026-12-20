using Shop.Api.Catalog;
using Shop.Core.Catalog;
using Shop.Core.Pricing;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSingleton<ProductCatalog>();
builder.Services.AddSingleton(new PriceCalculator([new BulkDiscount()]));

var app = builder.Build();

// Minimal APIs: the Endpoints Explorer lists them, Shop.Api.http sends requests to them
var products = app.MapGroup("/api/products");

products.MapGet("/", (ProductCatalog catalog) => catalog.All().Select(product => product.ToDto()));

products.MapGet("/{name}", (string name, ProductCatalog catalog) =>
    catalog.Find(name) is { } product ? Results.Ok(product.ToDto()) : Results.NotFound());

products.MapPost("/", (ProductDto dto, ProductCatalog catalog) =>
{
    var product = catalog.Add(dto.Name, dto.Price);
    return Results.Created($"/api/products/{product.Name}", product.ToDto());
});

app.MapGet("/api/prices/{name}", (string name, int quantity, ProductCatalog catalog, PriceCalculator calculator) =>
    catalog.Find(name) is { } product
        ? Results.Ok(new { product.Name, quantity, total = calculator.Total(product.Price, quantity) })
        : Results.NotFound());

app.Run();
