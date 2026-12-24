import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const env = {
    extensions: [] as string[],
    dismissed: false,
    updates: [] as Array<[string, unknown]>,
    messages: [] as Array<{ kind: 'warning' | 'info'; text: string; buttons: string[] }>,
    /** The button the next message answers with */
    answers: [] as Array<string | undefined>,
    commands: [] as unknown[][],
    clipboard: '',
    opened: [] as string[],
    toolRequests: [] as unknown[],
    installScope: undefined as 'global' | undefined,
    prepended: [] as Array<[string, string]>,
};

const answer = (kind: 'warning' | 'info') => async (text: string, ...buttons: string[]) => {
    env.messages.push({ kind, text, buttons });
    return env.answers.shift();
};

vi.mock('../../../../../services/tools/toolInstallOffer', () => ({
    ensureTool: async (request: unknown) => {
        env.toolRequests.push(request);
        return env.installScope;
    },
}));

vi.mock('vscode', () => ({
    extensions: { getExtension: (id: string) => env.extensions.includes(id) ? { id } : undefined },
    window: { showWarningMessage: answer('warning'), showInformationMessage: answer('info') },
    commands: { executeCommand: async (...args: unknown[]) => { env.commands.push(args); } },
    env: {
        clipboard: { writeText: async (text: string) => { env.clipboard = text; } },
        openExternal: async (uri: { toString(): string }) => { env.opened.push(uri.toString()); return true; },
    },
    Uri: { parse: (text: string) => ({ toString: () => text }) },
}), { virtual: true });

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0)); // deliberate: drains the promise chain of fully mocked calls (no timer, no I/O): one macrotask is enough, on any machine

function load() {
    vi.resetModules();
    return require('../../../../../services/debug/aspire/aspireHints') as typeof import('../../../../../services/debug/aspire/aspireHints');
}

describe('aspireHints', () => {
    let dir: string;
    let appHost: string;
    let mod: ReturnType<typeof load>;
    const savedPath = process.env.PATH;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aspire-hints-'));
        appHost = path.join(dir, 'Shop.AppHost', 'Shop.AppHost.csproj');
        fs.mkdirSync(path.dirname(appHost));
        fs.writeFileSync(appHost, '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" Version="17.0.2" /></ItemGroup></Project>');
        Object.assign(env, { extensions: [], dismissed: false, updates: [], messages: [], answers: [], commands: [], clipboard: '', opened: [], toolRequests: [], installScope: undefined, prepended: [] });
        process.env.DOTNET_CLI_HOME = path.join(dir, 'cli-home');
        // No Aspire CLI on PATH
        process.env.PATH = path.join(dir, 'bin');
        delete process.env.AspireCliPath;
        delete process.env.AspireCliBundlePath;
        mod = load();
        mod.initAspireHints(context());
    });
    const context = () => ({
        globalState: {
            get: () => env.dismissed,
            update: async (key: string, value: unknown) => { env.updates.push([key, value]); },
        },
        environmentVariableCollection: { prepend: (name: string, value: string) => { env.prepended.push([name, value]); } },
    } as any);
    const toolsDir = () => path.join(dir, 'cli-home', '.dotnet', 'tools');
    const installGlobalCli = () => {
        fs.mkdirSync(toolsDir(), { recursive: true });
        fs.writeFileSync(path.join(toolsDir(), process.platform === 'win32' ? 'aspire.exe' : 'aspire'), '');
    };
    afterEach(() => {
        process.env.PATH = savedPath;
        delete process.env.DOTNET_CLI_HOME;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('installedExtensions reads which C# and Aspire extensions are there', () => {
        env.extensions = ['ms-dotnettools.csharp'];
        expect(mod.installedExtensions()).toEqual({ microsoftCSharp: true, aspireExtension: false });
        env.extensions = ['muhammad-sammy.csharp', 'microsoft-aspire.aspire-vscode'];
        expect(mod.installedExtensions()).toEqual({ microsoftCSharp: false, aspireExtension: true });
    });

    describe('the missing Aspire CLI', () => {
        it('offers to install the Aspire CLI as a global .NET tool, in the AppHost\'s Aspire version', async () => {
            mod.showAppHostHints(appHost);
            await flush();

            expect(env.toolRequests).toEqual([{
                packageId: 'Aspire.Cli',
                cwd: path.dirname(appHost),
                scopes: ['global'],
                version: '17.0.2',
                question: "Shop.AppHost is an Aspire AppHost and builds only with the Aspire CLI, which is not installed. Install it as a global .NET tool (dotnet tool install -g Aspire.Cli --version 17.0.2)? Microsoft's install script is on get.aspire.dev.",
            }]);
            // No copy-a-command notification any more
            expect(env.messages).toEqual([]);
            expect(env.clipboard).toBe('');
        });

        it('without an exact AppHost version: the newest CLI', async () => {
            fs.writeFileSync(appHost, '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" Version="[17.0.0, )" /></ItemGroup></Project>');
            mod.showAppHostHints(appHost);
            await flush();
            expect(env.toolRequests).toEqual([expect.objectContaining({
                version: undefined,
                question: "Shop.AppHost is an Aspire AppHost and builds only with the Aspire CLI, which is not installed. Install it as a global .NET tool (dotnet tool install -g Aspire.Cli)? Microsoft's install script is on get.aspire.dev.",
            })]);
        });

        it('after the install the tools folder goes onto PATH (this window and its terminals and tasks), and it says so', async () => {
            env.installScope = 'global';
            installGlobalCli();
            mod.showAppHostHints(appHost);
            await flush();

            expect(process.env.PATH?.split(path.delimiter)[0]).toBe(toolsDir());
            expect(env.prepended).toEqual([['PATH', `${toolsDir()}${path.delimiter}`]]);
            expect(env.messages).toEqual([{ kind: 'info', text: 'The Aspire CLI is installed as a global .NET tool; Shop.AppHost builds with it now.', buttons: [] }]);
        });

        it('a global Aspire CLI whose folder is not on PATH (VS Code started before the install) counts, and its folder goes onto PATH at start', async () => {
            installGlobalCli();
            mod = load();
            mod.initAspireHints(context());
            expect(env.prepended).toEqual([['PATH', `${toolsDir()}${path.delimiter}`]]);
            mod.showAppHostHints(appHost);
            mod.showMissingCliAfterFailedBuild(appHost);
            await flush();
            expect(env.toolRequests).toEqual([]);
        });

        it('once per window session for Set as Startup Project, and once more after a failed build of the startup project', async () => {
            mod.showAppHostHints(appHost);
            mod.showAppHostHints(appHost);
            mod.showMissingCliAfterFailedBuild(appHost);
            mod.showMissingCliAfterFailedBuild(appHost);
            await flush();
            expect(env.toolRequests).toHaveLength(2);
        });

        it('nothing when aspire is on PATH, or for an AppHost that builds without it (Aspire 9 or 13), or for another project', async () => {
            fs.mkdirSync(path.join(dir, 'bin'));
            fs.writeFileSync(path.join(dir, 'bin', process.platform === 'win32' ? 'aspire.exe' : 'aspire'), '');
            mod.showAppHostHints(appHost);
            mod.showMissingCliAfterFailedBuild(appHost);
            fs.rmSync(path.join(dir, 'bin'), { recursive: true });

            fs.writeFileSync(appHost, '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" Version="13.6.5" /></ItemGroup></Project>');
            mod.showAppHostHints(appHost);
            mod.showMissingCliAfterFailedBuild(appHost);
            mod.showMissingCliAfterFailedBuild(path.join(dir, 'Web', 'Web.csproj'));
            await flush();
            expect(env.messages).toEqual([]);
            expect(env.toolRequests).toEqual([]);
        });
    });

    describe("Microsoft's Aspire extension", () => {
        beforeEach(() => {
            fs.mkdirSync(path.join(dir, 'bin'));
            fs.writeFileSync(path.join(dir, 'bin', process.platform === 'win32' ? 'aspire.exe' : 'aspire'), '');
        });

        it("with only Microsoft's C# extension: suggests it, Install installs it", async () => {
            env.extensions = ['ms-dotnettools.csharp'];
            env.answers = [mod.installLabel()];
            mod.showAppHostHints(appHost);
            await flush();

            expect(env.messages).toHaveLength(1);
            expect(env.messages[0].kind).toBe('info');
            expect(env.messages[0].text).toContain('Shop.AppHost');
            expect(env.commands).toEqual([['workbench.extensions.installExtension', 'microsoft-aspire.aspire-vscode']]);
        });

        it("Don't Ask Again is remembered; Not Now asks again in the next window session only", async () => {
            env.extensions = ['ms-dotnettools.csharp'];
            env.answers = [undefined];
            mod.showAppHostHints(appHost);
            mod.showAppHostHints(appHost);
            await flush();
            expect(env.messages).toHaveLength(1);

            env.answers = [env.messages[0].buttons[env.messages[0].buttons.length - 1]];
            mod = load();
            mod.initAspireHints(context());
            mod.showAppHostHints(appHost);
            await flush();
            expect(env.updates).toEqual([['shinobi.aspire.extensionHintDismissed', true]]);

            env.dismissed = true;
            mod = load();
            mod.initAspireHints({ ...context(), globalState: { get: () => env.dismissed, update: async () => undefined } });
            mod.showAppHostHints(appHost);
            await flush();
            expect(env.messages).toHaveLength(2);
        });

        it('not with the Open VSX C# extension (the Aspire extension would not debug either), nor when it is installed', async () => {
            env.extensions = ['muhammad-sammy.csharp'];
            mod.showAppHostHints(appHost);
            env.extensions = ['ms-dotnettools.csharp', 'microsoft-aspire.aspire-vscode'];
            mod = load();
            mod.initAspireHints({ ...context(), globalState: { get: () => false, update: async () => undefined } });
            mod.showAppHostHints(appHost);
            await flush();
            expect(env.messages).toEqual([]);
        });
    });
});
