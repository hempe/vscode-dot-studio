namespace Shop.Both;

/// <summary>The EF6 DbContext of the old code</summary>
public class LegacyContext : System.Data.Entity.DbContext
{
}

/// <summary>The EF Core DbContext of the new code</summary>
public class ModernContext : Microsoft.EntityFrameworkCore.DbContext
{
}
