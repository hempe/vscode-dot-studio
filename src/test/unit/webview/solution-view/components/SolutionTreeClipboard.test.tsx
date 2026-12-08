// Ctrl+C, Ctrl+X, Ctrl+V in the Solution Explorer: VS Code keeps these keys for its own clipboard action, which reaches a focused
// webview as the DOM copy, cut and paste events (the key bindings of ours never ran: found in the real VS Code 1.148). The tree turns
// them into Copy, Cut and Paste of the focused node.
import { fireEvent, render } from '@testing-library/react';
import { SolutionTree } from '../../../../../webview/solution-view/components/SolutionTree';
import { NodeIdString } from '../../../../../types/nodeId';
import { ProjectNode } from '../../../../../types';
import { nodeTypesWithAction } from '../../../../../core/contextMenus';
import { CLIPBOARD_NODE_TYPES } from '../../../../../webview/solution-view/components/clipboardEvents';

const projects: ProjectNode[] = [{
    type: 'solution', name: 'App', nodeId: 'App' as NodeIdString, expanded: true,
    children: [{
        type: 'project', name: 'Api', nodeId: 'Api' as NodeIdString, expanded: true,
        children: [{ type: 'file', name: 'Program.cs', nodeId: 'Program.cs' as NodeIdString }],
    }],
}];

describe('SolutionTree clipboard events', () => {
    const setup = () => {
        const actions: unknown[] = [];
        const { container } = render(<SolutionTree projects={projects} onProjectAction={cmd => actions.push(cmd)} />);
        const tree = container.querySelector('.solution-tree')!;
        // With the keys, as the user moves the focus (App, Api, Program.cs from the top)
        const focus = (name: string) => {
            fireEvent.keyDown(tree, { key: 'Home' });
            for (let i = 0; i < ['App', 'Api', 'Program.cs'].indexOf(name); i++) {
                fireEvent.keyDown(tree, { key: 'ArrowDown' });
            }
            expect(container.querySelector('.tree-node.focused')?.textContent).toBe(name);
            actions.length = 0;
        };
        return { actions, tree, focus };
    };

    it('copy on a focused file copies it', () => {
        const { actions, focus } = setup();
        focus('Program.cs');
        fireEvent.copy(document);
        expect(actions).toEqual([{ action: 'copy', nodeId: 'Program.cs' }]);
    });

    it('cut on a focused file cuts it', () => {
        const { actions, focus } = setup();
        focus('Program.cs');
        fireEvent.cut(document);
        expect(actions).toEqual([{ action: 'cut', nodeId: 'Program.cs' }]);
    });

    it('paste on a focused project pastes into it', () => {
        const { actions, focus } = setup();
        focus('Api');
        fireEvent.paste(document);
        expect(actions).toEqual([{ action: 'paste', nodeId: 'Api' }]);
    });

    it('does nothing on a node without the command (copy on a project or the solution)', () => {
        const { actions, focus } = setup();
        focus('Api');
        fireEvent.copy(document);
        focus('App');
        fireEvent.copy(document);
        expect(actions).toEqual([]);
    });

    it('cut on a project and paste on the solution move it in the solution (Visual Studio)', () => {
        const { actions, focus } = setup();
        focus('Api');
        fireEvent.cut(document);
        focus('App');
        fireEvent.paste(document);
        expect(actions).toEqual([{ action: 'paste', nodeId: 'App' }]);
    });

    it('leaves the rename box its own clipboard', () => {
        const { actions, focus } = setup();
        focus('Program.cs');
        const input = document.createElement('input');
        document.body.appendChild(input);
        input.focus();
        fireEvent.copy(input);
        expect(actions).toEqual([]);
        input.remove();
    });

    it('acts on the same node types as the context menu commands', () => {
        expect([...CLIPBOARD_NODE_TYPES.copy].sort()).toEqual([...nodeTypesWithAction('copy')].sort());
        expect([...CLIPBOARD_NODE_TYPES.cut].sort()).toEqual([...nodeTypesWithAction('cut')].sort());
        expect([...CLIPBOARD_NODE_TYPES.paste].sort()).toEqual([...nodeTypesWithAction('paste')].sort());
    });
});
