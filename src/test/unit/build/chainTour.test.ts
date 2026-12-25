/**
 * scripts/screenshots/sample/TOUR.md is written from the chain's scenario (src/test/e2e/chain/tour.mjs, `npm run generate:tour`): the
 * steps' `tour` texts in chapter order with the images they capture, and the hand-kept parts in src/test/e2e/chain/tour/. This test
 * fails when TOUR.md is not what the scenario makes now (a step's tour text, title, order or image changed without the generator run).
 * tour.mjs is an ESM module that imports the chapters: it runs in a node child process (as in e2eAssertionCoverage.test.ts).
 */
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const REPO = resolve(__dirname, '../../../..');
const TOUR_MODULE = JSON.stringify(pathToFileURL(join(REPO, 'src/test/e2e/chain/tour.mjs')).href);

function node(script: string): string {
    const env = { ...process.env };
    delete env.CHAIN_SELFTEST;
    return execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env });
}

describe('the Contoso tour made from the chain', () => {
    it('TOUR.md is what the scenario makes (run npm run generate:tour)', () => {
        const made = node(`import { buildTour } from ${TOUR_MODULE}; process.stdout.write(await buildTour());`);
        const committed = readFileSync(join(REPO, 'scripts/screenshots/sample/TOUR.md'), 'utf8');
        expect(committed).toBe(made);
    });

    it('renders the steps in their order with their tour text, docs page and image; leaves out the smoke chapter', () => {
        const chapters = [
            { id: 0, title: 'Smoke', from: 'contoso', steps: [{ id: '0.1', title: 'Smoke step', tour: { do: 'x', expect: 'y' } }] },
            {
                id: 2, title: 'Solution Explorer', from: 'contoso', leaves: 'Contoso built', steps: [
                    { id: '2.1', title: 'First', tour: { do: 'Open it.', expect: 'It opens.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' } },
                    { id: '2.9', title: 'Later ID, earlier in the file', tour: { do: 'Click.', expect: 'A menu.' }, capture: { file: 'docs/images/context-menu.png' } },
                    { id: '2.3', title: 'A GIF', tour: { do: 'Drag.', expect: 'Moved.' }, capture: { file: 'site/assets/images/hero.gif', gif: { until: '2.4' } }, detour: true },
                ],
            },
            { id: 3, title: 'Building', from: 'checkpoint-2', steps: [{ id: '3.1', title: 'Build', tour: { do: 'Ctrl+Shift+B', expect: 'Built.' } }] },
            { id: 'S-ef6', title: 'Entity Framework 6', from: 'entity-framework-6', steps: [{ id: 'S-ef6.1', title: 'EF6', tour: { do: 'Build.', expect: 'Builds.' } }] },
        ];
        const text = node(`import { renderTour } from ${TOUR_MODULE};
process.stdout.write(renderTour(${JSON.stringify(chapters)}, { intro: '# Intro', notInTheChain: '## Not in the chain yet' }));`);

        expect(text).not.toContain('Smoke step');
        expect(text.indexOf('**2.1**')).toBeLessThan(text.indexOf('**2.9**'));
        expect(text.indexOf('**2.9**')).toBeLessThan(text.indexOf('**2.3**'));
        expect(text).toContain('  - Do: Open it.\n  - Expect: It opens.\n  - docs: [solution-explorer.md#show-all-files-and-linked-files](../../../docs/solution-explorer.md#show-all-files-and-linked-files)');
        expect(text).toContain('image: [context-menu.png](../../../docs/images/context-menu.png)');
        expect(text).toContain('image: [hero.gif](../../../site/assets/images/hero.gif) (steps 2.3 to 2.4)');
        expect(text).toMatch(/\*\*2\.3\*\* A GIF[\s\S]*Undo it afterwards/);
        expect(text).toContain('Starts from where [Chapter 2: Solution Explorer](#chapter-2) ends (Contoso built)');
        expect(text).toContain('a copy of `src/__fixtures__/entity-framework-6` in a folder named `Shop6`');
        expect(text.indexOf('# Intro')).toBeLessThan(text.indexOf('### Chapter 2'));
        expect(text.indexOf('## Side tours')).toBeLessThan(text.indexOf('### Entity Framework 6 (S-ef6)'));
        expect(text.trimEnd().endsWith('## Not in the chain yet')).toBe(true);
    });
});
