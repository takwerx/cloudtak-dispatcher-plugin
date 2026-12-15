/**
 * Closing a TAK-CAD incident (ops #2234).
 *
 * The TAK-CAD server keeps `incidentCompletionTime` only when the client sends it: it does not set the time
 * itself when the status changes (beta jar, test12, Dec 14 2026). Close sent back the incident as it was
 * read, with the old time (null), so every incident closed from Dispatcher kept an empty completion time.
 *
 * The time is the browser clock in ISO form, like `incidentTime`. Every other field goes back as it was
 * read, so an alpha incident gains no field it does not know (no `tasking`, ops #1987).
 */
import { STATUS_CANCELLED } from './takcad-types.ts';
import type { IncidentRef } from './takcad-types.ts';

/** The body for `updateIncident` that closes `incident` now. The incident that was read is not changed. */
export function closedIncidentBody(incident: IncidentRef, now: Date = new Date()): IncidentRef {
    return { ...incident, status: STATUS_CANCELLED, incidentCompletionTime: now.toISOString() };
}
