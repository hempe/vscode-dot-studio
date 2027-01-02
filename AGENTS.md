# Working on this repository as an agent

How AI agents (and the people running them) work here. [CLAUDE.md](CLAUDE.md) says what the code is and its rules (architecture, translations, docs, menus); this file says how to work: tests, VS Code runs, git, CI, issues. Building and running are in [DEVELOPER.md](DEVELOPER.md).

The brief you were given says what to do, on which branch, and which display or folders are yours. Where it and this file disagree, the brief wins.

## Who does what

- **The main session** plans, writes the briefs, starts and watches the agents (and CI), reviews their work, merges it into the release branch, and releases. It edits docs, the roadmap, the changelog, this file and the website, but writes no code.
- **Keep the machine busy.** Whenever an agent finishes, or the running ones only wait (CI, a long run), the main session starts the next unblocked items from the release's list without asking, as many as the machine's memory allows (each agent with its own display, branch and folders). An item that only waits for a merge is not blocked: start it and merge later.
- **Agents** do the work: features, bug fixes, tests, Playwright checks, chain steps, scripts.
- **At the merge, the cheaper path wins.** Something small that breaks when finished work is merged (a conflict, a failing test, a missing file), the main session fixes itself; something strange, random or big goes back to the agent.

## Before you start

- Read CLAUDE.md and this file.
- Look at GitHub first: the issue you work on, newer issues on the same thing, and open pull requests that mention it. Don't redo work someone already did on a branch or PR.
- Work in your own git worktree on your own branch, from the base branch the brief names (`git fetch` first).
- Run `npm ci` in your worktree, and again in `src/test/e2e` before Playwright runs. Don't link another checkout's `node_modules`.

## What "done" means

- **Visual Studio's behaviour and look.** The extension replaces Visual Studio for a team that uses it today. Something that isn't how Visual Studio does it: ask in your report instead of building it.
- **Complete, or not at all.** A feature ships only whole: it works, its docs page explains it, every user-visible text is translated (all languages in `l10n/` and `package.nls.*.json`), and a Playwright check shows it in the real VS Code. Half-done work stays on its branch.
- **Docs in the same commit.** A change a user can notice updates its page under `docs/`. Docs are read by people: short paragraphs and lists, plain words, no walls of text. Rename something, and every doc that names it changes in the same commit.
- **Screenshots and GIFs** are taken at the end of a release, not by you.

## How to work

- **Test first.** Every behaviour gets a failing unit test (Vitest) before the code. A bug you find: a unit test that fails, then the fix.
- **A bug the chain or a check found:** reproduce it in a unit test first and iterate fix and unit test (seconds). Run the chain part or check that found it **once at the end** as proof, not after every attempt. The unit test covers the general rule (every file kind, every setting of a view), not only the one case, so the next bug of its kind fails early.
- **Run tests when you think you're done**, not after every small step: typecheck, lint, the test files you wrote or that cover your change, and the Playwright checks your change affects. Then fix what broke and re-run only that.
- **Which tests:** `npm run affected origin/<base branch>` lists the unit test files and Playwright checks your diff needs (see DEVELOPER.md, "Which tests a change needs"). Name test files explicitly; no full-suite runs while you work (the full suite is for the pull request), no `--changedSince`.
- **Playwright:** once per changed check; three times only for a new check or changed waits. A wide change runs two or three representative checks.
- **Judge by exit codes,** not by grepping the output.

## Waits in tests

- **Wait for the thing.** Never sleep a fixed time and then assert once. Wait for the condition with a deadline (`waitFor`, a polling helper, file content), or use fake timers. A short pause inside a polling loop is fine.
- **Windows writes files late.** A file may exist empty first and get its content later (EBUSY/EPERM meanwhile). Wait until it exists and has the expected content (a closing tag, a namespace line, JSON that parses), then assert.
- **A wait whose result nobody checks** is a bug in the test: check what the docs promise, or remove it.
- **A check that fails now and then** gets its cause found and fixed, not retried away. A rerun only tells runner trouble (no runner, a 503 from the Marketplace) from a real failure; a pass on the rerun doesn't close the question.
- **Waiting for "nothing happens"** (an expected no): keep it as short as the product's own timing allows and say why in a comment.

## Running VS Code and apps

- **Never on the user's desktop.** VS Code, Electron, browsers and apps run only in your own Xvfb display: `DISPLAY` set explicitly, `WAYLAND_DISPLAY` unset, your own `--user-data-dir` and `--extensions-dir`, a copy of the fixture in your temp folder (never `src/__fixtures__`).
- **Command-line app starts** (`dotnet run`, `dotnet watch`) inherit the desktop and open the user's real browser. Run them as
  `env -u DISPLAY -u WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS=disabled: BROWSER=true DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER=1 <cmd>`
  (or with `DISPLAY` set to your own Xvfb).
- **Kill what you start,** also the processes it started (language servers, MSBuild nodes, `dotnet watch`, apps): a killed run leaves them behind, holding memory.

## The machine and the user's files

- **Never read, print or change the user's own configuration**: `~/.nuget/NuGet/NuGet.Config` (it holds credentials), certificate stores, `~/.aspire`, the global template cache. Tests isolate `HOME`, `NUGET_PACKAGES` and `DOTNET_CLI_HOME` under their temp folder.
- **No machine-wide commands**: no global installs (.NET tools only local or under your temp folder), no `dotnet build-server shutdown`, no `dotnet dev-certs --trust` against the real machine.
- **Temp folders:** `/tmp` may be RAM. Big things (work copies, package folders, SDKs, frame dumps) go into the folder your brief names. Delete every folder you created before you report.
- **Shell safety:** never `rm -rf` inside a chained command, and never with a glob. Make a fresh folder (`mktemp -d`) instead of clearing one; delete with a full path, as a command of its own.
- **Wait loops** always have a deadline (`timeout 2h bash -c '...'`). `until ! pgrep -f X` never ends (pgrep matches the loop itself): wait on a file or a PID. Stop every background loop you started.

## Work so you can be killed at any moment

The machine can reboot, freeze or be paused at any time, and the session that started you may be gone afterwards. Work so that a new agent can pick up where you stopped, from what is on disk and on GitHub:

- **Your own branch from the first minute**, pushed right away (an empty WIP commit is fine), in your own worktree.
- **Commit and push after every step that works**, not at the end. Nothing important lives only in your head or in a terminal.
- **A note of where you are:** keep `NOTES.md` in your work folder (outside the repository): the task, what's done, what's next, what you found (causes, run IDs, measurements). Update it at each push.
- **Long runs leave their results on disk** (logs, `summary.json`) in your work folder, so a run that finished while you were gone still counts.
- **Small steps that can be repeated:** a step run twice does no harm (no half-written files, temp folders made fresh, no state only in memory).
- **Resuming:** read your `NOTES.md`, `git log` of your branch and the last run's output first; don't start over.

## Git

- **Commit and push often:** after every meaningful change, before every long run, and at least every 15 minutes. A `WIP: <what>` commit on your own branch is fine (say in its message if tests fail). Results outside git (logs, measurements) go into your work folder, never only into a temp folder.
- **Commit only what you meant to.** Before every commit, look at `git status`: no caches, temp folders, logs or test output (a test that faked Windows on Linux once committed 561 cache files under a folder named `undefined\temp`, and every Windows checkout failed). Add files by name, not with `git add -A` on the whole tree.
- **No merge, no pull request** unless your brief says so. The main session merges.
- **Spikes and probes** stay on `probe/...` branches, never in `master`.

## CI

- **CI runs for three reasons only:** a push to `master`, a pull request into `master`, or by hand for a system you can't run locally (Windows, macOS) before that pull request. Never dispatch Linux CI: run it locally.
- **By hand:** `playwright.yml` with only your checks or chapters and `-f os=windows-latest` (or macOS), and only when the change can behave differently there (paths, files, keys, processes). With a pull request open, its own runs are the confirmation: no full runs by hand.
- **Waiting for a run:** don't sit on it. Commit, push, and end your turn with a hand-back whose first line is `CI-WAIT <run-id>`, followed by what you'll do with each outcome. The main session watches and resumes you.
- **API budget:** 5,000 GitHub requests an hour for everyone together. Never `gh run watch` without `--interval 60`.
- **macOS** never holds back a merge or a release; Linux and Windows green is the gate.

## GitHub issues

- **Don't comment on, edit, close or label issues or pull requests** (ours too) unless your brief says so. Findings go into your report.
- **Filing a new bug issue** (label `bug`) is fine when your brief says "file an issue".
- **Bugs in tools under us** (C# extension, Roslyn, netcoredbg, the .NET SDK, VS Code, Aspire) are not posted anywhere until 1.10 ships (SharpDbg excepted: its pull requests may go up now, each text shown to the user first). Add them to [docs/roadmap.md](docs/roadmap.md), "Upstream fixes we can contribute" (what, repro, our workaround), with a draft in `docs/superpowers/upstream/<name>.md` (that folder is git-ignored: `git add -f`).

## A bug that seems unfixable

Don't sink hours into one bug. After a solid attempt (about two hours, cause not found, or the fix is big or risky):

1. Write down what you know: repro, logs, the suspected cause.
2. File or update the GitHub issue (label `bug`, `needs-repro` if so).
3. Mark the failing check part as a known issue (XFAIL) with the issue number.
4. Go on with the next item, and say so in your report.

## Your report

Short, and once:

- what you changed (what a user notices) and why;
- decisions you made, and open questions;
- the tests and checks you ran, with exit codes;
- what is unverified (Windows, macOS);
- branch and commit.
