vi.mock('vscode', () => ({
    window: { createOutputChannel: vi.fn(() => ({ appendLine: vi.fn(), show: vi.fn() })) },
    workspace: { workspaceFolders: [], getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
    ProgressLocation: { Notification: 15 },
    EventEmitter: class { event = vi.fn(); fire = vi.fn(); dispose = vi.fn(); },
    Uri: { file: (fsPath: string) => ({ fsPath }) },
}), { virtual: true });

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DownloadCancelled } from '../../../../services/grpc/download';
import {
    addOpenApiReference, configureOpenApiReference, OpenApiHost, openApiFormInit, removeOpenApiReference, updateOpenApiReference, viewGeneratedCode,
} from '../../../../services/openapi/openApiReferenceService';
import { parseMsbuildItems } from '../../../../services/project/items/projectItems';
import { DEFAULT_OPENAPI_SETTINGS } from '../../../../types/openApiReference';

const URL = 'https://example.com/swagger/v1/petstore.json';
const spec = (paths: object = { '/pets': { get: { operationId: 'List' } } }) => JSON.stringify({ openapi: '3.0.1', info: { title: 'Pets', version: 'v1' }, paths }, null, 2);
const csproj = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n';

describe('OpenAPI references', () => {
    let root: string;
    let dir: string;
    let projectPath: string;
    const doc = (name = 'petstore.json') => path.join(dir, 'OpenAPIs', name);
    const settings = { ...DEFAULT_OPENAPI_SETTINGS, namespace: 'Client.Pets', className: 'PetsClient' };

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'openapi-svc-')));
        dir = path.join(root, 'Client');
        fs.mkdirSync(dir);
        projectPath = path.join(dir, 'Client.csproj');
        fs.writeFileSync(projectPath, csproj);
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    /** The evaluation MSBuild would give for the project file as it is now */
    const evaluate = () => {
        const content = fs.readFileSync(projectPath, 'utf8');
        const items = [...content.matchAll(/<OpenApiReference Include="([^"]+)"/g)].map(match => ({
            Identity: match[1], FullPath: path.resolve(dir, match[1].replace(/\\/g, path.sep)),
            ...(/<SourceUri>/.test(content) ? { SourceUri: /<SourceUri>([^<]*)</.exec(content)![1] } : {}),
        }));
        return parseMsbuildItems(JSON.stringify({ Items: { OpenApiReference: items } }), dir);
    };

    const host = (overrides: Partial<OpenApiHost> = {}) => {
        const calls = { info: [] as string[], fail: [] as string[], asked: [] as string[], details: [] as string[], installed: [] as string[], uninstalled: [] as string[], reevaluated: 0, diffs: [] as string[], opened: [] as string[] };
        const fake: OpenApiHost = {
            ask: async (message, detail) => { calls.asked.push(message); calls.details.push(detail); return true; },
            info: async (message, ...buttons) => { calls.info.push(message); return buttons[0]; },
            fail: message => { calls.fail.push(message); },
            log: () => undefined,
            progress: (_title, task) => task(),
            download: async () => Buffer.from(spec()),
            items: async () => evaluate(),
            referencedPackages: async () => [...fs.readFileSync(projectPath, 'utf8').matchAll(/<PackageReference Include="([^"]+)"/g)].map(match => ({ id: match[1], version: '' })),
            latestVersion: async id => ({ 'NSwag.ApiDescription.Client': '14.8.0', 'Newtonsoft.Json': '13.0.4' } as Record<string, string>)[id],
            installPackages: async (project, packages) => {
                calls.installed.push(...packages.map(entry => `${entry.id} ${entry.version}`));
                const content = fs.readFileSync(project, 'utf8');
                fs.writeFileSync(project, content.replace('</Project>', `  <ItemGroup>\n${packages.map(entry => `    <PackageReference Include="${entry.id}" />\n`).join('')}  </ItemGroup>\n</Project>`));
                return packages.map(entry => ({ success: true, message: entry.id }));
            },
            uninstallPackage: async (project, id) => {
                calls.uninstalled.push(id);
                fs.writeFileSync(project, fs.readFileSync(project, 'utf8').replace(new RegExp(`\\s*<PackageReference Include="${id.replace(/\./g, '\\.')}"[^>]*/>`), ''));
                return [{ success: true, message: id }];
            },
            reevaluate: async () => { calls.reevaluated++; },
            showDiff: async (before, after) => { calls.diffs.push(`${before.length}|${after}`); },
            openFile: async file => { calls.opened.push(file); },
            ...overrides,
        };
        return { fake, calls };
    };

    describe('add', () => {
        test('from a URL: downloads into OpenAPIs, writes the item with SourceUri, adds NSwag and Newtonsoft.Json', async () => {
            const { fake, calls } = host();
            expect(await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, fake)).toEqual({ ok: true });
            expect(fs.readFileSync(doc(), 'utf8')).toBe(spec());
            const content = fs.readFileSync(projectPath, 'utf8');
            expect(content).toContain([
                '    <OpenApiReference Include="OpenAPIs\\petstore.json" CodeGenerator="NSwagCSharp" Namespace="Client.Pets" ClassName="PetsClient">',
                `      <SourceUri>${URL}</SourceUri>`,
                '    </OpenApiReference>',
            ].join('\n'));
            // Under Central Package Management the reference is bare: NSwag is marked as a development dependency
            expect(content).toContain('<PackageReference Include="NSwag.ApiDescription.Client">\n      <IncludeAssets>');
            expect(calls.installed).toEqual(['NSwag.ApiDescription.Client 14.8.0', 'Newtonsoft.Json 13.0.4']);
            expect(calls.reevaluated).toBe(1);
            expect(calls.info).toEqual(['OpenAPI reference petstore.json added. The client is generated when the project builds.']);
        });

        test('from a file in the project: no download, no SourceUri; outside: linked into OpenAPIs', async () => {
            fs.mkdirSync(path.join(dir, 'Specs'));
            fs.writeFileSync(path.join(dir, 'Specs', 'local.json'), spec());
            const download = vi.fn();
            const { fake } = host({ download });
            expect(await addOpenApiReference(projectPath, { kind: 'file', value: path.join(dir, 'Specs', 'local.json') }, DEFAULT_OPENAPI_SETTINGS, fake)).toEqual({ ok: true });
            fs.mkdirSync(path.join(root, 'api'));
            fs.writeFileSync(path.join(root, 'api', 'shared.yaml'), 'openapi: 3.0.1\npaths: {}\n');
            expect(await addOpenApiReference(projectPath, { kind: 'file', value: path.join(root, 'api', 'shared.yaml') }, DEFAULT_OPENAPI_SETTINGS, fake)).toEqual({ ok: true });
            const content = fs.readFileSync(projectPath, 'utf8');
            expect(content).toContain('<OpenApiReference Include="Specs\\local.json" CodeGenerator="NSwagCSharp" />\n    <OpenApiReference Include="..\\api\\shared.yaml" CodeGenerator="NSwagCSharp" Link="OpenAPIs\\shared.yaml" />');
            expect(download).not.toHaveBeenCalled();
        });

        test('refusals change nothing: a web page, not OpenAPI, a missing file, a bad namespace, the same document twice', async () => {
            const { fake } = host({ download: async () => Buffer.from('<html>sign in</html>') });
            expect(await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, fake)).toEqual({
                ok: false, message: 'https://example.com/swagger/v1/petstore.json did not send an OpenAPI document (it answered with a web page (HTML), not an OpenAPI document (a sign-in page?)). Nothing was changed.',
            });
            fs.writeFileSync(path.join(dir, 'other.json'), '{"x":1}');
            expect((await addOpenApiReference(projectPath, { kind: 'file', value: path.join(dir, 'other.json') }, settings, host().fake)).message).toMatch(/not an OpenAPI or Swagger document/);
            expect((await addOpenApiReference(projectPath, { kind: 'file', value: path.join(dir, 'missing.json') }, settings, host().fake)).message).toMatch(/does not exist/);
            expect((await addOpenApiReference(projectPath, { kind: 'url', value: URL }, { ...settings, namespace: '1bad' }, host().fake)).message).toBe('Not a valid namespace');
            expect((await addOpenApiReference(projectPath, { kind: 'url', value: 'ftp://x/a.json' }, settings, host().fake)).message).toBe('Enter an http(s) URL');
            expect(fs.readFileSync(projectPath, 'utf8')).toBe(csproj);

            const { fake: ok, calls } = host();
            await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, ok);
            const again = await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, ok);
            expect(again).toEqual({ ok: false, message: 'petstore.json is already an OpenAPI reference of Client.' });
            expect(calls.installed).toHaveLength(2);
        });

        test('add again when the packages are missing (offline the first time) adds only them', async () => {
            const { fake, calls } = host({ installPackages: async () => [{ success: false, message: 'NU1301' }] });
            expect(await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, fake)).toEqual({ ok: true });
            expect(calls.fail).toEqual(['OpenAPI reference petstore.json added, but adding its packages failed. Once the package sources can be reached, add the same reference again: that adds the missing packages.']);
            const { fake: online, calls: later } = host();
            expect(await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, online)).toEqual({ ok: true });
            expect(later.installed).toEqual(['NSwag.ApiDescription.Client 14.8.0', 'Newtonsoft.Json 13.0.4']);
            expect((fs.readFileSync(projectPath, 'utf8').match(/<OpenApiReference /g) ?? []).length).toBe(1);
        });

        test('a different document in OpenAPIs is replaced only after asking; a cancelled download changes nothing', async () => {
            fs.mkdirSync(path.join(dir, 'OpenAPIs'));
            fs.writeFileSync(doc(), 'old');
            const { fake, calls } = host({ ask: async message => { calls.asked.push(message); return false; } });
            expect(await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, fake)).toEqual({ ok: false });
            expect(calls.asked).toEqual(['OpenAPIs/petstore.json exists already.'.replace('/', path.sep)]);
            expect(fs.readFileSync(doc(), 'utf8')).toBe('old');

            const { fake: cancelled } = host({ download: async () => { throw new DownloadCancelled(); } });
            expect(await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, cancelled)).toEqual({ ok: false });
            expect(fs.readFileSync(projectPath, 'utf8')).toBe(csproj);
        });
    });

    describe('update', () => {
        const added = async () => { await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, host().fake); };

        test('unchanged: up to date; changed: written, what changed said, Show Changes opens the diff', async () => {
            await added();
            const { fake, calls } = host();
            expect(await updateOpenApiReference(projectPath, doc(), fake)).toBe(false);
            expect(calls.info).toEqual(['petstore.json is up to date.']);

            const newer = spec({ '/pets': { get: { operationId: 'List' }, post: { operationId: 'Add' } } });
            const { fake: changed, calls: changes } = host({ download: async () => Buffer.from(newer) });
            expect(await updateOpenApiReference(projectPath, doc(), changed)).toBe(true);
            expect(fs.readFileSync(doc(), 'utf8')).toBe(newer);
            expect(changes.info).toEqual([`petstore.json updated from ${URL}: 1 operation added (POST /pets). The client is generated again when the project builds.`]);
            expect(changes.diffs).toEqual([`${spec().length}|${doc()}`]);
        });

        test('Visual Studio-made: the SourceUri as written (escapes kept); a failed download leaves the document', async () => {
            fs.mkdirSync(path.join(dir, 'OpenAPIs'));
            fs.writeFileSync(doc(), spec());
            fs.writeFileSync(projectPath, csproj.replace('</Project>', '  <ItemGroup>\n    <OpenApiReference Include="OpenAPIs\\petstore.json" CodeGenerator="NSwagCSharp">\n      <SourceUri>https://x/p.json?sig=a%2Bb&amp;c=1</SourceUri>\n    </OpenApiReference>\n  </ItemGroup>\n</Project>'));
            const urls: string[] = [];
            const { fake, calls } = host({ download: async url => { urls.push(url); throw new Error('ECONNREFUSED'); } });
            expect(await updateOpenApiReference(projectPath, doc(), fake)).toBe(false);
            expect(urls).toEqual(['https://x/p.json?sig=a%2Bb&c=1']);
            expect(calls.fail).toEqual(['Updating petstore.json failed: https://x/p.json?*** could not be downloaded. petstore.json is unchanged.']);
            expect(fs.readFileSync(doc(), 'utf8')).toBe(spec());
        });

        test('without a source URL there is nothing to update from', async () => {
            fs.writeFileSync(path.join(dir, 'local.json'), spec());
            await addOpenApiReference(projectPath, { kind: 'file', value: path.join(dir, 'local.json') }, settings, host().fake);
            const { fake, calls } = host();
            expect(await updateOpenApiReference(projectPath, path.join(dir, 'local.json'), fake)).toBe(false);
            expect(calls.info).toEqual(['local.json was not added from a URL: there is nothing to update it from.']);
        });
    });

    describe('configure', () => {
        test('the form starts with the settings as written; Finish changes them in place and adds what they need', async () => {
            await addOpenApiReference(projectPath, { kind: 'url', value: URL }, { ...settings, options: '/JsonLibrary:SystemTextJson' }, host().fake);
            expect(openApiFormInit(projectPath, doc())).toEqual({
                mode: 'configure', projectName: 'Client', documentName: 'petstore.json', source: { kind: 'url', value: URL },
                settings: { ...settings, options: '/JsonLibrary:SystemTextJson' },
            });
            fs.mkdirSync(path.join(dir, 'obj'));
            fs.writeFileSync(path.join(dir, 'obj', 'petstoreClient.cs'), '// generated with the old settings');
            const { fake, calls } = host();
            const result = await configureOpenApiReference(projectPath, doc(), { ...settings, className: '', namespace: 'Other', options: '' }, fake);
            expect(result).toEqual({ ok: true });
            const content = fs.readFileSync(projectPath, 'utf8');
            expect(content).toContain('<OpenApiReference Include="OpenAPIs\\petstore.json" CodeGenerator="NSwagCSharp" Namespace="Other">');
            expect(content).not.toContain('<Options>');
            expect(calls.installed).toEqual(['Newtonsoft.Json 13.0.4']);
            // NSwag regenerates only when the document is newer than the client: the old client goes, the next build writes it again
            expect(fs.existsSync(path.join(dir, 'obj', 'petstoreClient.cs'))).toBe(false);
        });

        test('a reference the project file does not list by itself cannot be configured', async () => {
            fs.writeFileSync(projectPath, csproj.replace('</Project>', '  <ItemGroup>\n    <OpenApiReference Include="OpenAPIs\\*.json" />\n  </ItemGroup>\n</Project>'));
            expect(openApiFormInit(projectPath, doc())).toEqual({ message: 'petstore.json is not listed by itself in Client.csproj (a wildcard or a props file includes it): edit the project file.' });
        });
    });

    describe('remove', () => {
        test('the last reference: item, downloaded document and NSwag go after one question; Newtonsoft.Json stays', async () => {
            await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, host().fake);
            const { fake, calls } = host();
            expect(await removeOpenApiReference(projectPath, doc(), fake)).toBe(true);
            expect(calls.asked).toEqual(["Remove the OpenAPI reference 'petstore.json'?"]);
            expect(calls.details).toEqual(['The <OpenApiReference> item leaves Client.csproj, the downloaded OpenAPIs/petstore.json is deleted and NSwag.ApiDescription.Client is removed (no other OpenAPI reference uses it). Newtonsoft.Json stays.'.replace('OpenAPIs/', `OpenAPIs${path.sep}`)]);
            expect(fs.existsSync(doc())).toBe(false);
            expect(calls.uninstalled).toEqual(['NSwag.ApiDescription.Client']);
            const content = fs.readFileSync(projectPath, 'utf8');
            expect(content).not.toContain('OpenApiReference');
            expect(content).toContain('Newtonsoft.Json');
        });

        test('another reference left: packages stay; a document added from a file stays', async () => {
            fs.writeFileSync(path.join(dir, 'local.json'), spec());
            await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, host().fake);
            await addOpenApiReference(projectPath, { kind: 'file', value: path.join(dir, 'local.json') }, settings, host().fake);
            const { fake, calls } = host();
            expect(await removeOpenApiReference(projectPath, path.join(dir, 'local.json'), fake)).toBe(true);
            expect(calls.details).toEqual(['The <OpenApiReference> item leaves Client.csproj; local.json and the packages stay.']);
            expect(fs.existsSync(path.join(dir, 'local.json'))).toBe(true);
            expect(calls.uninstalled).toEqual([]);
        });

        test('declined: nothing changes; not listed by itself: says why', async () => {
            await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, host().fake);
            const before = fs.readFileSync(projectPath, 'utf8');
            expect(await removeOpenApiReference(projectPath, doc(), host({ ask: async () => false }).fake)).toBe(false);
            expect(fs.readFileSync(projectPath, 'utf8')).toBe(before);
            expect(fs.existsSync(doc())).toBe(true);

            const { fake, calls } = host();
            expect(await removeOpenApiReference(projectPath, doc('other.json'), fake)).toBe(false);
            expect(calls.info).toEqual(['other.json is not listed by itself in Client.csproj (a wildcard or a props file includes it): edit the project file.']);
        });
    });

    test('View Generated Code opens what NSwag wrote, or says to build first', async () => {
        await addOpenApiReference(projectPath, { kind: 'url', value: URL }, settings, host().fake);
        const { fake, calls } = host();
        await viewGeneratedCode(projectPath, doc(), fake);
        expect(calls.info).toEqual(['The client of petstore.json is generated when Client builds: build it first.']);
        fs.mkdirSync(path.join(dir, 'obj'));
        fs.writeFileSync(path.join(dir, 'obj', 'petstoreClient.cs'), '//');
        await viewGeneratedCode(projectPath, doc(), fake);
        expect(calls.opened).toEqual([path.join(dir, 'obj', 'petstoreClient.cs')]);
    });
});
