import React, { useRef } from 'react';
import { Panels } from 'vscrui';

/**
 * The tabs of the NuGet manager and of Manage .NET Tools, styled once: the tab strip keeps its height (left aligned), the open
 * tab fills the rest of the editor, the selected tab is underlined with the focus colour. vscrui's `Panels` does the roles and gives
 * only the open tab a Tab stop; the arrow keys are ours (ARIA's tabs pattern, as Project Properties' pages and VS Code's panel tabs):
 * Left/Right open the tab before or after (round), Home/End the first and last (#202).
 */
export const TAB_PANELS_STYLE = `
    .nuget-panels { display: flex; flex-direction: column; flex-grow: 1; min-height: 0; }
    .nuget-panels .vscrui-panels__tablist { display: flex; align-self: flex-start; flex: none; }
    .nuget-panels .vscrui-panels__views { display: flex; flex-direction: row; flex-grow: 1; min-height: 0; }
    .nuget-panels .vscrui-view:not([hidden]) { display: flex; flex-grow: 1; min-height: 0; min-width: 0; }
    .nuget-panels [role="tab"] { border-bottom: 2px solid transparent; }
    .nuget-panels [role="tab"][aria-selected="true"] { border-bottom: 2px solid var(--vscode-focusBorder) !important; }
    .nuget-panels .tabs button { border-bottom: 2px solid transparent; }
    .nuget-panels .tabs button[aria-selected="true"] { border-bottom: 2px solid var(--vscode-focusBorder) !important; }
`;

export interface TabPanelsProps<T extends string> {
    readonly tabs: readonly { readonly id: T; readonly label: string }[];
    readonly views: readonly { readonly id: T; readonly content: React.ReactNode }[];
    readonly activeTab: T;
    readonly onTabChange: (tab: T) => void;
}

export function TabPanels<T extends string>({ tabs, views, activeTab, onTabChange }: TabPanelsProps<T>) {
    const strip = useRef<HTMLDivElement>(null);
    const onKeyDown = (event: React.KeyboardEvent) => {
        const all = [...(strip.current?.querySelectorAll<HTMLElement>('[role=tab]') ?? [])];
        const index = all.indexOf(event.target as HTMLElement);
        if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) {
            return;
        }
        const next = event.key === 'ArrowRight' ? (index + 1) % all.length : event.key === 'ArrowLeft' ? (index - 1 + all.length) % all.length
            : event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : undefined;
        if (next !== undefined) {
            event.preventDefault();
            all[next].click();
            all[next].focus();
        }
    };
    return (
        // display: contents: the wrapper only listens to the keys, the layout stays the panels'
        <div ref={strip} style={{ display: 'contents' }} onKeyDown={onKeyDown}>
            <style>{TAB_PANELS_STYLE}</style>
            <Panels
                className="nuget-panels"
                tabs={[...tabs]}
                views={[...views]}
                activeTab={activeTab}
                onTabChange={tab => onTabChange(tab as T)}
            />
        </div>
    );
}
