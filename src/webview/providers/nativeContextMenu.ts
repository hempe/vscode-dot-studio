import * as vscode from 'vscode';
import { NodeType } from '../../types';
import { NodeIdString } from '../../types/nodeId';
import { COMMAND_PREFIX, MenuCommandAction, menuCommands, submenuAliasCommands } from '../../core/contextMenus';
import { SolutionWebviewProvider } from './SolutionWebviewProvider';

/**
 * Context set on tree rows via `data-vscode-context` in the solution webview.
 * VS Code passes it as the argument to commands invoked from `webview/context` menus.
 */
export interface NodeMenuContext {
    readonly webviewSection: 'node';
    readonly nodeType: NodeType;
    readonly nodeId: NodeIdString;
}

/**
 * Registers the commands behind the Solution Explorer context menus (see core/contextMenus.ts).
 * From a menu they receive the clicked node's context; from a key binding they get no argument
 * and act on the focused tree node.
 */
export function registerNativeContextMenuCommands(provider: SolutionWebviewProvider): vscode.Disposable[] {
    // Submenu entries shown under another title (the Add submenu's Service Reference...) are alias commands of their action
    const commands: [string, MenuCommandAction][] = [
        ...(Object.keys(menuCommands) as MenuCommandAction[]).map((action): [string, MenuCommandAction] => [action, action]),
        ...submenuAliasCommands().map(({ command, action }): [string, MenuCommandAction] => [command, action]),
    ];
    return commands.map(([command, action]) =>
        vscode.commands.registerCommand(COMMAND_PREFIX + command, (ctx?: NodeMenuContext) => {
            const nodeId = ctx?.nodeId ?? provider.focusedNodeId;
            if (!nodeId) {
                return;
            }
            return provider.runNodeAction(action, nodeId);
        })
    );
}
