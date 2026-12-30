# Roslyn language server on .NET 10 does not run .NET 11's source generators

Seen with muhammad-sammy.csharp 11.10.5 (Roslyn 5.14) and SDK 11.0.101, found by the chain on `net11.0`, 2026-12-25 ([#221](https://github.com/hempe/vscode-dot-studio/issues/221)). Microsoft's C# extension ships the same server and runtimeconfig. Not posted (until 2.0 ships).

## What happens

In a `net11.0` project the editor (and VS Code's Problems) shows diagnostics the build doesn't have. For a `[LoggerMessage]` method on a `partial` method:

- `CS8795` (error): Partial method '...' must have an implementation part
- `CS9113` (warning): Parameter 'logger' is unread

`dotnet build` reports neither.

## Repro

1. Install SDK 11 and the C# extension (Open VSX or Microsoft's).
2. Open a `net11.0` project with a `[LoggerMessage]` partial method (the chain's Contoso Shop.Worker on `PW_TFM=net11.0`, chapter 3, steps 3.23, 3.25, 3.27).
3. The editor shows CS8795; `dotnet build` is clean of it.

## Cause

- The server's `Microsoft.CodeAnalysis.LanguageServer.runtimeconfig.json` is net10.0 with rollForward Major, so it runs on .NET 10 whenever a 10 runtime is installed.
- The .NET 11 targeting pack's generators (`packs/Microsoft.NETCore.App.Ref/11.0.1/analyzers/dotnet/cs/Microsoft.Extensions.Logging.Generators.dll`) reference `System.Collections.Immutable 11.0.0.0`.
- A .NET 10 process can't load that version (`Assembly.Load("System.Collections.Immutable, Version=11.0.0.0")` on 10.0.16 throws FileNotFoundException), so the generator doesn't run in the editor.
- Likely the same for the other in-box generators (Regex, System.Text.Json, LibraryImport).

## Fix to propose

Run the server on the newest installed runtime when a project targets a newer framework than the server's own (or ship it for the newest runtime), or load generators whose dependencies the server's runtime lacks with a clear diagnostic instead of silently dropping them.

## Our workaround

None in the extension. The chain marks 3.23, 3.25 and 3.27 as known issue on .NET 11 projects.
