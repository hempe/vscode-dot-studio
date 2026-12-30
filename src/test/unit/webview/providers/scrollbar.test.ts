import { allScrollbarsCss, scrollbarCss } from '../../../../webview/providers/views/scrollbar';

describe('scrollbarCss', () => {
    const css = scrollbarCss('.tree');

    it('resets scrollbar-color so the ::-webkit-scrollbar rules apply', () => {
        expect(css).toContain('.tree { scrollbar-width: auto; scrollbar-color: auto; --shinobi-scrollbar-fade: 0%; }');
    });

    it('has no arrow buttons, a transparent track and a thumb in the theme colours', () => {
        expect(css).toContain('.tree::-webkit-scrollbar-button { display: none; }');
        expect(css).toMatch(/\.tree::-webkit-scrollbar-track,\s*\.tree::-webkit-scrollbar-corner \{ background: transparent; \}/);
        expect(css).toContain('.tree::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--vscode-scrollbarSlider-background) var(--shinobi-scrollbar-fade), transparent); }');
        expect(css).toContain('.tree::-webkit-scrollbar-thumb:hover { background: var(--vscode-scrollbarSlider-hoverBackground); }');
        expect(css).toContain('.tree::-webkit-scrollbar-thumb:active { background: var(--vscode-scrollbarSlider-activeBackground); }');
    });

    it('hides the thumb at rest and shows it on hover and while scrolling', () => {
        // each element at 0% of its own: inherited, a hovered parent would show the thumbs of every list in it
        expect(css).toContain('--shinobi-scrollbar-fade: 0%; }');
        expect(css).toContain("@property --shinobi-scrollbar-fade { syntax: '<percentage>'; inherits: true; initial-value: 0%; }");
        expect(css).toContain('.tree:hover, .tree[data-scrolling] { --shinobi-scrollbar-fade: 100%; }');
    });

    it("fades in 100 ms and out in 800 ms (VS Code's times), in rules that a view's own transition beats", () => {
        expect(css).toContain(':where(.tree) { transition: --shinobi-scrollbar-fade 800ms linear; }');
        expect(css).toContain(':where(.tree:hover, .tree[data-scrolling]) { transition-duration: 100ms; }');
    });

    it('shows and hides without a fade with reduced motion', () => {
        expect(css).toContain('@media (prefers-reduced-motion: reduce) { :where(.tree) { transition: none; } }');
        // after the fade-in rule, so it wins over it
        expect(css.indexOf('prefers-reduced-motion')).toBeGreaterThan(css.indexOf('transition-duration: 100ms'));
    });

    it('covers the whole page for every webview', () => {
        const all = allScrollbarsCss();
        expect(all).toContain(':root { scrollbar-width: auto; scrollbar-color: auto; --shinobi-scrollbar-fade: 0%; }');
        expect(all).toContain(':root:hover, :root[data-scrolling], :root *:hover, :root *[data-scrolling] { --shinobi-scrollbar-fade: 100%; }');
        expect(all).toContain(':root *::-webkit-scrollbar-thumb { background: color-mix(');
    });
});
