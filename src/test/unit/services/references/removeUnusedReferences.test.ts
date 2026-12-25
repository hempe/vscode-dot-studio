// Remove Unused References... from the menu: what is checked before the server is asked, and what happens with its answer
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const mockInfo = vi.fn();
const mockWarning = vi.fn();
const mockError = vi.fn();
let mockAvailable = true;
const mockDocument = vi.fn();

vi.mock('vscode', () => ({
    window: {
        showInformationMessage: (...args: unknown[]) => mockInfo(...args),
        showWarningMessage: (...args: unknown[]) => mockWarning(...args),
        showErrorMessage: (...args: unknown[]) => mockError(...args),
        withProgress: (_options: unknown, task: () => unknown) => task(),
    },
    ProgressLocation: { Notification: 15 },
    Uri: { file: (fsPath: string) => ({ fsPath, toString: () => `file://${fsPath}` }) },
}), { virtual: true });
vi.mock('../../../../services/refactoring/csharpServer', () => {
    class RefactoringRefusedError extends Error {}
    class ServerExtensionIncompatibleError extends Error {}
    return { CSharpServer: { isAvailable: async () => mockAvailable }, RefactoringRefusedError, ServerExtensionIncompatibleError };
});
vi.mock('../../../../features/loaders', () => ({ refactorings: async () => ({ server: { document: mockDocument } }) }));

import { findUnusedReferences, sourceFileOf } from '../../../../services/references/removeUnusedReferences';
import { RefactoringRefusedError } from '../../../../services/refactoring/csharpServer';

const PROJECT = `<Project Sdk="Microsoft.NET.Sdk">
  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
    <PackageReference Include="Humanizer.Core" Version="2.14.1" />
  </ItemGroup>
</Project>
`;

let folder: string;
let projectPath: string;
const write = (relative: string, content = '') => {
    const file = path.join(folder, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
};

beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'unused-refs-'));
    projectPath = write('App/App.csproj', PROJECT);
    write('App/obj/project.assets.json', '{}');
    write('App/Program.cs', 'class P { }');
    mockAvailable = true;
    [mockInfo, mockWarning, mockError, mockDocument].forEach(mock => mock.mockReset());
});
afterEach(() => { fs.rmSync(folder, { recursive: true, force: true }); });

const answer = (references: unknown[], compileErrors = 0) => mockDocument.mockResolvedValue({ references, compileErrors, frameworks: 1, analysedFrameworks: 1 });

describe('Remove Unused References: the command', () => {
    it('asks the server with a source file of the project and the assets file, and gives the dialog\'s rows: the unused ones', async () => {
        answer([
            { kind: 'package', name: 'Newtonsoft.Json', used: true },
            { kind: 'package', name: 'Humanizer.Core', used: false },
        ]);

        const rows = await findUnusedReferences(projectPath);

        expect(mockDocument).toHaveBeenCalledWith(expect.objectContaining({ fsPath: path.join(folder, 'App', 'Program.cs') }),
            'Shinobi.Refactorings.UnusedReferencesHandler', { assetsPath: path.join(folder, 'App', 'obj', 'project.assets.json') });
        expect(rows).toEqual([{ id: 'package:Humanizer.Core', name: 'Humanizer.Core', kind: 'package', action: 'remove', reason: undefined }]);
    });

    it('says so when nothing is unused, and opens no dialog', async () => {
        answer([{ kind: 'package', name: 'Newtonsoft.Json', used: true }]);

        expect(await findUnusedReferences(projectPath)).toBeUndefined();
        expect(mockInfo).toHaveBeenCalledWith('App has no unused references.');
    });

    it('refuses a project with compile errors: code that does not bind could make a used reference look unused', async () => {
        answer([{ kind: 'package', name: 'Humanizer.Core', used: false }], 3);

        expect(await findUnusedReferences(projectPath)).toBeUndefined();
        expect(mockWarning).toHaveBeenCalledWith(expect.stringMatching(/^App has 3 compile errors\. Fix them first/));
    });

    it('needs a restore, the C# extension and a C# or Visual Basic project', async () => {
        fs.rmSync(path.join(folder, 'App', 'obj'), { recursive: true });
        await findUnusedReferences(projectPath);
        expect(mockWarning).toHaveBeenLastCalledWith(expect.stringMatching(/^Restore App first/));

        mockAvailable = false;
        await findUnusedReferences(projectPath);
        expect(mockWarning).toHaveBeenLastCalledWith(expect.stringMatching(/needs the C# extension/));

        await findUnusedReferences(write('Lib/Lib.fsproj'));
        expect(mockInfo).toHaveBeenLastCalledWith('Remove Unused References works on C# and Visual Basic projects.');
        expect(mockDocument).not.toHaveBeenCalled();
    });

    it('shows the server\'s refusal, and that the server has not loaded the project yet', async () => {
        mockDocument.mockRejectedValueOnce(new RefactoringRefusedError('App has no project file.'));
        await findUnusedReferences(projectPath);
        expect(mockWarning).toHaveBeenLastCalledWith('App has no project file.');

        mockDocument.mockRejectedValueOnce(new Error('No handler found for Shinobi.Refactorings.UnusedReferencesHandler'));
        await findUnusedReferences(projectPath);
        expect(mockWarning).toHaveBeenLastCalledWith('The C# language server has not loaded App yet. Try again when it has.');
    });
});

describe('Remove Unused References: the document the server is asked about', () => {
    it('is a source file of the project: the top folder first, not bin or obj, not a nested project\'s', () => {
        fs.rmSync(path.join(folder, 'App', 'Program.cs'));
        write('App/obj/Debug/App.AssemblyInfo.cs');
        write('App/Nested/Nested.csproj');
        write('App/Nested/Other.cs');
        write('App/Models/Z.cs');
        write('App/Controllers/A.cs');

        expect(sourceFileOf(projectPath)).toBe(path.join(folder, 'App', 'Controllers', 'A.cs'));
    });

    it('is a .vb file for a Visual Basic project, none for a project without source', () => {
        const vb = write('Vb/Vb.vbproj');
        write('Vb/Module1.vb');
        write('Vb/Ignored.cs');
        expect(sourceFileOf(vb)).toBe(path.join(folder, 'Vb', 'Module1.vb'));
        expect(sourceFileOf(write('Empty/Empty.csproj'))).toBeUndefined();
    });
});
