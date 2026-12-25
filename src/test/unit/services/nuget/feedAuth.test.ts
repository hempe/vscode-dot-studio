import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ui = {
    warnings: [] as string[], actions: [] as string[][], details: [] as string[],
    choices: [] as (string | undefined)[], inputs: [] as string[], infos: [] as string[], opened: [] as string[],
};
const workspace = { dir: '' };

vi.mock('vscode', () => ({
    workspace: { get workspaceFolders() { return [{ uri: { fsPath: workspace.dir } }]; } },
    window: {
        showWarningMessage: async (message: string, ...items: unknown[]) => {
            ui.warnings.push(message);
            const options = typeof items[0] === 'object' ? items.shift() as { detail?: string } : undefined;
            if (options?.detail) {
                ui.details.push(options.detail);
            }
            ui.actions.push(items as string[]);
            return ui.choices.shift();
        },
        showInputBox: async () => ui.inputs.shift(),
        showInformationMessage: async (message: string) => { ui.infos.push(message); },
        showErrorMessage: async (message: string) => { ui.infos.push(message); },
        showTextDocument: async (uri: { fsPath: string }) => { ui.opened.push(uri.fsPath); },
    },
    env: { openExternal: async () => true },
    Uri: { file: (p: string) => ({ fsPath: p }), parse: (u: string) => u },
    Position: class { constructor(public line: number, public character: number) { } },
    Range: class { constructor(public start: unknown, public end: unknown) { } },
}));

/** The environment and home the credentials are read with: never the real ones */
const credentialEnv = { env: {} as NodeJS.ProcessEnv, home: '' };
vi.mock('../../../../services/nuget/nugetCredentials', async () => {
    const actual = await vi.importActual<typeof import('../../../../services/nuget/nugetCredentials')>('../../../../services/nuget/nugetCredentials');
    return {
        ...actual,
        // With the variables the stored tokens set in this process (#160), as the extension reads them
        readSourceCredential: (sourceName: string, startDir: string) => actual.readSourceCredential(sourceName, startDir,
            { ...credentialEnv.env, ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('NuGetPackageSourceCredentials_'))) },
            credentialEnv.home, 'linux'),
        machineWideConfigFiles: () => [],
        nugetConfigFiles: (startDir: string) => actual.nugetConfigFiles(startDir, credentialEnv.home, credentialEnv.env),
        userConfigDir: () => actual.userConfigDir(credentialEnv.home, credentialEnv.env),
    };
});

vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
const dpapi = { decrypt: vi.fn(async (_value: string) => undefined as string | undefined) };
vi.mock('../../../../services/nuget/dpapi', () => ({ decryptNuGetPassword: (value: string) => dpapi.decrypt(value) }));

import { basicAuth, reportRejectedAfterFailedBuild, reportRejectedCredentials, reportRejectedInOutput, restoreFeedErrors, setFeedSources } from '../../../../services/nuget/feedAuth';
import { readSourceCredential } from '../../../../services/nuget/nugetCredentials';
import { NuGetCredentialManager } from '../../../../services/nuget/nugetCredentialManager';
import { FeedSecrets, SECRET_KEY } from '../../../../services/nuget/feedSecrets';

/** Secret Storage in memory */
const secrets = {
    values: new Map<string, string>(),
    get: async (key: string) => secrets.values.get(key),
    store: async (key: string, value: string) => { secrets.values.set(key, value); },
    delete: async (key: string) => { secrets.values.delete(key); },
    onDidChange: () => ({ dispose: () => undefined }),
};
const terminals = { persistent: true, replace: () => undefined, delete: () => undefined };

describe('rejected feed credentials', () => {
    let configFile: string;

    let token = 0;

    beforeEach(() => {
        token++;
        Object.assign(ui, { warnings: [], actions: [], details: [], choices: [], inputs: [], infos: [], opened: [] });
        workspace.dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'feedauth-')));
        credentialEnv.env = {};
        credentialEnv.home = path.join(workspace.dir, 'home');
        configFile = path.join(workspace.dir, 'nuget.config');
        fs.writeFileSync(configFile, `<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <add key="Contoso" value="https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json" />
  </packageSources>
  <packageSourceCredentials>
    <Contoso>
      <add key="Username" value="me" />
      <add key="ClearTextPassword" value="expired-${token}" />
    </Contoso>
  </packageSourceCredentials>
</configuration>
`);
        setFeedSources(async () => [{ name: 'Contoso', url: 'https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', enabled: true, isLocal: false }]);
        NuGetCredentialManager.resetForTests(() => []);
        dpapi.decrypt.mockReset();
        dpapi.decrypt.mockResolvedValue(undefined);
        FeedSecrets.resetForTests();
        secrets.values.clear();
        return FeedSecrets.init(secrets as any, terminals as any, { startDir: () => workspace.dir, projectDirs: () => [] });
    });

    afterEach(() => {
        FeedSecrets.resetForTests();
        fs.rmSync(workspace.dir, { recursive: true, force: true });
    });

    it('names the feed and the file; a new token goes to Secret Storage, not into the file (#160)', async () => {
        ui.choices = ['Enter New Token...', undefined];
        ui.inputs = ['me', 'fresh'];
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/query2?q=x', 401);

        expect(ui.warnings[0]).toBe("NuGet feed 'Contoso' rejected its credentials (401 Unauthorized): the token in nuget.config has probably expired.");
        expect(JSON.parse(secrets.values.get(SECRET_KEY)!)).toEqual({
            'https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json':
                { url: 'https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', name: 'Contoso', username: 'me', password: 'fresh' },
        });
        expect(process.env.NuGetPackageSourceCredentials_Contoso).toBe('Username=me;Password=fresh');
        expect(readSourceCredential('Contoso', workspace.dir)).toMatchObject({ kind: 'secretStorage', username: 'me', password: 'fresh' });
        // The file keeps the old password until the user says otherwise
        expect(fs.readFileSync(configFile, 'utf8')).toContain(`expired-${token}`);
        expect(ui.infos[0]).toBe(`Saved the token for 'Contoso' in VS Code's Secret Storage. ${configFile} still has the old password in clear text.`);
    });

    it('takes the old clear-text password out of the file when asked (#160)', async () => {
        ui.choices = ['Enter New Token...'];
        ui.inputs = ['me', 'fresh'];
        const info = vi.spyOn((await vi.importMock<any>('vscode')).window, 'showInformationMessage').mockImplementationOnce(async (message: unknown) => {
            ui.infos.push(message as string);
            return 'Remove It from NuGet.Config';
        });
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/query2?q=x', 401);
        info.mockRestore();

        const content = fs.readFileSync(configFile, 'utf8');
        expect(content).not.toContain('expired-');
        expect(content).not.toContain('packageSourceCredentials');
        expect(content).toContain('<add key="Contoso"');
    });

    it('a stored token the feed rejects: says it is in Secret Storage and offers a new one there (#160)', async () => {
        await FeedSecrets.store({ url: 'https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', name: 'Contoso', username: 'me', password: `stale-${token}` });
        ui.choices = ['What to Do', 'Enter New Token...'];
        ui.inputs = ['me', 'renewed'];
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', 401);

        expect(ui.warnings[0]).toBe("NuGet feed 'Contoso' rejected its credentials (401 Unauthorized): the token kept in VS Code's Secret Storage has probably expired.");
        expect(ui.actions[0]).toEqual(['Enter New Token...', 'What to Do']);
        expect(ui.details[0]).toContain("Credentials: VS Code's Secret Storage");
        expect(process.env.NuGetPackageSourceCredentials_Contoso).toBe('Username=me;Password=renewed');
        expect(ui.infos[0]).toBe("Saved the token for 'Contoso' in VS Code's Secret Storage. Search or install again.");
    });

    it('a source another NuGet.Config gives another URL: the token is stored but not handed out, and the user is told (#160)', async () => {
        const project = path.join(workspace.dir, 'Other');
        fs.mkdirSync(project);
        fs.writeFileSync(path.join(project, 'nuget.config'), '<configuration><packageSources><add key="Contoso" value="https://other.example/v3/index.json" /></packageSources></configuration>');
        FeedSecrets.resetForTests();
        await FeedSecrets.init(secrets as any, terminals as any, { startDir: () => workspace.dir, projectDirs: () => [project] });
        ui.choices = ['Enter New Token...'];
        ui.inputs = ['me', 'fresh'];
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', 401);

        expect(process.env.NuGetPackageSourceCredentials_Contoso).toBeUndefined();
        expect(ui.warnings[1]).toMatch(/gives 'Contoso' another URL/);
    });

    it('reports the same problem once a minute, and opens the config at the token', async () => {
        ui.choices = ['Open NuGet.Config'];
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', 401);
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', 401);
        expect(ui.warnings).toHaveLength(1);
        expect(ui.opened).toEqual([configFile]);

        const now = Date.now();
        vi.spyOn(Date, 'now').mockReturnValue(now + 61000);
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', 401);
        expect(ui.warnings).toHaveLength(2);
        vi.restoreAllMocks();
    });

    it('finds rejected feeds in dotnet output', async () => {
        fs.writeFileSync(configFile, fs.readFileSync(configFile, 'utf8'));
        await reportRejectedInOutput('error NU1301: Unable to load the service index for source https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json.\n  Response status code does not indicate success: 401 (Unauthorized).');
        expect(ui.warnings).toEqual([expect.stringContaining("NuGet feed 'Contoso' rejected its credentials (401 Unauthorized)")]);
    });

    it('reads the NU1301 errors of a restore from project.assets.json, whole', () => {
        const assets = JSON.stringify({ version: 3, logs: [
            { code: 'NU1301', level: 'Error', message: 'Unable to load the service index for source http://127.0.0.1:5397/v3/index.json.\n  Response status code does not indicate success: 401 (Unauthorized).' },
            { code: 'NU1900', level: 'Warning', message: 'Error occurred while getting package vulnerability data' },
        ] });
        expect(restoreFeedErrors(assets)).toEqual(['Unable to load the service index for source http://127.0.0.1:5397/v3/index.json.\n  Response status code does not indicate success: 401 (Unauthorized).']);
        expect(restoreFeedErrors(JSON.stringify({ version: 3 }))).toEqual([]);
        expect(restoreFeedErrors('')).toEqual([]);
    });

    it('after a failed build: a feed that refused a project\'s restore gets the message, once; a project without a restore is skipped', async () => {
        const project = (name: string) => path.join(workspace.dir, name, `${name}.csproj`);
        const message = 'Unable to load the service index for source https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json.\n  Response status code does not indicate success: 401 (Unauthorized).';
        for (const name of ['Web', 'Core']) {
            fs.mkdirSync(path.join(workspace.dir, name, 'obj'), { recursive: true });
            fs.writeFileSync(path.join(workspace.dir, name, 'obj', 'project.assets.json'), JSON.stringify({ logs: [{ code: 'NU1301', level: 'Error', message }] }));
        }
        await reportRejectedAfterFailedBuild([project('Web'), project('Core'), project('NotRestored')]);
        expect(ui.warnings).toEqual([expect.stringContaining("NuGet feed 'Contoso' rejected its credentials (401 Unauthorized)")]);
    });

    it('after a failed build without a refused feed: says nothing', async () => {
        fs.mkdirSync(path.join(workspace.dir, 'Web', 'obj'), { recursive: true });
        fs.writeFileSync(path.join(workspace.dir, 'Web', 'obj', 'project.assets.json'), JSON.stringify({ logs: [
            { code: 'NU1301', level: 'Error', message: 'Unable to load the service index for source http://127.0.0.1:9/v3/index.json.\n  Connection refused (127.0.0.1:9)' },
            { code: 'NU1101', level: 'Error', message: 'Unable to find package Contoso.Missing.' },
        ] }));
        await reportRejectedAfterFailedBuild([path.join(workspace.dir, 'Web', 'Web.csproj')]);
        expect(ui.warnings).toEqual([]);
    });

    const encrypt = () => fs.writeFileSync(configFile, fs.readFileSync(configFile, 'utf8').replace(/<add key="ClearTextPassword" value="[^"]*" \/>/, `<add key="Password" value="AQAAANCMnd8BFdERjHoAwE${token}" />`));

    it('an encrypted password that can\'t be decrypted (not Windows, another Windows user) is named as such (#193)', async () => {
        encrypt();
        ui.choices = [undefined];
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', 401);
        expect(ui.warnings[0]).toBe("NuGet feed 'Contoso' needs credentials (401 Unauthorized): its password in nuget.config is encrypted (Windows DPAPI), which only the Windows user who saved it can read. Enter New Token keeps a new one in VS Code's Secret Storage.");
        expect(ui.actions[0]).toEqual(['Enter New Token...', 'Open NuGet.Config', 'What to Do']);
    });

    it('an encrypted password that was decrypted (Windows) and rejected has probably expired, like a ClearTextPassword (#193)', async () => {
        encrypt();
        dpapi.decrypt.mockResolvedValue('old-pat');
        ui.choices = [undefined];
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', 401);
        expect(ui.warnings[0]).toBe("NuGet feed 'Contoso' rejected its credentials (401 Unauthorized): the token in nuget.config has probably expired.");
    });

    it('no credentials but a credential plugin: says to sign in and offers Sign In first (#194)', async () => {
        fs.writeFileSync(configFile, fs.readFileSync(configFile, 'utf8').replace(/<packageSourceCredentials>[\s\S]*<\/packageSourceCredentials>/, ''));
        NuGetCredentialManager.resetForTests(() => [{ file: '/plugins/CredentialProvider.Microsoft.dll', command: 'dotnet', args: [] }]);
        ui.choices = [undefined];
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', 401);
        expect(ui.warnings[0]).toBe("NuGet feed 'Contoso' needs you to sign in (401 Unauthorized): no NuGet.Config has credentials for it, and the credential provider has no saved sign-in.");
        expect(ui.actions[0]).toEqual(['Sign In', 'Enter Token...', 'What to Do']);
    });

    it('a rejected ClearTextPassword offers no Sign In, plugin or not', async () => {
        NuGetCredentialManager.resetForTests(() => [{ file: '/plugins/CredentialProvider.Microsoft.dll', command: 'dotnet', args: [] }]);
        ui.choices = [undefined];
        await reportRejectedCredentials('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', 401);
        expect(ui.actions[0]).not.toContain('Sign In');
    });

    it('sends what NuGet sends: Basic with user name and password', () => {
        expect(basicAuth({ kind: 'clearText', file: 'f', line: 1, username: 'me', password: 'pat' })).toBe(Buffer.from('me:pat').toString('base64'));
        expect(basicAuth({ kind: 'none' })).toBeUndefined();
        expect(basicAuth({ kind: 'environment', variable: 'v', username: 'az', password: 'p' })).toBe(Buffer.from('az:p').toString('base64'));
    });

    const writeVariableConfig = () => fs.writeFileSync(configFile, fs.readFileSync(configFile, 'utf8').replace(/value="expired-\d+"/, 'value="%AZDO_PAT%"'));
    const url = 'https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json';

    it('a password kept in %VAR%: names the variable, offers no new token, leaves the reference alone (#159)', async () => {
        writeVariableConfig();
        credentialEnv.env = { AZDO_PAT: `old-${token}` };
        expect(readSourceCredential('Contoso', workspace.dir)).toMatchObject({ password: `old-${token}` });
        ui.choices = ['What to Do'];
        await reportRejectedCredentials(url, 401);

        expect(ui.warnings[0]).toBe("NuGet feed 'Contoso' rejected its credentials (401 Unauthorized): the password in nuget.config comes from the environment variable AZDO_PAT, whose token has probably expired. Set it to a new token and restart VS Code.");
        expect(ui.actions[0]).toEqual(['Open NuGet.Config', 'What to Do']);
        expect(ui.actions[1]).not.toContain('Enter New Token...');
        expect(fs.readFileSync(configFile, 'utf8')).toContain('value="%AZDO_PAT%"');
    });

    it('a %VAR% that is not set says so', async () => {
        writeVariableConfig();
        await reportRejectedCredentials(url, 401);
        expect(ui.warnings[0]).toBe("NuGet feed 'Contoso' rejected its credentials (401 Unauthorized): the password in nuget.config comes from the environment variable AZDO_PAT, which is not set for VS Code. Set it and restart VS Code.");
    });

    it('credentials from NuGetPackageSourceCredentials_<name>: names the variable, no file, no new token (#159)', async () => {
        credentialEnv.env = { NuGetPackageSourceCredentials_Contoso: `Username=az;Password=env-${token}` };
        ui.choices = ['What to Do'];
        await reportRejectedCredentials(url, 401);

        expect(ui.warnings[0]).toBe("NuGet feed 'Contoso' rejected its credentials (401 Unauthorized): they come from the environment variable NuGetPackageSourceCredentials_Contoso, which NuGet uses before any NuGet.Config. Set it to Username=...;Password=<new token> and restart VS Code.");
        expect(ui.actions[0]).toEqual(['What to Do']);
        expect(ui.details[0]).toContain('Credentials: environment variable NuGetPackageSourceCredentials_Contoso');
        expect(fs.readFileSync(configFile, 'utf8')).toContain(`value="expired-${token}"`);
    });
});
