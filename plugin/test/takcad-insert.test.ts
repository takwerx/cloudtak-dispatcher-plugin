// TAK-CAD beta (2026-12): insertIncident returns a new server uid in `result` and ignores the client uid.
// It also refuses an incident with no `tasking` (NullPointerException). Proved on test12, 2026-12-08.
// Plain node, no CloudTAK:
//   node --test plugin/test/takcad-insert.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { savedIncidentUid } from '../lib/takcad-insert.ts';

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

test('the form saves under the returned uid and always sends tasking', () => {
    const src = readFileSync(new URL('../components/IncidentForm.vue', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('async function submitTakCad'));
    assert.match(body, /tasking:\s*existing\?\.tasking\s*\?\?\s*false/);
    assert.match(body, /savedIncidentUid\(resp,\s*uid\)/);
    const after = body.slice(body.indexOf('savedIncidentUid(resp'));
    assert.doesNotMatch(after, /\buid,\s*\n\s*number,/, 'marker must use the saved uid');
    assert.match(after, /emit\('saved', savedUid\)/);
});
