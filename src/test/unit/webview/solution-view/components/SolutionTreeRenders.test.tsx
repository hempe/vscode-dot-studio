// Big solutions (docs/solution-explorer.md, "Large solutions"): a click or a key in the tree renders the rows it changes, not every
// row of the tree. Every render of a row asks dropRules.isDraggable once, so its calls count the rows React rendered.
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { act, fireEvent, render } from '@testing-library/react';
import { SolutionTree } from '../../../../../webview/solution-view/components/SolutionTree';
import { NodeIdString } from '../../../../../types/nodeId';
import { ProjectNode } from '../../../../../types';
import { mergeTreeData } from '../../../../../webview/solution-view/hooks/useVsCodeApi';

vi.mock('../../../../../core/dropRules', async () => {
    const actual = await vi.importActual<typeof import('../../../../../core/dropRules')>('../../../../../core/dropRules');
    return { ...actual, isDraggable: vi.fn(actual.isDraggable) };
});
import { isDraggable as mockedIsDraggable } from '../../../../../core/dropRules';
const isDraggable = mockedIsDraggable as Mock;

const id = (s: string) => s as NodeIdString;
/** A solution with 10 open solution folders of 20 projects, the first project open with 5 files: 217 rows */
function bigTree(firstProjectFiles = 5): ProjectNode[] {
    return [{
        type: 'solution', name: 'Big', nodeId: id('solution'), expanded: true,
        children: Array.from({ length: 10 }, (_, f) => ({
            type: 'solutionFolder' as const, name: `Area${f}`, nodeId: id(`folder${f}`), expanded: true,
            children: Array.from({ length: 20 }, (_, p) => ({
                type: 'project' as const, name: `Lib${f}_${p}`, nodeId: id(`p${f}_${p}`), hasChildren: true,
                fileName: `Lib${f}_${p}.csproj`,
                ...(f === 0 && p === 0 ? {
                    expanded: true,
                    children: Array.from({ length: firstProjectFiles }, (_, k) => ({ type: 'file' as const, name: `F${k}.cs`, nodeId: id(`f${k}`) })),
                } : {}),
            })),
        })),
    }];
}
const row = (container: HTMLElement, name: string) =>
    [...container.querySelectorAll('.tree-node')].find(e => e.querySelector('.node-name')?.textContent === name)!;

describe('SolutionTree on a big solution: only the rows that change render', () => {
    beforeEach(() => {
        Element.prototype.scrollIntoView = () => { };
    });

    it('renders every row once at the start', () => {
        isDraggable.mockClear();
        const { container } = render(<SolutionTree projects={bigTree()} onProjectAction={() => { }} />);
        expect(container.querySelectorAll('.tree-node')).toHaveLength(216);
        expect(isDraggable.mock.calls.length).toBeGreaterThanOrEqual(216);
    });

    it('a click on a file renders that row and its ancestors, not the other 200 rows', () => {
        const { container } = render(<SolutionTree projects={bigTree()} onProjectAction={() => { }} />);
        isDraggable.mockClear();

        fireEvent.click(row(container, 'F3.cs'));

        expect(row(container, 'F3.cs').classList.contains('selected')).toBe(true);
        expect(isDraggable.mock.calls.length).toBeLessThan(15);
    });

    it('moving the focus with Down renders the two rows (and their ancestors)', () => {
        const { container } = render(<SolutionTree projects={bigTree()} onProjectAction={() => { }} />);
        fireEvent.click(row(container, 'Lib5_3'), { ctrlKey: true });
        isDraggable.mockClear();

        fireEvent.keyDown(container.querySelector('.solution-tree')!, { key: 'ArrowDown' });

        expect(row(container, 'Lib5_4').classList.contains('focused')).toBe(true);
        expect(isDraggable.mock.calls.length).toBeLessThan(15);
    });

    it('the same tree sent again by the extension renders nothing; one project opened renders its path only', () => {
        const first = { projects: bigTree() };
        const { container, rerender } = render(<SolutionTree projects={first.projects} onProjectAction={() => { }} />);

        const again = mergeTreeData(first, { projects: bigTree() });
        expect(again.projects).toBe(first.projects);
        isDraggable.mockClear();
        rerender(<SolutionTree projects={again.projects} onProjectAction={() => { }} />);
        expect(isDraggable.mock.calls.length).toBe(0);

        const opened = mergeTreeData(again, { projects: bigTree(7) });
        isDraggable.mockClear();
        act(() => rerender(<SolutionTree projects={opened.projects} onProjectAction={() => { }} />));
        expect(container.querySelectorAll('.tree-node')).toHaveLength(218);
        // the solution, Area0, Lib0_0 and its files; not the other projects
        expect(isDraggable.mock.calls.length).toBeLessThan(15);
    });
});
