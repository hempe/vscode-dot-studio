#!/bin/bash
# The re-sync of the Vitest branch with a branch that still runs Jest (1.9: origin/integrate/1.9 until the cut). Run from the
# repository root of the Vitest branch, with a clean tree:
#   scripts/vitest-convert/resync.sh [origin/integrate/1.9]
# 1. merges the branch; a conflict in a test file takes the other side's (Jest) file, which step 2 converts again; a conflict
#    elsewhere stops the script (resolve it, commit, run again);
# 2. converts every test file that still uses jest.* (convert.sh), and lists the other places that name Jest;
# 3. runs typecheck and Vitest on the test files the merge brought or changed.
# Then by hand, what the 1.9 migration needed after the script (each a known pattern):
# - a vi.mock factory must return every name the code reads: Vitest throws for a missing one where Jest gave undefined
#   (`name: undefined`; `workspace: undefined` for code that reads `vscode.workspace?.x`);
# - a mock built as a Proxy answers `then` and turns the module into a thenable: return a plain object of the names;
# - `await vi.importActual(...)` inside a mocked function made it async (find-async-actual.cjs lists them): use require() for a
#   Node module or a static import;
# - a module namespace is read-only (`http.globalAgent = ...`): change the module itself, require('http');
# - module state per test: `vi.resetModules()` then `await import(...)` (no isolateModules);
# - Testing Library's waitFor with fake timers works through vitest.setup.ts (a global `jest` with advanceTimersByTime);
# - features.json lists a feature's test files under "unit", not "jest".
# Count the tests against Jest's on the same commit: node scripts/vitest-convert/count-by-file.cjs jest.json vitest.json
# (`npx jest --json --outputFile=jest.json` on the Jest commit, `npx vitest run --reporter=json --outputFile.json=vitest.json` here).
other=${1:-origin/integrate/1.9}
here=$(cd "$(dirname "$0")" && pwd)
[ -z "$(git status --porcelain)" ] || { echo "the tree is not clean"; exit 1; }
git fetch -q origin || exit 1
before=$(git rev-parse HEAD)
if ! git merge --no-edit "$other"; then
    mapfile -t conflicts < <(git diff --name-only --diff-filter=U)
    for f in "${conflicts[@]}"; do
        case "$f" in
            src/*.test.ts|src/*.test.tsx|src/*.spec.ts|src/*.spec.tsx) git checkout --theirs -- "$f" && git add "$f" && echo "taken from $other (Jest form): $f" ;;
            *) echo "CONFLICT to resolve by hand: $f" ;;
        esac
    done
    if [ -n "$(git diff --name-only --diff-filter=U)" ]; then
        echo "resolve the conflicts above (package-lock.json: take ours, then npm install), commit, run again"; exit 1
    fi
    git commit -q --no-edit || exit 1
fi
"$here/convert.sh"
echo "--- other places that name Jest (docs/history.md and CHANGELOG entries of earlier versions may stay):"
git grep -nIE '\bjest\b|jest\.config|npx jest|ts-jest' -- . ':!package-lock.json' ':!scripts/vitest-convert' ':!docs/history.md' ':!docs/superpowers' ':!CHANGELOG.md' \
    | grep -vE 'testing-library/jest-dom|vitest-jest-dom|globalThis as Record<string, unknown>\)\.jest|Jest' | head -50
npm run -s typecheck; tc=$?
mapfile -t tests < <(git diff --name-only --diff-filter=AM "$before" HEAD -- 'src/*.test.ts' 'src/*.test.tsx' 'src/*.spec.ts' 'src/*.spec.tsx'; git diff --name-only -- 'src/*.test.ts' 'src/*.test.tsx' 'src/*.spec.ts' 'src/*.spec.tsx')
mapfile -t tests < <(printf '%s\n' "${tests[@]}" | grep -v '^src/test/e2e/' | sort -u)
vt=0
[ ${#tests[@]} -gt 0 ] && { npx vitest run --maxWorkers=4 "${tests[@]}"; vt=$?; }
echo "typecheck rc=$tc, vitest on ${#tests[@]} merged/converted files rc=$vt; review, then commit and push"
