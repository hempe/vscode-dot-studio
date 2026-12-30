// The Getting Started walkthrough (package.json `contributes.walkthroughs`): its steps, their buttons, images and texts in every language
import * as fs from 'fs';
import * as path from 'path';
import { GETTING_STARTED_WALKTHROUGH } from '../../../activation/contributions/solution.manifest';

const root = path.join(__dirname, '../../../..');
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const pkg = readJson('package.json');
const walkthrough = pkg.contributes.walkthroughs.find((candidate: { id: string }) => `${pkg.publisher}.${pkg.name}#${candidate.id}` === GETTING_STARTED_WALKTHROUGH);
const languages = fs.readdirSync(root).filter(name => /^package\.nls(\..+)?\.json$/.test(name));
const nlsKey = (value: string) => /^%(.+)%$/.exec(value)?.[1];

/** VS Code's own commands a step may run besides this extension's */
const WORKBENCH_COMMANDS = ['workbench.view.testing.focus', 'workbench.action.openGlobalKeybindings'];

/** The buttons of a description: lines that are only a link (VS Code shows those as buttons), with the command each runs */
const buttons = (description: string) => description.split('\n')
    .map(line => /^\[([^\]]+)\]\(command:([\w.-]+)(\?[^)]*)?\)$/.exec(line.trim()))
    .filter((match): match is RegExpExecArray => match !== null)
    .map(match => ({ label: match[1], command: match[2], args: match[3] ?? '' }));

describe('Getting Started walkthrough', () => {
    it('is the walkthrough the Getting Started command opens', () => {
        expect(walkthrough).toBeDefined();
        expect(pkg.contributes.commands.map((command: { command: string }) => command.command)).toContain('shinobi.gettingStarted');
    });

    it('has the five steps: Solution Explorer, F5, NuGet, Test Explorer, the keys', () => {
        expect(walkthrough.steps.map((step: { id: string }) => step.id)).toEqual(['solutionExplorer', 'startupProject', 'nuget', 'tests', 'keys']);
    });

    it('every text is a translated key, in every language', () => {
        for (const file of languages) {
            const nls = readJson(file);
            for (const value of [walkthrough.title, walkthrough.description, ...walkthrough.steps.flatMap((step: any) => [step.title, step.description, step.media.altText])]) {
                const key = nlsKey(value);
                expect(key).toBeDefined();
                expect([file, key, typeof nls[key!]]).toEqual([file, key, 'string']);
            }
        }
    });

    it('every step has a button running a command that exists, the same buttons in every language', () => {
        const declared = new Set(pkg.contributes.commands.map((command: { command: string }) => command.command));
        const english = readJson('package.nls.json');
        for (const step of walkthrough.steps) {
            const key = nlsKey(step.description)!;
            const expected = buttons(english[key]);
            expect([step.id, expected.length > 0]).toEqual([step.id, true]);
            for (const { command } of expected) {
                expect([step.id, command, declared.has(command) || WORKBENCH_COMMANDS.includes(command)]).toEqual([step.id, command, true]);
            }
            for (const file of languages) {
                const translated = buttons(readJson(file)[key]).map(({ command, args }) => command + args);
                expect([file, step.id, translated]).toEqual([file, step.id, expected.map(({ command, args }) => command + args)]);
            }
        }
    });

    it('every step is marked done by what it shows (a view opened or a command run)', () => {
        for (const step of walkthrough.steps) {
            expect([step.id, step.completionEvents.length > 0]).toEqual([step.id, true]);
            for (const event of step.completionEvents) {
                expect(event).toMatch(/^(onView|onCommand):[\w.-]+$/);
            }
        }
    });

    it('shows images of docs/images, which webpack copies into the package', () => {
        const ignore = fs.readFileSync(path.join(root, '.vscodeignore'), 'utf8');
        expect(ignore).toMatch(/^!out\/walkthrough\/\*\*$/m);
        for (const step of walkthrough.steps) {
            expect(step.media.image).toMatch(/^out\/walkthrough\/[\w.-]+\.(png|gif)$/);
            expect(fs.existsSync(path.join(root, 'docs/images', path.basename(step.media.image)))).toBe(true);
        }
    });
});
