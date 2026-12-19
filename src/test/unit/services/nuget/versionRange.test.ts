// Version ranges of package references, read as Visual Studio does: an exact version blocks updates, a range with an upper bound keeps them inside it
import { allowedVersions, allowsVersion, baseVersion, blockedVersion, isBlockedVersion, isConstrainedVersion, newestAllowed, parseVersionRange } from '../../../../services/nuget/versionRange';

describe('version ranges of package references', () => {
    it('reads the notations of NuGet\'s documentation', () => {
        expect(parseVersionRange('1.2.3')).toBeUndefined();
        expect(parseVersionRange('$(SerilogVersion)')).toBeUndefined();
        expect(parseVersionRange('1.*')).toBeUndefined();
        expect(parseVersionRange('(1.0)')).toBeUndefined();
        expect(parseVersionRange('[1.2.3]')).toEqual({ min: '1.2.3', minInclusive: true, max: '1.2.3', maxInclusive: true });
        expect(parseVersionRange('[1.0, 2.0)')).toEqual({ min: '1.0', minInclusive: true, max: '2.0', maxInclusive: false });
        expect(parseVersionRange('(,2.0]')).toEqual({ minInclusive: false, max: '2.0', maxInclusive: true });
        expect(parseVersionRange('[2.0.3, )')).toEqual({ min: '2.0.3', minInclusive: true, maxInclusive: false });
    });

    it('an exact version is blocked; a range with an upper bound is constrained; an open range and a plain version are neither', () => {
        expect(isBlockedVersion('[1.2.3]')).toBe(true);
        expect(isBlockedVersion('[1.2.3, 1.2.3]')).toBe(true);
        expect(isBlockedVersion('[1.0,2.0)')).toBe(false);
        expect(isBlockedVersion('1.2.3')).toBe(false);
        expect(isConstrainedVersion('[1.0,2.0)')).toBe(true);
        expect(isConstrainedVersion('(,2.0]')).toBe(true);
        expect(isConstrainedVersion('[1.2.3]')).toBe(false);
        expect(isConstrainedVersion('[2.0.3, )')).toBe(false);
        expect(isConstrainedVersion('1.2.3')).toBe(false);
    });

    it('allows the versions inside the range, with its bounds as written', () => {
        const versions = ['3.0.0', '2.0.0', '1.9.0', '1.5.0-beta', '1.0.0', '0.9.0'];
        expect(allowedVersions('[1.0,2.0)', versions)).toEqual(['1.9.0', '1.5.0-beta', '1.0.0']);
        expect(allowedVersions('(1.0,2.0]', versions)).toEqual(['2.0.0', '1.9.0', '1.5.0-beta']);
        expect(allowedVersions('[1.0.0]', versions)).toEqual(['1.0.0']);
        expect(allowedVersions('1.0.0', versions)).toEqual(versions);
        expect(allowsVersion('[1.0,2.0)', '2.0.0')).toBe(false);
        expect(allowsVersion('[1.0,2.0)', '1.0')).toBe(true);
    });

    it('the newest allowed version: the update Visual Studio offers', () => {
        const versions = ['3.0.0', '2.0.0', '1.9.0', '1.9.5-rc.1', '1.0.0'];
        expect(newestAllowed('[1.0,2.0)', versions, false)).toBe('1.9.0');
        expect(newestAllowed('[1.0,2.0)', versions, true)).toBe('1.9.5-rc.1');
        expect(newestAllowed('[1.0.0]', versions, false)).toBe('1.0.0');
        expect(newestAllowed('1.0.0', versions, false)).toBe('3.0.0');
        expect(newestAllowed('[4.0,5.0)', versions, false)).toBeUndefined();
    });

    it('Block writes the exact version; Allow goes back to the plain one', () => {
        expect(blockedVersion('1.2.3')).toBe('[1.2.3]');
        expect(blockedVersion('[1.0,2.0)')).toBe('[1.0]');
        expect(baseVersion('[1.2.3]')).toBe('1.2.3');
        expect(baseVersion(' 1.2.3 ')).toBe('1.2.3');
    });
});
