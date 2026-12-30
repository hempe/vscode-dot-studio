import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from '@testing-library/react';
import { SolutionTree } from '../../../../../webview/solution-view/components/SolutionTree';
import { NodeIdString } from '../../../../../types/nodeId';
import { ProjectNode } from '../../../../../types';

const file = (name: string): ProjectNode => ({ type: 'file', name, nodeId: name as NodeIdString });
const projects: ProjectNode[] = [{
    type: 'solution', name: 'App', nodeId: 'App' as NodeIdString, expanded: true,
    children: [{
        type: 'project', name: 'Api', nodeId: 'Api' as NodeIdString, expanded: true,
        children: [file('Program.cs'), file('Properties.json'), file('appsettings.json'), file('Pricing.cs')],
    }],
}];

describe('SolutionTree keyboard', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    const setup = () => {
        const { container } = render(<SolutionTree projects={projects} onProjectAction={() => { }} />);
        const tree = container.querySelector('.solution-tree')!;
        const focused = () => container.querySelector('.tree-node.focused')?.textContent;
        const press = (key: string, init: { altKey?: boolean } = {}) => fireEvent.keyDown(tree, { key, ...init });
        const expanded = (name: string) => [...container.querySelectorAll('.tree-node')].some(node => node.textContent === name);
        return { focused, press, expanded };
    };

    it('Home and End go to the first and last node', () => {
        const { focused, press } = setup();
        press('End');
        expect(focused()).toBe('Pricing.cs');
        press('Home');
        expect(focused()).toBe('App');
    });

    it('typing jumps to the next node that starts with the typed text', () => {
        const { focused, press } = setup();
        press('p');
        expect(focused()).toBe('Program.cs');
        press('r');
        press('i');
        expect(focused()).toBe('Pricing.cs');

        // A pause starts a new search, from the next node on (wrapping around)
        vi.advanceTimersByTime(1500);
        press('a');
        expect(focused()).toBe('App');
        press('a');
        expect(focused()).toBe('Api');
        press('a');
        expect(focused()).toBe('appsettings.json');
    });

    it('the same letter again cycles through the matches', () => {
        const { focused, press } = setup();
        press('p');
        press('p');
        expect(focused()).toBe('Properties.json');
        press('p');
        expect(focused()).toBe('Pricing.cs');
        press('p');
        expect(focused()).toBe('Program.cs');
    });

    it('Alt+Enter is left to the key binding (Properties): the project does not collapse', () => {
        const { focused, press, expanded } = setup();
        press('Home');
        press('ArrowDown');
        expect(focused()).toBe('Api');
        expect(press('Enter', { altKey: true })).toBe(true); // not cancelled
        expect(expanded('Program.cs')).toBe(true);
    });

    it.each(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])('Alt+%s is left to VS Code: not cancelled, the tree does not move or collapse', key => {
        const { focused, press, expanded } = setup();
        press('Home');
        press('ArrowDown');
        expect(focused()).toBe('Api');
        expect(press(key, { altKey: true })).toBe(true); // not cancelled
        expect(focused()).toBe('Api');
        expect(expanded('Program.cs')).toBe(true);
    });
    // #197: a click expands a row after 250 ms (it waits for a double click); Right pressed in that time expanded it already,
    // and the extension's answer came before the click's timer, which then collapsed the row again
    it('Right right after a click expands the solution, and the click\'s delayed toggle does not collapse it again', () => {
        const collapsed: ProjectNode[] = [{ type: 'solution', name: 'Contoso', nodeId: 'Contoso' as NodeIdString, hasChildren: true }];
        const opened: ProjectNode[] = [{ ...collapsed[0], expanded: true, children: [{ type: 'solutionFolder', name: 'src', nodeId: 'src' as NodeIdString }] }];
        const onExpandNode = vi.fn();
        const onCollapseNode = vi.fn();
        const tree = (projects: ProjectNode[]) => <SolutionTree projects={projects} onProjectAction={() => { }} onExpandNode={onExpandNode} onCollapseNode={onCollapseNode} />;
        const { container, rerender } = render(tree(collapsed));
        const row = container.querySelector('.tree-node')!;

        fireEvent.click(row);
        fireEvent.keyDown(container.querySelector('.solution-tree')!, { key: 'ArrowRight' });
        expect(onExpandNode).toHaveBeenCalledWith('Contoso');
        // The extension's tree with the solution open, before the click's 250 ms are over
        act(() => rerender(tree(opened)));
        act(() => { vi.advanceTimersByTime(300); });

        expect(onCollapseNode).not.toHaveBeenCalled();
        expect([...container.querySelectorAll('.tree-node')].map(node => node.textContent)).toContain('src');
    });

    it('a click on a collapsed row still expands it after the double-click wait', () => {
        const collapsed: ProjectNode[] = [{ type: 'solution', name: 'Contoso', nodeId: 'Contoso' as NodeIdString, hasChildren: true }];
        const onExpandNode = vi.fn();
        const { container } = render(<SolutionTree projects={collapsed} onProjectAction={() => { }} onExpandNode={onExpandNode} />);
        fireEvent.click(container.querySelector('.tree-node')!);
        expect(onExpandNode).not.toHaveBeenCalled();
        act(() => { vi.advanceTimersByTime(300); });
        expect(onExpandNode).toHaveBeenCalledWith('Contoso');
    });
});
