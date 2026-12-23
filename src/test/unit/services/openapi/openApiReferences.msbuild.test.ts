import { spawnSync } from 'child_process';
import { cannotRun } from '../../testSupport/cannotRun';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ProjectFileEditor } from '../../../../parsers/projectFileEditor';
import { ensureDevelopmentDependency } from '../../../../services/grpc/protobufReferences';
import {
    addOpenApiReference, NSWAG_PACKAGE, openApiPackages, openApiReferenceFor, removeOpenApiReference, setOpenApiMetadata,
} from '../../../../services/openapi/openApiReferences';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { DEFAULT_OPENAPI_SETTINGS } from '../../../../types/openApiReference';

/** The edits as real MSBuild and NSwag see them: a net10.0 project with the item and a small document builds, and the client compiles */
const withDotnet = spawnSync('dotnet', ['--version']).status === 0 ? test : test.skip;
const TIMEOUT = 240000;
// Pinned, so the test does not depend on what is newest; restored from nuget.org (or the NuGet cache)
const VERSIONS: Record<string, string> = { [NSWAG_PACKAGE]: '14.8.0', 'Newtonsoft.Json': '13.0.4' };
const DOCUMENT = JSON.stringify({
    openapi: '3.0.1',
    info: { title: 'Pets', version: 'v1' },
    paths: { '/pets': { get: { operationId: 'ListPets', responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Pet' } } } } } } } } },
    components: { schemas: { Pet: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' } } } } },
}, null, 2);

describe('OpenAPI references with real MSBuild and NSwag', () => {
    let root: string;
    let projectPath: string;
    const documentPath = () => path.join(root, 'OpenAPIs', 'petstore.json');

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'openapi-refs-')));
        projectPath = path.join(root, 'Client.csproj');
        fs.mkdirSync(path.join(root, 'OpenAPIs'));
        fs.writeFileSync(documentPath(), DOCUMENT);
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net10.0</TargetFramework>\n    <Nullable>enable</Nullable>\n    <TreatWarningsAsErrors>false</TreatWarningsAsErrors>\n  </PropertyGroup>\n</Project>\n');
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    const settings = { ...DEFAULT_OPENAPI_SETTINGS, namespace: 'Client.Pets', className: 'PetsClient' };
    const addReference = () => {
        const reference = openApiReferenceFor(root, documentPath(), settings, 'http://localhost:5000/petstore.json');
        fs.writeFileSync(projectPath, addOpenApiReference(fs.readFileSync(projectPath, 'utf8'), reference));
    };

    withDotnet('the evaluation lists the item with its metadata; after Remove it is gone', async () => {
        const original = fs.readFileSync(projectPath, 'utf8');
        addReference();
        const items = await new ProjectItemsService().evaluate(projectPath);
        expect(items?.openApi).toEqual([expect.objectContaining({
            fullPath: documentPath(), namespace: 'Client.Pets', className: 'PetsClient', codeGenerator: 'NSwagCSharp', sourceUri: 'http://localhost:5000/petstore.json',
        })]);
        fs.writeFileSync(projectPath, removeOpenApiReference(fs.readFileSync(projectPath, 'utf8'), root, documentPath()));
        expect(fs.readFileSync(projectPath, 'utf8')).toBe(original);
    }, TIMEOUT);

    withDotnet('with NSwag.ApiDescription.Client and Newtonsoft.Json the project builds without warnings and the generated client compiles', () => {
        addReference();
        let content = ProjectFileEditor.appendItemGroup(fs.readFileSync(projectPath, 'utf8'),
            indent => openApiPackages(settings, []).map(id => `${indent}<PackageReference Include="${id}" Version="${VERSIONS[id]}" />`));
        content = ensureDevelopmentDependency(content, NSWAG_PACKAGE);
        fs.writeFileSync(projectPath, content);
        fs.writeFileSync(path.join(root, 'Program.cs'),
            'var client = new Client.Pets.PetsClient("http://localhost:5000", new System.Net.Http.HttpClient());\n'
            + 'System.Collections.Generic.ICollection<Client.Pets.Pet>? pets = null;\n'
            + 'System.Console.WriteLine(client.GetType().Name + pets);\n');

        const restore = spawnSync('dotnet', ['restore', projectPath], { encoding: 'utf8' });
        if (restore.status !== 0 && /NU1301|Unable to load the service index/.test(restore.stdout + restore.stderr)) {
            cannotRun('nuget.org is not reachable and the packages are not in the NuGet cache');
            return;
        }
        expect(restore.status).toBe(0);
        const build = spawnSync('dotnet', ['build', projectPath, '--no-restore', '-nologo'], { encoding: 'utf8' });
        expect(build.stdout).toContain('Build succeeded');
        // Not the deprecated Microsoft.Extensions.ApiDescription.Client 10.x (ASPDEPR001)
        expect(build.stdout).toMatch(/\b0 Warning\(s\)/);
        expect(fs.existsSync(path.join(root, 'obj', 'petstoreClient.cs'))).toBe(true);

        // Configure: System.Text.Json; the client is generated again and compiles without Newtonsoft.Json's types in it
        fs.writeFileSync(projectPath, setOpenApiMetadata(fs.readFileSync(projectPath, 'utf8'), root, documentPath(), { Options: '/JsonLibrary:SystemTextJson' }));
        // NSwag's target skips the generation while the client is newer than the document (Inputs/Outputs): Configure deletes the old client
        const before = spawnSync('dotnet', ['build', projectPath, '--no-restore', '-nologo'], { encoding: 'utf8' });
        expect(before.stdout).toContain('Build succeeded');
        expect(fs.readFileSync(path.join(root, 'obj', 'petstoreClient.cs'), 'utf8')).not.toContain('System.Text.Json');
        fs.rmSync(path.join(root, 'obj', 'petstoreClient.cs'));
        const again = spawnSync('dotnet', ['build', projectPath, '--no-restore', '-nologo'], { encoding: 'utf8' });
        expect(again.stdout).toContain('Build succeeded');
        expect(fs.readFileSync(path.join(root, 'obj', 'petstoreClient.cs'), 'utf8')).toContain('System.Text.Json');
    }, TIMEOUT);
});
