import * as path from 'path';

const manifest = require(path.join(__dirname, '../../../../package.json')) as {
    activationEvents: string[];
    contributes: { languages: Array<{ id: string; extensions?: string[] }> };
};

// The extension activates only where .NET is (or one of its commands, views, editors is used): not in every window. A solution or
// project file opened without a folder (a double-click, `code App.slnx`) has no workspaceContains to see it: the editor's language
// activates the extension, which reopens the window on the file's folder (services/solution/openWithoutFolder.ts)
describe('activation events', () => {
    it('do not activate the extension in every window', () => {
        expect(manifest.activationEvents.filter(event => event === '*' || event === 'onStartupFinished')).toEqual([]);
    });

    it.each(['.sln', '.slnx', '.slnf', '.csproj', '.vbproj', '.fsproj'])('activate for a %s file opened without a folder', extension => {
        // VS Code's own XML language takes these (extensions/xml/package.json)
        const vscodeXml = ['.slnx', '.csproj', '.vbproj', '.fsproj'];
        const ours = manifest.contributes.languages.find(language => language.extensions?.includes(extension))?.id;
        const language = ours ?? (vscodeXml.includes(extension) ? 'xml' : undefined);
        expect(language).toBeDefined();
        expect(manifest.activationEvents).toContain(`onLanguage:${language}`);
    });

    it.each(['sln', 'slnx', 'slnf', 'csproj', 'vbproj', 'fsproj'])('activate for a folder with a .%s file', extension => {
        expect(manifest.activationEvents).toContain(`workspaceContains:**/*.${extension}`);
    });

    // F5 on a launch.json of a folder without project files: our coreclr providers (Start Without Debugging, the HTTPS certificate check)
    it.each(['coreclr', 'dotnet-run'])('activate when a %s launch configuration starts', type => {
        expect(manifest.activationEvents).toContain(`onDebugResolve:${type}`);
    });
});
