import * as fs from 'fs';
import * as path from 'path';

/**
 * A Chromium-based browser for debugging Blazor WebAssembly. The C# extension's `blazorwasm` debug type starts the browser through
 * VS Code's JavaScript debugger and attaches to the app's .NET code through the debugging proxy, which speaks the Chrome DevTools
 * protocol: any Chromium-based browser works (Brave checked 2026-12-17 with Microsoft's C# extension 11.10.7). Edge and Chrome the
 * C# extension finds by itself (`browser`); the others are passed as the JavaScript debugger's `runtimeExecutable`.
 */
export interface ChromiumBrowser {
    readonly name: string;
    /** `edge` and `chrome` are the C# extension's `browser` values; `other` is started through `runtimeExecutable` */
    readonly kind: 'edge' | 'chrome' | 'other';
    readonly path: string;
}

export type FileCheck = (file: string) => boolean;

interface Candidate {
    readonly name: string;
    readonly kind: ChromiumBrowser['kind'];
    readonly paths: string[];
}

/** Visual Studio's order: Edge, Chrome, then the other Chromium-based browsers */
const BROWSERS: ReadonlyArray<{
    name: string;
    kind: ChromiumBrowser['kind'];
    /** Executable names looked up in PATH (Linux) */
    linux: string[];
    /** Below Program Files, Program Files (x86) and the user's local application data */
    windows: string[];
    /** The application's name in /Applications */
    mac: string;
}> = [
    { name: 'Edge', kind: 'edge', linux: ['microsoft-edge', 'microsoft-edge-stable'], windows: ['Microsoft\\Edge\\Application\\msedge.exe'], mac: 'Microsoft Edge' },
    { name: 'Chrome', kind: 'chrome', linux: ['google-chrome', 'google-chrome-stable'], windows: ['Google\\Chrome\\Application\\chrome.exe'], mac: 'Google Chrome' },
    { name: 'Chromium', kind: 'other', linux: ['chromium', 'chromium-browser'], windows: ['Chromium\\Application\\chrome.exe'], mac: 'Chromium' },
    { name: 'Brave', kind: 'other', linux: ['brave', 'brave-browser'], windows: ['BraveSoftware\\Brave-Browser\\Application\\brave.exe'], mac: 'Brave Browser' },
    { name: 'Vivaldi', kind: 'other', linux: ['vivaldi', 'vivaldi-stable'], windows: ['Vivaldi\\Application\\vivaldi.exe'], mac: 'Vivaldi' },
    { name: 'Opera', kind: 'other', linux: ['opera'], windows: ['Opera\\opera.exe', 'Programs\\Opera\\opera.exe'], mac: 'Opera' },
];

/** Where each browser can be, in the order they are looked for */
export function browserCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Candidate[] {
    if (platform === 'win32') {
        const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter((root): root is string => !!root);
        return BROWSERS.map(({ name, kind, windows }) => ({ name, kind, paths: roots.flatMap(root => windows.map(file => path.win32.join(root, file))) }));
    }
    if (platform === 'darwin') {
        return BROWSERS.map(({ name, kind, mac }) => ({ name, kind, paths: [`/Applications/${mac}.app/Contents/MacOS/${mac}`] }));
    }
    const folders = (env.PATH ?? '').split(path.posix.delimiter).filter(Boolean);
    return BROWSERS.map(({ name, kind, linux }) => ({ name, kind, paths: folders.flatMap(folder => linux.map(file => path.posix.join(folder, file))) }));
}

const isFile: FileCheck = file => {
    try {
        return fs.statSync(file).isFile();
    } catch {
        return false;
    }
};

/** The first Chromium-based browser installed (Edge, Chrome, Chromium, Brave, Vivaldi, Opera); undefined when there is none */
export function findChromiumBrowser(
    { platform = process.platform, env = process.env, exists = isFile }: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; exists?: FileCheck } = {}
): ChromiumBrowser | undefined {
    for (const { name, kind, paths } of browserCandidates(platform, env)) {
        const found = paths.find(exists);
        if (found) {
            return { name, kind, path: found };
        }
    }
    return undefined;
}
