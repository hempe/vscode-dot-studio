// The loading bar over the NuGet manager, .NET Tools and the Solution Explorer
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { LoadingBar } from '../../../../webview/shared/LoadingBar';

describe('LoadingBar', () => {
    const bar = (container: HTMLElement) => container.querySelector<HTMLElement>('[style*="loading-progress"]');

    it('shows nothing when not visible', () => {
        const { container } = render(<LoadingBar visible={false} />);
        expect(bar(container)).toBeNull();
    });

    // check-ui-polish on Windows (run 53170084208, 11.4): the moving 120 px bar was a box of its own, pushed by a transform past the
    // edge of its clipping track: the track's content was 1322 px wide in 1050 px, reported as an overflow whenever a tab still loaded
    it('is one box: the moving part is its background, so nothing in it runs past the edge of the page', () => {
        const { container } = render(<LoadingBar visible={true} />);
        const track = bar(container)!;
        expect(track).not.toBeNull();
        expect(track.children).toHaveLength(0);
        expect(track.style.overflow).toBe('hidden');
    });

    // The keyframes were only in the NuGet manager's page: the Solution Explorer's bar stood still outside its track, never seen
    it('brings its own keyframes, so it moves in every view, and moves its background (no transform past the edge)', () => {
        const { container } = render(<LoadingBar visible={true} />);
        const css = [...container.querySelectorAll('style')].map(s => s.textContent).join('\n');
        expect(css).toMatch(/@keyframes loading-progress/);
        expect(css).toMatch(/background-position/);
        expect(css).not.toMatch(/transform/);
    });
});
