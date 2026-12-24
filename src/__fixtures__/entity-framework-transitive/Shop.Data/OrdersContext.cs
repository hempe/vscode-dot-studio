using Company.Data;
using Microsoft.EntityFrameworkCore;

namespace Shop.Data;

public class Order : Entity
{
    public string Customer { get; set; } = "";
}

public class OrdersContext(DbContextOptions<OrdersContext> options) : DbContext(options)
{
    public DbSet<Order> Orders => Set<Order>();
}
