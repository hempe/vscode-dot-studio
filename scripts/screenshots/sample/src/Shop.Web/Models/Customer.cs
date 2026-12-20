namespace Shop.Web.Models;

// Stored with Entity Framework Core (Data/ShopDbContext.cs); scaffold pages or a controller for it with Add New Scaffolded Item...
public class Customer
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public string? Email { get; set; }
    public DateOnly Since { get; set; }
}
