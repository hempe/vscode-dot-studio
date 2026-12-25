// EF6 of a .NET Framework project outside Windows, with real dotnet: an SDK-style net48 project with the EntityFramework package (6.5)
// and a DbContext. Mono cannot run ef6.exe, so the form runs the package's ef6.dll on .NET against the net48 build (ef6InvocationFor:
// the host's deps.json with EntityFramework's .NET build, the build copied without its net45 EntityFramework assemblies). Enable
// Migrations and Add Migration through it; no database server is needed for these (check-ef6-servers.mjs updates a real one).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { cannotRun } from '../../testSupport/cannotRun';

vi.mock('vscode', () => ({}));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
vi.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => undefined }));
vi.mock('../../../../features/loaders', () => ({ featureContext: () => undefined }));

import { ef6InvocationFor } from '../../../../services/entityFramework/efCommands';
import { ef6Args } from '../../../../services/entityFramework/efCommandLine';
import { EMPTY_VALUES, EfFormValues } from '../../../../types/efForm';

vi.setConfig({ testTimeout: 900_000, hookTimeout: 900_000 });

const PROJECT = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net48</TargetFramework>
    <LangVersion>latest</LangVersion>
    <NoWarn>$(NoWarn);NU1903;NU1902;NU1901</NoWarn>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="EntityFramework" Version="6.5.1" />
  </ItemGroup>
</Project>
`;
const CONTEXT = `using System.Data.Entity;
namespace Shop.Legacy
{
    public class Blog { public int Id { get; set; } public string Name { get; set; } }
    public class ShopContext : DbContext
    {
        // A server that is not there: enable and add do not need it
        public ShopContext() : base("Server=localhost,1;Database=Shop;User Id=sa;Password=x;TrustServerCertificate=True;Connect Timeout=2") { }
        public DbSet<Blog> Blogs { get; set; }
    }
    public static class Program { public static void Main() { } }
}
`;

const windows = process.platform === 'win32';
let root: string;
let project: string;
let ready = false;
const env = { ...process.env, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' };
const build = () => spawnSync('dotnet', ['build', project, '-nologo', '-v', 'q'], { cwd: root, env, encoding: 'utf8', timeout: 300_000 });

beforeAll(() => {
    if (windows) {
        return; // Windows runs ef6.exe (ef6.dotnet.test.ts covers ef6.dll)
    }
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ef6fx-'));
    project = path.join(root, 'Shop.Legacy', 'Shop.Legacy.csproj');
    fs.mkdirSync(path.dirname(project));
    fs.writeFileSync(project, PROJECT);
    fs.writeFileSync(path.join(root, 'Shop.Legacy', 'ShopContext.cs'), CONTEXT);
    const result = build();
    if (result.status !== 0) {
        cannotRun(`dotnet build of a net48 project with EntityFramework 6.5.1 failed: ${(result.stdout + result.stderr).slice(-800)}`);
        return;
    }
    ready = true;
});

afterAll(() => {
    if (root) {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

const values = (over: Partial<EfFormValues>): EfFormValues => ({ ...EMPTY_VALUES, tool: 'ef6', project, ...over });

async function ef6(command: 'enableMigrations' | 'addMigration', over: Partial<EfFormValues> = {}) {
    const invocation = await ef6InvocationFor(project, undefined, undefined);
    if (typeof invocation === 'string') {
        throw new Error(invocation);
    }
    return { invocation, result: spawnSync(invocation.file, ef6Args(command, values(over), invocation), { cwd: invocation.cwd, env, encoding: 'utf8', timeout: 180_000 }) };
}

(windows ? describe.skip : describe)('EF6 of a net48 project outside Windows: ef6.dll on .NET against the build', () => {
    it('runs dotnet exec ef6.dll with the host\'s deps.json, against a copy of the build without the net45 EntityFramework', async () => {
        if (!ready) return;
        const invocation = await ef6InvocationFor(project, undefined, undefined);
        if (typeof invocation === 'string') throw new Error(invocation);
        expect(invocation.file).toBe('dotnet');
        expect(invocation.prefix[invocation.prefix.length - 1]).toMatch(/entityframework[\\/]6\.5\.1[\\/]tools[\\/]net6\.0[\\/]any[\\/]ef6\.dll$/);
        expect(invocation.prefix.slice(0, 2)).toEqual(['exec', '--depsfile']);
        expect(path.dirname(invocation.prefix[2])).toBe(invocation.cwd);
        expect(invocation.assembly).toBe(path.join(invocation.cwd, 'Shop.Legacy.exe'));
        expect(fs.existsSync(invocation.assembly)).toBe(true);
        expect(fs.existsSync(path.join(invocation.cwd, 'EntityFramework.dll'))).toBe(false);
        expect(invocation.projectDir).toBe(path.dirname(project));
    });

    it('Enable Migrations writes Migrations/Configuration.cs, Add Migration the migration\'s three files', async () => {
        if (!ready) return;
        const enable = await ef6('enableMigrations', { context: 'Shop.Legacy.ShopContext' });
        expect(`${enable.result.status} ${enable.result.stdout}${enable.result.stderr}`).toMatch(/^0 /);
        const migrations = path.join(path.dirname(project), 'Migrations');
        expect(fs.readFileSync(path.join(migrations, 'Configuration.cs'), 'utf8')).toMatch(/DbMigrationsConfiguration<Shop\.Legacy\.ShopContext>/);
        expect(build().status).toBe(0);
        const add = await ef6('addMigration', { name: 'Initial' });
        expect(`${add.result.status} ${add.result.stdout}${add.result.stderr}`).toMatch(/^0 /);
        const files = fs.readdirSync(migrations);
        for (const suffix of ['_Initial.cs', '_Initial.Designer.cs', '_Initial.resx']) {
            expect(files.some(file => /^\d{15}_Initial/.test(file) && file.endsWith(suffix))).toBe(true);
        }
        expect(fs.readFileSync(path.join(migrations, files.find(file => /^\d{15}_Initial\.cs$/.test(file))!), 'utf8')).toMatch(/CreateTable\(\s*"dbo\.Blogs"/);
    });
});
