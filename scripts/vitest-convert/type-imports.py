"""vi.importActual('m') / vi.importMock('m') without a type argument -> with one (Jest's requireActual gave `any`; Vitest's gives
unknown): typeof import('m') for a module, any for the mocked 'vscode' (its mock is not the real API). Usage: python3 -I type-imports.py <file>..."""
import re
import sys

pattern = re.compile(r'''vi\.(importActual|importMock)\((['"])([^'"]+)\2''')


def repl(m):
    spec = m.group(3)
    kind = 'any' if spec == 'vscode' else f"typeof import({m.group(2)}{spec}{m.group(2)})"
    return f'vi.{m.group(1)}<{kind}>({m.group(2)}{spec}{m.group(2)}'


for file in sys.argv[1:]:
    s = open(file).read()
    t = pattern.sub(repl, s)
    if t != s:
        open(file, 'w').write(t)
