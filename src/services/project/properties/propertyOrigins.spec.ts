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
        props: [path.join(root, 'Directory.Build.props'), path.join(root, 'build', 'common.props')],
        targets: [path.join(root, 'Directory.Build.targets')],
    };

    it('finds the last unconditional definition before the project, through imports', () => {
        // common.props is imported after Nullable is set in Directory.Build.props, so its value wins
        const origins = findOrigins('Nullable', chains, read);
        expect(origins.imported).toEqual({ file: path.join(root, 'build', 'common.props'), line: 3, value: 'warnings', conditional: false });
    });

    it('reports a definition that only exists under a condition as conditional', () => {
        expect(findOrigins('LangVersion', chains, read).imported).toMatchObject({ line: 3, value: 'preview', conditional: true });
    });

    it('finds a definition evaluated after the project', () => {
        expect(findOrigins('TreatWarningsAsErrors', chains, read).later).toMatchObject({ file: path.join(root, 'Directory.Build.targets'), line: 2, value: 'true' });
    });

    it('finds nothing for a property no file defines', () => {
        expect(findOrigins('PackageId', chains, read)).toEqual({});
    });

    it('skips files it cannot read', () => {
        expect(findOrigins('Nullable', { props: [path.join(root, 'missing.props')], targets: [] }, read)).toEqual({});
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
