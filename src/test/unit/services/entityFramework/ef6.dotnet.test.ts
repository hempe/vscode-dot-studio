// EF6 with real dotnet: an SDK-style net10.0 project with the EntityFramework package (6.5) and a DbContext. ef6 of the package, as the
// form runs it (ef6InvocationFor + ef6Args), enables migrations, adds one and writes the script; no database server is needed for these.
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
import { parseEf6Script } from '../../../../services/entityFramework/ef6Tool';
import { EMPTY_VALUES, EfFormValues } from '../../../../types/efForm';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const PROJECT = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <RootNamespace>Shop.Data</RootNamespace>
    <Nullable>disable</Nullable>
    <NoWarn>$(NoWarn);NU1903;NU1902;NU1901</NoWarn>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="EntityFramework" Version="6.5.1" />
    <PackageReference Include="Microsoft.EntityFramework.SqlServer" Version="6.5.1" />
  </ItemGroup>
</Project>
`;
const CONTEXT = `using System.Data.Entity;
namespace Shop.Data;
public class Blog { public int Id { get; set; } public string Name { get; set; } }
public class ShopContext : DbContext
{
    // A server that is not there: enable, add and the script from (initial) do not connect
    public ShopContext() : base("Server=localhost,1;Database=Shop;User Id=sa;Password=x;TrustServerCertificate=True;Connect Timeout=2") { }
    public DbSet<Blog> Blogs { get; set; }
}
`;

let root: string;
let project: string;
let ready = false;
const env = { ...process.env, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' };
const build = () => spawnSync('dotnet', ['build', project, '-nologo', '-v', 'q'], { cwd: root, env, encoding: 'utf8', timeout: 300_000 });

beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ef6-'));
    project = path.join(root, 'Shop.Data', 'Shop.Data.csproj');
    fs.mkdirSync(path.dirname(project));
    fs.writeFileSync(project, PROJECT);
    fs.writeFileSync(path.join(root, 'Shop.Data', 'ShopContext.cs'), CONTEXT);
    const result = build();
    if (result.status !== 0) {
        cannotRun(`dotnet build with EntityFramework 6.5.1 failed: ${(result.stdout + result.stderr).slice(-800)}`);
        return;
    }
    ready = true;
});

afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

const values = (over: Partial<EfFormValues>): EfFormValues => ({ ...EMPTY_VALUES, tool: 'ef6', project, ...over });

/** Runs an ef6 command of the form for the project, as Run does after the build */
async function ef6(command: 'enableMigrations' | 'addMigration' | 'generateScript', over: Partial<EfFormValues> = {}) {
    const invocation = await ef6InvocationFor(project, undefined, undefined);
    if (typeof invocation === 'string') {
        throw new Error(invocation);
    }
    return spawnSync(invocation.file, ef6Args(command, values(over), invocation), { cwd: invocation.cwd, env, encoding: 'utf8', timeout: 180_000 });
}

describe('EF6 through the package\'s ef6 (net10.0)', () => {
    it('finds ef6.dll of the package and runs it for the built assembly', async () => {
        if (!ready) return;
        const invocation = await ef6InvocationFor(project, undefined, undefined);
        expect(typeof invocation).not.toBe('string');
        const found = invocation as Exclude<typeof invocation, string>;
        expect(found.file).toBe('dotnet');
        expect(found.prefix[found.prefix.length - 1]).toMatch(/entityframework[\\/]6\.5\.1[\\/]tools[\\/]net6\.0[\\/]any[\\/]ef6\.dll$/i);
        expect(found.assembly).toMatch(/Shop\.Data\.dll$/);
        expect(found.rootNamespace).toBe('Shop.Data');
    });

    it('Enable Migrations writes Migrations/Configuration.cs, Add Migration the migration\'s three files', async () => {
        if (!ready) return;
        const enabled = await ef6('enableMigrations');
        expect({ status: enabled.status, output: enabled.status === 0 ? '' : enabled.stdout + enabled.stderr }).toEqual({ status: 0, output: '' });
        const configuration = fs.readFileSync(path.join(root, 'Shop.Data', 'Migrations', 'Configuration.cs'), 'utf8');
        expect(configuration).toContain('namespace Shop.Data.Migrations');
        expect(configuration).toContain('DbMigrationsConfiguration<Shop.Data.ShopContext>');

        expect(build().status).toBe(0);
        const added = await ef6('addMigration', { name: 'Initial' });
        expect({ status: added.status, output: added.status === 0 ? '' : added.stdout + added.stderr }).toEqual({ status: 0, output: '' });
        const files = fs.readdirSync(path.join(root, 'Shop.Data', 'Migrations'));
        for (const suffix of ['_Initial.cs', '_Initial.Designer.cs', '_Initial.resx']) {
            expect(files.some(file => /^\d{15}/.test(file) && file.endsWith(suffix))).toBe(true);
        }
        expect(fs.readFileSync(path.join(root, 'Shop.Data', 'Migrations', files.find(file => /^\d{15}_Initial\.cs$/.test(file))!), 'utf8')).toContain('CreateTable');

        // The script from (initial), idempotent, without a database
        expect(build().status).toBe(0);
        const script = await ef6('generateScript', { from: '0' });
        expect(script.status).toBe(0);
        const sql = parseEf6Script(script.stdout);
        expect(sql).toContain('CREATE TABLE [dbo].[Blogs]');
        expect(sql).toContain('__MigrationHistory');
    });
});
