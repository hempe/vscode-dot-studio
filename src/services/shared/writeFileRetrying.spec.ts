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

describe('project files are written through writeFileRetrying', () => {
    // The C# server reads a project file again right after each change (its reload); a plain write in that moment failed with EBUSY on
    // Windows (Exclude From Project 3.5 s after Include, 2.16 in Windows run 51969586898). Every asynchronous write of a project file retries.
    const fs = require('fs') as typeof import('fs');
    const path = require('path') as typeof import('path');
    const root = path.join(__dirname, '..', '..');
    const sources = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === 'test' ? [] : sources(full);
        return /\.tsx?$/.test(entry.name) && !/\.(spec|test)\.tsx?$/.test(entry.name) ? [full] : [];
    });

    it('has no fs.promises.writeFile of a project file', () => {
        const plain = /fs\.promises\.writeFile\(\s*(?:this\.)?(?:\w+\.)?(?:projectPath|project|csproj|projectFile)\s*,/;
        const found = sources(root).flatMap(file => fs.readFileSync(file, 'utf8').split('\n')
            .map((line, index) => plain.test(line) ? `${path.relative(root, file)}:${index + 1}: ${line.trim()}` : undefined)
            .filter((line): line is string => !!line));
        expect(found).toEqual([]);
    });
});
