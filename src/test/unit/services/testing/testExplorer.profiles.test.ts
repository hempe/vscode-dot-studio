// The Test Explorer's run profiles carry translated names: VS Code shows them in "Execute Using Profile..." and the gutter's menu
const mockProfiles: string[] = [];

vi.mock('vscode', () => {
    const disposable = { dispose: () => undefined };
    const items = { forEach: () => undefined, add: () => undefined, delete: () => undefined, get: () => undefined, replace: () => undefined, size: 0 };
    return {
        tests: {
            createTestController: () => ({
                items,
                createRunProfile: (label: string) => { mockProfiles.push(label); return { label, dispose: () => undefined }; },
                createTestItem: () => ({}),
                dispose: () => undefined,
            }),
        },
        TestRunProfileKind: { Run: 1, Debug: 2, Coverage: 3 },
        tasks: { onDidEndTaskProcess: () => disposable },
        commands: { executeCommand: async () => undefined },
        workspace: { workspaceFolders: undefined },
        window: {},
    };
}, { virtual: true });
vi.mock('../../../../core/i18n', () => ({ t: (text: string, ...args: unknown[]) => `zh:${args.reduce<string>((s, arg, i) => s.replace(`{${i}}`, String(arg)), text)}` }));

import { expect, it, vi } from "vitest";

import { TestExplorer } from '../../../../services/testing/testExplorer';

it('names the Run and Debug profiles in the language of VS Code', () => {
    const explorer = new TestExplorer({ projects: () => [] });
    expect(mockProfiles.slice(0, 2)).toEqual(['zh:Run', 'zh:Debug']);
    explorer.dispose();
});
