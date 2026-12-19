import * as vscode from 'vscode';

/**
 * What runs in the terminal of "Start with dotnet watch (Hot Reload)": a small Node script (VS Code's own runtime with
 * ELECTRON_RUN_AS_NODE) that starts dotnet watch in the terminal itself, so dotnet watch has the terminal as its console: its keys work
 * (Ctrl+R restarts the app; with redirected input dotnet watch still says "Press Ctrl+R to restart" but ignores it, SDK 10.0.405).
 * A terminal that runs dotnet directly (`shellPath: 'dotnet'`) is closed by VS Code when dotnet exits with an error, and its output
 * with it, so the reason why dotnet watch ended was gone (#66). After a non-zero exit the script says the exit code under the output
 * and waits for a key, as a task's terminal does. A normal end, Ctrl+C (exit code 130; Windows 0xC000013A) or a signal (closing the
 * terminal) ends it at once.
 *
 * Arguments: the message with {0} for the exit code, the program, its arguments. The script itself comes in the environment
 * (SHINOBI_WATCH_SCRIPT): a command line argument with quotes and line breaks is not safe on Windows.
 */
export const WATCH_SCRIPT = `
const { spawn } = require('child_process');
const [message, command, ...args] = process.argv.slice(1);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.SHINOBI_WATCH_SCRIPT;
// Ctrl+C reaches dotnet watch as well (the terminal sends it to all its processes): this one waits for it to end
process.on('SIGINT', () => { });
const stops = [0, 130, 3221225786, -1073741510];
const child = spawn(command, args, { stdio: 'inherit', env });
let failed = false;
child.on('error', error => fail(1, error.message));
child.on('exit', (code, signal) => {
    if (signal || stops.includes(code)) { process.exit(code ?? 0); }
    fail(code);
});
function fail(code, reason) {
    if (failed) { return; }
    failed = true;
    process.stdout.write((reason ? reason + '\\n' : '') + '\\n' + message.replace('{0}', String(code)) + '\\n');
    if (!process.stdin.isTTY) { process.exit(code); }
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.once('data', () => process.exit(code));
}
`;

export interface WatchTerminalStart {
    readonly name: string;
    readonly cwd: string;
    /** The program (dotnet) and its arguments */
    readonly command: string;
    readonly args: readonly string[];
    /** The text after a failed run, with {0} for the exit code */
    readonly message: string;
    /** The Node runtime: VS Code's own (its executable with ELECTRON_RUN_AS_NODE), the extension host's `process.execPath` */
    readonly runtime?: string;
}

/** The terminal options of a dotnet watch run, see WATCH_SCRIPT */
export function watchTerminalOptions(start: WatchTerminalStart): vscode.TerminalOptions {
    return {
        name: start.name,
        cwd: start.cwd,
        shellPath: start.runtime ?? process.execPath,
        shellArgs: ['-e', 'eval(process.env.SHINOBI_WATCH_SCRIPT)', '--', start.message, start.command, ...start.args],
        env: { ELECTRON_RUN_AS_NODE: '1', SHINOBI_WATCH_SCRIPT: WATCH_SCRIPT },
        iconPath: new vscode.ThemeIcon('flame'),
    };
}
