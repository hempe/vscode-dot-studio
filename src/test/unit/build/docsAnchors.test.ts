/**
 * Every in-repo link to a heading resolves (2.0 docs readability: headings were renamed and split, and three places still pointed at
 * `solution-explorer.md#show-all-files`, which no longer existed). Checked:
 * - Markdown links with a `#anchor` in README.md, DEVELOPER.md, RELEASING.md and docs/**\/*.md (not docs/superpowers: plans and
 *   drafts), to the same page (`#x`) or another Markdown file of the repository (`other.md#x`);
 * - `docs/<page>.md#anchor` strings in src/ and site/ (the chain's tour links, the site's links to the docs).
 *
 * An anchor is a heading's slug by GitHub's rules (lowercase, punctuation removed, each space a `-`, the second heading of the same
 * slug `-1`, the third `-2`) or an explicit `<a id="...">` / `<a name="...">`.
 */
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, relative, resolve, sep } from 'path';

const REPO = resolve(__dirname, '../../../..');

/** GitHub's slug of a heading's text (without the leading #s) */
export function slug(heading: string): string {
    const text = heading
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/<[^>]+>/g, '')
        .replace(/[`*]/g, '')
        .trim()
        .toLowerCase();
    return text.replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
}

/** Lines outside fenced code blocks */
function proseLines(text: string): string[] {
    const lines: string[] = [];
    let fence: string | undefined;
    for (const line of text.split(/\r?\n/)) {
        const marker = /^\s*(```+|~~~+)/.exec(line)?.[1];
        if (marker) {
            if (!fence) fence = marker[0];
            else if (marker[0] === fence) fence = undefined;
            continue;
        }
        if (!fence) lines.push(line);
    }
    return lines;
}

/** The anchors a Markdown file has: its headings' slugs (duplicates numbered) and its explicit <a id>/<a name> */
export function anchorsOf(markdown: string): Set<string> {
    const anchors = new Set<string>();
    const seen = new Map<string, number>();
    for (const line of proseLines(markdown)) {
        const heading = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
        if (heading) {
            const base = slug(heading[1]);
            const count = seen.get(base) ?? 0;
            seen.set(base, count + 1);
            anchors.add(count === 0 ? base : `${base}-${count}`);
        }
    }
    for (const match of markdown.matchAll(/<a\s+[^>]*?(?:id|name)\s*=\s*"([^"]+)"/g)) anchors.add(match[1]);
    return anchors;
}

/** Markdown link targets with a # in a file's prose (inline code left out) */
function markdownLinks(markdown: string): string[] {
    const targets: string[] = [];
    for (const line of proseLines(markdown)) {
        const prose = line.replace(/`[^`]*`/g, '');
        for (const match of prose.matchAll(/\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g)) if (match[1].includes('#')) targets.push(match[1]);
    }
    return targets;
}

function walk(dir: string, accept: (file: string) => boolean, skip: (dir: string) => boolean): string[] {
    if (!existsSync(dir)) return [];
    const files: string[] = [];
    for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
            if (!skip(path)) files.push(...walk(path, accept, skip));
        } else if (accept(path)) files.push(path);
    }
    return files;
}

/** Every broken link of the repository at `root`, as `<file>: <link>` (`ignore`: files not to read, e.g. this test) */
export function brokenAnchorLinks(root: string, ignore: readonly string[] = []): string[] {
    const anchorCache = new Map<string, Set<string> | undefined>();
    const anchorsIn = (file: string): Set<string> | undefined => {
        if (!anchorCache.has(file)) anchorCache.set(file, existsSync(file) ? anchorsOf(readFileSync(file, 'utf8')) : undefined);
        return anchorCache.get(file);
    };
    const broken: string[] = [];
    const check = (source: string, targetFile: string, anchor: string, link: string) => {
        if (!resolve(targetFile).startsWith(resolve(root) + sep) || !targetFile.endsWith('.md')) return;
        const anchors = anchorsIn(targetFile);
        let decoded = anchor;
        try { decoded = decodeURIComponent(anchor); } catch { /* keep it as written */ }
        if (!anchors) broken.push(`${relative(root, source)}: ${link} (no such file)`);
        else if (!anchors.has(decoded)) broken.push(`${relative(root, source)}: ${link}`);
    };

    const docs = [
        ...['README.md', 'DEVELOPER.md', 'RELEASING.md'].map(name => join(root, name)).filter(existsSync),
        ...walk(join(root, 'docs'), file => file.endsWith('.md'), dir => dir === join(root, 'docs', 'superpowers')),
    ];
    for (const file of docs) {
        for (const link of markdownLinks(readFileSync(file, 'utf8'))) {
            if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue;
            const hash = link.indexOf('#');
            const path = link.slice(0, hash);
            check(file, path ? resolve(dirname(file), decodeURI(path)) : file, link.slice(hash + 1), link);
        }
    }

    const ignored = new Set(ignore.map(file => resolve(file)));
    const code = [
        ...walk(join(root, 'src'), file => /\.(ts|tsx|js|mjs|cjs|json|html|md)$/.test(file) && !ignored.has(resolve(file)),
            dir => /(^|[\\/])(node_modules|out|coverage)$/.test(dir)),
        ...walk(join(root, 'site'), file => /\.(html|js|mjs|css|md)$/.test(file) && !ignored.has(resolve(file)), () => false),
    ];
    for (const file of code) {
        for (const match of readFileSync(file, 'utf8').matchAll(/(?<![\w.-])docs\/[\w./-]+\.md#([\w%-]+)/g)) {
            const [link, anchor] = [match[0], match[1]];
            check(file, join(root, link.slice(0, link.indexOf('#'))), anchor, link);
        }
    }
    return broken;
}

describe('links to headings in the docs', () => {
    it('slugs headings as GitHub does', () => {
        expect(slug('Show All Files and linked files')).toBe('show-all-files-and-linked-files');
        expect(slug('Run & Debug')).toBe('run--debug');
        expect(slug('Reverse Engineer (database-first)')).toBe('reverse-engineer-database-first');
        expect(slug('The `shinobi.debug.console` setting')).toBe('the-shinobidebugconsole-setting');
        expect(slug('.NET Framework projects on Windows')).toBe('net-framework-projects-on-windows');
        expect(slug('A [link](x.md) in **bold**')).toBe('a-link-in-bold');
        expect([...anchorsOf('# A\n## Add\n```\n## Add\n```\n### Add\n<a id="old-name"></a>\n')]).toEqual(['a', 'add', 'add-1', 'old-name']);
    });

    it('every in-repo link with a #anchor reaches a heading or an explicit anchor', () => {
        expect(brokenAnchorLinks(REPO, [__filename])).toEqual([]);
    });

    it('finds a broken link (docs, a page of its own, src and site)', () => {
        const root = mkdtempSync(join(tmpdir(), 'docs-anchors-'));
        try {
            mkdirSync(join(root, 'docs'));
            mkdirSync(join(root, 'src'));
            mkdirSync(join(root, 'site'));
            writeFileSync(join(root, 'docs', 'page.md'), '# Page\n\n## Show All Files and linked files\n\n<a id="kept"></a>\n\n## Add\n\n## Add\n');
            writeFileSync(join(root, 'README.md'), [
                '[good](docs/page.md#show-all-files-and-linked-files) [kept](docs/page.md#kept) [second](docs/page.md#add-1)',
                '[bad](docs/page.md#show-all-files) [third](docs/page.md#add-2) [self](#nothing) [web](https://example.com/#x)',
                '`[code](docs/page.md#not-checked)`', '',
            ].join('\n'));
            writeFileSync(join(root, 'src', 'tour.mjs'), "const doc = 'docs/page.md#show-all-files';\nconst ok = 'docs/page.md#add';\n");
            writeFileSync(join(root, 'site', 'index.html'), '<a href="https://github.com/x/y/blob/master/docs/gone.md#page">x</a>\n');
            expect(brokenAnchorLinks(root).sort()).toEqual([
                'README.md: #nothing',
                'README.md: docs/page.md#add-2',
                'README.md: docs/page.md#show-all-files',
                `site${sep}index.html: docs/gone.md#page (no such file)`,
                `src${sep}tour.mjs: docs/page.md#show-all-files`,
            ].sort());
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
