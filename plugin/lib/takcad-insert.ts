/**
 * TAK-CAD alpha and beta (2026-12) compatibility for saving an incident.
 *
 * Uid. The beta insertIncident ignores the uid the client sends. It saves the incident under a new uid
 * and returns that uid in ResponseMessage.result. The alpha kept the client uid. A client that
 * keeps its own uid after a beta insert reads, updates and marks an incident that does not exist,
 * and its next update makes a duplicate. So the saved uid is the one in `result` when it is a uid,
 * else the uid that was sent (alpha).
 *
 * Tasking. The beta refuses an incident with no `tasking` (NullPointerException) on insert. The alpha's
 * Incident DTO has 17 known properties and no `tasking`, and it refuses the unknown field with
 * `Unrecognized field "tasking"` on insert and on update (ops #1987). So `tasking` goes only where the
 * server takes it: insert sends it and sends the same body again without it when the server refuses it;
 * update sends it only when the incident read from the server has it.
 */
import type { IncidentRef, ResponseMessage } from './takcad-types.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function savedIncidentUid(resp: Pick<ResponseMessage, 'result'> | null | undefined, sentUid: string): string {
    const r = typeof resp?.result === 'string' ? resp.result.trim() : '';
    return UUID.test(r) ? r : sentUid;
}

// The Jackson text the alpha plugin answers with (in `errors` or in a thrown error message).
const TASKING_REFUSED = /Unrecognized field\s+\\?"tasking\\?"/i;

/** True when an answer or error from the server says it does not know the `tasking` field. */
export function refusesTasking(answer: unknown): boolean {
    if (answer == null) return false;
    if (typeof answer === 'string') return TASKING_REFUSED.test(answer);
    if (answer instanceof Error) return TASKING_REFUSED.test(answer.message);
    if (typeof answer === 'object') {
        const a = answer as { message?: unknown; errors?: unknown };
        if (typeof a.message === 'string' && TASKING_REFUSED.test(a.message)) return true;
        if (Array.isArray(a.errors)) return a.errors.some(e => typeof e === 'string' && TASKING_REFUSED.test(e));
    }
    return false;
}

/**
 * Update: send `tasking` only when the incident read from the server carries the field (beta).
 * The alpha does not return it, and refuses it when sent. Returns the payload without `tasking`
 * unless the server gave one.
 */
export function withUpdateTasking(payload: IncidentRef, existing: Partial<IncidentRef> | null): IncidentRef {
    const rest = withoutTasking(payload);
    if (existing && Object.prototype.hasOwnProperty.call(existing, 'tasking')) {
        return { ...rest, tasking: existing.tasking ?? false };
    }
    return rest;
}

/**
 * Insert: send the incident with `tasking` (the beta needs it). If the server refuses the field (alpha),
 * send the same incident again without it. Any other failure is returned or thrown unchanged.
 */
export async function insertWithTasking(
    insert: (i: IncidentRef) => Promise<ResponseMessage>,
    payload: IncidentRef,
): Promise<ResponseMessage> {
    const withField: IncidentRef = { ...payload, tasking: payload.tasking ?? false };
    let first: ResponseMessage;
    try {
        first = await insert(withField);
    } catch (e) {
        if (!refusesTasking(e)) throw e;
        return await insert(withoutTasking(withField));
    }
    if (first.success || !refusesTasking(first)) return first;
    return await insert(withoutTasking(withField));
}

function withoutTasking(payload: IncidentRef): IncidentRef {
    const { tasking: _drop, ...rest } = payload;
    void _drop;
    return rest;
}
