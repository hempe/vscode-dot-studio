// Chapter 5, part c: the rest of check-project-properties.mjs on Shop.Web (moved in nearly as it was: its assertions recorded with
// ctx.record; 5.1-5.7 have its first parts): a Description typed, confirmed and cleared at once ends cleared (#104); a post-build event
// typed in the page runs when Shop.Web is built from its menu; with Shop.Web.csproj open in an editor a change from the tab lands there
// unsaved, Ctrl+Z undoes it and after Ctrl+S MSBuild evaluates again; the Debug page's new, renamed and deleted profile in
// launchSettings.json; the Package page's Authors inherited from a Directory.Build.props (5.24: read only, Inherited, the file named;
// Override here and Clear).
// Every step is a detour: the workspace is the sample again after each.
import { writeFileSync } from 'node:fs';
import { fresh, json, openToSrc, recorded } from '../steps-lib.mjs';
import { dirty, focusEditor, tab, text, command, freshP6 } from '../helpers/p6.mjs';

const CSPROJ = 'src/Shop.Web/Shop.Web.csproj';
const LAUNCH = 'src/Shop.Web/Properties/launchSettings.json';
const TAB = 'Shop.Web Properties';
const csproj = ctx => text(ctx, CSPROJ);
const launchSettings = ctx => text(ctx, LAUNCH);
/** check-project-properties' Directory.Build.props: Authors for every project of the sample */
const DIRECTORY_BUILD_PROPS_AUTHORS = '<Project>\n  <PropertyGroup>\n    <Authors>Contoso</Authors>\n  </PropertyGroup>\n</Project>\n';

/** Shop.Web's Properties tab from its menu in the Solution Explorer, on `page` (Application, Build, Package, Debug) */
async function propertiesOf(ctx, page) {
    await freshP6(ctx, fresh);
    const tree = await ctx.tree();
    await openToSrc(ctx, tree);
    await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Properties']);
    const frame = await ctx.L.findFrame(ctx.win, /Shop\.Web\s+Configuration: Debug/, 30);
    if (!frame) throw new Error('the Properties tab did not open');
    if (page) await frame.getByRole('tab', { name: page }).click();
    return { frame, tree };
}
/** Picks a value of the page's Select (button + listbox) */
async function pick(frame, id, value) {
    await frame.locator(`#${id}`).click();
    await frame.getByRole('option', { name: value, exact: true }).click();
}
const nullableShown = frame => frame.locator('#property-Nullable').innerText({ timeout: 1000 }).then(t => t.trim(), () => '');

export default {
    id: 5, title: 'Project settings', from: 'checkpoint-2',
    steps: [
        {
            id: '5.20', title: 'A Description typed, confirmed with Enter and cleared at once ends cleared in the project file (#104)', budget: 120, detour: true,
            tour: {
                do: 'On Shop.Web\'s **Package** page type `Quick shop` into **Description**, press Enter, empty the field and press Enter at once.',
                expect: 'Shop.Web.csproj has no Description; the field stays empty.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                const { frame } = await propertiesOf(ctx, 'Package');
                const description = frame.locator('#property-Description');
                await description.click();
                await description.fill('Quick shop');
                await description.press('Enter');
                await description.fill('');
                await description.press('Enter');
                // a cleared field that was not sent would leave <Description>Quick shop</Description>: the first write lands within 3 s, so
                // the file must be without it for all of that time
                const appeared = await ctx.waitFor(() => /Quick shop/.test(csproj(ctx)), 3, 250);
                ctx.record('description-cleared', await ctx.waitFor(() => !/Quick shop/.test(csproj(ctx)), 20, 250), `${appeared ? 'written, then ' : ''}${csproj(ctx)}`);
                ctx.record('field-empty', await description.inputValue().catch(() => '?') === '', await description.inputValue().catch(() => '?'));
            },
            expect: recorded(['description-cleared', 'field-empty']),
        },
        {
            id: '5.21', title: 'A post-build event typed in the page runs when Shop.Web is built from its menu', budget: 420, detour: true,
            tour: {
                do: 'On Shop.Web\'s **Build** page type `echo shinobi-post-build` into **Post-build event** and leave the field; right-click **Shop.Web** > **Build**.',
                expect: 'The build task ends and its output in the terminal has the line shinobi-post-build.',
                doc: 'docs/project-properties.md#build-events',
            },
            run: async ctx => {
                const { frame, tree } = await propertiesOf(ctx, 'Build');
                const post = frame.getByLabel('Post-build event', { exact: true });
                await post.click();
                await post.fill('echo shinobi-post-build');
                // written when the field is left (Enter adds a line)
                await frame.getByLabel('Pre-build event', { exact: true }).click();
                const written = await ctx.file(CSPROJ, t => t.includes('echo shinobi-post-build'), 30);
                if (!written.ok) throw new Error(`the post-build event was not written: ${written.text}`);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Build']);
                // the terminal draws only the rows in view and the build's warnings scroll the echo out of it: once the task has ended, its
                // whole buffer through Select All and Copy
                const ended = await ctx.waitFor(async () => /Terminal will be reused|press any key to close/i.test(await ctx.L.terminalText(ctx.win)), 300, 1000);
                ctx.record('build-task-ends', ended, (await ctx.L.terminalText(ctx.win)).slice(-400));
                let output = '';
                const ran = await ctx.waitFor(async () => {
                    await command(ctx, 'Terminal: Select All');
                    await command(ctx, 'Terminal: Copy Selection');
                    output = await ctx.app.evaluate(({ clipboard }) => clipboard.readText());
                    return /^\s*shinobi-post-build\s*$/m.test(output);
                }, 20, 1000);
                ctx.record('post-build-runs', ran, output.slice(-800));
            },
            expect: recorded(['build-task-ends', 'post-build-runs']),
        },
        {
            id: '5.22', title: 'With Shop.Web.csproj open, a change from the tab lands in the editor unsaved; Ctrl+Z undoes it, Ctrl+S saves and MSBuild evaluates again', budget: 240, detour: true,
            tour: {
                do: 'Open Shop.Web.csproj in an editor; on the Properties tab\'s **Build** page pick Nullable **warnings**; press Ctrl+Z in the project file; pick **warnings** again and press Ctrl+S there.',
                expect: 'The project file\'s tab gets dirty, the file on disk stays, the Properties tab says the project file has unsaved changes and shows warnings; Ctrl+Z puts enable back; Ctrl+S writes warnings to disk, the unsaved line goes, MSBuild is asked again and answers.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                const { frame } = await propertiesOf(ctx, 'Build');
                // the project file in an editor of the same group, then back to the Properties tab
                await ctx.win.keyboard.press('Control+p');
                await ctx.win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                await ctx.win.keyboard.type('Shop.Web.csproj');
                await ctx.win.locator('.quick-input-list .monaco-list-row').filter({ hasText: 'Shop.Web.csproj' }).first().waitFor({ timeout: 10000 });
                await ctx.win.keyboard.press('Enter');
                await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('Shop.Web.csproj'), 10, 250);
                await tab(ctx, TAB).click();
                await ctx.waitFor(async () => (await nullableShown(frame)) === 'enable', 30, 250);
                const onDisk = csproj(ctx);
                await pick(frame, 'property-Nullable', 'warnings');
                ctx.record('editor-dirty', await ctx.waitFor(() => dirty(ctx, 'Shop.Web.csproj'), 20, 250), await tab(ctx, 'Shop.Web.csproj').getAttribute('class').catch(() => ''));
                ctx.record('disk-unchanged', csproj(ctx) === onDisk, csproj(ctx));
                const outdated = frame.getByText('The project file has unsaved changes', { exact: false });
                ctx.record('unsaved-line', await ctx.waitFor(async () => await outdated.count() > 0, 20, 250));
                ctx.record('field-new-value', await nullableShown(frame) === 'warnings', await nullableShown(frame));

                // Ctrl+Z in the editor undoes it
                await focusEditor(ctx, 'Shop.Web.csproj');
                await ctx.win.keyboard.press('Control+z');
                ctx.record('undo-not-dirty', await ctx.waitFor(async () => !await dirty(ctx, 'Shop.Web.csproj'), 10, 250), await tab(ctx, 'Shop.Web.csproj').getAttribute('class').catch(() => ''));
                await tab(ctx, TAB).click();
                // the sample declares enable (the old check's own project had disable from its part before)
                ctx.record('tab-file-value', await ctx.waitFor(async () => await nullableShown(frame) === 'enable', 10, 250), await nullableShown(frame));

                // again, then Ctrl+S: on disk, and MSBuild evaluates the saved file
                await pick(frame, 'property-Nullable', 'warnings');
                await ctx.waitFor(() => dirty(ctx, 'Shop.Web.csproj'), 20, 250);
                // a watcher in the page: the 'Asking MSBuild' line must show up after the save (a new evaluation), not only the unsaved
                // line go away
                await frame.evaluate(() => {
                    window.__askedMsbuild = false;
                    const look = () => { if (document.body.innerText.includes('Asking MSBuild')) window.__askedMsbuild = true; };
                    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
                });
                await focusEditor(ctx, 'Shop.Web.csproj');
                await ctx.win.keyboard.press('Control+s');
                ctx.record('ctrl-s-writes', (await ctx.file(CSPROJ, t => /<Nullable>warnings<\/Nullable>/.test(t), 20)).ok, csproj(ctx));
                await tab(ctx, TAB).click();
                ctx.record('unsaved-line-goes', await ctx.waitFor(async () => await outdated.count() === 0, 30, 250));
                ctx.record('msbuild-asked', await ctx.waitFor(() => frame.evaluate(() => window.__askedMsbuild === true), 10, 250));
                const asking = frame.getByText('Asking MSBuild', { exact: false });
                ctx.record('msbuild-answers', await ctx.waitFor(async () => await asking.count() === 0 && await frame.getByText('MSBuild did not answer', { exact: false }).count() === 0, 60, 500));
            },
            expect: recorded(['editor-dirty', 'disk-unchanged', 'unsaved-line', 'field-new-value', 'undo-not-dirty', 'tab-file-value', 'ctrl-s-writes', 'unsaved-line-goes', 'msbuild-asked', 'msbuild-answers']),
        },
        {
            id: '5.23', title: 'Debug page: a profile typed in the page, renamed and deleted (with the page\'s own question) reaches launchSettings.json', budget: 150, detour: true,
            tour: {
                do: 'On Shop.Web\'s **Debug** page click **New profile**, type `Staging` and Enter; **Rename** it to `Qa`; **Delete** it and confirm in the page.',
                expect: 'The list has http and https; Staging lands in launchSettings.json and is selected; renamed, the file has Qa and no Staging; deleted after the page asks, Qa is gone from the file and the list, http and https stay.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                const { frame } = await propertiesOf(ctx, 'Debug');
                const options = () => frame.getByRole('listbox', { name: 'Launch profiles' }).getByRole('option').allTextContents();
                ctx.record('lists-http-https', await ctx.waitFor(async () => { const o = await options(); return o.includes('http') && o.includes('https'); }, 20, 250), json(await options()));
                await frame.getByRole('button', { name: 'New profile' }).click();
                const name = frame.getByLabel('Profile name');
                await name.fill('Staging');
                await name.press('Enter');
                ctx.record('new-profile-written', await ctx.waitFor(() => /"Staging"\s*:/.test(launchSettings(ctx)), 20, 250), launchSettings(ctx));
                const selected = () => frame.locator('[role=option][aria-selected=true]').innerText({ timeout: 1000 }).then(t => t.trim(), () => '');
                ctx.record('new-selected', await ctx.waitFor(async () => await selected() === 'Staging', 20, 250), await selected());

                await frame.getByRole('button', { name: 'Rename', exact: true }).click();
                await name.fill('Qa');
                await name.press('Enter');
                ctx.record('renamed-written', await ctx.waitFor(() => /"Qa"\s*:/.test(launchSettings(ctx)) && !/"Staging"/.test(launchSettings(ctx)), 20, 250), launchSettings(ctx));
                ctx.record('renamed-selected', await ctx.waitFor(async () => await selected() === 'Qa', 20, 250), await selected());

                await frame.getByRole('button', { name: 'Delete', exact: true }).click();
                const question = frame.getByRole('group', { name: 'Delete profile Qa?' });
                ctx.record('delete-asks', await ctx.waitFor(async () => await question.count() === 1, 5, 250));
                await question.getByRole('button', { name: 'Delete', exact: true }).click();
                ctx.record('deleted-written', await ctx.waitFor(() => !/"Qa"/.test(launchSettings(ctx)) && /"http"\s*:/.test(launchSettings(ctx)) && /"https"\s*:/.test(launchSettings(ctx)), 20, 250), launchSettings(ctx));
                ctx.record('list-follows', await ctx.waitFor(async () => !(await options()).includes('Qa'), 20, 250), json(await options()));
            },
            expect: recorded(['lists-http-https', 'new-profile-written', 'new-selected', 'renamed-written', 'renamed-selected', 'delete-asks', 'deleted-written', 'list-follows']),
        },
        {
            id: '5.24', title: 'Package page: Authors from a Directory.Build.props is read only, Inherited, with the file named; Override here and Clear', budget: 120, detour: true,
            tour: {
                do: 'Add a Directory.Build.props with `<Authors>Contoso</Authors>`; open Shop.Web\'s **Properties** > **Package**; click **Override here** at Authors, then **Clear**.',
                expect: 'Authors shows "Contoso", read only, marked Inherited, with a button named Directory.Build.props; Override here adds `<Authors>Contoso</Authors>` to Shop.Web.csproj and the field becomes editable, Set here; Clear removes it and the field is Inherited again.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                writeFileSync(ctx.at('Directory.Build.props'), DIRECTORY_BUILD_PROPS_AUTHORS);
                const { frame } = await propertiesOf(ctx, 'Package');
                const input = frame.locator('#property-Authors');
                const authors = frame.locator('.pp-field').filter({ has: input });
                const fieldText = () => authors.innerText({ timeout: 1000 }).then(t => t.replace(/\s+/g, ' '), () => '');
                ctx.record('authors-inherited-value', await ctx.waitFor(async () => await input.inputValue({ timeout: 1000 }).catch(() => '') === 'Contoso', 30, 250), await input.inputValue().catch(() => ''));
                ctx.record('authors-read-only-inherited', await ctx.waitFor(async () => await input.evaluate(e => e.readOnly, undefined, { timeout: 1000 }).catch(() => false) && /Inherited/.test(await fieldText()), 15, 250), await fieldText());
                ctx.record('authors-file-named', await ctx.waitFor(async () => await authors.getByRole('button', { name: 'Directory.Build.props' }).count() === 1, 15, 250), await fieldText());
                await authors.getByRole('button', { name: 'Override here' }).click();
                ctx.record('authors-override-writes', (await ctx.file(CSPROJ, t => /<Authors>Contoso<\/Authors>/.test(t), 30)).ok, csproj(ctx));
                ctx.record('authors-override-editable', await ctx.waitFor(async () => !await input.evaluate(e => e.readOnly, undefined, { timeout: 1000 }).catch(() => true) && /Set here/.test(await fieldText()), 30, 250), await fieldText());
                await authors.getByRole('button', { name: 'Clear Authors' }).click();
                ctx.record('authors-clear-removes', (await ctx.file(CSPROJ, t => !/<Authors>/.test(t), 30)).ok, csproj(ctx));
                ctx.record('authors-inherited-again', await ctx.waitFor(async () => /Inherited/.test(await fieldText()), 30, 250), await fieldText());
            },
            expect: recorded(['authors-inherited-value', 'authors-read-only-inherited', 'authors-file-named', 'authors-override-writes', 'authors-override-editable', 'authors-clear-removes', 'authors-inherited-again']),
        },
    ],
};
