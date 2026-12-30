# Draft: the browser of a hosted Blazor app opens before the server listens (dotnet/vscode-csharp)

Not posted (rule until 2.0 ships: local list only). Found 2026-12-24 while looking into
[#183](https://github.com/hempe/vscode-dot-studio/issues/183).

## Repro

Linux, Microsoft's VS Code 1.151.1, `ms-dotnettools.csharp` 11.10.7 (vsdbg, `csharp.wasm.debug.useVSDbg` on), Brave as the
browser (`browserConfig.runtimeExecutable`); SDK 11.0.101 or 10.0.405.

1. `dotnet new blazor -int WebAssembly -n WebApp` (net11.0 or net10.0); in `WebApp.Client/Pages/Counter.razor` a timer that
   changes the count once a second, without prerendering.
2. launch.json:
   `{ "type": "blazorwasm", "request": "launch", "hosted": true, "program": "${workspaceFolder}/WebApp/bin/Debug/<tfm>/WebApp.dll",
   "cwd": "${workspaceFolder}/WebApp", "projectPath": "${workspaceFolder}/WebApp.Client/WebApp.Client.csproj",
   "url": "http://localhost:5297/counter", "env": { "ASPNETCORE_URLS": "http://localhost:5297" } }`
3. A breakpoint on `var app = builder.Build();` in `WebApp/Program.cs` and one in the timer's callback in `Counter.razor`; F5.

Seen: the server stops at `Program.cs`. The browser is already open on `http://localhost:5297/counter` and shows
"localhost refused to connect. ERR_CONNECTION_REFUSED" (read over the DevTools protocol: the server does not listen yet).
After Continue the server listens, but the page stays the error page unless the browser reloads it: Chromium reloads error
pages by itself with growing pauses, and only while the tab is visible. In our Playwright check (Xvfb, the VS Code window in
front) it often never did within two minutes and the client's breakpoint was not hit; a `Page.reload` over the DevTools protocol
loaded the app and the breakpoint hit at once. In other runs the browser's own reload came in time.

Expected: as Visual Studio, the page opens once the server listens (the configuration's `url`), so the client's breakpoints hit
whatever the server does before it listens.

## Where

`BlazorDebugConfigurationProvider.registerAdditionalDebugConfigurations` (dist: starts the next configuration of
`[app, browser]` on `onDidStartDebugSession` of the app). A fix could wait for the server's "Now listening on:" (as VS Code's
`serverReadyAction` does) or for the URL to answer before it starts the browser's configuration.

## Our side

Nothing in the extension: we write the `blazorwasm` entry, the C# extension starts the server and the browser. The page can be
reloaded by hand. `src/test/e2e/check-blazor-wasm-debug.mjs` marks the hosted part XFAIL when the client did not stop within a
minute and the page is that error page, reloads it and then requires the stop.
