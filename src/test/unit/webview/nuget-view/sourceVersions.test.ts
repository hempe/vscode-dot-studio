import { withLateSources, withSourceVersions } from '../../../../webview/nuget-view/sourceVersions';

const pkg = (id: string, extra: object = {}) => ({ id, currentVersion: '1.0.0', versions: ['2.0.0', '1.0.0'], sourceName: 'Priv', sourceNames: ['Priv'],
    sourceVersions: { Priv: ['3.0.0', '2.0.0', '1.0.0'] }, ...extra }) as any;

describe('the versions of a feed that answered late', () => {
    test('join the packages of that id: the Package source of Installed then shows them', () => {
        const late = [{ id: 'privlib', sourceNames: ['Priv', 'Mirror'], sourceVersions: { Priv: ['3.0.0', '2.0.0', '1.0.0'], Mirror: ['2.0.0', '1.0.0'] } }];
        const [joined, other] = withLateSources([pkg('PrivLib'), pkg('Other')], late);
        expect(joined.sourceNames).toEqual(['Priv', 'Mirror']);
        expect(withSourceVersions(joined, 'Mirror').versions).toEqual(['2.0.0', '1.0.0']);
        expect(other).toEqual(pkg('Other'));
    });

    test('a list that is not there stays so; a package without per-feed versions keeps what it has', () => {
        expect(withLateSources(null, [])).toBeNull();
        const plain = { id: 'PrivLib', currentVersion: '1.0.0' } as any;
        expect(withLateSources([plain], [{ id: 'PrivLib', sourceNames: ['Mirror'], sourceVersions: { Mirror: ['2.0.0'] } }])[0]).toBe(plain);
    });
});
