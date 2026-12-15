import * as fs from 'fs';

/** Errors of a file another process holds open for a moment (Windows: .NET reads a file without letting others write it, MSBuild for one) */
const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES']);
/** About three seconds in all */
const WAITS_MS = [50, 100, 200, 300, 500, 800, 1000];

/** Writes the file, and again a few times while it is busy; the last error when it stays busy (or at once for another error) */
export async function writeFileRetrying(
    file: string,
    text: string,
    write: (file: string, text: string) => Promise<void> = (f, t) => fs.promises.writeFile(f, t, 'utf8'),
    wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<void> {
    for (let attempt = 0; ; attempt++) {
        try {
            await write(file, text);
            return;
        } catch (error) {
            const code = (error as NodeJS.ErrnoException | undefined)?.code;
            if (attempt >= WAITS_MS.length || !code || !BUSY.has(code)) {
                throw error;
            }
            await wait(WAITS_MS[attempt]);
        }
    }
}
