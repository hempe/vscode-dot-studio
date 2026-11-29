import { findOrigins, nearestBuildProps } from './propertyOrigins';
import * as path from 'path';

const root = path.resolve('/repo');
const files: Record<string, string> = {
    [path.join(root, 'Directory.Build.props')]: `<Project>\n  <PropertyGroup>\n    <Nullable>enable</Nullable>\n    <LangVersion Condition="'$(X)' == 'y'">preview</LangVersion>\n  </PropertyGroup>\n  <Import Project="build/common.props" />\n</Project>\n`,
    [path.join(root, 'build', 'common.props')]: `<Project>\n  <PropertyGroup>\n    <Authors>Contoso</Authors>\n    <Nullable>warnings</Nullable>\n  </PropertyGroup>\n</Project>\n`,
    [path.join(root, 'Directory.Build.targets')]: `<Project>\n  <PropertyGroup>\n    <TreatWarningsAsErrors>true</TreatWarningsAsErrors>\n  </PropertyGroup>\n</Project>\n`,
};
const read = (file: string) => files[path.normalize(file)];
const exists = (file: string) => files[path.normalize(file)] !== undefined;

describe('findOrigins', () => {
    const chains = {
        props: path.join(root, 'Directory.Build.props'),
        targets: path.join(root, 'Directory.Build.targets'),
    };

    it('finds the last unconditional definition before the project, through imports', () => {
        // common.props is imported after Nullable is set in Directory.Build.props, so its value wins
        const origins = findOrigins('Nullable', chains, read);
        expect(origins.imported).toEqual({ file: path.join(root, 'build', 'common.props'), line: 3, value: 'warnings', conditional: false });
    });

    it('lets a definition after the Import win over the imported file (MSBuild reads the import where the element is)', () => {
        const above = path.join(root, 'above', 'Directory.Build.props');
        const files: Record<string, string> = {
            [above]: `<Project>\n  <Import Project="../build/common.props" />\n  <PropertyGroup>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n`,
            [path.join(root, 'build', 'common.props')]: read(path.join(root, 'build', 'common.props'))!,
        };
        const origins = findOrigins('Nullable', { props: above }, file => files[path.normalize(file)]);
        expect(origins.imported).toEqual({ file: above, line: 3, value: 'enable', conditional: false });
        // The imported file's other definitions still count
        expect(findOrigins('Authors', { props: above }, file => files[path.normalize(file)]).imported).toMatchObject({ value: 'Contoso' });
    });

    it('survives files that import each other', () => {
        const a = path.join(root, 'cycle', 'a.props');
        const b = path.join(root, 'cycle', 'b.props');
        const files: Record<string, string> = {
            [a]: `<Project>\n  <Import Project="b.props" />\n  <PropertyGroup>\n    <Nullable>a</Nullable>\n  </PropertyGroup>\n</Project>\n`,
            [b]: `<Project>\n  <PropertyGroup>\n    <Nullable>b</Nullable>\n  </PropertyGroup>\n  <Import Project="a.props" />\n</Project>\n`,
        };
        expect(findOrigins('Nullable', { props: a }, file => files[path.normalize(file)]).imported).toMatchObject({ file: a, value: 'a' });
    });

    it('reports a definition that only exists under a condition as conditional', () => {
        expect(findOrigins('LangVersion', chains, read).imported).toMatchObject({ line: 3, value: 'preview', conditional: true });
    });

    it('finds a definition evaluated after the project', () => {
        expect(findOrigins('TreatWarningsAsErrors', chains, read).later).toMatchObject({ file: path.join(root, 'Directory.Build.targets'), line: 2, value: 'true' });
    });

    it('does not count a later definition that adds to the project\'s value', () => {
        const targets = path.join(root, 'append', 'Directory.Build.targets');
        const files: Record<string, string> = {
            [targets]: `<Project>\n  <PropertyGroup>\n    <NoWarn>$( nowarn );CS1591</NoWarn>\n  </PropertyGroup>\n</Project>\n`,
        };
        expect(findOrigins('NoWarn', { targets }, file => files[path.normalize(file)]).later).toBeUndefined();
    });

    it('does not count a definition inside a Target (set when the target runs, not when the project is evaluated)', () => {
        const targets = path.join(root, 'target', 'Directory.Build.targets');
        const files: Record<string, string> = {
            [targets]: `<Project>\n  <Target Name="Before" BeforeTargets="Build">\n    <PropertyGroup>\n      <Nullable>disable</Nullable>\n    </PropertyGroup>\n  </Target>\n</Project>\n`,
        };
        expect(findOrigins('Nullable', { targets }, file => files[path.normalize(file)]).later).toBeUndefined();
    });

    it('finds nothing for a property no file defines', () => {
        expect(findOrigins('PackageId', chains, read)).toEqual({});
    });

    it('skips files it cannot read', () => {
        expect(findOrigins('Nullable', { props: path.join(root, 'missing.props') }, read)).toEqual({});
    });
});

describe('nearestBuildProps', () => {
    it('is the first Directory.Build.props from the project folder up (MSBuild imports only that one)', () => {
        expect(nearestBuildProps(path.join(root, 'src', 'App', 'App.csproj'), exists)).toBe(path.join(root, 'Directory.Build.props'));
    });

    it('is undefined when there is none', () => {
        expect(nearestBuildProps(path.resolve('/other/App/App.csproj'), exists)).toBeUndefined();
    });
});
