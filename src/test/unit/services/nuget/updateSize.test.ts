// #171: the Updates tab sorts each update by its size (patch, minor, major) and updates all packages within one size at once
import { newestWithin, updateSize, withinUpdateSize as withinSize } from '../../../../services/nuget/updateSize';

describe('updateSize', () => {
    it.each([
        ['1.2.3', '1.2.4', 'patch'],
        ['1.2.3', '1.2.3.1', 'patch'],
        ['1.2.3-beta', '1.2.3', 'patch'],
        ['1.2.3', '1.3.0', 'minor'],
        ['1.2', '1.3', 'minor'],
        ['1.2.3', '2.0.0', 'major'],
        ['1.2.3', '2.0.0-preview.1', 'major'],
        ['[1.2.3,2.0.0)', '1.9.0', 'minor'],
        ['[1.2.3, )', '1.2.9', 'patch'],
        ['1', '1.0.1', 'patch'],
    ])('%s -> %s is a %s update', (from, to, size) => {
        expect(updateSize(from, to)).toBe(size);
    });

    it('is none when the version is not newer or not known', () => {
        expect(updateSize('1.2.3', '1.2.3')).toBeUndefined();
        expect(updateSize('2.0.0', '1.0.0')).toBeUndefined();
        expect(updateSize('$(SerilogVersion)', '1.0.0')).toBeUndefined();
        expect(updateSize('', '1.0.0')).toBeUndefined();
    });
});

describe('withinSize', () => {
    it('patch keeps major and minor, minor keeps major, major takes any', () => {
        expect(withinSize('1.2.3', '1.2.9', 'patch')).toBe(true);
        expect(withinSize('1.2.3', '1.3.0', 'patch')).toBe(false);
        expect(withinSize('1.2.3', '1.3.0', 'minor')).toBe(true);
        expect(withinSize('1.2.3', '2.0.0', 'minor')).toBe(false);
        expect(withinSize('1.2.3', '2.0.0', 'major')).toBe(true);
    });
});

describe('newestWithin', () => {
    const versions = ['1.2.3', '1.2.4', '1.2.5-rc.1', '1.3.0', '1.4.1', '2.0.0', '2.1.0'];

    it('takes the newest version of the size, stable unless prereleases are shown', () => {
        expect(newestWithin('1.2.3', versions, false, 'patch')).toBe('1.2.4');
        expect(newestWithin('1.2.3', versions, true, 'patch')).toBe('1.2.5-rc.1');
        expect(newestWithin('1.2.3', versions, false, 'minor')).toBe('1.4.1');
        expect(newestWithin('1.2.3', versions, false, 'major')).toBe('2.1.0');
    });

    it('stays inside the range the project writes and offers nothing for a blocked version', () => {
        expect(newestWithin('[1.2.3,1.4.0)', versions, false, 'major')).toBe('1.3.0');
        expect(newestWithin('[1.2.3]', versions, false, 'major')).toBeUndefined();
    });

    it('none when there is no newer version of that size', () => {
        expect(newestWithin('1.4.1', versions, false, 'patch')).toBeUndefined();
        expect(newestWithin('2.1.0', versions, false, 'major')).toBeUndefined();
    });
});
