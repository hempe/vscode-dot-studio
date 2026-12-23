import React from 'react';
import { Panels } from 'vscrui';

/**
 * The tabs of the NuGet manager and of Manage .NET Tools, styled once: the tab strip keeps its height (left aligned), the open
 * tab fills the rest of the editor, the selected tab is underlined with the focus colour. vscrui's `Panels` does the roles and keys.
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
    return (
        <>
            <style>{TAB_PANELS_STYLE}</style>
            <Panels
                className="nuget-panels"
                tabs={[...tabs]}
                views={[...views]}
                activeTab={activeTab}
                onTabChange={tab => onTabChange(tab as T)}
            />
        </>
    );
}
