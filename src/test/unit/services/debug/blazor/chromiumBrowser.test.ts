import * as path from 'path';
import { browserCandidates, findChromiumBrowser, FileCheck } from '../../../../../services/debug/blazor/chromiumBrowser';

/** A file system with exactly these files */
const files = (...paths: string[]): FileCheck => file => paths.includes(file);

describe('findChromiumBrowser', () => {
    const linux = { platform: 'linux' as const, env: { PATH: '/usr/local/bin:/usr/bin' } };

    it('finds the browsers in Visual Studio\'s order: Edge, Chrome, then Chromium, Brave, Vivaldi, Opera', () => {
        const all = ['/usr/bin/opera', '/usr/bin/vivaldi', '/usr/bin/brave', '/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge'];
        expect(findChromiumBrowser({ ...linux, exists: files(...all) })).toEqual({ name: 'Edge', kind: 'edge', path: '/usr/bin/microsoft-edge' });
        expect(findChromiumBrowser({ ...linux, exists: files(...all.slice(0, 5)) })).toEqual({ name: 'Chrome', kind: 'chrome', path: '/usr/bin/google-chrome' });
        expect(findChromiumBrowser({ ...linux, exists: files(...all.slice(0, 4)) })).toEqual({ name: 'Chromium', kind: 'other', path: '/usr/bin/chromium' });
        expect(findChromiumBrowser({ ...linux, exists: files(...all.slice(0, 3)) })).toEqual({ name: 'Brave', kind: 'other', path: '/usr/bin/brave' });
        expect(findChromiumBrowser({ ...linux, exists: files(...all.slice(0, 2)) })).toEqual({ name: 'Vivaldi', kind: 'other', path: '/usr/bin/vivaldi' });
        expect(findChromiumBrowser({ ...linux, exists: files(all[0]) })).toEqual({ name: 'Opera', kind: 'other', path: '/usr/bin/opera' });
    });

    it('is undefined without any of them (Firefox does not count)', () => {
        expect(findChromiumBrowser({ ...linux, exists: files('/usr/bin/firefox') })).toBeUndefined();
    });

    it('looks through PATH on Linux, the first folder first, and knows the packages\' other names', () => {
        expect(findChromiumBrowser({ ...linux, exists: files('/usr/bin/brave', '/usr/local/bin/brave-browser') })?.path).toBe('/usr/local/bin/brave-browser');
        expect(findChromiumBrowser({ ...linux, exists: files('/usr/bin/google-chrome-stable') })?.name).toBe('Chrome');
        expect(findChromiumBrowser({ ...linux, exists: files('/usr/bin/chromium-browser') })?.name).toBe('Chromium');
        expect(findChromiumBrowser({ ...linux, exists: files('/usr/bin/microsoft-edge-stable') })?.name).toBe('Edge');
    });

    it('finds the Windows installs under Program Files and the user\'s local application data', () => {
        const env = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' };
        const win = (file: string) => findChromiumBrowser({ platform: 'win32', env, exists: files(file) });
        expect(win(path.win32.join(env['ProgramFiles(x86)'], 'Microsoft\\Edge\\Application\\msedge.exe'))?.name).toBe('Edge');
        expect(win(path.win32.join(env.ProgramFiles, 'Google\\Chrome\\Application\\chrome.exe'))?.name).toBe('Chrome');
        expect(win(path.win32.join(env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe'))?.name).toBe('Chrome');
        expect(win(path.win32.join(env.LOCALAPPDATA, 'Chromium\\Application\\chrome.exe'))?.name).toBe('Chromium');
        expect(win(path.win32.join(env.ProgramFiles, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'))?.name).toBe('Brave');
        expect(win(path.win32.join(env.LOCALAPPDATA, 'Vivaldi\\Application\\vivaldi.exe'))?.name).toBe('Vivaldi');
        expect(win(path.win32.join(env.LOCALAPPDATA, 'Programs\\Opera\\opera.exe'))?.name).toBe('Opera');
    });

    it('finds the macOS apps in /Applications', () => {
        const mac = (file: string) => findChromiumBrowser({ platform: 'darwin', env: {}, exists: files(file) });
        expect(mac('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')?.name).toBe('Edge');
        expect(mac('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')?.name).toBe('Chrome');
        expect(mac('/Applications/Brave Browser.app/Contents/MacOS/Brave Browser')?.name).toBe('Brave');
    });

    it('skips a Windows folder whose variable is not set', () => {
        const candidates = browserCandidates('win32', { LOCALAPPDATA: 'C:\\L' });
        expect(candidates.flatMap(candidate => candidate.paths).every(file => file.startsWith('C:\\L'))).toBe(true);
    });
});
