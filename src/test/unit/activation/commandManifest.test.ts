// package.json's commands are generated from the features' declarations (src/activation/contributions/*.manifest.ts) by
// `npm run generate:manifest`, the way core/contextMenus.ts generates the Solution Explorer's (`npm run generate:menus`).
import { describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as path from 'path';
import { applyCommandContributions, buildCommandNls, commandManifest } from '../../../activation/contributions/commandManifest';

vi.mock('vscode', () => ({ commands: { registerCommand: () => ({ dispose: () => undefined }) } }));

// After the mock (vi.mock is hoisted above the imports): the registry's modules import vscode
import { featureCommands } from '../../../activation/contributions';

const root = path.join(__dirname, '../../../..');
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const packageJson = readJson('package.json');
const declared = Object.entries(commandManifest).flatMap(([feature, commands]) =>
    Object.entries(commands).map(([command, declaration]) => ({ feature, command, declaration })));

describe('the command manifest', () => {
    it('package.json is up to date (run `npm run generate:manifest`)', () => {
        expect(applyCommandContributions(packageJson)).toEqual(packageJson);
    });

    it('package.nls.json has every title in English (run `npm run generate:manifest`) and each package.nls.<language>.json in its language', () => {
        const nls = readJson('package.nls.json');
        const generated = buildCommandNls();
        expect(Object.fromEntries(Object.keys(generated).map(key => [key, nls[key]]))).toEqual(generated);
        const { LANGUAGES } = require(path.join(root, 'scripts/languages.js')) as { LANGUAGES: { code: string }[] };
        for (const { code } of LANGUAGES) {
            const translated = readJson(`package.nls.${code}.json`);
            expect(Object.keys(generated).filter(key => !translated[key]).map(key => `${code}: ${key}`)).toEqual([]);
        }
    });

    it('writes the title as an nls key and the rest as declared, the Solution Explorer\'s commands kept', () => {
        const menuCommand = { command: 'shinobi.solutionExplorer.build', title: '%command.shinobi.solutionExplorer.build.title%' };
        const stale = { command: 'shinobi.gone', title: 'Gone' };
        const generated = applyCommandContributions({ contributes: { commands: [stale, menuCommand] } });
        expect(generated.contributes.commands).not.toContainEqual(stale);
        expect(generated.contributes.commands[generated.contributes.commands.length - 1]).toEqual(menuCommand);
        expect(generated.contributes.commands).toContainEqual({
            command: 'shinobi.solution.showAllFiles',
            title: '%command.shinobi.solution.showAllFiles.title%',
            category: '.NET',
            icon: '$(files)',
            toggled: { condition: 'shinobi.solutionExplorer.showAllFiles', icon: '$(files)', tooltip: 'Hide the files the project does not contain' },
        });
    });

    it('declares each command once, none of the Solution Explorer\'s context menu commands', () => {
        const commands = declared.map(entry => entry.command);
        expect(commands.filter((command, index) => commands.indexOf(command) !== index)).toEqual([]);
        expect(commands.filter(command => command.startsWith('shinobi.solutionExplorer.') || command.startsWith('shinobi.internal.'))).toEqual([]);
    });

    it('names features of features.json', () => {
        const map = readJson('features.json');
        expect(Object.keys(commandManifest).filter(feature => !(feature in map.features))).toEqual([]);
    });

    it('every command of the registry is declared by its feature', () => {
        const missing = Object.entries(featureCommands).flatMap(([feature, commands]) => Object.keys(commands)
            .filter(command => !command.startsWith('shinobi.internal.') && !(command in (commandManifest[feature] ?? {})))
            .map(command => `${feature}: ${command}`));
        expect(missing).toEqual([]);
    });

    it('a declared command is registered by the registry, or by the file it names', () => {
        const unregistered = declared.filter(({ feature, command, declaration }) => declaration.registeredIn
            ? command in (featureCommands[feature] ?? {}) || !fs.readFileSync(path.join(root, declaration.registeredIn), 'utf8').includes(`'${command}'`)
            : !(command in (featureCommands[feature] ?? {})));
        expect(unregistered.map(entry => entry.command)).toEqual([]);
    });
});

describe('the Command Palette', () => {
    // A palette entry reads "<category>: <title>": without one, Start Debugging stood next to VS Code's own "Debug: Start Debugging" and
    // the Endpoints Explorer's "Refresh" said nothing about whose it is. A command left out on purpose goes here with the reason.
    const withoutCategoryOnPurpose: Record<string, string> = {};

    it('every command it shows has a category (the generated ones and those of the manifests)', () => {
        const hidden = new Set((packageJson.contributes.menus.commandPalette as { command: string; when?: string }[])
            .filter(entry => entry.when === 'false').map(entry => entry.command));
        const withoutCategory = (packageJson.contributes.commands as { command: string; category?: string }[])
            .filter(entry => !hidden.has(entry.command) && !entry.category && !(entry.command in withoutCategoryOnPurpose))
            .map(entry => entry.command);
        expect(withoutCategory).toEqual([]);
    });
});
