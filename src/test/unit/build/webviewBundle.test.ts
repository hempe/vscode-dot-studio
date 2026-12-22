import * as path from 'path';

// The webview HTML shells forbid eval in their Content Security Policy (script-src with a nonce only),
// so the webview bundles must not be built with an eval source map: the views would stay empty
describe('webview bundles', () => {
    it('are built without eval', () => {
        const configs = require(path.join(__dirname, '../../../../webpack.config.js'));
        const webview = (Array.isArray(configs) ? configs : [configs]).find((config: { name?: string }) => config.name === 'webview');
        expect(webview).toBeDefined();
        expect(String(webview.devtool)).not.toMatch(/eval/);
    });
});

// Webviews run in a browser: `vscode` and Node's modules don't exist there. A webview that imports one, even
// through shared code, doesn't build ("Can't resolve 'util'") and the views stay empty. Build them for real.
describe('webview bundles build', () => {
    it('without errors', done => {
        // webpack runs in Node; the tests run in jsdom, which lacks these
        (globalThis as any).setImmediate ??= (fn: (...args: unknown[]) => void, ...args: unknown[]) => setTimeout(fn, 0, ...args);
        (globalThis as any).clearImmediate ??= (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle);
        const webpack = require('webpack');
        const os = require('os') as typeof import('os');
        const fs = require('fs') as typeof import('fs');
        const configs = require(path.join(__dirname, '../../../../webpack.config.js'));
        const webview = (Array.isArray(configs) ? configs : [configs]).find((config: { name?: string }) => config.name === 'webview');
        const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'webview-build-')));
        webpack({ ...webview, mode: 'development', output: { ...webview.output, path: out } }, (error: Error | null, stats: any) => {
            fs.rmSync(out, { recursive: true, force: true });
            expect(error).toBeNull();
            expect(stats.hasErrors() ? stats.toJson({ all: false, errors: true }).errors.map((e: { message: string }) => e.message.split('\n')[0]) : []).toEqual([]);
            done();
        });
    }, 180000);
});

// The extension host has no window or document: code shared with the webviews (the NuGet view's shared.ts, the message
// types) must not touch them when loaded, or activation fails with "window is not defined". Build the host bundle and load
// it in plain Node with a stand-in for `vscode`. The same build shows what the activation loads: the features of
// src/features/loaders.ts are chunks of their own (out/chunks), loaded when first used, not part of extension.js.
describe('extension bundle', () => {
    const fs = require('fs') as typeof import('fs');
    const os = require('os') as typeof import('os');
    let out = '';
    let built: { error: Error | null; errors: string[]; mainModules: string[]; chunkFiles: string[] };

    beforeAll(done => {
        (globalThis as any).setImmediate ??= (fn: (...args: unknown[]) => void, ...args: unknown[]) => setTimeout(fn, 0, ...args);
        (globalThis as any).clearImmediate ??= (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle);
        const webpack = require('webpack');
        const configs = require(path.join(__dirname, '../../../../webpack.config.js'));
        const extension = (Array.isArray(configs) ? configs : [configs]).find((config: { name?: string }) => config.name === 'extension');
        out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'extension-build-')));
        webpack({ ...extension, mode: 'development', output: { ...extension.output, path: out } }, (error: Error | null, stats: any) => {
            const json = stats?.toJson({ errors: true, chunks: true, chunkModules: true, modules: false, assets: false, reasons: false, source: false }) ?? { errors: [], chunks: [] };
            const main = (json.chunks ?? []).find((chunk: { names: string[] }) => chunk.names.includes('main'));
            const chunksDir = path.join(out, 'chunks');
            built = {
                error,
                errors: (json.errors ?? []).map((e: { message: string }) => e.message.split('\n')[0]),
                mainModules: (main?.modules ?? []).map((m: { name?: string; identifier: string }) => m.name ?? m.identifier),
                chunkFiles: fs.existsSync(chunksDir) ? fs.readdirSync(chunksDir).filter(file => file.endsWith('.js')) : [],
            };
            done();
        });
    }, 180000);

    afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

    it('builds without errors', () => {
        expect(built.error).toBeNull();
        expect(built.errors).toEqual([]);
    });

    it('loads in Node without a window', () => {
        const { spawnSync } = require('child_process') as typeof import('child_process');
        const script = `
            const Module = require('module');
            const load = Module._load;
            const stand = () => new Proxy(function () {}, { get: (_t, key) => key === 'then' ? undefined : stand(), apply: () => stand(), construct: () => stand() });
            Module._load = function (request, ...rest) { return request === 'vscode' ? stand() : load.call(this, request, ...rest); };
            const exported = require(${JSON.stringify(path.join(out, 'extension.js'))});
            if (typeof exported.activate !== 'function') { throw new Error('no activate'); }
        `;
        const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });
        expect(result.stderr).not.toMatch(/window is not defined|document is not defined/);
        expect(result.status).toBe(0);
    });

    // A static import of one of these from the startup code (extension.ts and what it imports) puts the feature back into extension.js
    it.each([
        'webview/providers/PublishPanel.ts',
        'webview/providers/ProjectPropertiesPanel.ts',
        'webview/providers/FilePropertiesPanel.ts',
        'webview/providers/ConfigurationManagerPanel.ts',
        'webview/providers/StartupProjectsPanel.ts',
        'webview/providers/DotnetToolsPanel.ts',
        'webview/providers/ScaffoldWizardPanel.ts',
        'services/aspire/orchestrationCommand.ts',
        'features/httpClient/httpClientFeature.ts',
        'features/endpoints/endpointsFeature.ts',
        'webview/providers/OptionsPanel.ts',
        'webview/providers/TemplateWizardPanel.ts',
        'webview/providers/RefactoringPanel.ts',
        'services/refactoring/typeRefactoring.ts',
        'services/refactoring/extractMethodChecked.ts',
        'webview/providers/NuGetCustomEditorProvider.ts',
        'services/nuget/nugetManagerService.ts',
        'services/nuget/projectFileNuGet.ts',
        'services/nuget/nugetV3Service.ts',
        'webview/providers/ResxEditorProvider.ts',
        'services/testing/testExplorer.ts',
        'services/code/codeCleanup/codeCleanup.ts',
        'services/code/namespaceSync/runSyncNamespaces.ts',
        'services/entityFramework/efCommands.ts',
        'webview/providers/ReverseEngineerPanel.ts',
        'services/entityFramework/reverseEngineer.ts',
        // The tree only asks whether a project has efpt.config.json (efptConfigFiles.ts)
        'services/entityFramework/efptConfig.ts',
        'services/serviceReferences/serviceReferenceService.ts',
        'services/grpc/grpcReferenceService.ts',
        'webview/providers/ServiceReferenceConfigPanel.ts',
        'services/nuget/convertToCentralCommand.ts',
        'services/debug/attach/attachToProcess.ts',
        'services/debug/hotReload/startWithHotReload.ts',
        'webview/providers/ExceptionSettingsPanel.ts',
        'services/debug/exceptionSettings/exceptionSettingsCommands.ts',
        'services/debug/exceptionSettings/exceptionCatalog.ts',
    ])('loads %s when first used, not at activation', source => {
        expect(built.mainModules.length).toBeGreaterThan(0);
        expect(built.mainModules.filter(name => name.endsWith(source))).toEqual([]);
    });

    it('writes the features into chunks/ by name', () => {
        expect(built.chunkFiles).toEqual(expect.arrayContaining(['publish.js', 'refactoring.js', 'nuget.js', 'testing.js', 'template-wizard.js', 'dotnet-tools.js', 'http-client.js', 'endpoints.js', 'exception-settings.js']));
    });
});

// The package takes only the files .vscodeignore lets in: without the chunks every feature of src/features/loaders.ts fails to load
describe('.vscodeignore', () => {
    it('packs the chunks next to extension.js', () => {
        const fs = require('fs') as typeof import('fs');
        const lines = fs.readFileSync(path.join(__dirname, '../../../../.vscodeignore'), 'utf8').split('\n').map(line => line.trim());
        expect(lines).toContain('!out/chunks/*.js');
    });
});

// Types the Project Properties webview shares with the extension host: kept in files without runtime imports, so
// importing them can never pull Node (`util`, `fs`) or `vscode` into a webview bundle
describe('webview-shared type files', () => {
    it.each(['types/launchSettings.ts', 'types/propertyStatus.ts', 'types/projectProperties.ts'])('%s has no runtime imports', file => {
        const fs = require('fs') as typeof import('fs');
        const text = fs.readFileSync(path.join(__dirname, '../../..', file), 'utf8');
        const imports = text.split('\n').filter(line => /^\s*(import|export)\b.*\bfrom\s/.test(line));
        expect(imports.filter(line => !/^\s*(import|export)\s+type\b/.test(line))).toEqual([]);
    });
});
