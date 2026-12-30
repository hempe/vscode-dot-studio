// What `vscode` resolves to in the tests (vitest.config.mts, resolve.alias): the API exists only inside VS Code, so every test
// that reaches it mocks it (`vi.mock('vscode', () => ...)`) and gets its mock instead of this empty module
export {};
