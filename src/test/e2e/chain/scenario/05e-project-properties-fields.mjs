// Chapter 5, part h: every field of every page of Project Properties (check-project-properties-fields.mjs, moved in nearly as it was: its
// assertions recorded with ctx.record). The check had a solution of its own; here 5.40 writes it into the workspace as Fields.slnx (its projects in the folder Fields)
// (a library Lib whose project file has CRLF line ends, tab indentation and a comment, and a console App with a launchSettings.json that
// has a comment, $schema and a key the page does not know) and opens it with .NET: Open Solution...; 5.46 opens Contoso.slnx again and
// deletes the folder. Application: Assembly name, Default namespace, Target framework (two, then one), Output type, Implicit global
// usings; Build: Treat warnings as errors, Suppress specific warnings, Language version, Pre-build event, When to run the post-build
// event; Package: Generate NuGet package on build, Package ID, version, Authors ($(Company)), Description, License expression, Escape, a
// conditioned Repository URL; then the project file's text and `dotnet build`; Debug: the profile fields, Duplicate, a refused rename,
// Delete, the file's comment and indentation kept, `dotnet run --launch-profile App`.
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, json, recorded, tfm } from '../steps-lib.mjs';
import { editorTabs, scene, text, command, freshP6 } from '../helpers/p6.mjs';

const files = scene('projectPropertiesFields');
const crlf = lines => lines.join('\r\n') + '\r\n';
const libLines = t => [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '',
    '\t<!-- Fields written by the Properties tab -->',
    '\t<PropertyGroup>',
    `\t\t<TargetFramework>${t}</TargetFramework>`,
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
const LIB = 'Fields/Lib/Lib.csproj';
const LAUNCH = 'Fields/App/Properties/launchSettings.json';
const lib = ctx => text(ctx, LIB);
const launchSettings = ctx => text(ctx, LAUNCH);
const root = async ctx => (await ctx.tree()).locator('.tree-node .node-name').first().innerText({ timeout: 1000 }).then(t => t.trim(), () => '');
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The Properties tab of a project of Fields: its frame names the project and the configuration (opened from its menu when needed) */
async function properties(ctx, name) {
    const pattern = new RegExp(`${name}\\s+Configuration: Debug`);
    let page = await ctx.L.findFrame(ctx.win, pattern, 1);
    if (!page) {
        const tree = await ctx.tree();
        await ctx.L.expandPath(ctx.win, tree, ['Fields']);
        await ctx.L.contextMenu(ctx.win, tree, name, ['Properties']);
        page = await ctx.L.findFrame(ctx.win, pattern, 30);
    }
    if (!page) throw new Error(`the Properties tab of ${name} did not open`);
    return page;
}
/** The page's field helpers, recording under the old check's template labels (one slug for every value) */
function fields(ctx, page) {
    const field = tag => page.locator(`#property-${tag}`);
    const fieldBox = tag => page.locator('.pp-field').filter({ has: field(tag) });
    const editable = tag => ctx.waitFor(async () => await field(tag).count() === 1 && !await field(tag).evaluate(e => e.readOnly || e.disabled, undefined, { timeout: 1000 }).catch(() => true), 30, 250);
    /** Fills a text field; again when the field's value came in while Playwright filled it (MSBuild's answer arriving between Playwright's
     *  select-all and its typing added the text to it: Contoso.FieldsContoso.Fields.Pkg) */
    const fill = async (tag, value) => {
        for (let attempt = 0; attempt < 5; attempt++) {
            await field(tag).fill(value);
            if (await ctx.waitFor(async () => await field(tag).inputValue({ timeout: 1000 }) === value, 1, 250)) return;
        }
    };
    /** Types into a text field and presses Enter; waits until the project file has the declaration */
    const setText = async (tag, value, written = new RegExp(`\\t\\t<${tag}>${escape(value)}</${tag}>\\r\\n`)) => {
        await editable(tag);
        await fill(tag, value);
        await field(tag).press('Enter');
        const ok = await ctx.waitFor(() => written.test(lib(ctx)), 20, 250);
        // on failure, what the field says (its origin badge, a refusal) besides the file
        ctx.record('text-written', ok, `${tag} "${value}"${ok ? '' : `: input ${await field(tag).inputValue().catch(() => '?')}\n${await fieldBox(tag).innerText().catch(() => '?')}\n${lib(ctx)}`}`);
    };
    /** Picks a value of the shared Select (button + listbox) */
    const pick = async (tag, label, written) => {
        await editable(tag);
        await field(tag).click();
        await page.getByRole('option', { name: label, exact: true }).click();
        ctx.record('picked-written', await ctx.waitFor(() => written.test(lib(ctx)), 20, 250), `${tag}: ${label} | ${lib(ctx)}`);
    };
    const tick = async (tag, written) => {
        await editable(tag);
        await field(tag).click();
        ctx.record('ticked-written', await ctx.waitFor(() => written.test(lib(ctx)), 20, 250), `${tag} | ${lib(ctx)}`);
    };
    return { field, fieldBox, editable, fill, setText, pick, tick };
}

export default {
    id: 5, title: 'Project settings', from: 'checkpoint-2',
    steps: [
        {
            id: '5.40', title: 'Setup for every field of Project Properties: Fields.slnx (Lib with CRLF and tabs, App) opened with Open Solution...', budget: 120,
            tour: {
                do: '(Fields.slnx beside Contoso.slnx, with Fields/Lib, whose project file has CRLF line ends, tabs, a comment, Authors as $(Company) and a RepositoryUrl for Debug only, and App with a commented launchSettings.json) Run **.NET: Open Solution...** and pick **Fields**.',
                expect: 'The Solution Explorer shows Fields with Lib and App.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const t = tfm();
                files.write(ctx, {
                    // beside Contoso.slnx (Open Solution... lists the workspace's top folder); written now: with two solutions at the start the
                    // extension would ask which one to open
                    'Fields.slnx': '<Solution>\n  <Project Path="Fields/Lib/Lib.csproj" />\n  <Project Path="Fields/App/App.csproj" />\n</Solution>\n',
                    [LIB]: crlf(libLines(t)),
                    // CS0168 (declared, never used): a warning, an error under TreatWarningsAsErrors unless NoWarn has it; no usings (ImplicitUsings disable)
                    'Fields/Lib/Class1.cs': 'namespace Lib;\n\npublic class Class1\n{\n    public int Count()\n    {\n        int unused;\n        return System.Environment.ProcessorCount;\n    }\n}\n',
                    'Fields/App/App.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${t}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`,
                    'Fields/App/Program.cs': 'System.Console.WriteLine($"args=[{string.Join("|", args)}] MARK=[{System.Environment.GetEnvironmentVariable("MARK")}]");\n',
                    [LAUNCH]: launchJson,
                });
                await command(ctx, '.NET: Open Solution...');
                await ctx.L.pickQuick(ctx.win, /^Fields\b/);
                if (!await ctx.waitFor(async () => await root(ctx) === 'Fields', 60, 250)) throw new Error(`the tree shows ${await root(ctx)}, not Fields`);
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Fields']);
            },
        },
        {
            id: '5.41', title: 'Project Properties, Application: Assembly name, Default namespace, two target frameworks and one again, Output type, Implicit global usings', budget: 240,
            tour: {
                do: 'Right-click **Lib** > **Properties** > **Application**: Assembly name `Contoso.Fields`, Default namespace `Contoso.Fields.Root`, Target framework `<tfm>;net8.0`, then `<tfm>`; Output type Exe, then Library; Implicit global usings disable.',
                expect: 'Each lands in Lib.csproj tab-indented with CRLF; two frameworks write `<TargetFrameworks>` and the header offers the framework to show; one writes `<TargetFramework>` on the same line again and the list goes; Output type is one declaration.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                const t = tfm();
                await freshP6(ctx, fresh);
                const page = await properties(ctx, 'Lib');
                ctx.record('lib-tab-opens', !!page);
                const { field, editable, fill, setText, pick } = fields(ctx, page);
                await page.getByRole('tab', { name: 'Application' }).click();
                await setText('AssemblyName', 'Contoso.Fields');
                await setText('RootNamespace', 'Contoso.Fields.Root');
                // two frameworks: <TargetFrameworks> instead of <TargetFramework>, and the framework list in the header
                await editable('TargetFrameworks');
                await fill('TargetFrameworks', `${t};net8.0`);
                await field('TargetFrameworks').press('Enter');
                ctx.record('two-frameworks', await ctx.waitFor(() => new RegExp(String.raw`\t\t<TargetFrameworks>${t.replace('.', '\\.')};net8\.0<\/TargetFrameworks>\r\n`).test(lib(ctx)) && !/<TargetFramework>/.test(lib(ctx)), 20, 250), lib(ctx));
                ctx.record('framework-to-show', await ctx.waitFor(async () => /Target framework to show/.test(await page.locator('body').innerText({ timeout: 1000 })), 60, 250));
                await editable('TargetFrameworks');
                await fill('TargetFrameworks', t);
                await field('TargetFrameworks').press('Enter');
                ctx.record('one-framework', await ctx.waitFor(() => lib(ctx).split('\r\n')[4] === `\t\t<TargetFramework>${t}</TargetFramework>` && !/<TargetFrameworks>/.test(lib(ctx)), 20, 250), lib(ctx));
                ctx.record('list-goes', await ctx.waitFor(async () => !/Target framework to show/.test(await page.locator('body').innerText({ timeout: 1000 })), 60, 250));
                await pick('OutputType', 'Exe', /\t\t<OutputType>Exe<\/OutputType>\r\n/);
                await pick('OutputType', 'Library', /\t\t<OutputType>Library<\/OutputType>\r\n/);
                ctx.record('output-type-once', (lib(ctx).match(/<OutputType>/g) ?? []).length === 1, lib(ctx));
                await pick('ImplicitUsings', 'disable', /\t\t<ImplicitUsings>disable<\/ImplicitUsings>\r\n/);
            },
            expect: recorded(['lib-tab-opens', 'text-written', 'two-frameworks', 'framework-to-show', 'one-framework', 'list-goes', 'picked-written', 'output-type-once']),
        },
        {
            id: '5.42', title: 'Project Properties, Build: Treat warnings as errors, Suppress specific warnings, Language version, Pre-build event, When to run', budget: 180,
            tour: {
                do: 'On Lib\'s **Build** page tick Treat warnings as errors; Suppress specific warnings `$(NoWarn);CS0168`; Language version `latest`; Pre-build event `echo shinobi-pre-build`; When to run the post-build event **Always**.',
                expect: 'Each lands in Lib.csproj tab-indented with CRLF; the checkbox shows ticked; the pre-build event is Visual Studio\'s PreBuild target before `</Project>`.',
                doc: 'docs/project-properties.md#build-events',
            },
            run: async ctx => {
                const page = await properties(ctx, 'Lib');
                const { field, setText, pick, tick } = fields(ctx, page);
                await page.getByRole('tab', { name: 'Build' }).click();
                await tick('TreatWarningsAsErrors', /\t\t<TreatWarningsAsErrors>true<\/TreatWarningsAsErrors>\r\n/);
                ctx.record('checkbox-ticked', await ctx.waitFor(() => field('TreatWarningsAsErrors').isChecked({ timeout: 1000 }), 20, 250));
                await setText('NoWarn', '$(NoWarn);CS0168');
                await setText('LangVersion', 'latest');
                const pre = page.getByLabel('Pre-build event', { exact: true });
                await ctx.waitFor(async () => await pre.count() === 1 && await pre.isEditable({ timeout: 1000 }), 20, 250);
                await pre.click();
                await pre.fill('echo shinobi-pre-build');
                // written when the field is left (Enter adds a line)
                await page.getByLabel('Post-build event', { exact: true }).click();
                ctx.record('pre-build-target', await ctx.waitFor(() => /\r\n\t<Target Name="PreBuild" BeforeTargets="PreBuildEvent">\r\n\t\t<Exec Command="echo shinobi-pre-build" \/>\r\n\t<\/Target>\r\n(\r\n)?<\/Project>\r\n$/.test(lib(ctx)), 20, 250), json(lib(ctx).slice(-260)));
                await pick('RunPostBuildEvent', 'Always', /\t\t<RunPostBuildEvent>Always<\/RunPostBuildEvent>\r\n/);
            },
            expect: recorded(['ticked-written', 'checkbox-ticked', 'text-written', 'pre-build-target', 'picked-written']),
        },
        {
            id: '5.43', title: 'Project Properties, Package: the package fields, Escape, Authors as $(Company), a conditioned Repository URL', budget: 240,
            tour: {
                do: 'On Lib\'s **Package** page tick Generate NuGet package on build; Package ID `Contoso.Fields.Pkg`, version `2.3.4`; type into Package ID and press Escape; Authors `Ann`, Description `Fields lib`, License expression `MIT`; click **Show Repository URL in project file**.',
                expect: 'Each lands in Lib.csproj; Escape puts the old value back and writes nothing; Authors said "Evaluates to Contoso Ltd" and is replaced on its own line; Repository URL is Conditional, read only, names the condition, and opens Lib.csproj at its line.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                const page = await properties(ctx, 'Lib');
                const { field, fieldBox, fill, setText, tick } = fields(ctx, page);
                await page.getByRole('tab', { name: 'Package' }).click();
                await tick('GeneratePackageOnBuild', /\t\t<GeneratePackageOnBuild>true<\/GeneratePackageOnBuild>\r\n/);
                await setText('PackageId', 'Contoso.Fields.Pkg');
                await setText('Version', '2.3.4');
                // Escape puts the value back and writes nothing
                const before = lib(ctx);
                await fill('PackageId', 'Not.This');
                await field('PackageId').press('Escape');
                ctx.record('escape-old-value', await ctx.waitFor(async () => await field('PackageId').inputValue({ timeout: 1000 }) === 'Contoso.Fields.Pkg', 5, 250), await field('PackageId').inputValue());
                await page.getByRole('tab', { name: 'Package' }).click();
                // a write would come within 1.5 s
                const written = await ctx.waitFor(() => lib(ctx) !== before, 1.5, 250);
                ctx.record('escape-writes-nothing', !written && lib(ctx) === before, lib(ctx));
                // Authors is declared as $(Company): the field shows the expression and what it evaluates to
                ctx.record('authors-evaluates', await ctx.waitFor(async () => await field('Authors').inputValue({ timeout: 1000 }) === '$(Company)' && /Evaluates to Contoso Ltd/.test(await fieldBox('Authors').innerText({ timeout: 1000 })), 60, 250), await fieldBox('Authors').innerText());
                await setText('Authors', 'Ann');
                ctx.record('authors-own-line', lib(ctx).split('\r\n')[6] === '\t\t<Authors>Ann</Authors>', lib(ctx));
                await setText('Description', 'Fields lib');
                await setText('PackageLicenseExpression', 'MIT');
                // Repository URL is declared only for Debug
                const repo = fieldBox('RepositoryUrl');
                ctx.record('repository-conditional', await ctx.waitFor(async () => /Conditional/.test(await repo.innerText({ timeout: 1000 })) && await field('RepositoryUrl').evaluate(e => e.readOnly, undefined, { timeout: 1000 }), 20, 250), await repo.innerText());
                ctx.record('names-condition', /Condition: .*\$\(Configuration\)' == 'Debug'/.test(await repo.innerText()), await repo.innerText());
                const declared = lib(ctx).split('\r\n').findIndex(line => line.includes('<RepositoryUrl>')) + 1;
                await repo.getByRole('button', { name: 'Show Repository URL in project file' }).click();
                ctx.record('opens-lib-csproj', await ctx.waitFor(async () => (await editorTabs(ctx)).includes('Lib.csproj'), 20, 250), json(await editorTabs(ctx)));
                const position = () => ctx.win.locator('.statusbar-item[id="status.editor.selection"]').innerText({ timeout: 1000 }).catch(() => '');
                ctx.record('at-declaration', await ctx.waitFor(async () => new RegExp(`Ln ${declared}\\b`).test(await position()), 10, 250), `${await position()} (Ln ${declared})`);
            },
            expect: recorded(['ticked-written', 'text-written', 'escape-old-value', 'escape-writes-nothing', 'authors-evaluates', 'authors-own-line', 'repository-conditional', 'names-condition', 'opens-lib-csproj', 'at-declaration']),
        },
        {
            id: '5.44', title: 'Lib.csproj afterwards: CRLF, the original lines kept, the new ones tab-indented; dotnet build makes the assembly and the package', budget: 420,
            tour: {
                do: 'Read Lib.csproj; run `dotnet build Fields/Lib/Lib.csproj`.',
                expect: 'Only CRLF line ends, every original line still there, the added lines tab-indented; the build succeeds (CS0168 suppressed although warnings are errors), runs the pre-build event, makes Contoso.Fields.dll and Contoso.Fields.Pkg.2.3.4.nupkg whose .nuspec has the authors, description, license and the Debug repository.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const t = tfm();
                const now = lib(ctx);
                const old = libLines(t);
                const lines = now.split('\r\n');
                ctx.record('only-crlf', !/[^\r]\n/.test(now), json(now));
                ctx.record('original-lines-kept', old.every(line => line === '\t\t<Authors>$(Company)</Authors>' || lines.includes(line)), now);
                const added = lines.filter(line => !old.includes(line));
                ctx.record('added-tab-indented', added.every(line => /^\t/.test(line) && !/^ /.test(line)), json(added));
                const out = await ctx.L.sh(ctx.ws, 'dotnet build Fields/Lib/Lib.csproj -nologo');
                ctx.record('build-succeeds', /Build succeeded/.test(out) && !/error/i.test(out.replace(/0 Error\(s\)/, '')), out.slice(-1500));
                ctx.record('pre-build-ran', /shinobi-pre-build/.test(out), out.slice(-1500));
                ctx.record('assembly-name', existsSync(ctx.at('Fields', 'Lib', 'bin', 'Debug', t, 'Contoso.Fields.dll')));
                ctx.record('package-built', existsSync(ctx.at('Fields', 'Lib', 'bin', 'Debug', 'Contoso.Fields.Pkg.2.3.4.nupkg')));
                const { text: spec } = await ctx.file('Fields/Lib/obj/Debug/Contoso.Fields.Pkg.2.3.4.nuspec', s => /<\/package>/.test(s), 30);
                ctx.record('nuspec', /<authors>Ann<\/authors>/.test(spec) && /<description>Fields lib<\/description>/.test(spec) && /<license type="expression">MIT<\/license>/.test(spec)
                    && /<repository [^>]*url="https:\/\/example\.com\/debug"/.test(spec), spec);
            },
            expect: recorded(['only-crlf', 'original-lines-kept', 'added-tab-indented', 'build-succeeds', 'pre-build-ran', 'assembly-name', 'package-built', 'nuspec']),
        },
        {
            id: '5.45', title: 'Project Properties, Debug: the profile fields, Duplicate, a refused rename, Delete; launchSettings.json keeps its comment; dotnet run gets them', budget: 300,
            tour: {
                do: 'Right-click **App** > **Properties** > **Debug**: on App set Command line arguments `one two`, Working directory `..`, Launch browser, Launch URL `swagger`, App URL, Environment variables `MARK=a=b` and `SECOND=2`, untick Show dotnet run messages; on Tool set Executable; **Duplicate** App; **Rename** it to Tool; **Delete** it; run `dotnet run --project Fields/App --launch-profile App`.',
                expect: 'Each field lands in launchSettings.json (false for Show dotnet run messages, #118); Duplicate makes "App (copy)" with the same fields; Tool is refused and nothing written; Delete removes the copy; the file keeps its comment, $schema, x-custom and 2-space indentation; the app gets the arguments and MARK.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const page = await properties(ctx, 'App');
                ctx.record('app-tab-opens', !!page);
                await page.getByRole('tab', { name: 'Debug' }).click();
                const profiles = () => page.getByRole('listbox', { name: 'Launch profiles' }).getByRole('option').allTextContents();
                ctx.record('lists-app-tool', await ctx.waitFor(async () => { const o = (await profiles()).map(s => s.trim()); return o[0]?.startsWith('App') && o[1]?.startsWith('Tool'); }, 20, 250), json(await profiles()));
                const choose = name => page.getByRole('listbox', { name: 'Launch profiles' }).getByRole('option').filter({ hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) }).first().click();
                const parsed = () => { try { return JSON.parse(launchSettings(ctx).replace(/^\s*\/\/.*$/mg, '')); } catch { return undefined; } };
                const profile = name => parsed()?.profiles?.[name] ?? {};
                const type = async (id, value) => {
                    await page.locator(`#${id}`).fill(value);
                    // a text field writes when it is left; a textarea too (Enter adds a line)
                    await page.locator('#profile-heading').click();
                };
                const until = condition => ctx.waitFor(condition, 20, 250);
                await choose('App');
                await type('profile-commandLineArgs', 'one two');
                ctx.record('arguments', await until(() => profile('App').commandLineArgs === 'one two'), launchSettings(ctx));
                await type('profile-workingDirectory', '..');
                ctx.record('working-directory', await until(() => profile('App').workingDirectory === '..'), launchSettings(ctx));
                await page.locator('#profile-launchBrowser').click();
                ctx.record('launch-browser', await until(() => profile('App').launchBrowser === true), launchSettings(ctx));
                await type('profile-launchUrl', 'swagger');
                ctx.record('launch-url', await until(() => profile('App').launchUrl === 'swagger'), launchSettings(ctx));
                await type('profile-applicationUrl', 'http://localhost:5123');
                ctx.record('app-url', await until(() => profile('App').applicationUrl === 'http://localhost:5123'), launchSettings(ctx));
                await type('profile-environment', 'MARK=a=b\nSECOND=2');
                ctx.record('environment', await until(() => json(profile('App').environmentVariables) === json({ MARK: 'a=b', SECOND: '2' })), launchSettings(ctx));
                // without the key it is on (its default); unticked, false must be written or the box ticks itself again (#118)
                ctx.record('run-messages-default', await page.locator('#profile-dotnetRunMessages').isChecked());
                await page.locator('#profile-dotnetRunMessages').click();
                ctx.record('run-messages-false', await until(() => profile('App').dotnetRunMessages === false), launchSettings(ctx));
                ctx.record('run-messages-stays', await until(async () => !await page.locator('#profile-dotnetRunMessages').isChecked({ timeout: 1000 })));

                await choose('Tool');
                ctx.record('executable-field', await until(async () => await page.locator('#profile-executablePath').count() === 1));
                await type('profile-executablePath', 'tool-path');
                ctx.record('executable', await until(() => profile('Tool').executablePath === 'tool-path'), launchSettings(ctx));

                await choose('App');
                await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
                const name = page.getByLabel('Profile name');
                ctx.record('duplicate-proposes', await until(async () => await name.inputValue({ timeout: 1000 }).catch(() => '') === 'App (copy)'));
                await name.press('Enter');
                ctx.record('duplicate-writes', await until(() => profile('App (copy)').commandLineArgs === 'one two' && profile('App (copy)').environmentVariables?.MARK === 'a=b'), launchSettings(ctx));

                const beforeRename = launchSettings(ctx);
                await until(async () => ((await page.locator('[role=option][aria-selected=true]').innerText({ timeout: 1000 }).catch(() => '')).trim()).startsWith('App (copy)'));
                await page.getByRole('button', { name: 'Rename', exact: true }).click();
                await name.fill('Tool');
                await name.press('Enter');
                ctx.record('rename-refused', await ctx.waitFor(async () => /A profile named Tool already exists/.test(await page.locator('body').innerText({ timeout: 1000 })), 5, 250));
                await name.press('Escape');
                ctx.record('rename-writes-nothing', launchSettings(ctx) === beforeRename, launchSettings(ctx));

                await page.getByRole('button', { name: 'Delete', exact: true }).click();
                await page.getByRole('group', { name: 'Delete profile App (copy)?' }).getByRole('button', { name: 'Delete', exact: true }).click();
                ctx.record('delete-removes', await until(() => !!parsed() && !('App (copy)' in parsed().profiles)), launchSettings(ctx));
                const final = launchSettings(ctx);
                ctx.record('file-kept', /^\{\n {2}\/\/ the profiles the check edits\n {2}"\$schema": /.test(final) && /\n {6}"x-custom": 1/.test(final) && Object.keys(parsed()?.profiles ?? {}).join(',') === 'App,Tool', final);

                // the app's framework also where only a later runtime is installed (DOTNET_ROLL_FORWARD)
                const roll = process.env.DOTNET_ROLL_FORWARD;
                process.env.DOTNET_ROLL_FORWARD = 'Major';
                let run;
                try {
                    run = await ctx.L.sh({ ...ctx.ws, folder: ctx.at('Fields') }, 'dotnet run --project App --launch-profile App');
                } finally {
                    if (roll === undefined) delete process.env.DOTNET_ROLL_FORWARD; else process.env.DOTNET_ROLL_FORWARD = roll;
                }
                ctx.record('dotnet-run', /args=\[one\|two\] MARK=\[a=b\]/.test(run), run.slice(-800));
            },
            expect: recorded(['app-tab-opens', 'lists-app-tool', 'arguments', 'working-directory', 'launch-browser', 'launch-url', 'app-url', 'environment', 'run-messages-default',
                'run-messages-false', 'run-messages-stays', 'executable-field', 'executable', 'duplicate-proposes', 'duplicate-writes', 'rename-refused', 'rename-writes-nothing',
                'delete-removes', 'file-kept', 'dotnet-run']),
        },
        {
            id: '5.46', title: 'Clean-up: Contoso.slnx opened again; no Fields folder', budget: 120,
            tour: { do: '(**.NET: Open Solution...** > Contoso; the Fields folder deleted)', expect: 'The tree shows Contoso.' },
            run: async ctx => {
                await freshP6(ctx, fresh);
                if (await root(ctx) !== 'Contoso') {
                    await command(ctx, '.NET: Open Solution...');
                    await ctx.L.pickQuick(ctx.win, /^Contoso\b/);
                }
                await ctx.waitFor(async () => await root(ctx) === 'Contoso', 60, 250);
                files.restore(ctx);
                rmSync(ctx.at('Fields'), { recursive: true, force: true });
                rmSync(ctx.at('Fields.slnx'), { force: true });
            },
            expect: [{
                id: '5.46/contoso-again',
                check: async ctx => ({ ok: await ctx.waitFor(async () => await root(ctx) === 'Contoso' && !existsSync(join(ctx.ws.folder, 'Fields')) && !existsSync(join(ctx.ws.folder, 'Fields.slnx')), 30, 250), detail: await root(ctx) }),
            }],
        },
    ],
};
