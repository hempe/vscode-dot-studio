const env = {
    installed: [] as string[],
    uriScheme: 'vscode',
    choice: undefined as string | undefined,
    warnings: [] as string[],
    commands: [] as unknown[][],
    settings: {} as Record<string, unknown>,
    updates: [] as unknown[][],
    infoChoice: undefined as string | undefined,
    infos: [] as string[],
    /** The folders of the enabled extensions (VS Code's extensions folder holds extensions.json, the list of installed ones) */
    extensionPaths: [] as string[],
    openListeners: [] as ((document: { languageId: string }) => void)[],
};

vi.mock('vscode', () => ({
    extensions: {
        getExtension: (id: string) => env.installed.includes(id) ? { id } : undefined,
        get all() { return env.extensionPaths.map((extensionPath, i) => ({ id: `other.extension${i}`, extensionPath })); },
    },
    env: { get uriScheme() { return env.uriScheme; } },
    window: {
        showWarningMessage: async (message: string, ...items: string[]) => {
            env.warnings.push(message);
            return items.find(i => i.startsWith(env.choice ?? '\0'));
        },
        showInformationMessage: async (message: string, ...items: string[]) => {
            env.infos.push(message);
            return items.find(i => i.startsWith(env.infoChoice ?? '\0'));
        },
    },
    workspace: {
        textDocuments: [],
        onDidOpenTextDocument: (listener: (document: { languageId: string }) => void) => {
            env.openListeners.push(listener);
            return { dispose: () => { env.openListeners = env.openListeners.filter(l => l !== listener); } };
        },
        getConfiguration: (section: string) => ({
            get: (key: string) => env.settings[`${section}.${key}`],
            update: async (key: string, value: unknown, target: unknown) => { env.updates.push([`${section}.${key}`, value, target]); },
        }),
    },
    ConfigurationTarget: { Workspace: 2 },
    commands: { executeCommand: async (...args: unknown[]) => { env.commands.push(args); } },
}));

import { beforeEach, describe, expect, it, test, vi } from "vitest";

import { waitFor } from '@testing-library/react';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { checkCSharpExtension, checkCSharpExtensionWhenDotnet, checkOmniSharpForSlnx } from '../../../../services/shared/csharpExtensionCheck';
import { dotnetFound } from '../../../../services/shared/dotnetPresence';

describe('checkCSharpExtension', () => {
    let state: Map<string, unknown>;
    const context = () => (({
        globalState: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); } }
    }) as any);

    beforeEach(() => {
        state = new Map();
        Object.assign(env, { installed: [], uriScheme: 'vscode', choice: undefined, warnings: [], commands: [], extensionPaths: [], openListeners: [] });
    });

    // #144: an .xml or .http file activates us in any folder; a frontend folder gets no .NET notification
    test('says nothing in a folder without .NET files, and warns once .NET files appear', async () => {
        const subscriptions: unknown[] = [];
        checkCSharpExtensionWhenDotnet({ ...context(), subscriptions });
        env.openListeners.forEach(listener => listener({ languageId: 'xml' }));
        env.openListeners.forEach(listener => listener({ languageId: 'http' }));
        await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: checks that nothing shows
        expect(env.warnings).toEqual([]);

        // a project file created in the folder (extension.ts: updateDotnetContext)
        dotnetFound();
        await waitFor(() => expect(env.warnings).toEqual([expect.stringContaining('A C# extension is needed')]));
        expect(subscriptions).toHaveLength(1);
    });

    test('says nothing when the host (vscode-roslyn-host) is the C# provider: no C# extension is needed then', async () => {
        env.installed = ['placeholder.csharp-language-server'];
        await checkCSharpExtension(context());
        expect(env.warnings).toEqual([]);
        // with ReSharper too: the host brings the Roslyn server our refactorings and the Error List use
        env.installed.push('JetBrains.resharper-code');
        await checkCSharpExtension(context());
        expect(env.warnings).toEqual([]);
    });

    describe('a C# extension installed but turned off', () => {
        /**
         * An extensions folder as VS Code keeps it: extensions.json listing `ids` (lowercase ids, each with its folder), the folders, an
         * enabled extension in it; `missing` are listed without a folder, `obsolete` are in `.obsolete` (uninstalled, not yet cleaned up)
         */
        const extensionsFolder = (ids: string[], { missing = [] as string[], obsolete = [] as string[], unlisted = [] as string[], everyProfile = [] as string[] } = {}) => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csharp-check-'));
            const all = [...ids, ...missing, ...obsolete];
            fs.writeFileSync(path.join(dir, 'extensions.json'), JSON.stringify(all.map(id => ({
                identifier: { id }, version: '1.0.0', relativeLocation: `${id}-1.0.0`, ...(everyProfile.includes(id) && { metadata: { isApplicationScoped: true } }),
            }))));
            // `unlisted`: a folder that only another profile's list names
            for (const id of [...ids, ...obsolete, ...unlisted]) {
                fs.mkdirSync(path.join(dir, `${id}-1.0.0`));
            }
            if (obsolete.length) {
                fs.writeFileSync(path.join(dir, '.obsolete'), JSON.stringify(Object.fromEntries(obsolete.map(id => [`${id}-1.0.0`, true]))));
            }
            const enabled = path.join(dir, 'shinobi.dotnet-1.5.0');
            fs.mkdirSync(enabled);
            return enabled;
        };

        test.each([
            ['uninstalled, not yet cleaned up (.obsolete)', { obsolete: ['muhammad-sammy.csharp'] }],
            ['listed without its folder', { missing: ['muhammad-sammy.csharp'] }],
        ])('an extension %s counts as not installed: Install', async (_name, layout) => {
            env.uriScheme = 'vscodium';
            env.extensionPaths = [extensionsFolder(['shinobi.dotnet'], layout)];
            env.choice = 'Install';
            await checkCSharpExtension(context());
            expect(env.warnings).toEqual([expect.stringContaining('Install ms-dotnettools.csharp or muhammad-sammy.csharp')]);
            expect(env.commands).toEqual([['workbench.extensions.installExtension', 'muhammad-sammy.csharp']]);
        });

        test.each([
            ['vscode', ['ms-dotnettools.csharp'], 'ms-dotnettools.csharp'],
            ['cursor', ['ms-dotnettools.csharp'], 'ms-dotnettools.csharp'],
            ['vscode', ['muhammad-sammy.csharp'], 'muhammad-sammy.csharp'],
            ['vscode', ['muhammad-sammy.csharp', 'ms-dotnettools.csharp'], 'ms-dotnettools.csharp'],
            ['vscodium', ['ms-dotnettools.csharp', 'muhammad-sammy.csharp'], 'muhammad-sammy.csharp'],
        ])('in %s with %j says %s is turned off and Show opens its page (Enable), not Install', async (uriScheme, ids, id) => {
            env.uriScheme = uriScheme;
            env.extensionPaths = [extensionsFolder(['shinobi.dotnet', ...ids])];
            env.choice = 'Show';
            await checkCSharpExtension(context());
            expect(env.warnings).toEqual([`A C# extension is needed to debug projects and update namespaces. ${id} is installed but turned off.`]);
            expect(env.commands).toEqual([['extension.open', id]]);
        });

        test('neither installed (extensions.json without them, or none found): Install as before', async () => {
            env.extensionPaths = [extensionsFolder(['shinobi.dotnet']), '/nowhere/some.extension-1.0.0'];
            env.choice = 'Install';
            await checkCSharpExtension(context());
            expect(env.warnings).toEqual([expect.stringContaining('Install ms-dotnettools.csharp or muhammad-sammy.csharp')]);
            expect(env.commands).toEqual([['workbench.extensions.installExtension', 'ms-dotnettools.csharp']]);
        });

        describe('with VS Code profiles (nit 19: the extensions folder lists only the default profile\'s)', () => {
            const NOT_ON = 'A C# extension is needed to debug projects and update namespaces. ms-dotnettools.csharp is not turned on in this VS Code profile: its page installs or enables it.';
            const TURNED_OFF = 'A C# extension is needed to debug projects and update namespaces. ms-dotnettools.csharp is installed but turned off.';
            /**
             * A user data folder as VS Code keeps it: `User/globalStorage/storage.json` naming the other profiles, each with its folder
             * `User/profiles/<location>` and, when `ids` is given, its own extensions.json (entries pointing into the shared folder)
             */
            const userData = (profiles: { ids?: string[]; useDefaultExtensions?: boolean }[]) => {
                const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csharp-check-user-'));
                const globalStorage = path.join(dir, 'User', 'globalStorage');
                fs.mkdirSync(globalStorage, { recursive: true });
                fs.writeFileSync(path.join(globalStorage, 'storage.json'), JSON.stringify({
                    profileAssociations: { workspaces: {}, emptyWindows: {} },
                    userDataProfiles: profiles.map((profile, i) => ({
                        location: `-${i}abc`, name: `Profile ${i}`, ...(profile.useDefaultExtensions && { useDefaultFlags: { extensions: true } }),
                    })),
                }));
                profiles.forEach((profile, i) => {
                    const folder = path.join(dir, 'User', 'profiles', `-${i}abc`);
                    fs.mkdirSync(folder, { recursive: true });
                    if (profile.ids) {
                        fs.writeFileSync(path.join(folder, 'extensions.json'), JSON.stringify(profile.ids.map(id => ({ identifier: { id }, version: '1.0.0', relativeLocation: `${id}-1.0.0` }))));
                    }
                });
                return { globalStorageUri: { fsPath: path.join(globalStorage, 'shinobi.dotnet') } };
            };
            const contextIn = (data: { globalStorageUri: { fsPath: string } }) => ({ ...context(), ...data }) as any;

            test.each([
                ['another profile without extensions (no extensions.json of its own)', [{}]],
                ['another profile with other extensions only', [{ ids: ['shinobi.dotnet'] }]],
                ['two other profiles, one of them with it', [{ ids: ['ms-dotnettools.csharp'] }, {}]],
            ])('installed in the default profile only, %s: does not claim "turned off", Show opens its page (Install or Enable)', async (_name, profiles) => {
                env.extensionPaths = [extensionsFolder(['shinobi.dotnet', 'ms-dotnettools.csharp'])];
                env.choice = 'Show';
                await checkCSharpExtension(contextIn(userData(profiles)));
                expect(env.warnings).toEqual([NOT_ON]);
                expect(env.commands).toEqual([['extension.open', 'ms-dotnettools.csharp']]);
            });

            test('installed in another profile only (not in the default one): not "turned off" either', async () => {
                env.extensionPaths = [extensionsFolder(['shinobi.dotnet'], { unlisted: ['ms-dotnettools.csharp'] })];
                await checkCSharpExtension(contextIn(userData([{ ids: ['ms-dotnettools.csharp'] }])));
                expect(env.warnings).toEqual([NOT_ON]);
            });

            test.each([
                ['every profile has it', [{ ids: ['ms-dotnettools.csharp'] }, { ids: ['shinobi.dotnet', 'ms-dotnettools.csharp'] }]],
                ['the other profile uses the default profile\'s extensions', [{ useDefaultExtensions: true }]],
                ['no other profile (storage.json lists none)', []],
            ])('installed in the default profile and %s: "installed but turned off" as before', async (_name, profiles) => {
                env.extensionPaths = [extensionsFolder(['shinobi.dotnet', 'ms-dotnettools.csharp'])];
                await checkCSharpExtension(contextIn(userData(profiles)));
                expect(env.warnings).toEqual([TURNED_OFF]);
            });

            test('installed for every profile ("Apply Extension to all Profiles"): "turned off" also where the profile does not list it', async () => {
                env.extensionPaths = [extensionsFolder(['shinobi.dotnet', 'ms-dotnettools.csharp'], { everyProfile: ['ms-dotnettools.csharp'] })];
                await checkCSharpExtension(contextIn(userData([{}])));
                expect(env.warnings).toEqual([TURNED_OFF]);
            });

            test('a profile\'s entry whose folder is gone from the shared folder does not count', async () => {
                env.extensionPaths = [extensionsFolder(['shinobi.dotnet'])];
                await checkCSharpExtension(contextIn(userData([{ ids: ['ms-dotnettools.csharp'] }])));
                expect(env.warnings).toEqual([expect.stringContaining('Install ms-dotnettools.csharp or muhammad-sammy.csharp')]);
            });

            test('one known as turned off wins over one maybe installed: the Open VSX one in every profile, Microsoft\'s in the default only', async () => {
                env.extensionPaths = [extensionsFolder(['shinobi.dotnet', 'ms-dotnettools.csharp', 'muhammad-sammy.csharp'])];
                await checkCSharpExtension(contextIn(userData([{ ids: ['muhammad-sammy.csharp'] }])));
                expect(env.warnings).toEqual(['A C# extension is needed to debug projects and update namespaces. muhammad-sammy.csharp is installed but turned off.']);
            });
        });

        test('next to ReSharper, Show opens the one that is turned off', async () => {
            env.installed = ['JetBrains.resharper-code'];
            env.extensionPaths = [extensionsFolder(['muhammad-sammy.csharp'])];
            env.choice = 'Show';
            await checkCSharpExtension(context());
            expect(env.commands).toEqual([['extension.open', 'muhammad-sammy.csharp']]);
        });
    });

    test.each(['ms-dotnettools.csharp', 'muhammad-sammy.csharp'])('is satisfied by %s', async id => {
        env.installed = [id];
        await checkCSharpExtension(context());
        expect(env.warnings).toEqual([]);
    });

    test.each([
        ['vscode', 'ms-dotnettools.csharp'],
        ['vscode-insiders', 'ms-dotnettools.csharp'],
        ['vscodium', 'muhammad-sammy.csharp'],
        ['cursor', 'muhammad-sammy.csharp'],
    ])('in %s installs %s', async (uriScheme, id) => {
        env.uriScheme = uriScheme;
        env.choice = 'Install';
        await checkCSharpExtension(context());
        expect(env.commands).toEqual([['workbench.extensions.installExtension', id]]);
    });

    test("stops warning after Don't Show Again", async () => {
        env.choice = "Don't";
        await checkCSharpExtension(context());
        await checkCSharpExtension(context());
        expect(env.warnings).toHaveLength(1);
        expect(env.commands).toEqual([]);
    });

    // probe/both-csharp-extensions: only the C# extension VS Code starts first runs, and that changes between starts (F5 ran netcoredbg in
    // Microsoft's VS Code, or started nothing in Code - OSS, where Microsoft's debugger refuses to run)
    describe('with both C# extensions turned on', () => {
        beforeEach(() => { env.installed = ['ms-dotnettools.csharp', 'muhammad-sammy.csharp']; });

        test.each([
            ['vscode', 'ms-dotnettools.csharp', 'muhammad-sammy.csharp'],
            ['vscodium', 'muhammad-sammy.csharp', 'ms-dotnettools.csharp'],
        ])('in %s says to keep %s and turn off %s; Show opens the page of the one to turn off', async (uriScheme, keep, turnOff) => {
            env.uriScheme = uriScheme;
            env.choice = 'Show';
            await checkCSharpExtension(context());
            expect(env.warnings).toEqual([
                `Both C# extensions are turned on: ${keep} and ${turnOff}. Only one of them runs in a window, and which one can change with every start, so F5 may use the other debugger or not start at all. Keep ${keep}, the one for this editor, and turn off ${turnOff}.`,
            ]);
            expect(env.commands).toEqual([['extension.open', turnOff]]);
        });

        test("Don't Show Again ends it, and the other warnings' Don't Show Again does not", async () => {
            state = new Map([['shinobi.csharpExtensionCheck.dismissed', true]]);
            env.choice = "Don't";
            await checkCSharpExtension(context());
            await checkCSharpExtension(context());
            expect(env.warnings).toHaveLength(1);
            expect(env.commands).toEqual([]);
        });

        test.each(['ms-dotnettools.csharp', 'muhammad-sammy.csharp'])('says nothing with only %s', async id => {
            env.installed = [id];
            await checkCSharpExtension(context());
            expect(env.warnings).toEqual([]);
        });
    });

    describe('with ReSharper for VS Code', () => {
        test.each(['ms-dotnettools.csharp', 'muhammad-sammy.csharp'])('says nothing next to %s', async id => {
            env.installed = ['JetBrains.resharper-code', id];
            await checkCSharpExtension(context());
            expect(env.warnings).toEqual([]);
        });

        test('without a C# extension says what stops working instead of only asking for an install', async () => {
            env.installed = ['JetBrains.resharper-code'];
            await checkCSharpExtension(context());
            expect(env.warnings).toEqual([expect.stringMatching(/^ReSharper for VS Code is installed without a C# extension/)]);
            expect(env.warnings[0]).toContain('refactorings');
            expect(env.warnings[0]).toContain("ReSharper's debugger");
        });

        test.each([
            ['vscode', 'ms-dotnettools.csharp'],
            ['cursor', 'muhammad-sammy.csharp'],
        ])('in %s opens the page of %s (installed but turned off: Enable; missing: Install)', async (uriScheme, id) => {
            env.installed = ['JetBrains.resharper-code'];
            env.uriScheme = uriScheme;
            env.choice = 'Show';
            await checkCSharpExtension(context());
            expect(env.commands).toEqual([['extension.open', id]]);
        });

        test("Don't Show Again ends it; a Don't Show Again of the general warning (before ReSharper came) does not", async () => {
            env.installed = ['JetBrains.resharper-code'];
            env.choice = "Don't";
            await checkCSharpExtension(context());
            await checkCSharpExtension(context());
            expect(env.warnings).toHaveLength(1);

            state = new Map([['shinobi.csharpExtensionCheck.dismissed', true]]);
            env.warnings = [];
            await checkCSharpExtension(context());
            expect(env.warnings).toHaveLength(1);
        });
    });
});

describe('checkOmniSharpForSlnx', () => {
    let n = 0;
    // Each test uses its own solution path; the warning is shown once per solution and window
    const solution = (ext: string) => `/repo/Test${++n}.${ext}`;

    beforeEach(() => {
        Object.assign(env, { choice: undefined, infoChoice: undefined, warnings: [], infos: [], commands: [], updates: [], settings: {} });
    });

    test('does nothing for .sln, without OmniSharp, or without a C# extension', async () => {
        env.settings['dotnet.server.useOmnisharp'] = true;
        await checkOmniSharpForSlnx(solution('sln'));
        env.settings['dotnet.server.useOmnisharp'] = false;
        await checkOmniSharpForSlnx(solution('slnx'));
        env.settings = {};
        await checkOmniSharpForSlnx(solution('slnx'));

        expect(env.warnings).toEqual([]);
    });

    test('switches the workspace to the Roslyn language server and offers a reload', async () => {
        env.settings['dotnet.server.useOmnisharp'] = true;
        env.choice = 'Use Roslyn';
        env.infoChoice = 'Reload Window';

        await checkOmniSharpForSlnx(solution('slnx'));

        expect(env.warnings).toEqual([expect.stringContaining('OmniSharp cannot load .slnx')]);
        expect(env.updates).toEqual([['dotnet.server.useOmnisharp', false, 2]]);
        expect(env.commands).toEqual([['workbench.action.reloadWindow']]);
    });

    test('warns only once per solution', async () => {
        env.settings['dotnet.server.useOmnisharp'] = true;
        const path = solution('slnx');

        await checkOmniSharpForSlnx(path);
        await checkOmniSharpForSlnx(path);

        expect(env.warnings).toHaveLength(1);
        expect(env.updates).toEqual([]);
    });
});

describe('language server default', () => {
    it('makes the Roslyn language server the default, so muhammad-sammy.csharp loads .slnx without OmniSharp', () => {
        const packageJson = require('../../../../../package.json');
        expect(packageJson.contributes.configurationDefaults).toEqual(expect.objectContaining({ 'dotnet.server.useOmnisharp': false }));
    });

    it("hides the C# extension's test code lenses, which run tests through VSTest and fail for Microsoft.Testing.Platform projects", () => {
        const packageJson = require('../../../../../package.json');
        expect(packageJson.contributes.configurationDefaults).toEqual(expect.objectContaining({ 'dotnet.codeLens.enableTestsCodeLens': false }));
    });
});
