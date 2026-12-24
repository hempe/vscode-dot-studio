// Downloads Positron (Posit's editor built on Code - OSS; extensions from Open VSX through Posit's mirror, no account needed) for Linux x64
// into the temp folder and prints its executable, for check-vscodium.mjs: VSCODIUM_EXECUTABLE=<it> runs that check in Positron.
//   node ci-download-positron.mjs
// Its GitHub releases carry no builds; posit.co's download page names the .deb, whose data archive is unpacked (nothing is installed, no
// root). A second run reuses the unpacked copy.
import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error(`only Linux x64 here, not ${process.platform}-${process.arch}`);

const page = await fetch('https://positron.posit.co/download.html', { headers: { 'user-agent': 'shinobi-playwright-checks' } });
if (!page.ok) throw new Error(`positron.posit.co: ${page.status}`);
const url = (await page.text()).match(/https:\/\/cdn\.posit\.co\/positron\/releases\/deb\/x86_64\/Positron-([\w.-]+)-x64\.deb/);
if (!url) throw new Error('no Linux x64 .deb on positron.posit.co/download.html');

const dir = join(tmpdir(), `positron-${url[1]}`);
const executable = join(dir, 'usr/share/positron/positron');
if (!existsSync(executable)) {
    // Unpacked into a fresh folder of its own, renamed into place when complete
    const partial = `${dir}.partial`;
    rmSync(partial, { recursive: true, force: true });
    mkdirSync(partial, { recursive: true });
    const deb = join(partial, 'positron.deb');
    const download = await fetch(url[0], { headers: { 'user-agent': 'shinobi-playwright-checks' } });
    if (!download.ok) throw new Error(`${url[0]}: ${download.status}`);
    await pipeline(Readable.fromWeb(download.body), createWriteStream(deb));
    // A .deb is an ar archive; bsdtar reads it and the data.tar.* in it
    const data = execFileSync('bsdtar', ['-tf', deb], { encoding: 'utf8' }).split('\n').find(name => /^data\.tar/.test(name));
    if (!data) throw new Error('no data.tar in the .deb');
    execFileSync('bsdtar', ['-xf', deb, '-C', partial, data], { stdio: 'inherit' });
    execFileSync('bsdtar', ['-xf', join(partial, data), '-C', partial], { stdio: 'inherit' });
    rmSync(deb, { force: true });
    rmSync(join(partial, data), { force: true });
    renameSync(partial, dir);
}
console.log(executable);
