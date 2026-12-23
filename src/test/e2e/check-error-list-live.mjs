// docs/error-list.md: Error List live for open files (lib-error-list-live.mjs) with the C# extension that is installed (CI: Microsoft's,
// ms-dotnettools.csharp; locally the one linked from ~/.vscode-oss or ~/.vscode).
import { errorListLive } from './lib-error-list-live.mjs';

await errorListLive(true); // launch's { csharp: true }
