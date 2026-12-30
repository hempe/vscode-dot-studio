using System.Data.Entity;
using Company.Dal;

namespace Shop.Dal
{
    public class Blog : Entity
    {
        public string Name { get; set; }
    }

    /// <summary>EF6 Code First on .NET Framework: the connection string ShopContext of App.config</summary>
    public class ShopContext : DbContext
    {
        public ShopContext() : base("name=ShopContext") { }

        public DbSet<Blog> Blogs { get; set; }
    }
}
