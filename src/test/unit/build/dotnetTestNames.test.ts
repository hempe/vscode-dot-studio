// Tests that need the dotnet CLI or MSBuild are recognisable, so `npm run test:fast` can leave them out
// (src/test/unit/testSupport/dotnet.ts): whole files are named *.dotnet.test.ts / *.msbuild.test.ts, single tests in
// other files use withDotnet / describeWithDotnet
import * as fs from 'fs';
import * as path from 'path';

const src = path.join(__dirname, '../../..');
const named = /\.(msbuild|dotnet)\.test\.tsx?$/;
const testFile = /\.(test|spec)\.tsx?$/;
// `spawnSync('dotnet', ...)`, `execFileSync("dotnet", ...)` and the like
const startsDotnet = new RegExp(String.raw`\b(spawn|spawnSync|exec|execSync|execFile|execFileSync)\(\s*['"]dotnet['"]`);

function testFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === 'node_modules' || full === path.join(src, 'test', 'e2e') ? [] : testFiles(full);
        return testFile.test(entry.name) ? [full] : [];
    });
}

describe('tests that need dotnet', () => {
    const files = testFiles(src).filter(file => !named.test(file) && file !== __filename);

    it('finds the test files', () => {
        expect(files.length).toBeGreaterThan(100);
    });

    it('start dotnet only in *.dotnet/*.msbuild test files or with withDotnet from testSupport/dotnet', () => {
        const offenders = files
            .filter(file => startsDotnet.test(fs.readFileSync(file, 'utf8')))
            .filter(file => !/testSupport\/dotnet'/.test(fs.readFileSync(file, 'utf8')))
            .map(file => path.relative(src, file).split(path.sep).join('/'));
        expect(offenders).toEqual([]);
    });

    it('do not probe for dotnet on their own (the probe in testSupport/dotnet knows the fast run)', () => {
        const probe = /['"]dotnet['"],\s*\[\s*['"]--version['"]/;
        const offenders = files
            .filter(file => probe.test(fs.readFileSync(file, 'utf8')))
            .map(file => path.relative(src, file).split(path.sep).join('/'));
        expect(offenders).toEqual([]);
    });
});
