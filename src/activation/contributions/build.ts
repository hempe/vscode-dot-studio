import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { BuildConfiguration } from '../../services/build/buildConfiguration';
import { waitForLanguageServerRestore } from '../../services/build/languageServerRestore';
import * as features from '../../features/loaders';
import type { CommandContributions, RegistryIds } from './types';
import type { buildManifest } from './build.manifest';

/** The solution configuration and platform (toolbar, title bar, palette) and the Configuration Manager */
export const buildCommands: CommandContributions<RegistryIds<typeof buildManifest>> = {
    'shinobi.solution.configuration.debug': () => () => BuildConfiguration.set('Debug'),
    'shinobi.solution.configuration.release': () => () => BuildConfiguration.set('Release'),
    // The checked entries of the configuration menu; choosing the active configuration again does nothing
    'shinobi.solution.configuration.debug.active': () => () => { },
    'shinobi.solution.configuration.release.active': () => () => { },
    // Ctrl+Shift+B in a .NET window: VS Code's Run Build Task once the C# extension's restore is done (Visual Studio does not build during its
    // restore). Here and not in the task provider: VS Code drops a provider's tasks that take longer than 5 s
    'shinobi.build.runBuildTask': () => async () => {
        await waitForLanguageServerRestore();
        await vscode.commands.executeCommand('workbench.action.tasks.build');
    },
    // The SDK the solution builds with: global.json (#176)
    'shinobi.solution.selectSdk': () => async () => (await features.selectSdk()).selectSdk(),
    'shinobi.solution.selectConfiguration': () => async () => {
        const active = BuildConfiguration.active;
        const picked = await vscode.window.showQuickPick(
            BuildConfiguration.available.map(name => ({ label: name, description: name === active ? t('(current)') : undefined })),
            { placeHolder: t('Solution configuration') }
        );
        if (picked) {
            await BuildConfiguration.set(picked.label);
        }
    },
    'shinobi.solution.selectPlatform': () => async () => {
        const active = BuildConfiguration.activePlatform;
        const picked = await vscode.window.showQuickPick(
            BuildConfiguration.availablePlatforms.map(name => ({ label: name, description: name === active ? t('(current)') : undefined })),
            { placeHolder: t('Solution platform') }
        );
        if (picked) {
            await BuildConfiguration.setPlatform(picked.label);
        }
    },
    // The toolbar's configuration button: one menu for what the title bar's configuration menu offers
    'shinobi.solution.configurationMenu': () => async () => {
        const active = BuildConfiguration.active;
        const items: Array<vscode.QuickPickItem & { run?: string }> = [
            { label: t('Solution configuration'), kind: vscode.QuickPickItemKind.Separator },
            ...BuildConfiguration.available.map(name => ({ label: name, description: name === active ? t('(current)') : undefined, run: `configuration:${name}` })),
        ];
        if (BuildConfiguration.availablePlatforms.length > 1) {
            items.push({ label: t('Platform'), kind: vscode.QuickPickItemKind.Separator },
                ...BuildConfiguration.availablePlatforms.map(name => ({ label: name, description: name === BuildConfiguration.activePlatform ? t('(current)') : undefined, run: `platform:${name}` })));
        }
        items.push({ label: '', kind: vscode.QuickPickItemKind.Separator },
            { label: `$(symbol-event) ${t('Startup Profile...')}`, run: 'command:shinobi.solution.selectStartupProfile' },
            { label: `$(settings-gear) ${t('Configuration Manager...')}`, run: 'command:shinobi.configurationManager.open' });
        const picked = await vscode.window.showQuickPick(items, { placeHolder: t('Solution configuration: {0}', active) });
        const [kind, ...rest] = (picked?.run ?? '').split(':');
        const value = rest.join(':');
        if (kind === 'configuration') {
            await BuildConfiguration.set(value);
        } else if (kind === 'platform') {
            await BuildConfiguration.setPlatform(value);
        } else if (kind === 'command') {
            await vscode.commands.executeCommand(value);
        }
    },
    'shinobi.configurationManager.open': () => async () => (await features.configurationManagerPanel()).show(),
};
