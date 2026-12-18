// Checks the licence notices of the packaged extension (review A7-3): `vsce ls` lists out/THIRD_PARTY_NOTICES.txt and
// out/webview/THIRD_PARTY_NOTICES.txt, and the two together name every runtime dependency of package.json with its licence text,
// the Codicons font by its own line. Needs a build first (CI: after `vsce package`, which builds): node scripts/checkPackageNotices.js
const fs = require('fs');
const path = require('path');

const NOTICES = ['out/THIRD_PARTY_NOTICES.txt', 'out/webview/THIRD_PARTY_NOTICES.txt'];
/** Dependencies that are no npm code in a bundle but have a line of their own */
const OWN_LINE = { '@vscode/codicons': /^Codicons \(/m };

/** What is wrong with the notices: `listed` are the files `vsce ls` lists, `texts` the notice files' texts, `dependencies` package.json's */
function noticeProblems(listed, texts, dependencies) {
    const problems = NOTICES.filter(file => !listed.includes(file)).map(file => `${file} is not in the package`);
    const all = texts.join('\n');
    // An entry: "name version" on its own line, then the licence up to the dashed line between entries
    const entries = new Map(all.split(/^-{72}$/m).map(block => block.trim().split('\n'))
        .map(lines => [/^(\S+) \d[^\s]*$/.exec(lines.find(line => /^\S+ \d/.test(line)) ?? '')?.[1], lines]).filter(([name]) => name));
    for (const name of Object.keys(dependencies)) {
        if (OWN_LINE[name]) {
            if (!OWN_LINE[name].test(all)) {
                problems.push(`${name} has no line of its own`);
            }
            continue;
        }
        const lines = entries.get(name);
        if (!lines) {
            problems.push(`${name} is not named`);
        } else if (lines.filter(line => line.trim()).length < 4) {
            problems.push(`${name} has no licence text`);
        }
    }
    return problems;
}

async function main() {
    const root = path.join(__dirname, '..');
    const { listFiles } = require('@vscode/vsce');
    const listed = (await listFiles({ cwd: root, packageManager: 2 /* None: dependencies are bundled */ })).map(file => file.replace(/\\/g, '/'));
    const texts = NOTICES.map(file => fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8') : '');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const problems = noticeProblems(listed, texts, pkg.dependencies ?? {});
    if (problems.length > 0) {
        console.error(`Licence notices of the package:\n${problems.map(problem => `  ${problem}`).join('\n')}`);
        process.exit(1);
    }
    console.log(`Licence notices of the package: both files listed, ${Object.keys(pkg.dependencies ?? {}).length} dependencies named`);
}

if (require.main === module) {
    main().catch(error => { console.error(error); process.exit(1); });
}

module.exports = { noticeProblems, NOTICES };
