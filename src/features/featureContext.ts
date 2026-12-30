import type * as vscode from 'vscode';

/**
 * What a feature loaded on first use gets of the extension's context: handed to it by its loader (src/features/loaders.ts) as an
 * argument, instead of static fields the loader set with `??=` (architecture finding 11). Type only: a feature's chunk imports no
 * runtime code from here.
 */
export type FeatureContext = Pick<vscode.ExtensionContext, 'extensionUri' | 'workspaceState' | 'globalState' | 'secrets' | 'extension'>;
