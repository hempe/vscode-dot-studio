// What the extension registers for Endpoints Explorer at activation: the view's tree provider as a thin stand-in and two commands. The
// explorer itself (endpointsFeature, its own code chunk through import()) loads when the view asks for its rows or a command runs.
import * as vscode from 'vscode';
import type { EndpointsFeature, EndpointsTreeNode } from './endpointsFeature';

export const ENDPOINTS_VIEW = 'shinobi.endpointsExplorer';

export function registerEndpointsExplorer(context: vscode.ExtensionContext): void {
    const changed = new vscode.EventEmitter<EndpointsTreeNode | undefined | void>();
    let feature: Promise<EndpointsFeature> | undefined;
    // A failed load is tried again on the next call (as loaders.ts' lazy), not kept for the session
    const load = () => feature ??= import(/* webpackChunkName: "endpoints" */ './endpointsFeature').then(module => module.activateEndpoints(context, changed)).catch(error => {
        feature = undefined;
        throw error;
    });
    const provider: vscode.TreeDataProvider<EndpointsTreeNode> = {
        onDidChangeTreeData: changed.event,
        getChildren: async node => (await load()).provider.getChildren(node),
        getTreeItem: async node => (await load()).provider.getTreeItem(node),
    };
    context.subscriptions.push(
        changed,
        vscode.window.createTreeView(ENDPOINTS_VIEW, { treeDataProvider: provider, showCollapseAll: true }),
        vscode.commands.registerCommand('shinobi.endpoints.generateRequest', async (node?: EndpointsTreeNode) => (await load()).generateRequest(node)),
        vscode.commands.registerCommand('shinobi.endpoints.refresh', async () => (await load()).refresh()),
    );
}
