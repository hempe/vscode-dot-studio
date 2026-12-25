"""jest.Mock/Mocked/SpyInstance types -> Vitest's Mock/Mocked/MockInstance, imported from vitest. Usage: python3 -I fix-types.py [file...]"""
import re,sys,subprocess
files=sys.argv[1:] or subprocess.run(['grep','-rlE',r'jest\.(Mock|Mocked|SpyInstance|It|Describe)\b','src','--include=*.ts','--include=*.tsx'],capture_output=True,text=True).stdout.split()
for p in files:
    if p.startswith('src/test/e2e'): continue
    s=open(p).read()
    s=s.replace('jest.Mock<Promise<string>, [string]>','Mock<(path: string) => Promise<string>>')
    s=s.replace('jest.Mock<Promise<void>, [string, string, string]>','Mock<(a: string, b: string, c: string) => Promise<void>>')
    need=set()
    for jn,vn in [('Mocked','Mocked'),('SpyInstance','MockInstance'),('Mock','Mock')]:
        if re.search(r'jest\.'+jn+r'\b',s):
            s=re.sub(r'jest\.'+jn+r'\b',vn,s); need.add(vn)
    if re.search(r'\bMock<',s): need.add('Mock')
    m=re.search(r'import \{([^}]*)\} from "vitest";',s)
    if need:
        if m:
            names=[n.strip() for n in m.group(1).split(',') if n.strip()]
            existing=set(n.replace('type ','') for n in names)
            names+= ['type '+n for n in sorted(need) if n not in existing]
            s=s[:m.start()]+'import { '+', '.join(names)+' } from "vitest";'+s[m.end():]
        else:
            print('NO IMPORT',p)
    open(p,'w').write(s)
