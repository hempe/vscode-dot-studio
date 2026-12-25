import { buildManifest } from './build.manifest';
import { debugManifest } from './debug.manifest';
import { nugetManifest } from './nuget.manifest';
import { solutionManifest } from './solution.manifest';
import { toolsManifest } from './tools.manifest';
import { otherManifests } from './other.manifest';
import type { CommandManifest } from './types';

/**
 * package.json's commands, by feature (features.json): `npm run generate:manifest` (scripts/generate-manifest.js) writes
 * `contributes.commands` and package.nls.json's titles from these. Pure data, no VS Code: the script loads it with TypeScript alone. The
 * Solution Explorer's context menu commands (`shinobi.solutionExplorer.*`) come from core/contextMenus.ts (`npm run generate:menus`).
 * src/test/unit/activation/commandManifest.test.ts fails when package.json is out of date or the registry and this differ.
 */
export const commandManifest: Readonly<Record<string, CommandManifest>> = {
    'solution-explorer': solutionManifest,
    build: buildManifest,
    debug: debugManifest,
    nuget: nugetManifest,
    'dotnet-tools': toolsManifest,
    ...otherManifests,
};

/** The generator leaves these to core/contextMenus.ts: the Solution Explorer's commands, and the Error List's row menu (those of
 *  `shinobi.errorList.` that no manifest declares) */
const MENU_COMMAND_PREFIX = 'shinobi.solutionExplorer.';
const ERROR_LIST_MENU_PREFIX = 'shinobi.errorList.';

const titleNlsKey = (command: string) => `command.${command}.title`;

/** package.json's `contributes.commands` entries of the manifest, in its order */
export function buildCommandContributions(): Array<Record<string, unknown>> {
    return Object.values(commandManifest).flatMap(commands => Object.entries(commands).map(([command, declaration]) => {
        const { category, icon, enablement, toggled } = declaration;
        // The key order of the entries written by hand before (a diff of package.json shows only real changes)
        return Object.fromEntries(Object.entries({ command, title: `%${titleNlsKey(command)}%`, category, icon, enablement, toggled })
            .filter(([, value]) => value !== undefined));
    }));
}

/** The English titles for package.nls.json (the translations are in package.nls.<language>.json, written by hand; scripts/languages.js lists the languages) */
export function buildCommandNls(): Record<string, string> {
    return Object.fromEntries(Object.values(commandManifest).flatMap(commands =>
        Object.entries(commands).map(([command, declaration]) => [titleNlsKey(command), declaration.title])));
}

/** A copy of package.json with the manifest's commands in front of the Solution Explorer's (which stay as they are) */
export function applyCommandContributions<T extends { contributes: any }>(pkg: T): T {
    const declared = buildCommandContributions();
    const ids = new Set(declared.map(entry => entry.command));
    const menuCommands = (pkg.contributes.commands ?? []).filter((entry: { command: string }) => entry.command.startsWith(MENU_COMMAND_PREFIX)
        || (entry.command.startsWith(ERROR_LIST_MENU_PREFIX) && !ids.has(entry.command)));
    return { ...pkg, contributes: { ...pkg.contributes, commands: [...declared, ...menuCommands] } };
}
