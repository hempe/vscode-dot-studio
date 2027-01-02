// Helpers to drive the real VS Code through Playwright: a throwaway profile, a copy of the sample solution, the Solution
// Explorer's webview frame. Run a check through run.sh (own Xvfb display).
//
// The checks import everything from here; the helpers live in lib/, one module per concern (a change in one selects only the checks
// that use its helpers: `npm run affected`). Importing gives the process a HOME of its own (lib/home.mjs) and starts nothing: the hang watchdog and the answer to run-check.mjs's budget
// start with the first launch() or part() (lib/watchdog.mjs).

// Where files go: the repository, the temp folder, failure screenshots
export { repo, shotsDir, tempRoot } from './lib/env.mjs';
// A HOME of the check's own: evaluated right here, at import, before any other module of lib/ runs (the user's NuGet.Config, package
// cache and global tools are never reached); isolateHome(ws) gives a run a HOME and package cache of its own. Keep it second.
export { checksNuGet, isolateHome, processHome, refPacksCache, seedRefPacks, userNuGetConfig } from './lib/home.mjs';
// The hang watchdog and the time budget's answer (started by launch() and part(); startWatchdog for other options)
export { BUDGET_CLEANUP_MS, onBudget, startWatchdog } from './lib/watchdog.mjs';
// PASS/FAIL lines and parts
export { check, part, samePath, screenshotFailure } from './lib/report.mjs';
// The copies a check works in (the Contoso sample, a fixture) and .sln files for them
export { prepareFixture, prepareWorkspace, toSln, writeSln } from './lib/workspace.mjs';
// Starting VS Code with a throwaway profile, the C# and Mono Debug extensions, installing extensions
export { editorCli, extensionsHome, installExtension, launch, linkCSharp, linkMonoDebug } from './lib/launch.mjs';
// VS Code's IPC socket in the profile folder, too long on macOS for a long work folder name
export { checkIpcHandleLength, mainSocketPath } from './lib/ipcHandle.mjs';
// VS Code and the extension in another display language (Chinese, German...)
export { chinese, displayLanguage, translations, uiLanguage, zh } from './lib/language.mjs';
// Commands and servers outside VS Code
export { runAndFetch, sh, startServer } from './lib/processes.mjs';
// Process trees: the real children of a process (start times on Windows, a reused parent id is not a child) and their kill, no taskkill /T
export { ancestorsOf, descendantsOf, isChildOf, kill, killTree, parseProcessTable, processTable, strangersBelow } from './lib/process-tree.mjs';
// NuGet: a local feed, the package manager's page
export { openNuGetManager, startFeed } from './lib/nuget.mjs';
// The Solution Explorer's tree
export { addStyle, closeHint, closeWorkbenchHover, dragSideBarTo, expandAll, expandPath, mouseOffTree, narrowSideBar, openSolutionExplorer, reopen, rowByName, rowInfo, rows, rowsNamed, settle, sideBarWidth, solutionToolbar, treeRows, withDeadline } from './lib/tree.mjs';
// Its context menus and Rename
export { contextMenu, contextMenuOn, menuLabels, openContextMenu, pickMenu, renameRow } from './lib/menus.mjs';
// Dragging rows
export { dragRow, effectsOver, printDragLog, recordDragEvents, startRowDrag, takeDragEvents } from './lib/drag.mjs';
// The palette, Quick Open, quick picks, input boxes, the file dialog, notifications, dialogs, editor tabs, webview frames
export { answerFileDialog, answerInput, answerInputBox, clearToasts, closeActiveEditor, editorTabs, findFrame, focusInWebview, freeFocus, goToLine, modal, openFileByName, openQuickInput, pickQuick, quickInput, quickItems, runCommand, toasts, typeIntoQuickInput, waitForInputPrompt, waitForNotification, waitForToast } from './lib/workbench.mjs';
// axe-core in a webview's frame (accessibility)
export { AXE_TAGS, runAxe } from './lib/axe.mjs';
// Terminals
export { DOTNET_IN_TERMINAL, terminalBuffer, terminalText } from './lib/terminal.mjs';
// Whether the .NET in use is source-built (a distribution's package): the known issues #132 and #221 are only there
export { PLACEHOLDER_VERSION, dotnetRootOnPath, generatorsNotLoaded221, sdkInUse, sdkVersionOf, sourceBuiltFile, sourceBuiltGenerators, targetingPack, watchCrashes132 } from './lib/sdk.mjs';
// The checks' Ctrl shortcuts spelled for macOS (Cmd there)
export { key, mac } from './keys.mjs';
// Waiting for generated and saved files (Windows writes them empty first and locks them while writing): files.mjs
export { readText, waitForFileContent, waitForJsonFile } from './files.mjs';
// Which .NET the apps target (PW_TFM): frameworks.mjs
export { appFramework, appFrameworkMajor, sdkFramework, retarget, templateFramework } from './frameworks.mjs';
