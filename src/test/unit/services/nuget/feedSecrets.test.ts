import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// #160: feed tokens in VS Code's Secret Storage, handed to dotnet as NuGetPackageSourceCredentials_<name>
/** The home the configs are read from: never the real one */
const home = { dir: '' };
vi.mock('../../../../services/nuget/nugetCredentials', async () => {
    const actual = await vi.importActual<typeof import('../../../../services/nuget/nugetCredentials')>('../../../../services/nuget/nugetCredentials');
    return {
        ...actual,
        nugetConfigFiles: (startDir: string) => actual.nugetConfigFiles(startDir, home.dir, {}),
        userConfigDir: () => actual.userConfigDir(home.dir, {}),
        machineWideConfigFiles: () => [],
    };
});

import { feedKey, FeedSecrets, parseStored, secretVariables, SECRET_KEY, sourceDefinitions, StoredFeedCredential } from '../../../../services/nuget/feedSecrets';
import { readSourceCredential } from '../../../../services/nuget/nugetCredentials';

const FEED = 'https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json';
const token = (name = 'Contoso', password = 'pat', url = FEED): StoredFeedCredential => ({ url, name, username: 'me', password });

describe('secretVariables', () => {
    it('hands a stored token out under every name the configs give its URL', () => {
        const variables = secretVariables([token()], [{ name: 'Contoso', url: `${FEED}/` }, { name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json' }], new Set());
        expect([...variables]).toEqual([['NuGetPackageSourceCredentials_Contoso', { value: 'Username=me;Password=pat', url: FEED }]]);
    });

    it('matches the URL without case and trailing slashes', () => {
        expect(feedKey(' HTTPS://Feed.example/v3/index.json// ')).toBe('https://feed.example/v3/index.json');
        expect(secretVariables([token('Contoso', 'pat', 'https://FEED.example/v3/index.json')], [{ name: 'Mine', url: 'https://feed.example/v3/index.json/' }], new Set()).size).toBe(1);
    });

    it('gives a name that another config points to another URL nothing (the token would go to that feed)', () => {
        const variables = secretVariables([token()], [{ name: 'Contoso', url: FEED }, { name: 'contoso', url: 'https://evil.example/v3/index.json' }], new Set());
        expect(variables.size).toBe(0);
    });

    it('leaves a variable the user set alone, and gives http:// to another machine nothing', () => {
        expect(secretVariables([token()], [{ name: 'Contoso', url: FEED }], new Set(['NuGetPackageSourceCredentials_Contoso']), 'linux').size).toBe(0);
        expect(secretVariables([token()], [{ name: 'Contoso', url: FEED }], new Set(['nugetpackagesourcecredentials_contoso']), 'win32').size).toBe(0);
        const plain = 'http://feed.example/v3/index.json';
        expect(secretVariables([token('Plain', 'p', plain)], [{ name: 'Plain', url: plain }], new Set()).size).toBe(0);
        const local = 'http://127.0.0.1:5555/v3/index.json';
        expect(secretVariables([token('Local', 'p', local)], [{ name: 'Local', url: local }], new Set()).size).toBe(1);
    });
});

describe('parseStored', () => {
    it('reads the stored tokens and drops anything damaged', () => {
        expect(parseStored(undefined)).toEqual([]);
        expect(parseStored('not json')).toEqual([]);
        expect(parseStored(JSON.stringify({ a: token(), b: { url: 'x' }, c: null }))).toEqual([token()]);
    });
});

/** A Secret Storage in memory, with its change event */
function fakeSecrets() {
    const values = new Map<string, string>();
    const listeners: ((event: { key: string }) => void)[] = [];
    return {
        values,
        get: async (key: string) => values.get(key),
        store: async (key: string, value: string) => { values.set(key, value); },
        delete: async (key: string) => { values.delete(key); },
        onDidChange: (listener: (event: { key: string }) => void) => {
            listeners.push(listener);
            return { dispose: () => undefined };
        },
        /** Another window changed the secret */
        changeElsewhere: async (value: string) => {
            values.set(SECRET_KEY, value);
            listeners.forEach(listener => listener({ key: SECRET_KEY }));
            await new Promise(resolve => setTimeout(resolve, 0));
        },
    };
}

function fakeEnvironment() {
    const variables = new Map<string, string>();
    return {
        variables,
        persistent: true,
        replace: (name: string, value: string) => { variables.set(name, value); },
        delete: (name: string) => { variables.delete(name); },
    };
}

describe('FeedSecrets', () => {
    let dir: string;

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'feedsecrets-')));
        home.dir = path.join(dir, 'home');
        fs.writeFileSync(path.join(dir, 'nuget.config'), `<configuration><packageSources><clear /><add key="Contoso" value="${FEED}" /></packageSources></configuration>`);
        FeedSecrets.resetForTests();
    });

    afterEach(() => {
        FeedSecrets.resetForTests();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const init = async (secrets = fakeSecrets(), environment = fakeEnvironment()) => {
        await FeedSecrets.init(secrets as any, environment as any, { startDir: () => dir, projectDirs: () => [] });
        return { secrets, environment };
    };

    it('stores a token in one secret, sets the variable for this process and the terminals, not saved for later windows', async () => {
        const { secrets, environment } = await init();
        expect(environment.persistent).toBe(false);
        await FeedSecrets.store(token());

        expect(JSON.parse(secrets.values.get(SECRET_KEY)!)).toEqual({ [feedKey(FEED)]: token() });
        expect(process.env.NuGetPackageSourceCredentials_Contoso).toBe('Username=me;Password=pat');
        expect(environment.variables.get('NuGetPackageSourceCredentials_Contoso')).toBe('Username=me;Password=pat');
        expect(FeedSecrets.handsOut('Contoso')).toBe(true);
        // The manager reads it as the stored token, not as a variable of the user's
        expect(readSourceCredential('Contoso', dir, process.env, home.dir, 'linux')).toMatchObject({ kind: 'secretStorage', url: FEED, username: 'me', password: 'pat' });
    });

    it('forgets a token: the variable goes from the process and the terminals', async () => {
        const { environment } = await init();
        await FeedSecrets.store(token());
        await FeedSecrets.forget([`${FEED}/`]);

        expect(FeedSecrets.list()).toEqual([]);
        expect(process.env.NuGetPackageSourceCredentials_Contoso).toBeUndefined();
        expect(environment.variables.size).toBe(0);
    });

    it('loads the tokens stored before and follows a change from another window', async () => {
        const secrets = fakeSecrets();
        secrets.values.set(SECRET_KEY, JSON.stringify({ [feedKey(FEED)]: token() }));
        await init(secrets);
        expect(process.env.NuGetPackageSourceCredentials_Contoso).toBe('Username=me;Password=pat');

        await secrets.changeElsewhere(JSON.stringify({ [feedKey(FEED)]: token('Contoso', 'renewed') }));
        expect(process.env.NuGetPackageSourceCredentials_Contoso).toBe('Username=me;Password=renewed');
    });

    it('follows the configs: a source renamed gets the variable under its new name', async () => {
        await init();
        await FeedSecrets.store(token());
        fs.writeFileSync(path.join(dir, 'nuget.config'), `<configuration><packageSources><clear /><add key="Renamed" value="${FEED}" /></packageSources></configuration>`);
        FeedSecrets.refresh();

        expect(process.env.NuGetPackageSourceCredentials_Contoso).toBeUndefined();
        expect(process.env.NuGetPackageSourceCredentials_Renamed).toBe('Username=me;Password=pat');
    });

    it('does not replace a credential variable the user set before VS Code started', async () => {
        FeedSecrets.resetForTests(['NuGetPackageSourceCredentials_Contoso']);
        await init();
        await FeedSecrets.store(token());
        expect(process.env.NuGetPackageSourceCredentials_Contoso).toBeUndefined();
        expect(FeedSecrets.handsOut('Contoso')).toBe(false);
    });
});

describe('sourceDefinitions', () => {
    it('adds the sources of a project with its own NuGet.Config below the solution', () => {
        const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'feedsecrets-defs-')));
        try {
            home.dir = path.join(dir, 'home');
            fs.writeFileSync(path.join(dir, 'nuget.config'), `<configuration><packageSources><clear /><add key="Contoso" value="${FEED}" /></packageSources></configuration>`);
            fs.mkdirSync(path.join(dir, 'Other'));
            fs.writeFileSync(path.join(dir, 'Other', 'NuGet.Config'), '<configuration><packageSources><add key="Contoso" value="https://other.example/v3/index.json" /></packageSources></configuration>');
            fs.mkdirSync(path.join(dir, 'Plain'));
            const definitions = sourceDefinitions({ startDir: () => dir, projectDirs: () => [path.join(dir, 'Other'), path.join(dir, 'Plain')] });
            expect(definitions.map(source => `${source.name} ${source.url}`)).toEqual([`Contoso ${FEED}`, 'Contoso https://other.example/v3/index.json']);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
