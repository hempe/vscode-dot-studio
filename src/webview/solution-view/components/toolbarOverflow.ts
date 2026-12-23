/**
 * Which of the Solution Explorer toolbar's buttons fit on its one row, like the overflow chevron of Visual Studio's toolbars: the
 * row never wraps. The dropdowns (configuration, framework) shrink first, down to DROPDOWN_MIN_WIDTH (their text ends with an
 * ellipsis); then the buttons move into the row's `...` menu one by one in OVERFLOW_ORDER, and come back in the reverse order
 * when there is room again. The `...` menu itself always stays.
 */

/**
 * The buttons that can move, in the order they move (the least used first):
 * - Preview Selected Items: a switch set once (also `shinobi.solutionExplorer.previewSelectedItems`)
 * - Sync with Active Document: also Ctrl+[, S and the setting that follows the editor
 * - Refresh: the tree follows the files by itself; needed only when something was missed
 * - Show All Files: a switch, used now and then
 * - Collapse All: used often while browsing a large solution
 * - Start (with its arrow of the other ways to start): the most used, also F5
 */
export const OVERFLOW_ORDER = ['previewSelectedItems', 'sync', 'refresh', 'showAllFiles', 'collapseAll', 'start'] as const;
export type OverflowButton = typeof OVERFLOW_ORDER[number];

/** The buttons in the order the row shows them (and the `...` menu lists the moved ones) */
export const ROW_ORDER: readonly OverflowButton[] = ['start', 'sync', 'refresh', 'showAllFiles', 'previewSelectedItems', 'collapseAll'];

/** How narrow a dropdown gets before buttons move (its text is cut with an ellipsis; the tooltip has all of it) */
export const DROPDOWN_MIN_WIDTH = 56;
/** The space between two items of the row (the row's `gap`) */
export const TOOLBAR_GAP = 2;
/** The row's padding left and right together */
export const TOOLBAR_PADDING = 12;
/** A button's width until it was measured (an icon button; Start with its arrow is wider) */
export const DEFAULT_WIDTHS: Readonly<Record<OverflowButton | 'more', number>> = {
    start: 44, sync: 26, refresh: 26, showAllFiles: 26, previewSelectedItems: 26, collapseAll: 26, more: 26,
};

export interface ToolbarWidths {
    /** The row's inner width (without its padding); 0 or less: not laid out yet, nothing moves */
    readonly available: number;
    /** The `...` button */
    readonly more: number;
    /** Each button's own width (without the gap) */
    readonly buttons: Readonly<Record<OverflowButton, number>>;
}

/** The width the row needs with only `shown` of the buttons: the dropdowns at their smallest, the spacer, the buttons and the `...` */
export function neededWidth(widths: ToolbarWidths, shown: readonly OverflowButton[]): number {
    // Items: two dropdowns, the spacer, the buttons, the `...`; a gap between each two
    const items = 4 + shown.length;
    return 2 * DROPDOWN_MIN_WIDTH + widths.more + shown.reduce((sum, button) => sum + widths.buttons[button], 0) + (items - 1) * TOOLBAR_GAP;
}

/** The buttons that go into the `...` menu at this width, in OVERFLOW_ORDER (the first ones moved first) */
export function overflowButtons(widths: ToolbarWidths): OverflowButton[] {
    if (!(widths.available > 0)) {
        return [];
    }
    const moved: OverflowButton[] = [];
    let shown = [...OVERFLOW_ORDER];
    for (const button of OVERFLOW_ORDER) {
        if (neededWidth(widths, shown) <= widths.available) {
            break;
        }
        moved.push(button);
        shown = shown.filter(other => other !== button);
    }
    return moved;
}
