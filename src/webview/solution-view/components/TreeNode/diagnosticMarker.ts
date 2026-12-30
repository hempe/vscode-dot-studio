import { NodeMarker } from '../../../../types';
import { t } from '../../../shared/i18n';

export type MarkerSeverity = NodeMarker['severity'];

/** The non-zero counts of a marker, most severe first, e.g. "2 errors" and "5 warnings" */
export function markerParts(marker: NodeMarker): { readonly severity: MarkerSeverity; readonly text: string }[] {
    const parts: { severity: MarkerSeverity; text: string }[] = [];
    if (marker.errors) parts.push({ severity: 'error', text: t(marker.errors === 1 ? '{0} error' : '{0} errors', marker.errors) });
    if (marker.warnings) parts.push({ severity: 'warning', text: t(marker.warnings === 1 ? '{0} warning' : '{0} warnings', marker.warnings) });
    if (marker.infos) parts.push({ severity: 'info', text: t(marker.infos === 1 ? '{0} info' : '{0} infos', marker.infos) });
    return parts;
}

/** Tooltip text, e.g. "2 errors, 5 warnings" */
export function describeMarker(marker: NodeMarker): string {
    return markerParts(marker).map(part => part.text).join(', ');
}
