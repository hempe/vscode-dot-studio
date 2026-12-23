using System.Data.Entity;

namespace Shop.Ef6;

public class Blog
{
    public int Id { get; set; }
    public string Name { get; set; }
}

/// <summary>EF6 Code First; a server that is not there: Enable Migrations, Add Migration and the script from (initial) do not connect</summary>
public class ShopContext : DbContext
{
    public ShopContext() : base("Server=localhost,1;Database=Shop;User Id=sa;Password=x;TrustServerCertificate=True;Connect Timeout=2") { }

    public DbSet<Blog> Blogs { get; set; }
}
