/**
 * TAK-CAD incident number (ops #2104).
 *
 * TAK-CAD keeps no incident number. Dispatcher makes one when it creates the incident
 * (`getNextIncidentNumber`) and puts it in front of the marker's callsign: `<number> <incident type>`.
 * An edit has no form state to read the number from, so it reads it back from the marker already on the feed
 * (same uid as the incident). The feed's log line carries no uid: TAK Server 5.8 stores no `entryUid` for it
 * (box test, ops #2104), so the log can't be used to find an incident's number.
 *
 * Plain functions only (no CloudTAK import), so a test can run them with `node --test`.
 */

// getNextIncidentNumber: the feed name sanitized to A-Z, 0-9 and single dashes (empty for a name with none), then `-` and a count of 3 or more digits.
const NUMBER = /^(?:[A-Z0-9]+(?:-[A-Z0-9]+)*)?-\d{3,}$/;

/** The number at the front of a marker callsign, or '' when the callsign has none (an incident type alone is not one). */
export function numberFromCallsign(callsign: unknown): string {
    if (typeof callsign !== 'string') return '';
    const first = callsign.trim().split(/\s+/)[0] ?? '';
    return NUMBER.test(first) ? first : '';
}

interface FeatureRef {
    id?: unknown;
    properties?: { callsign?: unknown } | null;
}

/** The number on the marker with this incident uid in a feed's feature collection (CloudTAK `missions/NAME/cot`), or ''. */
export function numberFromFeatures(collection: { features?: readonly (FeatureRef | null)[] } | null | undefined, uid: string): string {
    if (!uid) return '';
    for (const f of collection?.features ?? []) {
        if (f && f.id === uid) return numberFromCallsign(f.properties?.callsign);
    }
    return '';
}

/** The marker callsign: number, then name. No stray space when there is no number. */
export function markerCallsign(number: string, name: string): string {
    return `${number ?? ''} ${name ?? ''}`.trim();
}
