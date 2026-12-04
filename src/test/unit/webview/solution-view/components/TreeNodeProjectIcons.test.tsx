// Project icons as in Visual Studio's Solution Explorer: a web project and a test project look different from a library or console app,
// and the colour says the language (C#, Visual Basic, F#); a file icon theme with its own project icon still wins
import { render } from '@testing-library/react';
import { TreeNode } from '../../../../../webview/solution-view/components/TreeNode/TreeNode';
import { IconThemeContext } from '../../../../../webview/solution-view/components/TreeNode/IconThemeContext';
import { NodeIdString } from '../../../../../types/nodeId';
import { ProjectNode } from '../../../../../types';
import { IconThemePayload } from '../../../../../types/iconTheme';

const props = {
    level: 0,
    onProjectAction: jest.fn(),
    onToggleExpand: jest.fn(),
    onNodeClick: jest.fn(),
    onNodeFocus: jest.fn(),
    onRenameConfirm: jest.fn(),
    onRenameCancel: jest.fn(),
};

const project = (fileName: string, extra: Partial<ProjectNode> = {}): ProjectNode =>
    ({ type: 'project', name: fileName.replace(/\.\w+$/, ''), fileName, nodeId: `project-${fileName}` as NodeIdString, ...extra });

const icon = (n: ProjectNode, theme: IconThemePayload | null = null) => {
    const { container } = render(<IconThemeContext.Provider value={theme}><TreeNode {...props} node={n} /></IconThemeContext.Provider>);
    return container.querySelector('.node-icon .codicon') as HTMLElement | null;
};

describe('project icons', () => {
    test('a web project shows a globe', () => {
        expect(icon(project('Shop.Web.csproj', { isWebProject: true }))?.className).toContain('codicon-globe');
    });

    test('a test project shows a beaker', () => {
        expect(icon(project('Shop.Tests.csproj', { isTestProject: true }))?.className).toContain('codicon-beaker');
    });

    test('a library or console app keeps the code icon', () => {
        expect(icon(project('Shop.Core.csproj'))?.className).toContain('codicon-file-code');
    });

    test('the colour says the language: C# green, Visual Basic purple, F# blue', () => {
        expect(icon(project('App.csproj'))?.style.color).toBe('rgb(59, 167, 69)');
        expect(icon(project('App.vbproj'))?.style.color).toBe('rgb(104, 33, 122)');
        expect(icon(project('App.fsproj', { isTestProject: true }))?.style.color).toBe('rgb(55, 139, 186)');
    });

    test('a file icon theme with a project icon still wins', () => {
        const theme: IconThemePayload = {
            icons: { _csproj: { svg: 'https://theme/csproj.svg' } }, fonts: [], folder: undefined, file: undefined,
            fileNames: {}, fileExtensions: { csproj: '_csproj' }, folderNames: {}, folderNamesExpanded: {}, languageFileNames: {}, languageFileExtensions: {},
        } as unknown as IconThemePayload;
        expect(icon(project('Shop.Web.csproj', { isWebProject: true }), theme)).toBeNull();
    });
});

describe('wwwroot', () => {
    test('shows a globe, as in Visual Studio', () => {
        expect(icon({ type: 'folder', name: 'wwwroot', nodeId: 'folder-wwwroot' as NodeIdString })?.className).toContain('codicon-globe');
    });
});
