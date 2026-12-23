// docs/run-and-debug.md: shinobi.debug.console with F5 (lib-debug-console.mjs, GitHub issue #20) with the C# extension that is installed
// (CI: Microsoft's, ms-dotnettools.csharp, whose debugger is vsdbg; locally the one linked from ~/.vscode-oss or ~/.vscode).
import { debugConsole } from './lib-debug-console.mjs';

await debugConsole(true); // launch's { csharp: true }
