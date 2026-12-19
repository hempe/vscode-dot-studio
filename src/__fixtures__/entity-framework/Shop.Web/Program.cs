using Microsoft.EntityFrameworkCore;
using Shop.Web;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddDbContext<ShopContext>(options => options.UseSqlite("Data Source=shop.db"));
builder.Services.AddDbContext<AuditContext>(options => options.UseSqlite("Data Source=audit.db"));

var app = builder.Build();
app.MapGet("/", () => "Shop");
app.Run();
