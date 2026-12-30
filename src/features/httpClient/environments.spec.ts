import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { findProjectFolder, parseDotenv, environmentNames, environmentValues, findEnvironmentFile, flattenSecrets, loadEnvironments, userSecretsFile, userSecretsIdOf } from './environments';

// 1.5 review nit 16: an unreadable folder or project next to http-client.env.json failed Send Request with a raw error
describe('userSecretsIdOf', () => {
    let root: string;
    beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'usersecrets-')); });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    it('the UserSecretsId of the project in the folder', () => {
        fs.writeFileSync(path.join(root, 'Api.csproj'), '<Project><PropertyGroup><UserSecretsId> abc-123 </UserSecretsId></PropertyGroup></Project>');
        expect(userSecretsIdOf(root)).toBe('abc-123');
    });

    it('none without a project, without the property, or when the folder or project cannot be read', () => {
        expect(userSecretsIdOf(root)).toBeUndefined();
        expect(userSecretsIdOf(path.join(root, 'missing'))).toBeUndefined();
        // a folder named like a project: reading it fails (EISDIR)
        fs.mkdirSync(path.join(root, 'Api.csproj'));
        expect(userSecretsIdOf(root)).toBeUndefined();
    });
});

describe('environments (http-client.env.json)', () => {
    const shared = JSON.stringify({
        $shared: { HostAddress: 'https://localhost:7293', Port: 1 },
        dev1: { username: 'dev1user' },
        staging: { username: 'staginguser', HostAddress: 'https://staging.contoso.com' },
    });

    it('lists the environments of both files, without $shared', () => {
        expect(environmentNames({ file: shared, user: JSON.stringify({ mine: {}, dev1: {} }) })).toEqual(['dev1', 'staging', 'mine']);
    });

    it('$shared is the default, the environment overrides it, the .user file overrides both', () => {
        const user = JSON.stringify({ staging: { username: 'me' }, $shared: { Port: 2 } });
        expect(environmentValues({ file: shared, user }, 'dev1', () => ({ error: 'x' }))).toEqual({
            HostAddress: 'https://localhost:7293', Port: '2', username: 'dev1user',
        });
        expect(environmentValues({ file: shared, user }, 'staging', () => ({ error: 'x' }))).toEqual({
            HostAddress: 'https://staging.contoso.com', Port: '2', username: 'me',
        });
    });

    it('no environment chosen: only $shared', () => {
        expect(environmentValues({ file: shared }, undefined, () => ({ error: 'x' }))).toEqual({ HostAddress: 'https://localhost:7293', Port: '1' });
    });

    it('a value with a provider goes to the secret reader', () => {
        const file = JSON.stringify({ dev: { ApiKey: { provider: 'AspnetUserSecrets', secretName: 'config:ApiKeyDev' } } });
        const values = environmentValues({ file }, 'dev', secret => secret.secretName === 'config:ApiKeyDev' ? 'k3y' : { error: 'no' });
        expect(values).toEqual({ ApiKey: 'k3y' });
    });

    it('a broken file reads as no environments (with comments allowed, as Visual Studio)', () => {
        expect(environmentNames({ file: '{ nope' })).toEqual([]);
        expect(environmentNames({ file: '{ // c\n "dev": {}, }' })).toEqual(['dev']);
    });

    it('finds the nearest http-client.env.json from the .http file\'s folder up', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'envfind-'));
        try {
            fs.mkdirSync(path.join(root, 'a/b'), { recursive: true });
            fs.writeFileSync(path.join(root, 'http-client.env.json'), '{}');
            expect(findEnvironmentFile(path.join(root, 'a/b'))).toBe(path.join(root, 'http-client.env.json'));
            fs.writeFileSync(path.join(root, 'a/http-client.env.json'), '{"dev":{}}');
            fs.writeFileSync(path.join(root, 'a/http-client.env.json.user'), '{"mine":{}}');
            expect(findEnvironmentFile(path.join(root, 'a/b'))).toBe(path.join(root, 'a/http-client.env.json'));
            expect(environmentNames(loadEnvironments(path.join(root, 'a/b'))!)).toEqual(['dev', 'mine']);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});

describe('user secrets', () => {
    it('the secrets.json of a UserSecretsId, per platform', () => {
        expect(userSecretsFile('abc', 'linux', { HOME: '/home/u' })).toBe(path.join('/home/u', '.microsoft', 'usersecrets', 'abc', 'secrets.json'));
        expect(userSecretsFile('abc', 'win32', { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }))
            .toBe(path.join('C:\\Users\\u\\AppData\\Roaming', 'Microsoft', 'UserSecrets', 'abc', 'secrets.json'));
    });

    it('nested secrets read as config:key names', () => {
        expect(flattenSecrets({ config: { ApiKeyDev: 'k', n: 1 }, 'flat:key': 'v' })).toEqual({ 'config:ApiKeyDev': 'k', 'config:n': '1', 'flat:key': 'v' });
    });
});

describe('.env files ($dotenv)', () => {
    it('reads NAME=value lines, quotes taken off, comments skipped', () => {
        expect(parseDotenv('# c\nUSERNAME=userFromDotenv\nQUOTED="a b"\nexport X = 1\n\nSINGLE=\'s\''))
            .toEqual({ USERNAME: 'userFromDotenv', QUOTED: 'a b', X: '1', SINGLE: 's' });
    });

    it('the project folder: the nearest folder up with a project file, else the .http file\'s', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'projfind-'));
        try {
            fs.mkdirSync(path.join(root, 'Api/Requests'), { recursive: true });
            fs.writeFileSync(path.join(root, 'Api/Api.csproj'), '<Project />');
            expect(findProjectFolder(path.join(root, 'Api/Requests'))).toBe(path.join(root, 'Api'));
            expect(findProjectFolder(root)).toBe(root);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
