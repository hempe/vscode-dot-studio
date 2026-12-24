/**
 * src/test/e2e/keys.mjs: the checks' shortcuts (written as on Windows and Linux) spelled for macOS, where VS Code puts most Ctrl
 * shortcuts on Cmd. The module is ESM, so the cases run in one node child process.
 */
import { execFile } from 'child_process';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { pathToFileURL } from 'url';

const moduleUrl = pathToFileURL(resolve(__dirname, '../../e2e/keys.mjs')).href;

/** key(combo, platform) for every combo */
function keys(combos: string[], platform: string): Promise<string[]> {
    const script = `import { key } from ${JSON.stringify(moduleUrl)};
process.stdout.write(JSON.stringify(${JSON.stringify(combos)}.map(c => key(c, ${JSON.stringify(platform)}))));`;
    return new Promise((done, fail) => {
        execFile(process.execPath, ['--input-type=module', '-e', script], (error, stdout, stderr) => error ? fail(new Error(stderr || error.message)) : done(JSON.parse(stdout)));
    });
}

describe('key', () => {
    const combos = ['Control+p', 'Control+Shift+b', 'Control+.', 'Control+g', 'Control+F5', 'Control+Space', 'Control+Alt+l', 'Control+Home', 'Control+End', 'Delete', 'F5', 'Shift+Alt+a', 'Enter'];

    it('leaves every shortcut as written on Linux and Windows', async () => {
        expect(await keys(combos, 'linux')).toEqual(combos);
        expect(await keys(combos, 'win32')).toEqual(combos);
    });

    it("spells them as VS Code's macOS bindings", async () => {
        expect(await keys(combos, 'darwin')).toEqual([
            'Meta+p', 'Meta+Shift+b', 'Meta+.', 'Control+g', 'Control+F5', 'Control+Space', 'Control+Alt+l', 'Meta+ArrowUp', 'Meta+ArrowDown', 'Meta+Backspace', 'F5', 'Shift+Alt+a', 'Enter',
        ]);
    });

    // Our key bindings: the ones a check presses with Ctrl must have Cmd on macOS, or be in key()'s list of those that stay on Ctrl
    it('matches the macOS variants of our key bindings', async () => {
        const bindings: { key: string; mac?: string }[] = JSON.parse(readFileSync(resolve(__dirname, '../../../../package.json'), 'utf8')).contributes.keybindings;
        const playwright = (binding: string) => binding.split(' ')[0].split('+').map(part => ({ ctrl: 'Control', cmd: 'Meta', shift: 'Shift', alt: 'Alt' }[part]
            ?? (part === '[' ? 'BracketLeft' : part.length === 1 ? part : part[0].toUpperCase() + part.slice(1)))).join('+');
        const withCtrl = bindings.filter(b => b.key.startsWith('ctrl+') || b.key === 'delete');
        expect(withCtrl.length).toBeGreaterThan(0);
        const mine = await keys(withCtrl.map(b => playwright(b.key)), 'darwin');
        expect(mine).toEqual(withCtrl.map(b => playwright(b.mac ?? b.key)));
    });
});
