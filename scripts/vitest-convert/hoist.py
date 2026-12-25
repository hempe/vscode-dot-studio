"""Wraps top-level declarations that vi.mock factories read in vi.hoisted, file by file, until the file loads.
Usage: python3 -I hoist.py <test file>...  (run from the repository root)"""
import re
import subprocess
import sys


def statement_end(s, start):
    depth = 0
    i = start
    in_str = None
    while i < len(s):
        c = s[i]
        if in_str:
            if c == '\\':
                i += 2
                continue
            if c == in_str:
                in_str = None
        elif c in '\'"`':
            in_str = c
        elif c == '/' and s[i + 1:i + 2] == '/':
            i = s.index('\n', i)
            continue
        elif c in '([{':
            depth += 1
        elif c in ')]}':
            depth -= 1
        elif c == ';' and depth == 0:
            return i
        elif c == '\n' and depth == 0 and s[start:i].strip().endswith(('}', ')', ']')) and not s[i + 1:].lstrip().startswith(('.', '?', ':', '+', '-', '*', '|', '&')):
            return i
        i += 1
    raise ValueError('no end')


def hoist(path, name):
    s = open(path).read()
    m = re.search(r'^(export )?(const|let) ' + re.escape(name) + r'(\s*:\s*([^=]+?))?\s*=\s*', s, re.M)
    if not m:
        return False
    end = statement_end(s, m.end())
    expr = s[m.end():end].rstrip()
    annotation = m.group(4)
    if annotation:
        new = f'{m.group(1) or ""}{m.group(2)} {name} = vi.hoisted((): {annotation.strip()} => ({expr}))'
    else:
        new = f'{m.group(1) or ""}{m.group(2)} {name} = vi.hoisted(() => ({expr}))'
    tail = s[end:]
    if not tail.startswith(';'):
        new += ';'
    s = s[:m.start()] + new + tail
    open(path, 'w').write(s)
    return True


for path in sys.argv[1:]:
    for _ in range(15):
        out = subprocess.run(['npx', 'vitest', 'run', path], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True).stdout
        out += ''
        m = re.search(r"Cannot access '(\w+)' before initialization", out)
        if not m:
            print(path, 'OK' if 'failed' not in out else 'STILL FAILING (other cause)')
            break
        name = m.group(1)
        if not hoist(path, name):
            print(path, 'cannot hoist', name)
            break
        print(path, 'hoisted', name)
