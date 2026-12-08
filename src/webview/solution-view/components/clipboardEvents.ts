import { NodeType } from '../../../types';

/**
 * The node types with Copy, Cut and Paste, as in the context menus (src/core/contextMenus.ts, which the webview cannot import; a test
 * keeps the two in step). VS Code runs its own clipboard action for Ctrl+C, Ctrl+X and Ctrl+V and hands it to the focused webview as
 * the DOM copy, cut and paste events, so these keys reach the tree only that way.
 */
export const CLIPBOARD_NODE_TYPES: Readonly<Record<'copy' | 'cut' | 'paste', readonly NodeType[]>> = {
    copy: ['folder', 'file'],
    cut: ['project', 'solutionFolder', 'folder', 'file'],
    paste: ['solution', 'solutionFolder', 'project', 'folder', 'file'],
};
