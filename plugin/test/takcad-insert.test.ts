// TAK-CAD beta (2026-12): insertIncident returns a new server uid in `result` and ignores the client uid.
// It also refuses an incident with no `tasking` (NullPointerException). Proved on test12, 2026-12-08.
// The alpha is the opposite: it refuses the unknown field `tasking` on insert and update (ops #1987).
// Plain node, no CloudTAK:
//   node --test plugin/test/takcad-insert.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { savedIncidentUid, refusesTasking, insertWithTasking, withUpdateTasking } from '../lib/takcad-insert.ts';
import type { IncidentRef, ResponseMessage } from '../lib/takcad-types.ts';

const sent = '11111111-2222-3333-4444-555555555555';
const server = 'fe0a7c86-1d2e-4f3a-9b8c-7d6e5f4a3b2c';

test('beta: the uid the server returns is the saved uid', () => {
    assert.equal(savedIncidentUid({ result: server }, sent), server);
    assert.equal(savedIncidentUid({ result: ` ${server.toUpperCase()} ` }, sent), server.toUpperCase());
});

test('alpha: no uid in result keeps the uid that was sent', () => {
    for (const result of [null, '', 'Incident inserted', 'true', undefined as unknown as null]) {
        assert.equal(savedIncidentUid({ result }, sent), sent);
    }
    assert.equal(savedIncidentUid(null, sent), sent);
});

test('the form saves under the returned uid and routes tasking through the helpers', () => {
    const src = readFileSync(new URL('../components/IncidentForm.vue', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('async function submitTakCad'));
    assert.doesNotMatch(body, /tasking:\s*existing\?\.tasking\s*\?\?\s*false/, 'tasking must not be sent unconditionally');
    assert.match(body, /insertWithTasking\(insertIncident,\s*payload\)/);
    assert.match(body, /updateIncident\(withUpdateTasking\(payload,\s*existing\)\)/);
    assert.match(body, /savedIncidentUid\(resp,\s*uid\)/);
    const after = body.slice(body.indexOf('savedIncidentUid(resp'));
    assert.doesNotMatch(after, /\buid,\s*\n\s*number,/, 'marker must use the saved uid');
    assert.match(after, /emit\('saved', savedUid\)/);
});

// ── tasking: alpha refuses it, beta needs it (ops #1987) ─────────────────────────────────────────
const ALPHA_ERR = 'Unrecognized field "tasking" (class tak.server.plugins.dto.Incident), not marked as ignorable (17 known properties: notes, details, dispatcher)';
const base = { uid: sent, incidentName: 'Fire', status: 'ACTIVE' } as unknown as IncidentRef;
const ok = (result: string | null = null): ResponseMessage => ({ success: true, result, warnings: [], errors: [] });

// A fake server. `takes` = does its Incident DTO know `tasking`; `needs` = does insert fail without it.
function fakeServer(takes: boolean, needs: boolean, how: 'errors' | 'throw' = 'errors') {
    const seen: IncidentRef[] = [];
    const insert = async (i: IncidentRef): Promise<ResponseMessage> => {
        seen.push(i);
        if ('tasking' in i && !takes) {
            if (how === 'throw') throw new Error(ALPHA_ERR);
            return { success: false, result: null, warnings: [], errors: [ALPHA_ERR] };
        }
        if (!('tasking' in i) && needs) throw new Error('java.lang.NullPointerException');
        return ok(takes ? server : null);
    };
    return { insert, seen };
}

test('refusesTasking recognises the alpha answer in every shape and nothing else', () => {
    assert.ok(refusesTasking(ALPHA_ERR));
    assert.ok(refusesTasking(new Error(ALPHA_ERR)));
    assert.ok(refusesTasking({ message: ALPHA_ERR }));
    assert.ok(refusesTasking({ success: false, errors: ['x', ALPHA_ERR] }));
    assert.ok(refusesTasking(`{"message":"Unrecognized field \\"tasking\\" (class tak.server.plugins.dto.Incident)"}`));
    for (const other of [null, undefined, '', 'NullPointerException', 'Unrecognized field "notes"', new Error('boom'), { errors: [] }, { success: true }]) {
        assert.equal(refusesTasking(other), false, String(other));
    }
});

for (const how of ['errors', 'throw'] as const) {
    test(`alpha insert (refusal as ${how}): sent with tasking, then again without it, and it saves`, async () => {
        const s = fakeServer(false, false, how);
        const resp = await insertWithTasking(s.insert, base);
        assert.equal(resp.success, true);
        assert.equal(s.seen.length, 2);
        assert.equal('tasking' in s.seen[0]!, true);
        assert.equal('tasking' in s.seen[1]!, false);
        assert.equal(savedIncidentUid(resp, sent), sent);
    });
}

test('beta insert: tasking is sent on the first try, no second call, saved under the server uid', async () => {
    const s = fakeServer(true, true);
    const resp = await insertWithTasking(s.insert, base);
    assert.equal(s.seen.length, 1);
    assert.equal(s.seen[0]!.tasking, false);
    assert.equal(savedIncidentUid(resp, sent), server);
});

test('insert keeps a tasking value the caller set', async () => {
    const s = fakeServer(true, true);
    await insertWithTasking(s.insert, { ...base, tasking: true });
    assert.equal(s.seen[0]!.tasking, true);
});

test('insert: any other failure is not retried', async () => {
    let calls = 0;
    await assert.rejects(insertWithTasking(async () => { calls++; throw new Error('503 Service Unavailable'); }, base), /503/);
    assert.equal(calls, 1);
    calls = 0;
    const resp = await insertWithTasking(async () => { calls++; return { success: false, result: null, warnings: [], errors: ['bad type'] }; }, base);
    assert.equal(resp.success, false);
    assert.equal(calls, 1);
});

test('insert: a refusal that survives the retry is returned or thrown, not looped', async () => {
    let calls = 0;
    const always = async (): Promise<ResponseMessage> => { calls++; return { success: false, result: null, warnings: [], errors: [ALPHA_ERR] }; };
    const resp = await insertWithTasking(always, base);
    assert.equal(resp.success, false);
    assert.equal(calls, 2);
});

test('update on the alpha: the incident it returned has no tasking, so none is sent', () => {
    const existing = { uid: sent, incidentName: 'Fire', status: 'ACTIVE' } as unknown as IncidentRef;
    const out = withUpdateTasking({ ...existing, details: 'new text' } as IncidentRef, existing);
    assert.equal('tasking' in out, false);
    assert.equal(out.details, 'new text');
    assert.equal('tasking' in withUpdateTasking(base, null), false);
});

test('update on the beta: the incident it returned has tasking, so it is kept (null becomes false)', () => {
    assert.equal(withUpdateTasking({ ...base, tasking: true }, { ...base, tasking: true }).tasking, true);
    assert.equal(withUpdateTasking({ ...base, tasking: false }, { ...base, tasking: false }).tasking, false);
    assert.equal(withUpdateTasking(base, { ...base, tasking: null as unknown as boolean }).tasking, false);
});
