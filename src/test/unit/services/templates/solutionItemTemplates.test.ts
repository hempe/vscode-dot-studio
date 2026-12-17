import { TemplateInfo } from '../../../../types/templateWizard';
import {
    PLAIN_FILES, plainFileName, solutionItemFile, solutionItemFileName, solutionItemTemplates,
} from '../../../../services/templates/solutionItemTemplates';

const template = (shortName: string, language?: string, type = 'item'): TemplateInfo => ({
    identity: `id.${shortName}.${language ?? 'none'}`, name: shortName, shortName, description: '', language, type, tags: [], options: [],
});

describe('Add New Item on the solution: the templates', () => {
    it('offers the item templates that belong next to a solution, not the ones of a project', () => {
        const installed = [
            template('class', 'C#'), template('apicontroller', 'C#'), template('mstest-class', 'C#'), template('mstest-class', 'F#'),
            template('editorconfig'), template('gitignore'), template('gitattributes'), template('globaljson'), template('nugetconfig'),
            template('tool-manifest'), template('buildprops'), template('buildtargets'), template('packagesprops'),
            template('webconfig'), template('proto'), template('console', 'C#', 'project'), template('sln', undefined, 'solution'),
        ];

        expect(solutionItemTemplates(installed).map(t => t.shortName)).toEqual([
            'editorconfig', 'gitignore', 'gitattributes', 'globaljson', 'nugetconfig', 'tool-manifest', 'buildprops', 'buildtargets', 'packagesprops',
        ]);
    });

    it('knows the file each template writes, to ask before replacing it', () => {
        expect(solutionItemFileName('editorconfig')).toBe('.editorconfig');
        expect(solutionItemFileName('gitignore')).toBe('.gitignore');
        expect(solutionItemFileName('globaljson')).toBe('global.json');
        expect(solutionItemFileName('nugetconfig')).toBe('nuget.config');
        expect(solutionItemFileName('tool-manifest')).toBe('dotnet-tools.json');
        expect(solutionItemFileName('buildprops')).toBe('Directory.Build.props');
        expect(solutionItemFileName('buildtargets')).toBe('Directory.Build.targets');
        expect(solutionItemFileName('packagesprops')).toBe('Directory.Packages.props');
        expect(solutionItemFileName('class')).toBeUndefined();
    });

    it('finds the tool manifest where the SDK wrote it: at the root with .NET 10, in .config before', () => {
        const at = (...files: string[]) => (file: string) => files.includes(file);
        expect(solutionItemFile('tool-manifest', '/s', at())).toBe(require('path').join('/s', 'dotnet-tools.json'));
        expect(solutionItemFile('tool-manifest', '/s', at(require('path').join('/s', '.config', 'dotnet-tools.json')))).toBe(require('path').join('/s', '.config', 'dotnet-tools.json'));
        expect(solutionItemFile('tool-manifest', '/s', at(require('path').join('/s', 'dotnet-tools.json')))).toBe(require('path').join('/s', 'dotnet-tools.json'));
        expect(solutionItemFile('globaljson', '/s', at())).toBe(require('path').join('/s', 'global.json'));
        expect(solutionItemFile('class', '/s', at())).toBeUndefined();
    });

    it('also offers plain files, named like Visual Studio names them', () => {
        expect(PLAIN_FILES.map(file => [file.label, file.defaultName])).toEqual([
            ['Text File', 'TextFile1.txt'], ['JSON File', 'JsonFile1.json'],
        ]);
    });

    it('gives a plain file its extension when the name has none', () => {
        const json = PLAIN_FILES.find(file => file.kind === 'json')!;
        expect(plainFileName(json, 'settings')).toBe('settings.json');
        expect(plainFileName(json, 'settings.json')).toBe('settings.json');
        expect(plainFileName(PLAIN_FILES[0], 'notes')).toBe('notes.txt');
        expect(plainFileName(PLAIN_FILES[0], 'README.md')).toBe('README.md');
    });
});
