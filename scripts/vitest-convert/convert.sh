#!/bin/bash
# Converts Jest test files to Vitest, the mechanical part (the recipe of the 1.9 migration). Run from the repository root:
#   scripts/vitest-convert/convert.sh <test file>...
# or with no arguments: every test file that still uses jest.* (git grep).
# Steps: codemod.com's jest/vitest codemod (codemod-registry codemods/jest/vitest, bundled here, run with jscodeshift: --parser=ts
# for .ts, tsx for .tsx; its default-export step patched not to load the mocked modules), jest.Mock types -> Vitest's, typed
# importActual/importMock, require() of TS modules -> await import (+ async), isolateModules -> resetModules, hooks that return a
# value -> block bodies, { virtual: true } dropped, duplicate vitest imports merged. Then hoist.py runs each file and wraps the mock
# state a vi.mock factory reads in vi.hoisted (NO_HOIST=1 skips it). What is left by hand: see resync.sh.
# JSCODESHIFT=<path to a jscodeshift binary> instead of npx jscodeshift@17.
here=$(cd "$(dirname "$0")" && pwd)
if [ $# -eq 0 ]; then
    mapfile -t files < <(git grep -lE '\bjest\.' -- 'src/**/*.test.ts' 'src/**/*.test.tsx' 'src/**/*.spec.ts' 'src/**/*.spec.tsx' ':!src/test/e2e')
else
    files=("$@")
fi
[ ${#files[@]} -eq 0 ] && { echo "no Jest test files"; exit 0; }
ts=(); tsx=()
for f in "${files[@]}"; do case "$f" in *.tsx) tsx+=("$f") ;; *) ts+=("$f") ;; esac; done
shift_ok=0
if [ ${#ts[@]} -gt 0 ]; then ${JSCODESHIFT:-npx -y jscodeshift@17} -t "$here/codemod-jest-vitest.cjs" --parser=ts --extensions=ts "${ts[@]}" || shift_ok=1; fi
if [ ${#tsx[@]} -gt 0 ]; then ${JSCODESHIFT:-npx -y jscodeshift@17} -t "$here/codemod-jest-vitest.cjs" --parser=tsx --extensions=tsx "${tsx[@]}" || shift_ok=1; fi
python3 -I "$here/fix-types.py" "${files[@]}" || exit 1
python3 -I "$here/type-imports.py" "${files[@]}" || exit 1
mapfile -t required < <(python3 -I "$here/requires.py" "${files[@]}")
[ ${#required[@]} -gt 0 ] && { node "$here/make-async.cjs" "${required[@]}" || exit 1; }
python3 -I "$here/isolate.py" "${files[@]}" || exit 1
node "$here/hook-blocks.cjs" "${files[@]}" || exit 1
# what the codemod did not see; jest.setTimeout -> the file's test and hook timeout (Jest's hooks had the test timeout, Vitest's have their own)
sed -i -E 's/\b(jest|vi)\.setTimeout\(([^)]*)\)/vi.setConfig({ testTimeout: \2, hookTimeout: \2 })/g' "${files[@]}"
sed -i -E 's/\bjest\.(fn|spyOn|mock|unmock|doMock|clearAllMocks|resetAllMocks|restoreAllMocks|useFakeTimers|useRealTimers|advanceTimersByTime|advanceTimersByTimeAsync|runAllTimers|runOnlyPendingTimers|runAllTicks|setSystemTime|resetModules|mocked)\b/vi.\1/g' "${files[@]}"
python3 -I "$here/drop-virtual.py" "${files[@]}"
python3 -I "$here/dedupe-imports.py" "${files[@]}"
[ "${NO_HOIST:-}" = 1 ] || python3 -I "$here/hoist.py" "${files[@]}"
exit $shift_ok
