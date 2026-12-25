import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from '@testing-library/react';
import { DiagnosticsHint } from '../../../../../webview/solution-view/components/DiagnosticsHint';

const anchor = { top: 100, bottom: 116 } as DOMRect;

describe('DiagnosticsHint', () => {
    it('shows each severity the marker counts as its own link to the Error List narrowed to that severity (#93)', () => {
        const onShow = vi.fn();
        render(<DiagnosticsHint name="Values.cs" marker={{ severity: 'error', errors: 1, warnings: 0, infos: 3 }} anchor={anchor} onHover={vi.fn()} onShow={onShow} />);
        fireEvent.click(screen.getByText('3 infos'));
        fireEvent.click(screen.getByText('1 error'));
        expect(onShow.mock.calls).toEqual([['info'], ['error']]);
        expect(screen.getByText('1 error')).toHaveAttribute('title', 'Show the errors in the Error List');
        expect(screen.getByText('3 infos')).toHaveAttribute('title', 'Show the messages in the Error List');
    });

    it('with more than one severity the name is a link to all of them', () => {
        const onShow = vi.fn();
        render(<DiagnosticsHint name="Values.cs" marker={{ severity: 'error', errors: 1, warnings: 2, infos: 0 }} anchor={anchor} onHover={vi.fn()} onShow={onShow} />);
        fireEvent.click(screen.getByText('Values.cs'));
        expect(onShow.mock.calls).toEqual([[undefined]]);
        expect(screen.getByText('Values.cs')).toHaveAttribute('title', 'Show them in the Error List');
    });

    it('with one severity there is one link and the name is plain text', () => {
        const { container } = render(<DiagnosticsHint name="Values.cs" marker={{ severity: 'warning', errors: 0, warnings: 2, infos: 0 }} anchor={anchor} onHover={vi.fn()} onShow={vi.fn()} />);
        expect([...container.querySelectorAll('.diagnostics-hint-link')].map(link => link.textContent)).toEqual(['2 warnings']);
        expect(screen.getByText('Values.cs').tagName).not.toBe('BUTTON');
    });

    it('tells the tree when the mouse is on it, so it stays open', () => {
        const onHover = vi.fn();
        const { container } = render(<DiagnosticsHint name="Values.cs" marker={{ severity: 'warning', errors: 0, warnings: 2, infos: 0 }} anchor={anchor} onHover={onHover} onShow={vi.fn()} />);
        const hint = container.querySelector('.diagnostics-hint')!;
        fireEvent.mouseEnter(hint);
        fireEvent.mouseLeave(hint);
        expect(onHover.mock.calls).toEqual([[true], [false]]);
    });
});
