// An incident edited on 1.8.5 lost its number on the feed marker (callsign ' Fire'); an edit on 1.8.6 must
// put it back (ops #2121). The number still sits on the earlier marker versions in the feed's change history
// (`/api/marti/missions/NAME/changes?squashed=false`, list in `data`).
// Plain node, no CloudTAK:
//   node --test plugin/test/takcad-number-history.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { numberFromChanges, resolveIncidentNumber } from '../lib/incident-number.ts';

const uid = '9b919519-0000-4000-8000-000000000001';
const other = '11111111-2222-3333-4444-555555555555';
const add = (contentUid: string, callsign: unknown, timestamp: string, type = 'ADD_CONTENT') =>
    ({ type, contentUid, timestamp, details: { callsign } });

// What box U returned for an incident created on 1.8.4/1.8.5 and then edited twice on 1.8.5.
const history185 = {
    data: [
        add(uid, ' Fire', '2026-12-15T10:05:00.000Z'),
        add(other, 'OPS2104-FEED-002 Medical', '2026-12-15T10:03:00.000Z'),
        add(uid, 'OPS2104-FEED-001 Fire', '2026-12-15T10:01:00.000Z'),
        add(uid, 'Fire', '2026-12-15T10:09:00.000Z'),
    ],
};

test('the number comes back from the oldest marker version of the incident', () => {
    assert.equal(numberFromChanges(history185, uid), 'OPS2104-FEED-001');
});

test('only versions of this incident count', () => {
    assert.equal(numberFromChanges(history185, other), 'OPS2104-FEED-002');
    assert.equal(numberFromChanges(history185, 'no-such-uid'), '');
});

test('removed content and other entry types are ignored', () => {
    const resp = { data: [
        add(uid, 'OPS2104-FEED-007 Fire', '2026-12-15T10:00:00.000Z', 'REMOVE_CONTENT'),
        add(uid, 'OPS2104-FEED-009 Fire', '2026-12-15T10:00:00.000Z', 'ADD_CHAT'),
        add(uid, ' Fire', '2026-12-15T10:02:00.000Z'),
    ] };
    assert.equal(numberFromChanges(resp, uid), '');
});

test('odd or empty input gives no number', () => {
    for (const bad of [null, undefined, {}, { data: null }, { data: 'x' }, { data: [null, 3, {}] }]) {
        assert.equal(numberFromChanges(bad as never, uid), '');
    }
    assert.equal(numberFromChanges(history185, ''), '');
});

test('an entry with no timestamp does not beat one with a timestamp', () => {
    const resp = { data: [
        { type: 'ADD_CONTENT', contentUid: uid, details: { callsign: 'FEED-009 Fire' } },
        add(uid, 'FEED-001 Fire', '2026-12-15T10:01:00.000Z'),
    ] };
    assert.equal(numberFromChanges(resp, uid), 'FEED-001');
});

test('an edit restores the number from the history when the marker has none', async () => {
    let historyRead = 0;
    const n = await resolveIncidentNumber(uid, {
        marker: async () => '',
        history: async () => { historyRead++; return numberFromChanges(history185, uid); },
    });
    assert.equal(n, 'OPS2104-FEED-001');
    assert.equal(historyRead, 1);
});

test('a marker that has the number is used and the history is not read', async () => {
    const n = await resolveIncidentNumber(uid, {
        marker: async () => 'OPS2104-FEED-003',
        history: async () => { throw new Error('must not be read'); },
    });
    assert.equal(n, 'OPS2104-FEED-003');
});

test('a reader that fails never stops the save', async () => {
    const boom = async () => { throw new Error('feed down'); };
    assert.equal(await resolveIncidentNumber(uid, { marker: boom, history: boom }), '');
    assert.equal(await resolveIncidentNumber(uid, { marker: boom, history: async () => 'FEED-004' }), 'FEED-004');
    assert.equal(await resolveIncidentNumber('', { marker: async () => 'X-001', history: async () => 'X-002' }), '');
});

test('the client reads the unsquashed change history as the fallback', () => {
    const src = readFileSync(new URL('../lib/takcad-client.ts', import.meta.url), 'utf8');
    const fn = src.slice(src.indexOf('export async function getIncidentNumber'), src.indexOf('// Post a free-text entry'));
    assert.match(fn, /\$\{base\}\/changes\?squashed=false/, 'the squashed view drops the numbered version');
    assert.match(fn, /numberFromChanges\(/);
    assert.doesNotMatch(fn, /getMissionLog|\/log/);
});
