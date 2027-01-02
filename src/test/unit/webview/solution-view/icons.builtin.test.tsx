// The built-in icons are VS Code's icon font (codicons): nothing is bundled or fetched (review A3-1)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { act, render } from '@testing-library/react';

const fetchSpy = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
(global as any).fetch = fetchSpy;

import { SolutionTree } from '../../../../webview/solution-view/components/SolutionTree';

describe('Solution Explorer built-in icons', () => {
    // Fake timers: the tree's 100 ms debounces after mounting run by moving the clock, not by waiting for them
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    it('show a chevron and an icon in a row without a network request', async () => {
        const projects = [{ nodeId: 'a', type: 'project', name: 'App', fileName: 'App.csproj', expanded: false, hasChildren: true }] as any;
        const { container } = render(<SolutionTree projects={projects} onProjectAction={() => { }} onExpandNode={() => { }} onCollapseNode={() => { }} markers={{} as any} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(200); });

        const row = container.querySelector('.tree-node')!;
        expect(row.querySelector('.codicon-chevron-right')).not.toBeNull();
        expect(row.querySelector('.node-icon .codicon')).not.toBeNull();
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('picks the categories\' icons by their kind, not by their name, which is in VS Code\'s language', async () => {
        const projects = [{
            nodeId: 'p', type: 'project', name: 'App', fileName: 'App.csproj', expanded: true, hasChildren: true,
            children: [{ nodeId: 'd', type: 'dependencies', name: 'Abhängigkeiten', expanded: true, hasChildren: true,
                children: [
                    { nodeId: 'dn', type: 'dependencyCategory', name: 'Analysetools', contextValue: 'analyzers', hasChildren: false },
                    { nodeId: 'df', type: 'dependencyCategory', name: 'Frameworks', contextValue: 'frameworks', hasChildren: false },
                    { nodeId: 'dp', type: 'dependencyCategory', name: 'Pakete', contextValue: 'packages', hasChildren: false },
                    { nodeId: 'dj', type: 'dependencyCategory', name: 'Projekte', contextValue: 'projects', hasChildren: false },
                    { nodeId: 'da', type: 'dependencyCategory', name: 'Assemblys', contextValue: 'assemblies', hasChildren: false },
                ] }],
        }] as any;
        const { container } = render(<SolutionTree projects={projects} onProjectAction={() => { }} onExpandNode={() => { }} onCollapseNode={() => { }} markers={{} as any} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(200); });

        const icons = [...container.querySelectorAll('.node-icon .codicon')].map(element => /codicon-([\w-]+)/.exec(element.className)?.[1]);
        expect(icons.slice(2)).toEqual(['search', 'server-environment', 'package', 'project', 'library']);
    });

    it('uses a codicon for Dependencies and its categories', async () => {
        const projects = [{
            nodeId: 'p', type: 'project', name: 'App', fileName: 'App.csproj', expanded: true, hasChildren: true,
            children: [{ nodeId: 'd', type: 'dependencies', name: 'Dependencies', expanded: true, hasChildren: true,
                children: [
                    { nodeId: 'dp', type: 'dependencyCategory', name: 'Packages', contextValue: 'packages', hasChildren: false },
                    { nodeId: 'da', type: 'dependencyCategory', name: 'Assemblies', contextValue: 'assemblies', hasChildren: false },
                ] }],
        }] as any;
        const { container } = render(<SolutionTree projects={projects} onProjectAction={() => { }} onExpandNode={() => { }} onCollapseNode={() => { }} markers={{} as any} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(200); });

        const icons = [...container.querySelectorAll('.node-icon .codicon')].map(element => element.className);
        expect(icons.some(name => name.includes('codicon-references'))).toBe(true);
        expect(icons.some(name => name.includes('codicon-package'))).toBe(true);
        expect(icons.some(name => name.includes('codicon-library'))).toBe(true);
    });
});
