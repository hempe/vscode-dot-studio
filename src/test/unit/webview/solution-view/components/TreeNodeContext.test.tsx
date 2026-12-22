import { render } from '@testing-library/react';
import { TreeNode } from '../../../../../webview/solution-view/components/TreeNode/TreeNode';
import { NodeIdString } from '../../../../../types/nodeId';
import { ProjectNode } from '../../../../../types';

const noop = () => { };
const props = {
    level: 0,
    onProjectAction: noop,
    onToggleExpand: noop,
    onNodeClick: noop,
    onNodeFocus: noop,
    onRenameConfirm: noop,
    onRenameCancel: noop,
};

const project = (isTestProject: boolean): ProjectNode => ({
    type: 'project',
    name: 'Tests',
    nodeId: 'project' as NodeIdString,
    isTestProject,
    expanded: true,
    children: [{
        type: 'folder',
        name: 'Math',
        nodeId: 'folder' as NodeIdString,
        expanded: true,
        children: [{ type: 'file', name: 'MathTests.cs', nodeId: 'file' as NodeIdString }],
    }],
});

/** The `data-vscode-context` of every row, in tree order */
const contexts = (container: HTMLElement) => [...container.querySelectorAll('[data-vscode-context]')]
    .map(row => JSON.parse(row.getAttribute('data-vscode-context')!));

describe('TreeNode context menu context', () => {
    it('marks a test project and everything in it, for Run Tests and Debug Tests', () => {
        const { container } = render(<TreeNode {...props} node={project(true)} />);

        expect(contexts(container).map(context => [context.nodeType, context.inTestProject])).toEqual([
            ['project', true],
            ['folder', true],
            ['file', true],
        ]);
    });

    it('leaves other projects unmarked', () => {
        const { container } = render(<TreeNode {...props} node={project(false)} />);

        expect(contexts(container).map(context => context.inTestProject)).toEqual([undefined, undefined, undefined]);
    });

    it('marks web and worker projects that can get Aspire orchestration, only the project row', () => {
        const { container } = render(<TreeNode {...props} node={{ ...project(false), canAddAspireOrchestration: true }} />);

        expect(contexts(container).map(context => context.canAddAspireOrchestration)).toEqual([true, undefined, undefined]);
    });

    it('marks a web project and everything in it, for Add New Scaffolded Item...; not an unloaded one', () => {
        const web = (isUnloaded: boolean): ProjectNode => ({ ...project(false), isWebProject: true, isUnloaded });
        expect(contexts(render(<TreeNode {...props} node={web(false)} />).container).map(context => context.inWebProject)).toEqual([true, true, true]);
        expect(contexts(render(<TreeNode {...props} node={project(false)} />).container).map(context => context.inWebProject)).toEqual([undefined, undefined, undefined]);
        expect(contexts(render(<TreeNode {...props} node={{ ...web(true), expanded: false }} />).container).map(context => context.inWebProject)).toEqual([undefined]);
    });

    it('marks the project rows that get the Entity Framework submenu: EF Core (migrations) or C# (Reverse Engineer), and those with efpt.config.json', () => {
        const keys = (node: ProjectNode) => contexts(render(<TreeNode {...props} node={node} />).container)
            .map(c => [c.hasEntityFrameworkMenu, c.usesEntityFramework, c.canReverseEngineer, c.hasEfptConfig]);
        expect(keys({ ...project(false), canReverseEngineer: true, hasEfptConfig: true })).toEqual([[true, undefined, true, true], [undefined, undefined, undefined, undefined], [undefined, undefined, undefined, undefined]]);
        expect(keys({ ...project(false), usesEntityFramework: true, expanded: false })).toEqual([[true, true, undefined, undefined]]);
        expect(keys({ ...project(false), expanded: false })).toEqual([[undefined, undefined, undefined, undefined]]);
    });
});
