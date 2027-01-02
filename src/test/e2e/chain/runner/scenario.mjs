// The scenario: chapter modules (scenario/NN-*.mjs, side/*.mjs) loaded, checked against the module shape of the 1.9 plan (section 2)
// and put in order; the run plan (CHAPTERS, START) on top of it. No Playwright here: src/test/unit/e2e/chainRunner.test.ts loads it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OVERLAYS } from './capture-rules.mjs';
import { FIXTURE_NAMES, GENERIC_FIXTURE, fixtureProblems } from './fixtures.mjs';
import { gateProblems, SYSTEMS } from './needs.mjs';
import { cleanupProblems } from './resets.mjs';

const CHAPTER_KEYS = new Set(['id', 'title', 'from', 'fixture', 'leaves', 'steps', 'launch', 'editors', 'only', 'needs']);
const STEP_KEYS = new Set(['id', 'title', 'tour', 'budget', 'run', 'expect', 'capture', 'detour', 'cleanup', 'only', 'needs', 'knownIssue']);
const TOUR_KEYS = new Set(['do', 'expect', 'doc']);
// recorded: an assertion recorded from inside `run` (ctx.record), declared with steps-lib.mjs's recorded([...slugs])
const EXPECT_KEYS = new Set(['id', 'check', 'recorded']);
/**
 * A chapter's `launch` (lib.mjs launch()'s options and the runner's own):
 *   csharp, microsoftOnly, monoDebug, userSettings, args, env, workspaceTrust   launch()'s
 *   ownHome      a HOME of the run's own (fixtures.mjs ownHomeEnv)
 *   locale       VS Code in another display language (a code of scripts/languages.js: 'zh-cn', 'de'...)
 *   install      extensions from the gallery, installed into the run's extensions folder
 *   vsix         the extension installed from a .vsix instead of the development copy: true (the build under test, packed once per
 *                run) or a path
 *   executable   another editor's executable (a path, or env:<NAME>: the path in that variable; VSCodium), instead of CODE_EXECUTABLE
 *   noFolder     an empty window (no folder opened)
 *   offline      the window's network off: every host but localhost resolves to nothing (--host-resolver-rules, as check-tree-icons)
 */
export const LAUNCH_KEYS = new Set(['csharp', 'microsoftOnly', 'monoDebug', 'userSettings', 'args', 'env', 'workspaceTrust', 'ownHome', 'locale', 'install', 'vsix', 'executable', 'noFolder', 'offline', 'extensionCopy']);
/** launch.extensionCopy: the extension started from a copy of the repository changed so (session.mjs) */
export const EXTENSION_COPIES = ['without-refactorings'];
const CAPTURE_KEYS = new Set(['file', 'crop', 'box', 'gif', 'shows', 'volatile', 'allow', 'panel', 'scale']);
const GIF_KEYS = new Set(['until']);
/** The crop regions a capture can name (capture.mjs maps them to parts of the window); joined with + for their union */
export const REGIONS = ['window', 'tree', 'sidebar', 'editor', 'panel', 'statusbar', 'activitybar', 'quickinput', 'dialog', 'notifications'];
/** Where a chapter can start: a fixture (a fresh workspace, fixtures.mjs) or the checkpoint an earlier chapter left */
export const FIXTURES = FIXTURE_NAMES;

/** The runner's own result IDs of a step: <step>/run (ran through within its budget), <step>/pose (the view a capture shows), <step>/capture (its image) */
const RESERVED = new Set(['run', 'pose', 'capture']);
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SIDE_ID = /^S-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isMain = id => Number.isInteger(id) && id >= 0;

const unknownKeys = (object, allowed) => Object.keys(object ?? {}).filter(key => !allowed.has(key));

/**
 * Checks the chapter modules (`parts`: [{ file, chapter }], the default exports) and joins the files of one chapter (02a-, 02b-) in file
 * order. Returns { errors: [text], chapters: [{ id, title, from, leaves, launch, editors, steps, files }] } with the main chapters in id
 * order, then the side tours by name.
 */
export function validateScenario(parts) {
    const errors = [];
    const byId = new Map();
    const sorted = [...parts].sort((a, b) => a.file.localeCompare(b.file));
    for (const { file, chapter } of sorted) {
        const where = `${file}: chapter ${chapter?.id}`;
        if (!chapter || typeof chapter !== 'object') { errors.push(`${file}: exports no chapter (export default { id, title, from, steps })`); continue; }
        for (const key of unknownKeys(chapter, CHAPTER_KEYS)) errors.push(`${where}: unknown key "${key}"`);
        if (!isMain(chapter.id) && !SIDE_ID.test(String(chapter.id))) errors.push(`${where}: id must be a chapter number or S-<name>`);
        if (typeof chapter.title !== 'string' || !chapter.title) errors.push(`${where}: no title`);
        if (!Array.isArray(chapter.steps)) { errors.push(`${where}: steps must be a list`); continue; }
        if (chapter.editors !== undefined && !(Array.isArray(chapter.editors) && chapter.editors.every(e => typeof e === 'string'))) errors.push(`${where}: editors must be a list of paths in the workspace`);
        if (chapter.launch !== undefined && (typeof chapter.launch !== 'object' || chapter.launch === null)) errors.push(`${where}: launch must be launch()'s options`);
        else for (const key of unknownKeys(chapter.launch, LAUNCH_KEYS)) errors.push(`${where}: launch: unknown key "${key}"`);
        if (chapter.launch?.env !== undefined && !(typeof chapter.launch.env === 'object' && chapter.launch.env !== null && Object.values(chapter.launch.env).every(v => typeof v === 'string'))) errors.push(`${where}: launch: env maps names to strings`);
        if (chapter.launch?.vsix !== undefined && chapter.launch.vsix !== true && typeof chapter.launch.vsix !== 'string') errors.push(`${where}: launch: vsix is true (the build under test) or a .vsix path`);
        if (chapter.launch?.executable !== undefined && (typeof chapter.launch.executable !== 'string' || !chapter.launch.executable)) errors.push(`${where}: launch: executable is a path or env:<NAME>`);
        if (chapter.launch?.extensionCopy !== undefined && !EXTENSION_COPIES.includes(chapter.launch.extensionCopy)) errors.push(`${where}: launch: extensionCopy is ${EXTENSION_COPIES.map(c => `'${c}'`).join(' or ')}`);
        for (const e of gateProblems(chapter)) errors.push(`${where}: ${e}`);
        if (chapter.fixture !== undefined && !GENERIC_FIXTURE.test(String(chapter.from))) errors.push(`${where}: fixture options only with from: 'fixture:<path>'`);
        // recorded assertions are declared by their slug (steps-lib.mjs recorded()): their ID is the step's
        for (const step of Array.isArray(chapter.steps) ? chapter.steps : []) {
            for (const assertion of Array.isArray(step?.expect) ? step.expect : []) {
                if (assertion?.recorded === true && typeof assertion.id === 'string' && !assertion.id.includes('/')) assertion.id = `${step.id}/${assertion.id}`;
            }
        }
        const joined = byId.get(chapter.id);
        if (joined) {
            if (chapter.from !== joined.from) errors.push(`${where}: from ${JSON.stringify(chapter.from)} differs from ${JSON.stringify(joined.from)} of ${joined.files[0]}`);
            joined.files.push(file);
            joined.steps.push(...chapter.steps);
            if (chapter.leaves) joined.leaves = chapter.leaves;
            if (chapter.editors) joined.editors = chapter.editors;
        } else {
            byId.set(chapter.id, { id: chapter.id, title: chapter.title, from: chapter.from, fixture: chapter.fixture, only: chapter.only, needs: chapter.needs, leaves: chapter.leaves, launch: chapter.launch, editors: chapter.editors ?? [], steps: [...chapter.steps], files: [file] });
        }
    }
    const chapters = [...byId.values()].sort((a, b) => isMain(a.id) && isMain(b.id) ? a.id - b.id : isMain(a.id) ? -1 : isMain(b.id) ? 1 : String(a.id).localeCompare(String(b.id)));

    const stepIds = new Set();
    const assertionIds = new Set();
    for (const chapter of chapters) {
        const where = `chapter ${chapter.id}`;
        const from = String(chapter.from ?? '');
        const checkpoint = /^checkpoint-(.+)$/.exec(from);
        if (checkpoint) {
            const earlier = chapters.find(c => String(c.id) === checkpoint[1]);
            if (!earlier || !isMain(earlier.id) || (isMain(chapter.id) && earlier.id >= chapter.id)) errors.push(`${where}: from ${from}, but no earlier chapter ${checkpoint[1]}`);
        } else if (from.startsWith('fixture:')) {
            for (const e of fixtureProblems(from, chapter.fixture)) errors.push(`${where}: ${e}`);
        } else if (!FIXTURES.includes(from)) {
            errors.push(`${where}: from ${JSON.stringify(chapter.from)} is not ${FIXTURES.join(', ')}, fixture:<path> or checkpoint-<id>`);
        }
        chapter.steps.forEach((step, index) => {
            const id = step?.id;
            const at = `step ${id}`;
            if (!new RegExp(`^${String(chapter.id).replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}\\.[1-9]\\d*$`).test(String(id))) errors.push(`${at}: step ID ${id} is not <chapter>.<n> of ${where}`);
            if (stepIds.has(id)) errors.push(`duplicate step ID ${id}`);
            stepIds.add(id);
            for (const key of unknownKeys(step, STEP_KEYS)) errors.push(`${at}: unknown key "${key}"`);
            if (typeof step.title !== 'string' || !step.title) errors.push(`${at}: no title`);
            if (!(typeof step.budget === 'number' && step.budget > 0)) errors.push(`${at}: budget must be a positive number of seconds`);
            if (step.run !== undefined && typeof step.run !== 'function') errors.push(`${at}: run must be a function`);
            if (step.expect !== undefined && !Array.isArray(step.expect)) errors.push(`${at}: expect must be a list`);
            if (!step.run && !(step.expect?.length)) errors.push(`${at}: has neither run nor expect`);
            if (step.detour !== undefined && typeof step.detour !== 'boolean') errors.push(`${at}: detour must be true or false`);
            for (const e of cleanupProblems(chapter.steps, index)) errors.push(`${at}: ${e}`);
            for (const e of gateProblems(step)) errors.push(`${at}: ${e}`);
            if (step.knownIssue !== undefined) {
                const k = step.knownIssue;
                if (!Array.isArray(k?.on) || !k.on.length || k.on.some(system => !SYSTEMS.includes(system))) errors.push(`${at}: knownIssue.on must list systems of ${SYSTEMS.join(', ')}`);
                if (!Number.isInteger(k?.issue) || k.issue <= 0) errors.push(`${at}: knownIssue.issue must be a GitHub issue number`);
                if (typeof k?.why !== 'string' || !k.why) errors.push(`${at}: knownIssue.why must say what fails`);
                if (k?.when !== undefined && typeof k.when !== 'function') errors.push(`${at}: knownIssue.when must be a function`);
            }
            if (step.tour !== undefined) {
                for (const key of unknownKeys(step.tour, TOUR_KEYS)) errors.push(`${at}: tour: unknown key "${key}"`);
                for (const key of ['do', 'expect']) if (typeof step.tour?.[key] !== 'string') errors.push(`${at}: tour: ${key} must be Markdown text`);
            }
            for (const assertion of Array.isArray(step.expect) ? step.expect : []) {
                const aid = assertion?.id;
                for (const key of unknownKeys(assertion, EXPECT_KEYS)) errors.push(`assertion ${aid}: unknown key "${key}"`);
                const slash = String(aid).indexOf('/');
                if (slash < 0 || String(aid).slice(0, slash) !== String(id) || !SLUG.test(String(aid).slice(slash + 1))) errors.push(`${at}: assertion ID ${aid} is not ${id}/<slug>`);
                if (RESERVED.has(String(aid).slice(slash + 1))) errors.push(`${at}: assertion ID ${aid}: the runner writes /run, /pose and /capture itself`);
                if (assertionIds.has(aid)) errors.push(`duplicate assertion ID ${aid}`);
                assertionIds.add(aid);
                if (typeof assertion?.check !== 'function') errors.push(`assertion ${aid}: check must be a function`);
                if (assertion?.recorded !== undefined && assertion.recorded !== true) errors.push(`assertion ${aid}: recorded is true (steps-lib.mjs recorded())`);
            }
            if (step.capture !== undefined) {
                const capture = step.capture;
                for (const key of unknownKeys(capture, CAPTURE_KEYS)) errors.push(`${at}: capture: unknown key "${key}"`);
                if (typeof capture?.file !== 'string' || !/\.(png|gif)$/.test(capture.file)) errors.push(`${at}: capture: file must be a .png or .gif path`);
                if (typeof capture?.file === 'string' && !/^(docs\/images|site\/assets\/images)\/[^/]+\.(png|gif)$/.test(capture.file)) errors.push(`${at}: capture: file must be in docs/images/ or site/assets/images/`);
                for (const region of String(capture?.crop ?? 'window').split('+')) if (!REGIONS.includes(region)) errors.push(`${at}: capture: unknown region "${region}"`);
                if (capture?.box !== undefined) {
                    const box = capture.box;
                    if (!(box && ['x', 'y', 'width', 'height'].every(k => Number.isInteger(box[k]) && box[k] >= 0) && box.width > 0 && box.height > 0)) errors.push(`${at}: capture: box is { x, y, width, height } in whole pixels of the window`);
                    if (capture.crop !== undefined) errors.push(`${at}: capture: box or crop, not both`);
                }
                for (const key of ['shows', 'volatile']) if (capture?.[key] !== undefined && typeof capture[key] !== 'function') errors.push(`${at}: capture: ${key} must be a function ctx => [locators]`);
                if (capture?.allow !== undefined && !(Array.isArray(capture.allow) && capture.allow.every(a => OVERLAYS.includes(a)))) errors.push(`${at}: capture: allow lists overlays of ${OVERLAYS.join(', ')}`);
                if (capture?.panel !== undefined && !['open', 'closed'].includes(capture.panel)) errors.push(`${at}: capture: panel is open or closed`);
                if (capture?.scale !== undefined && !(Number.isInteger(capture.scale) && capture.scale > 0)) errors.push(`${at}: capture: scale is a width in pixels`);
                if (capture?.gif !== undefined) {
                    for (const key of unknownKeys(capture.gif, GIF_KEYS)) errors.push(`${at}: capture: gif: unknown key "${key}"`);
                    if (!String(capture.file).endsWith('.gif')) errors.push(`${at}: capture: gif only for a .gif file`);
                    const until = capture.gif?.until;
                    const later = chapter.steps.slice(index + 1).some(s => s?.id === until);
                    if (until !== undefined && !later) errors.push(`${at}: capture: gif.until ${until} is no later step of ${where}`);
                }
            }
        });
    }
    return { errors, chapters };
}

/** CHAPTERS: "2-4", "0,2,5-6", "S-chinese,3" -> the ids in that order */
export function parseChapterList(spec) {
    const ids = [];
    for (const piece of String(spec ?? '').split(',').map(p => p.trim()).filter(Boolean)) {
        const range = /^(\d+)\s*-\s*(\d+)$/.exec(piece);
        if (range) for (let i = Number(range[1]); i <= Number(range[2]); i++) ids.push(i);
        else ids.push(/^\d+$/.test(piece) ? Number(piece) : piece);
    }
    return ids;
}

/** The chapters from the start of the chain to `id`, following `from` back to a fixture: [1, 2] for checkpoint-2 */
function chainTo(chapters, id) {
    const path = [];
    for (let current = chapters.find(c => c.id === id); current; ) {
        path.unshift(current);
        const checkpoint = /^checkpoint-(.+)$/.exec(String(current.from));
        current = checkpoint ? chapters.find(c => String(c.id) === checkpoint[1]) : undefined;
    }
    return path;
}

const checkpointOf = chapter => { const m = /^checkpoint-(.+)$/.exec(String(chapter.from)); return m ? (/^\d+$/.test(m[1]) ? Number(m[1]) : m[1]) : null; };

/**
 * What a run does: { restore, prefix, run }. `run`: the chapters asked for (CHAPTERS, default every main chapter from 1, or chapter 0
 * when it is the only one), from START on. Their first one needs the checkpoint of its `from`: `restore` is that chapter's id when
 * `hasCheckpoint(id)` says a saved one fits, otherwise `prefix` lists the chapters that make it, run first. Each entry is { chapter }.
 */
export function planRun(chapters, { chapters: spec, start, hasCheckpoint = () => false } = {}) {
    const asked = parseChapterList(spec);
    const main = chapters.filter(c => isMain(c.id));
    let selected = asked.length
        ? asked.map(id => chapters.find(c => c.id === id)).filter(Boolean)
        : (main.some(c => c.id >= 1) ? main.filter(c => c.id >= 1) : main);
    if (start !== undefined && start !== '' && start !== null) selected = selected.filter(c => !isMain(c.id) || c.id >= Number(start));
    const first = selected[0];
    const needed = first ? checkpointOf(first) : null;
    let restore = null;
    let prefix = [];
    if (needed !== null) {
        if (hasCheckpoint(needed)) restore = needed;
        else prefix = chainTo(chapters, needed);
    }
    return { restore, prefix: prefix.map(chapter => ({ chapter })), run: selected.map(chapter => ({ chapter })) };
}

/**
 * UNTIL=<step>: the run stops after that step (whether it passed or not; no checkpoint of the chapter is saved). Returns the problem
 * when the step is not in the run's chapters (`sequence`: the planned chapters, prefix and run), else undefined.
 */
export function untilProblem(sequence, until) {
    if (until === undefined || until === null || until === '') return undefined;
    const steps = sequence.flatMap(({ chapter }) => chapter.steps.map(s => String(s.id)));
    return steps.includes(String(until)) ? undefined : `UNTIL=${until}: no such step in the chapters of this run (${sequence.map(({ chapter }) => chapter.id).join(', ') || 'none'})`;
}

/** The scenario's files: scenario/*.mjs and side/*.mjs below `dir`, by name */
export function scenarioFiles(dir) {
    const list = sub => existsSync(join(dir, sub)) ? readdirSync(join(dir, sub)).filter(n => n.endsWith('.mjs')).sort().map(n => `${sub}/${n}`) : [];
    return [...list('scenario'), ...list('side')];
}

/** Imports and validates the scenario below `dir` (the chain folder, or CHAIN_SCENARIO_DIR); throws with every error */
export async function loadScenario(dir) {
    const parts = [];
    for (const file of scenarioFiles(dir)) {
        const module = await import(pathToFileURL(join(dir, file)).href);
        parts.push({ file, chapter: module.default, text: readFileSync(join(dir, file), 'utf8') });
    }
    const { errors, chapters } = validateScenario(parts);
    if (errors.length) throw new Error(`the scenario has errors:\n  ${errors.join('\n  ')}`);
    for (const chapter of chapters) chapter.texts = chapter.files.map(file => ({ name: file, text: parts.find(p => p.file === file).text }));
    return chapters;
}

/** The files (name, text) of the chapters that lead to checkpoint `id`: what its scenario key is made of */
export function filesTo(chapters, id) {
    return chainTo(chapters, id).flatMap(chapter => chapter.texts ?? []);
}
