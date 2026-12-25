// Side tour S-tree-solutions: a second solution in Contoso's folder (Other.slnx, Shop.Core only). The Configuration Manager and Configure
// Startup Projects tabs, open on Contoso, follow .NET: Open Solution... to Other: their lists show Other's projects, an edit of Other.slnx
// reaches the tab and one of Contoso.slnx no longer does (ported from check-tabs-follow-solution.mjs). A side tour (P2): its own VS Code on a
// fresh copy of Contoso, without the C# extension, as the check ran.
//
// The check wrote Other.slnx before VS Code started and picked Contoso in the question which solution to open (not asserted); here .1 writes
// it while Contoso is open, which leaves Contoso the open solution.
import { readFileSync, writeFileSync } from 'node:fs';
import { json, recorded } from '../steps-lib.mjs';

const OTHER = `<Solution>
  <Configurations>
    <BuildType Name="Debug" />
    <BuildType Name="Release" />
  </Configurations>
  <Project Path="src/Shop.Core/Shop.Core.csproj" />
</Solution>
`;
const bodyText = frame => frame.locator('body').innerText().catch(() => '');
const rootRow = async ctx => (await (await ctx.tree()).locator('.tree-node .node-name').first().textContent().catch(() => '')).trim();

export default {
    id: 'S-tree-solutions', title: 'Tabs follow Open Solution...', from: 'contoso',
    leaves: 'Other.slnx open in the Solution Explorer, Contoso.slnx with a configuration OldOne, Other.slnx with NewOne',
    steps: [
        {
            id: 'S-tree-solutions.1', title: 'Configuration Manager and Configure Startup Projects open on Contoso', budget: 180,
            tour: {
                do: 'Add `Other.slnx` (Shop.Core only) next to Contoso.slnx; run **.NET: Configuration Manager...** and **.NET: Configure Startup Projects...**.',
                expect: "The Configuration Manager's grid lists Shop.Web; the startup projects tab shows the single and multiple startup choices.",
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                // Contoso loaded first: with two solutions in the folder at the start the extension asks which one to open
                if (!await ctx.waitFor(async () => await rootRow(ctx) === 'Contoso', 60)) throw new Error(`before Other.slnx: the tree's root is "${await rootRow(ctx)}"`);
                writeFileSync(ctx.at('Other.slnx'), OTHER);
                await ctx.L.runCommand(ctx.win, '.NET: Configuration Manager...');
                ctx.state.cm = await ctx.L.findFrame(ctx.win, /Configuration Manager[\s\S]*Project contexts/, 40);
                ctx.record('configuration-manager-on-contoso', !!ctx.state.cm && await ctx.waitFor(async () => /Shop\.Web/.test(await bodyText(ctx.state.cm)), 20),
                    ctx.state.cm ? (await bodyText(ctx.state.cm)).slice(0, 400) : 'no Configuration Manager');
                await ctx.L.runCommand(ctx.win, '.NET: Configure Startup Projects...');
                const startupTab = await ctx.L.findFrame(ctx.win, /Startup/i, 40);
                ctx.record('startup-projects-open', !!startupTab, json(await ctx.L.editorTabs(ctx.win)));
                // both tabs are in the window: the startup one found by what only it shows
                ctx.state.startup = await ctx.L.findFrame(ctx.win, /Single startup project|Multiple startup projects/i, 30);
                ctx.record('startup-choices', !!ctx.state.startup, json(await ctx.L.editorTabs(ctx.win)));
            },
            expect: recorded(['configuration-manager-on-contoso', 'startup-projects-open', 'startup-choices']),
        },
        {
            id: 'S-tree-solutions.2', title: '.NET: Open Solution... Other: the tree and both tabs switch to Other', budget: 120,
            tour: {
                do: 'Run **.NET: Open Solution...** and pick **Other.slnx**.',
                expect: "The Solution Explorer shows Other; the Configuration Manager's grid lists only Shop.Core; the startup projects tab no longer lists Contoso's projects.",
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                await ctx.L.runCommand(ctx.win, '.NET: Open Solution...');
                await ctx.L.pickQuick(ctx.win, /^Other\.slnx/);
                ctx.record('switched-to-other', await ctx.waitFor(async () => await rootRow(ctx) === 'Other', 30), await rootRow(ctx));
                const grid = () => bodyText(ctx.state.cm);
                ctx.record('grid-lists-only-other', await ctx.waitFor(async () => { const text = await grid(); return !/Shop\.Web/.test(text) && /Shop\.Core/.test(text); }, 20), (await grid()).slice(0, 400));
                if (ctx.state.startup) {
                    ctx.record('startup-no-contoso-projects', await ctx.waitFor(async () => !/Shop\.Web/.test(await bodyText(ctx.state.startup)), 20), (await bodyText(ctx.state.startup)).slice(0, 400));
                } else {
                    ctx.record('startup-no-contoso-projects', false, 'the startup projects tab was not found in .1');
                }
            },
            expect: recorded(['switched-to-other', 'grid-lists-only-other', 'startup-no-contoso-projects']),
        },
        {
            id: 'S-tree-solutions.3', title: "Edit Configurations... lists Other's configurations; an edit of Other.slnx shows, one of Contoso.slnx does not", budget: 120,
            tour: {
                do: "Back on the Configuration Manager tab, click **Edit Configurations...**; add a configuration OldOne to Contoso.slnx and NewOne to Other.slnx outside VS Code.",
                expect: 'The list shows Debug and Release; NewOne appears in it, OldOne never does.',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                const cm = ctx.state.cm;
                await ctx.win.getByRole('tab', { name: /Configuration Manager/ }).first().click();
                await cm.getByRole('button', { name: 'Edit Configurations...' }).click();
                const names = async () => (await cm.locator('.names').innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ');
                ctx.record('lists-other-configurations', await ctx.waitFor(async () => { const shown = await names(); return /Debug/.test(shown) && /Release/.test(shown); }, 20), await names());
                // Contoso's edit first, Other's after it: once NewOne shows, an OldOne that were to reach the tab would have too (no fixed wait)
                writeFileSync(ctx.at('Contoso.slnx'), readFileSync(ctx.at('Contoso.slnx'), 'utf8').replace('<Solution>', '<Solution>\n  <Configurations>\n    <BuildType Name="Debug" />\n    <BuildType Name="Release" />\n    <BuildType Name="OldOne" />\n  </Configurations>'));
                writeFileSync(ctx.at('Other.slnx'), OTHER.replace('<BuildType Name="Release" />', '<BuildType Name="Release" />\n    <BuildType Name="NewOne" />'));
                ctx.record('other-edit-shows', await ctx.waitFor(async () => /NewOne/.test(await names()), 15), await names());
                ctx.record('contoso-edit-does-not', !/OldOne/.test(await names()), await names());
            },
            expect: recorded(['lists-other-configurations', 'other-edit-shows', 'contoso-edit-does-not']),
        },
    ],
};
