// axe-core (installed only here, in the checks' package.json; never shipped with the extension) run in a webview's content frame.
// The webviews' Content-Security-Policy allows only their own scripts: the source goes in through Playwright's evaluate (the DevTools
// protocol, which the page's CSP does not govern), not through a <script> tag.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

/** axe's source, read at the first run (importing lib.mjs reads nothing) */
let source;
const axeSource = () => source ??= readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/** The rules run: WCAG 2.0/2.1/2.2 A and AA and axe's best practices */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/**
 * Runs axe on the frame's document; resolves to its violations as { rule, impact, help, nodes: [{ target, html, summary }] }.
 * `disable`: rule ids not run in this frame.
 */
export async function runAxe(frame, { disable = [] } = {}) {
    if (!await frame.evaluate(() => typeof window.axe === 'object').catch(() => false)) await frame.evaluate(axeSource());
    const result = await frame.evaluate(async ({ tags, disable }) => {
        const rules = Object.fromEntries(disable.map(id => [id, { enabled: false }]));
        const r = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, rules, resultTypes: ['violations'] });
        return r.violations.map(v => ({
            rule: v.id, impact: v.impact, help: v.help,
            nodes: v.nodes.map(n => ({ target: n.target.join(' '), html: n.html.slice(0, 200), summary: (n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 300) })),
        }));
    }, { tags: AXE_TAGS, disable });
    return result;
}
