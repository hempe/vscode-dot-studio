import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// #160: Move NuGet Feed Passwords to Secret Storage... and Remove NuGet Feed Tokens from Secret Storage...
const ui = { infos: [] as string[], warnings: [] as string[], picks: [] as { label: string; description?: string; detail?: string; picked?: boolean }[][], choose: (items: any[]) => items as any };
vi.mock('vscode', () => ({
    window: {
        showInformationMessage: async (message: string) => { ui.infos.push(message); },
        showWarningMessage: async (message: string) => { ui.warnings.push(message); },
        showErrorMessage: async (message: string) => { ui.warnings.push(message); },
        showQuickPick: async (items: any[]) => {
            ui.picks.push(items);
            return ui.choose(items);
        },
    },
}));

const where = { dir: '', home: '' };
vi.mock('../../../../services/nuget/feedAuth', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/nuget/feedAuth')>('../../../../services/nuget/feedAuth')),
    configStartDir: () => where.dir
}));
vi.mock('../../../../services/nuget/nugetCredentials', async () => {
    const actual = await vi.importActual<typeof import('../../../../services/nuget/nugetCredentials')>('../../../../services/nuget/nugetCredentials');
    return {
        ...actual,
        nugetConfigFiles: (startDir: string) => actual.nugetConfigFiles(startDir, where.home, {}),
        userConfigDir: () => actual.userConfigDir(where.home, {}),
        machineWideConfigFiles: () => [],
    };
});
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
vi.mock('../../../../services/nuget/nugetCaches', () => ({ invalidateNuGetCaches: vi.fn(async () => undefined), onNuGetCachesInvalidated: () => () => undefined }));

import { forgetFeedTokens, movablePasswords, moveTokensToSecretStorage } from '../../../../services/nuget/feedTokenCommands';
import { FeedSecrets } from '../../../../services/nuget/feedSecrets';
import { userConfigDir } from '../../../../services/nuget/nugetCredentials';

const FEED = 'https://feed.example/v3/index.json';
const secrets = {
    values: new Map<string, string>(),
    get: async (key: string) => secrets.values.get(key),
    store: async (key: string, value: string) => { secrets.values.set(key, value); },
    delete: async (key: string) => { secrets.values.delete(key); },
    onDidChange: () => ({ dispose: () => undefined }),
};
const terminals = { persistent: true, replace: () => undefined, delete: () => undefined };

const credentials = (name: string, password: string) =>
    `    <${name}>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="${password}" />\n    </${name}>\n`;

describe('moving clear-text feed passwords to Secret Storage', () => {
    let solutionConfig: string;
    let userConfig: string;

    beforeEach(async () => {
        where.dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'feedtokens-')));
        where.home = path.join(where.dir, 'home');
        // where NuGet reads the user's config below this home: ~/.nuget/NuGet, on Windows %APPDATA%\NuGet (the mock above gives no APPDATA,
        // so it is <home>\AppData\Roaming\NuGet)
        fs.mkdirSync(userConfigDir(), { recursive: true });
        userConfig = path.join(userConfigDir(), 'NuGet.Config');
        solutionConfig = path.join(where.dir, 'nuget.config');
        fs.writeFileSync(userConfig, `<configuration>\n  <packageSourceCredentials>\n${credentials('Feed', 'from-user')}${credentials('Plain', 'over-http')}  </packageSourceCredentials>\n</configuration>\n`);
        fs.writeFileSync(solutionConfig, `<configuration>\n  <packageSources>\n    <clear />\n    <add key="Feed" value="${FEED}" />\n    <add key="Plain" value="http://plain.example/v3/index.json" />\n    <add key="Var" value="https://var.example/v3/index.json" />\n  </packageSources>\n  <packageSourceCredentials>\n${credentials('Feed', 'from-solution')}${credentials('Var', '%PAT%')}${credentials('Unknown', 'no-source')}  </packageSourceCredentials>\n</configuration>\n`);
        Object.assign(ui, { infos: [], warnings: [], picks: [], choose: (items: any[]) => items });
        FeedSecrets.resetForTests();
        secrets.values.clear();
        await FeedSecrets.init(secrets as any, terminals as any, { startDir: () => where.dir, projectDirs: () => [] });
    });

    afterEach(() => {
        FeedSecrets.resetForTests();
        fs.rmSync(where.dir, { recursive: true, force: true });
    });

    it('lists the tokens of feeds the configs name, closest file first; not %VAR%, unknown sources or http:// to another machine', () => {
        expect(movablePasswords(where.dir).map(entry => `${entry.sourceName} ${entry.password} ${path.basename(entry.file)}:${entry.line}`))
            .toEqual(['Feed from-solution nuget.config:11', 'Feed from-user NuGet.Config:5']);
    });

    it('stores the password NuGet uses and takes every picked one out of its file', async () => {
        await moveTokensToSecretStorage();

        expect(ui.picks[0].map(item => [item.label, item.description, item.picked])).toEqual([['Feed', FEED, true], ['Feed', FEED, true]]);
        expect(FeedSecrets.find(FEED)).toEqual({ url: FEED, name: 'Feed', username: 'me', password: 'from-solution' });
        expect(process.env.NuGetPackageSourceCredentials_Feed).toBe('Username=me;Password=from-solution');
        expect(fs.readFileSync(solutionConfig, 'utf8')).not.toContain('from-solution');
        expect(fs.readFileSync(solutionConfig, 'utf8')).toContain('%PAT%');
        expect(fs.readFileSync(userConfig, 'utf8')).not.toContain('from-user');
        expect(fs.readFileSync(userConfig, 'utf8')).toContain('over-http');
        expect(ui.infos).toEqual(["Moved 2 passwords to VS Code's Secret Storage. Restore and build started from VS Code get them; a terminal outside VS Code does not."]);
    });

    it('moves nothing when the pick is cancelled', async () => {
        ui.choose = () => undefined;
        await moveTokensToSecretStorage();
        expect(FeedSecrets.list()).toEqual([]);
        expect(fs.readFileSync(solutionConfig, 'utf8')).toContain('from-solution');
    });

    it('says so when there is nothing to move', async () => {
        fs.writeFileSync(userConfig, '<configuration />');
        fs.writeFileSync(solutionConfig, '<configuration />');
        await moveTokensToSecretStorage();
        expect(ui.picks).toEqual([]);
        expect(ui.infos).toEqual(['No NuGet.Config of this solution has a feed password in clear text.']);
    });

    it('forgets the picked stored tokens', async () => {
        await FeedSecrets.store({ url: FEED, name: 'Feed', username: 'me', password: 'p' });
        await FeedSecrets.store({ url: 'https://other.example/v3/index.json', name: 'Other', username: 'me', password: 'q' });
        ui.choose = items => items.filter((item: { label: string }) => item.label === 'Feed');
        await forgetFeedTokens();

        expect(ui.picks[0].map(item => [item.label, item.detail])).toEqual([['Feed', 'User name: me'], ['Other', 'User name: me']]);
        expect(FeedSecrets.list().map(credential => credential.name)).toEqual(['Other']);
        expect(process.env.NuGetPackageSourceCredentials_Feed).toBeUndefined();
        expect(ui.infos).toEqual(["Removed 1 token from VS Code's Secret Storage."]);
    });
});
