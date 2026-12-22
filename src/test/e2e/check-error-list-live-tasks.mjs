// docs/error-list.md: build tasks of your own in .vscode/tasks.json count as builds for the Error List (lib-error-list-live.mjs,
// errorListLiveTasks): a default build task running `dotnet build` (Ctrl+Shift+B) and a `dotnet msbuild` task in no group, with the C#
// extension that is installed (CI: Microsoft's, ms-dotnettools.csharp; locally the one linked from ~/.vscode-oss or ~/.vscode).
import { errorListLiveTasks } from './lib-error-list-live.mjs';

await errorListLiveTasks(true); // launch's { csharp: true }
