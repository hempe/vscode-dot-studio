// The vscode glue of the Endpoints Explorer: the web projects and their endpoints as tree rows, the refresh on file changes (not on
// build output), and Generate Request into a closed or an open `<project>.http`
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Listener = (value: any) => any;

const mockState = {
    watcher: {} as Record<string, Listener>,
    solutionChanged: undefined as Listener | undefined,
    activeSolution: undefined as { projects: Map<string, { projectPath: string }> } | undefined,
    found: [] as string[],
    information: [] as string[],
    textDocuments: [] as any[],
    applied: [] as any[],
    editor: undefined as any,
};

vi.mock('vscode', () => {
    class Uri {
        constructor(public scheme: string, public fsPath: string) {}
        static file(file: string) { return new Uri('file', file); }
    }
    class Position { constructor(public line: number, public character: number) {} }
    class Range { constructor(public start: unknown, public end: unknown, public endLine?: number, public endCharacter?: number) {} }
    class Selection extends Range {}
    class TreeItem {
        description?: string; iconPath?: unknown; tooltip?: string; contextValue?: string; command?: any;
        constructor(public label: string, public collapsibleState: number) {}
    }
    class WorkspaceEdit {
        edits: unknown[] = [];
        replace(uri: unknown, range: unknown, text: string) { this.edits.push({ uri, range, text }); }
    }
    return {
        Uri, Position, Range, Selection, TreeItem, WorkspaceEdit,
        ThemeIcon: class { constructor(public id: string) {} },
        TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
        TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
        workspace: {
            createFileSystemWatcher: () => ({
                onDidChange: (listener: Listener) => { mockState.watcher.change = listener; return { dispose: () => undefined }; },
                onDidCreate: (listener: Listener) => { mockState.watcher.create = listener; return { dispose: () => undefined }; },
                onDidDelete: (listener: Listener) => { mockState.watcher.delete = listener; return { dispose: () => undefined }; },
                dispose: () => undefined,
            }),
            findFiles: async () => mockState.found.map(file => Uri.file(file)),
            asRelativePath: (file: string) => path.basename(file),
            get textDocuments() { return mockState.textDocuments; },
            applyEdit: async (edit: WorkspaceEdit) => { mockState.applied.push(edit); return true; },
            openTextDocument: async (file: string) => {
                const open = mockState.textDocuments.find(document => document.uri.fsPath === file);
                if (open) {
                    return open;
                }
                const text = fs.readFileSync(file, 'utf8');
                return { uri: Uri.file(file), getText: () => text };
            },
        },
        window: {
            showInformationMessage: async (message: string) => { mockState.information.push(message); },
            showTextDocument: async (document: unknown) => {
                mockState.editor = { document, selection: undefined, revealed: undefined, revealRange(range: unknown) { this.revealed = range; } };
                return mockState.editor;
            },
        },
    };
}, { virtual: true });

vi.mock('../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => mockState.activeSolution,
        onDidChangeActiveSolution: (listener: Listener) => { mockState.solutionChanged = listener; return { dispose: () => undefined }; },
    },
}));

import * as vscode from 'vscode';
import { activateEndpoints, EndpointNode, EndpointsTreeNode, ProjectNode } from './endpointsFeature';

const WEB = '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>';
const LIBRARY = '<Project Sdk="Microsoft.NET.Sdk"></Project>';

let root: string;
let fired: number;

function activate() {
    const context = { subscriptions: [] as Array<{ dispose?: () => void }> };
    const changed = { fire: () => { fired++; }, event: () => ({ dispose: () => undefined }) };
    const feature = activateEndpoints(context as any, changed as any);
    return { feature, context };
}

function write(file: string, text: string): string {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    return full;
}

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'endpoints-feature-'));
    fired = 0;
    Object.assign(mockState, { watcher: {}, solutionChanged: undefined, activeSolution: undefined, found: [], information: [], textDocuments: [], applied: [], editor: undefined });
});

afterEach(() => {
    vi.useRealTimers();
    fs.rmSync(root, { recursive: true, force: true });
});

describe('Endpoints Explorer tree', () => {
    it('lists the web projects of the active solution by name, without libraries and unreadable projects', async () => {
        const api = write('Zeta.Api/Zeta.Api.csproj', WEB);
        const admin = write('Admin/Admin.csproj', WEB);
        const lib = write('Lib/Lib.csproj', LIBRARY);
        const vb = write('Vb/Vb.vbproj', WEB);
        mockState.activeSolution = { projects: new Map([api, lib, vb, admin, path.join(root, 'Gone/Gone.csproj')].map(p => [p, { projectPath: p }])) };
        const { feature } = activate();
        const projects = await feature.provider.getChildren!(undefined) as ProjectNode[];
        expect(projects).toEqual([
            { kind: 'project', name: 'Admin', projectPath: admin },
            { kind: 'project', name: 'Zeta.Api', projectPath: api },
        ]);
    });

    it('without a solution finds the .csproj files of the workspace', async () => {
        const api = write('Api/Api.csproj', WEB);
        mockState.found = [api];
        const { feature } = activate();
        expect(await feature.provider.getChildren!(undefined)).toEqual([{ kind: 'project', name: 'Api', projectPath: api }]);
    });

    it('a project lists the endpoints of its .cs files, not of bin, obj or a nested project', async () => {
        const api = write('Api/Api.csproj', WEB);
        write('Api/Program.cs', 'app.MapGet("/todos", () => 1);\napp.MapPost("/todos", () => 1);');
        write('Api/Features/Items.cs', '\napp.MapDelete("/items/{id}", () => 1);');
        write('Api/obj/Debug/Gen.cs', 'app.MapGet("/obj", () => 1);');
        write('Api/bin/Gen.cs', 'app.MapGet("/bin", () => 1);');
        write('Api/Tests/Tests.csproj', LIBRARY);
        write('Api/Tests/T.cs', 'app.MapGet("/nested", () => 1);');
        const project: ProjectNode = { kind: 'project', name: 'Api', projectPath: api };
        const { feature } = activate();
        const endpoints = await feature.provider.getChildren!(project) as EndpointNode[];
        expect(endpoints.map(endpoint => [endpoint.method, endpoint.route, path.relative(root, endpoint.file), endpoint.line])).toEqual([
            ['DELETE', '/items/{id}', path.join('Api', 'Features', 'Items.cs'), 1],
            ['GET', '/todos', path.join('Api', 'Program.cs'), 0],
            ['POST', '/todos', path.join('Api', 'Program.cs'), 1],
        ]);
        expect(endpoints[0].project).toBe(project);
        // An endpoint has no children
        expect(await feature.provider.getChildren!(endpoints[0])).toEqual([]);
    });

    it('a project whose folder is gone has no endpoints', async () => {
        const { feature } = activate();
        expect(await feature.provider.getChildren!({ kind: 'project', name: 'X', projectPath: path.join(root, 'X', 'X.csproj') })).toEqual([]);
    });

    it('tree items: a project expanded with its path, an endpoint with its method and a click that opens its line', () => {
        const { feature } = activate();
        const project: ProjectNode = { kind: 'project', name: 'Api', projectPath: '/s/Api/Api.csproj' };
        const projectItem = feature.provider.getTreeItem(project) as vscode.TreeItem;
        expect(projectItem).toMatchObject({ label: 'Api', collapsibleState: 2, tooltip: '/s/Api/Api.csproj', contextValue: 'shinobi.endpointsProject' });

        const endpoint: EndpointNode = { kind: 'endpoint', method: 'GET', route: '/todos', file: '/s/Api/Program.cs', line: 4, project };
        const item = feature.provider.getTreeItem(endpoint) as any;
        expect(item).toMatchObject({ label: '/todos', collapsibleState: 0, description: 'GET', tooltip: 'GET /todos\nProgram.cs:5', contextValue: 'shinobi.endpoint' });
        expect(item.command.command).toBe('vscode.open');
        expect(item.command.arguments[0].fsPath).toBe('/s/Api/Program.cs');
        expect(item.command.arguments[1].selection).toMatchObject({ start: 4, end: 0, endLine: 4, endCharacter: 0 });
    });
});

describe('Endpoints Explorer refresh', () => {
    it('a changed, new or deleted source file refreshes once after 500 ms, build output does not', () => {
        vi.useFakeTimers();
        activate();
        mockState.watcher.change(vscode.Uri.file('/s/Api/obj/Debug/net10.0/Api.AssemblyInfo.cs'));
        vi.advanceTimersByTime(1000);
        expect(fired).toBe(0);

        mockState.watcher.change(vscode.Uri.file('/s/Api/Program.cs'));
        mockState.watcher.create(vscode.Uri.file('/s/Api/New.cs'));
        vi.advanceTimersByTime(499);
        expect(fired).toBe(0);
        mockState.watcher.delete(vscode.Uri.file('/s/Api/Old.cs'));
        vi.advanceTimersByTime(500);
        expect(fired).toBe(1);

        mockState.solutionChanged!(undefined);
        vi.advanceTimersByTime(500);
        expect(fired).toBe(2);
    });

    it('a pending refresh is dropped when the feature is disposed; refresh() fires at once', () => {
        vi.useFakeTimers();
        const { feature, context } = activate();
        mockState.watcher.change(vscode.Uri.file('/s/Api/Program.cs'));
        context.subscriptions.forEach(subscription => subscription.dispose?.());
        vi.advanceTimersByTime(1000);
        expect(fired).toBe(0);
        feature.refresh();
        expect(fired).toBe(1);
    });
});

describe('Generate Request', () => {
    const endpointOf = (projectPath: string, method = 'GET', route = '/todos/{id:int}'): EndpointNode =>
        ({ kind: 'endpoint', method, route, file: path.join(path.dirname(projectPath), 'Program.cs'), line: 0, project: { kind: 'project', name: path.basename(projectPath, '.csproj'), projectPath } });

    it('without an endpoint says to choose one', async () => {
        const { feature } = activate();
        await feature.generateRequest();
        await feature.generateRequest({ kind: 'project', name: 'Api', projectPath: '/s/Api/Api.csproj' } as EndpointsTreeNode);
        expect(mockState.information).toEqual(['Choose an endpoint in Endpoints Explorer to generate its request', 'Choose an endpoint in Endpoints Explorer to generate its request']);
    });

    it('writes a new <project>.http with the host of the launch profile and puts the cursor on the request', async () => {
        const api = write('My-Api/My-Api.csproj', WEB);
        write('My-Api/Properties/launchSettings.json', JSON.stringify({ profiles: { http: { commandName: 'Project', applicationUrl: 'http://localhost:5123;https://localhost:7123' } } }));
        const { feature } = activate();
        await feature.generateRequest(endpointOf(api));
        const file = path.join(root, 'My-Api', 'My-Api.http');
        expect(fs.readFileSync(file, 'utf8')).toBe(
            '@My_Api_HostAddress = http://localhost:5123\n\n@id=0\nGET {{My_Api_HostAddress}}/todos/{{id}}\nAccept: application/json\n\n###\n');
        expect(mockState.editor.selection).toMatchObject({ start: { line: 3, character: 0 } });
        expect(mockState.editor.revealed).toMatchObject({ start: { line: 3 } });
    });

    it('appends to an existing closed file; a host variable defined by an environment is not written again', async () => {
        const api = write('Api/Api.csproj', WEB);
        write('Api/http-client.env.json', JSON.stringify({ dev: { Api_HostAddress: 'http://localhost:1' } }));
        const file = write('Api/Api.http', 'GET {{Api_HostAddress}}/first\n###\n');
        const { feature } = activate();
        await feature.generateRequest(endpointOf(api, 'POST', 'items'));
        const text = fs.readFileSync(file, 'utf8');
        expect(text).toBe('GET {{Api_HostAddress}}/first\n###\n\nPOST {{Api_HostAddress}}/items\nContent-Type: application/json\nAccept: application/json\n\n{\n  //Todo\n}\n\n###\n');
        // The cursor on the last request of that method and route
        expect(mockState.editor.selection.start.line).toBe(3);
    });

    it('an open file gets the request through the editor: saved when it had no unsaved changes, left unsaved when it had', async () => {
        const api = write('Api/Api.csproj', WEB);
        const file = write('Api/Api.http', '@Api_HostAddress = http://localhost:9\n');
        const makeOpen = (isDirty: boolean, text: string) => {
            const document = {
                uri: vscode.Uri.file(file), isDirty, saved: false, text,
                getText: () => document.text,
                positionAt: (offset: number) => offset,
                save: async () => { document.saved = true; },
            };
            return document;
        };
        const { feature } = activate();

        const clean = makeOpen(false, '@Api_HostAddress = http://localhost:9\n');
        mockState.textDocuments = [clean];
        await feature.generateRequest(endpointOf(api));
        expect(mockState.applied).toHaveLength(1);
        const { text, range } = mockState.applied[0].edits[0];
        expect(text).toBe('@Api_HostAddress = http://localhost:9\n\n@id=0\nGET {{Api_HostAddress}}/todos/{{id}}\nAccept: application/json\n\n###\n');
        expect(range).toMatchObject({ start: 0, end: clean.text.length });
        expect(clean.saved).toBe(true);
        // Not written to disk by us (the editor saves it)
        expect(fs.readFileSync(file, 'utf8')).toBe('@Api_HostAddress = http://localhost:9\n');

        const dirty = makeOpen(true, '@Api_HostAddress = http://localhost:9\n# unsaved\n');
        mockState.textDocuments = [dirty];
        await feature.generateRequest(endpointOf(api));
        expect(mockState.applied[1].edits[0].text).toContain('# unsaved\n\n@id=0\nGET');
        expect(dirty.saved).toBe(false);
    });

    it('a document of another scheme with the same path is not the file', async () => {
        const api = write('Api/Api.csproj', WEB);
        const file = path.join(root, 'Api', 'Api.http');
        mockState.textDocuments = [{ uri: { scheme: 'git', fsPath: file }, getText: () => 'old' }];
        const { feature } = activate();
        await feature.generateRequest(endpointOf(api, 'GET', '/a'));
        expect(mockState.applied).toEqual([]);
        expect(fs.readFileSync(file, 'utf8')).toContain('GET {{Api_HostAddress}}/a');
    });
});
