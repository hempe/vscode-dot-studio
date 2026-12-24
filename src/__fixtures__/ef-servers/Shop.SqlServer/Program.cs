using Shop.SqlServer;

using var db = new ShopContext();
Console.WriteLine($"{db.Products.Count()} products");
