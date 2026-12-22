using Microsoft.EntityFrameworkCore;
using Shop.Web.Models;

namespace Shop.Web.Data;

// SQLite in shop.db next to the project (appsettings.json); right-click Shop.Web > Entity Framework for the migrations
public class ShopDbContext(DbContextOptions<ShopDbContext> options) : DbContext(options)
{
    public DbSet<Customer> Customers => Set<Customer>();
}
