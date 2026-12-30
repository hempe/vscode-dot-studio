/**
 * The keyboard focus, High Contrast themes and the system's forced colours (Windows' contrast themes), for every webview (#94).
 *
 * Every control Tab reaches shows the focus, as VS Code's controls do: an outline in the theme's focus colour for those that draw none
 * of their own (a tab panel, vscrui's tabs, which only changed a border to the active tab's colour).
 *
 * VS Code puts `vscode-high-contrast` on a webview's body in its High Contrast themes (`vscode-high-contrast-light` too in High Contrast
 * Light). Those themes leave the list colours empty (no hover or selection background), and VS Code's own lists mark hover, selection
 * and focus with outlines in the theme's contrast border colour instead: dashed for hover, dotted for selection, solid for focus. The
 * same here for the tree rows, the lists' options (NuGet's packages, the wizards' templates, an open dropdown) and the table rows.
 *
 * Forced colours (`forced-colors: active`) drop every background colour and recolour the rest with the system's colours: a selection
 * shown by its background alone disappears, so it gets an outline in the system's Highlight colour.
 */
export function accessibilityCss(): string {
    const hc = (selector: string) => `body.vscode-high-contrast ${selector}`;
    return `
        :focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
        .vscrui-tab:focus-visible { outline: 1px solid var(--vscode-focusBorder) !important; outline-offset: -1px; }
        ${hc('.tree-node.hovered')}, ${hc('.template:hover')}, ${hc('[role=option]:hover')}, ${hc('tr.row:hover')}, ${hc('table.grid tr:hover td')},
        ${hc('.checklist label:hover')} {
            outline: 1px dashed var(--vscode-contrastActiveBorder); outline-offset: -1px;
        }
        ${hc('.tree-node.selected')}, ${hc('.template[aria-selected=true]')}, ${hc('[role=option][aria-selected=true]')}, ${hc('[role=treeitem][aria-selected=true] > .op-row')} {
            outline: 1px dotted var(--vscode-contrastActiveBorder); outline-offset: -1px;
        }
        ${hc('.tree-node.focused')}, ${hc('[role=option][data-active=true]')}, ${hc('tr.row:focus')} {
            outline: 1px solid var(--vscode-list-focusOutline, var(--vscode-contrastActiveBorder)); outline-offset: -1px;
        }
        @media (forced-colors: active) {
            .tree-node.selected, .template[aria-selected=true], [role=option][aria-selected=true], [role=treeitem][aria-selected=true] > .op-row,
            [role=option][data-active=true], tr.row:focus {
                outline: 1px solid Highlight; outline-offset: -1px;
            }
            .tree-node.focused { outline: 2px solid Highlight; outline-offset: -2px; }
        }`;
}
