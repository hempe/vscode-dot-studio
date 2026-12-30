import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PREVIEW_DELAY_MS, PreviewSelectedItems } from './previewSelectedItems';

// Visual Studio's "Preview Selected Items": the file the tree's focus lands on shows in the preview tab, the focus stays in the tree
describe('PreviewSelectedItems', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    const setup = (on = true) => {
        const opened: string[] = [];
        const preview = new PreviewSelectedItems(() => on, async path => { opened.push(path); });
        return { opened, preview };
    };

    it('previews a focused file after a short pause', () => {
        const { opened, preview } = setup();
        preview.focusChanged('file', '/repo/Program.cs');
        expect(opened).toEqual([]);
        vi.advanceTimersByTime(PREVIEW_DELAY_MS);
        expect(opened).toEqual(['/repo/Program.cs']);
    });

    it('previews only the last file when the focus moves on quickly (arrow keys)', () => {
        const { opened, preview } = setup();
        preview.focusChanged('file', '/repo/A.cs');
        vi.advanceTimersByTime(PREVIEW_DELAY_MS / 2);
        preview.focusChanged('file', '/repo/B.cs');
        vi.advanceTimersByTime(PREVIEW_DELAY_MS);
        expect(opened).toEqual(['/repo/B.cs']);
    });

    it('previews solution items and generated files too, not folders or projects', () => {
        const { opened, preview } = setup();
        for (const [type, path] of [['solutionItem', '/repo/README.md'], ['generatedFile', '/repo/obj/G.cs'], ['folder', '/repo/Models'], ['project', '/repo/App.csproj']] as const) {
            preview.focusChanged(type, path);
            vi.advanceTimersByTime(PREVIEW_DELAY_MS);
        }
        expect(opened).toEqual(['/repo/README.md', '/repo/obj/G.cs']);
    });

    it('a folder after a file cancels the pending preview', () => {
        const { opened, preview } = setup();
        preview.focusChanged('file', '/repo/A.cs');
        preview.focusChanged('folder', '/repo/Models');
        vi.advanceTimersByTime(PREVIEW_DELAY_MS);
        expect(opened).toEqual([]);
    });

    it('does nothing when Preview Selected Items is off', () => {
        const { opened, preview } = setup(false);
        preview.focusChanged('file', '/repo/Program.cs');
        vi.advanceTimersByTime(PREVIEW_DELAY_MS);
        expect(opened).toEqual([]);
    });
});
