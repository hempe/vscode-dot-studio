// docs/project-properties.md, every field of every page through the Properties tab (1.6 audit; check-project-properties.mjs covers Nullable,
// Authors' Override here and Clear, a Description cleared at once, the open project file, the post-build event and new/rename/delete of a
// profile; check-project-properties-more.mjs the palette, the framework picker of a multi-targeted project, Overridden and Edit anyway).
// On a solution of its own (Fields.slnx: a library Lib whose project file has CRLF line ends, tab indentation and a comment, and a console App):
// - Application: Assembly name, Default namespace, Target framework (two frameworks write <TargetFrameworks> and bring the "Target framework to
//   show" list, one writes <TargetFramework> again), Output type (Exe, then Library), Implicit global usings (disable)
// - Build: Treat warnings as errors (checkbox), Suppress specific warnings, Language version, Pre-build event (Visual Studio's PreBuild target),
//   When to run the post-build event (Always)
// - Package: Generate NuGet package on build, Package ID, Package version, Authors (declared as $(Company): "Evaluates to Contoso Ltd" under it),
//   Description, License expression; Escape in a field puts the value back and writes nothing; Repository URL declared under a Condition is
//   Conditional, read only, names the condition, and Show in project file opens Lib.csproj at its line
// - the project file afterwards: only the new lines added (each tab-indented like its neighbours), CRLF everywhere, the comment and the conditioned
//   group as they were; `dotnet build` builds it: Contoso.Fields.dll, the pre-build event's output, the warning CS0168 suppressed although warnings
//   are errors, the package Contoso.Fields.Pkg.2.3.4.nupkg with the authors, description and license in its .nuspec
// - Debug (App's launchSettings.json with a comment, $schema and a key the page does not know): Command line arguments, Working directory,
//   Launch browser, Launch URL, App URL, Environment variables (a value with =), Show dotnet run messages unticked (#118); Executable of an Executable profile;
//   Duplicate makes "App (copy)" with the same fields; renaming it to Tool is refused in the page and writes nothing; Delete removes it; the file
//   keeps its comment, $schema, the unknown key and its 2-space indentation; `dotnet run --launch-profile App` gets the arguments and variables
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
    tempRoot, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, editorTabs, part, check, sh, waitForFileContent, closeHint, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
const folder = join(work, 'Fields');
const crlf = lines => lines.join('\r\n') + '\r\n';
const libLines = [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '',
    '\t<!-- Fields written by the Properties tab -->',
    '\t<PropertyGroup>',
    `\t\t<TargetFramework>${tfm}</TargetFramework>`,
    '\t\t<Company>Contoso Ltd</Company>',
    '\t\t<Authors>$(Company)</Authors>',
    '\t</PropertyGroup>',
    '',
    '\t<PropertyGroup Condition="\'$(Configuration)\' == \'Debug\'">',
    '\t\t<RepositoryUrl>https://example.com/debug</RepositoryUrl>',
    '\t</PropertyGroup>',
    '',
    '</Project>',
];
const launchJson = [
    '{',
    '  // the profiles the check edits',
    '  "$schema": "https://json.schemastore.org/launchsettings.json",',
    '  "profiles": {',
    '    "App": {',
    '      "commandName": "Project",',
    '      "x-custom": 1',
    '    },',
    '    "Tool": {',
    '      "commandName": "Executable",',
    '      "executablePath": "dotnet"',
    '    }',
    '  }',
    '}',
    '',
].join('\n');
const files = {
    'Fields.slnx': '<Solution>\n  <Project Path="Lib/Lib.csproj" />\n  <Project Path="App/App.csproj" />\n</Solution>\n',
    'Lib/Lib.csproj': crlf(libLines),
    // CS0168 (declared, never used): a warning, an error under TreatWarningsAsErrors unless NoWarn has it; no usings (ImplicitUsings disable)
    'Lib/Class1.cs': 'namespace Lib;\n\npublic class Class1\n{\n    public int Count()\n    {\n        int unused;\n        return System.Environment.ProcessorCount;\n    }\n}\n',
    'App/App.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`,
    'App/Program.cs': 'System.Console.WriteLine($"args=[{string.Join("|", args)}] MARK=[{System.Environment.GetEnvironmentVariable("MARK")}]");\n',
    'App/Properties/launchSettings.json': launchJson,
    '.vscode/settings.json': '{}',
};
for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), text);
}
const ws = { work, folder };
const libPath = join(folder, 'Lib', 'Lib.csproj');
const launchPath = join(folder, 'App', 'Properties', 'launchSettings.json');
const lib = () => readFileSync(libPath, 'utf8');
const launchSettings = () => readFileSync(launchPath, 'utf8');

const { app, win } = await launch(ws);
/** Polls until the condition holds (or the time is up); its last value */
const until = async (condition, seconds = 20) => {
    let value;
    for (let i = 0; i < seconds * 4; i++) {
        value = await Promise.resolve().then(condition).catch(() => undefined); // a read that timed out: not yet
        if (value) return value;
        await win.waitForTimeout(250);
    }
    return value;
};

try {
    const tree = await openSolutionExplorer(win);
    await closeHint(win, tree);
    await expandPath(win, tree, ['Fields']);
    let page;

    /** The Properties tab of a project: its frame is the one that names the project and the configuration */
    const openProperties = async name => {
        await contextMenu(win, tree, name, ['Properties']);
        return findFrame(win, new RegExp(`${name}\\s+Configuration: Debug`), 30);
    };
    const field = tag => page.locator(`#property-${tag}`);
    const fieldBox = tag => page.locator('.pp-field').filter({ has: field(tag) });
    const editable = async tag => until(async () => await field(tag).count() === 1 && !await field(tag).evaluate(e => e.readOnly || e.disabled, undefined, { timeout: 1000 }).catch(() => true), 30);
    /** Fills a text field. Again when the field's value came in while Playwright filled it: a field turns editable when MSBuild's
     *  answer arrives and shows the value of that answer a moment later, between Playwright's select-all and its typing, which then
     *  added the text to it (Contoso.FieldsContoso.Fields.Pkg) */
    const fill = async (tag, value) => {
        for (let attempt = 0; attempt < 5; attempt++) {
            await field(tag).fill(value);
            if (await until(async () => await field(tag).inputValue({ timeout: 1000 }) === value, 1)) return;
        }
    };
    /** Types into a text field and presses Enter; waits until the project file has the declaration */
    const setText = async (tag, value, written = new RegExp(`\\t\\t<${tag}>${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</${tag}>\\r\\n`)) => {
        await editable(tag);
        await fill(tag, value);
        await field(tag).press('Enter');
        const ok = await until(() => written.test(lib()));
        // On failure, what the field says (its origin badge, a refusal) besides the file
        check(`${tag} "${value}" is written into Lib.csproj (tab-indented, CRLF)`, ok, ok ? '' : `input: ${await field(tag).inputValue().catch(() => '?')}\n${await fieldBox(tag).innerText().catch(() => '?')}\n${lib()}`);
    };
    /** Picks a value of the shared Select (button + listbox) */
    const pick = async (tag, label, written) => {
        await editable(tag);
        await field(tag).click();
        await page.getByRole('option', { name: label, exact: true }).click();
        check(`${tag}: "${label}" is written into Lib.csproj`, await until(() => written.test(lib())), lib());
    };
    const tick = async (tag, written) => {
        await editable(tag);
        await field(tag).click();
        check(`${tag} ticked writes true`, await until(() => written.test(lib())), lib());
    };

    await part('Application', async () => {
        page = await openProperties('Lib');
        check('the Properties tab of Lib opens', !!page);
        await page.getByRole('tab', { name: 'Application' }).click();
        await setText('AssemblyName', 'Contoso.Fields');
        await setText('RootNamespace', 'Contoso.Fields.Root');

        // Two frameworks: <TargetFrameworks> instead of <TargetFramework>, and the framework list in the header
        await editable('TargetFrameworks');
        await fill('TargetFrameworks', `${tfm};net8.0`);
        await field('TargetFrameworks').press('Enter');
        check(`Target framework "${tfm};net8.0" writes <TargetFrameworks> in place of <TargetFramework>`,
            await until(() => new RegExp(String.raw`\t\t<TargetFrameworks>${tfm.replace('.', '\\.')};net8\.0<\/TargetFrameworks>\r\n`).test(lib()) && !/<TargetFramework>/.test(lib())), lib());
        check('and the header offers the framework to show', await until(async () => /Target framework to show/.test(await page.locator('body').innerText({ timeout: 1000 })), 60));
        await editable('TargetFrameworks');
        await fill('TargetFrameworks', tfm);
        await field('TargetFrameworks').press('Enter');
        check('one framework writes <TargetFramework> again, on the same line',
            await until(() => lib().split('\r\n')[4] === `\t\t<TargetFramework>${tfm}</TargetFramework>` && !/<TargetFrameworks>/.test(lib())), lib());
        check('and the framework list goes away', await until(async () => !/Target framework to show/.test(await page.locator('body').innerText({ timeout: 1000 })), 60));

        await pick('OutputType', 'Exe', /\t\t<OutputType>Exe<\/OutputType>\r\n/);
        await pick('OutputType', 'Library', /\t\t<OutputType>Library<\/OutputType>\r\n/);
        check('Output type changed twice is one declaration', (lib().match(/<OutputType>/g) ?? []).length === 1, lib());
        await pick('ImplicitUsings', 'disable', /\t\t<ImplicitUsings>disable<\/ImplicitUsings>\r\n/);
    });

    await part('Build', async () => {
        await page.getByRole('tab', { name: 'Build' }).click();
        await tick('TreatWarningsAsErrors', /\t\t<TreatWarningsAsErrors>true<\/TreatWarningsAsErrors>\r\n/);
        check('the checkbox shows ticked', await until(() => field('TreatWarningsAsErrors').isChecked({ timeout: 1000 })));
        await setText('NoWarn', '$(NoWarn);CS0168');
        await setText('LangVersion', 'latest');
        const pre = page.getByLabel('Pre-build event', { exact: true });
        await until(async () => await pre.count() === 1 && await pre.isEditable({ timeout: 1000 }));
        await pre.click();
        await pre.fill('echo shinobi-pre-build');
        // Written when the field is left (Enter adds a line)
        await page.getByLabel('Post-build event', { exact: true }).click();
        check("the pre-build event becomes Visual Studio's PreBuild target before </Project>, tab-indented",
            await until(() => /\r\n\t<Target Name="PreBuild" BeforeTargets="PreBuildEvent">\r\n\t\t<Exec Command="echo shinobi-pre-build" \/>\r\n\t<\/Target>\r\n(\r\n)?<\/Project>\r\n$/.test(lib())), JSON.stringify(lib().slice(-260)));
        await pick('RunPostBuildEvent', 'Always', /\t\t<RunPostBuildEvent>Always<\/RunPostBuildEvent>\r\n/);
    });

    await part('Package', async () => {
        await page.getByRole('tab', { name: 'Package' }).click();
        await tick('GeneratePackageOnBuild', /\t\t<GeneratePackageOnBuild>true<\/GeneratePackageOnBuild>\r\n/);
        await setText('PackageId', 'Contoso.Fields.Pkg');
        await setText('Version', '2.3.4');

        // Escape puts the value back and writes nothing
        const before = lib();
        await fill('PackageId', 'Not.This');
        await field('PackageId').press('Escape');
        check('Escape puts the old value back', await until(async () => await field('PackageId').inputValue({ timeout: 1000 }) === 'Contoso.Fields.Pkg', 5), await field('PackageId').inputValue());
        await page.getByRole('tab', { name: 'Package' }).click();
        await win.waitForTimeout(1500); // deliberate: a write would come within this; nothing to wait for when none comes
        check('and writes nothing', lib() === before, lib());

        // Authors is declared as $(Company): the field shows the expression and what it evaluates to
        check('Authors declared as $(Company) says "Evaluates to Contoso Ltd"',
            await until(async () => await field('Authors').inputValue({ timeout: 1000 }) === '$(Company)' && /Evaluates to Contoso Ltd/.test(await fieldBox('Authors').innerText({ timeout: 1000 })), 60), await fieldBox('Authors').innerText());
        await setText('Authors', 'Ann');
        check('Authors replaces the expression on its own line', lib().split('\r\n')[6] === '\t\t<Authors>Ann</Authors>', lib());
        await setText('Description', 'Fields lib');
        await setText('PackageLicenseExpression', 'MIT');

        // Repository URL is declared only for Debug
        const repo = fieldBox('RepositoryUrl');
        check('Repository URL declared under a Condition is Conditional and read only',
            await until(async () => /Conditional/.test(await repo.innerText({ timeout: 1000 })) && await field('RepositoryUrl').evaluate(e => e.readOnly, undefined, { timeout: 1000 })), await repo.innerText());
        check('and names the condition', /Condition: .*\$\(Configuration\)' == 'Debug'/.test(await repo.innerText()), await repo.innerText());
        const declared = lib().split('\r\n').findIndex(line => line.includes('<RepositoryUrl>')) + 1;
        await repo.getByRole('button', { name: 'Show Repository URL in project file' }).click();
        check('Show in project file opens Lib.csproj', await until(async () => (await editorTabs(win)).includes('Lib.csproj')), JSON.stringify(await editorTabs(win)));
        const position = () => win.locator('.statusbar-item[id="status.editor.selection"]').innerText().catch(() => '');
        check(`at the line of the declaration (Ln ${declared})`, await until(async () => new RegExp(`Ln ${declared}\\b`).test(await position()), 10), await position());
    });

    await part('the project file and the build', async () => {
        const text = lib();
        const old = crlf(libLines).split('\r\n');
        const now = text.split('\r\n');
        check('only CRLF line ends', !/[^\r]\n/.test(text), JSON.stringify(text));
        check('every line of the original is still there (the comment, the conditioned group, $(Company))',
            old.every(line => line === '\t\t<Authors>$(Company)</Authors>' || now.includes(line)), text);
        const added = now.filter(line => !old.includes(line));
        check('the added lines are tab-indented like their neighbours', added.every(line => /^\t/.test(line) && !/^ /.test(line)), JSON.stringify(added));

        const out = await sh(ws, 'dotnet build Lib/Lib.csproj -nologo');
        check('dotnet build of Lib succeeds (CS0168 suppressed although warnings are errors)', /Build succeeded/.test(out) && !/error/i.test(out.replace(/0 Error\(s\)/, '')), out.slice(-1500));
        check('the pre-build event ran', /shinobi-pre-build/.test(out), out.slice(-1500));
        check('the assembly is Contoso.Fields.dll', existsSync(join(folder, `Lib/bin/Debug/${tfm}/Contoso.Fields.dll`)));
        check('the package Contoso.Fields.Pkg.2.3.4.nupkg was built', existsSync(join(folder, 'Lib/bin/Debug/Contoso.Fields.Pkg.2.3.4.nupkg')));
        const nuspec = join(folder, 'Lib/obj/Debug/Contoso.Fields.Pkg.2.3.4.nuspec');
        const { text: spec } = await waitForFileContent(nuspec, s => /<\/package>/.test(s));
        check('its .nuspec has the authors, description, license and the Debug repository',
            /<authors>Ann<\/authors>/.test(spec) && /<description>Fields lib<\/description>/.test(spec) && /<license type="expression">MIT<\/license>/.test(spec)
            && /<repository [^>]*url="https:\/\/example\.com\/debug"/.test(spec), spec);
    });

    await part('Debug', async () => {
        page = await openProperties('App');
        check('the Properties tab of App opens', !!page);
        await page.getByRole('tab', { name: 'Debug' }).click();
        const profiles = () => page.getByRole('listbox', { name: 'Launch profiles' }).getByRole('option').allTextContents();
        check('the Debug page lists App and Tool', await until(async () => { const o = (await profiles()).map(s => s.trim()); return o[0]?.startsWith('App') && o[1]?.startsWith('Tool'); }), JSON.stringify(await profiles()));
        const choose = name => page.getByRole('listbox', { name: 'Launch profiles' }).getByRole('option').filter({ hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) }).first().click();
        const json = () => { try { return JSON.parse(launchSettings().replace(/^\s*\/\/.*$/mg, '')); } catch { return undefined; } };
        const profile = name => json()?.profiles?.[name] ?? {};
        const text = async (id, value) => {
            const input = page.locator(`#${id}`);
            await input.fill(value);
            // a text field writes when it is left; a textarea too (Enter adds a line)
            await page.locator('#profile-heading').click();
        };

        await choose('App');
        await text('profile-commandLineArgs', 'one two');
        check('Command line arguments reach launchSettings.json', await until(() => profile('App').commandLineArgs === 'one two'), launchSettings());
        await text('profile-workingDirectory', '..');
        check('Working directory too', await until(() => profile('App').workingDirectory === '..'), launchSettings());
        await page.locator('#profile-launchBrowser').click();
        check('Launch browser ticked writes true', await until(() => profile('App').launchBrowser === true), launchSettings());
        await text('profile-launchUrl', 'swagger');
        check('Launch URL', await until(() => profile('App').launchUrl === 'swagger'), launchSettings());
        await text('profile-applicationUrl', 'http://localhost:5123');
        check('App URL', await until(() => profile('App').applicationUrl === 'http://localhost:5123'), launchSettings());
        await text('profile-environment', 'MARK=a=b\nSECOND=2');
        check('Environment variables, one KEY=value a line, the value keeps its =',
            await until(() => JSON.stringify(profile('App').environmentVariables) === JSON.stringify({ MARK: 'a=b', SECOND: '2' })), launchSettings());
        // Without the key it is on (its default); unticked, false must be written or the box ticks itself again (#118)
        check('Show dotnet run messages is ticked (the default) while the profile has no key', await page.locator('#profile-dotnetRunMessages').isChecked());
        await page.locator('#profile-dotnetRunMessages').click();
        check('unticked, it writes false (#118)', await until(() => profile('App').dotnetRunMessages === false), launchSettings());
        check('and stays unticked', await until(async () => !await page.locator('#profile-dotnetRunMessages').isChecked({ timeout: 1000 })));

        await choose('Tool');
        check('an Executable profile has the Executable field', await until(async () => await page.locator('#profile-executablePath').count() === 1));
        await text('profile-executablePath', 'tool-path');
        check('Executable reaches launchSettings.json', await until(() => profile('Tool').executablePath === 'tool-path'), launchSettings());

        await choose('App');
        await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
        const name = page.getByLabel('Profile name');
        check('Duplicate proposes "App (copy)"', await until(async () => await name.inputValue({ timeout: 1000 }).catch(() => '') === 'App (copy)'));
        await name.press('Enter');
        check('Duplicate writes "App (copy)" with the same fields', await until(() => profile('App (copy)').commandLineArgs === 'one two' && profile('App (copy)').environmentVariables?.MARK === 'a=b'), launchSettings());

        const beforeRename = launchSettings();
        await until(async () => ((await page.locator('[role=option][aria-selected=true]').innerText({ timeout: 1000 }).catch(() => '')).trim()).startsWith('App (copy)'));
        await page.getByRole('button', { name: 'Rename', exact: true }).click();
        await name.fill('Tool');
        await name.press('Enter');
        check('renaming it to Tool is refused in the page', await until(async () => /A profile named Tool already exists/.test(await page.locator('body').innerText({ timeout: 1000 })), 5));
        await name.press('Escape');
        check('and writes nothing', launchSettings() === beforeRename, launchSettings());

        await page.getByRole('button', { name: 'Delete', exact: true }).click();
        await page.getByRole('group', { name: 'Delete profile App (copy)?' }).getByRole('button', { name: 'Delete', exact: true }).click();
        check('Delete removes "App (copy)"', await until(() => json() && !('App (copy)' in json().profiles)), launchSettings());

        const final = launchSettings();
        check('launchSettings.json keeps its comment, $schema, the unknown key and the 2-space indentation',
            /^\{\n {2}\/\/ the profiles the check edits\n {2}"\$schema": /.test(final) && /\n {6}"x-custom": 1/.test(final) && Object.keys(json().profiles).join(',') === 'App,Tool', final);

        // The app's framework also where only a later runtime is installed (DOTNET_ROLL_FORWARD)
        process.env.DOTNET_ROLL_FORWARD = 'Major';
        const run = await sh(ws, 'dotnet run --project App --launch-profile App');
        check('dotnet run --launch-profile App gets the arguments and the variable', /args=\[one\|two\] MARK=\[a=b\]/.test(run), run.slice(-800));
    });
} finally {
    await app.close();
}
