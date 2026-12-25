"""require() of the project's TypeScript modules (and of the mocked 'vscode') -> (await import(...)): Node's require, which
Vitest leaves to test files, can't load .ts files and bypasses vi.mock. Prints the files changed.
Usage: python3 -I requires.py <file>... (from the repository root)"""
import os
import re
import sys

pattern = re.compile(r"require\((['\"])([^'\"]+)\1\)(\s+as\s+typeof\s+import\((['\"])[^'\"]+\4\))?")


def is_ts_module(file, spec):
    if spec == 'vscode':
        return True
    if not spec.startswith('.'):
        return False
    base = os.path.normpath(os.path.join(os.path.dirname(file), spec))
    return any(os.path.exists(base + ext) for ext in ('.ts', '.tsx')) or any(
        os.path.exists(os.path.join(base, 'index' + ext)) for ext in ('.ts', '.tsx'))


for file in sys.argv[1:]:
    s = open(file).read()

    def repl(m):
        if not is_ts_module(file, m.group(2)):
            return m.group(0)
        return f"(await import({m.group(1)}{m.group(2)}{m.group(1)}))"

    t = pattern.sub(repl, s)
    if t != s:
        open(file, 'w').write(t)
        print(file)
