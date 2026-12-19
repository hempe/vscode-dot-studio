using Microsoft.EntityFrameworkCore;

namespace Shop.Data;

/// <summary>The DbContext of the library: the tools reach it through the startup project; it configures itself</summary>
public class InventoryContext : DbContext
{
    public DbSet<StockItem> Items => Set<StockItem>();

    protected override void OnConfiguring(DbContextOptionsBuilder options)
    {
        if (!options.IsConfigured)
        {
            options.UseSqlite("Data Source=inventory.db");
        }
    }
}

public class StockItem
{
    public int Id { get; set; }
    public int Count { get; set; }
}
