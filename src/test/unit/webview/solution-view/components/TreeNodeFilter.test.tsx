import { describe, expect, it, vi } from "vitest";
import { render } from '@testing-library/react';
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

const contextOf = (container: HTMLElement) =>
    JSON.parse(container.querySelector('.tree-node')!.getAttribute('data-vscode-context')!);

describe('the solution row with a solution filter open', () => {
    const node: ProjectNode = {
        type: 'solution', name: 'Contoso', nodeId: 'solution-1' as NodeIdString,
        filterName: 'Web', loadedProjects: 2, totalProjects: 3,
        hasUnloadedProjects: true, showsUnloaded: true,
    };

    it('shows a funnel and the filter with how many projects are loaded', () => {
        const { container } = render(<TreeNode {...props} node={node} />);
        expect(container.querySelector('.filter-overlay .codicon-filter')).toBeTruthy();
        expect(container.querySelector('.node-note')?.textContent).toBe('Web (2 of 3 projects)');
    });

    it('one project in the solution: "project", not "projects"', () => {
        const { container } = render(<TreeNode {...props} node={{ ...node, loadedProjects: 1, totalProjects: 1 }} />);
        expect(container.querySelector('.node-note')?.textContent).toBe('Web (1 of 1 project)');
    });

    it('puts the filter flags in the context', () => {
        const { container } = render(<TreeNode {...props} node={node} />);
        const ctx = contextOf(container);
        expect(ctx.filterOpen).toBe(true);
        expect(ctx.hasUnloadedProjects).toBe(true);
        expect(ctx.showsUnloaded).toBe(true);
        expect(ctx.hasUnloadedDependencies).toBeUndefined();
        expect(ctx.showsAllFiles).toBeUndefined();
    });

    it('says when Show All Files is on (no Show/Hide Unloaded Projects then)', () => {
        const { container } = render(<TreeNode {...props} node={{ ...node, showsAllFiles: true }} />);
        expect(contextOf(container).showsAllFiles).toBe(true);
    });

    it('without a filter: no funnel, no note, no filterOpen', () => {
        const plain: ProjectNode = { type: 'solution', name: 'Contoso', nodeId: 'solution-1' as NodeIdString };
        const { container } = render(<TreeNode {...props} node={plain} />);
        expect(container.querySelector('.codicon-filter')).toBeNull();
        expect(container.querySelector('.node-note')).toBeNull();
        const ctx = contextOf(container);
        expect(ctx.filterOpen).toBeUndefined();
        expect(ctx.hasUnloadedProjects).toBeUndefined();
    });
});

describe('a project row with unloaded dependencies', () => {
    it('has hasUnloadedDependencies in the context', () => {
        const node: ProjectNode = { type: 'project', name: 'Web', nodeId: 'project-1' as NodeIdString, hasUnloadedDependencies: true };
        const { container } = render(<TreeNode {...props} node={node} />);
        expect(contextOf(container).hasUnloadedDependencies).toBe(true);
    });
});
