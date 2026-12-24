using Microsoft.EntityFrameworkCore;

namespace Shop.SqlServer;

public class ShopContext : DbContext
{
    public DbSet<Product> Products => Set<Product>();

    // The server from the environment, as an app reads its configuration (the checks: a throwaway container or LocalDB)
    protected override void OnConfiguring(DbContextOptionsBuilder options) =>
        options.UseSqlServer(Environment.GetEnvironmentVariable("SHOP_SQLSERVER") ?? @"Server=(localdb)\MSSQLLocalDB;Database=ShopEf;Integrated Security=True;TrustServerCertificate=True");
}

public class Product
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
}
