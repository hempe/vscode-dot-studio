/**
 * Every image the docs and the site show has exactly one source (1.9, checks and captures as one thing: capture.sh is cut per chapter).
 * An image referenced from README.md, docs/*.md or site/ is either the `capture.file` of exactly one step of the chain
 * (src/test/e2e/chain, list-ids.mjs) or written by a scene still in scripts/screenshots/capture.sh, never by both and never by neither.
 *
 * The smoke chapter (0) does not count as a source: it is the runner's own check, never part of a release run (CAPTURE=1 runs the main
 * chapters and side tours); its step 0.8 photographs project-properties.png only to test the capture of a webview until chapter 5 takes
 * the image over.
 */
import { execFileSync } from 'child_process';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const REPO = resolve(__dirname, '../../../..');
const CHAIN = join(REPO, 'src/test/e2e/chain');
const CAPTURE_SH = join(REPO, 'scripts/screenshots/capture.sh');

/** Images no source writes: made by hand, until a chapter's step takes them over (each with the reason) */
const BY_HAND: Record<string, string> = {
    'docs/images/tests-missing-runtime.png': 'made by hand (no capture.sh scene); chapter 6 (CM4) gives it a step',
};

interface Capture { chapter: number | string; step: string; file: string }

function chainCaptures(): Capture[] {
    const url = JSON.stringify(pathToFileURL(join(CHAIN, 'list-ids.mjs')).href);
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', `import { listIds } from ${url};
process.stdout.write(JSON.stringify((await listIds(${JSON.stringify(CHAIN)})).captures));`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, CHAIN_SELFTEST: '1' } });
    return JSON.parse(out);
}

/** The images each capture.sh scene writes: `shot <name>` and `record_stop <name>`, into site/assets/images when the scene sets SHOT_DIR="$SITE_OUT" */
export function sceneImages(script: string): Map<string, string[]> {
    const scenes = new Map<string, string[]>();
    for (const match of script.matchAll(/^if wants ([\w-]+); then \(\n([\s\S]*?)^\) & scene_wait \1; fi$/gm)) {
        const [, name, body] = match;
        const dir = /SHOT_DIR="\$SITE_OUT"/.test(body) ? 'site/assets/images' : 'docs/images';
        const files = [
            ...[...body.matchAll(/^\s*(?:[^#\n]*;\s*)?shot ([\w-]+)/gm)].map(m => `${dir}/${m[1]}.png`),
            ...[...body.matchAll(/^\s*(?:[^#\n]*;\s*)?record_stop ([\w-]+)/gm)].map(m => `${dir}/${m[1]}.gif`),
        ];
        scenes.set(name, files);
    }
    return scenes;
}

/** The images README.md, docs/*.md and the site's pages reference, as repository paths */
export function referencedImages(): Map<string, string[]> {
    const found = new Map<string, string[]>();
    const add = (image: string, where: string) => found.set(image, [...(found.get(image) ?? []), where]);
    const scan = (file: string, base: string) => {
        const text = readFileSync(join(REPO, file), 'utf8');
        for (const m of text.matchAll(/(?:^|[("'\s=])((?:\.\.\/|\.\/)?(?:docs\/|site\/)?(?:assets\/)?images\/[\w.-]+\.(?:png|gif))/g)) {
            const ref = m[1].replace(/^\.\//, '');
            const path = ref.startsWith('docs/') || ref.startsWith('site/') ? ref : ref.startsWith('../') ? `${ref.slice(3)}` : `${base}/${ref}`;
            add(path, file);
        }
    };
    scan('README.md', '.');
    for (const name of readdirSync(join(REPO, 'docs')).filter(n => n.endsWith('.md'))) scan(`docs/${name}`, 'docs');
    const site = (dir: string): string[] => readdirSync(join(REPO, dir), { withFileTypes: true })
        .flatMap(e => e.isDirectory() ? (e.name === 'images' ? [] : site(`${dir}/${e.name}`)) : /\.(html|md|css|js|json|xml)$/.test(e.name) ? [`${dir}/${e.name}`] : []);
    for (const file of site('site')) scan(file, file.split('/').slice(0, -1).join('/'));
    return found;
}

describe('every image of the docs and the site has exactly one source', () => {
    const captures = chainCaptures();
    const scenes = sceneImages(readFileSync(CAPTURE_SH, 'utf8'));
    const referenced = referencedImages();
    const fromChain = (image: string) => captures.filter(c => c.file === image && c.chapter !== 0);
    const fromScenes = (image: string) => [...scenes].filter(([, files]) => files.includes(image)).map(([name]) => name);

    it('finds the references, the chain\'s captures and capture.sh\'s scenes', () => {
        expect(referenced.size).toBeGreaterThan(40);
        expect(referenced.has('docs/images/context-menu.png')).toBe(true);
        expect(referenced.has('site/assets/images/hero.png')).toBe(true);
        expect(captures.length).toBeGreaterThan(0);
        expect(scenes.size).toBeGreaterThan(0);
    });

    it('each referenced image exists and is written by exactly one step or one capture.sh scene', () => {
        const problems: string[] = [];
        for (const [image, where] of referenced) {
            if (!existsSync(join(REPO, image))) problems.push(`${image} (${where[0]}) does not exist`);
            if (BY_HAND[image]) continue;
            const steps = fromChain(image).map(c => `step ${c.step}`);
            const sources = [...steps, ...fromScenes(image).map(name => `capture.sh scene ${name}`)];
            if (sources.length !== 1) problems.push(`${image} (${where[0]}): ${sources.length ? sources.join(', ') : 'no step and no capture.sh scene writes it'}`);
        }
        expect(problems).toEqual([]);
    });

    it('a step or a scene writes only images a page shows', () => {
        const written = [...captures.filter(c => c.chapter !== 0).map(c => c.file), ...[...scenes.values()].flat()];
        expect(written.filter(image => !referenced.has(image))).toEqual([]);
    });

    it('no image in docs/images or site/assets/images that no page shows', () => {
        const files = ['docs/images', 'site/assets/images'].flatMap(dir => readdirSync(join(REPO, dir)).filter(n => /\.(png|gif)$/.test(n)).map(n => `${dir}/${n}`));
        expect(files.filter(image => !referenced.has(image))).toEqual([]);
    });

    it('reads capture.sh\'s scenes and their folders', () => {
        const script = 'if wants a; then (\n    scene_start a\n    shot one 10x10+0+0\n    record_stop two\n) & scene_wait a; fi\n'
            + 'if wants site-b; then (\n    SHOT_DIR="$SITE_OUT"\n    key Escape; shot three\n) & scene_wait site-b; fi\n';
        expect([...sceneImages(script)]).toEqual([['a', ['docs/images/one.png', 'docs/images/two.gif']], ['site-b', ['site/assets/images/three.png']]]);
    });
});
