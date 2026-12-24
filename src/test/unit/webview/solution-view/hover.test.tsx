// The row under the mouse gets its highlight without rendering the tree (review A3-8)
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { act, fireEvent, render } from '@testing-library/react';
import { SolutionTree } from '../../../../webview/solution-view/components/SolutionTree';

// Every render of a row asks dropRules.isDraggable once (TreeNode is memoized, so it cannot be spied on itself)
vi.mock('../../../../core/dropRules', async () => {
    const actual = await vi.importActual<typeof import('../../../../core/dropRules')>('../../../../core/dropRules');
    return { ...actual, isDraggable: vi.fn(actual.isDraggable) };
});
import { isDraggable as mockedIsDraggable } from '../../../../core/dropRules';
const isDraggable = mockedIsDraggable as Mock;

const projects = [
    { nodeId: 'a', type: 'project', name: 'First', fileName: 'First.csproj', expanded: false, hasChildren: false },
    { nodeId: 'b', type: 'project', name: 'Second', fileName: 'Second.csproj', expanded: false, hasChildren: false },
] as any;

describe('hover in the Solution Explorer', () => {
    // Fake timers: the tree's 100 ms debounces after mounting run by moving the clock, not by waiting for them
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    const mount = async () => {
        const view = render(<SolutionTree projects={projects} onProjectAction={() => { }} onExpandNode={() => { }} onCollapseNode={() => { }} markers={{} as any} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(100); });
        return view;
    };

    it('highlights the row under the mouse, one at a time, and none outside the tree', async () => {
        const { container } = await mount();
        const rows = () => [...container.querySelectorAll('.tree-node')];

        fireEvent.mouseMove(rows()[0], { movementX: 1 });
        expect(rows().map(row => row.classList.contains('hovered'))).toEqual([true, false]);
        fireEvent.mouseMove(rows()[1], { movementX: 1 });
        expect(rows().map(row => row.classList.contains('hovered'))).toEqual([false, true]);
        fireEvent.mouseLeave(container.querySelector('.solution-tree')!);
        expect(rows().map(row => row.classList.contains('hovered'))).toEqual([false, false]);
    });

    it('does not render the rows again when the mouse moves', async () => {
        const { container } = await mount();
        const rows = [...container.querySelectorAll('.tree-node')];
        isDraggable.mockClear();

        fireEvent.mouseMove(rows[0], { movementX: 1 });
        fireEvent.mouseMove(rows[1], { movementX: 1 });

        expect(isDraggable).not.toHaveBeenCalled();
    });
});
