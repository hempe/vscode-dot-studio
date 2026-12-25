import { jsonToClasses as generate, JsonToClassesOptions } from '../../../../../services/code/pasteAsClasses/jsonToClasses';

/** The code, or the problem as an exception the tests can expect */
function jsonToClasses(json: string, options?: JsonToClassesOptions): string {
    const result = generate(json, options);
    if ('code' in result) {
        return result.code;
    }
    throw Object.assign(new Error(result.problem), result);
}

const lines = (...rows: string[]) => rows.join('\n');

describe('jsonToClasses (Paste JSON As Classes)', () => {
    it("gives Visual Studio's output for the sample of its documentation (learn.microsoft.com/visualstudio/ide/paste-json-xml)", () => {
        const json = `{
  "Colors": [
 {
   "numberKey": 1,
   "isPrimary": true,
   "listColors": ["Red", "Blue", "Yellow"]
 },

 {
   "numberKey": 2,
   "isPrimary": false,
   "listColors": ["Purple", "Green", "Orange"]
 } ]
}`;
        // The documentation's screenshot of Visual Studio 2022's result
        expect(jsonToClasses(json)).toBe(lines(
            'public class Rootobject',
            '{',
            '    public Color[] Colors { get; set; }',
            '}',
            '',
            'public class Color',
            '{',
            '    public int numberKey { get; set; }',
            '    public bool isPrimary { get; set; }',
            '    public string[] listColors { get; set; }',
            '}',
        ));
    });

    it('types numbers, booleans, strings, dates and null as Visual Studio does', () => {
        const json = '{"id":1,"big":3000000000,"price":1.5,"exp":1e3,"ok":true,"name":"x","when":"2024-05-01T10:20:30Z","day":"2024-05-01","n":null}';
        expect(jsonToClasses(json)).toBe(lines(
            'public class Rootobject',
            '{',
            '    public int id { get; set; }',
            '    public long big { get; set; }',
            '    public float price { get; set; }',
            '    public float exp { get; set; }',
            '    public bool ok { get; set; }',
            '    public string name { get; set; }',
            '    public DateTime when { get; set; }',
            '    public DateTime day { get; set; }',
            '    public object n { get; set; }',
            '}',
        ));
    });

    it('writes nested objects as classes named after their property, in the order they come', () => {
        const json = '{"user":{"address":{"city":"Bern"},"tags":[]},"meta":{}}';
        expect(jsonToClasses(json)).toBe(lines(
            'public class Rootobject',
            '{',
            '    public User user { get; set; }',
            '    public Meta meta { get; set; }',
            '}',
            '',
            'public class User',
            '{',
            '    public Address address { get; set; }',
            '    public object[] tags { get; set; }',
            '}',
            '',
            'public class Address',
            '{',
            '    public string city { get; set; }',
            '}',
            '',
            'public class Meta',
            '{',
            '}',
        ));
    });

    it('names the class of array items after the singular', () => {
        const json = '{"categories":[{"a":1}],"boxes":[{"b":1}],"data":[{"c":1}],"people":[{"d":1}],"status":[{"e":1}]}';
        const output = jsonToClasses(json);
        expect(output).toContain('public Category[] categories { get; set; }');
        expect(output).toContain('public Box[] boxes { get; set; }');
        expect(output).toContain('public Datum[] data { get; set; }');
        expect(output).toContain('public Person[] people { get; set; }');
        expect(output).toContain('public Status[] status { get; set; }');
    });

    it('merges the items of an array: every property any item has, numbers widened, null makes value types nullable', () => {
        const json = '[{"a":1,"b":"x"},{"a":2.5,"c":true,"b":null},{"a":3,"c":null}]';
        expect(jsonToClasses(json)).toBe(lines(
            'public class Rootobject',
            '{',
            '    public Class1[] Property1 { get; set; }',
            '}',
            '',
            'public class Class1',
            '{',
            '    public float a { get; set; }',
            '    public string b { get; set; }',
            '    public bool? c { get; set; }',
            '}',
        ));
    });

    it('a root array of values is Property1 of Rootobject', () => {
        expect(jsonToClasses('[1, 2, 3]')).toBe(lines(
            'public class Rootobject',
            '{',
            '    public int[] Property1 { get; set; }',
            '}',
        ));
    });

    it('arrays of arrays, of mixed values and of nulls', () => {
        const json = '{"grid":[[1,2],[3]],"mixed":[1,"a"],"nums":[1,null],"none":[null]}';
        const output = jsonToClasses(json);
        expect(output).toContain('public int[][] grid { get; set; }');
        expect(output).toContain('public object[] mixed { get; set; }');
        expect(output).toContain('public int?[] nums { get; set; }');
        expect(output).toContain('public object[] none { get; set; }');
    });

    it('with the nullable context on, values that were null get ? on reference types too', () => {
        const json = '{"name":null,"items":[{"label":"a"},{"label":null}],"child":null,"count":null,"always":"x"}';
        const output = jsonToClasses(json, { nullable: true });
        expect(output).toContain('public object? name { get; set; }');
        expect(output).toContain('public string? label { get; set; }');
        expect(output).toContain('public object? child { get; set; }');
        expect(output).toContain('public object? count { get; set; }');
        expect(output).toContain('public string always { get; set; }');
        // A value seen as an object once and null once
        expect(jsonToClasses('[{"o":{"x":1}},{"o":null}]', { nullable: true })).toContain('public O? o { get; set; }');
        expect(jsonToClasses('[{"o":{"x":1}},{"o":null}]')).toContain('public O o { get; set; }');
    });

    it('makes names that are no C# identifier into one', () => {
        const json = '{"first-name":"a","1st":1,"class":true,"$type":"t","":1,"a b":2,"ab":3}';
        const output = jsonToClasses(json);
        expect(output).toContain('public string firstname { get; set; }');
        expect(output).toContain('public int _1st { get; set; }');
        expect(output).toContain('public bool @class { get; set; }');
        expect(output).toContain('public string type { get; set; }');
        expect(output).toContain('public int Property { get; set; }');
        expect(output).toContain('public int ab { get; set; }');
        // Two names that come out the same: the second gets a number
        expect(output).toContain('public int ab1 { get; set; }');
    });

    it('gives a second class of the same name a number', () => {
        const json = '{"a":{"item":{"x":1}},"b":{"item":{"y":2}}}';
        const output = jsonToClasses(json);
        expect(output).toContain('public class Item\n');
        expect(output).toContain('public class Item1\n');
        expect(output).toContain('public Item1 item { get; set; }');
    });

    it('keeps the order of the keys as written, also keys that look like numbers', () => {
        const output = jsonToClasses('{"b":1,"2":2,"a":3}');
        expect(output.indexOf(' b ')).toBeLessThan(output.indexOf(' _2 '));
        expect(output.indexOf(' _2 ')).toBeLessThan(output.indexOf(' a '));
    });

    it('reads whole numbers too big for a double exactly (long, not float)', () => {
        expect(jsonToClasses('{"id":9007199254740993}')).toContain('public long id { get; set; }');
        expect(jsonToClasses('{"id":99999999999999999999}')).toContain('public float id { get; set; }');
    });

    it('takes a date written as a string and another string as string', () => {
        expect(jsonToClasses('[{"d":"2024-01-01"},{"d":"soon"}]')).toContain('public string d { get; set; }');
    });

    it('refuses text that is no JSON, and JSON that is no object or array', () => {
        expect(generate('{"a":')).toEqual({ problem: 'invalid', offset: 5 });
        expect(generate('<a/>')).toEqual({ problem: 'invalid', offset: 0 });
        expect(generate('{"a":1,}')).toMatchObject({ problem: 'invalid' });
        expect(generate('42')).toEqual({ problem: 'notObject' });
        expect(generate('"text"')).toEqual({ problem: 'notObject' });
    });
});
