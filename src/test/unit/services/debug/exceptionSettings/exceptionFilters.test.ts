// Exception Settings' model: the conditions on the debugger's exception filters, how the window's choices merge into VS Code's
// request, and the type names the window accepts
import {
    ALL_TYPES, DEFAULT_SETTINGS, EditorFilters, ExceptionSettings, NO_TYPES, TypeSet,
    adjust, breaksOn, conditionOf, contains, editorFiltersOf, exceptionTypeOf, filterIdsOf, isDefault, isValidTypeName,
    mergeRequest, parseCondition, rootState, union, withAll, withChoice,
} from '../../../../../services/debug/exceptionSettings/exceptionFilters';

const IDS = { thrown: 'all', userUnhandled: 'user-unhandled' };
const only = (...types: string[]): TypeSet => ({ kind: 'only', types });
const except = (...types: string[]): TypeSet => ({ kind: 'except', types });
const settings = (patch: Partial<ExceptionSettings> = {}): ExceptionSettings => ({ ...DEFAULT_SETTINGS, ...patch });
/** Microsoft's defaults: All Exceptions off, User-Unhandled on */
const MS: EditorFilters = { thrown: NO_TYPES, userUnhandled: ALL_TYPES };
const IOE = 'System.InvalidOperationException';
const ANE = 'System.ArgumentNullException';

describe('parseCondition', () => {
    it.each([
        ['', ALL_TYPES],
        [undefined, ALL_TYPES],
        ['   ', ALL_TYPES],
        ['A', only('A')],
        ['A, B', only('A', 'B')],
        ['A B', only('A', 'B')],
        ['A,B,,  C', only('A', 'B', 'C')],
        ['!A', except('A')],
        ['! A, B', except('A', 'B')],
        ['!', ALL_TYPES],
        ['! ', ALL_TYPES],
        ['A, A, B', only('A', 'B')],
        ['!A, A', except('A')],
    ])('%p', (condition, expected) => {
        expect(parseCondition(condition)).toEqual(expected);
    });
});

describe('conditionOf', () => {
    it.each<[TypeSet, string | undefined]>([
        [ALL_TYPES, undefined],
        [only('A'), 'A'],
        [only('A', 'B'), 'A, B'],
        [except('A', 'B'), '!A, B'],
        [except(), undefined],
    ])('%j', (set, expected) => {
        expect(conditionOf(set)).toBe(expected);
    });

    it('round-trips through parseCondition', () => {
        for (const set of [only('A', 'B'), except('C')]) {
            expect(parseCondition(conditionOf(set))).toEqual(set);
        }
    });
});

describe('contains', () => {
    it('answers per kind', () => {
        expect(contains(ALL_TYPES, 'X')).toBe(true);
        expect(contains(only('A'), 'A')).toBe(true);
        expect(contains(only('A'), 'X')).toBe(false);
        expect(contains(except('A'), 'A')).toBe(false);
        expect(contains(except('A'), 'X')).toBe(true);
    });
});

describe('union', () => {
    it.each<[string, TypeSet, TypeSet, TypeSet]>([
        ['all + all', ALL_TYPES, ALL_TYPES, ALL_TYPES],
        ['all + only', ALL_TYPES, only('A'), ALL_TYPES],
        ['only + all', only('A'), ALL_TYPES, ALL_TYPES],
        ['all + except', ALL_TYPES, except('A'), ALL_TYPES],
        ['except + all', except('A'), ALL_TYPES, ALL_TYPES],
        ['only + only', only('A', 'B'), only('B', 'C'), only('A', 'B', 'C')],
        ['only + nothing', only('A'), NO_TYPES, only('A')],
        ['except + except (common ones stay out)', except('A', 'B'), except('B', 'C'), except('B')],
        ['except + except (nothing common)', except('A'), except('B'), ALL_TYPES],
        ['only + except', only('A'), except('A', 'B'), except('B')],
        ['except + only', except('A', 'B'), only('B'), except('A')],
        ['except + only (all back)', except('A'), only('A'), ALL_TYPES],
    ])('%s', (_name, a, b, expected) => {
        expect(union(a, b)).toEqual(expected);
    });
});

describe('adjust', () => {
    it.each<[string, TypeSet, string[], string[], TypeSet]>([
        ['all, take out', ALL_TYPES, [], ['A'], except('A')],
        ['all, add (no change)', ALL_TYPES, ['A'], [], ALL_TYPES],
        ['all, nothing', ALL_TYPES, [], [], ALL_TYPES],
        ['only, add and take out', only('A', 'B'), ['C'], ['A'], only('B', 'C')],
        ['only, add twice', only('A'), ['A'], [], only('A')],
        ['nothing, add', NO_TYPES, ['A'], [], only('A')],
        ['except, add one back', except('A', 'B'), ['A'], [], except('B')],
        ['except, add every one back', except('A'), ['A'], [], ALL_TYPES],
        ['except, take out more', except('A'), [], ['B', 'A'], except('A', 'B')],
    ])('%s', (_name, set, include, exclude, expected) => {
        expect(adjust(set, include, exclude)).toEqual(expected);
    });
});

describe('filterIdsOf', () => {
    it('reads the ids the debugger announces, the usual ones when missing', () => {
        expect(filterIdsOf(undefined)).toEqual(IDS);
        expect(filterIdsOf([])).toEqual(IDS);
        expect(filterIdsOf([{ filter: 'all' }, { filter: 'user-unhandled' }])).toEqual(IDS);
        expect(filterIdsOf([{ filter: 'thrown' }, { filter: 'userUnhandled' }])).toEqual({ thrown: 'thrown', userUnhandled: 'userUnhandled' });
    });
});

describe('editorFiltersOf', () => {
    it('a ticked filter is every type, an unticked one none', () => {
        expect(editorFiltersOf({ filters: ['user-unhandled'] }, IDS)).toEqual({ thrown: NO_TYPES, userUnhandled: ALL_TYPES });
        expect(editorFiltersOf({ filters: [] }, IDS)).toEqual({ thrown: NO_TYPES, userUnhandled: NO_TYPES });
    });

    it('a filter with a condition (VS Code sends it as filterOptions) is its types', () => {
        expect(editorFiltersOf({ filters: [], filterOptions: [{ filterId: 'all', condition: 'A, B' }] }, IDS))
            .toEqual({ thrown: only('A', 'B'), userUnhandled: NO_TYPES });
        expect(editorFiltersOf({ filters: [], filterOptions: [{ filterId: 'all', condition: '!A' }, { filterId: 'user-unhandled' }] }, IDS))
            .toEqual({ thrown: except('A'), userUnhandled: ALL_TYPES });
    });

    it('a filter both ticked and with a condition is every type', () => {
        expect(editorFiltersOf({ filters: ['all'], filterOptions: [{ filterId: 'all', condition: 'A' }] }, IDS).thrown).toEqual(ALL_TYPES);
    });

    it('missing filters (an empty request) are no types', () => {
        expect(editorFiltersOf({} as never, IDS)).toEqual({ thrown: NO_TYPES, userUnhandled: NO_TYPES });
    });
});

describe('mergeRequest', () => {
    const vscodeArgs = { filters: ['user-unhandled', 'other'], filterOptions: [{ filterId: 'another', condition: 'x' }], exceptionOptions: [{ path: [] }] };

    it('keeps the filters that are not the exception filters and drops exceptionOptions', () => {
        const merged = mergeRequest(vscodeArgs, IDS, settings({ overrides: { [IOE]: { thrown: true } } }));
        expect(merged.filters).toEqual(['other']);
        expect(merged.exceptionOptions).toBeUndefined();
        expect(merged.filterOptions).toEqual([
            { filterId: 'another', condition: 'x' },
            { filterId: 'all', condition: IOE },
            { filterId: 'user-unhandled' },
        ]);
    });

    it('leaves out a filter with no types', () => {
        const merged = mergeRequest({ filters: [] }, IDS, settings({ overrides: { [IOE]: { thrown: true } } }));
        expect(merged.filterOptions).toEqual([{ filterId: 'all', condition: IOE }]);
    });

    it('sends a filter that breaks on every type without a condition', () => {
        const merged = mergeRequest({ filters: [] }, IDS, settings({ allThrown: true }));
        expect(merged.filterOptions).toEqual([{ filterId: 'all' }]);
    });

    it('writes several types comma-separated, and a negative list with !', () => {
        const merged = mergeRequest({ filters: ['user-unhandled'] }, IDS, settings({
            overrides: { [IOE]: { thrown: true }, [ANE]: { thrown: true, userUnhandled: false }, 'My.E': { userUnhandled: false } },
        }));
        expect(merged.filterOptions).toEqual([
            { filterId: 'all', condition: `${IOE}, ${ANE}` },
            { filterId: 'user-unhandled', condition: `!${ANE}, My.E` },
        ]);
    });

    it('a choice in the window wins over a condition of the Breakpoints section', () => {
        const merged = mergeRequest({ filters: [], filterOptions: [{ filterId: 'all', condition: `${IOE}, ${ANE}` }] }, IDS,
            settings({ overrides: { [IOE]: { thrown: false } } }));
        expect(merged.filterOptions).toEqual([{ filterId: 'all', condition: ANE }]);
    });

    it('uses the filter ids the debugger announced', () => {
        const merged = mergeRequest({ filters: ['uu'] }, { thrown: 'th', userUnhandled: 'uu' }, settings({ allThrown: true }));
        expect(merged).toEqual({ filters: [], filterOptions: [{ filterId: 'th' }, { filterId: 'uu' }] });
    });
});

describe('withChoice', () => {
    it('stores a choice that differs from the column', () => {
        expect(withChoice(settings(), MS, 'thrown', IOE, true).overrides).toEqual({ [IOE]: { thrown: true } });
        expect(withChoice(settings(), MS, 'userUnhandled', IOE, false).overrides).toEqual({ [IOE]: { userUnhandled: false } });
    });

    it('drops a choice that is what the column does anyway, and the entry once it is empty', () => {
        const set = withChoice(settings(), MS, 'thrown', IOE, true);
        expect(withChoice(set, MS, 'thrown', IOE, false).overrides).toEqual({});
        expect(withChoice(settings(), MS, 'userUnhandled', IOE, true).overrides).toEqual({});
    });

    it('keeps the other column of the type', () => {
        const both = settings({ overrides: { [IOE]: { thrown: true, userUnhandled: false } } });
        expect(withChoice(both, MS, 'thrown', IOE, false).overrides).toEqual({ [IOE]: { userUnhandled: false } });
    });

    it('compares with the root row when it is set', () => {
        expect(withChoice(settings({ allThrown: true }), MS, 'thrown', IOE, true).overrides).toEqual({});
        expect(withChoice(settings({ allThrown: true }), MS, 'thrown', IOE, false).overrides).toEqual({ [IOE]: { thrown: false } });
    });

    it('does not change the settings it is given', () => {
        const before = settings({ overrides: { [IOE]: { thrown: true } } });
        withChoice(before, MS, 'thrown', IOE, false);
        expect(before.overrides).toEqual({ [IOE]: { thrown: true } });
    });
});

describe('withAll', () => {
    it('sets the column for every type and clears the types\' choices in it, keeping the other column', () => {
        const before = settings({ overrides: { [IOE]: { thrown: true }, [ANE]: { thrown: false, userUnhandled: false } } });
        expect(withAll(before, 'thrown', true)).toEqual({ ...before, allThrown: true, overrides: { [ANE]: { userUnhandled: false } } });
        expect(withAll(before, 'userUnhandled', false))
            .toEqual({ ...before, allUserUnhandled: false, overrides: { [IOE]: { thrown: true }, [ANE]: { thrown: false } } });
    });

    it('the column then breaks on every type, or none', () => {
        expect(breaksOn(withAll(settings(), 'thrown', true), MS, 'thrown', 'Any.E')).toBe(true);
        expect(breaksOn(withAll(settings(), 'userUnhandled', false), MS, 'userUnhandled', 'Any.E')).toBe(false);
    });
});

describe('breaksOn', () => {
    it('follows the Breakpoints section for types without a choice', () => {
        expect(breaksOn(settings(), MS, 'thrown', IOE)).toBe(false);
        expect(breaksOn(settings(), MS, 'userUnhandled', IOE)).toBe(true);
        expect(breaksOn(settings(), { thrown: only(IOE), userUnhandled: NO_TYPES }, 'thrown', IOE)).toBe(true);
    });
});

describe('rootState', () => {
    it.each<[TypeSet, string]>([
        [ALL_TYPES, 'checked'],
        [NO_TYPES, 'unchecked'],
        [only('A'), 'mixed'],
        [except('A'), 'mixed'],
    ])('%j is %s', (set, expected) => {
        expect(rootState(set)).toBe(expected);
    });
});

describe('isValidTypeName', () => {
    it.each([
        'System.InvalidOperationException', 'MyException', '_Under.Score1', 'Outer+Inner', 'A.Outer+Inner+Deeper',
        'MyNamespace.GenericException`1', '  System.Exception  ',
    ])('accepts %p', name => {
        expect(isValidTypeName(name)).toBe(true);
    });

    it.each([
        '', ' ', 'System Exception', 'A, B', 'A,B', '1Bad', 'A..B', '.A', 'A.', 'A+', '!A', 'A<T>', 'A-B',
    ])('refuses %p', name => {
        expect(isValidTypeName(name)).toBe(false);
    });
});

describe('exceptionTypeOf', () => {
    it('prefers the details\' full type name', () => {
        expect(exceptionTypeOf({ exceptionId: 'CLR/Other', details: { fullTypeName: IOE, typeName: 'InvalidOperationException' } })).toBe(IOE);
    });

    it('reads the CLR/ exception id without its prefix', () => {
        expect(exceptionTypeOf({ exceptionId: `CLR/${IOE}` })).toBe(IOE);
        expect(exceptionTypeOf({ exceptionId: IOE })).toBe(IOE);
    });

    it('falls back to the short type name, and nothing for nothing', () => {
        expect(exceptionTypeOf({ details: { typeName: 'Short' } })).toBe('Short');
        expect(exceptionTypeOf(undefined)).toBeUndefined();
        expect(exceptionTypeOf({})).toBeUndefined();
        expect(exceptionTypeOf({ exceptionId: '  ' })).toBeUndefined();
    });
});

describe('isDefault', () => {
    it('is true with no choice, false with any', () => {
        expect(isDefault(settings())).toBe(true);
        expect(isDefault(settings({ custom: ['My.E'] }))).toBe(true);
        expect(isDefault(settings({ overrides: { [IOE]: {} } }))).toBe(true);
        expect(isDefault(settings({ allThrown: false }))).toBe(false);
        expect(isDefault(settings({ allUserUnhandled: true }))).toBe(false);
        expect(isDefault(settings({ overrides: { [IOE]: { userUnhandled: false } } }))).toBe(false);
    });
});
