import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from '@testing-library/react';
import { SolutionTree } from '../../../../../webview/solution-view/components/SolutionTree';
import { NodeIdString } from '../../../../../types/nodeId';
import { ProjectNode } from '../../../../../types';

// #94: the tree's ARIA as VS Code's own tree has it (role tree with the focused row as its active descendant; rows are tree items
// with level, place among their siblings, open or closed, selected), and Right on an open row goes to its first child
const file = (name: string): ProjectNode => ({ type: 'file', name, nodeId: name as NodeIdString });
const projects: ProjectNode[] = [{
    type: 'solution', name: 'App', nodeId: 'App' as NodeIdString, expanded: true,
    children: [
        { type: 'project', name: 'Api', nodeId: 'Api' as NodeIdString, expanded: true, children: [file('Program.cs'), file('appsettings.json')] },
        { type: 'project', name: 'Web', nodeId: 'Web' as NodeIdString, hasChildren: true },
    ],
}];

describe('SolutionTree ARIA', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    const setup = (markers?: Record<string, { severity: 'error' | 'warning'; errors: number; warnings: number }>) => {
        const { container } = render(<SolutionTree projects={projects} onProjectAction={() => { }} markers={markers as never} />);
        const tree = container.querySelector('.solution-tree')!;
        const row = (name: string) => [...container.querySelectorAll('[role=treeitem]')].find(node => node.querySelector('.node-name')?.textContent === name)!;
        const press = (key: string) => fireEvent.keyDown(tree, { key });
        return { container, tree, row, press };
    };

    it('the tree is a named, multi-selectable tree', () => {
        const { tree } = setup();
        expect(tree.getAttribute('role')).toBe('tree');
        expect(tree.getAttribute('aria-label')).toBe('Solution Explorer');
        expect(tree.getAttribute('aria-multiselectable')).toBe('true');
    });

    it('rows are tree items with level, place, expanded state and selection', () => {
        const { row } = setup();
        expect(row('App').getAttribute('aria-level')).toBe('1');
        expect(row('App').getAttribute('aria-expanded')).toBe('true');
        expect(row('Api').getAttribute('aria-level')).toBe('2');
        expect(row('Api').getAttribute('aria-posinset')).toBe('1');
        expect(row('Api').getAttribute('aria-setsize')).toBe('2');
        expect(row('Web').getAttribute('aria-posinset')).toBe('2');
        // a closed project with children it has not loaded yet
        expect(row('Web').getAttribute('aria-expanded')).toBe('false');
        // a file has no expanded state at all
        expect(row('Program.cs').hasAttribute('aria-expanded')).toBe(false);
        expect(row('Program.cs').getAttribute('aria-level')).toBe('3');
        expect(row('Program.cs').getAttribute('aria-selected')).toBe('false');
        // the children of an open row are in a group
        expect(row('Program.cs').closest('[role=group]')).not.toBeNull();
    });

    it('the focused row is the tree\'s active descendant and Space selects it', () => {
        const { tree, row, press } = setup();
        press('Home');
        press('ArrowDown');
        expect(tree.getAttribute('aria-activedescendant')).toBe(row('Api').id);
        press(' ');
        expect(row('Api').getAttribute('aria-selected')).toBe('true');
    });

    it('Right on an open row goes to its first child, on a file it stays', () => {
        const { tree, row, press } = setup();
        press('Home');
        press('ArrowRight');
        expect(tree.getAttribute('aria-activedescendant')).toBe(row('Api').id);
        press('ArrowRight');
        expect(tree.getAttribute('aria-activedescendant')).toBe(row('Program.cs').id);
        press('ArrowRight');
        expect(tree.getAttribute('aria-activedescendant')).toBe(row('Program.cs').id);
    });

    it('the menu key (a context menu on the tree itself) opens the focused row\'s menu', () => {
        const { tree, row, press } = setup();
        press('Home');
        press('ArrowDown');
        const opened: EventTarget[] = [];
        window.addEventListener('contextmenu', e => opened.push(e.target!), { once: true });
        fireEvent.contextMenu(tree);
        expect(opened).toEqual([row('Api')]);
    });

    it('Shift+F10 on macOS (where the browser opens no context menu for it) opens the focused row\'s menu, as VS Code\'s trees do', () => {
        const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
        try {
            const { tree, row, press } = setup();
            press('Home');
            press('ArrowDown');
            const opened: EventTarget[] = [];
            window.addEventListener('contextmenu', e => opened.push(e.target!), { once: true });
            const handled = !fireEvent.keyDown(tree, { key: 'F10', shiftKey: true });
            expect(opened).toEqual([row('Api')]);
            expect(handled).toBe(true);
        } finally {
            platform.mockRestore();
        }
    });

    it('Shift+F10 elsewhere is left to the browser, which opens the context menu itself (no second menu)', () => {
        const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64');
        try {
            const { tree, press } = setup();
            press('Home');
            const opened: EventTarget[] = [];
            const listener = (e: Event) => opened.push(e.target!);
            window.addEventListener('contextmenu', listener);
            fireEvent.keyDown(tree, { key: 'F10', shiftKey: true });
            window.removeEventListener('contextmenu', listener);
            expect(opened).toEqual([]);
        } finally {
            platform.mockRestore();
        }
    });

    it('a row with problems says so in its name, not only by the squiggle\'s colour', () => {
        const { row } = setup({ ['Program.cs']: { severity: 'error', errors: 2, warnings: 0 } });
        const name = row('Program.cs').textContent ?? '';
        expect(name.startsWith('Program.cs, ')).toBe(true);
        expect(name).toMatch(/2 errors/);
        expect(row('Program.cs').querySelector('.visually-hidden')).not.toBeNull();
    });
});
