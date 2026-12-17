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
};

const answer = (kind: 'warning' | 'info') => async (text: string, ...buttons: string[]) => {
    env.messages.push({ kind, text, buttons });
    return env.answers.shift();
};

jest.mock('vscode', () => ({
    extensions: { getExtension: (id: string) => env.extensions.includes(id) ? { id } : undefined },
    window: { showWarningMessage: answer('warning'), showInformationMessage: answer('info') },
    commands: { executeCommand: async (...args: unknown[]) => { env.commands.push(args); } },
    env: {
        clipboard: { writeText: async (text: string) => { env.clipboard = text; } },
        openExternal: async (uri: { toString(): string }) => { env.opened.push(uri.toString()); return true; },
    },
    Uri: { parse: (text: string) => ({ toString: () => text }) },
}), { virtual: true });

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function load() {
    jest.resetModules();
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
        Object.assign(env, { extensions: [], dismissed: false, updates: [], messages: [], answers: [], commands: [], clipboard: '', opened: [] });
        // No Aspire CLI on PATH
        process.env.PATH = path.join(dir, 'bin');
        delete process.env.AspireCliPath;
        delete process.env.AspireCliBundlePath;
        mod = load();
        mod.initAspireHints({
            globalState: {
                get: () => env.dismissed,
                update: async (key: string, value: unknown) => { env.updates.push([key, value]); },
            },
        } as any);
    });
    afterEach(() => {
        process.env.PATH = savedPath;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('installedExtensions reads which C# and Aspire extensions are there', () => {
        env.extensions = ['ms-dotnettools.csharp'];
        expect(mod.installedExtensions()).toEqual({ microsoftCSharp: true, aspireExtension: false });
        env.extensions = ['muhammad-sammy.csharp', 'microsoft-aspire.aspire-vscode'];
        expect(mod.installedExtensions()).toEqual({ microsoftCSharp: false, aspireExtension: true });
    });

    describe('the missing Aspire CLI', () => {
        it('names the AppHost, the install command and get.aspire.dev; Copy puts the command on the clipboard', async () => {
            env.answers = [mod.copyCommandLabel()];
            mod.showAppHostHints(appHost);
            await flush();

            const [message] = env.messages;
            expect(message.kind).toBe('warning');
            expect(message.text).toContain('Shop.AppHost');
            expect(message.text).toContain(mod.aspireInstallCommand(process.platform));
            expect(message.buttons).toHaveLength(2);
            expect(env.clipboard).toBe(mod.aspireInstallCommand(process.platform));
        });

        it('the other button opens get.aspire.dev', async () => {
            env.answers = [undefined];
            mod.showAppHostHints(appHost);
            await flush();
            env.answers = [env.messages[0].buttons[1]];
            mod.showMissingCliAfterFailedBuild(appHost);
            await flush();
            expect(env.opened).toEqual(['https://get.aspire.dev']);
        });

        it('the install command is the official one of aspire.dev for the system', () => {
            expect(mod.aspireInstallCommand('linux')).toBe('curl -sSL https://aspire.dev/install.sh | bash');
            expect(mod.aspireInstallCommand('darwin')).toBe('curl -sSL https://aspire.dev/install.sh | bash');
            expect(mod.aspireInstallCommand('win32')).toBe('irm https://aspire.dev/install.ps1 | iex');
        });

        it('once per window session for Set as Startup Project, and once more after a failed build of the startup project', async () => {
            mod.showAppHostHints(appHost);
            mod.showAppHostHints(appHost);
            mod.showMissingCliAfterFailedBuild(appHost);
            mod.showMissingCliAfterFailedBuild(appHost);
            await flush();
            expect(env.messages.filter(m => m.kind === 'warning')).toHaveLength(2);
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
            mod.initAspireHints({ globalState: { get: () => env.dismissed, update: async (key: string, value: unknown) => { env.updates.push([key, value]); } } } as any);
            mod.showAppHostHints(appHost);
            await flush();
            expect(env.updates).toEqual([['shinobi.aspire.extensionHintDismissed', true]]);

            env.dismissed = true;
            mod = load();
            mod.initAspireHints({ globalState: { get: () => env.dismissed, update: async () => undefined } } as any);
            mod.showAppHostHints(appHost);
            await flush();
            expect(env.messages).toHaveLength(2);
        });

        it('not with the Open VSX C# extension (the Aspire extension would not debug either), nor when it is installed', async () => {
            env.extensions = ['muhammad-sammy.csharp'];
            mod.showAppHostHints(appHost);
            env.extensions = ['ms-dotnettools.csharp', 'microsoft-aspire.aspire-vscode'];
            mod = load();
            mod.initAspireHints({ globalState: { get: () => false, update: async () => undefined } } as any);
            mod.showAppHostHints(appHost);
            await flush();
            expect(env.messages).toEqual([]);
        });
    });
});
