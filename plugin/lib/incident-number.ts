/**
 * TAK-CAD incident number (ops #2104).
 *
 * TAK-CAD keeps no incident number. Dispatcher makes one when it creates the incident
 * (`getNextIncidentNumber`) and puts it in front of the marker's callsign: `<number> <incident type>`.
 * An edit has no form state to read the number from, so it reads it back from the marker already on the feed
 * (same uid as the incident). The feed's log line carries no uid: TAK Server 5.8 stores no `entryUid` for it
 * (box test, ops #2104), so the log can't be used to find an incident's number.
 *
 * An incident edited on 1.8.5 has lost the number on its marker (the callsign is just the type), so the marker
 * can't give it back. The feed's change history still holds every earlier version of the marker, each with its
 * callsign and uid (`changes?squashed=false`, box test on TAK Server 5.8, ops #2121): the number is on the oldest.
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

interface ChangeRef {
    type?: unknown;
    contentUid?: unknown;
    timestamp?: unknown;
    details?: { callsign?: unknown } | null;
}

/**
 * The number on the oldest marker this incident ever had in a feed's change history (CloudTAK
 * `missions/NAME/changes?squashed=false`, a list in `data`), or ''. Used when the marker on the feed now has
 * no number: an edit on 1.8.5 sent the marker again with a callsign of the type alone (ops #2121).
 */
export function numberFromChanges(resp: { data?: readonly (ChangeRef | null)[] } | null | undefined, uid: string): string {
    if (!uid || !Array.isArray(resp?.data)) return '';
    let found = '';
    let foundAt = Infinity;
    for (const c of resp.data) {
        if (!c || c.type !== 'ADD_CONTENT' || c.contentUid !== uid) continue;
        const number = numberFromCallsign(c.details?.callsign);
        if (!number) continue;
        const at = typeof c.timestamp === 'string' ? Date.parse(c.timestamp) : NaN;
        const when = Number.isNaN(at) ? Infinity : at;
        if (!found || when < foundAt) { found = number; foundAt = when; }
    }
    return found;
}

/**
 * The incident's number for an edit: from its marker on the feed; when the marker has none, from the feed's
 * change history. A reader that fails counts as 'no number' and never stops the save.
 */
export async function resolveIncidentNumber(
    uid: string,
    read: { marker: () => Promise<string>; history: () => Promise<string> },
): Promise<string> {
    if (!uid) return '';
    try {
        const fromMarker = await read.marker();
        if (fromMarker) return fromMarker;
    } catch { /* fall through to the history */ }
    try { return await read.history(); } catch { return ''; }
}
