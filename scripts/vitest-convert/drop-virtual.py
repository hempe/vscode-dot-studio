"""vi.mock(name, factory, { virtual: true }) -> vi.mock(name, factory): Vitest has no virtual mocks (`vscode` resolves to a stand-in
through vitest.config.mts). Usage: python3 -I drop-virtual.py <file>..."""
import re
import sys

for file in sys.argv[1:]:
    s = open(file).read()
    t = re.sub(r',\s*\{\s*virtual:\s*true\s*\}\s*\)', ')', s)
    if t != s:
        open(file, 'w').write(t)
