// The folder of a check's own browser stand-in (an xdg-open that records the URL the browser would get), which launch() (lib/launch.mjs) puts in front
// of its catch-all stand-in. No Playwright here, so the unit tests can load it (src/test/unit/e2e/browserStandIn.test.ts).
import { existsSync } from 'node:fs';
// POSIX paths: the stand-ins are for Linux only (launch() uses them there; PATH is split at ':')
import { posix } from 'node:path';

const { dirname, isAbsolute, join } = posix;

/**
 * BROWSER's folder when BROWSER names a stand-in file (the side tour S-startup-profiles sets it), else the first PATH folder when it has an
 * xdg-open (check-aspire, check-blazor-wasm-debug), else undefined. A BROWSER that is a command name (`BROWSER=true` in a shell that
 * keeps `dotnet run` away from the desktop's browser) is not a stand-in: its folder "." took the place of the check's (#183).
 */
export function checkStandInFolder({ browser = process.env.BROWSER, path = process.env.PATH ?? '', exists = existsSync } = {}) {
    if (browser && isAbsolute(browser) && exists(browser)) return dirname(browser);
    const first = path.split(':')[0];
    return first && exists(join(first, 'xdg-open')) ? first : undefined;
}
