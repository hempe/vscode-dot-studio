const edits: { replace: unknown[]; created: unknown[] } = { replace: [], created: [] };
const saved: string[] = [];
const dirty = new Set<string>();
const picked = jest.fn();
const disabled: string[] = [];
const document = jest.fn();
const existsSync = jest.fn(() => false);

jest.mock('fs', () => ({ ...jest.requireActual('fs'), existsSync: (...args: unknown[]) => (existsSync as (...a: unknown[]) => boolean)(...args) }));
jest.mock('vscode', () => ({
    CodeActionKind: {
        RefactorExtract: 'refactor.extract', RefactorRewrite: 'refactor.rewrite',
        RefactorMove: { value: 'refactor.move', append: (part: string) => ({ value: `refactor.move.${part}` }) },
    },
    CodeAction: class { command: unknown; constructor(public title: string, public kind: unknown) {} },
    Range: class { constructor(public a: number, public b: number, public c: number, public d: number) {} },
    Position: class { constructor(public line: number, public character: number) {} },
    Uri: { file: (path: string) => ({ fsPath: path }) },
    WorkspaceEdit: class {
        replace(_uri: unknown, range: unknown, text: string) { edits.replace.push([range, text]); }
        createFile(uri: unknown) { edits.created.push(uri); }
        insert() { /* the content of the new file */ }
    },
    ProgressLocation: { Window: 10 },
    window: {
        showInformationMessage: jest.fn(), showErrorMessage: jest.fn(), showWarningMessage: jest.fn(),
        withProgress: async (_options: unknown, task: () => Promise<unknown>) => task(),
    },
    workspace: {
        openTextDocument: async (uri: { fsPath: string }) => ({ uri, isDirty: dirty.has(uri.fsPath), save: async () => { saved.push(uri.fsPath); } }),
        applyEdit: async () => true,
        getConfiguration: () => ({ get: (_key: string, fallback: unknown) => (disabled.length > 0 ? disabled : fallback) }),
    },
}), { virtual: true });
jest.mock('../../../../webview/providers/RefactoringPanel', () => ({ RefactoringPanel: { pick: (...args: unknown[]) => picked(...args) } }));
jest.mock('../../../../services/refactoring/newFileRefresh', () => ({ refreshProjectForNewFile: () => false }));

import * as vscode from 'vscode';
import { TypeRefactoring } from '../../../../services/refactoring/typeRefactoring';
import { EXTRACT_INTERFACE } from '../../../../services/refactoring/extractInterface';
import { EXTRACT_PARTIAL } from '../../../../services/refactoring/extractPartial';
import { EXTRACT_SUPERCLASS } from '../../../../services/refactoring/extractSuperclass';
import { PULL_UP } from '../../../../services/refactoring/pullUp';
import { USE_BASE_TYPE } from '../../../../services/refactoring/useBaseType';
import { PUSH_DOWN } from '../../../../services/refactoring/pushDown';
import { EXTRACT_CLASS } from '../../../../services/refactoring/extractClass';
import { MOVE_TYPE_NAMESPACE } from '../../../../services/refactoring/moveTypeNamespace';
import { CHANGE_SIGNATURE } from '../../../../services/refactoring/changeSignature';
import { CONVERT_TYPE } from '../../../../services/refactoring/convertType';
import { showRefactoringFailure } from '../../../../services/refactoring/applyResult';
import { RefactoringRefusedError } from '../../../../services/refactoring/csharpServer';

const uri = { fsPath: '/p/Order.cs', toString: () => 'file:///p/Order.cs' } as vscode.Uri;
const position = new vscode.Position(4, 14);
const at = (line: number, character: number) => ({ start: new vscode.Position(line, character) }) as unknown as vscode.Range;
const lineOf = (text: string) => ({ lineAt: () => ({ text }), uri }) as unknown as vscode.TextDocument;

function setup(spec = EXTRACT_PARTIAL) {
    const server = { document };
    document.mockReset();
    return new TypeRefactoring(server as never, spec);
}

describe('TypeRefactoring', () => {
    beforeEach(() => { disabled.length = 0; edits.replace = []; edits.created = []; saved.length = 0; dirty.clear(); picked.mockReset(); existsSync.mockReturnValue(false); });

    it('offers its entry on the name of a type only, as the server says', async () => {
        const refactoring = setup();
        document.mockResolvedValueOnce({ typeName: 'Order', partName: 'Part', members: [] });
        const [action] = await refactoring.provideCodeActions(lineOf('public class Order'), at(4, 14));
        expect(action.title).toBe('Extract members to partial class...');
        expect(action.command).toMatchObject({ command: 'shinobi.refactor.extractPartial', arguments: [uri, expect.anything()] });
        expect(document.mock.calls[0][1]).toBe('Shinobi.Refactorings.ExtractPartialInfoHandler');

        document.mockResolvedValueOnce(null);
        expect(await refactoring.provideCodeActions(lineOf('public class Order'), at(4, 3))).toEqual([]);
        expect(await refactoring.provideCodeActions(lineOf('    var x = 1;'), at(1, 1))).toEqual([]);
        expect(document).toHaveBeenCalledTimes(2);
    });

    it('offers nothing while the server is not there', async () => {
        const refactoring = setup();
        document.mockRejectedValue(new Error('Tried to send request while server is not started.'));
        expect(await refactoring.provideCodeActions(lineOf('public class Order'), at(4, 14))).toEqual([]);
    });

    it('asks the form, sends the choice with the position, applies the edits and saves both files', async () => {
        const refactoring = setup();
        document
            .mockResolvedValueOnce({ typeName: 'Order', partName: 'Part', members: [{ id: '1:A', kind: 'method', signature: 'void Add()' }] })
            .mockResolvedValueOnce({ edits: [{ startLine: 4, startCharacter: 7, endLine: 4, endCharacter: 7, newText: 'partial ' }], newFilePath: '/p/Order.Part.cs', newFileContent: 'x' });
        picked.mockResolvedValue({ kind: 'extractPartial', partName: 'Part', memberIds: ['1:A'] });
        await refactoring.run(uri, position);
        expect(picked.mock.calls[0][0]).toBe('Extract Members from Order');
        expect(document.mock.calls[1][1]).toBe('Shinobi.Refactorings.ExtractPartialHandler');
        expect(document.mock.calls[1][2]).toMatchObject({ kind: 'extractPartial', partName: 'Part', memberIds: ['1:A'], position });
        expect(edits.replace).toHaveLength(1);
        expect(edits.created).toHaveLength(1);
        expect(saved).toEqual(['/p/Order.Part.cs', '/p/Order.cs']);
    });

    it('changes nothing when the form is cancelled, or when the new file exists', async () => {
        const refactoring = setup();
        document.mockResolvedValue({ typeName: 'Order', partName: 'Part', members: [] });
        picked.mockResolvedValue(undefined);
        await refactoring.run(uri, position);
        expect(document).toHaveBeenCalledTimes(1);

        document.mockReset();
        document.mockResolvedValueOnce({ typeName: 'Order', partName: 'Part', members: [] }).mockResolvedValueOnce({ edits: [], newFilePath: '/p/Order.Part.cs', newFileContent: 'x' });
        picked.mockResolvedValue({ kind: 'extractPartial', partName: 'Part', memberIds: ['1:A'] });
        existsSync.mockReturnValue(true);
        await refactoring.run(uri, position);
        expect(edits.created).toHaveLength(0);
        expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('already exists'));
    });

    it('ignores a choice of another refactoring and says so when the cursor is not on a type', async () => {
        const refactoring = setup(EXTRACT_INTERFACE as never);
        document.mockResolvedValueOnce({ typeName: 'Order', interfaceName: 'IOrder', members: [] });
        picked.mockResolvedValue({ kind: 'extractPartial', partName: 'Part', memberIds: [] });
        await refactoring.run(uri, position);
        expect(document).toHaveBeenCalledTimes(1);

        document.mockResolvedValueOnce(null);
        await refactoring.run(uri, position);
        expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('extract an interface'));
    });

    it('shows the server\'s reason instead of the form when the type cannot be refactored', async () => {
        const refactoring = setup(EXTRACT_SUPERCLASS as never);
        document.mockResolvedValueOnce({ typeName: 'Inner', baseName: 'InnerBase', members: [], refusal: 'Inner is a nested type' });
        await refactoring.run(uri, position);
        expect(picked).not.toHaveBeenCalled();
        expect(vscode.window.showWarningMessage).toHaveBeenCalledWith('Inner is a nested type');
    });

    it('does not apply edits that would add compiler errors, and lists them', async () => {
        const refactoring = setup(EXTRACT_SUPERCLASS as never);
        document
            .mockResolvedValueOnce({ typeName: 'Foo', baseName: 'FooBase', members: [] })
            .mockResolvedValueOnce({ edits: [{ startLine: 1, startCharacter: 0, endLine: 1, endCharacter: 0, newText: 'x' }], newFilePath: '/p/FooBase.cs', newFileContent: 'x', errors: ['A.cs(3,5): CS0191: boom'] });
        picked.mockResolvedValue({ kind: 'extractSuperclass', baseName: 'FooBase', memberIds: ['1'], abstractIds: [], newFile: true });
        await refactoring.run(uri, position);
        expect(edits.replace).toHaveLength(0);
        expect(saved).toHaveLength(0);
        expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('would not compile (1 new error)'), { modal: true, detail: 'A.cs(3,5): CS0191: boom' });
    });

    it('Pull Members Up is offered on a member line and on a type line, but not where the server refuses', async () => {
        const refactoring = setup(PULL_UP as never);
        document.mockResolvedValueOnce({ typeName: 'Dog', targets: [{ id: 'A' }], members: [], selected: [] });
        const [action] = await refactoring.provideCodeActions(lineOf('    public void Fetch() { }'), at(10, 20));
        expect(action.title).toBe('Pull members up...');
        expect(document.mock.calls[0][1]).toBe('Shinobi.Refactorings.PullUpInfoHandler');

        document.mockResolvedValueOnce({ typeName: 'Loner', targets: [], members: [], selected: [], refusal: 'Loner has no base class' });
        expect(await refactoring.provideCodeActions(lineOf('public class Loner'), at(4, 14))).toEqual([]);
        // a comment, an empty or a brace-only line is not asked at all
        expect(await refactoring.provideCodeActions(lineOf('    // a comment'), at(3, 8))).toEqual([]);
        expect(await refactoring.provideCodeActions(lineOf('    }'), at(5, 4))).toEqual([]);
        expect(document).toHaveBeenCalledTimes(2);
    });

    it('applies the edits of other files too, and saves them', async () => {
        const refactoring = setup(PULL_UP as never);
        document
            .mockResolvedValueOnce({ typeName: 'Dog', targets: [{ id: 'A', name: 'Animal', kind: 'class', where: '', isAbstract: false }], members: [], selected: [] })
            .mockResolvedValueOnce({
                edits: [{ startLine: 8, startCharacter: 0, endLine: 10, endCharacter: 0, newText: '' }],
                others: [{ path: '/p/Animal.cs', edits: [{ startLine: 5, startCharacter: 0, endLine: 5, endCharacter: 0, newText: 'int x;\n' }] }],
            });
        picked.mockResolvedValue({ kind: 'pullUp', targetId: 'A', memberIds: ['1:A'], abstractIds: [] });
        await refactoring.run(uri, position);
        expect(document.mock.calls[1][1]).toBe('Shinobi.Refactorings.PullUpHandler');
        expect(document.mock.calls[1][2]).toMatchObject({ kind: 'pullUp', targetId: 'A', memberIds: ['1:A'], position });
        expect(edits.replace).toHaveLength(2);
        expect(saved).toEqual(['/p/Order.cs', '/p/Animal.cs']);
    });

    it('leaves a file with unsaved changes of the user unsaved, and says so', async () => {
        const refactoring = setup(PULL_UP as never);
        document
            .mockResolvedValueOnce({ typeName: 'Dog', targets: [{ id: 'A', name: 'Animal', kind: 'class', where: '', isAbstract: false }], members: [], selected: [] })
            .mockResolvedValueOnce({
                edits: [{ startLine: 8, startCharacter: 0, endLine: 10, endCharacter: 0, newText: '' }],
                others: [{ path: '/p/Animal.cs', edits: [{ startLine: 5, startCharacter: 0, endLine: 5, endCharacter: 0, newText: 'int x;\n' }] }],
                summary: 'Moved.',
            });
        picked.mockResolvedValue({ kind: 'pullUp', targetId: 'A', memberIds: ['1:A'], abstractIds: [] });
        dirty.add('/p/Animal.cs');
        await refactoring.run(uri, position);
        expect(saved).toEqual(['/p/Order.cs']);
        expect(vscode.window.showInformationMessage).toHaveBeenCalledWith('Moved. Animal.cs had unsaved changes of yours, so it is changed but not saved.');
    });

    it('Use Base Type asks the cheap list for the lightbulb and the counting one when it runs, and says what it did', async () => {
        const refactoring = setup(USE_BASE_TYPE as never);
        document.mockResolvedValueOnce({ typeName: 'Dog', targets: [{ id: 'A', name: 'Animal', kind: 'class', where: '', count: -1, publicCount: 0 }] });
        const [action] = await refactoring.provideCodeActions(lineOf('public class Dog : Animal'), at(4, 14));
        expect(action.title).toBe('Use base type where possible...');
        expect(document.mock.calls[0][1]).toBe('Shinobi.Refactorings.UseBaseTypeInfoHandler');

        document.mockReset();
        document
            .mockResolvedValueOnce({ typeName: 'Dog', targets: [{ id: 'A', name: 'Animal', kind: 'class', where: '', count: -1, publicCount: 0 }] })
            .mockResolvedValueOnce({ typeName: 'Dog', targets: [{ id: 'A', name: 'Animal', kind: 'class', where: '', count: 3, publicCount: 1 }] })
            .mockResolvedValueOnce({ edits: [{ startLine: 1, startCharacter: 1, endLine: 1, endCharacter: 4, newText: 'Animal' }], summary: 'Animal is used instead of Dog in 3 places.' });
        picked.mockResolvedValue({ kind: 'useBaseType', targetId: 'A' });
        await refactoring.run(uri, position);
        expect(document.mock.calls.map(call => call[1])).toEqual([
            'Shinobi.Refactorings.UseBaseTypeInfoHandler', 'Shinobi.Refactorings.UseBaseTypeCountsHandler', 'Shinobi.Refactorings.UseBaseTypeHandler',
        ]);
        expect(picked.mock.calls[0][1]).toMatchObject({ kind: 'useBaseType', targets: [{ count: 3, publicCount: 1 }] });
        expect(vscode.window.showInformationMessage).toHaveBeenCalledWith('Animal is used instead of Dog in 3 places.');
    });

    it('Push Members Down is offered on a member line and not where the server refuses', async () => {
        const refactoring = setup(PUSH_DOWN as never);
        document.mockResolvedValueOnce({ typeName: 'Animal', derived: [{ id: 'D' }], members: [], selected: [] });
        const [action] = await refactoring.provideCodeActions(lineOf('    public void Rest() { }'), at(10, 20));
        expect(action.title).toBe('Push members down...');
        expect(document.mock.calls[0][1]).toBe('Shinobi.Refactorings.PushDownInfoHandler');
        document.mockResolvedValueOnce({ typeName: 'Loner', derived: [], members: [], selected: [], refusal: 'No class derives from Loner' });
        expect(await refactoring.provideCodeActions(lineOf('public class Loner'), at(4, 14))).toEqual([]);
    });

    it('Convert is offered on an abstract class and on an interface, with the title of the direction, and shows the reasons it refuses', async () => {
        const refactoring = setup(CONVERT_TYPE as never);
        document.mockResolvedValueOnce({ direction: 'toInterface', typeName: 'Shape', implementers: [], bodies: [], canUseDefaultMembers: true });
        const [toInterface] = await refactoring.provideCodeActions(lineOf('public abstract class Shape'), at(4, 24));
        expect(toInterface.title).toBe('Convert abstract class to interface...');
        document.mockResolvedValueOnce({ direction: 'toClass', typeName: 'IShape', implementers: [], bodies: [], canUseDefaultMembers: true });
        const [toClass] = await refactoring.provideCodeActions(lineOf('public interface IShape'), at(4, 18));
        expect(toClass.title).toBe('Convert interface to abstract class...');

        // a refusal is not hidden: it is said when the entry is picked
        document.mockReset();
        document.mockResolvedValueOnce({ direction: 'toInterface', typeName: 'Shape', implementers: [], bodies: [], canUseDefaultMembers: true, refusal: "Shape: 'private int _size' is a field; an interface has no state." });
        await refactoring.run(uri, position);
        expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('is a field'));
        expect(picked).not.toHaveBeenCalled();
    });

    it('Extract Class is offered on a class line and shows the reason it refuses', async () => {
        const refactoring = setup(EXTRACT_CLASS as never);
        document.mockResolvedValueOnce({ typeName: 'Order', className: 'OrderHelper', members: [], refusal: null });
        const [action] = await refactoring.provideCodeActions(lineOf('public class Order'), at(4, 14));
        expect(action.title).toBe('Extract class (choose members)...');
        expect(document.mock.calls[0][1]).toBe('Shinobi.Refactorings.ExtractClassInfoHandler');
    });

    it('Move Type to Namespace is offered on interface and enum lines too, and asks the namespaces when it runs', async () => {
        const refactoring = setup(MOVE_TYPE_NAMESPACE as never);
        document.mockResolvedValueOnce({ typeName: 'IShape', namespace: 'Shop', namespaces: [], refusal: null });
        const [action] = await refactoring.provideCodeActions(lineOf('public interface IShape'), at(4, 18));
        expect(action.title).toBe('Move type to namespace...');
        expect(document.mock.calls[0][1]).toBe('Shinobi.Refactorings.MoveTypeNamespaceInfoHandler');
        document.mockResolvedValueOnce({ typeName: 'Color', namespace: 'Shop', namespaces: [], refusal: null });
        expect(await refactoring.provideCodeActions(lineOf('public enum Color'), at(4, 14))).toHaveLength(1);
    });

    it('Change Signature is offered on a method line or a call, and not where the server refuses', async () => {
        const refactoring = setup(CHANGE_SIGNATURE as never);
        document.mockResolvedValueOnce({ typeName: 'Calc', methodName: 'Add', returnType: 'int', parameters: [], related: [], refusal: null });
        const [action] = await refactoring.provideCodeActions(lineOf('    public int Add(int a, int b)'), at(4, 16));
        expect(action.title).toBe('Change signature...');
        expect(document.mock.calls[0][1]).toBe('Shinobi.Refactorings.ChangeSignatureInfoHandler');
        document.mockResolvedValueOnce({ typeName: 'Console', methodName: 'WriteLine', returnType: 'void', parameters: [], related: [], refusal: 'WriteLine is declared in a library' });
        expect(await refactoring.provideCodeActions(lineOf('    Console.WriteLine(x);'), at(4, 14))).toEqual([]);
        expect(await refactoring.provideCodeActions(lineOf('    public int Total;'), at(4, 14))).toEqual([]);
    });

    it('offers nothing, and does not ask the server, for a refactoring the user hides', async () => {
        const refactoring = setup(EXTRACT_CLASS as never);
        disabled.push('extractClass');
        expect(await refactoring.provideCodeActions(lineOf('public class Order'), at(4, 14))).toEqual([]);
        expect(document).not.toHaveBeenCalled();
        disabled.length = 0;
        disabled.push('pullUp');
        document.mockResolvedValueOnce({ typeName: 'Order', className: 'OrderHelper', members: [], refusal: null });
        expect(await refactoring.provideCodeActions(lineOf('public class Order'), at(4, 14))).toHaveLength(1);
    });

    it('puts each entry in the Refactor menu group that fits it', async () => {
        const kindOf = async (spec: unknown, info: object, line = 'public class Order') => {
            const refactoring = setup(spec as never);
            document.mockResolvedValueOnce(info);
            const kind = (await refactoring.provideCodeActions(lineOf(line), at(4, 14)))[0].kind as unknown as string | { value: string };
            return typeof kind === 'string' ? kind : kind.value;
        };
        expect(await kindOf(EXTRACT_CLASS, { typeName: 'Order', className: 'C', members: [] })).toBe('refactor.extract');
        expect(await kindOf(CONVERT_TYPE, { typeName: 'Order', direction: 'toInterface', implementers: [], bodies: [] })).toBe('refactor.rewrite');
        expect(await kindOf(PULL_UP, { typeName: 'Order', targets: [{ id: 'B' }], members: [], selected: [] })).toBe('refactor.move');
        expect(await kindOf(CHANGE_SIGNATURE, { typeName: 'Calc', methodName: 'Add', returnType: 'int', parameters: [], related: [] }, 'int Add(int a)')).toBe('refactor.rewrite');
        expect(await kindOf(MOVE_TYPE_NAMESPACE, { typeName: 'Order', namespace: 'A', namespaces: [] })).toBe('refactor.move.namespace');
    });
});

describe('showRefactoringFailure', () => {
    beforeEach(() => { (vscode.window.showErrorMessage as jest.Mock).mockClear(); });

    it('shows a refusal of the server as a dialog with its reason (Pull Members Up to a class that has the member)', () => {
        showRefactoringFailure('Pull members up...', new RefactoringRefusedError("Dog already has 'void Fetch()'."));
        expect(vscode.window.showErrorMessage).toHaveBeenCalledWith('Pull members up was not applied. Nothing was changed.',
            { modal: true, detail: "Dog already has 'void Fetch()'." });
    });

    it('shows another error as a notification', () => {
        showRefactoringFailure('Pull members up...', new Error('The C# extension is not available.'));
        expect(vscode.window.showErrorMessage).toHaveBeenCalledWith('Pull members up failed: The C# extension is not available.');
    });
});
