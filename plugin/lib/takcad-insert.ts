/**
 * TAK-CAD beta (2026-12) compatibility for a new incident.
 *
 * The beta insertIncident ignores the uid the client sends. It saves the incident under a new uid
 * and returns that uid in ResponseMessage.result. The alpha kept the client uid. A client that
 * keeps its own uid after a beta insert reads, updates and marks an incident that does not exist,
 * and its next update makes a duplicate. So the saved uid is the one in `result` when it is a uid,
 * else the uid that was sent (alpha).
 */
import type { ResponseMessage } from './takcad-types.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function savedIncidentUid(resp: Pick<ResponseMessage, 'result'> | null | undefined, sentUid: string): string {
    const r = typeof resp?.result === 'string' ? resp.result.trim() : '';
    return UUID.test(r) ? r : sentUid;
}
