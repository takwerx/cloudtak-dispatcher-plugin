// TAK-CAD mode with a DataSync feed (ops #2104):
//   1. editing an incident kept no number in the marker callsign (" Fire")
//   2. closing or deleting an incident left its marker on the feed and on field devices
// Plain node, no CloudTAK:
//   node --test plugin/test/takcad-number-close.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { numberFromCallsign, numberFromFeatures, markerCallsign } from '../lib/incident-number.ts';

const uid = 'fe0a7c86-1d2e-4f3a-9b8c-7d6e5f4a3b2c';
const other = '11111111-2222-3333-4444-555555555555';
const feat = (id: string, callsign: unknown) => ({ id, properties: { callsign } });

test('the number is the front of the marker callsign', () => {
    assert.equal(numberFromCallsign('OPS2103-FEED-001 Fire'), 'OPS2103-FEED-001');
    assert.equal(numberFromCallsign('  OPS2103-FEED-014   Structure Fire '), 'OPS2103-FEED-014');
    assert.equal(numberFromCallsign('FEED-1000 Fire'), 'FEED-1000');
    assert.equal(numberFromCallsign('-001 Fire'), '-001', 'a feed name with no letters or digits gives a bare count');
});

test('a callsign with no number gives an empty number, never the incident type', () => {
    for (const c of ['Fire', ' Fire', 'Structure Fire', 'Brush Fire 2', 'FEED-01 Fire', '', '   ', null, undefined, 42, {}]) {
        assert.equal(numberFromCallsign(c), '', String(c));
    }
});

test('the marker is found by the incident uid, and only that one', () => {
    const col = { features: [
        feat('GeoChat.x', 'UNKNOWN'),
        feat(other, 'OPS2103-FEED-001 Fire'),
        feat(uid, 'OPS2103-FEED-002 Fire'),
    ] };
    assert.equal(numberFromFeatures(col, uid), 'OPS2103-FEED-002');
    assert.equal(numberFromFeatures(col, other), 'OPS2103-FEED-001');
});

test('no marker, no uid, an unreadable answer or odd features give an empty number', () => {
    assert.equal(numberFromFeatures({ features: [feat(other, 'OPS2103-FEED-001 Fire')] }, uid), '');
    assert.equal(numberFromFeatures({ features: [feat(uid, 'OPS2103-FEED-001 Fire')] }, ''), '');
    assert.equal(numberFromFeatures({ features: [] }, uid), '');
    assert.equal(numberFromFeatures({}, uid), '');
    assert.equal(numberFromFeatures(null, uid), '');
    assert.equal(numberFromFeatures(undefined, uid), '');
    assert.equal(numberFromFeatures({ features: [null, { id: uid }, { id: uid, properties: null }, feat(uid, 7)] }, uid), '');
});

test('the callsign has the number first, and no stray space when there is none', () => {
    assert.equal(markerCallsign('OPS2103-FEED-001', 'Fire'), 'OPS2103-FEED-001 Fire');
    assert.equal(markerCallsign('', 'Fire'), 'Fire');
    assert.equal(markerCallsign('OPS2103-FEED-001', ''), 'OPS2103-FEED-001');
});

test('the marker callsign is built through markerCallsign', () => {
    const src = readFileSync(new URL('../lib/map-marker.ts', import.meta.url), 'utf8');
    assert.match(src, /callsign:\s*markerCallsign\(incident\.number,\s*incident\.name\)/);
    assert.doesNotMatch(src, /callsign:\s*`\$\{incident\.number\} \$\{incident\.name\}`/);
});

test('an edit reads the number from its marker on the feed before it resends the marker', () => {
    const src = readFileSync(new URL('../components/IncidentForm.vue', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('async function submitTakCad'));
    const read = body.indexOf('getIncidentNumber(props.activeFeed, props.uid)');
    assert.ok(read > 0, 'the edit looks the number up');
    assert.ok(read < body.indexOf('dropIncidentMarker(mapStore'), 'the lookup comes before the marker is resent');
    assert.match(body, /if \(!number && props\.uid && props\.activeFeed\)/);
});

test('closing or deleting a TAK-CAD incident takes its marker off the feed', () => {
    const src = readFileSync(new URL('../components/IncidentListView.vue', import.meta.url), 'utf8');
    const close = src.slice(src.indexOf('async function closeIncident()'), src.indexOf('async function confirmDelete()'));
    const del = src.slice(src.indexOf('async function confirmDelete()'), src.indexOf('async function addNote()'));
    assert.match(close, /await takeMarkerOffFeed\(check\.uid\)/);
    assert.match(del, /await deleteIncident\(gone\);\s*\n\s*await takeMarkerOffFeed\(gone\)/);
    const helper = src.slice(src.indexOf('async function takeMarkerOffFeed'), src.indexOf('async function closeIncident()'));
    assert.match(helper, /removeIncidentMarker\(mapStore,\s*\{ uid \}\)/);
    assert.match(helper, /catch/, 'best-effort: a failed remove must not undo the close');
    // The refused-cancel branch must not remove the marker: the incident is still active.
    const refused = close.slice(close.indexOf("isActive(check.status)"), close.indexOf('} else {'));
    assert.doesNotMatch(refused, /takeMarkerOffFeed/);
});

test('the feed log line and chat message are written when an incident is made, not on every edit', () => {
    const src = readFileSync(new URL('../components/IncidentForm.vue', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('async function submitTakCad'));
    const log = body.indexOf('postMissionCallLog(feedCad.name');
    assert.ok(log > 0);
    const guard = body.lastIndexOf('if (feedCad', log);
    assert.match(body.slice(guard, log), /if \(feedCad && !props\.uid\) \{/);
    assert.ok(body.indexOf('postFeedChat(mapStore, feedCad') > log, 'the chat is inside the same guarded block');
});

test('the lookup reads the feed marker, not the log (the log carries no incident uid on TAK Server 5.8)', () => {
    const src = readFileSync(new URL('../lib/takcad-client.ts', import.meta.url), 'utf8');
    const fn = src.slice(src.indexOf('export async function getIncidentNumber'), src.indexOf('// Post a free-text entry'));
    assert.match(fn, /\/api\/marti\/missions\/\$\{encodeURIComponent\(feed\.name\)\}/);
    assert.match(fn, /\$\{base\}\/cot/);
    assert.match(fn, /numberFromFeatures\(/);
    assert.doesNotMatch(fn, /getMissionLog|\/log/);
    assert.match(fn, /resolveIncidentNumber\(uid,/, 'a feed that can not be read must not stop the save (resolveIncidentNumber returns \'\')');
});
