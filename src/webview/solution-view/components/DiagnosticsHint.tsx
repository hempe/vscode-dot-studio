import React from 'react';
import { NodeMarker } from '../../../types';
import { t } from '../../shared/i18n';
import { MarkerSeverity, markerParts } from './TreeNode/diagnosticMarker';

export interface DiagnosticsHintProps {
    /** The node's name (the native tooltip it replaces showed it, for names the row cuts off) */
    name: string;
    /** What the node's problems count */
    marker: NodeMarker;
    /** The node's name on the row: the hint goes below it */
    anchor: DOMRect;
    /** The mouse is over the hint (keeps it open) or left it */
    onHover(over: boolean): void;
    /** The Error List, narrowed to the node and, from a count's link, to that count's severity */
    onShow(severity?: MarkerSeverity): void;
}

const LINK_TITLES: Record<MarkerSeverity, () => string> = {
    error: () => t('Show the errors in the Error List'),
    warning: () => t('Show the warnings in the Error List'),
    info: () => t('Show the messages in the Error List'),
};

/**
 * The hover over the name of a node with problems: the name and what its problems count, each severity ("1 error", "3 infos") a
 * link to the Error List narrowed to the node and that severity (#93); with more than one severity the name shows all of them.
 * Unlike a native tooltip it stays while the mouse moves onto it. It cannot leave the view, so it sits under the name (above it when
 * there is more room there) and ends at the view's right edge.
 */
export const DiagnosticsHint: React.FC<DiagnosticsHintProps> = ({ name, marker, anchor, onHover, onShow }) => {
    const above = anchor.top > window.innerHeight - anchor.bottom;
    const left = Math.max(8, anchor.left);
    const style: React.CSSProperties = {
        left,
        maxWidth: Math.max(80, window.innerWidth - left - 8),
        ...(above ? { bottom: window.innerHeight - anchor.top + 2 } : { top: anchor.bottom + 2 }),
    };
    const parts = markerParts(marker);
    return (
        <div className="diagnostics-hint" style={style} onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
            {parts.length > 1
                ? <button className="diagnostics-hint-name diagnostics-hint-all" title={t('Show them in the Error List')} onClick={() => onShow(undefined)}>{name}</button>
                : <div className="diagnostics-hint-name">{name}</div>}
            <div className="diagnostics-hint-links">
                {parts.map((part, index) => (
                    <React.Fragment key={part.severity}>
                        {index > 0 && ', '}
                        <button className="diagnostics-hint-link" title={LINK_TITLES[part.severity]()} onClick={() => onShow(part.severity)}>{part.text}</button>
                    </React.Fragment>
                ))}
            </div>
        </div>
    );
};
