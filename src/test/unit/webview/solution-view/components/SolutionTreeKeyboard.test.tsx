import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from '@testing-library/react';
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
});
