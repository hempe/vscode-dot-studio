import { findUnregisteredIdentityContext } from '../../../../services/scaffolding/identityRegistration';

// Program.cs as dotnet-aspnet-codegenerator 10.0's Identity scaffolder leaves it in a project that has AddDbContext lines already (#151)
const afterIdentity = `using Microsoft.EntityFrameworkCore;
using Shop.Web;
using Microsoft.AspNetCore.Identity;
using Shop.Web.Data;

var builder = WebApplication.CreateBuilder(args);
var connectionString = builder.Configuration.GetConnectionString("ShopWebContextConnection") ?? throw new InvalidOperationException("Connection string 'ShopWebContextConnection' not found.");;
builder.Services.AddDbContext<ShopContext>(options => options.UseSqlite("Data Source=shop.db"));

builder.Services.AddDefaultIdentity<IdentityUser>(options => options.SignIn.RequireConfirmedAccount = true).AddEntityFrameworkStores<ShopWebContext>();
builder.Services.AddDbContext<AuditContext>(options => options.UseSqlite("Data Source=audit.db"));

var app = builder.Build();
app.Run();
`;
const program = (text: string) => [{ file: 'Program.cs', text }];
const settings = (connection: string) => JSON.stringify({ ConnectionStrings: { ShopWebContextConnection: connection } });

describe('findUnregisteredIdentityContext', () => {
    it('Identity\'s DbContext named by AddEntityFrameworkStores but not registered: the file, the context and the line with the provider of its connection string', () => {
        expect(findUnregisteredIdentityContext(program(afterIdentity), settings('Data Source=Shop.Web.db'), [])).toEqual({
            file: 'Program.cs',
            context: 'ShopWebContext',
            line: 'builder.Services.AddDbContext<ShopWebContext>(options => options.UseSqlite(connectionString));',
        });
    });

    it('registered (as the generator writes it in a project without AddDbContext lines): nothing to say', () => {
        const registered = afterIdentity.replace('builder.Services.AddDefaultIdentity',
            'builder.Services.AddDbContext<ShopWebContext>(options => options.UseSqlite(connectionString));\nbuilder.Services.AddDefaultIdentity');
        expect(findUnregisteredIdentityContext(program(registered), '', [])).toBeUndefined();
    });

    it('other registrations count: a pool, a factory, an interface and its class, a namespace, Aspire\'s, in another file', () => {
        for (const registration of [
            'builder.Services.AddDbContextPool<ShopWebContext>(o => o.UseSqlite(cs));',
            'services.AddDbContextFactory<Shop.Web.Data.ShopWebContext>(o => o.UseSqlite(cs));',
            'services.AddPooledDbContextFactory<ShopWebContext>(o => o.UseSqlite(cs));',
            'services.AddDbContext<IShopWebContext, ShopWebContext>(o => o.UseSqlite(cs));',
            'builder.AddNpgsqlDbContext<ShopWebContext>("shop");',
        ]) {
            expect(findUnregisteredIdentityContext([...program(afterIdentity), { file: 'Infrastructure/Registration.cs', text: registration }], '', [])).toBeUndefined();
        }
    });

    it('a registration in a comment does not count', () => {
        const commented = afterIdentity.replace('var app', '// builder.Services.AddDbContext<ShopWebContext>(o => o.UseSqlite(connectionString));\nvar app');
        expect(findUnregisteredIdentityContext(program(commented), settings('Data Source=x.db'), [])?.context).toBe('ShopWebContext');
    });

    it('no Identity with Entity Framework stores: nothing to say', () => {
        expect(findUnregisteredIdentityContext(program('var builder = WebApplication.CreateBuilder(args);'), '', [])).toBeUndefined();
    });

    it('the provider from the connection string the generator wrote (SQL Server, PostgreSQL), else from the one provider package', () => {
        const line = (connection: string, providers: string[] = []) => findUnregisteredIdentityContext(program(afterIdentity), settings(connection), providers)?.line;
        expect(line('Server=(localdb)\\mssqllocaldb;Database=Shop.Web;Trusted_Connection=True;MultipleActiveResultSets=true'))
            .toBe('builder.Services.AddDbContext<ShopWebContext>(options => options.UseSqlServer(connectionString));');
        expect(line('server=localhost;username=postgres;database=ShopWebContext-1'))
            .toBe('builder.Services.AddDbContext<ShopWebContext>(options => options.UseNpgsql(connectionString));');
        expect(line('', ['Npgsql.EntityFrameworkCore.PostgreSQL'])).toBe('builder.Services.AddDbContext<ShopWebContext>(options => options.UseNpgsql(connectionString));');
        // Several providers and nothing to tell them apart: no line (the message says what to register)
        expect(line('', ['Microsoft.EntityFrameworkCore.Sqlite', 'Microsoft.EntityFrameworkCore.SqlServer'])).toBeUndefined();
    });

    it('without the generator\'s connectionString variable: the connection string by its name; Startup.cs\'s services', () => {
        const startup = `public class Startup {
    public void ConfigureServices(IServiceCollection services) {
        services.AddDefaultIdentity<IdentityUser>().AddEntityFrameworkStores<AppIdentityContext>();
    }
}`;
        expect(findUnregisteredIdentityContext([{ file: 'Startup.cs', text: startup }], '{"ConnectionStrings":{"AppIdentityContextConnection":"Data Source=app.db"}}', [])).toEqual({
            file: 'Startup.cs',
            context: 'AppIdentityContext',
            line: 'services.AddDbContext<AppIdentityContext>(options => options.UseSqlite(Configuration.GetConnectionString("AppIdentityContextConnection")));',
        });
    });
});
