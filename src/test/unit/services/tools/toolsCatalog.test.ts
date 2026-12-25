import { beforeEach, describe, expect, it, vi } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readToolCommands, readToolsState, searchTools, ToolCommandsCache, ToolsCatalogDeps } from '../../../../services/tools/toolsCatalog';

const nugetOrg = { name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true, isLocal: false };
const feed = { name: 'Team', url: 'https://feed.test/index.json', enabled: true, isLocal: false };

function deps(overrides: Partial<ToolsCatalogDeps> = {}): ToolsCatalogDeps {
    return {
        listGlobal: async () => [{ id: 'csharpier', version: '1.0.0', commands: ['csharpier'], scope: 'global' }],
        details: async id => ({ id, currentVersion: '10.0.1', description: `${id} description`, authors: ['MS'], versions: ['10.0.1', '9.0.0', '8.0.0'] }),
        sources: async () => [nugetOrg, { ...feed, enabled: false }],
        search: async () => [{ id: 'dotnet-ef', currentVersion: '10.0.1', versions: ['10.0.1'], source: 'nuget.org' }],
        download: async () => undefined,
        token: async () => undefined,
        restored: id => id !== 'dotnet-ef',
        // As the NuGet manager answers for a nuget.org package (packageAssets.test.ts tests where they come from)
        assets: async (id, version) => ({ icon: `https://api.nuget.org/v3-flatcontainer/${id}/${version}/icon`, readme: `https://api.nuget.org/v3-flatcontainer/${id}/${version}/readme` }),
        ...overrides,
    };
}

describe('the tools catalog', () => {
    let repo: string;
    beforeEach(() => {
        repo = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
        fs.writeFileSync(path.join(repo, 'dotnet-tools.json'), JSON.stringify({ version: 1, isRoot: true, tools: { 'dotnet-ef': { version: '8.0.0', commands: ['dotnet-ef'] } } }));
    });

    it('lists the repository\'s tools and the global ones, marked, with whether the local ones are restored', async () => {
        const state = await readToolsState(repo, repo, deps(), false);
        expect(state.manifests).toEqual([path.join(repo, 'dotnet-tools.json')]);
        expect(state.sources).toEqual(['nuget.org']);
        expect(state.complete).toBe(false);
        expect(state.installed).toEqual([
            expect.objectContaining({ id: 'dotnet-ef', currentVersion: '8.0.0', scope: 'local', restored: false, commands: ['dotnet-ef'], manifest: path.join(repo, 'dotnet-tools.json') }),
            expect.objectContaining({ id: 'csharpier', currentVersion: '1.0.0', scope: 'global', restored: true, commands: ['csharpier'] }),
        ]);
    });

    it('with the details: description, authors, the versions for Updates, icon and README from nuget.org', async () => {
        const state = await readToolsState(repo, repo, deps(), true);
        expect(state.complete).toBe(true);
        expect(state.installed[0]).toMatchObject({
            id: 'dotnet-ef', currentVersion: '8.0.0', description: 'dotnet-ef description', versions: ['10.0.1', '9.0.0', '8.0.0'],
            readmeUrl: 'https://api.nuget.org/v3-flatcontainer/dotnet-ef/8.0.0/readme',
            iconUrl: 'https://api.nuget.org/v3-flatcontainer/dotnet-ef/8.0.0/icon',
        });
    });

    it('takes icon and README from where the package was found (#200): none when its source has none, also when reading them fails', async () => {
        const assets = vi.fn().mockResolvedValueOnce({ icon: null, readme: null }).mockRejectedValueOnce(new Error('offline'));
        const state = await readToolsState(repo, repo, deps({ sources: async () => [feed], assets }), true);
        expect(assets).toHaveBeenCalledWith('dotnet-ef', '8.0.0', undefined);
        expect(state.installed.map(tool => [tool.iconUrl, tool.readmeUrl])).toEqual([[undefined, undefined], [undefined, undefined]]);
    });

    it('lists the tools even when a package cannot be looked up', async () => {
        const state = await readToolsState(repo, repo, deps({ details: async () => { throw new Error('offline'); } }), true);
        expect(state.installed.map(tool => tool.id)).toEqual(['dotnet-ef', 'csharpier']);
    });

    it('searches packages of type DotnetTool, with their README on nuget.org', async () => {
        const search = vi.fn(async () => [{ id: 'dotnet-ef', currentVersion: '10.0.1', versions: ['10.0.1'], source: 'nuget.org' }]);
        const results = await searchTools('ef', 'nuget.org', deps({ search }));
        expect(search).toHaveBeenCalledWith({ query: 'ef', source: 'nuget.org', packageType: 'DotnetTool', take: 50 });
        expect(results[0].readmeUrl).toBe('https://api.nuget.org/v3-flatcontainer/dotnet-ef/10.0.1/readme');
    });

    it('a private feed\'s search result keeps its feed\'s icon and gets nothing of nuget.org (#200)', async () => {
        const assets = vi.fn(async () => ({ icon: 'never', readme: 'never' }));
        const search = vi.fn(async () => [{ id: 'team-tool', currentVersion: '1.0.0', iconUrl: 'https://feed.test/icon.png', source: 'Team' }]);
        const results = await searchTools('team', '', deps({ sources: async () => [nugetOrg, feed], search, assets }));
        expect(results[0]).toMatchObject({ iconUrl: 'https://feed.test/icon.png', readmeUrl: undefined });
        expect(assets).not.toHaveBeenCalled();
    });

    it('reads the commands of a tool from its package, from the source it was found on first', async () => {
        const download = vi.fn(async (url: string) => url.includes('feed.test') ? Buffer.from('x') : undefined);
        const commands = await readToolCommands('team-tool', '1.0.0', 'Team', deps({ sources: async () => [nugetOrg, feed], download, token: async source => source.name === 'Team' ? 'secret' : undefined }),
            () => ['team-tool']);
        expect(commands).toEqual(['team-tool']);
        expect(download).toHaveBeenCalledWith(feed.url, 'team-tool', '1.0.0', 'secret');
        expect(download).toHaveBeenCalledTimes(1);
    });

    it('tries the other enabled sources when the named one does not have it, and has none when nobody does', async () => {
        const download = vi.fn(async () => undefined);
        expect(await readToolCommands('x', '1.0.0', undefined, deps({ sources: async () => [nugetOrg, feed], download }), () => ['never'])).toEqual([]);
        expect(download).toHaveBeenCalledTimes(2);
    });
});

// 1.5 review nit 13: the .NET Tools tab kept the [] of a failed download for the tab's life; Refresh did not clear it
describe('ToolCommandsCache', () => {
    it('reads a tool version once', async () => {
        const cache = new ToolCommandsCache();
        const load = vi.fn(async () => ['dotnet-ef']);
        expect(await cache.get('dotnet-ef', '9.0.0', load)).toEqual(['dotnet-ef']);
        expect(await cache.get('DOTNET-EF', '9.0.0', load)).toEqual(['dotnet-ef']);
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('does not keep a failed read (no commands, or an error): the next question reads again', async () => {
        const cache = new ToolCommandsCache();
        const load = vi.fn<() => Promise<string[]>>()
            .mockResolvedValueOnce([])
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(['dotnet-ef']);
        expect(await cache.get('dotnet-ef', '9.0.0', load)).toEqual([]);
        expect(await cache.get('dotnet-ef', '9.0.0', load)).toEqual([]);
        expect(await cache.get('dotnet-ef', '9.0.0', load)).toEqual(['dotnet-ef']);
        expect(load).toHaveBeenCalledTimes(3);
    });

    it('clear (Refresh) reads again', async () => {
        const cache = new ToolCommandsCache();
        const load = vi.fn(async () => ['a']);
        await cache.get('x', '1.0.0', load);
        cache.clear();
        await cache.get('x', '1.0.0', load);
        expect(load).toHaveBeenCalledTimes(2);
    });
});
