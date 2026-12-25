// WPF and Windows Forms projects on Linux and macOS: their restore and build fail with NETSDK1100 until EnableWindowsTargeting is set.
// Which projects need it (from the project file, MSBuild's evaluation, the Error List), the edit that adds it, and the offer.
vi.mock('vscode', () => ({ window: {} }), { virtual: true });

import { describe, expect, it, vi } from "vitest";

import {
    addEnableWindowsTargeting, isWindowsFramework, mayTargetWindows, needsWindowsTargeting, projectOfMessage, projectsInDiagnostics, runsOnlyOnWindows,
} from '../../../../services/project/windowsTargeting';
import { WindowsTargetingDeps, WindowsTargetingOffer } from '../../../../services/project/windowsTargetingOffer';

const WPF = '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>WinExe</OutputType>\n    <TargetFramework>net10.0-windows</TargetFramework>\n    <UseWPF>true</UseWPF>\n  </PropertyGroup>\n\n</Project>\n';
const LIBRARY = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n';

describe('which projects target Windows', () => {
    it('Windows target frameworks: net5.0 and later with -windows, with or without a version', () => {
        expect(isWindowsFramework('net10.0-windows')).toBe(true);
        expect(isWindowsFramework('net8.0-windows10.0.19041.0')).toBe(true);
        expect(isWindowsFramework('NET9.0-Windows')).toBe(true);
        expect(isWindowsFramework('net10.0')).toBe(false);
        expect(isWindowsFramework('net48')).toBe(false);
        expect(isWindowsFramework('net10.0-android')).toBe(false);
    });

    it('a project file that may target Windows: a -windows framework (also among several), UseWPF or UseWindowsForms', () => {
        expect(mayTargetWindows(WPF)).toBe(true);
        expect(mayTargetWindows('<TargetFrameworks>net10.0;net10.0-windows</TargetFrameworks>')).toBe(true);
        expect(mayTargetWindows('<UseWindowsForms>true</UseWindowsForms>')).toBe(true);
        expect(mayTargetWindows(LIBRARY)).toBe(false);
        expect(mayTargetWindows('<UseWPF>false</UseWPF>')).toBe(false);
    });

    it('needs EnableWindowsTargeting: a Windows framework and the property not true (a props file\'s value counts, it is evaluated)', () => {
        expect(needsWindowsTargeting({ TargetFramework: 'net10.0-windows', EnableWindowsTargeting: '' })).toBe(true);
        expect(needsWindowsTargeting({ TargetFramework: '', TargetFrameworks: 'net10.0;net10.0-windows' })).toBe(true);
        expect(needsWindowsTargeting({ TargetFramework: 'net10.0-windows', EnableWindowsTargeting: 'True' })).toBe(false);
        expect(needsWindowsTargeting({ TargetFramework: 'net10.0', EnableWindowsTargeting: '' })).toBe(false);
    });

    it('the project of a NETSDK1100 error, as MSBuild names it at the end (also with the framework after ::)', () => {
        expect(projectOfMessage('To build a project targeting Windows on this operating system, set the EnableWindowsTargeting property to true. [/s/Shop.Wpf/Shop.Wpf.csproj]'))
            .toBe('/s/Shop.Wpf/Shop.Wpf.csproj');
        expect(projectOfMessage('... true. [C:\\s\\App\\App.vbproj::TargetFramework=net10.0-windows]')).toBe('C:\\s\\App\\App.vbproj');
        expect(projectOfMessage('no project here')).toBeUndefined();
    });

    it('the Error List\'s NETSDK1100 errors name their projects, each once; other codes are left out', () => {
        const error = (code: unknown, project: string) => ({ code, message: `To build a project targeting Windows on this operating system, set the EnableWindowsTargeting property to true. [${project}]` });
        expect(projectsInDiagnostics([
            ['/sdk/Microsoft.NET.Sdk.FrameworkReferenceResolution.targets', [error('NETSDK1100', '/s/A/A.csproj'), error({ value: 'NETSDK1100' }, '/s/B/B.csproj')]],
            ['/sdk/other.targets', [error('NETSDK1100', '/s/A/A.csproj'), error('CS0103', '/s/C/C.csproj')]],
        ] as never)).toEqual(['/s/A/A.csproj', '/s/B/B.csproj']);
    });

    it('an app runs only on Windows: the framework F5 runs (the chosen one the project has, else all of them) is a Windows one', () => {
        expect(runsOnlyOnWindows(['net10.0-windows'])).toBe(true);
        expect(runsOnlyOnWindows(['net10.0-windows'], 'net10.0')).toBe(true);
        expect(runsOnlyOnWindows(['net10.0', 'net10.0-windows'])).toBe(false);
        expect(runsOnlyOnWindows(['net10.0', 'net10.0-windows'], 'net10.0-windows')).toBe(true);
        expect(runsOnlyOnWindows(['net10.0'])).toBe(false);
        expect(runsOnlyOnWindows([])).toBe(false);
    });
});

describe('adding EnableWindowsTargeting to the project file', () => {
    it('after the target framework of the first PropertyGroup, indented as its properties; the rest stays', () => {
        expect(addEnableWindowsTargeting(WPF)).toBe(WPF.replace(
            '<TargetFramework>net10.0-windows</TargetFramework>\n',
            '<TargetFramework>net10.0-windows</TargetFramework>\n    <EnableWindowsTargeting>true</EnableWindowsTargeting>\n'));
    });

    it('keeps CRLF line ends, tabs and a byte order mark', () => {
        const crlf = '\uFEFF<Project Sdk="Microsoft.NET.Sdk">\r\n\t<PropertyGroup>\r\n\t\t<TargetFrameworks>net10.0;net10.0-windows</TargetFrameworks>\r\n\t</PropertyGroup>\r\n</Project>\r\n';
        expect(addEnableWindowsTargeting(crlf)).toBe(crlf.replace('</TargetFrameworks>\r\n', '</TargetFrameworks>\r\n\t\t<EnableWindowsTargeting>true</EnableWindowsTargeting>\r\n'));
    });

    it('a group without a target framework: at its end; a conditional group is passed over', () => {
        const text = '<Project>\n  <PropertyGroup Condition="\'$(Configuration)\'==\'Debug\'">\n    <Optimize>false</Optimize>\n  </PropertyGroup>\n  <PropertyGroup>\n    <UseWPF>true</UseWPF>\n  </PropertyGroup>\n</Project>\n';
        expect(addEnableWindowsTargeting(text)).toBe(text.replace('<UseWPF>true</UseWPF>\n', '<UseWPF>true</UseWPF>\n    <EnableWindowsTargeting>true</EnableWindowsTargeting>\n'));
    });

    it('a property set to false becomes true', () => {
        expect(addEnableWindowsTargeting('<Project><PropertyGroup><EnableWindowsTargeting>false</EnableWindowsTargeting></PropertyGroup></Project>'))
            .toBe('<Project><PropertyGroup><EnableWindowsTargeting>true</EnableWindowsTargeting></PropertyGroup></Project>');
    });

    it('a project without a PropertyGroup gets one', () => {
        expect(addEnableWindowsTargeting('<Project Sdk="Microsoft.NET.Sdk">\n  <Import Project="x.props" />\n</Project>\n')).toBe(
            '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <EnableWindowsTargeting>true</EnableWindowsTargeting>\n  </PropertyGroup>\n  <Import Project="x.props" />\n</Project>\n');
    });
});

describe('the offer', () => {
    function setup(platform: NodeJS.Platform = 'linux', answer?: string) {
        const files: Record<string, string> = { '/s/Wpf/Wpf.csproj': WPF, '/s/Forms/Forms.csproj': WPF.replace('UseWPF', 'UseWindowsForms'), '/s/Lib/Lib.csproj': LIBRARY };
        const stored = new Map<string, unknown>();
        const deps: WindowsTargetingDeps & { asked: string[]; infos: string[]; evaluated: string[] } = {
            platform,
            asked: [], infos: [], evaluated: [],
            state: { get: ((key: string, fallback: unknown) => stored.get(key) ?? fallback) as never, update: async (key: string, value: unknown) => { stored.set(key, value); } },
            readFile: async file => files[file],
            writeFile: async (file, text) => { files[file] = text; },
            evaluate: async file => {
                deps.evaluated.push(file);
                return { TargetFramework: /-windows/.test(files[file]) ? 'net10.0-windows' : 'net10.0', EnableWindowsTargeting: /EnableWindowsTargeting>true/.test(files[file]) ? 'true' : '' };
            },
            ask: async (message, ...buttons) => { deps.asked.push(message); expect(buttons).toEqual(['Enable Windows Targeting', 'Not Now', "Don't Ask Again"]); return answer; },
            notify: message => deps.infos.push(message),
            notifyError: message => { throw new Error(message); },
        };
        return { deps, files, offer: new WindowsTargetingOffer(deps) };
    }

    it('names the projects that need it (MSBuild evaluates only those whose file mentions Windows); Enable adds it to each project file', async () => {
        const { deps, files, offer } = setup('linux', 'Enable Windows Targeting');
        await offer.checkProjects(['/s/Wpf/Wpf.csproj', '/s/Lib/Lib.csproj', '/s/Forms/Forms.csproj']);
        expect(deps.evaluated).toEqual(['/s/Wpf/Wpf.csproj', '/s/Forms/Forms.csproj']);
        expect(deps.asked).toEqual([expect.stringMatching(/^Wpf, Forms target Windows: .*their apps still run only on Windows\.$/)]);
        expect(files['/s/Wpf/Wpf.csproj']).toContain('<EnableWindowsTargeting>true</EnableWindowsTargeting>');
        expect(files['/s/Forms/Forms.csproj']).toContain('<EnableWindowsTargeting>true</EnableWindowsTargeting>');
        expect(files['/s/Lib/Lib.csproj']).toBe(LIBRARY);
        expect(deps.infos).toEqual(['EnableWindowsTargeting added to Wpf, Forms. Build or restore again; the app still runs only on Windows.']);
    });

    it('one project: the message for one; asked once per session (a build\'s NETSDK1100 for it asks no more)', async () => {
        const { deps, offer } = setup('linux', 'Not Now');
        await offer.checkProjects(['/s/Wpf/Wpf.csproj']);
        await offer.checkProjects(['/s/Wpf/Wpf.csproj']);
        await offer.diagnosticsChanged([['/sdk/x.targets', [{ code: 'NETSDK1100', message: 'set the EnableWindowsTargeting property to true. [/s/Wpf/Wpf.csproj]' }]]] as never);
        expect(deps.asked).toEqual([expect.stringMatching(/^Wpf targets Windows: .* its app still runs only on Windows\.$/)]);
    });

    it('a build\'s NETSDK1100 asks for the projects it names', async () => {
        const { deps, files, offer } = setup('linux', 'Enable Windows Targeting');
        await offer.diagnosticsChanged([['/sdk/x.targets', [{ code: 'NETSDK1100', message: 'set the EnableWindowsTargeting property to true. [/s/Forms/Forms.csproj]' }]]] as never);
        expect(deps.asked).toHaveLength(1);
        expect(files['/s/Forms/Forms.csproj']).toContain('<EnableWindowsTargeting>true</EnableWindowsTargeting>');
    });

    it('a build\'s NETSDK1100 (the Error List keeps one per place, so it names one project) has MSBuild look at the others too, once', async () => {
        const { deps, files, offer } = setup('linux', 'Not Now');
        // Its framework comes from a props file: the project file does not mention Windows
        files['/s/Props/Props.csproj'] = '<Project Sdk="Microsoft.NET.Sdk"><Import Project="desktop.props" /></Project>';
        const evaluate = deps.evaluate;
        deps.evaluate = async file => file === '/s/Props/Props.csproj' ? (deps.evaluated.push(file), { TargetFramework: 'net10.0-windows' }) : evaluate(file);
        const all = ['/s/Wpf/Wpf.csproj', '/s/Lib/Lib.csproj', '/s/Props/Props.csproj'];
        const netsdk1100 = [['/sdk/x.targets', [{ code: 'NETSDK1100', message: 'set the EnableWindowsTargeting property to true. [/s/Wpf/Wpf.csproj]' }]]] as never;
        await offer.diagnosticsChanged(netsdk1100, all);
        expect(deps.asked).toEqual([expect.stringMatching(/^Wpf, Props target Windows/)]);
        expect(deps.evaluated).toEqual(['/s/Lib/Lib.csproj', '/s/Props/Props.csproj']);
        await offer.diagnosticsChanged(netsdk1100, all);
        expect(deps.evaluated).toHaveLength(2);
        expect(deps.asked).toHaveLength(1);
    });

    it('diagnostics without NETSDK1100 start nothing', async () => {
        const { deps, offer } = setup();
        await offer.diagnosticsChanged([['/s/A.cs', [{ code: 'CS0103', message: 'x' }]]] as never, ['/s/Wpf/Wpf.csproj']);
        expect(deps.evaluated).toEqual([]);
        expect(deps.asked).toEqual([]);
    });

    it('a project that has it (in its file or a props file) is not named', async () => {
        const { deps, files, offer } = setup();
        files['/s/Wpf/Wpf.csproj'] = addEnableWindowsTargeting(WPF);
        await offer.checkProjects(['/s/Wpf/Wpf.csproj']);
        expect(deps.asked).toEqual([]);
    });

    it('Don\'t Ask Again is kept: a new session asks no more for that project', async () => {
        const { deps, offer } = setup('linux', "Don't Ask Again");
        await offer.checkProjects(['/s/Wpf/Wpf.csproj']);
        const again = new WindowsTargetingOffer({ ...deps });
        await again.checkProjects(['/s/Wpf/Wpf.csproj']);
        await again.diagnosticsChanged([['/x', [{ code: 'NETSDK1100', message: 'x [/s/Wpf/Wpf.csproj]' }]]] as never);
        expect(deps.asked).toHaveLength(1);
    });

    it('never on Windows: nothing is read, evaluated or asked', async () => {
        const { deps, offer } = setup('win32');
        await offer.checkProjects(['/s/Wpf/Wpf.csproj']);
        await offer.diagnosticsChanged([['/x', [{ code: 'NETSDK1100', message: 'x [/s/Wpf/Wpf.csproj]' }]]] as never);
        expect(deps.evaluated).toEqual([]);
        expect(deps.asked).toEqual([]);
    });
});
