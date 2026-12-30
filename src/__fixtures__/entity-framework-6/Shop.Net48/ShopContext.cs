using System.Data.Entity;

namespace Shop.Net48
{
    public class Blog
    {
        public int Id { get; set; }
        public string Name { get; set; }
    }

    /// <summary>EF6 Code First on .NET Framework: the connection string ShopContext of App.config</summary>
    public class ShopContext : DbContext
    {
        public ShopContext() : base("name=ShopContext") { }

        public DbSet<Blog> Blogs { get; set; }
    }

    public static class Program
    {
        public static void Main() { }
    }
}
