"""Merges several `import { ... } from 'vitest'` lines of a file into the first (the codemod adds one to a file that has one).
Usage: python3 -I dedupe-imports.py <file>..."""
import re
import sys

pattern = re.compile(r'''^import \{([^}]*)\} from ["']vitest["'];?[ \t]*\n''', re.M)
for file in sys.argv[1:]:
    s = open(file).read()
    found = list(pattern.finditer(s))
    if len(found) < 2:
        continue
    names = []
    for m in found:
        for n in m.group(1).split(','):
            n = n.strip()
            if n and n not in names and not (n.startswith('type ') and n[5:] in names) and ('type ' + n) not in names:
                names.append(n)
            elif n and ('type ' + n) in names:
                names[names.index('type ' + n)] = n
    plain = sorted([n for n in names if not n.startswith('type ')]) + sorted(n for n in names if n.startswith('type '))
    line = 'import { ' + ', '.join(plain) + ' } from "vitest";\n'
    for m in reversed(found[1:]):
        s = s[:m.start()] + s[m.end():]
    s = s[:found[0].start()] + line + s[found[0].end():]
    open(file, 'w').write(s)
    print(file)
