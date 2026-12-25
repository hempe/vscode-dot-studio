// Side tour S-chinese-unavailable: check-refactorings-chinese.mjs's second part. VS Code in Chinese (`launch.locale: 'zh-cn'`) with the
// extension from a copy whose refactoring assemblies are renamed (`launch.extensionCopy: 'without-refactorings'`) on
// src/__fixtures__/refactorings: the warning that the refactorings cannot run, its Report Issue button and the Ctrl+. entries, in Chinese
// (the texts read from l10n/bundle.l10n.zh-cn.json by their English keys). The English tour: side/refactorings-unavailable.mjs.
import { recorded } from '../steps-lib.mjs';
import { R, UNAVAILABLE_SLUGS, unavailableWarning } from '../helpers/p12.mjs';

const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WARNING = 'The refactorings of Shinobi .NET Studio cannot run in the language server of {0}, so Ctrl+. shows only the server\'s own. Everything else works; an update of Shinobi .NET Studio will support this version.';
const OURS = ['Extract superclass (choose members)...', 'Extract class (choose members)...', 'Extract members to partial class...', 'Pull members up...', 'Use base type where possible...'];

export default {
    id: 'S-chinese-unavailable', title: 'Refactorings that cannot load, in Chinese', from: 'fixture:refactorings',
    leaves: 'Refactor.slnx loaded in Chinese with the extension copy without its refactorings',
    launch: { csharp: true, ownHome: true, locale: 'zh-cn', extensionCopy: 'without-refactorings' },
    steps: [
        {
            id: 'S-chinese-unavailable.1', title: 'The C# language server loads Refactor.slnx (the copy without the assemblies)', budget: 300,
            tour: { do: 'Wait for the C# server.', expect: 'Its log says it loaded the projects (in Chinese).', doc: 'docs/enhanced-refactorings.md' },
            run: async ctx => {
                await ctx.win.locator('.part.activitybar').first().waitFor({ timeout: 60000 });
                ctx.record('server-loaded', await (await R()).waitForCSharp(ctx.ws, ctx.win));
            },
            expect: recorded(['server-loaded']),
        },
        {
            id: 'S-chinese-unavailable.2', title: 'The warning, Report Issue and the Ctrl+. entries in Chinese', budget: 240,
            tour: {
                do: 'Open **Zoo.Core/Animals/Dog.cs**, Ctrl+. on **Dog**; then on **Cat** twice; in the notification centre click the Chinese **Report Issue**.',
                expect: 'The server\'s own 提取接口... but none of ours; the warning in Chinese once, naming the C# extension and its version; the new issue\'s address names it.',
                doc: 'docs/enhanced-refactorings.md',
            },
            run: async ctx => {
                const zh = (key, ...args) => ctx.L.zh(key, ...args);
                // the warning's text before the C# extension's name and version ({0})
                const [start] = zh(WARNING, '\u0000').split('\u0000');
                await unavailableWarning(ctx, {
                    warning: new RegExp(escape(start.trim())), report: zh('Report Issue'), full: version => zh(WARNING, version),
                    // the server's own entries are translated by the C# extension (提取接口... = Extract interface...); ours come from the bundle
                    serverOwn: /^(提取接口|提取基类)\.\.\./,
                    ours: new RegExp(`^(${OURS.map(key => escape(zh(key))).join('|')}|Extract superclass|Pull members up)`),
                });
            },
            expect: recorded(UNAVAILABLE_SLUGS),
        },
    ],
};
