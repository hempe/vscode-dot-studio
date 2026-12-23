/** Reading and editing the properties of an MSBuild file (a .pubxml) as text, keeping its formatting */

const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The text with comments blanked out (same length, line breaks kept): a commented-out property is not read or edited */
export const withoutComments = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, comment => comment.replace(/[^\r\n]/g, ' '));

export function property(xml: string, name: string): string | undefined {
    const value = new RegExp(`<${name}>([^<]*)</${name}>`).exec(withoutComments(xml))?.[1];
    return value === undefined ? undefined : unescape(value.trim());
}

/** The profile has the property, also empty (`<Name />`) */
export const hasProperty = (xml: string, name: string) => new RegExp(`<${name}\\s*(/>|>)`).test(withoutComments(xml));

/** Sets a property in the profile (removes it for `undefined`), keeping everything else as it is */
export function setProperty(xml: string, name: string, value: string | undefined): string {
    const text = withoutComments(xml);
    const existing = new RegExp(`([ \\t]*)(?:<${name}>[^<]*</${name}>|<${name}\\s*/>)[ \\t]*(\\r?\\n)?`).exec(text);
    if (existing) {
        const replacement = value === undefined ? '' : `${existing[1]}<${name}>${escape(value)}</${name}>${existing[2] ?? ''}`;
        return xml.slice(0, existing.index) + replacement + xml.slice(existing.index + existing[0].length);
    }
    if (value === undefined) {
        return xml;
    }
    const groupEnd = /([ \t]*)<\/PropertyGroup>/.exec(text);
    if (!groupEnd) {
        throw new Error('The publish profile has no PropertyGroup');
    }
    const nl = xml.includes('\r\n') ? '\r\n' : '\n';
    const sibling = /\n([ \t]*)<\w/.exec(text.slice(text.indexOf('<PropertyGroup')))?.[1] ?? `${groupEnd[1]}  `;
    return xml.slice(0, groupEnd.index) + `${sibling}<${name}>${escape(value)}</${name}>${nl}` + xml.slice(groupEnd.index);
}

