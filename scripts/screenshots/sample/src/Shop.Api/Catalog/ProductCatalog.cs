using System.Collections.Concurrent;
using Shop.Core.Catalog;

namespace Shop.Api.Catalog;

// In memory: back to these three products after every start
public class ProductCatalog
{
    private readonly ConcurrentDictionary<string, Product> _products = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Apples"] = new Product { Name = "Apples", Price = 1.50m, Stock = 120 },
        ["Pears"] = new Product { Name = "Pears", Price = 2.10m, Stock = 0 },
        ["Plums"] = new Product { Name = "Plums", Price = 3.40m, Stock = 45 },
    };

    public IEnumerable<Product> All() => _products.Values.OrderBy(product => product.Name);

    public Product? Find(string name) => _products.GetValueOrDefault(name);

    public Product Add(string name, decimal price) => _products[name] = new Product { Name = name, Price = price };
}
