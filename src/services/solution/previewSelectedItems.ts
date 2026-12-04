import { NodeType } from '../../types';

/** How long the focus rests on a file before it is previewed: moving on with the arrow keys opens nothing on the way */
export const PREVIEW_DELAY_MS = 200;

const PREVIEWED: readonly NodeType[] = ['file', 'solutionItem', 'generatedFile'];

/**
 * Visual Studio's "Preview Selected Items" (the Solution Explorer toolbar toggle): the file the tree's focus lands on, by a click or
 * the arrow keys, shows in the preview tab while the focus stays in the tree
 */
export class PreviewSelectedItems {
    private pending: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly isOn: () => boolean, private readonly preview: (path: string, type: NodeType) => Promise<void>) { }

    focusChanged(type: NodeType | undefined, path: string | undefined): void {
        clearTimeout(this.pending);
        this.pending = undefined;
        if (!type || !path || !PREVIEWED.includes(type) || !this.isOn()) {
            return;
        }
        this.pending = setTimeout(() => {
            this.pending = undefined;
            void this.preview(path, type);
        }, PREVIEW_DELAY_MS);
    }

    dispose(): void {
        clearTimeout(this.pending);
    }
}
