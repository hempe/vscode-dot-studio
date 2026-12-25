"""vi.isolateModules(() => { BODY }); -> vi.resetModules(); BODY (dedented one level).
Jest's isolateModules gave the callback a module registry of its own; Vitest has none, so the modules are reset before.
Usage: python3 -I isolate.py <file>..."""
import re
import sys

for file in sys.argv[1:]:
    s = open(file).read()
    while True:
        m = re.search(r'^([ \t]*)vi\.isolateModules\((async )?\(\) => \{\n', s, re.M)
        if not m:
            break
        indent = m.group(1)
        close = re.compile('^' + re.escape(indent) + r'\}\);\n', re.M).search(s, m.end())
        body = s[m.end():close.start()]
        body = ''.join(line[4:] if line.startswith(indent + '    ') else line for line in body.splitlines(True))
        s = s[:m.start()] + indent + 'vi.resetModules();\n' + body + s[close.end():]
    open(file, 'w').write(s)
