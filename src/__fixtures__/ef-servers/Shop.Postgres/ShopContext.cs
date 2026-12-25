using Microsoft.EntityFrameworkCore;

namespace Shop.Postgres;

public class ShopContext : DbContext
{
    public DbSet<Product> Products => Set<Product>();

    // The server from the environment, as an app reads its configuration (the checks: a throwaway container or the runner's server)
    protected override void OnConfiguring(DbContextOptionsBuilder options) =>
        options.UseNpgsql(Environment.GetEnvironmentVariable("SHOP_POSTGRES") ?? "Host=localhost;Database=shop_ef;Username=postgres");
}

public class Product
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
}
