import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { classesIn, folderNamespace, newDbContextName, projectFeatures, projectSources, scanProjectTypes, usesRazorPages } from '../../../../services/scaffolding/projectTypes';

describe('classesIn', () => {
    it('finds classes and records with their namespace (file-scoped and block) and tells DbContexts apart', () => {
        const source = `using Microsoft.EntityFrameworkCore;
namespace Shop.Web;

// class Commented {}
public class ShopContext(DbContextOptions<ShopContext> options) : DbContext(options)
{
    public DbSet<Product> Products => Set<Product>();
}

public class Product
{
    public string Name { get; set; } = "class NotAClass";
}

public sealed record Order(int Id);
internal static class Helpers {}
public abstract class EntityBase {}
public class Repository<T> {}
public partial class AppIdentityContext : IdentityDbContext<IdentityUser> {}
`;
        expect(classesIn(source)).toEqual([
            { fullName: 'Shop.Web.ShopContext', name: 'ShopContext', kind: 'dbContext', base: 'DbContext' },
            { fullName: 'Shop.Web.Product', name: 'Product', kind: 'model', base: undefined },
            { fullName: 'Shop.Web.Order', name: 'Order', kind: 'model', base: undefined },
            { fullName: 'Shop.Web.AppIdentityContext', name: 'AppIdentityContext', kind: 'dbContext', base: 'IdentityDbContext' },
        ]);
    });

    it('block namespaces and classes without a namespace', () => {
        const source = `namespace A.B {
    public class One { }
}
namespace C {
    class Two : Base { }
}`;
        expect(classesIn(source).map(c => c.fullName)).toEqual(['A.B.One', 'C.Two']);
        expect(classesIn('public class Global {}').map(c => c.fullName)).toEqual(['Global']);
    });

    it('migrations and the model snapshot are no models', () => {
        const source = `namespace M;
public partial class Initial : Migration {}
partial class ShopContextModelSnapshot : ModelSnapshot {}`;
        expect(classesIn(source)).toEqual([]);
    });
});

describe('scanProjectTypes', () => {
    let root: string;
    beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'scaffold-types-')); });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
    const write = (file: string, content: string) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), content);
    };

    it('the classes of the project and the projects it references, not bin/obj or nested projects; DbContexts deriving from DbContexts of the project', () => {
        write('Web/Web.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><ProjectReference Include="..\\Data\\Data.csproj" /></ItemGroup></Project>');
        write('Web/Models/Product.cs', 'namespace Web.Models; public class Product {}');
        write('Web/obj/Debug/Gen.cs', 'namespace Web; public class Generated {}');
        write('Web/bin/Debug/Copy.cs', 'namespace Web; public class Copied {}');
        write('Web/Tools/Tools.csproj', '<Project />');
        write('Web/Tools/Tool.cs', 'namespace Tools; public class Tool {}');
        write('Web/AuditContext.cs', 'namespace Web; public class AuditContext : BaseContext {}');
        write('Data/Data.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
        write('Data/BaseContext.cs', 'namespace Data; public class BaseContext : DbContext {}');
        write('Data/Customer.cs', 'namespace Data; public class Customer {}');
        const types = scanProjectTypes(path.join(root, 'Web/Web.csproj'));
        expect(types.models.map(t => t.fullName).sort()).toEqual(['Data.Customer', 'Web.Models.Product']);
        expect(types.dbContexts.map(t => t.fullName).sort()).toEqual(['Data.BaseContext', 'Web.AuditContext']);
    });

    it('a reference cycle does not loop', () => {
        write('A/A.csproj', '<Project><ItemGroup><ProjectReference Include="../B/B.csproj" /></ItemGroup></Project>');
        write('B/B.csproj', '<Project><ItemGroup><ProjectReference Include="../A/A.csproj" /></ItemGroup></Project>');
        write('B/X.cs', 'namespace B; public class X {}');
        expect(scanProjectTypes(path.join(root, 'A/A.csproj')).models.map(t => t.fullName)).toEqual(['B.X']);
    });

    it('not the classes of a project referenced only as an analyzer or without its assembly (#113: BuildInfoGenerator in Model class)', () => {
        write('Web/Web.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><ProjectReference Include="..\\Core\\Core.csproj" /></ItemGroup></Project>');
        write('Web/Page.cs', 'namespace Web; public class Page {}');
        // Shop.Core of the Contoso sample: the generator as an analyzer (attributes), one more each way (child elements, other case)
        write('Core/Core.csproj', `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup>
    <ProjectReference Include="..\\Generators\\Generators.csproj" OutputItemType="Analyzer" ReferenceOutputAssembly="false" />
    <ProjectReference Include="..\\Analyzers\\Analyzers.csproj">
      <OutputItemType>analyzer</OutputItemType>
    </ProjectReference>
    <ProjectReference Include="..\\BuildOnly\\BuildOnly.csproj"><ReferenceOutputAssembly>False</ReferenceOutputAssembly></ProjectReference>
    <ProjectReference Include="..\\Shared\\Shared.csproj"><Private>false</Private></ProjectReference>
  </ItemGroup></Project>`);
        write('Core/Product.cs', 'namespace Core; public class Product {}');
        write('Generators/Generators.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
        write('Generators/BuildInfoGenerator.cs', 'namespace Generators; public class BuildInfoGenerator : IIncrementalGenerator {}');
        write('Analyzers/Analyzers.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
        write('Analyzers/NamingAnalyzer.cs', 'namespace Analyzers; public class NamingAnalyzer {}');
        write('BuildOnly/BuildOnly.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
        write('BuildOnly/Task.cs', 'namespace BuildOnly; public class Task {}');
        write('Shared/Shared.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
        write('Shared/Customer.cs', 'namespace Shared; public class Customer {}');
        expect(scanProjectTypes(path.join(root, 'Web/Web.csproj')).models.map(t => t.fullName).sort()).toEqual(['Core.Product', 'Shared.Customer', 'Web.Page']);
    });
    it('projectSources: the C# files of the project and its references, relative to the project folder with /, not bin/obj', () => {
        write('Web/Web.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><ProjectReference Include="..\\Data\\Data.csproj" /></ItemGroup></Project>');
        write('Web/Program.cs', 'var builder = WebApplication.CreateBuilder(args);');
        write('Web/obj/Debug/Gen.cs', 'class Generated {}');
        write('Data/Data.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
        write('Data/Registration.cs', 'services.AddDbContext<X>();');
        expect(projectSources(path.join(root, 'Web/Web.csproj')).sort((a, b) => a.file.localeCompare(b.file))).toEqual([
            { file: '../Data/Registration.cs', text: 'services.AddDbContext<X>();' },
            { file: 'Program.cs', text: 'var builder = WebApplication.CreateBuilder(args);' },
        ]);
    });
});

describe('newDbContextName', () => {
    it('Visual Studio\'s suggestion: <RootNamespace>.Data.<Project>Context', () => {
        expect(newDbContextName('/w/Shop.Web/Shop.Web.csproj', '<Project />')).toBe('Shop.Web.Data.ShopWebContext');
        expect(newDbContextName('/w/My-App/My-App.csproj', '<Project><PropertyGroup><RootNamespace>Contoso.App</RootNamespace></PropertyGroup></Project>'))
            .toBe('Contoso.App.Data.MyAppContext');
        expect(newDbContextName('/w/my-app/my-app.csproj', '<Project />')).toBe('my_app.Data.myappContext');
    });
});

describe('folderNamespace', () => {
    it('RootNamespace (default the project name) and the folders', () => {
        expect(folderNamespace('/w/Api/Api.csproj', '<Project />', '/w/Api/Controllers')).toBe('Api.Controllers');
        expect(folderNamespace('/w/Api/Api.csproj', '<Project />', '/w/Api')).toBe('Api');
        expect(folderNamespace('/w/Shop.Web/Shop.Web.csproj', '<Project />', '/w/Shop.Web/Pages/Products')).toBe('Shop.Web.Pages.Products');
        expect(folderNamespace('/w/my-app/my-app.csproj', '<Project><PropertyGroup><RootNamespace>Contoso</RootNamespace></PropertyGroup></Project>', '/w/my-app/2024 Reports'))
            .toBe('Contoso._2024_Reports');
    });
});

describe('usesRazorPages', () => {
    it('AddRazorPages or MapRazorPages in a C# file of the project folder; not in a comment', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scaffold-pages-'));
        try {
            fs.writeFileSync(path.join(dir, 'Program.cs'), 'builder.Services.AddControllers();\n// builder.Services.AddRazorPages();\napp.MapControllers();');
            expect(usesRazorPages(dir)).toBe(false);
            fs.writeFileSync(path.join(dir, 'Program.cs'), 'builder.Services.AddRazorPages();\napp.MapRazorPages();');
            expect(usesRazorPages(dir)).toBe(true);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('projectFeatures', () => {
    const withFiles = (files: Record<string, string>, test: (dir: string) => void) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scaffold-features-'));
        try {
            for (const [file, text] of Object.entries(files)) {
                fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
                fs.writeFileSync(path.join(dir, file), text);
            }
            test(dir);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    };
    it('a minimal API: neither MVC nor Blazor', () => withFiles({ 'Program.cs': 'app.MapGet("/", () => "x");\n// builder.Services.AddControllersWithViews();' },
        dir => expect(projectFeatures(dir)).toEqual({ mvc: false, blazor: false })));
    it('MVC: controllers with views registered, or a Views folder', () => {
        withFiles({ 'Program.cs': 'builder.Services.AddControllersWithViews();' }, dir => expect(projectFeatures(dir)).toEqual({ mvc: true, blazor: false }));
        withFiles({ 'Startup.cs': 'services.AddMvc();' }, dir => expect(projectFeatures(dir).mvc).toBe(true));
        withFiles({ 'Program.cs': 'app.MapControllerRoute(name: "default", pattern: "{controller=Home}");' }, dir => expect(projectFeatures(dir).mvc).toBe(true));
        withFiles({ 'Program.cs': '', 'Views/Home/Index.cshtml': '<h1>Home</h1>' }, dir => expect(projectFeatures(dir).mvc).toBe(true));
    });
    it('Blazor: Razor components or Blazor Server registered', () => {
        withFiles({ 'Program.cs': 'builder.Services.AddRazorComponents().AddInteractiveServerComponents();' }, dir => expect(projectFeatures(dir)).toEqual({ mvc: false, blazor: true }));
        withFiles({ 'Program.cs': 'app.MapBlazorHub();' }, dir => expect(projectFeatures(dir).blazor).toBe(true));
    });
});
