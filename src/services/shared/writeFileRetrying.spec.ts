import { writeFileRetrying } from './writeFileRetrying';

const busy = (code: string) => Object.assign(new Error(`${code}: resource busy or locked, open 'Shop.Web.csproj'`), { code });
const noWait = () => Promise.resolve();

describe('writeFileRetrying (Windows: another process reading the file, MSBuild for one, blocks a write for a moment)', () => {
    it.each(['EBUSY', 'EPERM', 'EACCES'])('writes again after %s until the file is free', async code => {
        const attempts: string[] = [];
        let left = 2;
        await writeFileRetrying('a.csproj', 'text', async (file, text) => {
            attempts.push(`${file}:${text}`);
            if (left-- > 0) throw busy(code);
        }, noWait);
        expect(attempts).toEqual(['a.csproj:text', 'a.csproj:text', 'a.csproj:text']);
    });

    it('gives up after a few seconds with the last error', async () => {
        const waits: number[] = [];
        await expect(writeFileRetrying('a.csproj', 'text', async () => { throw busy('EBUSY'); }, async ms => { waits.push(ms); }))
            .rejects.toThrow('EBUSY');
        expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(2000);
        expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(5000);
    });

    it('does not try again for other errors (a missing folder)', async () => {
        let attempts = 0;
        await expect(writeFileRetrying('a.csproj', 'text', async () => { attempts++; throw busy('ENOENT'); }, noWait)).rejects.toThrow('ENOENT');
        expect(attempts).toBe(1);
    });
});
