/**
 * src/test/e2e/lib/ipcHandle.mjs: VS Code on macOS (and on Linux without XDG_RUNTIME_DIR) puts its main IPC socket into the
 * --user-data-dir (`<dir>/1.15-main.sock`); a Unix socket path longer than the system allows (103 characters on macOS) makes the start
 * fail before the first window ("firstWindow: Target page, context or browser has been closed", run 51822024436). launch() refuses
 * such a profile folder with a message that says so. The module is ESM, so each case runs in a node child process.
 */
import { execFile } from 'child_process';
import { resolve } from 'path';
import { pathToFileURL } from 'url';

const moduleUrl = pathToFileURL(resolve(__dirname, '../../e2e/lib/ipcHandle.mjs')).href;

function run(body: string): Promise<any> {
    const script = `import * as m from ${JSON.stringify(moduleUrl)};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result ?? null));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], (error, stdout, stderr) => {
        if (error) fail(new Error(stderr || String(error))); else ok(JSON.parse(stdout));
    }));
}

const macTemp = '/private/var/folders/td/609dj45d7gl546wl1mn7dsbh0000gn/T';

describe('e2e ipcHandle.mjs', () => {
    it('names the socket VS Code makes in the profile folder (version cut to 4 characters)', async () => {
        expect(await run(`return m.mainSocketPath('/tmp/w/profile', '1.151.1');`)).toBe('/tmp/w/profile/1.15-main.sock');
    });

    it('refuses the template folder name that broke the macOS runner (106 characters)', async () => {
        const message = await run(`try { m.checkIpcHandleLength('${macTemp}/shinobi-pw-template-AbCdEf/profile', { platform: 'darwin', version: '1.151.1' }); return 'ok'; } catch (e) { return e.message; }`);
        expect(message).toMatch(/106 characters/);
        expect(message).toMatch(/103/);
    });

    it('accepts the checks\' work folders on macOS', async () => {
        for (const name of ['shinobi-pw-AbCdEf', 'shinobi-pwt-AbCdEf', 'shinobi-pwb-AbCdEf']) {
            expect(await run(`m.checkIpcHandleLength('${macTemp}/${name}/profile', { platform: 'darwin', version: '1.151.1' }); return 'ok';`)).toBe('ok');
        }
    });

    it('does not check on Windows (named pipes) or on Linux with XDG_RUNTIME_DIR (the socket goes there)', async () => {
        const long = `/x${'y'.repeat(150)}/profile`;
        expect(await run(`m.checkIpcHandleLength('${long}', { platform: 'win32', version: '1.151.1' }); return 'ok';`)).toBe('ok');
        expect(await run(`m.checkIpcHandleLength('${long}', { platform: 'linux', version: '1.151.1', xdgRuntimeDir: '/run/user/1000' }); return 'ok';`)).toBe('ok');
        expect(await run(`try { m.checkIpcHandleLength('${long}', { platform: 'linux', version: '1.151.1', xdgRuntimeDir: '' }); return 'ok'; } catch (e) { return 'refused'; }`)).toBe('refused');
    });
});
