// docs/enhanced-refactorings.md, the forms no other check applies through the real UI (test audit 1.6), on src/__fixtures__/refactorings:
// - Change Signature on Keeper.Train(Dog dog): rename dog to pet, add int times (the calls pass 2): the declaration and the call in Hand
//   follow, the body uses pet; Ctrl+Z in Keeper.cs's editor (and Ctrl+S) gives the file back as it was
// - Move Type to Namespace on Vehicle (Zoo.Vehicles to Zoo.Transport): Vehicle.cs gets the namespace, Car.cs (same project) and Garage.cs,
//   Truck.cs (Zoo.App, another project) get using Zoo.Transport; on ZooError (shares Loner.cs's file-scoped namespace) it is refused with the reason
// - Extract Class on Dog with Bark and _barks: DogHelper.cs holds them, Dog forwards Bark (Keeper's dog.Bark() does not change)
// - Extract Members to Partial Class on Tree with Height: Tree.Part.cs holds it, Tree.cs is partial and no longer has it
// - Extract method (checked) on a condition with out var behind && (the server's own edit would not compile, CS0177): the result has
//   item = default; and compiles
// - the solution builds after all of them. Needs the C# extension (csharp: true).
import { launch, openSolutionExplorer, settle, check, part, modal } from './lib.mjs';
import {
    prepareRefactorings, waitForCSharp, read, waitForText, cursorAt, cursorOnName, runCodeAction, refactorForm, formClosed, memberBox, setBox,
    clickClosing, toastText, snapshot, changedSince, build, findFormNow,
} from './lib-refactor.mjs';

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
const ws = prepareRefactorings({}, { 'Zoo.Core/Shapes/Lookup.cs': LOOKUP });
const KEEPER = 'Zoo.Core/Keepers/Keeper.cs';
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));

    await part('change signature, and undo', async () => {
        const original = read(ws, KEEPER);
        await cursorOnName(win, ws, KEEPER, 'public void Train(Dog dog)', 'Train');
        await runCodeAction(win, /^Change signature\.\.\./, 15);
        const frame = await refactorForm(win, /Change Signature/);
        const row = name => frame.locator('.sig-row[role=group]').filter({ has: frame.locator(`input[aria-label="Name"]`) }).nth(name);
        check('the form lists the parameter dog (Dog)', await row(0).locator('input[aria-label="Name"]').inputValue() === 'dog' && await row(0).locator('input[aria-label="Type"]').inputValue() === 'Dog');
        await row(0).locator('input[aria-label="Name"]').fill('pet');
        await frame.getByRole('button', { name: 'Add parameter' }).click();
        const added = row(1);
        await added.locator('input[aria-label="Name"]').fill('times');
        await added.locator('input[aria-label="Type"]').fill('int');
        await added.locator('input[aria-label="The calls pass"]').fill('2');
        const preview = (await frame.locator('pre[aria-label="Preview"]').innerText().catch(() => '')).replace(/\s+/g, ' ');
        check('the preview shows the new declaration', /Train\(Dog pet, int times\)/.test(preview), preview);
        await clickClosing(frame.getByRole('button', { name: 'Change Signature', exact: true }));
        const keeper = await waitForText(win, ws, KEEPER, /Train\(Dog pet, int times\)/, 60);
        check('the declaration: Train(Dog pet, int times), the body uses pet', /public void Train\(Dog pet, int times\) \{ pet\.Bark\(\); \}/.test(keeper), keeper);
        check('the call in Hand passes 2', /public void Hand\(Dog dog\) \{ Train\(dog, 2\); \}/.test(keeper), keeper);
        check('the form closed', await formClosed(win, /Change Signature/));

        // Ctrl+Z in the file's editor takes the change back (one file: no question)
        await cursorAt(win, ws, KEEPER, 'public void Greet');
        await win.keyboard.press('Control+z');
        const asked = await modal(win, 3);
        if (asked) await asked.press(asked.buttons.find(label => /Undo/.test(label)) ?? asked.buttons[0]);
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+s');
        const undone = await waitForText(win, ws, KEEPER, /public void Train\(Dog dog\)/, 30);
        check('Ctrl+Z and Ctrl+S: Keeper.cs is as it was', undone === original.replace(/\r\n/g, '\n'), undone);
    });

    await part('move type to namespace', async () => {
        await cursorOnName(win, ws, 'Zoo.Core/Vehicles/Vehicle.cs', 'public class Vehicle', 'Vehicle');
        await runCodeAction(win, /^Move type to namespace\.\.\./, 15);
        const frame = await refactorForm(win, /Move Type to Namespace/);
        const move = frame.getByRole('button', { name: 'Move', exact: true });
        check('Move is off while the namespace is the current one', await move.isDisabled());
        await frame.locator('#rf-namespace').fill('Zoo..Transport');
        check('and while it is not a valid namespace', await move.isDisabled());
        await frame.locator('#rf-namespace').fill('Zoo.Transport');
        await clickClosing(move);
        const vehicle = await waitForText(win, ws, 'Zoo.Core/Vehicles/Vehicle.cs', /namespace Zoo\.Transport;/, 60);
        check('Vehicle.cs: namespace Zoo.Transport;', /^namespace Zoo\.Transport;/m.test(vehicle), vehicle);
        const car = await waitForText(win, ws, 'Zoo.Core/Vehicles/Car.cs', /using Zoo\.Transport;/, 20);
        check('Car.cs (same project, still in Zoo.Vehicles) gets using Zoo.Transport;', /using Zoo\.Transport;/.test(car) && /namespace Zoo\.Vehicles;/.test(car), car);
        const garage = await waitForText(win, ws, 'Zoo.App/Garage.cs', /using Zoo\.Transport;/, 20);
        check('Garage.cs in Zoo.App (another project) gets using Zoo.Transport;', /using Zoo\.Transport;/.test(garage), garage);
        const truck = await waitForText(win, ws, 'Zoo.App/Truck.cs', /using Zoo\.Transport;/, 20);
        check('Truck.cs too', /using Zoo\.Transport;/.test(truck), truck);

        // ZooError shares Loner.cs's file-scoped namespace with Loner: refused, with the reason
        const before = snapshot(ws);
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Loner.cs', 'public class ZooError', 'ZooError');
        await runCodeAction(win, /^Move type to namespace\.\.\./, 15);
        // the reason shows when the entry is picked (a warning), and no form opens
        const reason = await toastText(win, /own file first/, 30);
        check('ZooError (shares the file-scoped namespace with Loner) is refused: "move ZooError to its own file first"', /The file has other types in the file-scoped namespace Zoo\.Animals: move ZooError to its own file first/.test(reason), reason);
        check('no form opens', !await findFormNow(win, /Move Type to Namespace/));
        check('the refusal changes nothing', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
    });

    await part('extract class', async () => {
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
        await runCodeAction(win, /^Extract class \(choose members\)\.\.\./, 15);
        const frame = await refactorForm(win, /Extract Class/);
        const name = await frame.locator('#rf-name').inputValue();
        check('the name is proposed (DogHelper)', name === 'DogHelper', name);
        await setBox(memberBox(frame, 'Bark()'), true);
        await setBox(memberBox(frame, '_barks'), true);
        await clickClosing(frame.getByRole('button', { name: 'Extract', exact: true }));
        const helper = await waitForText(win, ws, 'Zoo.Core/Animals/DogHelper.cs', /class DogHelper/, 60);
        check('DogHelper.cs holds Bark and _barks, in namespace Zoo.Animals', /namespace Zoo\.Animals/.test(helper) && /class DogHelper/.test(helper) && /void Bark\(\)/.test(helper) && /_barks/.test(helper), helper);
        const dog = await waitForText(win, ws, 'Zoo.Core/Animals/Dog.cs', /DogHelper/, 20);
        check('Dog keeps a DogHelper field and forwards Bark', /DogHelper\s+_dogHelper/.test(dog) && /public void Bark\(\) => _dogHelper\.Bark\(\);/.test(dog), dog);
        check('Keeper\'s dog.Bark() is unchanged', /dog\.Bark\(\)/.test(read(ws, KEEPER)));
    });

    await part('extract members to partial class', async () => {
        await cursorOnName(win, ws, 'Zoo.Core/Plants/Tree.cs', 'public class Tree', 'Tree');
        await runCodeAction(win, /^Extract members to partial class\.\.\./, 15);
        const frame = await refactorForm(win, /Extract Members to Partial Class/);
        check('the part is called Part', await frame.locator('#rf-name').inputValue() === 'Part');
        await setBox(memberBox(frame, 'Height()'), true);
        await clickClosing(frame.getByRole('button', { name: 'Move', exact: true }));
        const part2 = await waitForText(win, ws, 'Zoo.Core/Plants/Tree.Part.cs', /Height/, 60);
        check('Tree.Part.cs: partial class Tree with Height, in namespace Zoo.Plants', /namespace Zoo\.Plants;/.test(part2) && /partial class Tree/.test(part2) && /int Height\(\) => 10;/.test(part2), part2);
        const tree2 = await waitForText(win, ws, 'Zoo.Core/Plants/Tree.cs', /partial class Tree/, 20);
        check('Tree.cs: public partial class Tree : Plant, without Height', /public partial class Tree : Plant/.test(tree2) && !/Height/.test(tree2), tree2);
    });

    await part('extract method (checked)', async () => {
        const path = 'Zoo.Core/Shapes/Lookup.cs';
        await cursorAt(win, ws, path, 'this.map.TryGetValue');
        // the condition of the if: three lines, without the if's closing parenthesis
        await win.keyboard.press('Shift+ArrowDown');
        await win.keyboard.press('Shift+ArrowDown');
        await win.keyboard.press('Shift+End');
        await win.keyboard.press('Shift+ArrowLeft');
        await runCodeAction(win, /^Extract method \(checked\)\.\.\./, 15);
        // the server's edit starts a rename of NewMethod: keep the name
        await win.waitForTimeout(1500);
        if (await win.locator('.rename-box').isVisible().catch(() => false)) await win.keyboard.press('Enter');
        await win.keyboard.press('Control+s');
        const lookup = await waitForText(win, ws, path, /item = default;/, 60);
        check('the new method assigns item = default; (the server\'s own result would not compile, CS0177)', /item = default;/.test(lookup) && /NewMethod\(/.test(lookup), lookup);
    });

    await part('builds', async () => {
        const result = build(ws);
        check('the solution builds after the changes', result.ok, result.output);
    });
} finally {
    await app.close();
}
