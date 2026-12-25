const failures: Array<[string, unknown]> = [];
const typeActions = new Map<string, unknown[]>();
const typeRuns: Array<[string, unknown[]]> = [];
const checkedRuns: Array<[string, unknown[]]> = [];

vi.mock('vscode', () => ({
    CodeActionKind: { RefactorExtract: 'refactor.extract', RefactorRewrite: 'refactor.rewrite', RefactorMove: 'refactor.move' },
    Uri: { joinPath: (base: { fsPath: string }, part: string) => ({ fsPath: `${base.fsPath}/${part}` }) },
}));
vi.mock('../../../../services/refactoring/csharpServer', () => ({
    SERVER_EXTENSION_PATHS: ['out/a.dll'],
    CSharpServer: class { constructor(public paths: string[]) { } },
}));
vi.mock('../../../../services/refactoring/applyResult', () => ({ showRefactoringFailure: (title: string, error: unknown) => failures.push([title, error]) }));
vi.mock('../../../../services/refactoring/typeRefactoring', () => ({
    TypeRefactoring: class {
        constructor(_server: unknown, public spec: { command: string; actionTitle: string }) { }
        async provideCodeActions() { return typeActions.get(this.spec.command) ?? []; }
        async run(...args: unknown[]) {
            typeRuns.push([this.spec.command, args]);
            if (args[0] === 'fail') throw new Error('no');
        }
    },
}));
vi.mock('../../../../services/refactoring/extractMethodChecked', async () => {
    const actual = await vi.importActual<typeof import('../../../../services/refactoring/extractMethodChecked')>('../../../../services/refactoring/extractMethodChecked');
    return {
        ...actual,
        ExtractMethodChecked: class {
            constructor(_server: unknown, public extraction: { command: string; title: string }) { }
            async provideCodeActions() { return [`checked:${this.extraction.command}`]; }
            async run(...args: unknown[]) { checkedRuns.push([this.extraction.command, args]); }
        },
    };
});

import { beforeEach, describe, expect, it, vi } from "vitest";

import { Refactorings } from '../../../../services/refactoring/refactorings';
import { REFACTORING_COMMANDS } from '../../../../services/refactoring/refactoringCommands';

const manifest = require('../../../../../package.json') as { contributes: { commands: Array<{ command: string }> } };

describe('Refactorings (the refactoring chunk)', () => {
    beforeEach(() => {
        failures.length = 0;
        typeRuns.length = 0;
        checkedRuns.length = 0;
        typeActions.clear();
    });

    it('has a command for each refactoring that the startup code registers before the chunk loads', () => {
        const refactorings = new Refactorings(undefined, vi.fn());
        expect([...refactorings.commands()].sort()).toEqual([...REFACTORING_COMMANDS].sort());
    });

    it('lists only commands the manifest contributes', () => {
        const contributed = manifest.contributes.commands.map(c => c.command);
        expect(REFACTORING_COMMANDS.filter(command => !contributed.includes(command))).toEqual([]);
    });

    it('offers the actions of every refactoring, in the order they were registered one by one', async () => {
        typeActions.set('shinobi.refactor.extractInterface', ['interface']);
        typeActions.set('shinobi.refactor.changeSignature', ['signature']);
        const refactorings = new Refactorings(undefined, vi.fn());
        const actions = await refactorings.provideCodeActions({} as never, {} as never, {} as never, {} as never);
        expect(actions).toEqual([
            'checked:shinobi.refactor.extractMethodChecked',
            'checked:shinobi.refactor.extractLocalFunctionChecked',
            'interface',
            'signature',
        ]);
    });

    it('runs the refactoring of a command with its arguments', async () => {
        const refactorings = new Refactorings(undefined, vi.fn());
        await refactorings.run('shinobi.refactor.pullUp', ['uri', 'position']);
        await refactorings.run('shinobi.refactor.extractMethodChecked', ['uri', 'range']);
        expect(typeRuns).toEqual([['shinobi.refactor.pullUp', ['uri', 'position']]]);
        expect(checkedRuns).toEqual([['shinobi.refactor.extractMethodChecked', ['uri', 'range']]]);
    });

    it('shows a failure under the refactoring\'s title', async () => {
        const refactorings = new Refactorings(undefined, vi.fn());
        await refactorings.run('shinobi.refactor.extractInterface', ['fail']);
        expect(failures).toHaveLength(1);
        expect(failures[0][0]).toMatch(/Extract interface/i);
    });

    it('finds the server extension next to the extension', () => {
        const refactorings = new Refactorings({ fsPath: '/ext' } as never, vi.fn());
        expect((refactorings.server as unknown as { paths: string[] }).paths).toEqual(['/ext/out/a.dll']);
    });
});
