import { describe, expect, it, vi } from "vitest";
import { render, screen } from '@testing-library/react';
import { TreeNode } from '../../../../../webview/solution-view/components/TreeNode/TreeNode';
import { NodeIdString } from '../../../../../types/nodeId';
import { ProjectNode } from '../../../../../types';

const props = {
    level: 0,
    onProjectAction: vi.fn(),
    onToggleExpand: vi.fn(),
    onNodeClick: vi.fn(),
    onNodeFocus: vi.fn(),
    onRenameConfirm: vi.fn(),
    onRenameCancel: vi.fn(),
};

describe('a temporary solution in the tree', () => {
    it('says it is not saved', () => {
        const node: ProjectNode = { type: 'solution', name: 'App', nodeId: 'solution-1' as NodeIdString, unsaved: true, contextValue: 'unsaved' };
        render(<TreeNode {...props} node={node} />);
        expect(screen.getByText('App (not saved)')).toBeTruthy();
    });

    it('a saved solution shows only its name', () => {
        const node: ProjectNode = { type: 'solution', name: 'App', nodeId: 'solution-1' as NodeIdString };
        render(<TreeNode {...props} node={node} />);
        expect(screen.getByText('App')).toBeTruthy();
        expect(screen.queryByText(/not saved/)).toBeNull();
    });
});

describe('an unavailable project in the tree (its file is missing)', () => {
    it('says so and is greyed out like an unloaded one, as in Visual Studio', () => {
        const node: ProjectNode = { type: 'project', name: 'Gone', nodeId: 'project-1' as NodeIdString, isUnavailable: true, contextValue: 'unavailable' };
        const { container } = render(<TreeNode {...props} node={node} />);
        expect(screen.getByText('Gone (unavailable)')).toBeTruthy();
        expect(container.querySelector('.tree-node')?.classList.contains('unloaded')).toBe(true);
    });
});

describe('a project item whose file is missing (Visual Studio: a warning on the item)', () => {
    it('shows a warning badge with a tooltip that says the file is missing', () => {
        const node: ProjectNode = { type: 'file', name: 'Deleted.cs', nodeId: 'file-1' as NodeIdString, itemState: 'missing', contextValue: 'missing' };
        const { container } = render(<TreeNode {...props} node={node} />);
        const badge = container.querySelector('.missing-overlay');
        expect(badge?.querySelector('.codicon-warning')).toBeTruthy();
        expect(badge?.getAttribute('title')).toBe('The file is missing on disk');
        expect(container.querySelector('.tree-node')?.classList.contains('missing')).toBe(true);
    });
});

describe('a package with a newer version under Dependencies > Packages', () => {
    it('notes the newer version, muted, after the name', () => {
        const node: ProjectNode = { type: 'dependency', name: 'Serilog (4.2.0)', nodeId: 'dep-1' as NodeIdString, newerVersion: '4.3.0' };
        const { container } = render(<TreeNode {...props} node={node} />);
        expect(screen.getByText('Serilog (4.2.0)')).toBeTruthy();
        expect(container.querySelector('.node-note')?.textContent).toBe('4.3.0 available');
    });

    it('a package without one has no note', () => {
        const node: ProjectNode = { type: 'dependency', name: 'Serilog (4.3.0)', nodeId: 'dep-2' as NodeIdString };
        const { container } = render(<TreeNode {...props} node={node} />);
        expect(container.querySelector('.node-note')).toBeNull();
    });
});
