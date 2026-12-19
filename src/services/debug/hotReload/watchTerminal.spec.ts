import { spawnSync } from 'child_process';

jest.mock('vscode', () => ({ ThemeIcon: class { constructor(public id: string) { } } }), { virtual: true });

import { WATCH_SCRIPT, watchTerminalOptions } from './watchTerminal';

const message = 'dotnet watch exited with code {0}. Press any key to close the terminal.';

/** Runs the terminal's program as the terminal would, with node as the runtime and a stand-in for dotnet */
function runScript(command: string, args: string[]) {
    const options = watchTerminalOptions({ name: 'Shop.Web (watch)', cwd: process.cwd(), command, args, message, runtime: process.execPath });
    return spawnSync(options.shellPath!, options.shellArgs as string[], {
        cwd: options.cwd as string,
        env: { ...process.env, ...options.env as Record<string, string> },
        encoding: 'utf8',
    });
}

describe('watchTerminalOptions (#66: a failed dotnet watch keeps its terminal and its output)', () => {
    it('runs dotnet watch through VS Code\'s runtime as Node, in a real terminal (keys such as Ctrl+R reach dotnet watch)', () => {
        const options = watchTerminalOptions({
            name: 'Shop.Web (watch)', cwd: '/src/Shop.Web', command: 'dotnet', args: ['watch', 'run', '--project', '/src/Shop.Web/Shop.Web.csproj'],
            message, runtime: '/opt/code/code',
        });
        expect(options.name).toBe('Shop.Web (watch)');
        expect(options.cwd).toBe('/src/Shop.Web');
        expect(options.shellPath).toBe('/opt/code/code');
        // The script comes in the environment: a command line argument with quotes and line breaks is not safe on Windows
        expect(options.shellArgs).toEqual(['-e', 'eval(process.env.SHINOBI_WATCH_SCRIPT)', '--', message,
            'dotnet', 'watch', 'run', '--project', '/src/Shop.Web/Shop.Web.csproj']);
        expect(options.env).toEqual({ ELECTRON_RUN_AS_NODE: '1', SHINOBI_WATCH_SCRIPT: WATCH_SCRIPT });
        expect((options.iconPath as unknown as { id: string }).id).toBe('flame');
    });

    it('after a non-zero exit: says the exit code after the output and passes the code on', () => {
        const result = runScript(process.execPath, ['-e', 'console.log("dotnet watch ❌ Something went wrong"); process.exit(3)']);
        expect(result.stdout).toContain('dotnet watch ❌ Something went wrong');
        expect(result.stdout).toContain('dotnet watch exited with code 3. Press any key to close the terminal.');
        expect(result.status).toBe(3);
    });

    it('a normal end says nothing more', () => {
        const result = runScript(process.execPath, ['-e', 'console.log("bye")']);
        expect(result.stdout.trim()).toBe('bye');
        expect(result.status).toBe(0);
    });

    it('dotnet watch and the app do not get the runtime\'s variables (ELECTRON_RUN_AS_NODE would turn an Electron program they start into Node)', () => {
        const result = runScript(process.execPath, ['-e', 'console.log(JSON.stringify([process.env.ELECTRON_RUN_AS_NODE ?? null, process.env.SHINOBI_WATCH_SCRIPT ?? null]))']);
        expect(result.stdout.trim()).toBe('[null,null]');
    });

    it('a program that cannot be started: the reason and the message', () => {
        const result = runScript('no-such-program-shinobi', []);
        expect(result.stdout).toMatch(/spawn no-such-program-shinobi (ENOENT|EACCES)/);
        expect(result.stdout).toContain('dotnet watch exited with code 1.');
        expect(result.status).toBe(1);
    });

    it('an end by Ctrl+C (exit code 130, Windows 0xC000013A) or a signal is a stop: no message', () => {
        for (const code of [130, 3221225786]) {
            const result = runScript(process.execPath, ['-e', `process.exit(${code === 130 ? 130 : 'process.platform === "win32" ? 3221225786 : 130'})`]);
            expect(result.stdout).not.toContain('exited with code');
        }
        const killed = runScript(process.execPath, ['-e', 'process.kill(process.pid, "SIGTERM")']);
        expect(killed.stdout).not.toContain('exited with code');
    });
});
