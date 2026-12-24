import { spawn, spawnSync } from 'child_process';
import { POSIX_WATCH_SCRIPT, watchShell } from './watchShell';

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
                'dotnet watch exited with code ', '. Press any key to close the terminal.',
                'dotnet', 'watch', 'run', '--project', '/src/My App/Shop.Web.csproj']);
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

        it('runs the program with its arguments as single-quoted strings (a quote doubled)', () => {
            expect(script).toContain(`& 'dotnet' @('watch', 'run', '--project', 'C:\\src\\Bob''s App\\Shop.Web.csproj', '-property:Platform=x64')`);
        });

        it('typographic single quotes (which PowerShell also ends a quoted string with) are doubled too: a profile name cannot run code', () => {
            // A launch profile named in a cloned repository's launchSettings.json; PowerShell takes \u2018 \u2019 \u201A \u201B as '
            const hostile = watchShell('win32', 'dotnet', ['watch', '--launch-profile', 'x\u2019); calc; (\u2018\u201A\u201B'], 'failed {0}');
            expect(decoded(hostile.shellArgs)).toContain("@('watch', '--launch-profile', 'x\u2019\u2019); calc; (\u2018\u2018\u201A\u201A\u201B\u201B')");
        });

        it('after a non-zero exit other than Ctrl+C (0xC000013A) says the message with the code and waits for a key, then passes the code on', () => {
            expect(script).toContain('$code = $LASTEXITCODE');
            expect(script).toContain('$code -ne 0 -and $code -ne -1073741510');
            expect(script).toContain(`Write-Host ('dotnet watch 已退出，退出代码为 ' + $shown + '。按任意键关闭终端。')`);
            expect(script).toContain('[Console]::ReadKey($true)');
            expect(script.trimEnd().endsWith('exit $code')).toBe(true);
        });

        it('a failure of the dotnet launcher (a negative code such as 0x8000809B, no SDK for global.json) gets the message too', () => {
            // $LASTEXITCODE is a signed Int32 (CI run 50534289010: -2147450725); only 0 and Ctrl+C's code skip the message
            expect(script).toContain('if ($code -ne 0 -and $code -ne -1073741510) {');
            expect(script).toContain('$code -ne 0 -and $code -ne -1073741510');
        });

        it('a negative code is said with its hex form too, as people search for it: -2147450725 (0x8000809B)', () => {
            // .NET formats a negative Int32 in hex as its 32 bits ('{0:X8}' -f -2147450725 is 8000809B); 0 and positive codes stay decimal
            expect(script).toContain(`$shown = if ($code -lt 0) { '{0} (0x{1:X8})' -f $code, $code } else { "$code" }`);
        });

        it('a program that cannot be started: the reason and the message (exit code 1)', () => {
            expect(script).toMatch(/try \{[^}]*& 'dotnet'[^}]*\} catch \{ Write-Host \$_; \$code = 1 \}/);
        });
    });
});
