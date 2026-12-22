// Installs Microsoft's C# extension (and the .NET runtime extension it depends on) into ~/.vscode/extensions, where launch(ws, { csharp: true })
// links it from, with the CLI of the VS Code in CODE_EXECUTABLE (CI: ci-download-vscode.mjs).
//   node ci-install-csharp.mjs              Microsoft's (ms-dotnettools.csharp, from the Marketplace)
//   node ci-install-csharp.mjs pre-release  Microsoft's pre-release (--pre-release) into ~/.vscode-prerelease/extensions, for
//                                           launch(ws, { csharp: 'pre-release' })
//   node ci-install-csharp.mjs open-vsx     the Open VSX one (muhammad-sammy.csharp, its .vsix for this system from open-vsx.org) into
//                                           ~/.vscode-oss/extensions, for launch(ws, { csharp: 'open-vsx' }); the runtime extension it needs comes along
//   node ci-install-csharp.mjs mono-debug   Microsoft's Mono Debug (ms-vscode.mono-debug) into ~/.vscode/extensions, for
//                                           launch(ws, { monoDebug: true }): Microsoft unpublished it from the Marketplace (#60), so the
//                                           pinned 0.16.3 .vsix from open-vsx.org, checked against its SHA-256 (the pin of src/services/debug/monoDebug.ts)
// PW_EXTENSIONS_HOME stands for the home folder (a local run that keeps the download out of it; lib.mjs reads it too).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
    const version = '0.16.3';
    const sha256 = 'a9a6b460583f81f96077bdec636671058ca89fd4b4b07fec3c77a2bcf60deace';
    const url = `https://open-vsx.org/api/ms-vscode/mono-debug/${version}/file/ms-vscode.mono-debug-${version}.vsix`;
    const download = await fetch(url);
    if (!download.ok) throw new Error(`${url}: ${download.status}`);
    const bytes = Buffer.from(await download.arrayBuffer());
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== sha256) throw new Error(`${url}: SHA-256 ${actual}, expected ${sha256}; not installed`);
    const vsix = join(mkdtempSync(join(tmpdir(), 'mono-debug-open-vsx-')), `ms-vscode.mono-debug-${version}.vsix`);
    writeFileSync(vsix, bytes);
    console.log(`ms-vscode.mono-debug ${version} (open-vsx.org, SHA-256 checked)`);
    install(vsix, '.vscode');
} else if (process.argv[2] === 'pre-release') {
    install('ms-dotnettools.csharp', '.vscode-prerelease', '--pre-release');
} else {
    install('ms-dotnettools.csharp', '.vscode');
}
