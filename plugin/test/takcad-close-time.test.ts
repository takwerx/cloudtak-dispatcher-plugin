// TAK-CAD Close must send the completion time (ops #2234).
// The TAK-CAD server stores `incidentCompletionTime` only when the client sends it (beta jar, test12,
// Dec 14 2026). Close sent the old value (null), so every closed incident kept an empty time.
// Plain node, no CloudTAK:
//   node --test plugin/test/takcad-close-time.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { closedIncidentBody } from '../lib/takcad-close.ts';
import { STATUS_CANCELLED } from '../lib/takcad-types.ts';
import type { IncidentRef } from '../lib/takcad-types.ts';

const read = (incident: Partial<IncidentRef>): IncidentRef => ({
    uid: 'fe0a7c86-1d2e-4f3a-9b8c-7d6e5f4a3b2c',
    incidentName: 'Structure Fire',
    incidentTime: '2026-12-14T17:00:00.000Z',
    incidentCompletionTime: null,
    status: 'ACTIVE',
    notes: [],
    ...incident,
} as IncidentRef);

const noon = new Date('2026-12-14T20:30:15.123Z');

test('Close sets the status to cancelled and the completion time to now', () => {
    const body = closedIncidentBody(read({}), noon);
    assert.equal(body.status, STATUS_CANCELLED);
    assert.equal(body.incidentCompletionTime, '2026-12-14T20:30:15.123Z');
});

test('the time has the same form as incidentTime (ISO, UTC)', () => {
    const body = closedIncidentBody(read({}), noon);
    assert.match(String(body.incidentCompletionTime), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.equal(new Date(String(body.incidentCompletionTime)).toISOString(), body.incidentCompletionTime);
});

test('every other field of the incident goes back as the server sent it', () => {
    const inc = read({ tasking: true, lastUpdateTime: '2026-12-14T18:00:00.000Z', details: 'smoke', notes: [{ uid: 'n1' } as never] });
    const body = closedIncidentBody(inc, noon);
    const rest: Record<string, unknown> = { ...body };
    const restBefore: Record<string, unknown> = { ...inc };
    for (const k of ['status', 'incidentCompletionTime']) { delete rest[k]; delete restBefore[k]; }
    assert.deepEqual(rest, restBefore);
});

test('an alpha incident with no tasking does not gain one', () => {
    const body = closedIncidentBody(read({}), noon);
    assert.equal('tasking' in body, false);
});

test('the incident that was read is not changed', () => {
    const inc = read({});
    closedIncidentBody(inc, noon);
    assert.equal(inc.status, 'ACTIVE');
    assert.equal(inc.incidentCompletionTime, null);
});

test('a close time left on the row (reopened elsewhere) is replaced by the new close', () => {
    const body = closedIncidentBody(read({ incidentCompletionTime: '2026-12-10T01:02:03.000Z' }), noon);
    assert.equal(body.incidentCompletionTime, '2026-12-14T20:30:15.123Z');
});

test('with no clock given it uses the current time', () => {
    const before = Date.now();
    const t = Date.parse(String(closedIncidentBody(read({})).incidentCompletionTime));
    assert.ok(t >= before && t <= Date.now() + 1000);
});

test('the Close button builds its body through closedIncidentBody', () => {
    const src = readFileSync(new URL('../components/IncidentListView.vue', import.meta.url), 'utf8');
    const close = src.slice(src.indexOf('async function closeIncident()'), src.indexOf('async function confirmDelete()'));
    assert.match(close, /const updated = closedIncidentBody\(detailIncident\.value\);/);
    assert.doesNotMatch(close, /status:\s*STATUS_CANCELLED/, 'no hand-made body that keeps the old time');
    assert.match(src, /import \{ closedIncidentBody \} from '..\/lib\/takcad-close\.ts';/);
});

test('the server answer still decides: an incident that stays active shows the refusal and keeps its marker', () => {
    const src = readFileSync(new URL('../components/IncidentListView.vue', import.meta.url), 'utf8');
    const close = src.slice(src.indexOf('async function closeIncident()'), src.indexOf('async function confirmDelete()'));
    assert.match(close, /const check = await getIncident\(detailIncident\.value\.uid\);\s*\n\s*if \(isActive\(check\.status\)\)/);
});
