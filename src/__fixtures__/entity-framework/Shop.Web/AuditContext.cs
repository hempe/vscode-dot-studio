using Microsoft.EntityFrameworkCore;

namespace Shop.Web;

public class AuditContext(DbContextOptions<AuditContext> options) : DbContext(options)
{
    public DbSet<AuditEntry> Entries => Set<AuditEntry>();
}

public class AuditEntry
{
    public int Id { get; set; }
    public string Text { get; set; } = "";
}
