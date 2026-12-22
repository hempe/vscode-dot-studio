// docs/error-list.md: Error List live for open files (lib-error-list-live.mjs) with the Open VSX C# extension, muhammad-sammy.csharp (the one
// VSCodium and Code - OSS install): its live diagnostics have no source, the build's are `$msCompile`'s (source cpp, VS Code's own matcher).
// CI installs it from open-vsx.org (ci-install-csharp.mjs open-vsx) and runs it in Microsoft's VS Code; locally it is linked from ~/.vscode-oss.
import { errorListLive } from './lib-error-list-live.mjs';

await errorListLive('open-vsx'); // launch's { csharp: 'open-vsx' }
