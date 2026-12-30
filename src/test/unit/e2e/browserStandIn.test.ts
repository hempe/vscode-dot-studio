/**
 * src/test/e2e/browserStandIn.mjs: which folder holds a check's own browser stand-in (an xdg-open that records the URL), which
 * lib.mjs keeps in front of its own catch-all stand-in. The module is ESM, so each case runs in a node child process.
 */
import { execFile } from 'child_process';
import { resolve } from 'path';
import { pathToFileURL } from 'url';

const moduleUrl = pathToFileURL(resolve(__dirname, '../../e2e/browserStandIn.mjs')).href;

/** checkStandInFolder with `browser`, `path` and the files that exist, as JSON */
function standIn(browser: string | undefined, path: string, files: string[]): Promise<string | null> {
    const script = `import { checkStandInFolder } from ${JSON.stringify(moduleUrl)};
const files = new Set(${JSON.stringify(files)});
const folder = checkStandInFolder({ browser: ${JSON.stringify(browser ?? null)} ?? undefined, path: ${JSON.stringify(path)}, exists: f => files.has(f) });
process.stdout.write(JSON.stringify(folder ?? null));`;
    return new Promise((done, fail) => {
        execFile(process.execPath, ['--input-type=module', '-e', script], (error, stdout, stderr) => error ? fail(new Error(stderr || error.message)) : done(JSON.parse(stdout)));
    });
}

describe('checkStandInFolder', () => {
    it('takes the folder of BROWSER when it names a stand-in file', async () => {
        expect(await standIn('/w/bin/xdg-open', '/usr/bin', ['/w/bin/xdg-open'])).toBe('/w/bin');
    });

    it('takes the first PATH folder when it has an xdg-open', async () => {
        expect(await standIn(undefined, '/w/bin:/usr/bin', ['/w/bin/xdg-open'])).toBe('/w/bin');
    });

    // #183: an agent's shell had BROWSER=true (so that nothing reaches the desktop's browser); its folder "." took the place of the
    // check's own stand-in in /w/bin, the URL went to lib's log and "the profile's page opens in the default browser" failed
    it('ignores a BROWSER that is a command name, not a stand-in file', async () => {
        expect(await standIn('true', '/w/bin:/usr/bin', ['/w/bin/xdg-open'])).toBe('/w/bin');
        expect(await standIn('firefox', '/usr/bin', [])).toBeNull();
    });

    it('has none when neither names a stand-in', async () => {
        expect(await standIn(undefined, '/usr/bin:/bin', [])).toBeNull();
        expect(await standIn(undefined, '', [])).toBeNull();
    });
});
