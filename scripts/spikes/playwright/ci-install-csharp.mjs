// Installs Microsoft's C# extension (and the .NET runtime extension it depends on) into ~/.vscode/extensions, where launch(ws, { csharp: true })
// links it from, with the CLI of the VS Code in CODE_EXECUTABLE (CI: ci-download-vscode.mjs).
//   node ci-install-csharp.mjs            Microsoft's (ms-dotnettools.csharp, from the Marketplace)
//   node ci-install-csharp.mjs open-vsx   the Open VSX one (muhammad-sammy.csharp, its .vsix for this system from open-vsx.org) into
//                                         ~/.vscode-oss/extensions, for launch(ws, { csharp: 'open-vsx' }); the runtime extension it needs comes along
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveCliArgsFromVSCodeExecutablePath } from '@vscode/test-electron';

const [cli] = resolveCliArgsFromVSCodeExecutablePath(process.env.CODE_EXECUTABLE);
const install = (what, dir) => execFileSync(cli, ['--install-extension', what, '--extensions-dir', join(homedir(), dir, 'extensions')],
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
} else {
    install('ms-dotnettools.csharp', '.vscode');
}
