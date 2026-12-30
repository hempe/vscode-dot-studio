// VS Code's main IPC socket: on macOS (and on Linux without XDG_RUNTIME_DIR) VS Code puts it into the --user-data-dir, as
// `<dir>/<version cut to 4>-main.sock` (createStaticIPCHandle in src/vs/base/parts/ipc/node/ipc.net.ts). A Unix socket path has room
// for 103 characters on macOS (104 with the NUL) and 107 on Linux; a longer one and VS Code quits before its first window, which
// Playwright reports only as "firstWindow: Target page, context or browser has been closed" (run 51822024436: the profile template's
// folder, shinobi-pw-template-XXXXXX in macOS's long temp folder, made it 106).
// a Unix socket path (macOS, Linux): always with /, also when the unit test runs on Windows
import { posix } from 'node:path';

/** The main socket's path VS Code uses in the profile folder (`version` unknown: four characters, as 1.15 or 2.00 are) */
export function mainSocketPath(userDataDir, version = '0.00') {
    return posix.join(userDataDir, `${version.substring(0, 4)}-main.sock`);
}

/** Throws when VS Code would put its main socket into `userDataDir` and that path is too long for the system */
export function checkIpcHandleLength(userDataDir, { platform = process.platform, version, xdgRuntimeDir = process.env.XDG_RUNTIME_DIR } = {}) {
    if (platform === 'win32') return;
    if (platform !== 'darwin' && xdgRuntimeDir) return;
    const limit = platform === 'darwin' ? 103 : 107;
    const socket = mainSocketPath(userDataDir, version);
    if (socket.length > limit) {
        throw new Error(`VS Code's IPC socket ${socket} would be ${socket.length} characters, more than the ${limit} ${platform} allows: `
            + 'VS Code would quit before its first window. Use a shorter work folder name');
    }
}
