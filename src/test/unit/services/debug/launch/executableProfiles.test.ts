// launchSettings.json profiles with "commandName": "Executable": F5, Ctrl+F5 and the startup profiles start the profile's executable
// (executablePath, commandLineArgs, workingDirectory, environmentVariables) under the project's debugger, as Visual Studio does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({}), { virtual: true });

import { expandLaunchValue, LaunchInputs, launchConfigurationFor, launchTokens } from '../../../../../services/debug/launch/launchConfiguration';
import { LaunchProfile, profileDescription, readLaunchProfiles } from '../../../../../services/debug/launch/launchProfiles';
import { isExecutableLaunch } from '../../../../../services/debug/launch/launchFiles';

const workspacePath = path.resolve('/ws');
const projectDir = path.join(workspacePath, 'Cli');
const projectPath = path.join(projectDir, 'Cli.csproj');
const targetPath = path.join(projectDir, 'bin', 'Debug', 'net10.0', 'Cli.dll');
const targetDir = path.dirname(targetPath);

const inputs = (profile: LaunchProfile, extra: Partial<LaunchInputs> = {}): LaunchInputs => ({
    projectPath, workspacePath, name: 'Startup', preLaunchTask: 'StartupPreBuild', mode: 'debug', profile,
    framework: 'net10.0', configuration: 'Debug', platform: 'Any CPU', isAppHost: false, aspireLauncher: false, targetPath,
    os: 'linux', console: 'integratedTerminal', ...extra,
});
const executable = (executablePath: string, extra: Partial<LaunchProfile> = {}, workingDirectory?: string): LaunchProfile =>
    ({ name: 'Tool', launchBrowser: false, executable: { path: executablePath, workingDirectory }, ...extra });

describe('reading Executable profiles', () => {
    let dir: string;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'executable-profiles-'));
        fs.mkdirSync(path.join(dir, 'Properties'));
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    it('lists them next to the Project ones, in the file\'s order, with their path and working directory; without executablePath they are left out', () => {
        fs.writeFileSync(path.join(dir, 'Properties', 'launchSettings.json'), JSON.stringify({
            profiles: {
                Cli: { commandName: 'Project', commandLineArgs: '--a' },
                Tool: { commandName: 'Executable', executablePath: '$(TargetDir)Cli', commandLineArgs: 'run --fast', workingDirectory: 'data', environmentVariables: { MARKER: 'x' } },
                Empty: { commandName: 'executable' },
                IIS: { commandName: 'IISExpress' },
            },
        }));
        const profiles = readLaunchProfiles(dir);
        expect(profiles.map(profile => profile.name)).toEqual(['Cli', 'Tool']);
        expect(profiles[0].executable).toBeUndefined();
        expect(profiles[1]).toMatchObject({ commandLineArgs: 'run --fast', environmentVariables: { MARKER: 'x' }, executable: { path: '$(TargetDir)Cli', workingDirectory: 'data' } });
    });
});

describe('the launch of an Executable profile', () => {
    it('starts the executable with its arguments, environment and working directory under the framework\'s debugger, after the build', () => {
        const profile = executable('/opt/tools/runner', { commandLineArgs: 'serve "my file.txt"', environmentVariables: { MARKER: 'x' } }, '/srv/data');
        const decision = launchConfigurationFor(inputs(profile));
        expect(decision.config).toEqual({
            name: 'Startup', type: 'coreclr', request: 'launch', program: path.resolve('/opt/tools/runner'), args: ['serve', 'my file.txt'],
            launchSettingsProfile: 'Tool', cwd: path.resolve('/srv/data'), env: { MARKER: 'x' }, console: 'integratedTerminal', stopAtEntry: false,
            preLaunchTask: 'StartupPreBuild',
        });
        expect(decision).toMatchObject({ framework: 'net10.0', configuration: 'Debug', platform: 'Any CPU', wasmWithoutVsdbg: false });
    });

    it('$(TargetDir) and the other build properties are the project\'s; a relative path is from the project folder; the working directory defaults to the executable\'s folder', () => {
        const { config } = launchConfigurationFor(inputs(executable('$(TargetDir)Cli', { commandLineArgs: '$(TargetPath) --config $(Configuration)' })));
        expect(config.program).toBe(path.join(targetDir, 'Cli'));
        expect(config.args).toEqual([targetPath, '--config', 'Debug']);
        expect(config.cwd).toBe(targetDir);
        expect(launchConfigurationFor(inputs(executable('tools/run.sh', {}, 'data'))).config).toMatchObject({
            program: path.join(projectDir, 'tools', 'run.sh'), cwd: path.join(projectDir, 'data'),
        });
    });

    it('a name without a folder (dotnet) is left to PATH, in the project folder', () => {
        const { config } = launchConfigurationFor(inputs(executable('dotnet', { commandLineArgs: 'exec $(TargetPath)' })));
        expect(config).toMatchObject({ program: 'dotnet', args: ['exec', targetPath], cwd: projectDir });
    });

    it('without environment variables no env is written; Ctrl+F5 (run) is the same configuration', () => {
        const { config } = launchConfigurationFor(inputs(executable('/opt/run'), { mode: 'run' }));
        expect(config).not.toHaveProperty('env');
        expect(config.type).toBe('coreclr');
    });

    it('a .NET Framework project: clr on Windows, mono elsewhere', () => {
        expect(launchConfigurationFor(inputs(executable('C:\\tools\\run.exe'), { framework: 'net48', os: 'win32' })).config.type).toBe('clr');
        const mono = launchConfigurationFor(inputs(executable('/opt/run.exe'), { framework: 'net48', os: 'linux' })).config;
        expect(mono.type).toBe('mono');
        expect(mono).not.toHaveProperty('stopAtEntry');
    });

    it('its configuration is told from a Project profile\'s (whose program is the project\'s .dll)', () => {
        expect(isExecutableLaunch(launchConfigurationFor(inputs(executable('/opt/run'))).config)).toBe(true);
        expect(isExecutableLaunch(launchConfigurationFor(inputs({ name: 'Cli', launchBrowser: false })).config)).toBe(false);
    });
});

describe('the launch profile picker', () => {
    it('shows an Executable profile\'s program as written, $( escaped so the quick pick does not draw $(TargetDir) as an icon; a web profile its URL', () => {
        expect(profileDescription(executable('$(TargetDir)Cli'))).toBe('\\$(TargetDir)Cli');
        expect(profileDescription({ name: 'http', launchBrowser: true, applicationUrl: 'http://localhost:5000' })).toBe('http://localhost:5000');
        expect(profileDescription({ name: 'Cli', launchBrowser: false })).toBe('');
    });
});

describe('Visual Studio\'s replacements in launch profile values', () => {
    const tokens = launchTokens({ projectPath, targetPath, configuration: 'Release', platform: 'x64', framework: 'net10.0' });

    it('MSBuild properties in any case; directories end with a separator, so one written after them is not doubled', () => {
        expect(expandLaunchValue('$(targetdir)app', tokens, {})).toBe(path.join(targetDir, 'app'));
        expect(expandLaunchValue('$(TargetDir)/app', tokens, {})).toBe(path.join(targetDir, 'app').replace(/[\\/]app$/, `${path.sep}app`));
        expect(expandLaunchValue('$(ProjectDir)', tokens, {})).toBe(projectDir + path.sep);
        expect(expandLaunchValue('$(ProjectName)-$(Configuration)-$(Platform)-$(TargetFramework)-$(TargetFileName)-$(TargetName)', tokens, {}))
            .toBe('Cli-Release-x64-net10.0-Cli.dll-Cli');
    });

    it('%NAME% from the environment (any case); unknown properties and variables stay as written', () => {
        expect(expandLaunchValue('%HOME%/bin/%Missing% $(Unknown)', tokens, { home: '/home/me' })).toBe('/home/me/bin/%Missing% $(Unknown)');
    });
});
