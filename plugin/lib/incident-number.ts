/**
 * TAK-CAD incident number (ops #2104).
 *
 * TAK-CAD keeps no incident number. Dispatcher makes one when it creates the incident
 * (`getNextIncidentNumber`), puts it in the marker's callsign and writes it to the feed's mission log as
 * `CALL FOR SERVICE: <number> | <name> | ...` with `entryUid` set to the incident uid. An edit has no form
 * state to read the number from, so it reads it back from that log line.
 *
 * Plain functions only (no CloudTAK import), so a test can run them with `node --test`.
 */

export interface LogEntryRef {
    content?: string;
    entryUid?: string;
}

const CFS = /^CALL FOR SERVICE:\s*([^|]*?)\s*\|/;

/**
 * The number the create wrote for this incident, or '' when the log has none.
 * A line with an empty number (written by an edit before this fix) is skipped, and the first
 * line with a number wins.
 */
export function numberFromLog(entries: readonly LogEntryRef[] | null | undefined, uid: string): string {
    if (!uid) return '';
    for (const e of entries ?? []) {
        if (!e || e.entryUid !== uid || typeof e.content !== 'string') continue;
        const m = CFS.exec(e.content);
        if (m && m[1]) return m[1];
    }
    return '';
}

/** The marker callsign: number, then name. No stray space when there is no number. */
export function markerCallsign(number: string, name: string): string {
    return `${number ?? ''} ${name ?? ''}`.trim();
}
