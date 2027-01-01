# Source-built SDK 11: .NET 11's source generators don't load in the C# language server

For dotnet/source-build (or the distributions' packagers), not for Roslyn or the C# extensions. Found 2026-12-25 by our chain on `net11.0` ([#221](https://github.com/hempe/vscode-dot-studio/issues/221)), re-checked 2027-01-01. Not posted (until 2.0 ships).

## What happens

With a source-built .NET SDK 11 (Arch/Manjaro `dotnet-sdk 11.0.1.sdk101-1`), a `net11.0` project with a `[LoggerMessage]` partial method shows CS8795 (and CS9113) in the editor: the C# language server, running on .NET 10 (runtimeconfig net10.0, rollForward Major), can't load the targeting pack's source generators. `dotnet build` is clean.

## Why

The generators in `packs/Microsoft.NETCore.App.Ref/11.0.1/analyzers/dotnet/cs/` are built differently:

| | Microsoft SDK 11.0.101 | Source-built SDK 11.0.101 |
|---|---|---|
| Logging, System.Text.Json, Options generators | Roslyn 4.4.0.0, System.Collections.Immutable 6.0.0.0 | Roslyn 5.12.0.0, System.Collections.Immutable 11.0.0.0 |
| Regex, LibraryImport, ComInterface, JSImport, Interop.SourceGeneration | Roslyn 5.0.0.0, System.Collections.Immutable 9.0.0.0 | the same as the row above |
| Assembly version | 11.0.15.7004 | 42.42.42.42 |

Microsoft's builds pin old references so a .NET 10 host can load them; the source build compiles them against the live 11.0 libraries.

## Repro

A headless run of the Roslyn language server from the C# extension (`.roslyn/Microsoft.CodeAnalysis.LanguageServer.dll`) over stdio against a net11.0 Worker project with a `[LoggerMessage]` method: no diagnostics with Microsoft's SDK 11 and runtime 10; CS8795/CS9113 with the source-built SDK and runtime 10; none with the source-built SDK when the server is forced onto runtime 11 (`dotnet exec --fx-version 11.0.1`).

## Fix to propose

Build the targeting pack's source generators against the same pinned Roslyn and System.Collections.Immutable references as Microsoft's build.

## Workaround

Microsoft's SDK.
