import type * as vscode from 'vscode';
import type { SolutionWebviewProvider } from '../../webview/providers/SolutionWebviewProvider';
import type { ErrorListViewProvider } from '../../webview/providers/ErrorListViewProvider';
import type { FrameworkDropdownService } from '../../services/debug/frameworkDropdownService';
import type { TestExplorer } from '../../services/testing/testExplorer';

/**
 * What the commands of the features need from the activation, handed in instead of read from closures in activate() (architecture
 * finding 10): a test builds the commands with fakes of these.
 */
export interface CommandDeps {
    context: vscode.ExtensionContext;
    solutionExplorer: SolutionWebviewProvider;
    errorList: ErrorListViewProvider;
    frameworkDropdown: FrameworkDropdownService;
    /** The Test Explorer, loaded on the first call */
    testExplorer(): Promise<TestExplorer>;
    /** The NuGet manager's editor provider, made on the first call (an editor that opens needs it) */
    nugetEditorProvider(): Promise<unknown>;
    /** The workspace folder a file belongs to */
    rootOf(filePath: string): string | undefined;
}

/** A command takes what VS Code or its caller passes */
export type CommandHandler = (...args: any[]) => unknown;

/** Makes a command's handler from the activation's dependencies */
export type CommandFactory = (deps: CommandDeps) => CommandHandler;

/**
 * A feature's commands: command id → its handler, made from the activation's dependencies. `Id` is what the feature's manifest declares
 * (`keyof typeof ...Manifest`): each of them needs a handler; besides those only `shinobi.internal.*` commands (not in package.json).
 */
export type CommandContributions<Id extends string = string> = Record<Id, CommandFactory> & { [internal: `shinobi.internal.${string}`]: CommandFactory };

/**
 * A command as package.json declares it (`npm run generate:manifest` writes package.json's `contributes.commands` and package.nls.json's
 * titles from these). The id is the key of its manifest.
 */
export interface CommandDeclaration {
    /** The English title; package.json gets `%command.<id>.title%`, each package.nls.<language>.json needs its translation (scripts/languages.js) */
    readonly title: string;
    /** The Command Palette's prefix (`.NET: ...`) */
    readonly category?: string;
    /** A codicon (`$(name)`) where a toolbar or title bar shows the command */
    readonly icon?: string;
    readonly enablement?: string;
    /** A check mark (or the icon) while the context key `condition` is true */
    readonly toggled?: { readonly condition: string; readonly icon?: string; readonly tooltip?: string };
    /** Set when not the registry but this file registers the command (a lazy feature's entry, the log, Rename Symbol) */
    readonly registeredIn?: string;
}

/** A feature's commands for package.json: command id → declaration. Pure data: `npm run generate:manifest` loads it without VS Code */
export type CommandManifest = Readonly<Record<string, CommandDeclaration>>;

/** The commands of a manifest that the registry registers (all but those with `registeredIn`): `CommandContributions<RegistryIds<typeof m>>` */
export type RegistryIds<M> = { [K in keyof M]: M[K] extends { readonly registeredIn: string } ? never : K }[keyof M] & string;
