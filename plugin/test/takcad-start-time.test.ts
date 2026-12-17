// TAK-CAD edit (ops #2104): the marker's `Start:` time changed to the edit time on every save.
// It must show when the incident happened (the form's time field).
// Plain node, no CloudTAK:
//   node --test plugin/test/takcad-start-time.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const form = readFileSync(new URL('../components/IncidentForm.vue', import.meta.url), 'utf8');
const body = form.slice(form.indexOf('async function submitTakCad'));

test('the marker time is the incident time, not the time of the save', () => {
    const drop = body.slice(body.indexOf('dropIncidentMarker(mapStore'));
    const call = drop.slice(0, drop.indexOf('});'));
    assert.match(call, /time:\s*incidentTime,/);
    assert.doesNotMatch(call, /time:\s*now\b/);
});

test('the incident time comes from the form time field, once, and the saved incident uses the same value', () => {
    assert.match(body, /const incidentTime = new Date\(form\.incidentTimeLocal\)\.toISOString\(\);/);
    assert.match(body, /\n\s+incidentTime,\n/, 'the TAK-CAD payload carries the same incidentTime');
    assert.equal((body.match(/new Date\(form\.incidentTimeLocal\)/g) ?? []).length, 1, 'one read of the field');
});

test('an edit loads the saved incident time into the form, so a save without a change keeps Start', () => {
    assert.match(form, /form\.incidentTimeLocal = toLocalInput\(inc\.incidentTime\);/);
});
