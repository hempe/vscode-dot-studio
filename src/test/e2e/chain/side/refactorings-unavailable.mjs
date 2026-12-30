// Side tour S-refactorings-unavailable: the refactorings cannot load (check-refactorings-unavailable.mjs and lib-refactor.mjs's
// checkUnavailableWarning). VS Code starts the extension from a copy whose refactoring assemblies are renamed (`launch.extensionCopy:
// 'without-refactorings'`) on src/__fixtures__/refactorings: the first Ctrl+. on a class shows the warning "The refactorings of Shinobi
// .NET Studio cannot run in the language server of ..." once; Ctrl+. still lists the server's own refactorings and none of ours; Report
// Issue opens a GitHub issue with the C# extension's version (the URL recorded in VS Code's main process, no browser); the Solution
// Explorer keeps working. The same in Chinese: side/chinese-unavailable.mjs.
import { json, recorded } from '../steps-lib.mjs';
import { R, UNAVAILABLE_SLUGS, unavailableWarning } from '../helpers/p12.mjs';

export default {
    id: 'S-refactorings-unavailable', title: 'Refactorings that cannot load', from: 'fixture:refactorings',
    leaves: 'Refactor.slnx loaded with the extension copy without its refactorings',
    launch: { csharp: true, ownHome: true, extensionCopy: 'without-refactorings' },
    steps: [
        {
            id: 'S-refactorings-unavailable.1', title: 'The C# language server loads Refactor.slnx (the extension without its refactoring assemblies)', budget: 300,
            tour: { do: 'Open the Solution Explorer and wait for the C# server.', expect: 'The server says it loaded the projects.', doc: 'docs/enhanced-refactorings.md' },
            run: async ctx => {
                await ctx.tree();
                ctx.record('server-loaded', await (await R()).waitForCSharp(ctx.ws, ctx.win));
            },
            expect: recorded(['server-loaded']),
        },
        {
            id: 'S-refactorings-unavailable.2', title: 'Ctrl+. on a class: the server\'s own refactorings, none of ours, the warning once; Report Issue opens a GitHub issue with the C# version', budget: 240,
            tour: {
                do: 'Open **Zoo.Core/Animals/Dog.cs**, Ctrl+. on **Dog**; then on **Cat** twice; in the notification centre click **Report Issue**.',
                expect: 'Extract interface... and Extract base class... but none of ours; "The refactorings of Shinobi .NET Studio cannot run in the language server of ms-dotnettools.csharp ..." once; the new issue\'s address names the C# version.',
                doc: 'docs/enhanced-refactorings.md',
            },
            run: async ctx => {
                await unavailableWarning(ctx, {
                    warning: /The refactorings of Shinobi \.NET Studio cannot run in the language server/, report: 'Report Issue',
                    full: version => `The refactorings of Shinobi .NET Studio cannot run in the language server of ${version}, so Ctrl+. shows only the server's own. Everything else works; an update of Shinobi .NET Studio will support this version.`,
                });
            },
            expect: recorded(UNAVAILABLE_SLUGS),
        },
        {
            id: 'S-refactorings-unavailable.3', title: 'The Solution Explorer still shows the solution', budget: 120,
            tour: { do: 'Expand **Refactor** in the Solution Explorer.', expect: 'Zoo.Core and Zoo.App.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Refactor']);
                const names = (await ctx.L.rows(tree)).map(row => row.name);
                ctx.record('tree-shows-solution', names.some(name => /Zoo\.Core/.test(name)) && names.some(name => /Zoo\.App/.test(name)), json(names));
            },
            expect: recorded(['tree-shows-solution']),
        },
    ],
};
