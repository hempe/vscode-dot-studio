// The vscode glue of the .http client: Send request (variables, environments, secrets, named requests, failures), the response tab,
// the environment in the status bar, the warnings for undefined variables and the code lenses
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Listener = (value: any) => any;

const mockState = {
    activeTextEditor: undefined as any,
    textDocuments: [] as any[],
    documents: new Map<string, any>(),
    listeners: {} as Record<string, Listener[]>,
    information: [] as string[],
    errors: [] as string[],
    shown: [] as any[],
    quickPick: undefined as ((items: Array<{ label: string; description?: string }>) => any) | undefined,
    quickPickItems: [] as Array<{ label: string; description?: string }>,
    status: { text: '', tooltip: '', visible: false, name: '', command: '' },
    diagnostics: new Map<string, any[]>(),
    contentProvider: undefined as any,
    codeLensProvider: undefined as any,
    cancel: undefined as (() => void) | undefined,
    progressTitles: [] as string[],
    extensions: new Set<string>(),
    executed: [] as unknown[][],
    languageSet: [] as string[],
};

const on = (name: string) => (listener: Listener) => {
    (mockState.listeners[name] ??= []).push(listener);
    return { dispose: () => undefined };
};

jest.mock('vscode', () => {
    class Uri {
        constructor(public scheme: string, public path: string, public query = '') {}
        get fsPath() { return this.path; }
        toString() { return `${this.scheme}:${this.path}${this.query ? `?${this.query}` : ''}`; }
        static file(file: string) { return new Uri('file', file); }
        static from(parts: { scheme: string; path: string; query?: string }) { return new Uri(parts.scheme, parts.path, parts.query); }
    }
    class Range {
        constructor(public startLine: number, public startCharacter: number, public endLine: number, public endCharacter: number) {}
    }
    class EventEmitter {
        listeners: Listener[] = [];
        event = (listener: Listener) => { this.listeners.push(listener); return { dispose: () => undefined }; };
        fire(value: unknown) { this.listeners.forEach(listener => listener(value)); }
        dispose() { /* nothing */ }
    }
    return {
        Uri,
        Range,
        EventEmitter,
        Diagnostic: class { source = ''; constructor(public range: unknown, public message: string, public severity: number) {} },
        DiagnosticSeverity: { Warning: 1 },
        CodeLens: class { constructor(public range: unknown, public command: unknown) {} },
        StatusBarAlignment: { Right: 2 },
        ViewColumn: { Beside: -2 },
        ProgressLocation: { Notification: 15 },
        languages: {
            createDiagnosticCollection: () => ({
                set: (uri: { toString(): string }, list: any[]) => mockState.diagnostics.set(uri.toString(), list),
                delete: (uri: { toString(): string }) => mockState.diagnostics.delete(uri.toString()),
                dispose: () => undefined,
            }),
            registerCodeLensProvider: (_selector: unknown, provider: unknown) => { mockState.codeLensProvider = provider; return { dispose: () => undefined }; },
            setTextDocumentLanguage: async (document: any, language: string) => { mockState.languageSet.push(language); document.languageId = language; return document; },
        },
        window: {
            get activeTextEditor() { return mockState.activeTextEditor; },
            createStatusBarItem: () => Object.assign(mockState.status, {
                show: () => { mockState.status.visible = true; },
                hide: () => { mockState.status.visible = false; },
                dispose: () => undefined,
            }),
            showInformationMessage: async (message: string) => { mockState.information.push(message); return undefined; },
            showErrorMessage: async (message: string) => { mockState.errors.push(message); return undefined; },
            showTextDocument: async (document: unknown, options: unknown) => { mockState.shown.push({ document, options }); },
            showQuickPick: async (items: Array<{ label: string; description?: string }>) => {
                mockState.quickPickItems = items;
                return mockState.quickPick?.(items);
            },
            withProgress: async (options: { title: string }, task: (progress: unknown, token: unknown) => Promise<void>) => {
                mockState.progressTitles.push(options.title);
                const cancelled: Listener[] = [];
                mockState.cancel = () => cancelled.forEach(listener => listener(undefined));
                return task({}, { onCancellationRequested: (listener: Listener) => { cancelled.push(listener); } });
            },
            onDidChangeActiveTextEditor: on('activeEditor'),
        },
        workspace: {
            get textDocuments() { return mockState.textDocuments; },
            openTextDocument: async (uri: { toString(): string; scheme: string }) => {
                const known = mockState.documents.get(uri.toString());
                if (known) {
                    return known;
                }
                // The response tab: its text comes from the content provider
                return { uri, languageId: 'plaintext', getText: () => mockState.contentProvider.provideTextDocumentContent(uri) };
            },
            registerTextDocumentContentProvider: (_scheme: string, provider: unknown) => { mockState.contentProvider = provider; return { dispose: () => undefined }; },
            onDidOpenTextDocument: on('open'),
            onDidChangeTextDocument: on('change'),
            onDidCloseTextDocument: on('close'),
            onDidSaveTextDocument: on('save'),
        },
        extensions: { getExtension: (id: string) => mockState.extensions.has(id) ? {} : undefined },
        commands: { executeCommand: async (...args: unknown[]) => { mockState.executed.push(args); } },
    };
}, { virtual: true });

const mockSend = jest.fn();
jest.mock('./send', () => ({ sendRequest: (...args: unknown[]) => mockSend(...args) }));

import * as vscode from 'vscode';
import { activateHttpClient } from './httpClientFeature';

function makeContext(workspace: Record<string, unknown> = {}, global: Record<string, unknown> = {}) {
    const memento = (store: Record<string, unknown>) => ({
        get: (key: string) => store[key],
        update: async (key: string, value: unknown) => { store[key] = value; },
    });
    return { subscriptions: [] as unknown[], workspaceState: memento(workspace), globalState: memento(global), workspace, global } as any;
}

function httpDocument(file: string, text: string, languageId = 'http') {
    const document = { uri: vscode.Uri.file(file), languageId, fileName: file, getText: () => text };
    mockState.documents.set(document.uri.toString(), document);
    return document;
}

function editorOn(document: any, line = 0) {
    mockState.activeTextEditor = { document, selection: { active: { line } } };
}

const response = (body: string, headers: Array<{ name: string; value: string }> = [{ name: 'Content-Type', value: 'application/json' }]) => ({
    status: 200, statusText: 'OK', httpVersion: '1.1', headers, body: Buffer.from(body), elapsedMs: 5, url: 'http://localhost/',
});

/** The text of the response tab shown last */
async function lastResponse(): Promise<string> {
    const { document } = mockState.shown[mockState.shown.length - 1];
    return document.getText();
}

let folder: string;
const realHome = process.env.HOME;
const realAppData = process.env.APPDATA;

beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'http-feature-'));
    Object.assign(mockState, {
        activeTextEditor: undefined, textDocuments: [], documents: new Map(), listeners: {}, information: [], errors: [], shown: [],
        quickPick: undefined, quickPickItems: [], diagnostics: new Map(), contentProvider: undefined, codeLensProvider: undefined,
        cancel: undefined, progressTitles: [], extensions: new Set(), executed: [], languageSet: [],
    });
    mockState.status.text = '';
    mockState.status.visible = false;
    mockSend.mockReset();
});

afterEach(() => {
    process.env.HOME = realHome;
    if (realAppData === undefined) {
        delete process.env.APPDATA;
    } else {
        process.env.APPDATA = realAppData;
    }
    fs.rmSync(folder, { recursive: true, force: true });
});

describe('activateHttpClient: Send request', () => {
    it('without an uri and without a .http editor says to open one', async () => {
        const feature = activateHttpClient(makeContext());
        await feature.sendRequest();
        expect(mockState.information).toEqual(['Open a .http file to send a request']);
        expect(mockSend).not.toHaveBeenCalled();
    });

    it('a line without a request says so', async () => {
        const document = httpDocument(path.join(folder, 'a.http'), '# only a comment\n');
        const feature = activateHttpClient(makeContext());
        await feature.sendRequest(document.uri, 0);
        expect(mockState.information).toEqual(['There is no request at the cursor']);
    });

    it('sends the request at the cursor of the active editor, with file variables and the environment, and shows the response beside', async () => {
        fs.writeFileSync(path.join(folder, 'http-client.env.json'), JSON.stringify({ dev: { token: 'dev-token' }, prod: { token: 'prod-token' } }));
        const document = httpDocument(path.join(folder, 'a.http'), '@host=http://localhost:5000\nGET {{host}}/todos\nAuthorization: Bearer {{token}}\n');
        editorOn(document, 1);
        mockSend.mockResolvedValue(response('{"a":1}'));
        const feature = activateHttpClient(makeContext());
        await feature.sendRequest();

        expect(mockSend).toHaveBeenCalledWith(
            { method: 'GET', url: 'http://localhost:5000/todos', headers: [{ name: 'Authorization', value: 'Bearer dev-token' }] },
            expect.objectContaining({ signal: expect.anything() }));
        expect(mockState.progressTitles).toEqual(['Sending GET http://localhost:5000/todos']);
        const text = await lastResponse();
        expect(text).toContain('HTTP/1.1 200 OK');
        expect(text).toContain('"a": 1');
        // The response tab is set to the http language once, opened beside without taking the focus
        expect(mockState.languageSet).toEqual(['http']);
        expect(mockState.shown[0].options).toEqual({ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true, preview: false });
        // ... and the response document is not a request document: no code lenses on it
        expect(mockState.codeLensProvider.provideCodeLenses(mockState.shown[0].document)).toEqual([]);
    });

    it('a variable without a value stops the request with a message naming it', async () => {
        const document = httpDocument(path.join(folder, 'a.http'), 'GET {{missing}}/x\n');
        const feature = activateHttpClient(makeContext());
        await feature.sendRequest(document.uri, 0);
        expect(mockState.errors).toEqual(['The request was not sent: The variable missing is not defined']);
        expect(mockSend).not.toHaveBeenCalled();
    });

    it('a failed send shows "No response" with the reason in the response tab', async () => {
        const document = httpDocument(path.join(folder, 'a.http'), 'GET http://localhost:1/x\n');
        mockSend.mockRejectedValue(new Error('connect ECONNREFUSED'));
        const feature = activateHttpClient(makeContext());
        await feature.sendRequest(document.uri, 0);
        expect(await lastResponse()).toBe('# GET http://localhost:1/x\n# No response: connect ECONNREFUSED\n');
    });

    it('a refused connection to localhost names the reason, not an empty one (Node reports an AggregateError without a message)', async () => {
        const document = httpDocument(path.join(folder, 'a.http'), 'GET https://localhost:7280/x\n');
        const refused = (address: string) => Object.assign(new Error(`connect ECONNREFUSED ${address}`), { code: 'ECONNREFUSED' });
        // What Node's AggregateError carries (this build's lib has no AggregateError type): no message, the attempts in errors
        mockSend.mockRejectedValue(Object.assign(new Error(''), { name: 'AggregateError', code: 'ECONNREFUSED', errors: [refused('::1:7280'), refused('127.0.0.1:7280')] }));
        const feature = activateHttpClient(makeContext());
        await feature.sendRequest(document.uri, 0);
        expect(await lastResponse()).toBe('# GET https://localhost:7280/x\n# No response: ECONNREFUSED\n');
    });

    it('a cancelled request aborts the send and shows nothing', async () => {
        const document = httpDocument(path.join(folder, 'a.http'), 'GET http://localhost/slow\n');
        mockSend.mockImplementation((_request, options: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
            options.signal.addEventListener('abort', () => reject(new Error('aborted')));
            mockState.cancel!();
        }));
        const feature = activateHttpClient(makeContext());
        await feature.sendRequest(document.uri, 0);
        expect(mockState.shown).toEqual([]);
    });

    it('a named request keeps its exchange for request variables of later requests (per file)', async () => {
        const text = '# @name login\nPOST http://localhost/login\nX-Id: 7\n\n{"user":"u"}\n\n###\n\nGET http://localhost/todos\nAuthorization: Bearer {{login.response.body.$.token}}\n';
        const document = httpDocument(path.join(folder, 'a.http'), text);
        const other = httpDocument(path.join(folder, 'b.http'), text);
        const feature = activateHttpClient(makeContext());

        await feature.sendRequest(document.uri, 8);
        expect(mockState.errors[0]).toMatch(/Send the request login first/);

        mockSend.mockResolvedValue(response('{"token":"abc"}'));
        await feature.sendRequest(document.uri, 1);
        await feature.sendRequest(document.uri, 8);
        expect(mockSend).toHaveBeenLastCalledWith(expect.objectContaining({ headers: [{ name: 'Authorization', value: 'Bearer abc' }] }), expect.anything());

        // Another file's request of the same name has not been sent
        await feature.sendRequest(other.uri, 8);
        expect(mockState.errors[1]).toMatch(/Send the request login first/);
    });

    it('{{$dotenv}} reads the .env of the project folder (once per send), {{$processEnv}} the process environment', async () => {
        fs.writeFileSync(path.join(folder, 'Api.csproj'), '<Project Sdk="Microsoft.NET.Sdk.Web" />');
        fs.writeFileSync(path.join(folder, '.env'), 'USERNAME=fromDotenv\nOTHER="quoted"\n');
        fs.mkdirSync(path.join(folder, 'requests'));
        process.env.SHINOBI_HTTP_TEST = 'fromProcess';
        const document = httpDocument(path.join(folder, 'requests', 'a.http'),
            'GET http://localhost/{{$dotenv USERNAME}}/{{$dotenv OTHER}}/{{$processEnv SHINOBI_HTTP_TEST}}\n');
        mockSend.mockResolvedValue(response(''));
        const feature = activateHttpClient(makeContext());
        await feature.sendRequest(document.uri, 0);
        delete process.env.SHINOBI_HTTP_TEST;
        expect(mockSend.mock.calls[0][0].url).toBe('http://localhost/fromDotenv/quoted/fromProcess');
    });

    it('a .env that is not there leaves {{$dotenv}} without a value', async () => {
        const document = httpDocument(path.join(folder, 'a.http'), 'GET http://localhost/{{$dotenv NOPE}}\n');
        mockSend.mockResolvedValue(response(''));
        const feature = activateHttpClient(makeContext());
        await feature.sendRequest(document.uri, 0);
        expect(mockState.errors).toEqual(['The request was not sent: NOPE is not defined in a .env file']);
    });
});

describe('activateHttpClient: secrets', () => {
    const send = async (environment: unknown, project?: string) => {
        fs.writeFileSync(path.join(folder, 'http-client.env.json'), JSON.stringify({ dev: environment }));
        if (project) {
            fs.writeFileSync(path.join(folder, 'Api.csproj'), project);
        }
        const document = httpDocument(path.join(folder, 'a.http'), 'GET http://localhost/\nX-Key: {{key}}\n');
        mockSend.mockResolvedValue(response(''));
        await activateHttpClient(makeContext()).sendRequest(document.uri, 0);
    };

    it('AspnetUserSecrets reads the secret of the project next to the environment file (nested names joined with :)', async () => {
        // where dotnet user-secrets keeps them: %APPDATA%\Microsoft\UserSecrets on Windows, ~/.microsoft/usersecrets elsewhere
        process.env.HOME = folder;
        process.env.APPDATA = folder;
        const secrets = process.platform === 'win32'
            ? path.join(folder, 'Microsoft', 'UserSecrets', 'my-id')
            : path.join(folder, '.microsoft', 'usersecrets', 'my-id');
        fs.mkdirSync(secrets, { recursive: true });
        fs.writeFileSync(path.join(secrets, 'secrets.json'), JSON.stringify({ config: { ApiKey: 's3cret' } }));
        await send({ key: { provider: 'AspnetUserSecrets', secretName: 'config:ApiKey' } }, '<Project><PropertyGroup><UserSecretsId>my-id</UserSecretsId></PropertyGroup></Project>');
        expect(mockState.errors).toEqual([]);
        expect(mockSend.mock.calls[0][0].headers).toEqual([{ name: 'X-Key', value: 's3cret' }]);
    });

    it('a secret that is not set says to set it', async () => {
        process.env.HOME = folder;
        process.env.APPDATA = folder;
        await send({ key: { provider: 'AspnetUserSecrets', secretName: 'config:ApiKey' } }, '<Project><PropertyGroup><UserSecretsId>no-file</UserSecretsId></PropertyGroup></Project>');
        expect(mockState.errors).toEqual(['The request was not sent: The user secret config:ApiKey is not set (dotnet user-secrets set)']);
    });

    it('a project without a UserSecretsId says the secret needs one', async () => {
        await send({ key: { provider: 'AspnetUserSecrets', secretName: 'ApiKey' } });
        expect(mockState.errors).toEqual(['The request was not sent: The secret ApiKey needs a project with a UserSecretsId in the folder of http-client.env.json']);
    });

    it('another provider is refused with where to put the value instead', async () => {
        await send({ key: { provider: 'AzureKeyVault', secretName: 'ApiKey' } });
        expect(mockState.errors).toEqual(['The request was not sent: Secrets from AzureKeyVault are not supported yet (Visual Studio reads them); put the value in http-client.env.json.user']);
    });
});

describe('activateHttpClient: environments', () => {
    it('the status bar shows the chosen environment for a .http editor and hides for others', () => {
        fs.writeFileSync(path.join(folder, 'http-client.env.json'), JSON.stringify({ dev: {}, prod: {} }));
        const document = httpDocument(path.join(folder, 'a.http'), 'GET /\n');
        editorOn(document);
        activateHttpClient(makeContext({ 'shinobi.http.environment': 'prod' }));
        expect(mockState.status).toMatchObject({ visible: true, text: '$(server-environment) prod' });

        editorOn(httpDocument(path.join(folder, 'a.cs'), '', 'csharp'));
        mockState.listeners.activeEditor.forEach(listener => listener(undefined));
        expect(mockState.status.visible).toBe(false);
    });

    it('an unknown chosen name falls back to the first environment; none chosen shows "No environment"', () => {
        fs.writeFileSync(path.join(folder, 'http-client.env.json'), JSON.stringify({ dev: {}, prod: {} }));
        editorOn(httpDocument(path.join(folder, 'a.http'), 'GET /\n'));
        activateHttpClient(makeContext({ 'shinobi.http.environment': 'gone' }));
        expect(mockState.status.text).toBe('$(server-environment) dev');
        activateHttpClient(makeContext({ 'shinobi.http.environment': '' }));
        expect(mockState.status.text).toBe('$(server-environment) No environment');
    });

    it('Select Environment without an environment file says so', async () => {
        editorOn(httpDocument(path.join(folder, 'a.http'), 'GET /\n'));
        await activateHttpClient(makeContext()).selectEnvironment();
        expect(mockState.information).toEqual(['No http-client.env.json in the folder of the .http file or above it']);
    });

    it('Select Environment lists the environments and "No environment", marks the current one and keeps the choice', async () => {
        fs.writeFileSync(path.join(folder, 'http-client.env.json'), JSON.stringify({ $shared: { a: '1' }, dev: { a: '2' } }));
        fs.writeFileSync(path.join(folder, 'http-client.env.json.user'), JSON.stringify({ mine: { a: '3' } }));
        editorOn(httpDocument(path.join(folder, 'a.http'), 'GET http://localhost/{{a}}\n'));
        const context = makeContext();
        const feature = activateHttpClient(context);

        mockState.quickPick = items => items.find(item => item.label === 'No environment');
        await feature.selectEnvironment();
        expect(mockState.quickPickItems).toEqual([
            { label: 'dev', description: 'current' }, { label: 'mine', description: undefined }, { label: 'No environment', description: undefined },
        ]);
        expect(context.workspace['shinobi.http.environment']).toBe('');
        expect(mockState.status.text).toBe('$(server-environment) No environment');

        // No environment: $shared only
        mockSend.mockResolvedValue(response(''));
        await feature.sendRequest();
        expect(mockSend.mock.calls[0][0].url).toBe('http://localhost/1');

        mockState.quickPick = items => items.find(item => item.label === 'mine');
        await feature.selectEnvironment();
        expect(context.workspace['shinobi.http.environment']).toBe('mine');
        await feature.sendRequest();
        expect(mockSend.mock.calls[1][0].url).toBe('http://localhost/3');

        // Escape keeps the choice
        mockState.quickPick = () => undefined;
        await feature.selectEnvironment();
        expect(context.workspace['shinobi.http.environment']).toBe('mine');
    });
});

describe('activateHttpClient: warnings and code lenses', () => {
    it('warns about undefined variables of open .http documents, again on change and after an environment file is saved', () => {
        const document = httpDocument(path.join(folder, 'a.http'), '@a=1\nGET http://localhost/{{a}}/{{b}}\n');
        mockState.textDocuments = [document, httpDocument(path.join(folder, 'a.cs'), '{{b}}', 'csharp')];
        activateHttpClient(makeContext());
        const warnings = mockState.diagnostics.get(document.uri.toString())!;
        expect(warnings.map(warning => [warning.message, warning.range.startLine, warning.range.startCharacter, warning.source])).toEqual([
            ['The variable b is not defined in the .http file or in an environment', 1, 27, 'http'],
        ]);
        expect(mockState.diagnostics.size).toBe(1);

        fs.writeFileSync(path.join(folder, 'http-client.env.json'), JSON.stringify({ dev: { b: 'x' } }));
        mockState.listeners.save.forEach(listener => listener({ fileName: path.join(folder, 'other.json') }));
        expect(mockState.diagnostics.get(document.uri.toString())).toHaveLength(1);
        mockState.listeners.save.forEach(listener => listener({ fileName: path.join(folder, 'http-client.env.json') }));
        expect(mockState.diagnostics.get(document.uri.toString())).toEqual([]);

        mockState.listeners.close.forEach(listener => listener(document));
        expect(mockState.diagnostics.has(document.uri.toString())).toBe(false);

        const changed = httpDocument(path.join(folder, 'b.http'), 'GET {{c}}\n');
        mockState.listeners.change.forEach(listener => listener({ document: changed }));
        expect(mockState.diagnostics.get(changed.uri.toString())).toHaveLength(1);
    });

    it('a .http document that is not a file is checked without environments', () => {
        const document = { uri: vscode.Uri.from({ scheme: 'untitled', path: '/Untitled-1' }), languageId: 'http', getText: () => 'GET {{x}}\n' };
        activateHttpClient(makeContext());
        mockState.listeners.open.forEach(listener => listener(document));
        expect(mockState.diagnostics.get(document.uri.toString())).toHaveLength(1);
    });

    it('puts a Send request lens on each request line, with the document and line as arguments', () => {
        activateHttpClient(makeContext());
        const document = httpDocument(path.join(folder, 'a.http'), 'GET http://a/\n\n###\n\nPOST http://b/\n');
        const lenses = mockState.codeLensProvider.provideCodeLenses(document);
        expect(lenses.map((lens: any) => [lens.range.startLine, lens.command.title, lens.command.command, lens.command.arguments[1]])).toEqual([
            [0, 'Send request', 'shinobi.http.sendRequest', 0],
            [4, 'Send request', 'shinobi.http.sendRequest', 4],
        ]);
    });
});

describe('activateHttpClient: REST Client hint', () => {
    const until = async (condition: () => boolean) => {
        for (const end = Date.now() + 5000; !condition(); await new Promise(resolve => setImmediate(resolve))) {
            if (Date.now() > end) {
                throw new Error('timed out');
            }
        }
    };

    it('is shown when REST Client is installed and not dismissed', async () => {
        mockState.extensions.add('humao.rest-client');
        activateHttpClient(makeContext());
        await until(() => mockState.information.length > 0);
        expect(mockState.information[0]).toMatch(/REST Client extension is installed too/);
    });

    it('is not shown once dismissed', () => {
        mockState.extensions.add('humao.rest-client');
        activateHttpClient(makeContext({}, { 'shinobi.http.restClientHintDismissed': true }));
        // showRestClientHint decides before its first await
        expect(mockState.information).toEqual([]);
    });
});
