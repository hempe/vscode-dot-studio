// docs/run-and-debug.md: shinobi.debug.console with F5 (lib-debug-console.mjs, GitHub issue #20) with the Open VSX C# extension,
// muhammad-sammy.csharp (the one VSCodium and Code - OSS install; its debugger is netcoredbg).
import { debugConsole } from './lib-debug-console.mjs';

await debugConsole('open-vsx'); // launch's { csharp: 'open-vsx' }
