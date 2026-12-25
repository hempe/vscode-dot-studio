/**
 * Relative links in the documentation lead somewhere: the file exists, and an anchor (`page.md#heading`, `#heading`) is a heading of
 * that page as GitHub names it (or an explicit `<a id="...">`). A heading renamed in a readability pass broke
 * `solution-explorer.md#show-all-files` without any test noticing.
 *
 * Scanned: README.md, DEVELOPER.md, RELEASING.md, docs/*.md, the READMEs of the Playwright checks and the chain, and the `doc:` links
 * of the chain's tour steps (repository paths).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { dirname, join, relative, resolve } from 'path';

const REPO = resolve(__dirname, '../../../..');

const MARKDOWN = [
    'README.md',
    'DEVELOPER.md',
    'RELEASING.md',
    ...readdirSync(join(REPO, 'docs')).filter(f => f.endsWith('.md')).map(f => `docs/${f}`),
    'src/test/e2e/README.md',
    'src/test/e2e/chain/README.md',
    'src/test/e2e/chain/coverage/README.md',
].filter(f => existsSync(join(REPO, f)));

/** The text without fenced code blocks (their `#` lines are no headings, their `](...)` no links) */
function withoutFences(text: string): string {
    const out: string[] = [];
    let fence: string | undefined;
    for (const line of text.split(/\r?\n/)) {
        const m = /^\s*(```+|~~~+)/.exec(line);
        if (m) {
            if (!fence) { fence = m[1][0]; out.push(''); continue; }
            if (m[1][0] === fence) { fence = undefined; out.push(''); continue; }
        }
        out.push(fence ? '' : line);
    }
    return out.join('\n');
}

/** GitHub's anchor for a heading (github-slugger): the rendered text in lower case, punctuation dropped, spaces as dashes */
export function githubSlug(heading: string): string {
    const text = heading
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/<[^>]+>/g, '')
        .replace(/[`*]/g, '')
        .replace(/(^|\W)_+|_+(\W|$)/g, '$1$2')
        .trim();
    return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
}

const anchorCache = new Map<string, Set<string>>();

/** The anchors of a Markdown file: its headings (repeats get -1, -2, ...) and explicit `<a id/name="...">` */
export function anchorsOf(text: string): Set<string> {
    const anchors = new Set<string>();
    const seen = new Map<string, number>();
    for (const line of withoutFences(text).split('\n')) {
        const h = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
        if (h) {
            const base = githubSlug(h[1]);
            const n = seen.get(base) ?? 0;
            seen.set(base, n + 1);
            anchors.add(n === 0 ? base : `${base}-${n}`);
        }
        for (const a of line.matchAll(/<a\s+[^>]*(?:id|name)="([^"]+)"/g)) { anchors.add(a[1]); }
    }
    return anchors;
}

function anchorsOfFile(file: string): Set<string> {
    let anchors = anchorCache.get(file);
    if (!anchors) {
        anchors = anchorsOf(readFileSync(file, 'utf8'));
        anchorCache.set(file, anchors);
    }
    return anchors;
}

/** Relative link targets in Markdown: `[text](target)`, `![alt](target)` and `[text]: target`, without external URLs */
export function relativeLinks(text: string): string[] {
    const body = withoutFences(text).replace(/`[^`\n]*`/g, '');
    const targets: string[] = [];
    for (const m of body.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) { targets.push(m[1]); }
    for (const m of body.matchAll(/^\s*\[[^\]]+\]:\s*<?(\S+?)>?(?:\s+"[^"]*")?\s*$/gm)) { targets.push(m[1]); }
    return targets.filter(t => !/^[a-z][a-z0-9+.-]*:/i.test(t));
}

/** What is wrong with one link from `fromFile` (absolute), or undefined when it leads somewhere */
function problem(fromFile: string, target: string): string | undefined {
    const hash = target.indexOf('#');
    const pathPart = decodeURIComponent(hash < 0 ? target : target.slice(0, hash));
    const anchor = hash < 0 ? undefined : decodeURIComponent(target.slice(hash + 1));
    const file = pathPart ? resolve(dirname(fromFile), pathPart.replace(/\?.*$/, '')) : fromFile;
    if (!existsSync(file)) { return `${target}: no file ${relative(REPO, file)}`; }
    if (anchor === undefined || anchor === '') { return undefined; }
    if (statSync(file).isDirectory() || !file.endsWith('.md')) { return undefined; }
    return anchorsOfFile(file).has(anchor.toLowerCase()) ? undefined : `${target}: no heading #${anchor} in ${relative(REPO, file)}`;
}

describe('documentation links', () => {
    it('computes GitHub heading anchors', () => {
        expect(githubSlug('Run & Debug')).toBe('run--debug');
        expect(githubSlug('Show All Files and linked files')).toBe('show-all-files-and-linked-files');
        expect(githubSlug('`shinobi.debug.console` (Settings)')).toBe('shinobidebugconsole-settings');
        expect(githubSlug('.sln and .slnx')).toBe('sln-and-slnx');
        expect(githubSlug('WCF: add')).toBe('wcf-add');
        expect(githubSlug('Reverse Engineer (database-first)')).toBe('reverse-engineer-database-first');
        expect([...anchorsOf('# A\n## Add\n```\n# not a heading\n```\n### Add\n<a id="x"></a>')]).toEqual(['a', 'add', 'add-1', 'x']);
    });

    it.each(MARKDOWN)('%s: every relative link and anchor exists', file => {
        const abs = join(REPO, file);
        const broken = relativeLinks(readFileSync(abs, 'utf8')).map(t => problem(abs, t)).filter((p): p is string => !!p);
        expect(broken).toEqual([]);
    });

    it("the chain's tour steps link existing doc headings", () => {
        const dir = join(REPO, 'src/test/e2e/chain/scenario');
        const broken: string[] = [];
        for (const f of readdirSync(dir).filter(n => n.endsWith('.mjs'))) {
            const text = readFileSync(join(dir, f), 'utf8');
            for (const m of text.matchAll(/\bdoc:\s*'([^']+)'/g)) {
                const p = problem(join(REPO, 'README.md'), m[1]);
                if (p) { broken.push(`${f}: ${p}`); }
            }
        }
        expect(broken).toEqual([]);
    });
});
