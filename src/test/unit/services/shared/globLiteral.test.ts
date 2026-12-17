// A file name in a watcher's pattern is a glob: 'App[old].sln' or '{copy}.slnx' never matched itself. VS Code's glob (src/vs/base/common/glob.ts)
// has no backslash escape; a bracket of one character is that character (']' too, as the first one in a bracket), and a '}' or ']'
// outside a group or a bracket is not literal either
import { globLiteral } from '../../../../services/shared/globLiteral';

describe('globLiteral', () => {
    it('leaves a plain name as it is', () => {
        expect(globLiteral('Contoso.sln')).toBe('Contoso.sln');
        expect(globLiteral('Shop.Core (old) #2,3!.csproj')).toBe('Shop.Core (old) #2,3!.csproj');
    });

    it('puts every glob character in a bracket of its own', () => {
        expect(globLiteral('App[old].sln')).toBe('App[[]old[]].sln');
        expect(globLiteral('{copy}.slnx')).toBe('[{]copy[}].slnx');
        expect(globLiteral('A*B?.csproj')).toBe('A[*]B[?].csproj');
    });
});
