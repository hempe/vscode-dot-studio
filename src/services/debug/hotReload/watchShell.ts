// What runs in the terminal of "Start with dotnet watch (Hot Reload)" (no vscode imports, tested on its own).
//
// A terminal that runs dotnet directly (`shellPath: 'dotnet'`) is closed by VS Code when dotnet exits with an error, and its output
// with it, so the reason why dotnet watch ended was gone (#66). A small shell script of the system runs dotnet watch instead: dotnet
// watch keeps the terminal as its console (its keys work: Ctrl+R restarts the app, which it ignores with redirected input), and after a
// non-zero exit the script says the exit code under the output and waits for a key, as a task's terminal does. A normal end and
// Ctrl+C end it at once. The terminal's name and icon come from createTerminal, whatever runs in it.
//
// The extension learns how dotnet watch ended through a folder of the run (#152): dotnet watch's error output (stderr) is shown in
// the terminal and copied to `stderr.txt` there, and after a non-zero exit that is not a stop the script writes the exit code to
// `exit` (written under another name, then renamed: the file is whole once it is there) before the key wait. dotnet watch's own
// errors ("dotnet watch ❌ An unexpected error occurred: ...") go to stderr, so the cause of a crash is in the copy. Standard input
// and output stay the terminal's.
//
// Tried before and dropped (#66): a pseudoterminal (redirected input: no Ctrl+R), VS Code's executable as Node (on Windows a GUI
// program without a console in the terminal), a task (the tab reads "... Task", no icon).

import { WATCH_EXIT_FILE, WATCH_STDERR_FILE } from './watchEnd';

export interface WatchShell {
    readonly shellPath: string;
    readonly shellArgs: string[];
}


/**
 * sh: `sh -c SCRIPT sh <message before the code> <message after it> <folder of the run> <program> <arguments...>`; the arguments are
 * sh's own, never quoted. Ctrl+C sends SIGINT to the terminal's foreground processes, sh and dotnet watch: sh notes it (a trap with a
 * command, which the program does not inherit, unlike an ignored signal) and waits for dotnet watch to end, then closes without the
 * message and without the `exit` file. The program's stderr goes through a FIFO to `tee` (started in the background, so it ignores
 * SIGINT; `-i` says so too), which shows it on the terminal's stderr and copies it. Without a folder (empty) or when the FIFO cannot
 * be made, the program runs as it is. The key wait reads one byte with the terminal out of line mode; without a terminal (stdin not a
 * TTY) it ends at once.
 */
export const POSIX_WATCH_SCRIPT = [
    'before=$1; after=$2; dir=$3; shift 3',
    'stopped=',
    'trap \'stopped=1\' INT',
    'if [ -n "$dir" ] && mkfifo "$dir/stderr.fifo" 2>/dev/null; then',
    `  tee -i "$dir/${WATCH_STDERR_FILE}" < "$dir/stderr.fifo" >&2 &`,
    '  "$@" 2> "$dir/stderr.fifo"',
    '  code=$?',
    'else',
    '  "$@"',
    '  code=$?',
    'fi',
    'trap - INT',
    'if [ "$code" -ne 0 ] && [ "$code" -ne 130 ] && [ -z "$stopped" ]; then',
    `  [ -n "$dir" ] && printf '%s' "$code" > "$dir/exit.tmp" && mv -f "$dir/exit.tmp" "$dir/${WATCH_EXIT_FILE}"`,
    '  printf \'\\n%s%s%s\\n\' "$before" "$code" "$after"',
    '  saved=$(stty -g 2>/dev/null)',
    '  stty -icanon -echo min 1 time 0 2>/dev/null',
    '  dd bs=1 count=1 >/dev/null 2>&1',
    '  [ -n "$saved" ] && stty "$saved" 2>/dev/null',
    'fi',
    'exit "$code"',
].join('\n');

/** Ctrl+C's exit code on Windows (STATUS_CONTROL_C_EXIT, 0xC000013A, as a signed 32-bit number as an exit code is read) */
const WINDOWS_CTRL_C = -1073741510;

/** How much of the error output the Windows script keeps for the extension (its end: a crash is the last thing said) */
const WINDOWS_STDERR_KEPT = 65536;

/**
 * A PowerShell single-quoted string: nothing in it is expanded, a quote is doubled. PowerShell takes the typographic single quotes
 * (\u2018 \u2019 \u201A \u201B) as `'` too, so they are doubled as well (else a profile name or path could end the string)
 */
const quotePowerShell = (text: string) => `'${text.replace(/['\u2018\u2019\u201A\u201B]/g, quote => quote + quote)}'`;

/**
 * One argument of a Windows command line, as programs built with the C runtime (dotnet.exe) split it again (CommandLineToArgvW's
 * rules): plain when it has no space, tab, newline or quote, else in quotes, with the backslashes before a quote and before the closing
 * quote doubled and the quote escaped.
 */
export function quoteWindowsArgument(argument: string): string {
    if (argument !== '' && !/[ \t\n\v"]/.test(argument)) {
        return argument;
    }
    let quoted = '"';
    let backslashes = 0;
    for (const char of argument) {
        if (char === '\\') {
            backslashes++;
            continue;
        }
        quoted += char === '"' ? `${'\\'.repeat(backslashes * 2 + 1)}"` : `${'\\'.repeat(backslashes)}${char}`;
        backslashes = 0;
    }
    return `${quoted}${'\\'.repeat(backslashes * 2)}"`;
}

/**
 * The shell of the terminal that runs `command args` (dotnet watch), per OS. `message` is said after a failed run, {0} the exit code.
 * `runFolder` is the folder of the run (it exists) where the exit code and the copy of stderr go; empty: none.
 *
 * Windows: PowerShell with the script as `-EncodedCommand` (UTF-16LE base64: no quoting of PowerShell's command line). The script
 * starts the program with .NET's Process, its arguments quoted by `quoteWindowsArgument`: standard input and output are the
 * console's (inherited handles, so its keys work), stderr is read in chunks, written to the console and its end kept. Windows
 * PowerShell 5.1's own redirection (`2>`, `2>&1 |`) would turn every line into an error record or take the console from the
 * program's output. The console's output code page is set to UTF-8 so the program writes its stderr in UTF-8. Ctrl+C reaches the
 * program (same console); PowerShell stops the script, whose `finally` waits for the program to end: no message, no `exit` file.
 * When the program ends with Ctrl+C's code 0xC000013A it is a stop as well.
 */
export function watchShell(platform: NodeJS.Platform, command: string, args: readonly string[], message: string, runFolder = ''): WatchShell {
    const at = message.indexOf('{0}');
    const before = at < 0 ? `${message} ` : message.slice(0, at);
    const after = at < 0 ? '' : message.slice(at + 3);
    if (platform !== 'win32') {
        return { shellPath: '/bin/sh', shellArgs: ['-c', POSIX_WATCH_SCRIPT, 'sh', before, after, runFolder, command, ...args] };
    }
    const script = [
        `$dir = ${quotePowerShell(runFolder)}`,
        '$p = $null',
        'try {',
        '  [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false',
        '  $psi = New-Object System.Diagnostics.ProcessStartInfo',
        `  $psi.FileName = ${quotePowerShell(command)}`,
        `  $psi.Arguments = ${quotePowerShell(args.map(quoteWindowsArgument).join(' '))}`,
        '  $psi.UseShellExecute = $false',
        '  $psi.RedirectStandardError = $true',
        '  $psi.StandardErrorEncoding = New-Object System.Text.UTF8Encoding $false',
        '  $psi.WorkingDirectory = (Get-Location).ProviderPath',
        '  $p = [System.Diagnostics.Process]::Start($psi)',
        '  $kept = New-Object System.Text.StringBuilder',
        '  $buffer = New-Object char[] 4096',
        '  $read = $p.StandardError.ReadAsync($buffer, 0, $buffer.Length)',
        '  $ended = $null',
        // The read ends when every holder of stderr has ended; a process the program left behind may still hold it: 2 s after the program
        '  while ($true) {',
        '    if ($read.Wait(200)) {',
        '      $n = $read.Result',
        '      if ($n -le 0) { break }',
        '      $chunk = [string]::new($buffer, 0, $n)',
        '      [Console]::Error.Write($chunk)',
        '      [void]$kept.Append($chunk)',
        `      if ($kept.Length -gt ${WINDOWS_STDERR_KEPT}) { [void]$kept.Remove(0, $kept.Length - ${WINDOWS_STDERR_KEPT}) }`,
        '      $read = $p.StandardError.ReadAsync($buffer, 0, $buffer.Length)',
        '    } elseif ($p.HasExited) {',
        '      if ($null -eq $ended) { $ended = [DateTime]::UtcNow } elseif (([DateTime]::UtcNow - $ended).TotalSeconds -gt 2) { break }',
        '    }',
        '  }',
        '  $p.WaitForExit()',
        '  $code = $p.ExitCode',
        `  if ($dir) { [System.IO.File]::WriteAllText((Join-Path $dir ${quotePowerShell(WATCH_STDERR_FILE)}), $kept.ToString()) }`,
        '} catch { Write-Host $_; $code = 1 } finally { if ($p -and -not $p.HasExited) { [void]$p.WaitForExit(15000) } }',
        `if ($code -ne 0 -and $code -ne ${WINDOWS_CTRL_C}) {`,
        '  if ($dir) {',
        `    [System.IO.File]::WriteAllText((Join-Path $dir 'exit.tmp'), "$code")`,
        `    [System.IO.File]::Move((Join-Path $dir 'exit.tmp'), (Join-Path $dir ${quotePowerShell(WATCH_EXIT_FILE)}))`,
        '  }',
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
