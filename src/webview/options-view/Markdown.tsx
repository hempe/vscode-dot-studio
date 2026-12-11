import React from 'react';

/**
 * A setting's markdownDescription as React elements: paragraphs, `code`, **bold**, *emphasis*, [links](https://...) and VS Code's
 * setting references (`#shinobi.x#`, shown as code). Everything else is text: nothing of the description becomes HTML.
 */
const INLINE = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)\s]+)\)|#([\w.-]+\.[\w.-]+)#/g;

function inline(text: string): React.ReactNode[] {
    const nodes: React.ReactNode[] = [];
    let at = 0;
    for (const match of text.matchAll(INLINE)) {
        const index = match.index ?? 0;
        if (index > at) {
            nodes.push(text.slice(at, index));
        }
        const [, code, strong, em, linkText, href, setting] = match;
        const key = nodes.length;
        if (code !== undefined) {
            // `#key#` is VS Code's link to a setting
            nodes.push(<code key={key}>{code.replace(/^#([\w.-]+)#$/, '$1')}</code>);
        } else if (strong !== undefined) {
            nodes.push(<strong key={key}>{strong}</strong>);
        } else if (em !== undefined) {
            nodes.push(<em key={key}>{em}</em>);
        } else if (linkText !== undefined) {
            nodes.push(/^https:\/\//.test(href) ? <a key={key} href={href}>{linkText}</a> : linkText);
        } else if (setting !== undefined) {
            nodes.push(<code key={key}>{setting}</code>);
        }
        at = index + match[0].length;
    }
    if (at < text.length) {
        nodes.push(text.slice(at));
    }
    return nodes;
}

export const Markdown: React.FC<{ text: string; className?: string; id?: string }> = ({ text, className, id }) => (
    <div className={className} id={id}>
        {text.split(/\n\s*\n/).filter(paragraph => paragraph.trim()).map((paragraph, index) => <p key={index}>{inline(paragraph)}</p>)}
    </div>
);
