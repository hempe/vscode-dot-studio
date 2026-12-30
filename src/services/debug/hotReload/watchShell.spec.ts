import { spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { POSIX_WATCH_SCRIPT, quoteWindowsArgument, watchShell } from './watchShell';
import { readWatchEnd } from './watchEnd';

const message = 'dotnet watch exited with code {0}. Press any key to close the terminal.';
const posix = process.platform !== 'win32';
const onPosix = posix ? it : it.skip;

/** Runs the terminal's shell as the terminal would, with a stand-in for dotnet (stdin is empty: the key wait ends at once) */
function run(command: string, args: string[]) {
    const shell = watchShell('linux', command, args, message);
    return spawnSync(shell.shellPath, shell.shellArgs, { encoding: 'utf8', input: '' });
}

/** The PowerShell script inside `-EncodedCommand` */
function decoded(shellArgs: string[]): string {
    return Buffer.from(shellArgs[shellArgs.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
}

describe('watchShell (#66: a failed dotnet watch keeps its terminal and its output)', () => {
    describe('Linux and macOS: sh runs dotnet watch, the terminal stays its console', () => {
        it('runs /bin/sh with the script; message, program and arguments are arguments of sh (no quoting)', () => {
            const shell = watchShell('darwin', 'dotnet', ['watch', 'run', '--project', '/src/My App/Shop.Web.csproj'], message);
            expect(shell.shellPath).toBe('/bin/sh');
            expect(shell.shellArgs).toEqual(['-c', POSIX_WATCH_SCRIPT, 'sh',
                'dotnet watch exited with code ', '. Press any key to close the terminal.', '',
                'dotnet', 'watch', 'run', '--project', '/src/My App/Shop.Web.csproj']);
            // The folder of the run (#152) comes before the program
            expect(watchShell('linux', 'dotnet', ['watch'], message, '/tmp/run 1').shellArgs.slice(3)).toEqual([
                'dotnet watch exited with code ', '. Press any key to close the terminal.', '/tmp/run 1', 'dotnet', 'watch']);
            expect(watchShell('linux', 'dotnet', [], message).shellPath).toBe('/bin/sh');
        });

        onPosix('after a non-zero exit: the output stays, then the message with the exit code; the code is passed on', () => {
            const result = run('sh', ['-c', 'echo "dotnet watch ❌ Something went wrong"; exit 155']);
            expect(result.stdout).toContain('dotnet watch ❌ Something went wrong');
            expect(result.stdout).toContain('\ndotnet watch exited with code 155. Press any key to close the terminal.\n');
            expect(result.status).toBe(155);
        });

        onPosix('a normal end says nothing more', () => {
            const result = run('sh', ['-c', 'echo bye']);
            expect(result.stdout).toBe('bye\n');
            expect(result.status).toBe(0);
        });

        onPosix('an end by SIGINT (exit code 130) is a stop: no message', () => {
            const result = run('sh', ['-c', 'exit 130']);
            expect(result.stdout).toBe('');
            expect(result.status).toBe(130);
        });

        onPosix('Ctrl+C (SIGINT to the terminal\'s processes) waits for dotnet watch to end and then closes, whatever its exit code', async () => {
            // The stand-in ends with code 3 on SIGINT, as dotnet watch may end with its own code after Ctrl+C
            const shell = watchShell('linux', 'sh', ['-c', 'trap "echo stopping; exit 3" INT; echo ready; sleep 10 & wait'], message);
            const child = spawn(shell.shellPath, shell.shellArgs, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
            let stdout = '';
            child.stdout.on('data', data => { stdout += data; });
            await new Promise<void>(resolve => { const timer = setInterval(() => { if (stdout.includes('ready')) { clearInterval(timer); resolve(); } }, 20); });
            // The terminal sends Ctrl+C's SIGINT to its foreground process group: sh and dotnet watch
            process.kill(-child.pid!, 'SIGINT');
            const code = await new Promise<number | null>(resolve => child.on('exit', resolve));
            try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* gone */ }
            expect(stdout).toContain('stopping');
            expect(stdout).not.toContain('exited with code');
            expect(code).toBe(3);
        });

        onPosix('a program that cannot be started: the shell\'s reason and the message', () => {
            const result = run('no-such-program-shinobi', []);
            expect(result.stderr).toContain('no-such-program-shinobi');
            expect(result.stdout).toContain('dotnet watch exited with code 127.');
            expect(result.status).toBe(127);
        });

        onPosix('arguments arrive as they are (spaces, quotes, $, backticks, a message with % and quotes)', () => {
            const args = ['/src/My App/it\'s "x".csproj', '$HOME', '`id`', '-property:Platform=x64', ''];
            const shell = watchShell('linux', 'node', ['-e', 'console.log(JSON.stringify(process.argv.slice(1))); process.exit(2)', ...args],
                '100% "{0}" \'done\'');
            const result = spawnSync(shell.shellPath, shell.shellArgs, { encoding: 'utf8', input: '' });
            expect(JSON.parse(result.stdout.split('\n')[0])).toEqual(args);
            expect(result.stdout).toContain('100% "2" \'done\'');
        });
    });

    describe('Linux and macOS: the folder of the run tells the extension how dotnet watch ended (#152)', () => {
        let runFolder: string;
        beforeEach(() => { runFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-watch-spec-')); });
        afterEach(() => { fs.rmSync(runFolder, { recursive: true, force: true }); });
        const runIn = (command: string, args: string[]) => {
            const shell = watchShell('linux', command, args, message, runFolder);
            return spawnSync(shell.shellPath, shell.shellArgs, { encoding: 'utf8', input: '' });
        };

        onPosix('a failure: stderr is shown and copied, stdout is not copied; the exit code is written before the message', () => {
            const result = runIn('sh', ['-c', 'echo "out line"; echo "dotnet watch ❌ An unexpected error occurred: boom" >&2; exit 1']);
            expect(result.stdout).toContain('out line');
            expect(result.stderr).toContain('dotnet watch ❌ An unexpected error occurred: boom');
            expect(result.stdout).toContain('dotnet watch exited with code 1.');
            expect(result.status).toBe(1);
            expect(readWatchEnd(runFolder)).toEqual({ code: 1, stderr: 'dotnet watch ❌ An unexpected error occurred: boom\n' });
        });

        onPosix('a normal end and an end by SIGINT\'s code 130 write no exit code', () => {
            expect(runIn('sh', ['-c', 'echo bye >&2']).status).toBe(0);
            expect(readWatchEnd(runFolder)).toBeUndefined();
            fs.rmSync(path.join(runFolder, 'stderr.fifo'), { force: true });
            expect(runIn('sh', ['-c', 'exit 130']).status).toBe(130);
            expect(readWatchEnd(runFolder)).toBeUndefined();
        });

        onPosix('Ctrl+C: no exit code, whatever dotnet watch ends with; the copy of stderr survives SIGINT', async () => {
            const shell = watchShell('linux', 'sh', ['-c', 'trap "echo stopping >&2; exit 3" INT; echo ready; sleep 10 & wait'], message, runFolder);
            const child = spawn(shell.shellPath, shell.shellArgs, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
            let stdout = '';
            let stderr = '';
            child.stdout.on('data', data => { stdout += data; });
            child.stderr.on('data', data => { stderr += data; });
            await new Promise<void>(resolve => { const timer = setInterval(() => { if (stdout.includes('ready')) { clearInterval(timer); resolve(); } }, 20); });
            const exited = new Promise<number | null>(resolve => child.on('exit', resolve));
            process.kill(-child.pid!, 'SIGINT');
            const code = await exited;
            // tee ignores SIGINT: what dotnet watch said while it stopped still reaches the terminal. tee (in sh's process group) may
            // pass it on after sh has ended (macOS CI: SIGKILL to the group right after sh's exit ended tee first), so the group is
            // only killed once the line is there or the deadline is up
            const deadline = Date.now() + 5000;
            while (!stderr.includes('stopping') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
            try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* gone */ }
            expect(code).toBe(3);
            expect(stdout).not.toContain('exited with code');
            expect(readWatchEnd(runFolder)).toBeUndefined();
            expect(stderr).toContain('stopping');
        });

        onPosix('a folder the FIFO cannot be made in: dotnet watch runs as it is', () => {
            const shell = watchShell('linux', 'sh', ['-c', 'echo err >&2; exit 4'], message, path.join(runFolder, 'missing'));
            const result = spawnSync(shell.shellPath, shell.shellArgs, { encoding: 'utf8', input: '' });
            expect(result.stderr).toContain('err');
            expect(result.stdout).toContain('dotnet watch exited with code 4.');
            expect(result.status).toBe(4);
        });
    });

    describe('Windows: PowerShell with -EncodedCommand (no quoting of the command line)', () => {
        const projectPath = 'C:\\src\\Bob\'s App\\Shop.Web.csproj';
        const shell = watchShell('win32', 'dotnet', ['watch', 'run', '--project', projectPath, '-property:Platform=x64'],
            'dotnet watch 已退出，退出代码为 {0}。按任意键关闭终端。');
        const script = decoded(shell.shellArgs);

        it('runs powershell.exe without a profile, the script encoded as UTF-16LE base64', () => {
            expect(shell.shellPath).toBe('powershell.exe');
            expect(shell.shellArgs.slice(0, 4)).toEqual(['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass']);
            expect(shell.shellArgs[4]).toBe('-EncodedCommand');
            expect(shell.shellArgs).toHaveLength(6);
            expect(shell.shellArgs[5]).toMatch(/^[A-Za-z0-9+/]+=*$/);
        });

        it('starts the program with .NET\'s Process: its command line quoted for the C runtime, in a single-quoted string (a quote doubled)', () => {
            expect(script).toContain(`$psi.FileName = 'dotnet'`);
            expect(script).toContain(`$psi.Arguments = 'watch run --project "C:\\src\\Bob''s App\\Shop.Web.csproj" -property:Platform=x64'`);
            expect(script).toContain('$psi.UseShellExecute = $false');
            expect(script).toContain('$psi.WorkingDirectory = (Get-Location).ProviderPath');
        });

        it('input and output stay the console\'s (its keys work); only stderr is read, shown and its end kept (#152)', () => {
            expect(script).toContain('$psi.RedirectStandardError = $true');
            expect(script).not.toMatch(/RedirectStandard(Input|Output)/);
            expect(script).toContain('[Console]::Error.Write($chunk)');
            expect(script).toContain('[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false');
            expect(script).toContain('$psi.StandardErrorEncoding = New-Object System.Text.UTF8Encoding $false');
        });

        it('without a folder of the run nothing is written; with one, stderr\'s copy and then the exit code (renamed into place) before the message', () => {
            expect(script).toContain(`$dir = ''`);
            const withFolder = decoded(watchShell('win32', 'dotnet', ['watch'], 'x {0}', 'C:\\Temp\\shinobi-watch-1').shellArgs);
            expect(withFolder).toContain(`$dir = 'C:\\Temp\\shinobi-watch-1'`);
            expect(withFolder).toContain(`[System.IO.File]::WriteAllText((Join-Path $dir 'stderr.txt'), $kept.ToString())`);
            const exitAt = withFolder.indexOf(`[System.IO.File]::Move((Join-Path $dir 'exit.tmp'), (Join-Path $dir 'exit'))`);
            expect(exitAt).toBeGreaterThan(withFolder.indexOf('if ($code -ne 0 -and $code -ne -1073741510) {'));
            expect(exitAt).toBeLessThan(withFolder.indexOf('[Console]::ReadKey($true)'));
        });

        it('Ctrl+C stops the script: its finally waits for the program to end', () => {
            expect(script).toContain('finally { if ($p -and -not $p.HasExited) { [void]$p.WaitForExit(15000) } }');
        });

        it('typographic single quotes (which PowerShell also ends a quoted string with) are doubled too: a profile name cannot run code', () => {
            // A launch profile named in a cloned repository's launchSettings.json; PowerShell takes \u2018 \u2019 \u201A \u201B as '
            const hostile = watchShell('win32', 'dotnet', ['watch', '--launch-profile', 'x\u2019); calc; (\u2018\u201A\u201B'],
                'failed \u2019 {0} \u2018', 'C:\\Temp\\it\u2019s');
            const script = decoded(hostile.shellArgs);
            // The arguments are one command line (the profile quoted for dotnet.exe, it has spaces) in a PowerShell string (#152)
            expect(script).toContain("$psi.Arguments = 'watch --launch-profile \"x\u2019\u2019); calc; (\u2018\u2018\u201A\u201A\u201B\u201B\"'");
            // The folder of the run and the message are PowerShell strings as well
            expect(script).toContain("$dir = 'C:\\Temp\\it\u2019\u2019s'");
            expect(script).toContain("Write-Host ('failed \u2019\u2019 ' + $shown + ' \u2018\u2018')");
        });

        it('after a non-zero exit other than Ctrl+C (0xC000013A) says the message with the code and waits for a key, then passes the code on', () => {
            expect(script).toContain('$code = $p.ExitCode');
            expect(script).toContain('$code -ne 0 -and $code -ne -1073741510');
            expect(script).toContain(`Write-Host ('dotnet watch 已退出，退出代码为 ' + $shown + '。按任意键关闭终端。')`);
            expect(script).toContain('[Console]::ReadKey($true)');
            expect(script.trimEnd().endsWith('exit $code')).toBe(true);
        });

        it('a failure of the dotnet launcher (a negative code such as 0x8000809B, no SDK for global.json) gets the message too', () => {
            // The exit code is a signed Int32 (CI run 50534289010: -2147450725); only 0 and Ctrl+C's code skip the message
            expect(script).toContain('if ($code -ne 0 -and $code -ne -1073741510) {');
            expect(script).toContain('$code -ne 0 -and $code -ne -1073741510');
        });

        it('a negative code is said with its hex form too, as people search for it: -2147450725 (0x8000809B)', () => {
            // .NET formats a negative Int32 in hex as its 32 bits ('{0:X8}' -f -2147450725 is 8000809B); 0 and positive codes stay decimal
            expect(script).toContain(`$shown = if ($code -lt 0) { '{0} (0x{1:X8})' -f $code, $code } else { "$code" }`);
        });

        it('a program that cannot be started: the reason and the message (exit code 1)', () => {
            expect(script).toMatch(/\[System\.Diagnostics\.Process\]::Start\(\$psi\)[\s\S]*\} catch \{ Write-Host \$_; \$code = 1 \}/);
        });
    });

    describe('quoteWindowsArgument: the C runtime\'s rules (CommandLineToArgvW)', () => {
        it.each([
            ['watch', 'watch'],
            ['-property:Platform=x64', '-property:Platform=x64'],
            ['', '""'],
            ['C:\\My App\\a.csproj', '"C:\\My App\\a.csproj"'],
            ['C:\\dir with space\\', '"C:\\dir with space\\\\"'],
            ['say "hi"', '"say \\"hi\\""'],
            ['a\\"b', '"a\\\\\\"b"'],
            ['C:\\no\\space\\', 'C:\\no\\space\\'],
        ])('%j -> %j', (argument, quoted) => {
            expect(quoteWindowsArgument(argument)).toBe(quoted);
        });
    });
});
