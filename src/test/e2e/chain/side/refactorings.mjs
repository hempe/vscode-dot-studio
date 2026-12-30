// Side tour S-refactorings: the enhanced refactorings of the editor's Ctrl+. menu on src/__fixtures__/refactorings (Zoo.Core, Zoo.App),
// with the C# extension. The checks check-refactor-pull-up, -push-down, -convert-type, -use-base-type, -forms, -fix-all and the first part
// of -real-solution moved in nearly as they were (lift and shift, P12): each check is a group of steps, one per part() of the check, and
// starts with a step that puts the fixture back as at the tour's start (backToStart: each check began on a fresh copy) and writes the
// check's own files. Chapter 9 makes the same refactorings on Contoso for the images; these steps keep the checks' cases (refusals, CS0534,
// another project, the build afterwards). The second part of check-refactor-real-solution (Use Base Type on Contoso) is not here: it
// needs Contoso. A HOME of its own (`ownHome`): the C# server's restore and the builds never read the user's NuGet.Config. The extension
// logs at debug (`--log`): Extract Interface's step reads which of our assemblies answered.
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { csharpSettled, fresh, json, recorded, runIn } from '../steps-lib.mjs';
import { R, backToStart, escAndCancel, escAndCancelSlugs } from '../helpers/p12.mjs';
import { git } from '../runner/checkpoints.mjs';

const DOC = 'docs/enhanced-refactorings.md';
const KEEPER = 'Zoo.Core/Keepers/Keeper.cs';
const VEHICLE = 'Zoo.Core/Vehicles/Vehicle.cs';
const SHAPE = 'Zoo.Core/Shapes/Shape.cs';
const CIRCLE = 'Zoo.Core/Shapes/Circle.cs';
const PULL = /^Pull members up\.\.\./;
const PULL_HEADING = /Pull Members Up/;
const PUSH = /^Push members down\.\.\./;
const PUSH_HEADING = /Push Members Down/;
const TO_INTERFACE = /^Convert abstract class to interface\.\.\./;
const TO_CLASS = /^Convert interface to abstract class\.\.\./;
const USE = /^Use base type where possible\.\.\./;
const LISTS = 'Zoo.Core/Style/Lists.cs';
const MORE = 'Zoo.Core/Style/More.cs';
const OTHER = 'Zoo.Core/Style/Other.cs';
const USINGS = 'Zoo.Core/Style/Usings.cs';
const FIX_ALL = /^Fix All: Use 'new\(\.\.\.\)'/;

/** check-refactor-forms.mjs's extra file: an out var behind && (the server's own Extract method result would not compile, CS0177) */
const LOOKUP = `namespace Zoo.Shapes;

public class Lookup
{
    private readonly Dictionary<string, Dictionary<string, string>?> map = new();

    public string? Find(string name, string? langKey)
    {
        if (this.map.TryGetValue(name, out var forId)
            && forId != null
            && forId.TryGetValue(langKey ?? string.Empty, out var item))
        {
            return item;
        }
        return null;
    }
}
`;

/** check-refactor-fix-all.mjs's extra files: IDE0090 at suggestion, three files with `new List<int>()`, unsorted usings */
const FIX_ALL_FILES = {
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
};

/** check-refactor-real-solution.mjs's first workspace: Newtonsoft.Json in Zoo.Core, two converters with a base class from the package */
const converter = name => [
    `public class ${name}`, '{',
    '    public override bool CanConvert(Type objectType) => objectType == typeof(string);',
    '    public override object? ReadJson(JsonReader reader, Type objectType, object? existingValue, JsonSerializer serializer) => reader.Value;',
    '    public override void WriteJson(JsonWriter writer, object? value, JsonSerializer serializer) => writer.WriteValue(value);',
    '    public void Mark() { }', '}',
].join('\n');
const realSolutionFiles = ctx => ({
    'Zoo.Core/Zoo.Core.csproj': readFileSync(ctx.at('Zoo.Core/Zoo.Core.csproj'), 'utf8')
        .replace('</Project>', '  <ItemGroup>\n    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />\n  </ItemGroup>\n\n</Project>'),
    'Zoo.Core/Json/Converters.cs': ['using Newtonsoft.Json;', 'using Zoo.Animals;', '', 'namespace Zoo.Json;', '',
        converter('PlainConverter : JsonConverter'), '', converter('TaggedConverter : JsonConverter, ITagged'), ''].join('\n'),
});

/** Writes files into the workspace (paths with /) */
function writeFiles(ctx, files) {
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(ctx.at(path)), { recursive: true });
        writeFileSync(ctx.at(path), text);
    }
}

/** How often this start's C# log says the server (re)loaded the projects */
const loads = async ctx => ((await R()).logText(ctx.ws, 'C#', { latest: true }).match(/Completed \(re\)load|项目的\(重新\)加载/g) ?? []).length;

/**
 * The first step of each old check: no editor open, the fixture's files as at the tour's start, the check's own files written; then a
 * pause for the C# server to read the changed files (nothing in the window shows when it has)
 */
function freshCopy(id, check, files) {
    return {
        id, title: `${check}: the fixture as at the start${files ? ', with the check\'s own files' : ''}`, budget: 90,
        tour: { do: 'Close every editor; put the Zoo files back as they were.', expect: 'The fixture as at the start.', doc: DOC },
        run: async ctx => {
            await fresh(ctx);
            // the files that differ from the start (tracked and new): none, and no files of the check's own, leaves the server nothing to read
            const differ = `${git(ctx.ws.folder, ['diff', '--name-only', 'refs/tags/start'])}${git(ctx.ws.folder, ['ls-files', '--others', '--exclude-standard'])}`.trim();
            backToStart(ctx);
            if (files) writeFiles(ctx, files(ctx));
            // (the pause was on each of the six, also when the step before changed nothing: 30 s, 2026-12-30)
            if (differ || files) await ctx.win.waitForTimeout(5000); // deliberate: nothing shows that the C# server has read the changed files again
        },
        expect: [{ id: `${id}/fresh`, check: async ctx => ({ ok: Object.entries(files?.(ctx) ?? {}).every(([path, text]) => existsSync(ctx.at(path)) && readFileSync(ctx.at(path), 'utf8') === text), detail: 'a file of the check is missing' }) }],
    };
}

/** dotnet build of the copy in the tour's own HOME: { ok, output } (lib-refactor.mjs's build(ws), without the user's NuGet.Config) */
async function build(ctx) {
    const result = await runIn(ctx, 'dotnet', ['build', 'Refactor.slnx', '-nologo', '-v', 'q', '-clp:NoSummary;ErrorsOnly'], { seconds: 400 });
    return { ok: result.code === 0, output: result.out.trim().split('\n').slice(0, 8).join(' | ') };
}

/** A build step of a check group */
function builds(id, slug, check) {
    return {
        id, title: `${check}: the solution builds afterwards`, budget: 480,
        tour: { do: 'Run `dotnet build Refactor.slnx`.', expect: 'It builds: every refactoring left code that compiles.', doc: DOC },
        run: async ctx => {
            const result = await build(ctx);
            ctx.record(slug, result.ok, result.output);
        },
        expect: recorded([slug]),
    };
}

// --- Pull Members Up (check-refactor-pull-up.mjs) ---
async function openPull(ctx, path, needle, name) {
    const r = await R();
    await r.cursorOnName(ctx.win, ctx.ws, path, needle, name);
    await r.runCodeAction(ctx.win, PULL);
    return r.refactorForm(ctx.win, PULL_HEADING);
}

// --- Push Members Down (check-refactor-push-down.mjs) ---
async function openPush(ctx, needle, name, path = VEHICLE) {
    const r = await R();
    await r.cursorOnName(ctx.win, ctx.ws, path, needle, name);
    await r.runCodeAction(ctx.win, PUSH);
    return r.refactorForm(ctx.win, PUSH_HEADING);
}
const derivedBox = (frame, name) => frame.locator('label.target').filter({ has: frame.locator('.what', { hasText: new RegExp(`^${name}$`) }) }).locator('input[type=checkbox]');
const abstractOption = frame => frame.locator('label.target').filter({ hasText: 'Leave an abstract declaration' }).locator('input[type=checkbox]');
const pushButton = frame => frame.getByRole('button', { name: 'Push down', exact: true });

// --- Convert Abstract Class <-> Interface (check-refactor-convert-type.mjs) ---
async function openConvert(ctx, path, needle, name, entry, heading) {
    const r = await R();
    await r.cursorOnName(ctx.win, ctx.ws, path, needle, name);
    await r.runCodeAction(ctx.win, entry, 15);
    return r.refactorForm(ctx.win, heading);
}
const convert = frame => frame.getByRole('button', { name: 'Convert', exact: true });

// --- Use Base Type (check-refactor-use-base-type.mjs) ---
async function openUse(ctx) {
    const r = await R();
    await r.cursorOnName(ctx.win, ctx.ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
    await r.runCodeAction(ctx.win, USE, 15);
    return r.refactorForm(ctx.win, /Use Base Type/);
}
const useTarget = (frame, name) => frame.locator('label.target').filter({ has: frame.locator('.what', { hasText: new RegExp(`^${name} \\(`) }) });

// --- Fix all (check-refactor-fix-all.mjs) ---
/** File: Save All every two seconds until the file's text on disk matches (an edit of the server arrives a moment after the pick) */
async function savedText(ctx, path, pattern, seconds = 40) {
    const r = await R();
    for (let i = 0; i < seconds / 2; i++) {
        await ctx.L.runCommand(ctx.win, 'File: Save All');
        const text = await r.waitForText(ctx.win, ctx.ws, path, pattern, 2);
        if (pattern.test(text)) return text;
    }
    return r.read(ctx.ws, path);
}

export default {
    id: 'S-refactorings', title: 'Refactorings on the Zoo fixture', from: 'fixture:refactorings',
    leaves: 'the Zoo fixture after the last check (Newtonsoft.Json in Zoo.Core)',
    launch: { csharp: true, ownHome: true, args: ['--log=shinobi.dotnet-studio:debug'] },
    steps: [
        {
            id: 'S-refactorings.1', title: 'The C# language server loads Refactor.slnx', budget: 420,
            tour: { do: 'Open the Zoo folder (Refactor.slnx) with the C# extension.', expect: 'The C# server loads Zoo.Core and Zoo.App and restores them.', doc: DOC },
            run: async ctx => {
                await ctx.tree();
                ctx.record('server-loaded', await (await R()).waitForCSharp(ctx.ws, ctx.win));
                if (!await csharpSettled(ctx, 300)) ctx.note('the C# server did not finish its restore');
            },
            expect: recorded(['server-loaded']),
        },

        // ------------------------------------------------------------ Pull Members Up
        freshCopy('S-refactorings.2', 'Pull Members Up'),
        {
            id: 'S-refactorings.3', title: 'Pull Members Up: offered on a member and a class name; not on a class without a base type in the source', budget: 180,
            tour: { do: 'Ctrl+. on Dog.Bark, on Dog, on Loner and on ZooError (: Exception).', expect: '"Pull members up..." on Dog.Bark and Dog; not on Loner nor ZooError.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorOnName, codeActions, codeActionsOnce } = await R();
                await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public void Bark()', 'Bark');
                let items = await codeActions(win, PULL, 15);
                ctx.record('on-member', items.some(item => PULL.test(item)), JSON.stringify(items));
                await win.keyboard.press('Escape');
                await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
                items = await codeActions(win, PULL, 4);
                ctx.record('on-class-name', items.some(item => PULL.test(item)), JSON.stringify(items));
                await win.keyboard.press('Escape');
                await cursorOnName(win, ws, 'Zoo.Core/Animals/Loner.cs', 'public class Loner', 'Loner');
                items = await codeActionsOnce(win);
                ctx.record('not-without-base', items.length > 0 && !items.some(item => PULL.test(item)), JSON.stringify(items));
                await cursorOnName(win, ws, 'Zoo.Core/Animals/Loner.cs', 'public class ZooError', 'ZooError');
                items = await codeActionsOnce(win);
                ctx.record('not-framework-base', items.length > 0 && !items.some(item => PULL.test(item)), JSON.stringify(items));
            },
            expect: recorded(['on-member', 'on-class-name', 'not-without-base', 'not-framework-base']),
        },
        {
            id: 'S-refactorings.4', title: 'Pull Members Up: the targets nearest first; Esc and Cancel change nothing', budget: 240,
            tour: { do: 'Ctrl+. on Puppy > Pull members up...; look at Target; Esc; open it again and Cancel.', expect: 'Dog, Animal, then IPet, each with its file and project; Esc and Cancel close the form and change nothing.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                const { win } = ctx;
                const { escapeInForm, formClosed } = await R();
                const frame = await openPull(ctx, 'Zoo.Core/Animals/Puppy.cs', 'public class Puppy', 'Puppy');
                const options = (await frame.locator('#rf-target option').allInnerTexts()).map(text => text.trim());
                ctx.record('targets-nearest-first', /^Dog \(class/.test(options[0] ?? '') && /^Animal \(class/.test(options[1] ?? '')
                    && options.slice(2).some(option => /^IPet \(interface/.test(option)), JSON.stringify(options));
                ctx.record('target-names-file-and-project', options.some(option => /Dog\.cs \(Zoo\.Core\b/.test(option)), JSON.stringify(options));
                await escapeInForm(frame);
                await formClosed(win, PULL_HEADING);
                await escAndCancel(ctx, PULL_HEADING, () => openPull(ctx, 'Zoo.Core/Animals/Puppy.cs', 'public class Puppy', 'Puppy'), 'pull-up');
            },
            expect: recorded(['targets-nearest-first', 'target-names-file-and-project', ...escAndCancelSlugs('pull-up')]),
        },
        {
            id: 'S-refactorings.5', title: 'Pull Members Up: a member the target already has is greyed out with the reason', budget: 180,
            tour: { do: 'Ctrl+. on Puppy.Fetch (it hides Dog.Fetch) > Pull members up...; Cancel.', expect: 'Fetch cannot be picked: "Dog already has \'void Fetch()\'"; nothing changes.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { snapshot, changedSince, memberBox, clickClosing, formClosed } = await R();
                // Puppy.Fetch hides Dog.Fetch: Dog already has it. The form shows it refused (greyed out, with the server's reason)
                const before = snapshot(ws);
                const frame = await openPull(ctx, 'Zoo.Core/Animals/Puppy.cs', 'public new void Fetch()', 'Fetch');
                const box = memberBox(frame, 'Fetch');
                ctx.record('already-has-cannot-pick', await box.isDisabled().catch(() => false));
                const row = await frame.locator('.member').filter({ hasText: 'Fetch' }).innerText().catch(() => '');
                ctx.record('names-the-member', /Dog already has 'void Fetch\(\)'/.test(row), row);
                await clickClosing(frame.getByRole('button', { name: 'Cancel', exact: true }));
                await formClosed(win, PULL_HEADING);
                await win.waitForTimeout(1000); // deliberate: a refusal writes nothing, so there is no state to wait for; no file may change within it
                ctx.record('refusal-changes-nothing', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
            },
            expect: recorded(['already-has-cannot-pick', 'names-the-member', 'refusal-changes-nothing']),
        },
        {
            id: 'S-refactorings.6', title: 'Pull Members Up: refused when applied (the target got the member meanwhile): a dialog with the reason', budget: 240,
            tour: { do: 'Ctrl+. on Puppy.Wag > Pull members up...; meanwhile Dog.cs gets a Wag of its own; Pull up.', expect: 'A dialog "Pull members up was not applied ... Dog already has \'void Wag()\'"; nothing changes.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { read, snapshot, changedSince, memberBox, clickClosing, refusalDialog } = await R();
                // Dog gets a Wag of its own while the form is open: the server refuses at apply time, and its reason reaches the user (a dialog)
                const dogPath = 'Zoo.Core/Animals/Dog.cs';
                const dogBefore = read(ws, dogPath);
                const frame = await openPull(ctx, 'Zoo.Core/Animals/Puppy.cs', 'public void Wag()', 'Wag');
                ctx.record('cursor-member-checked-wag', await memberBox(frame, 'Wag').isChecked());
                writeFileSync(join(ws.folder, dogPath), dogBefore.replace('public void Fetch() { }', 'public void Fetch() { }\n\n    public void Wag() { }'));
                // the server sees the file again (a file watcher, or the open editor reloading it)
                await win.waitForTimeout(8000); // deliberate: nothing in the window shows that the server has read Dog.cs again; a pause before the input
                const before = snapshot(ws);
                await clickClosing(frame.getByRole('button', { name: 'Pull up', exact: true }));
                const dialog = await refusalDialog(win);
                ctx.record('refused-when-applied-dialog', /Pull members up was not applied/.test(dialog) && /Dog already has 'void Wag\(\)'/.test(dialog), dialog);
                await win.waitForTimeout(1000); // deliberate: a refusal writes nothing, so there is no state to wait for; no file may change within it
                ctx.record('refused-when-applied-changes-nothing', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
                writeFileSync(join(ws.folder, dogPath), dogBefore);
                await win.waitForTimeout(5000); // deliberate: nothing shows that the server has read the restored Dog.cs; a pause before the next step's input
            },
            expect: recorded(['cursor-member-checked-wag', 'refused-when-applied-dialog', 'refused-when-applied-changes-nothing']),
        },
        {
            id: 'S-refactorings.7', title: 'Pull Members Up: a member that uses a private field warns; "Pull it up too" takes the field; Bark lands in Animal.cs', budget: 240,
            tour: { do: 'Ctrl+. on Dog.Bark > Pull members up...; click **Pull it up too**; Pull up.', expect: 'The warning names _barks and Pull up is off until the field is checked; Animal.cs gets Bark and a protected _barks; Dog keeps Barks.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { memberBox, clickClosing, waitForText } = await R();
                const frame = await openPull(ctx, 'Zoo.Core/Animals/Dog.cs', 'public void Bark()', 'Bark');
                ctx.record('cursor-member-checked-bark', await memberBox(frame, 'Bark()').isChecked());
                const notice = frame.locator('.notice[role=alert]');
                const text = await notice.innerText().catch(() => '');
                ctx.record('field-that-stays-warns', /_barks/.test(text), text);
                ctx.record('pull-up-off-while-warning', await frame.getByRole('button', { name: 'Pull up', exact: true }).isDisabled());
                await notice.getByRole('button', { name: /Pull (it|them) up too/ }).dispatchEvent('click');
                ctx.record('pull-it-up-too-checks-field', await memberBox(frame, '_barks').isChecked());
                await clickClosing(frame.getByRole('button', { name: 'Pull up', exact: true }));
                const animal = await waitForText(win, ws, 'Zoo.Core/Animals/Animal.cs', /Bark\(\)/, 60);
                ctx.record('bark-in-animal', /public void Bark\(\) => _barks\+\+;/.test(animal), animal);
                ctx.record('field-protected', /protected int _barks;/.test(animal), animal);
                // The edit's files are written one by one: Dog.cs may come after Animal.cs
                const dog = await waitForText(win, ws, 'Zoo.Core/Animals/Dog.cs', { test: t => !/void Bark\(\)/.test(t) }, 20);
                ctx.record('dog-keeps-barks', !/void Bark\(\)/.test(dog) && !/int _barks/.test(dog) && /Barks => _barks/.test(dog), dog);
            },
            expect: recorded(['cursor-member-checked-bark', 'field-that-stays-warns', 'pull-up-off-while-warning', 'pull-it-up-too-checks-field', 'bark-in-animal', 'field-protected', 'dog-keeps-barks']),
        },
        {
            id: 'S-refactorings.8', title: 'Pull Members Up to an interface: the interface gets the signature, the class keeps its code', budget: 180,
            tour: { do: 'Ctrl+. on Dog.Fetch > Pull members up...; Target IPet; Pull up.', expect: 'IPet.cs gets `void Fetch();`, Dog keeps `public void Fetch() { }`.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { clickClosing, waitForText, read } = await R();
                const frame = await openPull(ctx, 'Zoo.Core/Animals/Dog.cs', 'public void Fetch()', 'Fetch');
                const values = await frame.locator('#rf-target option').evaluateAll(list => list.map(option => ({ value: option.value, text: option.textContent })));
                const ipet = values.find(option => /^IPet/.test(option.text));
                if (!ipet) throw new Error(`no IPet target: ${JSON.stringify(values)}`);
                await frame.locator('#rf-target').selectOption(ipet.value);
                await win.waitForTimeout(500); // deliberate: the form updates its preview after the target changes; a pause before the click
                await clickClosing(frame.getByRole('button', { name: 'Pull up', exact: true }));
                const pet = await waitForText(win, ws, 'Zoo.Core/Animals/IPet.cs', /Fetch/, 60);
                ctx.record('interface-gets-signature', /void Fetch\(\);/.test(pet), pet);
                ctx.record('class-keeps-code', /public void Fetch\(\) \{ \}/.test(read(ws, 'Zoo.Core/Animals/Dog.cs')), read(ws, 'Zoo.Core/Animals/Dog.cs'));
            },
            expect: recorded(['interface-gets-signature', 'class-keeps-code']),
        },
        {
            id: 'S-refactorings.9', title: 'Pull Members Up as abstract while another derived class lacks the member: a dialog with CS0534, nothing changes', budget: 180,
            tour: { do: 'Ctrl+. on Cat.Sound > Pull members up...; tick abstract; Pull up.', expect: '"Animal becomes abstract"; a dialog with CS0534 (Dog has no Sound); no file changes.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { snapshot, changedSince, setBox, clickClosing, refusalDialog } = await R();
                // Dog derives from Animal too and has no Sound: abstract Sound in Animal would not compile
                const before = snapshot(ws);
                const frame = await openPull(ctx, 'Zoo.Core/Animals/Cat.cs', 'public string Sound()', 'Sound');
                await setBox(frame.locator('.member').filter({ hasText: 'Sound' }).locator('label.extra input'), true);
                const notice = await frame.locator('.notice[role=status]').innerText().catch(() => '');
                ctx.record('abstract-warns', /Animal becomes abstract/.test(notice), notice);
                await clickClosing(frame.getByRole('button', { name: 'Pull up', exact: true }));
                const dialog = await refusalDialog(win);
                ctx.record('cs0534-dialog', /CS0534/.test(dialog), dialog);
                await win.waitForTimeout(1000); // deliberate: a refusal writes nothing, so there is no state to wait for; no file may change within it
                ctx.record('cs0534-changes-nothing', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
            },
            expect: recorded(['abstract-warns', 'cs0534-dialog', 'cs0534-changes-nothing']),
        },
        {
            id: 'S-refactorings.10', title: 'Pull Members Up as abstract: the base class becomes abstract, the class keeps an override', budget: 180,
            tour: { do: 'Ctrl+. on Tree.Height > Pull members up...; tick abstract; Pull up.', expect: 'Plant is abstract with `public abstract int Height();`, Tree has `public override int Height() => 10;`.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { setBox, clickClosing, waitForText } = await R();
                const frame = await openPull(ctx, 'Zoo.Core/Plants/Tree.cs', 'public int Height()', 'Height');
                await setBox(frame.locator('.member').filter({ hasText: 'Height' }).locator('label.extra input'), true);
                await clickClosing(frame.getByRole('button', { name: 'Pull up', exact: true }));
                const plant = await waitForText(win, ws, 'Zoo.Core/Plants/Plant.cs', /Height/, 60);
                ctx.record('base-abstract', /public abstract class Plant/.test(plant) && /public abstract int Height\(\);/.test(plant), plant);
                const treeText = await waitForText(win, ws, 'Zoo.Core/Plants/Tree.cs', /override int Height/, 20);
                ctx.record('class-keeps-override', /public override int Height\(\) => 10;/.test(treeText), treeText);
            },
            expect: recorded(['base-abstract', 'class-keeps-override']),
        },
        builds('S-refactorings.11', 'pull-up-builds', 'Pull Members Up'),

        // ------------------------------------------------------------ Push Members Down
        freshCopy('S-refactorings.12', 'Push Members Down'),
        {
            id: 'S-refactorings.13', title: 'Push Members Down: offered on the class name and a member; not on a class without derived classes', budget: 180,
            tour: { do: 'Ctrl+. on Vehicle, on Vehicle.Honk and on Car.', expect: '"Push members down..." on Vehicle and Honk; not on Car.', doc: `${DOC}#push-members-down` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorOnName, codeActions, codeActionsOnce } = await R();
                await cursorOnName(win, ws, VEHICLE, 'public class Vehicle', 'Vehicle');
                let items = await codeActions(win, PUSH, 15);
                ctx.record('on-class-name', items.some(item => PUSH.test(item)), JSON.stringify(items));
                await win.keyboard.press('Escape');
                await cursorOnName(win, ws, VEHICLE, 'public void Honk()', 'Honk');
                items = await codeActions(win, PUSH, 4);
                ctx.record('on-member', items.some(item => PUSH.test(item)), JSON.stringify(items));
                await win.keyboard.press('Escape');
                await cursorOnName(win, ws, 'Zoo.Core/Vehicles/Car.cs', 'public class Car', 'Car');
                items = await codeActionsOnce(win);
                ctx.record('not-without-derived', items.length > 0 && !items.some(item => PUSH.test(item)), JSON.stringify(items));
            },
            expect: recorded(['on-class-name', 'on-member', 'not-without-derived']),
        },
        {
            id: 'S-refactorings.14', title: 'Push Members Down: the form lists the derived classes, the member, the abstract option and a preview; Esc and Cancel change nothing', budget: 240,
            tour: { do: 'Ctrl+. on Vehicle.Honk > Push members down...; Cancel; open it again, Esc; again, Cancel.', expect: 'Car and Truck (Truck.cs, Zoo.App) both checked, Honk checked, "Leave an abstract declaration", a preview; nothing changes.', doc: `${DOC}#push-members-down` },
            run: async ctx => {
                const { win } = ctx;
                const { memberBox, clickClosing } = await R();
                const frame = await openPush(ctx, 'public void Honk()', 'Honk');
                const derived = (await frame.locator('label.target .what').allInnerTexts()).map(text => text.trim());
                ctx.record('lists-derived', derived.includes('Car') && derived.includes('Truck'), JSON.stringify(derived));
                ctx.record('both-checked', await derivedBox(frame, 'Car').isChecked() && await derivedBox(frame, 'Truck').isChecked());
                const where = await frame.locator('label.target').filter({ has: frame.locator('.what', { hasText: /^Truck$/ }) }).innerText();
                ctx.record('truck-names-file-and-project', /Truck\.cs.*Zoo\.App/s.test(where), where);
                ctx.record('cursor-member-checked', await memberBox(frame, 'Honk').isChecked() && !await memberBox(frame, 'Wash').isChecked());
                ctx.record('abstract-option', await abstractOption(frame).count() === 1);
                const preview = await frame.locator('pre').innerText();
                ctx.record('preview', /Car/.test(preview) && /Honk/.test(preview), preview);
                await clickClosing(frame.getByRole('button', { name: 'Cancel', exact: true }));
                await win.waitForTimeout(1000); // deliberate: as the check did, a moment for the form's tab to go before it opens again
                await escAndCancel(ctx, PUSH_HEADING, () => openPush(ctx, 'public void Honk()', 'Honk'), 'push-down');
            },
            expect: recorded(['lists-derived', 'both-checked', 'truck-names-file-and-project', 'cursor-member-checked', 'abstract-option', 'preview', ...escAndCancelSlugs('push-down')]),
        },
        {
            id: 'S-refactorings.15', title: 'Push Members Down of a member called through the base type: a dialog with CS1061, nothing changes', budget: 180,
            tour: { do: 'Ctrl+. on Vehicle.Wash > Push members down...; Push down.', expect: 'A dialog with CS1061 (Garage calls vehicle.Wash()); no file changes.', doc: `${DOC}#push-members-down` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { snapshot, changedSince, clickClosing, refusalDialog } = await R();
                // Garage calls vehicle.Wash(): without Wash in Vehicle that does not compile
                const before = snapshot(ws);
                const frame = await openPush(ctx, 'public void Wash()', 'Wash');
                await clickClosing(pushButton(frame));
                const dialog = await refusalDialog(win);
                ctx.record('cs1061-dialog', /CS1061/.test(dialog), dialog);
                await win.waitForTimeout(1000); // deliberate: a refusal writes nothing, so there is no state to wait for; no file may change within it
                ctx.record('cs1061-changes-nothing', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
            },
            expect: recorded(['cs1061-dialog', 'cs1061-changes-nothing']),
        },
        {
            id: 'S-refactorings.16', title: 'Push Members Down: a member used by one that stays warns; "Push it down too"; only Car gets them, the field becomes protected', budget: 240,
            tour: { do: 'Ctrl+. on Vehicle.Refuel > Push members down...; **Push it down too**; untick Truck; Push down.', expect: 'The warning names Drive; Car gets Refuel and Drive, Truck nothing; Vehicle keeps a protected _fuel.', doc: `${DOC}#push-members-down` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { memberBox, setBox, clickClosing, waitForText, read } = await R();
                const frame = await openPush(ctx, 'public void Refuel()', 'Refuel');
                const notice = frame.locator('.notice[role=alert]');
                const text = await notice.innerText().catch(() => '');
                ctx.record('used-by-one-that-stays-warns', /Drive/.test(text), text);
                ctx.record('push-down-off-while-warning', await pushButton(frame).isDisabled());
                await notice.getByRole('button', { name: /Push (it|them) down too/ }).dispatchEvent('click');
                ctx.record('push-it-down-too-checks-drive', await memberBox(frame, 'Drive').isChecked());
                await setBox(derivedBox(frame, 'Truck'), false);
                await clickClosing(pushButton(frame));
                const car = await waitForText(win, ws, 'Zoo.Core/Vehicles/Car.cs', /Refuel/, 60);
                ctx.record('car-gets-them', /void Refuel\(\)/.test(car) && /void Drive\(\)/.test(car), car);
                const truck = read(ws, 'Zoo.App/Truck.cs');
                ctx.record('truck-gets-nothing', !/Refuel|Drive/.test(truck), truck);
                // The edit's files are written one by one: wait for each, not only the first
                const vehicle = await waitForText(win, ws, VEHICLE, /protected int _fuel;/, 20);
                ctx.record('vehicle-field-protected', !/void Refuel\(\)/.test(vehicle) && !/void Drive\(\)/.test(vehicle) && /protected int _fuel;/.test(vehicle), vehicle);
            },
            expect: recorded(['used-by-one-that-stays-warns', 'push-down-off-while-warning', 'push-it-down-too-checks-drive', 'car-gets-them', 'truck-gets-nothing', 'vehicle-field-protected']),
        },
        {
            id: 'S-refactorings.17', title: 'Push Members Down as abstract with Truck (another project) left out: a dialog with CS0534, nothing changes', budget: 180,
            tour: { do: 'Ctrl+. on Vehicle.Honk > Push members down...; tick the abstract option; untick Truck; Push down.', expect: 'A dialog with CS0534; no file changes.', doc: `${DOC}#push-members-down` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { snapshot, changedSince, setBox, clickClosing, refusalDialog } = await R();
                const before = snapshot(ws);
                const frame = await openPush(ctx, 'public void Honk()', 'Honk');
                await setBox(abstractOption(frame), true);
                await setBox(derivedBox(frame, 'Truck'), false);
                await clickClosing(pushButton(frame));
                // Truck, the derived class left out, is in another project (Zoo.App), which gets no edits: the compile check covers it too
                const dialog = await refusalDialog(win);
                ctx.record('cs0534-dialog', /CS0534/.test(dialog), dialog);
                await win.waitForTimeout(1000); // deliberate: a refusal writes nothing, so there is no state to wait for; no file may change within it
                ctx.record('cs0534-changes-nothing', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
            },
            expect: recorded(['cs0534-dialog', 'cs0534-changes-nothing']),
        },
        {
            id: 'S-refactorings.18', title: 'Push Members Down as abstract: Vehicle becomes abstract, Car and Truck (another project) get overrides', budget: 180,
            tour: { do: 'Ctrl+. on Vehicle.Honk > Push members down...; tick the abstract option; Push down.', expect: 'The preview shows abstract and override; Vehicle has `public abstract void Honk();`, Car and Truck `override void Honk()`.', doc: `${DOC}#push-members-down` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { setBox, clickClosing, waitForText } = await R();
                const frame = await openPush(ctx, 'public void Honk()', 'Honk');
                await setBox(abstractOption(frame), true);
                const preview = await frame.locator('pre').innerText();
                ctx.record('preview-abstract', /abstract/.test(preview) && /override/.test(preview), preview);
                await clickClosing(pushButton(frame));
                const vehicle = await waitForText(win, ws, VEHICLE, /abstract/, 60);
                ctx.record('vehicle-abstract', /public abstract class Vehicle/.test(vehicle) && /public abstract void Honk\(\);/.test(vehicle), vehicle);
                const car = await waitForText(win, ws, 'Zoo.Core/Vehicles/Car.cs', /override void Honk\(\)/, 20);
                const truck = await waitForText(win, ws, 'Zoo.App/Truck.cs', /override void Honk\(\)/, 20);
                ctx.record('overrides', /override void Honk\(\)/.test(car) && /override void Honk\(\)/.test(truck), `${car}\n${truck}`);
            },
            expect: recorded(['preview-abstract', 'vehicle-abstract', 'overrides']),
        },
        builds('S-refactorings.19', 'push-down-builds', 'Push Members Down'),

        // ------------------------------------------------------------ Convert Abstract Class <-> Interface
        freshCopy('S-refactorings.20', 'Convert Abstract Class ↔ Interface'),
        {
            id: 'S-refactorings.21', title: 'Convert abstract class to interface: Esc and Cancel change nothing; Convert makes Shape an interface, the implementers lose override', budget: 300,
            tour: { do: 'Ctrl+. on Shape > Convert abstract class to interface...; Esc; again, Cancel; again, Convert.', expect: 'The form lists Square and Circle; Shape is an interface with `double Area();`; Square and Circle lose override.', doc: DOC },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorOnName, codeActions, clickClosing, waitForText } = await R();
                await cursorOnName(win, ws, SHAPE, 'public abstract class Shape', 'Shape');
                const items = await codeActions(win, TO_INTERFACE, 15);
                ctx.record('offered', items.some(item => TO_INTERFACE.test(item)), JSON.stringify(items));
                await win.keyboard.press('Escape');
                const open = () => openConvert(ctx, SHAPE, 'public abstract class Shape', 'Shape', TO_INTERFACE, /Convert to Interface/);
                await escAndCancel(ctx, /Convert to Interface/, open, 'to-interface');
                const frame = await open();
                const classes = (await frame.locator('li strong').allInnerTexts()).map(text => text.trim());
                ctx.record('lists-derived', classes.includes('Square') && classes.includes('Circle'), JSON.stringify(classes));
                await clickClosing(convert(frame));
                const shape = await waitForText(win, ws, SHAPE, /interface Shape/, 60);
                ctx.record('shape-interface', /public interface Shape/.test(shape) && /double Area\(\);/.test(shape) && !/abstract/.test(shape), shape);
                ctx.record('square-loses-override', /public double Area\(\) => 1;/.test(shape), shape);
                // Circle.cs is written after Shape.cs (the edit's files one by one; a single read failed on Windows in run 49852381913)
                const circle = await waitForText(win, ws, CIRCLE, /public double Area\(\) => 3\.14;/, 20);
                ctx.record('circle-loses-override', /public double Area\(\) => 3\.14;/.test(circle) && !/override/.test(circle), circle);
            },
            expect: recorded(['offered', ...escAndCancelSlugs('to-interface'), 'lists-derived', 'shape-interface', 'square-loses-override', 'circle-loses-override']),
        },
        {
            id: 'S-refactorings.22', title: 'Convert interface to abstract class: Shape is abstract again, the implementers get override', budget: 180,
            tour: { do: 'Ctrl+. on the interface Shape > Convert interface to abstract class...; Convert.', expect: 'Shape is an abstract class; Square and Circle get override and name Shape first.', doc: DOC },
            run: async ctx => {
                const { win, ws } = ctx;
                const { clickClosing, waitForText } = await R();
                const frame = await openConvert(ctx, SHAPE, 'public interface Shape', 'Shape', TO_CLASS, /Convert to Abstract Class/);
                await clickClosing(convert(frame));
                const shape = await waitForText(win, ws, SHAPE, /abstract class Shape/, 60);
                ctx.record('shape-abstract-again', /public abstract class Shape/.test(shape) && /public abstract double Area\(\);/.test(shape), shape);
                // The edit's files are written one by one: Circle.cs may come after Shape.cs
                const circle = await waitForText(win, ws, CIRCLE, /override double Area\(\) => 3\.14;/, 20);
                ctx.record('implementers-override', /public override double Area\(\) => 1;/.test(shape) && /public override double Area\(\) => 3\.14;/.test(circle), `${shape}\n${circle}`);
                ctx.record('class-first-in-base-list', /class Circle : Shape\b/.test(circle), circle);
            },
            expect: recorded(['shape-abstract-again', 'implementers-override', 'class-first-in-base-list']),
        },
        {
            id: 'S-refactorings.23', title: 'Convert abstract class to interface refused for a class with a field (the reason, no form, nothing changes)', budget: 180,
            tour: { do: 'Ctrl+. on Counter > Convert abstract class to interface....', expect: 'A warning: "Counter: \'_count\' is a field; an interface has no state"; no form; nothing changes.', doc: DOC },
            run: async ctx => {
                const { win, ws } = ctx;
                const { snapshot, changedSince, cursorOnName, runCodeAction, toastText, findFormNow } = await R();
                const before = snapshot(ws);
                await cursorOnName(win, ws, 'Zoo.Core/Shapes/Counter.cs', 'public abstract class Counter', 'Counter');
                await runCodeAction(win, TO_INTERFACE, 10);
                const reason = await toastText(win, /field/, 30);
                ctx.record('field-refused', /Counter: '[^']*_count' is a field; an interface has no state/.test(reason), reason);
                ctx.record('no-form', !await findFormNow(win, /Convert to Interface/));
                ctx.record('refusal-changes-nothing', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
            },
            expect: recorded(['field-refused', 'no-form', 'refusal-changes-nothing']),
        },
        {
            id: 'S-refactorings.24', title: 'Convert abstract class to interface with members that have a body: default interface members by a checkbox', budget: 180,
            tour: { do: 'Ctrl+. on Greeter > Convert abstract class to interface...; tick **Keep them as default interface members**; Convert.', expect: 'Convert is off until the box is ticked; Greeter becomes an interface with a default Hello; EnglishGreeter loses override.', doc: DOC },
            run: async ctx => {
                const { win, ws } = ctx;
                const { setBox, clickClosing, waitForText } = await R();
                const frame = await openConvert(ctx, 'Zoo.Core/Shapes/Greeter.cs', 'public abstract class Greeter', 'Greeter', TO_INTERFACE, /Convert to Interface/);
                const option = frame.locator('label.target').filter({ hasText: 'Keep them as default interface members' });
                ctx.record('shows-members-with-body', /Hello/.test(await option.innerText().catch(() => '')), await option.innerText().catch(() => ''));
                ctx.record('convert-off-until-checked', await convert(frame).isDisabled());
                await setBox(option.locator('input'), true);
                await clickClosing(convert(frame));
                const greeter = await waitForText(win, ws, 'Zoo.Core/Shapes/Greeter.cs', /interface Greeter/, 60);
                ctx.record('greeter-default-member', /public interface Greeter/.test(greeter) && /string Hello\(\) => "Hi " \+ Name\(\);/.test(greeter), greeter);
                ctx.record('english-greeter-loses-override', /public string Name\(\) => "Ann";/.test(greeter), greeter);
            },
            expect: recorded(['shows-members-with-body', 'convert-off-until-checked', 'greeter-default-member', 'english-greeter-loses-override']),
        },
        builds('S-refactorings.25', 'convert-builds', 'Convert Abstract Class ↔ Interface'),

        // ------------------------------------------------------------ Use Base Type, Extract Interface / Superclass with "Use ... instead"
        freshCopy('S-refactorings.26', 'Use Base Type Where Possible'),
        {
            id: 'S-refactorings.27', title: 'Use base type where possible: each target with its count; Esc and Cancel change nothing; Use writes Animal where only its members are used', budget: 300,
            tour: { do: 'Ctrl+. on Dog > Use base type where possible...; Cancel; Esc; Cancel; open it again, pick Animal, Use.', expect: 'Animal "1 place, 1 in the parameters of public methods", IPet 1 place, ITagged off; the summary "Animal is used instead of Dog in 1 place"; Greet(Animal), Train, Pick and Hand keep Dog.', doc: `${DOC}#use-base-type-where-possible` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { clickClosing, toastText, waitForText } = await R();
                let frame = await openUse(ctx);
                const texts = Object.fromEntries(await Promise.all(['Animal', 'IPet', 'ITagged'].map(async name => [name, (await useTarget(frame, name).innerText().catch(() => '')).replace(/\s+/g, ' ')])));
                ctx.record('animal-count', /1 place, 1 in the parameters of public methods/.test(texts.Animal), JSON.stringify(texts));
                ctx.record('ipet-count', /1 place/.test(texts.IPet), JSON.stringify(texts));
                ctx.record('itagged-off', /nothing to change/.test(texts.ITagged) && await useTarget(frame, 'ITagged').locator('input').isDisabled(), JSON.stringify(texts));
                await clickClosing(frame.getByRole('button', { name: 'Cancel', exact: true }));
                await win.waitForTimeout(1000); // deliberate: as the check did, a moment for the form's tab to go before it opens again
                await escAndCancel(ctx, /Use Base Type/, () => openUse(ctx), 'use-base-type');

                frame = await openUse(ctx);
                await useTarget(frame, 'Animal').locator('input').dispatchEvent('click');
                await clickClosing(frame.getByRole('button', { name: 'Use', exact: true }));
                const summary = await toastText(win, /is used instead of/, 60);
                ctx.record('summary', /Animal is used instead of Dog in 1 place/.test(summary), summary);
                const keeper = await waitForText(win, ws, KEEPER, /Greet\(Animal/, 30);
                ctx.record('greet-animal', /public void Greet\(Animal dog\)/.test(keeper), keeper);
                ctx.record('train-keeps-dog', /public void Train\(Dog dog\)/.test(keeper), keeper);
                ctx.record('returned-and-passed-keep-dog', /public Dog Pick\(Dog dog\)/.test(keeper) && /public void Hand\(Dog dog\)/.test(keeper), keeper);
            },
            expect: recorded(['animal-count', 'ipet-count', 'itagged-off', ...escAndCancelSlugs('use-base-type'), 'summary', 'greet-animal', 'train-keeps-dog', 'returned-and-passed-keep-dog']),
        },
        {
            id: 'S-refactorings.28', title: 'Extract interface (choose members) with "Use ICat instead of Cat where possible": the uses follow; the log names our assembly', budget: 240,
            tour: { do: 'Ctrl+. on Cat > Extract interface (choose members)...; tick **Use ICat instead of Cat where possible**; Extract.', expect: 'ICat.cs with `string Sound();`, Cat : Animal, ICat; Keeper.Listen(ICat cat); a summary.', doc: `${DOC}#extract-interface` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorOnName, codeActions, runCodeAction, refactorForm, setBox, clickClosing, waitForText, toastText, logText } = await R();
                await cursorOnName(win, ws, 'Zoo.Core/Animals/Cat.cs', 'public class Cat', 'Cat');
                const items = await codeActions(win, /^Extract interface \(choose members\)\.\.\./, 10);
                ctx.record('offered', items.some(item => /^Extract interface \(choose members\)/.test(item)), JSON.stringify(items));
                await win.keyboard.press('Escape');
                await runCodeAction(win, /^Extract interface \(choose members\)\.\.\./);
                const frame = await refactorForm(win, /Extract Interface/);
                ctx.record('name-proposed', await frame.locator('#rf-name').inputValue() === 'ICat', await frame.locator('#rf-name').inputValue());
                const option = frame.locator('label.target').filter({ hasText: 'Use ICat instead of Cat where possible' }).locator('input');
                ctx.record('use-option-off', await option.count() === 1 && !await option.isChecked());
                await setBox(option, true);
                await clickClosing(frame.getByRole('button', { name: 'Extract', exact: true }));
                const icat = await waitForText(win, ws, 'Zoo.Core/Animals/ICat.cs', /interface ICat/, 60);
                ctx.record('interface-written', /public interface ICat/.test(icat) && /string Sound\(\);/.test(icat), icat);
                // The files of the edit are written one by one: Cat.cs may come after ICat.cs (read at once, it failed on Windows in run 49850736107)
                const cat = await waitForText(win, ws, 'Zoo.Core/Animals/Cat.cs', /class Cat : Animal, ICat/, 20);
                ctx.record('cat-implements', /class Cat : Animal, ICat/.test(cat), cat);
                const keeper = await waitForText(win, ws, KEEPER, /Listen\(ICat/, 20);
                ctx.record('uses-follow', /public void Listen\(ICat cat\)/.test(keeper), keeper);
                const summary = await toastText(win, /ICat is used instead of Cat/, 10);
                ctx.record('summary', !!summary, summary);
                // which of our assemblies answered: the requests name it (roslyn-5.13 for Roslyn 5.13 and later, the other for older servers)
                const requests = logText(ws, 'Shinobi .NET Studio').split('\n').filter(line => /ExtractInterfaceHandler/.test(line) && /assemblyFilePath/.test(line));
                const assembly = /"assemblyFilePath":"([^"]+)"/.exec(requests.at(-1) ?? '')?.[1] ?? '';
                ctx.record('log-names-assembly', /Shinobi\.Refactorings\.dll$/.test(assembly), json(requests.slice(-2)));
                ctx.note(`assembly: ${assembly}`);
            },
            expect: recorded(['offered', 'name-proposed', 'use-option-off', 'interface-written', 'cat-implements', 'uses-follow', 'summary', 'log-names-assembly']),
        },
        {
            id: 'S-refactorings.29', title: 'Extract superclass (choose members) with "Use ... instead of Dog where possible": Train uses it, Pick keeps Dog', budget: 240,
            tour: { do: 'Ctrl+. on Dog > Extract superclass (choose members)...; tick the "Use ... instead of Dog" box; Select all; Extract.', expect: 'The superclass file with Bark; Keeper.Train takes the superclass; Pick keeps Dog.', doc: `${DOC}#extract-superclass` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorOnName, runCodeAction, refactorForm, setBox, clickClosing, waitForText } = await R();
                await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
                await runCodeAction(win, /^Extract superclass \(choose members\)\.\.\./);
                const frame = await refactorForm(win, /Extract Superclass/);
                const name = await frame.locator('#rf-name').inputValue();
                const option = frame.locator('label.target').filter({ hasText: `Use ${name} instead of Dog where possible` }).locator('input');
                ctx.record('use-option-off', await option.count() === 1 && !await option.isChecked(), name);
                await setBox(option, true);
                // no member is checked at the start: Select all
                await frame.getByRole('button', { name: 'Select all', exact: true }).dispatchEvent('click');
                const state = `Extract ${await frame.getByRole('button', { name: 'Extract', exact: true }).isDisabled() ? 'off' : 'on'}; ${(await frame.locator('.notice').allInnerTexts()).join(' | ')}; ${(await frame.locator('form.rf').innerText()).replace(/\s+/g, ' ').slice(0, 600)}`;
                await clickClosing(frame.getByRole('button', { name: 'Extract', exact: true }));
                const base = await waitForText(win, ws, `Zoo.Core/Animals/${name}.cs`, new RegExp(`class ${name}`), 60);
                ctx.record('superclass-written', /void Bark\(\)/.test(base), base || state);
                const keeper = await waitForText(win, ws, KEEPER, new RegExp(`Train\\(${name}`), 20);
                ctx.record('train-uses-superclass', new RegExp(`public void Train\\(${name} dog\\)`).test(keeper), keeper);
                ctx.record('pick-keeps-dog', /public Dog Pick\(Dog dog\)/.test(keeper), keeper);
            },
            expect: recorded(['use-option-off', 'superclass-written', 'train-uses-superclass', 'pick-keeps-dog']),
        },
        builds('S-refactorings.30', 'use-base-type-builds', 'Use Base Type Where Possible'),

        // ------------------------------------------------------------ the forms no other check applies (check-refactor-forms.mjs)
        freshCopy('S-refactorings.31', 'Change Signature, Move Type, Extract Class, Partial, Extract Method', () => ({ 'Zoo.Core/Shapes/Lookup.cs': LOOKUP })),
        {
            id: 'S-refactorings.32', title: 'Change Signature on Keeper.Train: rename a parameter, add one the calls pass; Ctrl+Z and Ctrl+S take it back', budget: 240,
            tour: { do: 'Ctrl+. on Train > Change signature...; dog → pet; Add parameter `int times`, the calls pass 2; Change Signature; then Ctrl+Z, Ctrl+S.', expect: 'Train(Dog pet, int times) { pet.Bark(); }, Hand calls Train(dog, 2); after Ctrl+Z Keeper.cs is as it was.', doc: `${DOC}#change-signature` },
            run: async ctx => {
                const { win, ws, L } = ctx;
                const { read, cursorOnName, cursorAt, runCodeAction, refactorForm, clickClosing, waitForText, formClosed } = await R();
                const original = read(ws, KEEPER);
                await cursorOnName(win, ws, KEEPER, 'public void Train(Dog dog)', 'Train');
                await runCodeAction(win, /^Change signature\.\.\./, 15);
                const frame = await refactorForm(win, /Change Signature/);
                const row = n => frame.locator('.sig-row[role=group]').filter({ has: frame.locator('input[aria-label="Name"]') }).nth(n);
                ctx.record('lists-parameter', await row(0).locator('input[aria-label="Name"]').inputValue() === 'dog' && await row(0).locator('input[aria-label="Type"]').inputValue() === 'Dog');
                await row(0).locator('input[aria-label="Name"]').fill('pet');
                await frame.getByRole('button', { name: 'Add parameter' }).click();
                const added = row(1);
                await added.locator('input[aria-label="Name"]').fill('times');
                await added.locator('input[aria-label="Type"]').fill('int');
                await added.locator('input[aria-label="The calls pass"]').fill('2');
                const preview = (await frame.locator('pre[aria-label="Preview"]').innerText().catch(() => '')).replace(/\s+/g, ' ');
                ctx.record('preview', /Train\(Dog pet, int times\)/.test(preview), preview);
                await clickClosing(frame.getByRole('button', { name: 'Change Signature', exact: true }));
                const keeper = await waitForText(win, ws, KEEPER, /Train\(Dog pet, int times\)/, 60);
                ctx.record('declaration', /public void Train\(Dog pet, int times\) \{ pet\.Bark\(\); \}/.test(keeper), keeper);
                ctx.record('call-passes-2', /public void Hand\(Dog dog\) \{ Train\(dog, 2\); \}/.test(keeper), keeper);
                ctx.record('form-closed', await formClosed(win, /Change Signature/));

                // Ctrl+Z in the file's editor takes the change back (one file: no question)
                await cursorAt(win, ws, KEEPER, 'public void Greet');
                await win.keyboard.press('Control+z');
                const asked = await L.modal(win, 3);
                if (asked) await asked.press(asked.buttons.find(label => /Undo/.test(label)) ?? asked.buttons[0]);
                await win.waitForTimeout(500); // deliberate: the undo lands in the editor a moment after the key; a pause before Ctrl+S
                await win.keyboard.press('Control+s');
                const undone = await waitForText(win, ws, KEEPER, /public void Train\(Dog dog\)/, 30);
                ctx.record('undo-as-it-was', undone === original.replace(/\r\n/g, '\n'), undone);
            },
            expect: recorded(['lists-parameter', 'preview', 'declaration', 'call-passes-2', 'form-closed', 'undo-as-it-was']),
        },
        {
            id: 'S-refactorings.33', title: 'Move Type to Namespace: Vehicle to Zoo.Transport, the usings follow into Zoo.App; refused for a type that shares a file-scoped namespace', budget: 300,
            tour: { do: 'Ctrl+. on Vehicle > Move type to namespace...; type Zoo..Transport, then Zoo.Transport; Move. Then Ctrl+. on ZooError > Move type to namespace....', expect: 'Move is off for the current and an invalid namespace; Vehicle.cs in Zoo.Transport, Car.cs, Garage.cs and Truck.cs get the using; ZooError: "move ZooError to its own file first", no form.', doc: `${DOC}#move-type-to-namespace` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorOnName, runCodeAction, refactorForm, clickClosing, waitForText, snapshot, changedSince, toastText, findFormNow } = await R();
                await cursorOnName(win, ws, 'Zoo.Core/Vehicles/Vehicle.cs', 'public class Vehicle', 'Vehicle');
                await runCodeAction(win, /^Move type to namespace\.\.\./, 15);
                const frame = await refactorForm(win, /Move Type to Namespace/);
                const move = frame.getByRole('button', { name: 'Move', exact: true });
                ctx.record('move-off-unchanged', await move.isDisabled());
                await frame.locator('#rf-namespace').fill('Zoo..Transport');
                ctx.record('move-off-invalid', await move.isDisabled());
                await frame.locator('#rf-namespace').fill('Zoo.Transport');
                await clickClosing(move);
                const vehicle = await waitForText(win, ws, 'Zoo.Core/Vehicles/Vehicle.cs', /namespace Zoo\.Transport;/, 60);
                ctx.record('vehicle-namespace', /^namespace Zoo\.Transport;/m.test(vehicle), vehicle);
                const car = await waitForText(win, ws, 'Zoo.Core/Vehicles/Car.cs', /using Zoo\.Transport;/, 20);
                ctx.record('car-using', /using Zoo\.Transport;/.test(car) && /namespace Zoo\.Vehicles;/.test(car), car);
                const garage = await waitForText(win, ws, 'Zoo.App/Garage.cs', /using Zoo\.Transport;/, 20);
                ctx.record('garage-using', /using Zoo\.Transport;/.test(garage), garage);
                const truck = await waitForText(win, ws, 'Zoo.App/Truck.cs', /using Zoo\.Transport;/, 20);
                ctx.record('truck-using', /using Zoo\.Transport;/.test(truck), truck);

                // ZooError shares Loner.cs's file-scoped namespace with Loner: refused, with the reason
                const before = snapshot(ws);
                await cursorOnName(win, ws, 'Zoo.Core/Animals/Loner.cs', 'public class ZooError', 'ZooError');
                await runCodeAction(win, /^Move type to namespace\.\.\./, 15);
                // the reason shows when the entry is picked (a warning), and no form opens
                const reason = await toastText(win, /own file first/, 30);
                ctx.record('zoo-error-refused', /The file has other types in the file-scoped namespace Zoo\.Animals: move ZooError to its own file first/.test(reason), reason);
                ctx.record('no-form', !await findFormNow(win, /Move Type to Namespace/));
                ctx.record('refusal-changes-nothing', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
            },
            expect: recorded(['move-off-unchanged', 'move-off-invalid', 'vehicle-namespace', 'car-using', 'garage-using', 'truck-using', 'zoo-error-refused', 'no-form', 'refusal-changes-nothing']),
        },
        {
            id: 'S-refactorings.34', title: 'Extract Class on Dog with Bark and _barks: DogHelper.cs holds them, Dog forwards', budget: 240,
            tour: { do: 'Ctrl+. on Dog > Extract class (choose members)...; tick Bark() and _barks; Extract.', expect: 'The name DogHelper is proposed; DogHelper.cs in Zoo.Animals; Dog forwards Bark; Keeper\'s dog.Bark() unchanged.', doc: `${DOC}#extract-class` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorOnName, runCodeAction, refactorForm, setBox, memberBox, clickClosing, waitForText, read } = await R();
                await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
                await runCodeAction(win, /^Extract class \(choose members\)\.\.\./, 15);
                const frame = await refactorForm(win, /Extract Class/);
                const name = await frame.locator('#rf-name').inputValue();
                ctx.record('name-proposed', name === 'DogHelper', name);
                await setBox(memberBox(frame, 'Bark()'), true);
                await setBox(memberBox(frame, '_barks'), true);
                await clickClosing(frame.getByRole('button', { name: 'Extract', exact: true }));
                const helper = await waitForText(win, ws, 'Zoo.Core/Animals/DogHelper.cs', /class DogHelper/, 60);
                ctx.record('new-class', /namespace Zoo\.Animals/.test(helper) && /class DogHelper/.test(helper) && /void Bark\(\)/.test(helper) && /_barks/.test(helper), helper);
                const dog = await waitForText(win, ws, 'Zoo.Core/Animals/Dog.cs', /DogHelper/, 20);
                ctx.record('dog-forwards', /DogHelper\s+_dogHelper/.test(dog) && /public void Bark\(\) => _dogHelper\.Bark\(\);/.test(dog), dog);
                ctx.record('keeper-unchanged', /dog\.Bark\(\)/.test(read(ws, KEEPER)));
            },
            expect: recorded(['name-proposed', 'new-class', 'dog-forwards', 'keeper-unchanged']),
        },
        {
            id: 'S-refactorings.35', title: 'Extract Members to Partial Class on Tree with Height: Tree.Part.cs holds it', budget: 240,
            tour: { do: 'Ctrl+. on Tree > Extract members to partial class...; tick Height(); Move.', expect: 'The part is called Part; Tree.Part.cs (partial class Tree, Zoo.Plants) has Height; Tree.cs is partial without it.', doc: `${DOC}#extract-members-to-partial-class` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorOnName, runCodeAction, refactorForm, setBox, memberBox, clickClosing, waitForText } = await R();
                await cursorOnName(win, ws, 'Zoo.Core/Plants/Tree.cs', 'public class Tree', 'Tree');
                await runCodeAction(win, /^Extract members to partial class\.\.\./, 15);
                const frame = await refactorForm(win, /Extract Members to Partial Class/);
                ctx.record('part-name', await frame.locator('#rf-name').inputValue() === 'Part');
                await setBox(memberBox(frame, 'Height()'), true);
                await clickClosing(frame.getByRole('button', { name: 'Move', exact: true }));
                const part2 = await waitForText(win, ws, 'Zoo.Core/Plants/Tree.Part.cs', /Height/, 60);
                ctx.record('part-holds-height', /namespace Zoo\.Plants;/.test(part2) && /partial class Tree/.test(part2) && /int Height\(\) => 10;/.test(part2), part2);
                const tree2 = await waitForText(win, ws, 'Zoo.Core/Plants/Tree.cs', /partial class Tree/, 20);
                ctx.record('tree-partial-without-height', /public partial class Tree : Plant/.test(tree2) && !/Height/.test(tree2), tree2);
            },
            expect: recorded(['part-name', 'part-holds-height', 'tree-partial-without-height']),
        },
        {
            id: 'S-refactorings.36', title: 'Extract method (checked) on a condition with out var behind &&: the result assigns item = default; and compiles', budget: 240,
            tour: { do: 'In Lookup.cs select the if\'s three-line condition; Ctrl+. > Extract method (checked)...; Enter; Ctrl+S.', expect: 'NewMethod(...) with `item = default;` (the server\'s own result would not compile, CS0177).', doc: `${DOC}#extract-method-checked` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorAt, runCodeAction, waitForText } = await R();
                const path = 'Zoo.Core/Shapes/Lookup.cs';
                await cursorAt(win, ws, path, 'this.map.TryGetValue');
                // the condition of the if: three lines, without the if's closing parenthesis
                await win.keyboard.press('Shift+ArrowDown');
                await win.keyboard.press('Shift+ArrowDown');
                await win.keyboard.press('Shift+End');
                await win.keyboard.press('Shift+ArrowLeft');
                await runCodeAction(win, /^Extract method \(checked\)\.\.\./, 15);
                // the server's edit starts a rename of NewMethod: keep the name
                await win.waitForTimeout(1500); // deliberate: the rename box comes a moment after the edit, or not at all; a pause before looking for it
                if (await win.locator('.rename-box').isVisible().catch(() => false)) await win.keyboard.press('Enter');
                await win.keyboard.press('Control+s');
                const lookup = await waitForText(win, ws, path, /item = default;/, 60);
                ctx.record('item-default', /item = default;/.test(lookup) && /NewMethod\(/.test(lookup), lookup);
            },
            expect: recorded(['item-default']),
        },
        builds('S-refactorings.37', 'forms-builds', 'The forms'),

        // ------------------------------------------------------------ the C# server's Fix All and Sort usings (check-refactor-fix-all.mjs)
        freshCopy('S-refactorings.38', 'Fix all occurrences and Sort usings', () => FIX_ALL_FILES),
        {
            id: 'S-refactorings.39', title: 'Fix All (IDE0090): Document changes the three in Lists.cs only; Project from More.cs changes More.cs and Other.cs (not open)', budget: 300,
            tour: { do: 'Ctrl+. on `new List<int>()` in Lists.cs > Fix All: Use \'new(...)\' > Document; then in More.cs > Project.', expect: 'The scopes Document, Project, Solution; Lists.cs gets new() three times, More.cs stays; then More.cs and Other.cs get new().', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                const { win, ws, L } = ctx;
                const { cursorAt, codeActions, runCodeAction, read } = await R();
                await cursorAt(win, ws, LISTS, 'new List<int>()', 1);
                // The fix-all entries come with the fix itself; the server needs the diagnostic first (a moment after the file opened)
                const items = await codeActions(win, FIX_ALL, 20);
                await win.keyboard.press('Escape');
                ctx.record('offered', items.some(item => FIX_ALL.test(item)), JSON.stringify(items));
                // The scope is asked in a quick pick after the entry (the C# extension's own)
                await runCodeAction(win, FIX_ALL);
                await L.quickInput(win, 15);
                const scopes = (await L.quickItems(win)).map(item => item.replace(/\s+/g, ' ').trim());
                ctx.note(`the scopes: ${JSON.stringify(scopes)}`);
                for (const scope of ['Document', 'Project', 'Solution']) {
                    ctx.record('scopes', scopes.some(item => new RegExp(`\\b${scope}\\b`, 'i').test(item)), `${scope}: ${JSON.stringify(scopes)}`);
                }
                await L.pickQuick(win, /\bDocument\b/i);
                // the fix-all is an edit of the open editor that comes a moment after the pick: save until it is on disk
                const lists = await savedText(ctx, LISTS, /List<int> third = new\(\);/);
                ctx.record('document-lists', ['first', 'second', 'third'].every(name => lists.includes(`List<int> ${name} = new();`)), lists);
                ctx.record('more-stays', read(ws, MORE).includes('List<int> other = new List<int>();'), read(ws, MORE));

                // Project from More.cs: More.cs and Other.cs (not open) change
                await cursorAt(win, ws, MORE, 'new List<int>()', 1);
                await runCodeAction(win, FIX_ALL, 20);
                await L.pickQuick(win, /\bProject\b/i);
                const other = await savedText(ctx, OTHER, /new\(\);/);
                ctx.record('project-more-and-other', read(ws, MORE).includes('List<int> other = new();') && other.includes('List<int> another = new();'), `${read(ws, MORE)}\n${other}`);
            },
            expect: recorded(['offered', 'scopes', 'document-lists', 'more-stays', 'project-more-and-other']),
        },
        {
            id: 'S-refactorings.40', title: 'Sort usings (the C# server\'s quick action): System first', budget: 180,
            tour: { do: 'Ctrl+. on the first using of Usings.cs > Sort usings.', expect: 'using System; using System.Collections.Concurrent; using System.Text; using Zoo.Animals;', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorAt, codeActions, runCodeAction } = await R();
                await cursorAt(win, ws, USINGS, 'using System.Text;', 7);
                const items = await codeActions(win, /Sort usings/i, 15);
                ctx.note(`Ctrl+. lists: ${JSON.stringify(items)}`);
                ctx.record('offered', items.some(item => /Sort usings/i.test(item)), JSON.stringify(items));
                await win.keyboard.press('Escape');
                await runCodeAction(win, /^Sort usings/i);
                const text = await savedText(ctx, USINGS, /^using System;\nusing System\.Collections\.Concurrent;/);
                const usings = text.split('\n').filter(line => line.startsWith('using '));
                ctx.record('sorted', JSON.stringify(usings) === JSON.stringify(['using System;', 'using System.Collections.Concurrent;', 'using System.Text;', 'using Zoo.Animals;']), JSON.stringify(usings));
            },
            expect: recorded(['offered', 'sorted']),
        },

        // ------------------------------------------------------------ a using to add and a NuGet base class (check-refactor-real-solution.mjs, first part)
        {
            id: 'S-refactorings.41', title: 'Real solution: Newtonsoft.Json in Zoo.Core and two converters; restored, the C# server loads it again', budget: 480,
            tour: { do: 'Add Newtonsoft.Json 13.0.3 to Zoo.Core and Json/Converters.cs; `dotnet restore`.', expect: 'The C# server reloads the projects with the package.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                await fresh(ctx);
                backToStart(ctx);
                // Our restore only once the C# server has reloaded Zoo.Core with the package (and run its own restore). Run beside that
                // reload, the server's design-time build read the old project.assets.json, our restore wrote the new one, and the build
                // wrote obj/.../Zoo.Core.assets.cache (without Newtonsoft.Json) after it: newer than the assets file, so every later
                // dotnet build trusted it and failed with CS0246 'Newtonsoft' (step 42, a local Linux run 2026-12-30; the SDK takes
                // that cache when it is newer than the assets file and the project's settings match). One writer of the assets file
                // after the server's load: no stale cache.
                if (!await csharpSettled(ctx, 240)) ctx.note('the C# server was still busy before the package was added');
                const loadsBefore = await loads(ctx);
                writeFiles(ctx, realSolutionFiles(ctx));
                const reloaded = await ctx.waitFor(async () => await loads(ctx) > loadsBefore, 240, 1000);
                if (!await csharpSettled(ctx, 240)) ctx.note('the C# server did not finish its restore');
                const restore = await runIn(ctx, 'dotnet', ['restore', 'Refactor.slnx', '-nologo', '-v', 'q'], { seconds: 300 });
                if (restore.code !== 0) ctx.note(`dotnet restore: ${restore.out.slice(-400)}`);
                if (!await csharpSettled(ctx, 240)) ctx.note('the C# server did not settle after the restore');
                ctx.record('server-reloaded', reloaded && restore.code === 0, `${restore.out.slice(-300)}; loads ${loadsBefore} -> ${await loads(ctx)}`);
            },
            expect: recorded(['server-reloaded']),
        },
        {
            id: 'S-refactorings.42', title: 'Pull Members Up adds the using the member needs (Parrot.Speak uses StringBuilder); it builds', budget: 480,
            tour: { do: 'Ctrl+. on Parrot.Speak > Pull members up...; Pull up.', expect: 'Speak lands in Bird.cs with `using System.Text;`; Parrot no longer has it; it builds.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorOnName, runCodeAction, refactorForm, memberBox, clickClosing, waitForText } = await R();
                await cursorOnName(win, ws, 'Zoo.Core/Birds/Parrot.cs', 'public string Speak(int times)', 'Speak');
                await runCodeAction(win, PULL, 15);
                const frame = await refactorForm(win, PULL_HEADING);
                const targets = (await frame.locator('#rf-target option').allInnerTexts()).map(text => text.trim());
                ctx.record('to-bird', /^Bird \(class/.test(targets[0] ?? ''), JSON.stringify(targets));
                ctx.record('speak-checked', await memberBox(frame, 'Speak').isChecked());
                await clickClosing(frame.getByRole('button', { name: 'Pull up', exact: true }));
                const bird = await waitForText(win, ws, 'Zoo.Core/Birds/Bird.cs', /Speak/, 60);
                ctx.record('in-bird', /public string Speak\(int times\)/.test(bird), bird);
                ctx.record('using-added', /^using System\.Text;/m.test(bird), bird);
                const parrot = await waitForText(win, ws, 'Zoo.Core/Birds/Parrot.cs', { test: t => !/string Speak\(/.test(t) }, 20);
                ctx.record('parrot-without', !/string Speak\(/.test(parrot), parrot);
                const result = await build(ctx);
                ctx.record('builds', result.ok, result.output);
            },
            expect: recorded(['to-bird', 'speak-checked', 'in-bird', 'using-added', 'parrot-without', 'builds']),
        },
        {
            id: 'S-refactorings.43', title: 'Pull Members Up and a base class from a NuGet package: not offered for it alone; with ITagged only ITagged is a target', budget: 240,
            tour: { do: 'Ctrl+. on PlainConverter (: JsonConverter), then on TaggedConverter (: JsonConverter, ITagged) > Pull members up...; Cancel.', expect: 'No "Pull members up..." on PlainConverter; TaggedConverter\'s targets list ITagged and not JsonConverter.', doc: `${DOC}#pull-members-up` },
            run: async ctx => {
                const { win, ws } = ctx;
                const { cursorOnName, codeActions, codeActionsOnce, runCodeAction, refactorForm, clickClosing } = await R();
                const path = 'Zoo.Core/Json/Converters.cs';
                // a class whose only base type comes from a package: nothing to pull up into
                await cursorOnName(win, ws, path, 'public class PlainConverter', 'PlainConverter');
                // ask after an entry that is there, so the server is ready (its own refactorings on a class)
                await codeActions(win, /^Extract (interface|base class)\.\.\./, 15);
                await win.keyboard.press('Escape');
                const plain = await codeActionsOnce(win);
                ctx.record('not-on-nuget-base', plain.length > 0 && !plain.some(item => PULL.test(item)), JSON.stringify(plain));
                await cursorOnName(win, ws, path, 'public class TaggedConverter', 'TaggedConverter');
                await runCodeAction(win, PULL, 15);
                const frame = await refactorForm(win, PULL_HEADING);
                const targets = (await frame.locator('#rf-target option').allInnerTexts()).map(text => text.trim());
                ctx.record('targets-itagged', targets.some(text => /^ITagged \(interface/.test(text)), JSON.stringify(targets));
                ctx.record('not-json-converter', !targets.some(text => /JsonConverter/.test(text)), JSON.stringify(targets));
                await clickClosing(frame.getByRole('button', { name: 'Cancel', exact: true }));
            },
            expect: recorded(['not-on-nuget-base', 'targets-itagged', 'not-json-converter']),
        },
    ],
};
