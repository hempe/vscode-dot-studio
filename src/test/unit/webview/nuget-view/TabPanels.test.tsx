// The tabs of the NuGet manager and Manage .NET Tools are styled in one place (1.9, finding #28 of the architecture review)
// vscrui is ESM only: a plain stand-in of Panels that keeps the class name
vi.mock('vscrui', () => {
    const React = require('react');
    return {
        Panels: (p: any) => React.createElement('div', { className: p.className },
            p.tabs.map((t: any) => React.createElement('button', { key: t.id, role: 'tab', 'aria-selected': t.id === p.activeTab, onClick: () => p.onTabChange(t.id) }, t.label)),
            p.views.find((v: any) => v.id === p.activeTab)?.content),
    };
});
import { describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as path from 'path';
import { render, screen, fireEvent } from '@testing-library/react';
import { TabPanels, TAB_PANELS_STYLE } from '../../../../webview/nuget-view/components/TabPanels';

describe('TabPanels', () => {
    it('shows the tabs, the open one underlined by the one style, and reports a click', () => {
        const onTabChange = vi.fn();
        const { container } = render(
            <TabPanels
                tabs={[{ id: 'a', label: 'First' }, { id: 'b', label: 'Second' }]}
                views={[{ id: 'a', content: <div>first view</div> }, { id: 'b', content: <div>second view</div> }]}
                activeTab="a"
                onTabChange={onTabChange}
            />);
        expect(container.querySelectorAll('style')).toHaveLength(1);
        expect(container.querySelector('style')?.textContent).toBe(TAB_PANELS_STYLE);
        expect(container.querySelector('.nuget-panels')).not.toBeNull();
        fireEvent.click(screen.getByText('Second'));
        expect(onTabChange).toHaveBeenCalledWith('b');
    });

    it('is the only place the NuGet webviews style their tabs', () => {
        const folder = path.join(__dirname, '../../../../webview/nuget-view');
        for (const file of ['App.tsx', 'ToolsApp.tsx']) {
            const source = fs.readFileSync(path.join(folder, file), 'utf8');
            expect(source).not.toMatch(/nuget-panels|<Panels\b/);
            expect(source).toMatch(/<TabPanels\b/);
        }
    });
});
