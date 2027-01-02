# Draft: vsdbg's Wasm debugger session ends by itself before the browser connects (Windows)

Not posted. It goes to dotnet/vscode-csharp after 2.0 ships, once we have a repro on a Windows machine. Our issue: #232.

## Symptom

On Windows, F5 on a standalone Blazor WebAssembly app (`blazorwasm`, with `csharp.wasm.debug.useVSDbg` at its default) sometimes stops nothing. The debug sessions end in this order:

1. "Wasm Managed Debugger" (`monovsdbg_wasm`) ends 8–12 s after ".NET Application Server" started. Its console ends with `The program 'WasmApp.dll' has exited with code 0 (0x0).`
2. The extension's session tracking then stops ".NET Application Server": `dotnet.exe` exits with -1.
3. The browser is launched through js-debug, with `inspectUri` pointing at the VsWebAssemblyBridge. The bridge refuses it, because `CorDebugProxy.RunForDevTools` connects to `127.0.0.1:<iCorDebugPort>` and nothing listens there any more.

## Seen with

- ms-dotnettools.csharp 11.10.7 (win32-x64), VS Code 1.151.1, SDK 11.0.101.
- GitHub's `windows-latest` runner, about 1 run in 10.
- The app is a `dotnet new blazorwasm` app served by the .NET 11 Gateway.

## To do before posting

- A repro on a real Windows machine, with the vsdbg engine log for the Wasm session.
- Check whether the launched `WasmApp.dll` (profile `http`) is a real process, and why it exits.
