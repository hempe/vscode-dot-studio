// Check isolation: what a check stores in VS Code's profile (Secret Storage, an extension's globalState and globalStorage) must not show
// up in a later check of the same run. The profile template launch() copies into every fresh profile used to be the profile of the run's
// first start (2026-12-25: an earlier run's NuGet token was in a later check's Secret Storage); now a start of its own makes it, without
// extensions (lib/launch.mjs makeTemplate, lib/profileTemplate.mjs).
// A small probe extension with our extension's ID (so its storage is where ours is) stores a secret, a globalState key and a file in its
// globalStorage in check A, the run's first start; check B, a later start of the same run in a fresh profile, must see none of them.
// Check A started again on its own profile sees all three (otherwise the probe proves nothing).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, check, part, tempRoot, waitForJsonFile } from './lib.mjs';
import { template } from './lib/launch.mjs';

const probe = mkdtempSync(join(tempRoot, 'shinobi-pw-probe-ext-'));
writeFileSync(join(probe, 'package.json'), JSON.stringify({
    name: 'dotnet-studio', publisher: 'shinobi', version: '0.0.1', engines: { vscode: '^1.80.0' },
    main: './extension.js', activationEvents: ['onStartupFinished'],
}));
// PROBE_OUT: where it writes what it found at activation; PROBE_STORE: then it stores its own
writeFileSync(join(probe, 'extension.js'), `const fs = require('fs'); const path = require('path');
exports.activate = async context => {
    const storage = context.globalStorageUri.fsPath;
    const seen = {
        secret: (await context.secrets.get('probe-token')) ?? null,
        globalState: context.globalState.get('probe-key') ?? null,
        globalStorage: fs.existsSync(path.join(storage, 'probe-cache.json')),
        dbus: process.env.DBUS_SESSION_BUS_ADDRESS ?? null,
    };
    if (process.env.PROBE_STORE) {
        await context.secrets.store('probe-token', 'token-of-check-a');
        await context.globalState.update('probe-key', 'state-of-check-a');
        fs.mkdirSync(storage, { recursive: true });
        fs.writeFileSync(path.join(storage, 'probe-cache.json'), '{}');
        seen.stored = (await context.secrets.get('probe-token')) === 'token-of-check-a';
    }
    fs.writeFileSync(process.env.PROBE_OUT, JSON.stringify(seen));
};
exports.deactivate = () => {};
`);

/** A start with the probe on an empty folder of its own; returns what the probe found */
async function start(work, out, env = {}) {
    const folder = join(work, 'folder');
    mkdirSync(folder, { recursive: true });
    const { app } = await launch({ work, folder }, { extensionPath: probe, env: { PROBE_OUT: out, ...env } });
    try {
        const { ok, json } = await waitForJsonFile(out, () => true, { seconds: 60 });
        if (!ok) throw new Error(`the probe extension wrote no ${out}`);
        return json;
    } finally {
        await app.close();
    }
}

// The run's first start: without a template, as in a fresh run (the old launch made the template from this start's profile)
rmSync(template, { recursive: true, force: true });
const a = mkdtempSync(join(tempRoot, 'shinobi-pw-'));

await part('check A stores a secret, a globalState key and a globalStorage file', async () => {
    const seen = await start(a, join(a, 'a1.json'), { PROBE_STORE: '1' });
    check('check A starts with none of them', seen.secret === null && seen.globalState === null && !seen.globalStorage, JSON.stringify(seen));
    check('check A stored its secret', seen.stored === true, JSON.stringify(seen));
    // launch.mjs: no desktop D-Bus (the keyring, notifications) in VS Code's environment, Secret Storage with --password-store=basic
    // (unset, or `disabled:` as Electron and a sandboxed shell write it: no bus at all)
    check('VS Code has no D-Bus session of the desktop', seen.dbus === null || seen.dbus === 'disabled:', JSON.stringify(seen));
});

await part('check A started again on its own profile sees them (the probe works)', async () => {
    const seen = await start(a, join(a, 'a2.json'));
    check('the secret is there', seen.secret === 'token-of-check-a', JSON.stringify(seen));
    check('the globalState key is there', seen.globalState === 'state-of-check-a', JSON.stringify(seen));
    check('the globalStorage file is there', seen.globalStorage === true, JSON.stringify(seen));
});

await part('check B, later in the same run, sees none of them', async () => {
    const b = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const seen = await start(b, join(b, 'b.json'));
    check('no secret of check A', seen.secret === null, JSON.stringify(seen));
    check('no globalState key of check A', seen.globalState === null, JSON.stringify(seen));
    check('no globalStorage file of check A', seen.globalStorage === false, JSON.stringify(seen));
});
