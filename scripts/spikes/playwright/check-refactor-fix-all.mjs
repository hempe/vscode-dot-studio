// docs/manual-testing.md: two quick actions of the C# language server that the docs count on (the extension adds none of its own):
// - Fix all occurrences: with IDE0090 ("new expression can be simplified") at suggestion in `.editorconfig`, Ctrl+. on one of three
//   `List<int> x = new List<int>();` in Lists.cs lists the fix-all entries for the document, the project and the solution; Document
//   (a quick pick of the C# extension after "Fix All: Use 'new(...)'") changes the three in Lists.cs and not the one in More.cs (same
//   project); Project from More.cs then changes More.cs and Other.cs, which is not open.
// - Sort usings: Ctrl+. on the first of unsorted usings lists the server's "Sort usings"; applied, the usings are sorted (System first).
// Needs the C# extension (csharp: true).
import { launch, openSolutionExplorer, settle, check, part, runCommand, quickInput, quickItems, pickQuick } from './lib.mjs';
import { prepareRefactorings, waitForCSharp, read, waitForText, cursorAt, codeActions, runCodeAction } from './lib-refactor.mjs';

const LISTS = 'Zoo.Core/Style/Lists.cs';
const MORE = 'Zoo.Core/Style/More.cs';
const OTHER = 'Zoo.Core/Style/Other.cs';
const USINGS = 'Zoo.Core/Style/Usings.cs';
const FIX_ALL = /^Fix All: Use 'new\(\.\.\.\)'/;
const ws = prepareRefactorings({}, {
    '.editorconfig': [
        'root = true', '', '[*.cs]',
        'csharp_style_implicit_object_creation_when_type_is_apparent = true:suggestion',
        'dotnet_diagnostic.IDE0090.severity = suggestion', '',
    ].join('\n'),
    [LISTS]: [
        'namespace Zoo.Style;', '',
        'public class Lists', '{',
        '    public int Count()', '    {',
        '        List<int> first = new List<int>();',
        '        List<int> second = new List<int>();',
        '        List<int> third = new List<int>();',
        '        return first.Count + second.Count + third.Count;',
        '    }', '}', '',
    ].join('\n'),
    [MORE]: [
        'namespace Zoo.Style;', '',
        'public class More', '{',
        '    public int Count()', '    {',
        '        List<int> other = new List<int>();',
        '        return other.Count;',
        '    }', '}', '',
    ].join('\n'),
    [OTHER]: [
        'namespace Zoo.Style;', '',
        'public class Other', '{',
        '    public List<int> Make()', '    {',
        '        List<int> another = new List<int>();',
        '        return another;',
        '    }', '}', '',
    ].join('\n'),
    [USINGS]: [
        'using System.Text;',
        'using Zoo.Animals;',
        'using System.Collections.Concurrent;',
        'using System;', '',
        'namespace Zoo.Style;', '',
        'public class Usings', '{',
        '    public string Make(Dog dog) => new StringBuilder(dog.Name).Append(new ConcurrentBag<int>().Count).Append(Math.Max(1, 2)).ToString();',
        '}', '',
    ].join('\n'),
});

/** File: Save All every two seconds until the file's text on disk matches (an edit of the server arrives a moment after the pick) */
async function savedText(path, pattern, seconds = 40) {
    for (let i = 0; i < seconds / 2; i++) {
        await runCommand(win, 'File: Save All');
        const text = await waitForText(win, ws, path, pattern, 2);
        if (pattern.test(text)) return text;
    }
    return read(ws, path);
}

const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));

    await part('fix all', async () => {
        await cursorAt(win, ws, LISTS, 'new List<int>()', 1);
        // The fix-all entries come with the fix itself; the server needs the diagnostic first (a moment after the file opened)
        const items = await codeActions(win, FIX_ALL, 20);
        await win.keyboard.press('Escape');
        check('Ctrl+. on IDE0090 lists "Fix All: Use \'new(...)\'"', items.some(item => FIX_ALL.test(item)), JSON.stringify(items));
        // The scope is asked in a quick pick after the entry (the C# extension's own)
        await runCodeAction(win, FIX_ALL);
        await quickInput(win, 15);
        const scopes = (await quickItems(win)).map(item => item.replace(/\s+/g, ' ').trim());
        console.log(`      the scopes: ${JSON.stringify(scopes)}`);
        for (const scope of ['Document', 'Project', 'Solution']) {
            check(`it offers to fix all occurrences in the ${scope.toLowerCase()}`, scopes.some(item => new RegExp(`\\b${scope}\\b`, 'i').test(item)), JSON.stringify(scopes));
        }
        await pickQuick(win, /\bDocument\b/i);
        // the fix-all is an edit of the open editor that comes a moment after the pick: save until it is on disk
        const lists = await savedText(LISTS, /List<int> third = new\(\);/);
        check('Document: the three in Lists.cs become new()', ['first', 'second', 'third'].every(name => lists.includes(`List<int> ${name} = new();`)), lists);
        check('and More.cs (same project) stays', read(ws, MORE).includes('List<int> other = new List<int>();'), read(ws, MORE));

        // Project from More.cs: More.cs and Other.cs (not open) change
        await cursorAt(win, ws, MORE, 'new List<int>()', 1);
        await runCodeAction(win, FIX_ALL, 20);
        await pickQuick(win, /\bProject\b/i);
        const other = await savedText(OTHER, /new\(\);/);
        check('Project: More.cs and Other.cs (not open) change too', read(ws, MORE).includes('List<int> other = new();') && other.includes('List<int> another = new();'), `${read(ws, MORE)}\n${other}`);
    });

    await part('sort usings', async () => {
        await cursorAt(win, ws, USINGS, 'using System.Text;', 7);
        const items = await codeActions(win, /Sort usings/i, 15);
        console.log(`      Ctrl+. lists: ${JSON.stringify(items)}`);
        check('Ctrl+. on the usings lists "Sort usings"', items.some(item => /Sort usings/i.test(item)), JSON.stringify(items));
        await win.keyboard.press('Escape');
        await runCodeAction(win, /^Sort usings/i);
        const text = await savedText(USINGS, /^using System;\nusing System\.Collections\.Concurrent;/);
        const usings = text.split('\n').filter(line => line.startsWith('using '));
        check('the usings are sorted, System first', JSON.stringify(usings) === JSON.stringify(['using System;', 'using System.Collections.Concurrent;', 'using System.Text;', 'using Zoo.Animals;']), JSON.stringify(usings));
    });
} finally {
    await app.close();
}
