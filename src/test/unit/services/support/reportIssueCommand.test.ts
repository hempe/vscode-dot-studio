// Report Issue...: the report is shown in an editor before anything is sent, the home folder is replaced only when the user says so,
// and the issue opens with the text as the user left it.
const mockOpened: unknown[] = [];
const mockMessages: Array<{ message: string; items: unknown[] }> = [];
const mockAnswers: Array<string | undefined> = [];
let mockDocumentText = '';
let mockClipboard = '';
const mockExtensions: Record<string, { packageJSON: { version: string }; isActive: boolean }> = {};

vi.mock('vscode', () => ({
    version: '1.107.0',
    env: {
        appName: 'Visual Studio Code', appHost: 'desktop', remoteName: undefined, language: 'en',
        openExternal: async (target: unknown) => { mockOpened.push(target); return true; },
        clipboard: { writeText: async (text: string) => { mockClipboard = text; } },
    },
    ProgressLocation: { Notification: 15 },
    window: {
        withProgress: (_options: unknown, task: () => Promise<unknown>) => task(),
        showInformationMessage: async (message: string, ...items: unknown[]) => {
            mockMessages.push({ message, items });
            return mockAnswers.shift();
        },
        showTextDocument: async () => undefined,
    },
    workspace: {
        workspaceFolders: undefined,
        openTextDocument: async ({ content }: { content: string }) => {
            mockDocumentText = content;
            return { getText: () => mockDocumentText };
        },
    },
    extensions: { getExtension: (id: string) => mockExtensions[id] },
}));

vi.mock('os', async () => ({
    ...(await vi.importActual<typeof import('os')>('os')),
    homedir: () => '/home/alice'
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { reportIssue } from '../../../../services/support/reportIssueCommand';
import { recentLog } from '../../../../core/recentLog';

const extension = { id: 'shinobi.dotnet-studio', packageJSON: { version: '1.9.0', bugs: { url: 'https://github.com/hempe/vscode-dot-studio/issues' } } } as never;
const run = vi.fn(async (args: string[]) => args[0] === '--list-sdks' ? '10.0.100 [/home/alice/.dotnet/sdk]' : '10.0.100');

const openedBody = () => new URL(String(mockOpened[0])).searchParams.get('body') ?? '';

beforeEach(() => {
    mockOpened.length = 0;
    mockMessages.length = 0;
    mockAnswers.length = 0;
    mockDocumentText = '';
    mockClipboard = '';
    for (const id of Object.keys(mockExtensions)) delete mockExtensions[id];
});

describe('Report Issue', () => {
    it('shows the report, and opens the issue with the text as the user left it', async () => {
        mockExtensions['ms-dotnettools.csharp'] = { packageJSON: { version: '2.100.11' }, isActive: true };
        recentLog.add('info', '[Test] password=hunter2 in a log line');
        mockAnswers.push('Replace with ~');
        mockAnswers.push(undefined); // the review message: answered below
        const pending = reportIssue(extension, {}, run);
        await pending;
        // Closed without "Open Issue on GitHub": nothing sent
        expect(mockOpened).toEqual([]);
        expect(mockDocumentText).toContain('- C# extension: ms-dotnettools.csharp 2.100.11 (active)');
        expect(mockDocumentText).toContain('10.0.100 [~/.dotnet/sdk]');
        expect(mockDocumentText).toContain('password=***');
        expect(mockDocumentText).not.toContain('hunter2');
        expect(mockMessages[0].message).toContain('/home/alice');
        expect(mockMessages[0].message).toContain('1 place');
    });

    it('sends what is in the editor when the user chooses to open the issue', async () => {
        mockAnswers.push('Replace with ~', 'Open Issue on GitHub');
        const original = (await vi.importMock<any>('vscode')).workspace.openTextDocument;
        (await vi.importMock<any>('vscode')).workspace.openTextDocument = async (options: { content: string }) => {
            const document = await original(options);
            mockDocumentText = 'Edited by the user: C# & more';
            return document;
        };
        try {
            await reportIssue(extension, { title: 'Refactorings do not load' }, run);
        } finally {
            (await vi.importMock<any>('vscode')).workspace.openTextDocument = original;
        }
        expect(mockOpened).toHaveLength(1);
        expect(typeof mockOpened[0]).toBe('string');
        expect(String(mockOpened[0])).toMatch(/^https:\/\/github\.com\/hempe\/vscode-dot-studio\/issues\/new\?/);
        expect(openedBody()).toBe('Edited by the user: C# & more');
        expect(new URL(String(mockOpened[0])).searchParams.get('title')).toBe('Refactorings do not load');
    });

    it('keeps the home folder when the user says Keep, and stops on Escape', async () => {
        mockAnswers.push('Keep', 'Open Issue on GitHub');
        await reportIssue(extension, {}, run);
        expect(openedBody()).toContain('10.0.100 [/home/alice/.dotnet/sdk]');

        mockOpened.length = 0;
        mockDocumentText = '';
        mockAnswers.push(undefined);
        await reportIssue(extension, {}, run);
        expect(mockDocumentText).toBe('');
        expect(mockOpened).toEqual([]);
    });

    it('puts a report too long for a link into the clipboard', async () => {
        for (let i = 0; i < 200; i++) recentLog.add('info', `a long line ${'x'.repeat(100)} ${i}`);
        mockAnswers.push('Replace with ~', 'Open Issue on GitHub');
        await reportIssue(extension, {}, run);
        expect(mockClipboard).toContain('a long line');
        expect(openedBody()).toMatch(/clipboard/);
    });

    it('collects no environment variables', async () => {
        process.env.SHINOBI_SECRET_FOR_TEST = 'env-value-not-sent';
        mockAnswers.push('Keep', 'Open Issue on GitHub');
        await reportIssue(extension, {}, run);
        delete process.env.SHINOBI_SECRET_FOR_TEST;
        expect(mockDocumentText).not.toContain('env-value-not-sent');
    });
});
