// Project icons as in Visual Studio's Solution Explorer: a web project and a test project look different from a library or console app,
// and the colour says the language (C#, Visual Basic, F#); a file icon theme with its own project icon still wins
import { describe, expect, test, vi } from "vitest";

import { render } from '@testing-library/react';
import { TreeNode } from '../../../../../webview/solution-view/components/TreeNode/TreeNode';
import { IconThemeContext } from '../../../../../webview/solution-view/components/TreeNode/IconThemeContext';
import { NodeIdString } from '../../../../../types/nodeId';
import { ProjectNode } from '../../../../../types';
import { IconThemePayload } from '../../../../../types/iconTheme';

const props = {
    level: 0,
    onProjectAction: vi.fn(),
    onToggleExpand: vi.fn(),
    onNodeClick: vi.fn(),
    onNodeFocus: vi.fn(),
    onRenameConfirm: vi.fn(),
    onRenameCancel: vi.fn(),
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

    test('the colour says the language: C# green, Visual Basic purple, F# blue (theme-aware variables, iconColors.ts)', () => {
        expect(icon(project('App.csproj'))?.style.color).toBe('var(--shinobi-icon-csharp)');
        expect(icon(project('App.vbproj'))?.style.color).toBe('var(--shinobi-icon-vb)');
        expect(icon(project('App.fsproj', { isTestProject: true }))?.style.color).toBe('var(--shinobi-icon-fsharp)');
    });

    test('a file icon theme with a project icon still wins', () => {
        const theme: IconThemePayload = {
            icons: { _csproj: { svg: 'https://theme/csproj.svg' } }, fonts: [], folder: undefined, file: undefined,
            fileNames: {}, fileExtensions: { csproj: '_csproj' }, folderNames: {}, folderNamesExpanded: {}, languageFileNames: {}, languageFileExtensions: {},
        } as unknown as IconThemePayload;
        expect(icon(project('Shop.Web.csproj', { isWebProject: true }), theme)).toBeNull();
    });
});

describe('MSBuild projects that are not .NET projects', () => {
    test('a JavaScript project (.esproj) shows braces in JavaScript yellow', () => {
        const shown = icon(project('web.client.esproj', { projectKind: 'javascript' }));
        expect(shown?.className).toContain('codicon-json');
        expect(shown?.style.color).toBe('var(--shinobi-icon-javascript)');
    });

    test('a SQL database project (.sqlproj) shows a database', () => {
        expect(icon(project('Db.sqlproj', { projectKind: 'sql' }))?.className).toContain('codicon-database');
    });

    test('any other MSBuild project shows the plain project icon', () => {
        expect(icon(project('docker-compose.dcproj', { projectKind: 'msbuild' }))?.className).toContain('codicon-project');
        expect(icon(project('Shared.shproj', { projectKind: 'msbuild' }))?.className).toContain('codicon-project');
    });

    test('a project shown from the files on disk says so in its tooltip', () => {
        const { container } = render(<TreeNode {...props} node={project('Shared.shproj', { projectKind: 'msbuild', filesFromDisk: true })} />);
        expect(container.querySelector('.node-name')?.getAttribute('title')).toMatch(/Shared.*MSBuild could not read this project here/);
    });
});

describe('wwwroot', () => {
    test('shows a globe, as in Visual Studio', () => {
        expect(icon({ type: 'folder', name: 'wwwroot', nodeId: 'folder-wwwroot' as NodeIdString })?.className).toContain('codicon-globe');
    });
});
