# Our own Roslyn language server, without a C# extension (probe, 2026-12-19, branch `probe/own-roslyn-ls`)

Question: can Shinobi run Roslyn's language server itself, without Microsoft's C# extension or the Open VSX one, and what would it take?

## Short answer

**Yes for the language server, and it is smaller than expected.** Roslyn's server is published on nuget.org under MIT as
`roslyn-language-server.<rid>`, and with `vscode-languageclient` (MIT) plus about 300 lines of probe code it gave, in the real
VS Code 1.145.2 with **no C# extension installed**: completion, hover, diagnostics, go to definition, find references, rename,
signature help, symbols, folding, semantic colouring, inlay hints, formatting (document and on type), the server's code actions with
Fix All, **our own refactorings** (Extract superclass, Extract class... loaded with `--extension`, through our unchanged
`csharpServer.ts`), a **project context picker of our own** that switches `#if` regions of a multi-targeted file and can be read
back, and the **C# side of Razor** (`.razor` and `.cshtml`: diagnostics, hover, completion, semantic colouring, code lens).
Projects were loaded about 6 s after the window opened, against 17 s with the Open VSX C# extension on the same solution, with
about the same memory (550–630 MB against 670–700 MB).

**What keeps it from being a replacement on its own:** the debugger. `coreclr` comes from the C# extension; without it there is no
F5. And as long as a user installs a C# extension for its debugger, its own Roslyn server starts too (it cannot be switched off), so
ours would be a second server on the same solution. So an own server only pays together with an own debugger (netcoredbg, MIT,
separate probe), or as a mode for people who have no C# extension at all. Also missing for web apps: the HTML half of Razor and
the Razor colouring (grammar), both known work (port from vscode-csharp, MIT).

**Recommendation:** keep it parked as a product item, but no longer for lack of a way: the way is now known and cheap. Take it up
as one 1.7 package "our own C# layer" **only together with the debugger** (netcoredbg). Size of the whole: L (language server part
about M–L, Razor HTML and grammar M, debugger separate). Until then, the probe code stays on this branch.

## Where the server comes from (step 1)

- **nuget.org, MIT**: `roslyn-language-server` (a .NET 10 "RID-specific tool": the main package is 34 KB and names one package per
  platform) and `roslyn-language-server.<rid>` for `win-x64`, `win-arm64`, `linux-x64`, `linux-arm64`, `linux-musl-x64`,
  `linux-musl-arm64`, `osx-x64`, `osx-arm64`. Versions since 5.5 (2026-02), latest **5.13.0-1.26514.10** (2026-10-15); the nuspec
  says `license MIT`, repository `dotnet/roslyn` with the commit. linux-x64: 66 MB download, 149 MB unpacked.
  URL: `https://api.nuget.org/v3-flatcontainer/roslyn-language-server.<rid>/<v>/roslyn-language-server.<rid>.<v>.nupkg`.
  (`Microsoft.CodeAnalysis.LanguageServer.<rid>` on nuget.org only has one old 5.0 version; the C# extensions take theirs from
  the `vs-impl` Azure DevOps feed, which is what the fork's `.roslyn` folder is: same layout, Roslyn 5.14.)
- **Contents**: `Microsoft.CodeAnalysis.LanguageServer` (apphost, framework-dependent, **needs a .NET 10 runtime**,
  `rollForward: Major`), `roslyn-language-server` (a thin client for `dotnet tool`), the BuildHosts (net472 and netcore), `Targets/`
  (design-time targets incl. Razor), and the cohosted Razor (`Microsoft.VisualStudioCode.RazorExtension.dll` and the Razor compiler):
  Razor is in the same package, no separate Razor server any more.
- **Licence caveat**: the package is MIT as a whole, but it carries Microsoft binaries without public source
  (`Microsoft.VisualStudio.Telemetry`, `.RemoteControl`, `.Utilities.Internal`, `Microsoft.ServiceHub.*`). The Open VSX fork ships the
  same set. Telemetry is on by default (`--telemetryLevel all`); we would pass `--telemetryLevel off`.
- **Command line** (`--help` of 5.13): `--stdio` or `--pipe`, `--logLevel`, `--extensionLogDirectory`, `--extension` (repeatable),
  `--telemetryLevel`, `--csharpDesignTimePath`, `--clientProcessId`, `--sourceGeneratorExecutionPreference Automatic|Balanced`,
  `--autoLoadProjects [max]` (the server finds `dotnet.defaultSolution` / a single .sln(x) / all .csproj itself), `--daemon` modes,
  `--devKitDependencyPath`, `--brokeredServicePipeName` (Dev Kit only). The C# extension starts it with `--logLevel`,
  `--sourceGeneratorExecutionPreference`, `--csharpDesignTimePath <server>/Targets/Microsoft.CSharpExtension.DesignTime.targets`,
  one `--extension` per `csharpExtensionLoadPaths` entry, `--extensionLogDirectory`, `--clientProcessId`, over a named pipe
  (read from its `dist/extension.js`, fork 11.10.5). There is no `--razorSourceGenerator` any more.
- **Opening a solution**: notification `solution/open { solution: <uri> }` or `project/open { projectFiles: [...] }` after
  `initialized`; the server answers `workspace/projectInitializationComplete` when the load is done.

## The prototype (step 2)

On this branch, off by default (nothing changes unless an environment variable is set or a command is run by name):

- `src/probes/ownRoslyn/ownRoslynServer.ts`: starts the server with `vscode-languageclient` 12.0.0 over stdio, sends `solution/open`,
  maps `workspace/configuration` to the C# extension's setting names (same mapping as its `rSe` function, so `dotnet.*`/`csharp.*`
  settings would keep working), stamps the chosen project context as `_vs_projectContext` on every request (what the C# extension's
  `tryAddProjectContext` does), and has a status bar item + quick pick from `textDocument/_vs_getProjectContexts`. Command
  `shinobi.probe.startOwnRoslyn` (not in the palette) or `SHINOBI_PROBE_ROSLYN_DIR=<server folder>` at activation.
- `src/probes/ownRoslyn/battery.ts`: asks each feature through VS Code's own provider commands (`vscode.executeHoverProvider`...),
  i.e. the way the editor does, with any backend; writes JSON (`SHINOBI_PROBE_BATTERY=<file>`).
- `scripts/spikes/playwright/probe-own-roslyn.mjs`: VS Code on Xvfb :90, a copy of Contoso plus a multi-targeted project
  (`net8.0;net10.0` with `#if`), a generator use and a Razor component; the battery, screenshots, memory from `/proc`, then a
  `dotnet add package` to see how the server reacts. `PROBE_BACKEND=open-vsx` runs the same with the Open VSX C# extension.
- `csharpServer.ts`: `api()` falls back to the probe's client (5 lines). Nothing else of the refactorings changed.
- `package.json`: `vscode-languageclient` dependency; a language `aspnetcorerazor` for `.razor`/`.cshtml` (without it VS Code has
  no language for those files when no C# extension is installed).

Results: `2026-12-19-own-roslyn-ls-results/` (battery JSON of both backends, memory samples, screenshots).

### Feature by feature (own server, no C# extension; VS Code 1.145.2, Roslyn 5.13)

| Feature | Own server | Open VSX C# ext. (Roslyn 5.14) |
|---|---|---|
| Diagnostics (CS0168, CS8602 in open files) | yes | yes |
| Completion after `_lines.` (115 items) | yes, 180–250 ms first call | yes, 380 ms |
| Hover, go to definition, find references (8 places across tests), rename (4 edits) | yes | yes |
| Signature help, document symbols, folding | yes | yes |
| Semantic tokens (colouring) | yes (screenshot) | yes |
| Inlay hints | yes (`decimals:`, `var` types) once enabled; the probe sends defaults because the setting is the C# extension's | off by default |
| Format document / on type | yes (15 / 9 edits) | yes |
| Server code actions, Fix All, "Suppress or configure" | listed; their commands `roslyn.client.fixAllCodeAction` / `nestedCodeAction` are the client's job (not built in the probe) | yes |
| **Our refactorings** (`--extension` Shinobi.Refactorings for Roslyn 5.13) | **yes**: Extract superclass/class/interface (choose members), Move type to namespace, Extract members to partial class in Ctrl+. | yes |
| **Multi-target context** (`#if NET10_0_OR_GREATER`) | **yes, and readable**: contexts `Shop.Multi (net8.0) | Shop.Multi (net10.0)`; switching flips which branch is `excludedCode` (semantic tokens before/after in `battery-own-run2.json`); our status item shows the current one. The default context differed between runs (net8.0 once, net10.0 twice) | only through its command, not readable |
| Source generators | our generator from a project reference **not run on a fresh clone** (CS1061/CS0103 in ProductUse.cs) — **same with the C# extension** (same server), so a server/upstream issue, not the client's | same |
| Razor C# side (.razor / .cshtml): diagnostics, hover, C# completion, semantic tokens, code lens | yes, after one fix (the client must select only `csharp`; the server registers Razor itself, 26 dynamic registrations — selecting `aspnetcorerazor` too doubled every answer) | yes |
| Razor HTML side: HTML tag completion, HTML hover/folding/colours, HTML formatting | **no**: the server asks the client (`textDocument/completion`, `foldingRange`, `documentColor` on the Razor URI after `razor/updateHtml`) and the C# extension answers from a virtual .html document through VS Code's HTML features. Probe: answered "nothing"; `<butt` gets 17 items (C# words) instead of 188 HTML tags | yes |
| Razor colouring of markup (TextMate grammar) | **no** (the grammar is the C# extension's) | yes |
| Go to definition from `@onclick="IncrementCount"` | no | no (both) |

Screenshots: `own-calculator.png` (colours, inlay hints, reference code lens, squiggles, our context item "Shop.Core (net10.0)"),
`own-counter.png` (Razor: C# coloured, markup plain), `open-vsx-counter.png` (the same file with the C# extension).

## Measurements (step 3)

Same machine (laptop, 32 GB), same Contoso copy (8 projects, restored, no bin/obj), Microsoft's VS Code 1.145.2 on Xvfb, one
run after the other.

| | Own server (5.13) | Open VSX C# extension (Roslyn 5.14) |
|---|---|---|
| Window start → "Completed (re)load of 8 projects" (server log) | **~6.4 s** | **~17.3 s** (its activation came 7.7 s after the window: .NET runtime acquisition by the .NET Install Tool, then server start) |
| The server's own project load | 3.0 s first run, 1.8 s / 2.1 s later | 4.1 s |
| Extension activation → `projectInitializationComplete` | 6.0 s / 3.9 s / 3.1 s (three runs) | — |
| Server memory (RSS) after the battery | 550–630 MB | 670–700 MB |
| `dotnet add package` on Shop.Core.csproj | one reload of 1 project (0.7 s) + `dotnet restore`, memory +10 MB | one reload of 1 project (1.3 s) + restore |

The per-request times in the table above are all well under a second on both; the own server answered somewhat faster, but its
battery started right after the load and the C# extension's 5 s after activation, so do not read more into it than "the same".

The "reload on every edit" from the roadmap: one `dotnet add package` gave exactly one reload in both. The six reloads in a row seen
earlier come from several project-file writes in one update, not from the client. What changes with our own client: the file events
go through `middleware.didChangeWatchedFile`, so we can hold them back while our NuGet manager writes and send them once at the end
(not possible with the C# extension).

## What the C# extension does on top of the raw server (step 4)

What we would have to build, with a size (S = days, M = a week or two, L = several weeks, XL = more):

| Part | What | Size |
|---|---|---|
| Getting the server | Download `roslyn-language-server.<rid>` from nuget.org at first use (check the package signature/hash, unpack to global storage, one per version), or platform-specific VSIXes (8 × ~66 MB). Pin a version; update deliberately. | M |
| .NET 10 runtime | The server needs .NET 10. Use the user's `dotnet` when it has a 10.x runtime, else the .NET Install Tool extension's API (as the C# extension does) or a clear message. Teams on .NET 8 SDKs only would need the acquisition. | S–M |
| Client lifecycle | Start/stop/restart, crash handling, logs (output channel + `--extensionLogDirectory`), `--clientProcessId`, telemetry off, restart command, which solution to open (we know it already: the Solution Explorer's), `solution/open` on switch. | S |
| Settings | `workspace/configuration` mapping (done in the probe); contribute the settings we want to offer (inlay hints, analysis scope, code lens, formatting) in package.json with zh-cn texts, or read the C# extension's names when present. | S–M |
| Project context | Stamp `_vs_projectContext`, status item + picker, `workspace/projectContext/_vs_refresh`, persist per file/project. Done in a probe-quality way in ~60 lines. **The roadmap problems "context cannot be read" and "our dropdown and its status item do not know of each other" go away**: Select Framework would drive the one context store. To check: the reported `NET471_OR_GREATER` after a switch. | S |
| Roslyn's client commands | `roslyn.client.fixAllCodeAction` (scope pick + `codeAction/resolveFixAll`), `roslyn.client.nestedCodeAction` (submenu), `roslyn.client.completionComplexEdit`, `roslyn.client.peekReferences`; `textDocument/_vs_onAutoInsert` (`///` doc comments, `"""` etc.). Port from vscode-csharp (MIT). | M |
| Restore | `workspace/_roslyn_projectNeedsRestore` → run restore (we have our own restore). `window/_roslyn_showToast`. | S |
| Source-generated files | `workspace/textDocumentContent` (LSP 3.18) is built into vscode-languageclient 10+; not verified because the generator did not run (see above). | S |
| Razor HTML | Virtual .html documents fed by `razor/updateHtml` with checksums, and the server's HTML requests answered through `vscode.execute*Provider` on them (completion, hover, folding, colours, formatting, highlight, linked editing). Port of `src/razor/src/html` from vscode-csharp. | M |
| Razor language | Language `aspnetcorerazor` (done), TextMate grammar and language configuration (from dotnet/razor or vscode-csharp, MIT), snippets. When a C# extension is installed too: both contribute the language (works, but two grammars). | S |
| Error List | `diagnosticsService.ts` counts a file as "live" only with a C# extension installed: add our backend. | S |
| Other places that look for a C# extension | `csharpExtensionCheck.ts` (warning), `languageServerSolutionVsCode.ts` (`dotnet.defaultSolution` + restart), `renameRelay.ts`, `runWithoutDebugger.ts`, `aspireHints.ts`: a backend abstraction (`csharpBackend.ts`, proposed in the DotRush probe) with "own" as a third kind. | S–M |
| Refactorings | Nothing to change except where the request goes (probe: 5 lines). Simpler than today: we pin the server, so one build of Shinobi.Refactorings for that Roslyn instead of two, and no "dipatch"/"dispatch" juggling. | S (it gets smaller) |
| Test discovery | Not needed: we have our own (and the server's `textDocument/runTests` code lens is simply not used). | — |
| **Debugger** | `coreclr` comes from the C# extension; without it no F5. Own debugger = netcoredbg (MIT) + a debug adapter registration + launch config handling (separate probe; Hot Reload notes in `probe/hot-reload-debug`). | L (separate) |
| Maintenance | Follow Roslyn releases (monthly prereleases on nuget.org), re-test the battery + Razor per update, the custom protocol (`_vs_*`, `razor/*`) is not stable and changed before (the dispatch name). | ongoing, S per update |

What **goes away for good** with our own server and no C# extension:
- The editor menu entries we cannot remove (*Run Tests in Context*, *Debug Tests in Context*, *Change Project Context*) and its second
  test runner.
- The `dotnet.codeActions.exclude` workaround (we own the code-action middleware: hiding a server action is a filter in
  `provideCodeActions`).
- The two refactoring builds and the activation dance for unknown server versions; the warning "the refactorings cannot run in the
  language server of ...".
- Dependence on the fork's release cadence and on what Microsoft's build leaves out of the Open VSX one.

What **does not go away**: bugs in the server itself (the generator on a fresh clone, the reload per project edit) are still
Roslyn's; the difference is only that we choose the version.

## Risks

1. **Coexistence**: a user with a C# extension installed (for its debugger, or out of habit) gets two Roslyn servers on the same
   solution (double memory, double diagnostics/code actions in the editor). We would have to detect it and not start ours (or tell
   the user to disable the C# extension in the workspace). This is why it only makes sense together with our own debugger.
2. **Custom protocol drift**: `_vs_projectContext`, `razor/updateHtml`, the HTML delegation and `roslyn.client.*` commands are
   Roslyn-internal contracts between Roslyn and vscode-csharp; they change with Roslyn releases (seen before with the dispatch name).
   We pin the server version, so it breaks only when we update, but each update needs the battery + Razor check.
3. **Binaries without source** inside the MIT package (VS telemetry, ServiceHub); the fork ships them too. Telemetry off by flag.
4. **.NET 10 runtime** required by the server, even for projects on .NET 8.
5. **Download size**: 66 MB per platform at first use (or 8 platform VSIXes).
6. Probe limits: one machine (Linux x64), one 8-project solution; not measured: a 50-project solution, Windows/macOS, VSCodium
   (the client is plain `vscode-languageclient`, nothing VS Code–only), F5 (no debugger), metadata/decompiled go to definition,
   rename of a file-and-type through our rename relay.

## Upstream (drafts, not posted)

- dotnet/roslyn: "A project reference with `OutputItemType=Analyzer` (a source generator in the same solution) is not run by the
  language server until the generator project is built; the referencing project shows CS0103/CS1061 for generated members on a
  fresh clone. Seen with 5.13 (nuget.org roslyn-language-server) and 5.14 (vscode-csharp)." To confirm first that a build + reload
  fixes it.

## How to run the probe again

```bash
# server: nuget.org roslyn-language-server.linux-x64, unpacked; workspace: Contoso copy (scripts/spikes/playwright/probe-own-roslyn-setup.sh <sample> <dest>)
PW_DISPLAY=90 CODE_EXECUTABLE=<VS Code>/code PROBE_WS=<Contoso copy> PROBE_OUT=<out> \
  SHINOBI_PROBE_ROSLYN_DIR=<unpacked>/tools/net10.0/linux-x64 scripts/spikes/playwright/run.sh probe-own-roslyn.mjs
# comparison: PROBE_BACKEND=open-vsx (without SHINOBI_PROBE_ROSLYN_DIR)
```
