The console app of the chain's Debug Console side tours (`src/test/e2e/chain/side/debug-console*.mjs`, from lib-debug-console.mjs, GitHub
issue #20): Hello writes `started.json` (its process id, whether its input and output are redirected, on Windows its console window and the
processes attached to that console), prints HELLO-CONSOLE-MARKER and then loops; the breakpoint goes on the `// breakpoint` line. With its
input redirected a thread writes `readline.json` with what Console.ReadLine returned.
