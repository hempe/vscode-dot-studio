# Contributing

Thanks for helping. Bug reports, translations and pull requests are all welcome.

## Where to start

- **Issues** labelled [`good first issue`](https://github.com/hempe/vscode-dot-studio/labels/good%20first%20issue) are small and self-contained; [`help wanted`](https://github.com/hempe/vscode-dot-studio/labels/help%20wanted) ones are bigger. Comment on an issue before you start on it, so two people don't do the same work.
- **A bug** you hit: open an issue with the solution layout (`.sln` or `.slnx`, SDK-style projects or not), the editor (VS Code, VSCodium, Cursor...) and its C# extension, and what you expected. The log is in the Output panel, channel *Shinobi .NET Studio*.
- **A question** (how do I..., would it make sense to...): ask in [Discussions](https://github.com/hempe/vscode-dot-studio/discussions).
- **A feature:** open an issue first. The extension follows Visual Studio, so "Visual Studio does X" is a strong argument; ideas Visual Studio doesn't have are welcome too, but may wait.

## Build, run, test

[DEVELOPER.md](DEVELOPER.md) has the details. In short, with Node.js 20+, the .NET SDK 8+ and a C# extension:

```bash
npm install
npm run build:dev
npm test
```

F5 with the launch configuration from DEVELOPER.md opens a second window with the extension on the sample solution.

How the code is laid out (the extension host, the React webviews and the messages between them, the solution model) is in DEVELOPER.md's *Project structure* and, in more depth, [CLAUDE.md](CLAUDE.md).

## Pull requests

- One change per pull request; CI (typecheck, tests and build on Linux, Windows and macOS) has to pass.
- A change users can notice updates its page in [`docs/`](docs/README.md) in the same pull request.
- Every new or changed text users see needs its translations too, German, Spanish, Brazilian Portuguese and Chinese (a test fails otherwise); if you don't speak them, say so in the pull request and we'll add them.
- What can't be tested automatically goes into [docs/manual-testing.md](docs/manual-testing.md) as an unticked entry.
- TypeScript is strict: unused variables and parameters break the build. `npm run lint` catches promises nobody waits for.

## Translations

The extension speaks English, German, Spanish, Brazilian Portuguese and Simplified Chinese; a new language is a welcome contribution. It is two files and a line in `scripts/languages.js` (its code and VS Code's language pack), no code:

- `package.nls.<lang>.json`: commands, settings and views (copy `package.nls.json`, translate the values)
- `l10n/bundle.l10n.<lang>.json`: everything else, messages, questions, quick picks and the webviews (Solution Explorer, NuGet manager, wizards); copy `l10n/bundle.l10n.json`, translate the values

`<lang>` is VS Code's language id (`de`, `ja`, `pt-br`...); VS Code picks both up by itself. The English text is the key; `{0}`, `{1}` are placeholders to keep. A count comes as two keys (`{0} error` and `{0} errors`): translate each the way your language says it. Words that are code (`override`, type and file names) stay as they are. Read like Visual Studio's own translation into your language (its menus and dialogs), and VS Code's language pack for VS Code's own words. The tests (`npx vitest run src/test/unit/core/i18nCoverage.test.ts`) ask for every key with the same placeholders and the same "..." at the end; a partial translation is still welcome as a start, what is missing then shows in English. The language's tour in the chain (a file `src/test/e2e/chain/side/<language>.mjs` with `export default languageTour('<lang>')`, its ID in `scripts/languages.js`) starts VS Code in your language with its language pack and checks the main screens: `CHAPTERS=S-german PW_DISPLAY=94 PW_BUDGET=40 ./run.sh chain/run.mjs` in `src/test/e2e`.
