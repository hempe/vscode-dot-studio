// Endpoints Explorer, loaded (its own code chunk) when its view opens or one of its commands runs: the web projects of the solution
// (or of the workspace without one) with the endpoints found in their C# files; Generate Request writes one into `<project>.http`.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { t } from '../../core/i18n';
import { logger as loggerFn } from '../../core/logger';
import { isWebProject } from '../../parsers/projectKind';
import { SolutionService } from '../../services/solution/solutionService';
import { isBuildOutput, scanEndpoints } from './endpointScanner';
import { addRequest, hostAddressOf, hostVariableName, requestText } from './generateRequest';
import { allVariableNames, loadEnvironments } from '../httpClient/environments';

const logger = loggerFn('Endpoints');

export interface ProjectNode {
    kind: 'project';
    name: string;
    projectPath: string;
}

export interface EndpointNode {
    kind: 'endpoint';
    method: string;
    route: string;
    file: string;
    line: number;
    project: ProjectNode;
}

export type EndpointsTreeNode = ProjectNode | EndpointNode;

export interface EndpointsFeature {
    provider: vscode.TreeDataProvider<EndpointsTreeNode>;
    generateRequest(node?: EndpointsTreeNode): Promise<void>;
    refresh(): void;
}

const SKIPPED_FOLDERS = new Set(['bin', 'obj', 'node_modules', '.git', '.vs', '.vscode']);

/** The .cs files of a project: its folder and subfolders, without bin/obj and without folders of other projects */
async function sourceFiles(folder: string, top = true): Promise<string[]> {
    let entries: fs.Dirent[];
    try {
        entries = await fs.promises.readdir(folder, { withFileTypes: true });
    } catch {
        return [];
    }
    if (!top && entries.some(entry => entry.isFile() && /\.(cs|vb|fs)proj$/i.test(entry.name))) {
        return [];
    }
    const nested = await Promise.all(entries.filter(entry => entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name))
        .map(entry => sourceFiles(path.join(folder, entry.name), false)));
    return [...entries.filter(entry => entry.isFile() && entry.name.endsWith('.cs')).map(entry => path.join(folder, entry.name)), ...nested.flat()];
}

async function webProjects(): Promise<ProjectNode[]> {
    const solution = SolutionService.getActiveSolution();
    const paths = solution
        ? [...solution.projects.values()].map(project => project.projectPath)
        : (await vscode.workspace.findFiles('**/*.csproj', '**/{bin,obj,node_modules}/**')).map(uri => uri.fsPath);
    const projects: ProjectNode[] = [];
    for (const projectPath of paths.filter(found => found.toLowerCase().endsWith('.csproj'))) {
        try {
            if (isWebProject(await fs.promises.readFile(projectPath, 'utf8'))) {
                projects.push({ kind: 'project', name: path.basename(projectPath, path.extname(projectPath)), projectPath });
            }
        } catch {
            // unreadable or gone: not listed
        }
    }
    return projects.sort((a, b) => a.name.localeCompare(b.name));
}

async function endpointsOf(project: ProjectNode): Promise<EndpointNode[]> {
    const files = (await sourceFiles(path.dirname(project.projectPath))).sort();
    const found: EndpointNode[] = [];
    for (const file of files) {
        try {
            for (const endpoint of scanEndpoints(await fs.promises.readFile(file, 'utf8'))) {
                found.push({ kind: 'endpoint', ...endpoint, file, project });
            }
        } catch (error) {
            logger.debug(`Could not read ${file}:`, error);
        }
    }
    return found;
}

export function activateEndpoints(context: vscode.ExtensionContext, changed: vscode.EventEmitter<EndpointsTreeNode | undefined | void>): EndpointsFeature {
    const refresh = () => changed.fire();
    let timer: NodeJS.Timeout | undefined;
    // Not for bin and obj: each build rewrites obj/*.cs
    const refreshSoon = (changedFile?: vscode.Uri) => {
        if (changedFile && isBuildOutput(changedFile.fsPath)) {
            return;
        }
        clearTimeout(timer);
        timer = setTimeout(refresh, 500);
    };
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.{cs,csproj}');
    context.subscriptions.push(
        watcher,
        watcher.onDidChange(refreshSoon),
        watcher.onDidCreate(refreshSoon),
        watcher.onDidDelete(refreshSoon),
        SolutionService.onDidChangeActiveSolution(() => refreshSoon()),
        { dispose: () => clearTimeout(timer) },
    );

    const provider: vscode.TreeDataProvider<EndpointsTreeNode> = {
        onDidChangeTreeData: changed.event,
        getChildren: async node => {
            if (!node) {
                return webProjects();
            }
            return node.kind === 'project' ? endpointsOf(node) : [];
        },
        getTreeItem: node => {
            if (node.kind === 'project') {
                const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
                item.iconPath = new vscode.ThemeIcon('project');
                item.tooltip = node.projectPath;
                item.contextValue = 'shinobi.endpointsProject';
                return item;
            }
            const item = new vscode.TreeItem(node.route, vscode.TreeItemCollapsibleState.None);
            item.description = node.method;
            item.iconPath = new vscode.ThemeIcon('symbol-method');
            item.tooltip = `${node.method} ${node.route}\n${vscode.workspace.asRelativePath(node.file)}:${node.line + 1}`;
            item.contextValue = 'shinobi.endpoint';
            item.command = {
                command: 'vscode.open',
                title: t('Open in Editor'),
                arguments: [vscode.Uri.file(node.file), { selection: new vscode.Range(node.line, 0, node.line, 0) }],
            };
            return item;
        },
    };

    const generateRequest = async (node?: EndpointsTreeNode) => {
        if (node?.kind !== 'endpoint') {
            void vscode.window.showInformationMessage(t('Choose an endpoint in Endpoints Explorer to generate its request'));
            return;
        }
        const folder = path.dirname(node.project.projectPath);
        const file = path.join(folder, `${node.project.name}.http`);
        const hostVariable = hostVariableName(node.project.name);
        const readText = async (name: string) => fs.promises.readFile(name, 'utf8').catch(() => undefined);
        const launchSettings = await readText(path.join(folder, 'Properties', 'launchSettings.json'));
        const definedByEnvironment = allVariableNames(loadEnvironments(folder)).has(hostVariable);
        const withRequest = (existing: string | undefined) =>
            addRequest(existing, requestText(node, hostVariable), hostVariable, hostAddressOf(launchSettings), definedByEnvironment);
        // An open .http file gets the request through the editor: its unsaved changes stay, and the cursor goes onto the new request in the
        // text the editor has (written to disk, the open document still had the old text when the cursor was placed); saved afterwards
        // when it had no unsaved changes. Otherwise the file is written.
        const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
        const open = vscode.workspace.textDocuments.find(document => document.uri.scheme === 'file' && samePath(document.uri.fsPath, file));
        if (open) {
            const wasDirty = open.isDirty;
            const edit = new vscode.WorkspaceEdit();
            edit.replace(open.uri, new vscode.Range(open.positionAt(0), open.positionAt(open.getText().length)), withRequest(open.getText()));
            await vscode.workspace.applyEdit(edit);
            if (!wasDirty) {
                await open.save();
            }
        } else {
            await fs.promises.writeFile(file, withRequest(await readText(file)), 'utf8');
        }
        const document = await vscode.workspace.openTextDocument(file);
        const editor = await vscode.window.showTextDocument(document, { preview: false });
        // The cursor on the new request line
        const lines = document.getText().split(/\r?\n/);
        const requestLine = lines.map((line, index) => ({ line, index })).reverse()
            .find(found => found.line.startsWith(`${node.method} {{${hostVariable}}}`))?.index ?? lines.length - 1;
        const position = new vscode.Position(requestLine, 0);
        editor.selection = new vscode.Selection(position, position);
        editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    };

    return { provider, generateRequest, refresh };
}
