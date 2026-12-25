using Shop.Postgres;

using var db = new ShopContext();
Console.WriteLine($"{db.Products.Count()} products");
