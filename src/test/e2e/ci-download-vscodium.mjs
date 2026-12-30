// Downloads VSCodium (the newest release from GitHub, or VSCODIUM_VERSION) for this system into the temp folder and prints its executable for
// VSCODIUM_EXECUTABLE (check-vscodium.mjs). Linux x64: the tarball, Windows x64: the zip, macOS: the zip of its arch (unpacked with ditto,
// which keeps the app's framework links). A second run reuses the unpacked copy.
//   node ci-download-vscodium.mjs
import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
if (!mac && (process.arch !== 'x64' || !['linux', 'win32'].includes(process.platform))) throw new Error(`no VSCodium download for ${process.platform}-${process.arch} here`);

// The GitHub API allows 60 requests an hour without a token; CI passes GITHUB_TOKEN
const headers = { 'user-agent': 'shinobi-playwright-checks', ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) };
const wanted = process.env.VSCODIUM_VERSION;
const res = await fetch(`https://api.github.com/repos/VSCodium/vscodium/releases/${wanted ? `tags/${wanted}` : 'latest'}`, { headers });
if (!res.ok) throw new Error(`GitHub releases: ${res.status} ${await res.text()}`);
const release = await res.json();
const name = windows ? `VSCodium-win32-x64-${release.tag_name}.zip` : mac ? `VSCodium-darwin-${process.arch}-${release.tag_name}.zip` : `VSCodium-linux-x64-${release.tag_name}.tar.gz`;
const asset = release.assets.find(a => a.name === name);
if (!asset) throw new Error(`release ${release.tag_name} has no ${name}`);

const dir = join(tmpdir(), `vscodium-${release.tag_name}`);
// macOS: the one program in VSCodium.app/Contents/MacOS
const macOS = join(dir, 'VSCodium.app', 'Contents', 'MacOS');
const find = () => mac ? (existsSync(macOS) ? join(macOS, readdirSync(macOS)[0]) : macOS) : join(dir, windows ? 'VSCodium.exe' : 'codium');
if (!existsSync(find()) || find() === macOS) {
    // Unpacked into a fresh folder of its own, renamed into place when complete
    const partial = `${dir}.partial`;
    rmSync(partial, { recursive: true, force: true });
    mkdirSync(partial, { recursive: true });
    const archive = join(tmpdir(), name);
    const download = await fetch(asset.browser_download_url, { headers: { 'user-agent': headers['user-agent'] } });
    if (!download.ok) throw new Error(`${name}: ${download.status}`);
    await pipeline(Readable.fromWeb(download.body), createWriteStream(archive));
    // Windows' own tar (bsdtar since Windows 10) unpacks the zip; Git Bash's GNU tar, first on the PATH in CI, cannot
    const tar = windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    if (mac) execFileSync('ditto', ['-x', '-k', archive, partial], { stdio: 'inherit' });
    else execFileSync(tar, ['-xf', archive, '-C', partial], { stdio: 'inherit' });
    rmSync(archive, { force: true });
    renameSync(partial, dir);
}
console.log(find());
