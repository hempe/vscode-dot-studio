// Installs Microsoft's C# extension (and the .NET runtime extension it depends on) into ~/.vscode/extensions, where launch(ws, { csharp: true })
// links it from, with the CLI of the VS Code in CODE_EXECUTABLE (CI: ci-download-vscode.mjs).
//   node ci-install-csharp.mjs              Microsoft's (ms-dotnettools.csharp, from the Marketplace)
//   node ci-install-csharp.mjs pre-release  Microsoft's pre-release (--pre-release) into ~/.vscode-prerelease/extensions, for
//                                           launch(ws, { csharp: 'pre-release' })
//   node ci-install-csharp.mjs open-vsx     the Open VSX one (muhammad-sammy.csharp, its .vsix for this system from open-vsx.org) into
//                                           ~/.vscode-oss/extensions, for launch(ws, { csharp: 'open-vsx' }); the runtime extension it needs comes along
//   node ci-install-csharp.mjs mono-debug   Microsoft's Mono Debug (ms-vscode.mono-debug, from the Marketplace) into ~/.vscode/extensions,
//                                           for launch(ws, { monoDebug: true })
// PW_EXTENSIONS_HOME stands for the home folder (a local run that keeps the download out of it; lib.mjs reads it too).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveCliArgsFromVSCodeExecutablePath } from '@vscode/test-electron';

const [cli] = resolveCliArgsFromVSCodeExecutablePath(process.env.CODE_EXECUTABLE);
const home = process.env.PW_EXTENSIONS_HOME ?? homedir();
const install = (what, dir, ...options) => execFileSync(cli, ['--install-extension', what, ...options, '--extensions-dir', join(home, dir, 'extensions')],
    { stdio: 'inherit', shell: process.platform === 'win32' });

if (process.argv[2] === 'open-vsx') {
    const platform = `${process.platform}-${process.arch}`;
    const meta = await fetch(`https://open-vsx.org/api/muhammad-sammy/csharp/${platform}/latest`).then(r => {
        if (!r.ok) throw new Error(`open-vsx.org: ${r.status}`);
        return r.json();
    });
    const download = await fetch(meta.files.download);
    if (!download.ok) throw new Error(`${meta.files.download}: ${download.status}`);
    const vsix = join(mkdtempSync(join(tmpdir(), 'csharp-open-vsx-')), `muhammad-sammy.csharp-${meta.version}-${platform}.vsix`);
    writeFileSync(vsix, Buffer.from(await download.arrayBuffer()));
    console.log(`muhammad-sammy.csharp ${meta.version} (${platform})`);
    install(vsix, '.vscode-oss');
} else if (process.argv[2] === 'mono-debug') {
    install('ms-vscode.mono-debug', '.vscode');
} else if (process.argv[2] === 'pre-release') {
    install('ms-dotnettools.csharp', '.vscode-prerelease', '--pre-release');
} else {
    install('ms-dotnettools.csharp', '.vscode');
}
