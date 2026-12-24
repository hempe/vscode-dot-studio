// Helpers to drive the real VS Code through Playwright: a throwaway profile, a copy of the sample solution, the Solution
// Explorer's webview frame. Run a check through run.sh (own Xvfb display).
//
// The checks import everything from here; the helpers live in lib/, one module per concern (a change in one selects only the checks
// that use its helpers: `npm run affected`). Importing starts nothing: the hang watchdog and the answer to run-check.mjs's budget
// start with the first launch() or part() (lib/watchdog.mjs).

// Where files go: the repository, the temp folder, failure screenshots
export { repo, shotsDir, tempRoot } from './lib/env.mjs';
// The hang watchdog and the time budget's answer (started by launch() and part(); startWatchdog for other options)
export { startWatchdog } from './lib/watchdog.mjs';
// PASS/FAIL lines and parts
export { check, part, samePath, screenshotFailure } from './lib/report.mjs';
// The copies a check works in (the Contoso sample, a fixture) and .sln files for them
export { prepareFixture, prepareWorkspace, toSln, writeSln } from './lib/workspace.mjs';
// Starting VS Code with a throwaway profile, the C# and Mono Debug extensions, installing extensions
export { extensionsHome, installExtension, launch, linkCSharp, linkMonoDebug } from './lib/launch.mjs';
// VS Code and the extension in Chinese
export { chinese, zh } from './lib/chinese.mjs';
// A home folder of the run's own (the user's NuGet.Config, package cache)
export { isolateHome, userNuGetConfig } from './lib/home.mjs';
// Commands and servers outside VS Code
export { runAndFetch, sh, startServer } from './lib/processes.mjs';
// NuGet: a local feed, the package manager's page
export { openNuGetManager, startFeed } from './lib/nuget.mjs';
// The Solution Explorer's tree
export { closeHint, expandAll, expandPath, mouseOffTree, openSolutionExplorer, reopen, rowByName, rowInfo, rows, rowsNamed, settle } from './lib/tree.mjs';
// Its context menus and Rename
export { contextMenu, contextMenuOn, menuLabels, openContextMenu, pickMenu, renameRow } from './lib/menus.mjs';
// Dragging rows
export { dragRow, effectsOver, recordDragEvents, startRowDrag, takeDragEvents } from './lib/drag.mjs';
// The palette, Quick Open, quick picks, input boxes, the file dialog, notifications, dialogs, editor tabs, webview frames
export { answerFileDialog, answerInput, answerInputBox, clearToasts, closeActiveEditor, editorTabs, findFrame, modal, pickQuick, quickInput, quickItems, runCommand, toasts, waitForInputPrompt, waitForToast } from './lib/workbench.mjs';
// Terminals
export { DOTNET_IN_TERMINAL, terminalText } from './lib/terminal.mjs';
// Waiting for generated and saved files (Windows writes them empty first and locks them while writing): files.mjs
export { readText, waitForFileContent, waitForJsonFile } from './files.mjs';
// Which .NET the apps target (PW_TFM): frameworks.mjs
export { appFramework, sampleFramework, sdkFramework, retarget, templateFramework } from './frameworks.mjs';
