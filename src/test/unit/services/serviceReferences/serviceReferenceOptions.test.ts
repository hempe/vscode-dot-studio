// Configure Service Reference: the dialog's values from ConnectedService.json / dotnet-svcutil.params.json options and back
import {
    applySettings, COLLECTION_TYPES, DICTIONARY_TYPES, isHttpUrl, isValidNamespace, packageIdentity, referenceLabel, ServiceReferenceSettings,
    settingsFromOptions,
} from '../../../../services/serviceReferences/serviceReferenceOptions';

/** The options of the CardOperations fixture (Visual Studio made it) */
const vsOptions = {
    inputs: ['CardOperations.wsdl'],
    collectionTypes: ['System.Array', 'System.Collections.Generic.Dictionary`2'],
    messageContract: true,
    namespaceMappings: ['*, CardOperations'],
    targetFramework: 'net471',
    typeReuseMode: 'None',
};

const settings = (change: Partial<ServiceReferenceSettings> = {}): ServiceReferenceSettings => ({ ...settingsFromOptions(vsOptions), ...change });

describe('settingsFromOptions (the dialog opens with the stored values)', () => {
    it('reads address, namespace from `*, X`, flags, collection types and reuse mode', () => {
        expect(settingsFromOptions({
            inputs: ['https://x/Service.svc?wsdl'],
            collectionTypes: ['System.Collections.Generic.List`1', 'System.Collections.Generic.SortedDictionary`2'],
            namespaceMappings: ['http://example.com/a, Other', '*, My.Service'],
            internalTypeAccess: true,
            sync: true,
            messageContract: true,
            references: ['Newtonsoft.Json, {Newtonsoft.Json, 13.0.3}'],
            typeReuseMode: 'Specified',
        })).toEqual({
            address: 'https://x/Service.svc?wsdl',
            namespace: 'My.Service',
            internalAccess: true,
            sync: true,
            messageContract: true,
            collectionType: 'System.Collections.Generic.List`1',
            dictionaryType: 'System.Collections.Generic.SortedDictionary`2',
            typeReuseMode: 'Specified',
            references: ['Newtonsoft.Json, {Newtonsoft.Json, 13.0.3}'],
        });
    });

    it('defaults: public, async only, no message contracts, Array and Dictionary', () => {
        const s = settingsFromOptions({ inputs: ['a.wsdl'], namespaceMappings: ['*, A'] });
        expect(s).toMatchObject({
            internalAccess: false, sync: false, messageContract: false,
            collectionType: COLLECTION_TYPES[0], dictionaryType: DICTIONARY_TYPES[0],
        });
        expect(COLLECTION_TYPES[0]).toBe('System.Array');
        expect(DICTIONARY_TYPES[0]).toBe('System.Collections.Generic.Dictionary`2');
    });

    it('offers only the types dotnet-svcutil 8 can load (the core library\'s)', () => {
        expect(COLLECTION_TYPES).toEqual([
            'System.Array', 'System.Collections.Generic.List`1', 'System.Collections.ObjectModel.Collection`1', 'System.Collections.ArrayList',
        ]);
        expect(DICTIONARY_TYPES).toEqual(['System.Collections.Generic.Dictionary`2', 'System.Collections.Hashtable']);
    });

    it('a stored type outside the offered ones is still read as it is (shown as an extra choice, the file not changed silently)', () => {
        const s = settingsFromOptions({ inputs: ['a'], collectionTypes: ['System.Collections.ObjectModel.ObservableCollection`1', 'System.Collections.Generic.SortedDictionary`2'] });
        expect(s.collectionType).toBe('System.Collections.ObjectModel.ObservableCollection`1');
        expect(s.dictionaryType).toBe('System.Collections.Generic.SortedDictionary`2');
        expect(applySettings({ inputs: ['a'] }, s).collectionTypes).toEqual(['System.Collections.ObjectModel.ObservableCollection`1', 'System.Collections.Generic.SortedDictionary`2']);
    });

    it('finds the list and the dictionary whatever their order (Visual Studio wrote [Dictionary`2, List`1])', () => {
        const s = settingsFromOptions({ inputs: ['a'], collectionTypes: ['System.Collections.Generic.Dictionary`2', 'System.Collections.Generic.List`1'] });
        expect(s.collectionType).toBe('System.Collections.Generic.List`1');
        expect(s.dictionaryType).toBe('System.Collections.Generic.Dictionary`2');
    });

    it('a non-generic SortedList and Hashtable count as dictionaries, a type the list does not offer stays', () => {
        expect(settingsFromOptions({ inputs: ['a'], collectionTypes: ['System.Collections.SortedList'] }).dictionaryType).toBe('System.Collections.SortedList');
        expect(settingsFromOptions({ inputs: ['a'], collectionTypes: ['System.Collections.Hashtable'] }).dictionaryType).toBe('System.Collections.Hashtable');
        expect(settingsFromOptions({ inputs: ['a'], collectionTypes: ['My.Lib.FancyList`1'] }).collectionType).toBe('My.Lib.FancyList`1');
    });

    it('reads the fixture made by Visual Studio', () => {
        expect(settingsFromOptions(vsOptions)).toMatchObject({
            address: 'CardOperations.wsdl', namespace: 'CardOperations', messageContract: true, typeReuseMode: 'None', references: [],
        });
    });

    describe('reuse mode without a stored mode (svcutil\'s default)', () => {
        it('All when there are no references', () => {
            expect(settingsFromOptions({ inputs: ['a'] }).typeReuseMode).toBe('All');
            expect(settingsFromOptions({ inputs: ['a'], references: [] }).typeReuseMode).toBe('All');
        });
        it('Specified when references are listed', () => {
            const s = settingsFromOptions({ inputs: ['a'], references: ['X, {X, 1.0.0}'] });
            expect(s.typeReuseMode).toBe('Specified');
            expect(s.references).toEqual(['X, {X, 1.0.0}']);
        });
        it('All with references (Visual Studio lists what it resolved) checks none of them', () => {
            expect(settingsFromOptions({ inputs: ['a'], references: ['X, {X, 1.0.0}'], typeReuseMode: 'All' })).toMatchObject({ typeReuseMode: 'All', references: [] });
        });
        it('an unknown mode is read like a missing one', () => {
            expect(settingsFromOptions({ inputs: ['a'], typeReuseMode: 'Sometimes' }).typeReuseMode).toBe('All');
        });
    });
});

describe('applySettings (Finish writes the dialog\'s values)', () => {
    it('without changes writes the same options (key order and values) for a file in Visual Studio\'s order', () => {
        expect(JSON.stringify(applySettings(vsOptions, settingsFromOptions(vsOptions)))).toBe(JSON.stringify(vsOptions));
    });

    it('keeps keys the dialog does not show (outputFile, serializerMode, wrapped, unknown ones)', () => {
        const options = { ...vsOptions, outputFile: 'Reference.cs', serializerMode: 'XmlSerializer', wrapped: true, enableDataBinding: true, excludeTypes: ['A.B'], futureKey: { a: 1 } };
        const result = applySettings(options, settings());
        expect(result).toMatchObject({ outputFile: 'Reference.cs', serializerMode: 'XmlSerializer', wrapped: true, enableDataBinding: true, excludeTypes: ['A.B'], futureKey: { a: 1 } });
        expect(Object.keys(result).slice(-1)[0]).toBe('futureKey');
    });

    describe('flags: written when on, removed when off (like Visual Studio)', () => {
        it.each([
            ['internalAccess', 'internalTypeAccess'],
            ['sync', 'sync'],
            ['messageContract', 'messageContract'],
        ] as const)('%s ↔ %s', (setting, key) => {
            const on = applySettings({ inputs: ['a'] }, settings({ [setting]: true }));
            expect(on[key]).toBe(true);
            const off = applySettings({ inputs: ['a'], [key]: true }, settings({ [setting]: false }));
            expect(key in off).toBe(false);
        });
        it('svcutil\'s order puts a new flag where svcutil writes it', () => {
            const keys = Object.keys(applySettings(vsOptions, settings({ sync: true, internalAccess: true })));
            expect(keys).toEqual(['inputs', 'collectionTypes', 'internalTypeAccess', 'messageContract', 'namespaceMappings', 'sync', 'targetFramework', 'typeReuseMode']);
        });
    });

    it('collection and dictionary types are written as [list, dictionary]', () => {
        const result = applySettings(vsOptions, settings({ collectionType: 'System.Collections.Generic.List`1', dictionaryType: 'System.Collections.Hashtable' }));
        expect(result.collectionTypes).toEqual(['System.Collections.Generic.List`1', 'System.Collections.Hashtable']);
    });

    describe('namespace', () => {
        it('replaces `*, X` and keeps the mappings of single target namespaces', () => {
            const result = applySettings({ inputs: ['a'], namespaceMappings: ['http://example.com/a, Other', '*, Old'] }, settings({ namespace: ' New.Ns ' }));
            expect(result.namespaceMappings).toEqual(['*, New.Ns', 'http://example.com/a, Other']);
        });
        it('adds `*, X` when the file had no mappings', () => {
            expect(applySettings({ inputs: ['a'] }, settings({ namespace: 'A' })).namespaceMappings).toEqual(['*, A']);
        });
    });

    describe('address', () => {
        it('a file keeps the further inputs (schemas given next to the WSDL)', () => {
            const result = applySettings({ inputs: ['Old.wsdl', 'Types.xsd'] }, settings({ address: 'New.wsdl' }));
            expect(result.inputs).toEqual(['New.wsdl', 'Types.xsd']);
        });
        it('a URL drops them', () => {
            const result = applySettings({ inputs: ['Old.wsdl', 'Types.xsd'] }, settings({ address: ' https://x/S.svc?wsdl ' }));
            expect(result.inputs).toEqual(['https://x/S.svc?wsdl']);
        });
    });

    describe('type reuse', () => {
        const withRefs = { ...vsOptions, references: ['X, {X, 1.0.0}'], typeReuseMode: 'Specified' };
        it('None removes the references', () => {
            const result = applySettings(withRefs, settings({ typeReuseMode: 'None', references: ['X, {X, 1.0.0}'] }));
            expect(result.typeReuseMode).toBe('None');
            expect('references' in result).toBe(false);
        });
        it('All removes the references (svcutil finds the project\'s references itself)', () => {
            const result = applySettings(withRefs, settings({ typeReuseMode: 'All', references: [] }));
            expect(result.typeReuseMode).toBe('All');
            expect('references' in result).toBe(false);
        });
        it('Specified writes the checked references before targetFramework, as svcutil does', () => {
            const result = applySettings(vsOptions, settings({ typeReuseMode: 'Specified', references: ['A, {A, 1.0.0}', '/src/Lib/bin/Debug/net10.0/Lib.dll'] }));
            expect(result.typeReuseMode).toBe('Specified');
            expect(result.references).toEqual(['A, {A, 1.0.0}', '/src/Lib/bin/Debug/net10.0/Lib.dll']);
            expect(Object.keys(result)).toEqual(['inputs', 'collectionTypes', 'messageContract', 'namespaceMappings', 'references', 'targetFramework', 'typeReuseMode']);
        });
        it('Specified with nothing checked reuses nothing (None)', () => {
            const result = applySettings(withRefs, settings({ typeReuseMode: 'Specified', references: [] }));
            expect(result.typeReuseMode).toBe('None');
            expect('references' in result).toBe(false);
        });
    });
});

describe('validation and identities', () => {
    it('isHttpUrl', () => {
        expect(isHttpUrl('https://x/a?wsdl')).toBe(true);
        expect(isHttpUrl(' http://x ')).toBe(true);
        expect(isHttpUrl('ftp://x/a.wsdl')).toBe(false);
        expect(isHttpUrl('C:\\a.wsdl')).toBe(false);
        expect(isHttpUrl('https://x/a b')).toBe(false);
    });
    it('isValidNamespace', () => {
        expect(isValidNamespace('A.B_c.D1')).toBe(true);
        expect(isValidNamespace('_A')).toBe(true);
        for (const bad of ['', '1A', 'A..B', 'A.', 'A-B', 'A B', '.A']) {
            expect(isValidNamespace(bad)).toBe(false);
        }
    });
    it('packageIdentity is svcutil\'s `Id, {Id, Version}`', () => {
        expect(packageIdentity('Newtonsoft.Json', '13.0.3')).toBe('Newtonsoft.Json, {Newtonsoft.Json, 13.0.3}');
    });
    it('referenceLabel: the assembly of a package, a project or a built assembly by name', () => {
        expect(referenceLabel('Newtonsoft.Json, {Newtonsoft.Json, 13.0.3}')).toBe('Newtonsoft.Json');
        expect(referenceLabel('System.ServiceModel, {System.ServiceModel.Primitives, 4.7.0}')).toBe('System.ServiceModel');
        expect(referenceLabel('/src/Contracts/Contracts.csproj')).toBe('Contracts');
        expect(referenceLabel('C:\\src\\Business\\bin\\Debug\\netstandard2.0\\Entities.dll')).toBe('Entities');
    });
});
