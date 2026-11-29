import { EVALUATED_TAGS, FRAMEWORKS_TAG, PROPERTY_CATALOG, PROPERTY_PAGES, sdkDefaultFor } from './propertyCatalog';

describe('property catalog', () => {
    it('puts every property on a page and in a group of that page', () => {
        for (const definition of PROPERTY_CATALOG) {
            const page = PROPERTY_PAGES.find(candidate => candidate.id === definition.page);
            expect(page).toBeDefined();
            expect(page!.groups.map(group => group.id)).toContain(definition.group);
        }
    });

    it('has the pages of Visual Studio in its order', () => {
        expect(PROPERTY_PAGES.map(page => page.id)).toEqual(['application', 'build', 'package', 'debug']);
    });

    it('asks MSBuild for both framework tags and the import paths', () => {
        expect(EVALUATED_TAGS).toEqual(expect.arrayContaining(['TargetFramework', 'TargetFrameworks', 'DirectoryBuildPropsPath', 'DirectoryBuildTargetsPath']));
        expect(EVALUATED_TAGS).not.toContain(FRAMEWORKS_TAG + 'x');
    });

    it('makes OutputType depend on the SDK', () => {
        const outputType = PROPERTY_CATALOG.find(definition => definition.tag === 'OutputType')!;
        expect(sdkDefaultFor(outputType, 'Microsoft.NET.Sdk')).toBe('Library');
        expect(sdkDefaultFor(outputType, 'Microsoft.NET.Sdk.Web')).toBe('Exe');
        expect(sdkDefaultFor(outputType, 'Microsoft.NET.Sdk.Worker')).toBe('Exe');
    });

    it('passes the default of other properties through', () => {
        const warnings = PROPERTY_CATALOG.find(definition => definition.tag === 'TreatWarningsAsErrors')!;
        expect(sdkDefaultFor(warnings, 'Microsoft.NET.Sdk')).toBe('false');
    });
});
