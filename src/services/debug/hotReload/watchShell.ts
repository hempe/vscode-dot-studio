// What runs in the terminal of "Start with dotnet watch (Hot Reload)" (no vscode imports, tested on its own).
//
// A terminal that runs dotnet directly (`shellPath: 'dotnet'`) is closed by VS Code when dotnet exits with an error, and its output
// with it, so the reason why dotnet watch ended was gone (#66). A small shell script of the system runs dotnet watch instead: dotnet
// watch keeps the terminal as its console (its keys work: Ctrl+R restarts the app, which it ignores with redirected input), and after a
// non-zero exit the script says the exit code under the output and waits for a key, as a task's terminal does. A normal end and
// Ctrl+C end it at once. The terminal's name and icon come from createTerminal, whatever runs in it.
//
// Tried before and dropped (#66): a pseudoterminal (redirected input: no Ctrl+R), VS Code's executable as Node (on Windows a GUI
// program without a console in the terminal), a task (the tab reads "... Task", no icon).

export interface WatchShell {
    readonly shellPath: string;
    readonly shellArgs: string[];
}

/**
 * sh: `sh -c SCRIPT sh <message before the code> <message after it> <program> <arguments...>`; the arguments are sh's own, never
 * quoted. Ctrl+C sends SIGINT to the terminal's foreground processes, sh and dotnet watch: sh notes it (a trap with a command, which
 * the program does not inherit, unlike an ignored signal) and waits for dotnet watch to end, then closes without the message.
 * The key wait reads one byte with the terminal out of line mode; without a terminal (stdin not a TTY) it ends at once.
 */
export const POSIX_WATCH_SCRIPT = [
    'before=$1; after=$2; shift 2',
    'stopped=',
    'trap \'stopped=1\' INT',
    '"$@"',
    'code=$?',
    'trap - INT',
    'if [ "$code" -ne 0 ] && [ "$code" -ne 130 ] && [ -z "$stopped" ]; then',
    '  printf \'\\n%s%s%s\\n\' "$before" "$code" "$after"',
    '  saved=$(stty -g 2>/dev/null)',
    '  stty -icanon -echo min 1 time 0 2>/dev/null',
    '  dd bs=1 count=1 >/dev/null 2>&1',
    '  [ -n "$saved" ] && stty "$saved" 2>/dev/null',
    'fi',
    'exit "$code"',
].join('\n');

/** Ctrl+C's exit code on Windows (STATUS_CONTROL_C_EXIT, 0xC000013A, as a signed 32-bit number as $LASTEXITCODE has it) */
const WINDOWS_CTRL_C = -1073741510;

/**
 * A PowerShell single-quoted string: nothing in it is expanded, a quote is doubled. PowerShell takes the typographic single quotes
 * (\u2018 \u2019 \u201A \u201B) as `'` too, so they are doubled as well (else a profile name or path could end the string)
 */
const quotePowerShell = (text: string) => `'${text.replace(/['\u2018\u2019\u201A\u201B]/g, quote => quote + quote)}'`;

/**
 * The shell of the terminal that runs `command args` (dotnet watch), per OS. `message` is said after a failed run, {0} the exit code.
 * Windows: PowerShell with the script as `-EncodedCommand` (UTF-16LE base64: no quoting of the command line, which cmd and the
 * Windows argument rules make unsafe for paths and profile names). A native program run by PowerShell keeps the console. Ctrl+C:
 * PowerShell stops the script once the program has ended, and the program's code for it is 0xC000013A.
 */
export function watchShell(platform: NodeJS.Platform, command: string, args: readonly string[], message: string): WatchShell {
    const at = message.indexOf('{0}');
    const before = at < 0 ? `${message} ` : message.slice(0, at);
    const after = at < 0 ? '' : message.slice(at + 3);
    if (platform !== 'win32') {
        return { shellPath: '/bin/sh', shellArgs: ['-c', POSIX_WATCH_SCRIPT, 'sh', before, after, command, ...args] };
    }
    const script = [
        `try { & ${quotePowerShell(command)} @(${args.map(quotePowerShell).join(', ')}); $code = $LASTEXITCODE } catch { Write-Host $_; $code = 1 }`,
        `if ($code -ne 0 -and $code -ne ${WINDOWS_CTRL_C}) {`,
        `  Write-Host ''`,
        // A negative code (the dotnet launcher's 0x8000809B: no SDK for global.json) also in hex, the form people search for
        `  $shown = if ($code -lt 0) { '{0} (0x{1:X8})' -f $code, $code } else { "$code" }`,
        `  Write-Host (${quotePowerShell(before)} + $shown + ${quotePowerShell(after)})`,
        `  [void][Console]::ReadKey($true)`,
        `}`,
        `exit $code`,
    ].join('\n');
    return {
        shellPath: 'powershell.exe',
        shellArgs: ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    };
}
