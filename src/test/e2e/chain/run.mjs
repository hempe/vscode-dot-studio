// The chain: one VS Code per run working through the chapters of scenario/ (and side/), each continuing from the state the one before
// left. See README.md in this folder. Run it in its own display: `PW_DISPLAY=91 PW_BUDGET=60 ./run.sh chain/run.mjs` from src/test/e2e.
//
//   CHAPTERS=2-4,S-chinese  which chapters (default: every main chapter from 1; chapter 0, the smoke chapter, only when asked or alone);
//                           lane names of lanes.json (web, start) stand for their chapters; an unknown name ends the run (exit 1)
//   START=3                 from chapter 3 on: restores checkpoint-2 from CHAIN_CHECKPOINTS, or runs the chapters before it first
//   CAPTURE=compare         steps with `capture` write their image below CHAIN_CAPTURE_DIR (default <out>/capture), diffed with the committed one
//   CAPTURE=1               the release run: the images replace docs/images and site/assets/images (diffed first); both modes: window
//                           1600x1000, the extension from a .vsix (CAPTURE_VSIX, or packed now), the CHANGED list in summary.json
//   VIDEO=1                 the tour video: the steps of tour-video.mjs recorded and joined into site/assets/tour.mp4 (with tour.vtt,
//                           tour.jpg and the list of steps in site/index.html); CHAPTERS defaults to the chapters that hold them
//   THEME="Default Light Modern"  the colour theme of every run (default Default Dark Modern)
//   BUDGET_SCALE=2          multiplies every step's budget (a slow runner)
//   CHAIN_SELFTEST=1        the smoke chapter's deliberate failure and hang (the runner's own test)
//   CHAIN_CHECKPOINTS       where checkpoint tarballs are kept (default <tmp>/shinobi-chain-checkpoints)
//   CHAIN_OUT               where summary.json, failure screenshots and logs go (default a new <tmp>/shinobi-chain-out-*)
//   CHAIN_SCENARIO_DIR      another folder with scenario/ and side/ (default this one)
//   UNTIL=4.7               stop after that step (passed or not; no checkpoint of its chapter is saved): work on one step
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const L = await import('../lib.mjs');
// lib.mjs's watchdog (started by launch()) ends the process at a Playwright call that hangs; here a step's budget decides, and the
// runner restarts VS Code: started first without the hang limit (a HANG_LIMIT given still sets one), it keeps only the budget's answer
L.startWatchdog({ hangSeconds: Number(process.env.HANG_LIMIT ?? 0) });
const { loadScenario, planRun, filesTo, untilProblem } = await import('./runner/scenario.mjs');
const { skipReason, notRunResults, needsChecker } = await import('./runner/needs.mjs');
const C = await import('./runner/checkpoints.mjs');
const { summarize, resultLine } = await import('./runner/summary.mjs');
const { Session, firstLine } = await import('./runner/session.mjs');
const { runStep } = await import('./runner/steps.mjs');
const { noteStart, resetTarget } = await import('./runner/resets.mjs');
const { Captures } = await import('./runner/capture.mjs');
const { captureMode, captureLine } = await import('./runner/capture-rules.mjs');
const { videoMode, videoChapters, tourProblems } = await import('./runner/video-rules.mjs');
const { TourVideo } = await import('./runner/video.mjs');
const { TOUR_VIDEO } = await import('./tour-video.mjs');
const { timing, timingTable, timingMarkdown } = await import('./runner/timing.mjs');
// CHAIN_SHOT_SLOW=10: a screenshot (slow-<step>-<n>.png in CHAIN_OUT) of each wait still running after 10 s, to see what the window shows
if (Number(process.env.CHAIN_SHOT_SLOW) > 0) {
    let shots = 0;
    timing.slowAfter = Number(process.env.CHAIN_SHOT_SLOW);
    timing.onSlow = async (step, what) => {
        const file = join(out, `slow-${String(step).replace(/[^\w.-]+/g, '-')}-${++shots}.png`);
        if (await session?.screenshot(file)) console.log(`NOTE  ${step}: ${what} still waiting after ${timing.slowAfter} s, screenshot ${file}`);
    };
}

const started = Date.now();
// every line of the run's log ends with the seconds since the run started (` @123s`): a gap between two lines is time a step or the
// runner spent without saying so. At the end, not the start: CI greps the lines by their first word (chain-lane/action.yml)
{
    const log = console.log.bind(console);
    console.log = (...args) => {
        const text = args.map(a => (typeof a === 'string' ? a : String(a))).join(' ');
        if (!text.trim()) return log(text);
        // seconds since the process started (performance.timeOrigin): the imports and the HOME set-up before the first line count too
        const at = ` @${Math.round((Date.now() - performance.timeOrigin) / 1000)}s`;
        // on the first line with text (a line that starts with a newline, such as CHAPTER's, gets it on its own text)
        const lead = text.length - text.trimStart().length;
        const nl = text.indexOf('\n', lead);
        log(nl < 0 ? `${text}${at}` : `${text.slice(0, nl)}${at}${text.slice(nl)}`);
    };
}
const scenarioDir = process.env.CHAIN_SCENARIO_DIR ?? import.meta.dirname;
const chapters = await loadScenario(scenarioDir);
const byId = id => chapters.find(c => String(c.id) === String(id));
const checkpointOf = chapter => /^checkpoint-(.+)$/.exec(String(chapter.from))?.[1];
/** The chapter whose fixture the chain to a chapter starts from */
const rootChapter = id => { let c = byId(id); while (c && checkpointOf(c)) c = byId(checkpointOf(c)); return c; };
const { fixtureOf } = await import('./runner/fixtures.mjs');
/** A fixture's part of a checkpoint's key: its folder's hash (and a generic fixture's options), or its name for one made from nothing */
const fixtureHash = chapter => {
    const f = fixtureOf(chapter);
    return `${f.source ? C.hashTree(join(L.repo, f.source)) : chapter.from}${f.options ? `|${JSON.stringify(f.options)}` : ''}`;
};
const store = process.env.CHAIN_CHECKPOINTS ?? join(L.tempRoot, 'shinobi-chain-checkpoints');
// the framework the copies are retargeted to (frameworks.mjs, PW_TFM) is part of the key: a net11.0 run never starts from a net10.0 checkpoint
const framework = L.appFramework();
const tarballOf = id => join(store, C.tarballName(`checkpoint-${id}`, C.scenarioKey(filesTo(chapters, byId(id).id), `${fixtureHash(rootChapter(id))}|${framework}`)));

const recordVideo = videoMode(process.env);
if (recordVideo) {
    const problems = tourProblems(TOUR_VIDEO, chapters.flatMap(c => c.steps.map(s => s.id)));
    if (problems.length) throw new Error(`the tour video's list:\n${problems.join('\n')}`);
}
// CHAPTERS: chapter IDs, ranges and lane names of lanes.json (expanded to their chapters); a name that is none of them ends the run
const { expandChapters, selectionError } = await import('./lanes.mjs');
const lanesConfig = existsSync(join(import.meta.dirname, 'lanes.json')) ? JSON.parse(readFileSync(join(import.meta.dirname, 'lanes.json'), 'utf8')) : undefined;
let asked = process.env.CHAPTERS?.trim() ? process.env.CHAPTERS : undefined;
if (asked !== undefined) {
    const chapterIds = chapters.map(c => c.id);
    const expanded = expandChapters(asked, lanesConfig, chapterIds);
    if (expanded.unknown.length) { console.log(`FAIL  ${selectionError(expanded.unknown, lanesConfig, chapterIds)}`); process.exit(1); }
    asked = expanded.chapters;
}
const plan = planRun(chapters, { chapters: asked ?? (recordVideo ? videoChapters(TOUR_VIDEO, chapters) : undefined), start: process.env.START, hasCheckpoint: id => existsSync(tarballOf(id)) });
const out = process.env.CHAIN_OUT ?? mkdtempSync(join(L.tempRoot, 'shinobi-chain-out-'));
mkdirSync(out, { recursive: true });
const mode = captureMode(process.env);
const captures = new Captures({ mode, repo: L.repo, out, dir: process.env.CHAIN_CAPTURE_DIR });
/** A capture run installs the extension from a .vsix (capture.sh's way: the title bar is no Extension Development Host's) */
function packVsix() {
    if (process.env.CAPTURE_VSIX) return process.env.CAPTURE_VSIX;
    const file = join(out, 'shinobi.vsix');
    console.log(`CAPTURE packing the extension: ${file}`);
    execFileSync('npx', ['--no-install', 'vsce', 'package', '--no-dependencies', '--skip-license', '-o', file], { cwd: L.repo, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 });
    return file;
}
const video = recordVideo ? new TourVideo({ list: TOUR_VIDEO, out, repo: L.repo }) : undefined;
// the tour video is filmed as the images are: the extension from a .vsix, the window 1600x1000, the side bar 423 px
// a side tour with launch.vsix: true installs the build under test from a .vsix too, packed once per run when it starts
let packed;
const sessionOptions = { ...(captures.on || video ? { capture: { vsix: packed = packVsix() } } : {}), vsix: () => (packed ??= packVsix()) };
if (video) console.log(`VIDEO the steps ${TOUR_VIDEO.map(e => e.step).join(', ')}: ${join(out, 'video')}`);
if (captures.on) console.log(`CAPTURE ${mode}: ${mode === 'release' ? 'docs/images and site/assets/images' : (process.env.CHAIN_CAPTURE_DIR ?? join(out, 'capture'))}`);
const budgetScale = Number(process.env.BUDGET_SCALE ?? 1) || 1;

const sequence = [...plan.prefix, ...plan.run];
const until = process.env.UNTIL || undefined;
const untilError = untilProblem(sequence, until);
if (untilError) { console.log(`FAIL  ${untilError}`); process.exit(1); }
if (!plan.run.length) { console.log(`FAIL  no chapter to run (CHAPTERS=${process.env.CHAPTERS ?? ''}${process.env.START ? `, START=${process.env.START}` : ''})`); process.exit(1); }
const missing = needsChecker();
console.log(`CHAIN ${sequence.map(({ chapter }) => chapter.id).join(', ') || '(nothing to run)'}${plan.prefix.length ? ` (${plan.prefix.map(p => p.chapter.id).join(', ')} first: no saved checkpoint for the start)` : ''}${plan.restore !== null ? `, from the saved checkpoint-${plan.restore}` : ''}; output ${out}`);

const results = [];
const events = [];
let session;
let ws;
let lastMark;
let lastCheckpoint = null;
let launchKey;
// CHAIN_WARM=1 (prototype, 2.3 plan step 1): a side tour that starts from the same fixture with the same options as the one before it
// keeps that one's VS Code: the window calmed, its processes killed, the workspace back at its `start` mark (git reset, clean -fdx), the
// HOME of ownHome restored, then Developer: Reload Window (a fresh extension host). CHAIN_WARM=keep: no reload (the extension host, its
// C# server and their memory stay). What a reset cannot undo is checked and said (WARM-LEAK) or makes it a cold start (WARM-COLD).
const warm = ['1', 'keep'].includes(process.env.CHAIN_WARM ?? '') ? process.env.CHAIN_WARM : undefined;
let warmKey;
let warmBase;
const W = warm ? await import('./runner/warm.mjs') : undefined;

const parseSettings = text => { try { return JSON.parse(text ?? '{}'); } catch { return {}; } };

/** VS Code (again) on the workspace, with the settings kept at the mark */
async function startSession(chapter, settingsAt) {
    if (session) await timing.runnerPhase('stop', chapter.id, undefined, () => session.stop());
    session = new Session(ws, chapter.launch ?? {}, sessionOptions);
    // the start of VS Code said before and after: a stall there (the profile template, a language pack, an install) shows in the log
    console.log(`LAUNCH VS Code for ${chapter.id}${settingsAt ? ` at ${settingsAt}` : ''}`);
    const t0 = Date.now();
    await timing.runnerPhase('launch', chapter.id, undefined, () => session.start(settingsAt ? parseSettings(C.markSettings(ws.folder, settingsAt)) : {}));
    console.log(`LAUNCH done in ${Math.round((Date.now() - t0) / 100) / 10} s`);
    launchKey = JSON.stringify(chapter.launch ?? {});
    await session.reopen(chapter.editors).catch(error => console.log(`NOTE  could not reopen the chapter's editors: ${firstLine(error)}`));
}

/** After a hang or a crash: VS Code stopped, the workspace back at the mark (nothing holds its files now), VS Code started again */
async function restartAt(chapter, name, why, step) {
    console.log(`RESTART after ${why}${step ? ` in ${step.id}` : ''}: back to ${name}`);
    events.push({ type: 'restart', step: step?.id, reason: why, to: name });
    await timing.runnerPhase('stop', chapter.id, step?.id, () => session.stop());
    await timing.runnerPhase('restart', chapter.id, step?.id, async () => C.resetTo(ws.folder, name, {}));
    await startSession(chapter, name);
}

/** After a failed step (or a detour): the window calmed, the step's processes killed, the workspace and settings back at the mark
 *  (`cleanup`: a failed clean-up step goes to the state before the scene it undoes, that step's ID; runner/resets.mjs) */
async function resetTo(chapter, name, before, step, cleanup) {
    const t0 = Date.now();
    try { await resetToUntimed(chapter, name, before, step, cleanup); } finally { timing.runner.push({ kind: 'reset', chapter: String(chapter.id), step: String(step.id), seconds: Math.round((Date.now() - t0) / 100) / 10 }); }
}
async function resetToUntimed(chapter, name, before, step, cleanup) {
    const said = await session.calm().catch(error => [`calming the window failed: ${firstLine(error)}`]);
    const killed = session.killStartedSince(before);
    try {
        C.resetTo(ws.folder, name, { settingsFile: session.settingsFile, userSettings: chapter.launch?.userSettings });
    } catch (error) {
        // a file still held open (Windows): the slow way, without VS Code
        console.log(`NOTE  the reset to ${name} failed (${firstLine(error)}): restarting VS Code for it`);
        await restartAt(chapter, name, 'a reset that failed', step);
        return;
    }
    await session.reopen(chapter.editors).catch(error => console.log(`NOTE  could not reopen the chapter's editors: ${firstLine(error)}`));
    events.push({ type: 'reset', step: step.id, to: name, killed, said, ...(cleanup ? { cleanup } : {}) });
    console.log(`RESET to ${name}${cleanup ? ` (a clean-up: the state before ${cleanup})` : ''}${killed.length ? `; killed ${killed.length} process(es) the step started` : ''}${said.length ? `; ${said.join(', ')}` : ''}`);
    for (const line of killed) console.log(`      killed ${line}`);
}

/** The workspace and VS Code ready at the chapter's `from` */
async function prepare(chapter) {
    const from = checkpointOf(chapter);
    if (!from) {
        const key = JSON.stringify([chapter.from, chapter.fixture ?? null, chapter.launch ?? {}]);
        if (warm && session && !session.closed && ws && warmKey === key) {
            const cold = await timing.runnerPhase('warm', chapter.id, undefined, () => W.warmStart({ session, ws, base: warmBase, reload: warm === '1', L, C, chapter }));
            if (!cold) {
                lastMark = 'start';
                lastCheckpoint = null;
                events.push({ type: 'warm', chapter: chapter.id });
                console.log(`START ${chapter.from} (warm: the VS Code of the chapter before, workspace reset to start) in ${ws.folder}`);
                return;
            }
            console.log(`WARM-COLD ${chapter.id}: ${cold}`);
        }
        warmKey = key;
        if (session) await timing.runnerPhase('stop', chapter.id, undefined, () => session.stop());
        const t0 = Date.now();
        await timing.runnerPhase('fixture', chapter.id, undefined, async () => { ws = fixtureOf(chapter).prepare(L); C.initRepo(ws.folder); });
        console.log(`FIXTURE ${chapter.from} copied and committed in ${Math.round((Date.now() - t0) / 100) / 10} s`);
        session = undefined;
        await startSession(chapter);
        await timing.runnerPhase('mark', chapter.id, undefined, async () => C.mark(ws.folder, 'start', { settingsFile: session.settingsFile }));
        lastMark = 'start';
        if (warm) warmBase = await W.snapshot({ session, ws });
        console.log(`START ${chapter.from} in ${ws.folder}`);
        return;
    }
    const name = `checkpoint-${from}`;
    if (ws && lastCheckpoint === String(from)) {
        // straight on from the chapter just run
    } else if (ws && C.hasMark(ws.folder, name)) {
        await resetTo(chapter, name, session.processes(), { id: `${chapter.id}.0` });
    } else {
        const file = tarballOf(from);
        if (!existsSync(file)) throw new Error(`no ${name} to start chapter ${chapter.id} from (${file})`);
        if (session) await timing.runnerPhase('stop', chapter.id, undefined, () => session.stop());
        const work = mkdtempSync(join(L.tempRoot, 'shinobi-pw-'));
        ws = { work, folder: join(work, fixtureOf(rootChapter(from)).folder) };
        await timing.runnerPhase('restore', chapter.id, undefined, async () => C.restoreTarball(file, ws.folder));
        session = undefined;
        events.push({ type: 'restore', checkpoint: name, file });
        console.log(`RESTORE ${name} from ${file} into ${ws.folder}`);
        await startSession(chapter, name);
    }
    lastMark = name;
    if (!session || session.closed || launchKey !== JSON.stringify(chapter.launch ?? {})) {
        events.push({ type: 'restart', reason: `chapter ${chapter.id} starts VS Code with other options`, to: name });
        await startSession(chapter, name);
    }
}

/** Thrown after the UNTIL step: the run ends there */
class Until extends Error {}

async function runChapter(chapter) {
    console.log(`\nCHAPTER ${chapter.id} ${chapter.title} (from ${chapter.from})`);
    // a side tour (or chapter) marked for other systems or needing what this machine lacks: every assertion NOT RUN with the reason
    const chapterSkip = skipReason(chapter, { missing });
    if (chapterSkip) {
        console.log(`NOT RUN chapter ${chapter.id}: ${chapterSkip}`);
        for (const step of chapter.steps) for (const line of notRunResults(step, chapterSkip)) { results.push(line); console.log(resultLine(line)); }
        if (chapter.steps.some(s => String(s.id) === String(until))) throw new Until();
        return;
    }
    await prepare(chapter);
    const state = {};
    // where each step of the chapter started (mark, processes): a failed clean-up step goes back to the start of its scene
    const starts = new Map();
    for (const step of chapter.steps) {
        const stepSkip = skipReason(step, { missing });
        if (stepSkip) {
            noteStart(starts, step, { mark: lastMark, before: session.processes() });
            console.log(`STEP  ${step.id} ${step.title} (not run: ${stepSkip})`);
            for (const line of notRunResults(step, stepSkip)) { results.push(line); console.log(resultLine(line)); }
            if (String(step.id) === String(until)) throw new Until();
            continue;
        }
        if (session.closed) await restartAt(chapter, lastMark, 'VS Code closed or crashed', step);
        const before = session.processes();
        noteStart(starts, step, { mark: lastMark, before });
        console.log(`STEP  ${step.id} ${step.title}${step.detour ? ' (detour)' : ''}`);
        const r = await runStep(session, { step, chapter, state, budgetScale, out, captures, video });
        results.push(...r.results);
        for (const line of r.results) console.log(resultLine(line));
        const back = r.hung || session.closed || r.failed || step.detour ? resetTarget(step, { lastMark, before, starts }) : undefined;
        if (back?.note) console.log(`NOTE  ${step.id}: ${back.note}`);
        if (r.hung || session.closed) { await restartAt(chapter, back.mark, r.hung ? 'a hang' : 'VS Code closed or crashed', step); lastMark = back.mark; }
        else if (r.failed || step.detour) { await resetTo(chapter, back.mark, back.before, step, back.cleanup); lastMark = back.mark; }
        else { await timing.runnerPhase('mark', chapter.id, step.id, async () => C.mark(ws.folder, `after-${step.id}`, { settingsFile: session.settingsFile })); lastMark = `after-${step.id}`; }
        if (String(step.id) === String(until)) throw new Until();
    }
    const name = `checkpoint-${chapter.id}`;
    C.mark(ws.folder, name, { settingsFile: session.settingsFile });
    lastMark = name;
    lastCheckpoint = String(chapter.id);
    if (Number.isInteger(chapter.id)) {
        const file = tarballOf(chapter.id);
        await timing.runnerPhase('checkpoint', chapter.id, undefined, async () => C.saveTarball(ws.folder, file));
        console.log(`CHECKPOINT ${name} saved: ${file}`);
    }
}

let exitCode = 1;
const stopAll = async () => { await session?.stop().catch(() => {}); };
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { void stopAll().then(() => process.exit(1)); });
try {
    for (const { chapter } of sequence) await runChapter(chapter);
    exitCode = 0;
} catch (error) {
    if (error instanceof Until) {
        console.log(`UNTIL ${until}: the run stops after it`);
        exitCode = 0;
    } else {
        console.log(`FAIL  the run stopped: ${error?.stack ?? error}`);
        results.push({ step: '-', assertion: 'runner', title: 'the run went through', result: 'fail', seconds: 0, detail: firstLine(error) });
    }
} finally {
    await captures.close().catch(() => {});
    await stopAll();
}
const videoLines = video ? await video.assemble().catch(error => [`VIDEO not written: ${error?.message ?? error}`]) : [];
const summary = summarize(results, { started, ended: Date.now(), events });
const changed = captures.report.filter(c => c.status !== 'same');
writeFileSync(join(out, 'summary.json'), JSON.stringify({
    ...summary.json, plan: { restore: plan.restore, chapters: sequence.map(s => s.chapter.id) }, workspace: ws?.folder,
    ...(captures.on ? { capture: { mode, images: captures.report, changed: changed.map(c => c.file) } } : {}),
    timing: timing.json(summary.json.seconds),
}, null, 2));
console.log(`\nSUMMARY ${summary.counts.pass} passed, ${summary.counts.fail} failed, ${summary.counts['not-run']} not run, ${summary.counts.xfail} known issues (XFAIL), ${events.filter(e => e.type === 'reset').length} reset(s), ${events.filter(e => e.type === 'restart').length} restart(s) in ${summary.json.seconds} s`);
for (const line of summary.lines.filter(l => !l.startsWith('PASS'))) console.log(line);
if (summary.json.nothingRan) console.log('FAIL  nothing ran: no assertion passed or failed (every step not run on this machine, or none planned)');
if (captures.on) {
    console.log(`\nCAPTURES ${captures.report.length} image(s), ${changed.length} to look at (CHANGED, NEW, FAILED)`);
    for (const entry of captures.report) console.log(captureLine(entry));
}
for (const line of videoLines) console.log(line);
for (const line of timingTable(timing)) console.log(line);
// CI: the same in the job's summary page
if (process.env.GITHUB_STEP_SUMMARY) {
    try { appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${timingMarkdown(timing, `Where the time went (${sequence.map(s => s.chapter.id).join(', ')}; ${summary.json.seconds} s)`)}`); } catch (error) { console.log(`NOTE  no timing in the job summary: ${firstLine(error)}`); }
}
console.log(`summary ${join(out, 'summary.json')}`);
process.exit(summary.exitCode || (exitCode ? 1 : 0));
