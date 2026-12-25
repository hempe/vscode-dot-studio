import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { queryProperties } from '../../../../../services/project/properties/msbuildProperties';

const hasDotnet = (() => { try { execFileSync('dotnet', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const maybe = hasDotnet ? it : it.skip;

describe('queryProperties with the real MSBuild', () => {
    let dir: string;
    beforeAll(() => {
        // The real long path: on Windows os.tmpdir() can be an 8.3 short name (RUNNER~1), MSBuild reports the long one
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'props-')));
        fs.writeFileSync(path.join(dir, 'Directory.Build.props'), '<Project><PropertyGroup><Nullable>enable</Nullable></PropertyGroup></Project>');
        fs.mkdirSync(path.join(dir, 'App'));
        fs.writeFileSync(path.join(dir, 'App', 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>');
    });
    afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    maybe('reports the inherited value and the props file MSBuild imported', async () => {
        const values = await queryProperties(path.join(dir, 'App', 'App.csproj'), { configuration: 'Debug' });
        expect(values?.Nullable).toBe('enable');
        expect(path.normalize(values!.DirectoryBuildPropsPath)).toBe(path.join(dir, 'Directory.Build.props'));
        expect(values?.TargetFramework).toBe('net8.0');
    }, 60_000);
});
