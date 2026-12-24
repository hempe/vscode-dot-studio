# Privacy and licences

What the extension sends where, what the programs it starts may send, and the licences of the third-party code in the package. Checked against the source code; if you find a request this page doesn't list, [open an issue](https://github.com/hempe/vscode-dot-studio/issues).

## Nothing of its own

The extension has no telemetry, no usage statistics, no crash reports and no server of its own: nothing goes to us. The requests below are the ones a feature needs (a package search goes to your package sources, for example). Its log (**Output > Shinobi .NET Studio**) stays on your machine.

What it keeps, it keeps on your machine: per workspace, for example, the expanded nodes, the active configuration, the Exception Settings and the values last used in the Entity Framework forms; the review prompt's counter (below); and in VS Code's secret storage the connection strings you enter in the Entity Framework forms and Reverse Engineer. The startup project goes into `.vscode/launch.json` and `.vscode/tasks.json`, in your repository.

## What it asks the network for

Each of these goes only to a server you configured or a URL you entered, except where it says otherwise.

| When | To | What |
|---|---|---|
| NuGet Package Manager, .NET Tools tab, package completion and update hints in project files | The package sources in your `NuGet.Config` files (nuget.org and private feeds) | Search, package versions, details and dependencies over the NuGet V3 API; a feed's stored username and `ClearTextPassword` go only to that feed (not to another host it redirects to). With more than three enabled sources, Browse searches the first three, or the one picked in the dropdown |
| Package icons and READMEs in the NuGet manager and the .NET Tools tab | `api.nuget.org` | Only when nuget.org is one of your sources |
| Images inside a package's README | The hosts the README links its images from | A README is written by whoever published the package; its images load like those of a web page |
| Vulnerable and deprecated packages | Your package sources, through `dotnet list package --vulnerable` / `--deprecated` | When your only nuget.org source is the old V2 URL (`www.nuget.org/api/v2`), nuget.org's V3 feed is asked for the vulnerability data, because V2 has none |
| No package source can be read, or a search fails in an unexpected way | `api.nuget.org` | The manager falls back to searching nuget.org, also when your configuration doesn't list it (a bug: [#188](https://github.com/hempe/vscode-dot-studio/issues/188)) |
| Add Service Reference > gRPC from a URL | The URL you enter; your package sources | Downloads the `.proto` file; looks up the gRPC packages' versions |
| Send request in a `.http` file | The URL of the request | The request as you wrote it, with your variables filled in |
| Running a .NET Framework project on Linux or macOS, after you agree to install Mono Debug | Your editor's extension store; `open-vsx.org` when the store has no Mono Debug (the Visual Studio Marketplace no longer has it) | Installs `ms-vscode.mono-debug`; from Open VSX it downloads version 0.16.3 and checks its SHA-256 before installing it |
| Installing a C# extension or Microsoft's Aspire extension, after you agree | Your editor's extension store (Visual Studio Marketplace or Open VSX) | The install goes through VS Code's own extension installer |

Buttons and links that open a page in your browser, and only when you click them: the documentation of a diagnostic code in the Error List (learn.microsoft.com), the token page of a feed that rejected its token (Azure DevOps, GitHub), the review page (below), and **Report Issue** when the refactorings can't load into the C# language server, which opens a new GitHub issue with the C# extension's version and the error filled in; nothing is sent until you submit it there.

The review prompt asks, at most twice, whether you would write a review: not in the first 14 days after you first opened a solution, and only after use on 5 different days; **Later** asks once more 60 days later at the earliest, **Don't Ask Again** ends it. **Write a Review** opens the review page of the store your editor installs from (the Visual Studio Marketplace in VS Code, Open VSX in VSCodium, Cursor and Windsurf). The days are counted on your machine and sent nowhere.

## The programs it starts

Most of the work is done by the `dotnet` command and the .NET tools, which run on your machine and reach the network as they always do:

- **`dotnet build`, `restore`, `run`, `test`, `pack`, `publish`, `watch`, `new`, `format`**: restore downloads packages from your package sources; `dotnet new install` (offered when the Aspire templates are missing) downloads the template package; `dotnet publish` to a container registry pushes the image to the registry in the profile and pulls the base image from its registry. The first .NET Framework test run outside Windows restores Microsoft's `Microsoft.TestPlatform.Portable` package (about 13 MB) from your package sources.
- **.NET tools**: `dotnet-ef`, `ef6` (in the EntityFramework package), `efcpt` (EF Core Power Tools), `dotnet-aspnet-codegenerator`, `dotnet-svcutil` and the Aspire CLI. When one is missing, the extension asks and then installs it with `dotnet tool install` from your package sources. `dotnet ef`, `ef6` and `efcpt` connect to the database in the connection string; `dotnet-svcutil` downloads the WSDL from the address you enter.
- **Locally only**: `ps`, `lsof`, `ss`, `netstat` and PowerShell (`Get-CimInstance`) list the running programs and their ports for Attach to Process; `ps` also finds a Blazor dev server left running after a debug session; `taskkill` stops a process and its children on Windows; `mono` runs .NET Framework projects outside Windows.

**Their telemetry.** The .NET SDK and some of these tools send usage data to Microsoft unless it is turned off; that is theirs, not this extension's. For some of the commands it runs in the background, the extension turns that off: `DOTNET_CLI_TELEMETRY_OPTOUT=1` for the .NET Tools tab, Generate SQL Script, Reverse Engineer, the scaffolding wizard and Run with Coverage's `dotnet test` (with `VSTEST_TELEMETRY_OPTEDIN=0`), `DOTNET_SVCUTIL_TELEMETRY_OPTOUT=1` for `dotnet-svcutil`, and `TESTINGPLATFORM_TELEMETRY_OPTOUT=1` for Microsoft.Testing.Platform test runs. The others (reading the projects with MSBuild, listing templates and package sources, builds, F5, `dotnet watch`, the commands in terminals) run with your environment: set `DOTNET_CLI_TELEMETRY_OPTOUT=1` where VS Code starts to turn the SDK's telemetry off for them too.

**The other extensions.** The C# extension (Microsoft's or the Open VSX one) and VS Code itself have their own telemetry settings (`telemetry.telemetryLevel` in VS Code). This extension loads one assembly of its own (`Shinobi.Refactorings.dll`, the refactorings) into the C# extension's language server; it makes no network requests.

## Licences

The extension is [MIT licensed](../LICENCE.md). The package contains, besides its own code:

| What | Licence | Where |
|---|---|---|
| `jsonc-parser`, `xml2js`, `xmlbuilder`, `brace-expansion`, `balanced-match` | MIT | The extension host bundle (`out/extension.js` and `out/chunks/`) |
| `minimatch`, `sax` | BlueOak-1.0.0 | The extension host bundle |
| `react`, `react-dom`, `scheduler`, `markdown-to-jsx`, `vscrui` | MIT | The webview bundles (`out/webview/`) |
| Codicons (`@vscode/codicons`): the icon font | CC BY 4.0, Copyright Microsoft Corporation | `out/webview/codicons/` |
| Codicons: the CSS | MIT | `out/webview/codicons/` |
| Code ported from [C# Solution Explorer](https://github.com/Jomblebee/csharp-solution-explorer) (project properties, launch profiles) | MIT, Copyright jomblebee | The extension host bundle; see [Credits](credits.md) |
| The `.sln` grammar from [vscode-solution-explorer](https://github.com/fernandoescolar/vscode-solution-explorer) | MIT, Copyright Fernando Escolar | `syntaxes/sln.grammar.json` |

The build writes the full licence texts, with the exact versions, into `out/THIRD_PARTY_NOTICES.txt` (extension host) and `out/webview/THIRD_PARTY_NOTICES.txt` (webviews), which are part of the package; the list comes from what webpack actually bundled, so it follows the dependencies (`scripts/thirdPartyNotices.js`).

`Shinobi.Refactorings.dll` is compiled against Roslyn (`Microsoft.CodeAnalysis`, MIT) but does not contain or ship it: it runs inside the C# extension's language server, which brings Roslyn.

Not part of the package, and installed separately under their own licences: the .NET SDK, the C# extension (Microsoft's C# extension and its debugger may be used only in Visual Studio Code and Visual Studio; the Open VSX one is MIT, with the netcoredbg debugger), Mono Debug, and the .NET tools listed above.
