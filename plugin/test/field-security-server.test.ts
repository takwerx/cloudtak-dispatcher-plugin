// Proof tests for input checks on the plugin server. Plain node, no CloudTAK and no database:
//   node --test plugin/test/*.test.ts
// 1. The CSV report does not let a cell run as a spreadsheet formula.
// 2. An incident's Core Event link is set once, looks like an id, and a browser cannot move it.
// 3. A unit id is capped; the free-text fields of events and incidents have a length cap.
// 4. Only an admin sees a local-address source's web address and its last error text.
// The server logic is cut out of the real file between its `// <name-pure>` markers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildCsv, csvSafe } from '../lib/report.ts';
import { detailsWithPlace } from '../lib/address-form.ts';

const src = readFileSync(new URL('../../server/plugin-dispatcher.ts', import.meta.url), 'utf8');
const cut = (name: string) => src.slice(src.indexOf(`// <${name}>`), src.indexOf(`// </${name}>`));
const asArray = src.slice(src.indexOf('function asArray'), src.indexOf('\n}\n', src.indexOf('function asArray')) + 3);
assert.ok(cut('fields-pure').includes('function nextCoreEventId'), 'could not find the fields logic in the server file');
assert.ok(cut('units-pure').includes('function assignUnitsTo'), 'could not find the units logic in the server file');

const addr = readFileSync(new URL('../../server/plugin-addressing.ts', import.meta.url), 'utf8');
const readerBlock = addr.slice(addr.indexOf('// <source-reader-pure>'), addr.indexOf('// </source-reader-pure>'));
assert.ok(readerBlock.includes('function sourceForReader'), 'could not find the source reader logic in the addressing file');

const dir = mkdtempSync(join(tmpdir(), 'fields-'));
const file = join(dir, 'server.ts');
writeFileSync(file, `
export class Err extends Error { status: number; constructor(status: number, _x: unknown, message: string) { super(message); this.status = status; } }
${asArray}
${cut('fields-pure')}
${cut('units-pure')}
export { nextCoreEventId, nextDetails, assignUnitsTo, UNIT_UID_MAX, DETAILS_FIELD_MAX };
`);
const m = await import(pathToFileURL(file).href);
const file2 = join(dir, 'reader.ts');
writeFileSync(file2, `${readerBlock}\nexport { sourceForReader };\n`);
const r = await import(pathToFileURL(file2).href);

const refuses = (fn: () => unknown, re: RegExp) =>
    assert.throws(fn, (e: { status?: number; message?: string }) => e.status === 400 && re.test(e.message ?? ''));

// ── 1. CSV ──────────────────────────────────────────────────────────────────────

test('a cell that starts like a formula is made plain text', () => {
    for (const bad of ['=HYPERLINK("http://x","y")', '+cmd|calc', '-2+3+cmd', '@SUM(A1)', '\tTAB', '\rCR', '=1+1']) {
        assert.equal(csvSafe(bad), `'${bad}`, bad);
    }
});

test('phone numbers, plain numbers and ordinary text are left as they are', () => {
    for (const ok of ['+1 (555) 123-4567', '555-0199', '-122.4194', '37.77', '', 'E12', 'Smoke = fire', 'a=b', '26-001']) {
        assert.equal(csvSafe(ok), ok, ok);
    }
});

test('the CSV applies it to every cell that holds typed text', () => {
    const inc = {
        number: '26-001', report_number: '=A1', caller_name: '@x', caller_phone: '+1 555 0100', callers: [], type: '-bad',
        status: 'closed', created_at: '2026-11-02T07:00:00.000Z', closed_at: null, disposition: null, disposition_note: '=B2',
        address: '+evil', lat: 37.77, lon: -122.41, dispatcher: '=D', assigned: [{ uid: 'u', callsign: '=HYPERLINK("x")', status: 'assigned' }],
        details: '=SUM(1)', notes: [],
    };
    const row = buildCsv([inc as never]).split('\r\n')[1];
    assert.match(row, /"'=A1"/);
    assert.match(row, /"'@x","\+1 555 0100"/);
    assert.match(row, /"'-bad"/);
    assert.match(row, /"'=B2"/);
    assert.match(row, /"'\+evil"/);
    assert.match(row, /"'=D"/);
    assert.match(row, /"'=HYPERLINK\(""x""\)/);
    assert.match(row, /"'=SUM\(1\)"/);
    assert.match(row, /"37\.77","-122\.41"/);
});

// ── 2. Core Event link ──────────────────────────────────────────────────────────

test('the Core Event link is set once, from an id', () => {
    assert.equal(m.nextCoreEventId(null, '3f2b8c1e-aaaa-bbbb-cccc-1234567890ab'), '3f2b8c1e-aaaa-bbbb-cccc-1234567890ab');
    assert.equal(m.nextCoreEventId(null, '  abc_123  '), 'abc_123');
});

test('a link already set cannot be changed or cleared from the browser', () => {
    assert.equal(m.nextCoreEventId('mine', 'someone-elses-event'), 'mine');
    assert.equal(m.nextCoreEventId('mine', ''), 'mine');
    assert.equal(m.nextCoreEventId('mine', undefined), 'mine');
    assert.equal(m.nextCoreEventId('mine', 'mine'), 'mine');
});

test('nothing sent leaves an empty link empty; text that is not an id is refused', () => {
    assert.equal(m.nextCoreEventId(null, undefined), null);
    assert.equal(m.nextCoreEventId(null, ''), null);
    refuses(() => m.nextCoreEventId(null, '../../api/x'), /not a Core Event id/);
    refuses(() => m.nextCoreEventId(null, 'a b'), /not a Core Event id/);
    refuses(() => m.nextCoreEventId(null, 'x'.repeat(65)), /not a Core Event id/);
});

// CloudTAK 14.13.0 can delete a closed Event after its retention days, and the saved id then points at
// nothing (ops #1961). The browser that finds out sends the new id and names the id it found gone.
test('a link CloudTAK lost is replaced when the browser names the saved id as the gone one', () => {
    assert.equal(m.nextCoreEventId('dead-1', 'new-1', 'dead-1'), 'new-1');
    assert.equal(m.nextCoreEventId('dead-1', '  new_2  ', ' dead-1 '), 'new_2');
});

test('a replace that does not name the saved id is not taken (a second dispatcher, or a guess)', () => {
    // two dispatchers found it gone: the first save won, the second names the old id and keeps the saved one
    assert.equal(m.nextCoreEventId('new-1', 'new-2', 'dead-1'), 'new-1');
    // no replace named, or a different id named
    assert.equal(m.nextCoreEventId('dead-1', 'new-1', undefined), 'dead-1');
    assert.equal(m.nextCoreEventId('dead-1', 'new-1', ''), 'dead-1');
    assert.equal(m.nextCoreEventId('dead-1', 'new-1', 'someone-elses'), 'dead-1');
    // the replace flag alone sets nothing and clears nothing
    assert.equal(m.nextCoreEventId('dead-1', '', 'dead-1'), 'dead-1');
    assert.equal(m.nextCoreEventId('dead-1', undefined, 'dead-1'), 'dead-1');
    assert.equal(m.nextCoreEventId('dead-1', 'dead-1', 'dead-1'), 'dead-1');
    // a replace on an incident with no link is the normal first save
    assert.equal(m.nextCoreEventId(null, 'new-1', 'dead-1'), 'new-1');
});

test('a replacement that is not an id is refused', () => {
    refuses(() => m.nextCoreEventId('dead-1', '../../api/x', 'dead-1'), /not a Core Event id/);
    refuses(() => m.nextCoreEventId('dead-1', 'a b', 'dead-1'), /not a Core Event id/);
    refuses(() => m.nextCoreEventId('dead-1', 'x'.repeat(65), 'dead-1'), /not a Core Event id/);
});

// ── 3. Caps ─────────────────────────────────────────────────────────────────────

test('a unit id over the cap is refused, one at the cap is kept', () => {
    refuses(() => m.assignUnitsTo([], [{ uid: 'u'.repeat(m.UNIT_UID_MAX + 1), callsign: 'E1' }], '2026-01-01T00:00:00.000Z'), /Unit id is too long/);
    const { list } = m.assignUnitsTo([], [{ uid: 'u'.repeat(m.UNIT_UID_MAX), callsign: 'E1' }], '2026-01-01T00:00:00.000Z');
    assert.equal(list.length, 1);
});

test('the event and incident routes cap their text fields and check the feed', () => {
    for (const line of [
        "name: Type.String({ maxLength: EVENT_NAME_MAX })",
        "feed_name: Type.Optional(Type.String({ maxLength: FEED_NAME_MAX }))",
        "feed_guid: Type.Optional(Type.String({ maxLength: FEED_GUID_MAX }))",
        "address: Type.Optional(Type.String({ maxLength: ADDRESS_FIELD_MAX }))",
        "details: Type.Optional(Type.String({ maxLength: DETAILS_FIELD_MAX }))",
        "dispatcher: Type.Optional(Type.String({ maxLength: DISPATCHER_FIELD_MAX }))",
    ]) assert.ok(src.includes(line), `missing: ${line}`);
    assert.equal(src.split('maxLength: ADDRESS_FIELD_MAX').length - 1, 2, 'both incident routes cap the address');
    assert.equal(src.split('maxLength: DETAILS_FIELD_MAX').length - 1, 1, 'the create route caps the details in its schema');
    assert.ok(src.includes('details: nextDetails(cur.details, b.details)'), 'the patch route checks the details against the saved value');
    assert.ok(src.includes("No access to that DataSync feed"), 'create event checks the feed');
    for (const f of ['plugin-addressing.ts', 'plugin-takcad.ts']) {
        const text = readFileSync(new URL(`../../server/${f}`, import.meta.url), 'utf8');
        assert.ok(text.includes('q: Type.String({ maxLength: 200 })'), `${f}: the search text is capped`);
    }
    assert.ok(src.includes('nextCoreEventId(cur.core_event_id, b.core_event_id, b.replace_core_event_id)'), 'the patch route uses nextCoreEventId');
    assert.ok(src.includes('replace_core_event_id: Type.Optional(Type.String({ maxLength: 200 }))'), 'the patch route takes the id that CloudTAK lost');
});

// ── 4. Local address sources ────────────────────────────────────────────────────

const SRC = { id: 's1', name: 'County points', mode: 'url', url: 'https://gis.example.org/q?token=SECRET', status: 'failed',
    last_error: 'fetch https://gis.example.org/q?token=SECRET failed: 500', record_count: 10 };

test('a dispatcher who is not an admin gets no web address and no error text of a source', () => {
    const out = r.sourceForReader(SRC, false);
    assert.equal(out.url, null);
    assert.equal(out.last_error, 'The last refresh failed');
    assert.ok(!JSON.stringify(out).includes('SECRET'));
    assert.equal(out.name, 'County points');
    assert.equal(out.status, 'failed');
    assert.equal(out.record_count, 10);
});

test('an admin still gets the whole source; a source with no error stays clean', () => {
    assert.deepEqual(r.sourceForReader(SRC, true), SRC);
    assert.equal(r.sourceForReader({ ...SRC, last_error: null }, false).last_error, null);
});

test('the sources route uses it', () => {
    assert.ok(addr.includes('(await sources(config)).map(r => sourceForReader(r, admin))'));
});

test('details: the saved text is never refused, a new text is capped at 20000', () => {
    assert.equal(m.DETAILS_FIELD_MAX, 20000);
    const saved = 'x'.repeat(6000);
    // the relocate button sends the saved text back with a place added: under the cap, accepted
    assert.equal(m.nextDetails(saved, saved + ' | at Main St'), saved + ' | at Main St');
    // the same text again (an older build sends it with every edit), even when it is longer than the cap
    const huge = 'y'.repeat(m.DETAILS_FIELD_MAX + 5000);
    assert.equal(m.nextDetails(huge, huge), huge);
    // a text that changes and is over the cap is refused
    refuses(() => m.nextDetails(saved, 'z'.repeat(m.DETAILS_FIELD_MAX + 1)), /too long/);
    refuses(() => m.nextDetails(huge, huge + 'more'), /too long/);
    // exactly at the cap is kept; not sent keeps the saved text; an empty text clears it
    assert.equal(m.nextDetails(null, 'z'.repeat(m.DETAILS_FIELD_MAX)).length, m.DETAILS_FIELD_MAX);
    assert.equal(m.nextDetails(saved, undefined), saved);
    assert.equal(m.nextDetails(saved, ''), '');
    assert.equal(m.nextDetails(null, undefined), null);
});

test('details: the relocate button (place on the first line) is accepted at any saved length, with the line capped', () => {
    // exactly what the button sends: detailsWithPlace(saved, place)
    for (const saved of ['x'.repeat(6000), 'y'.repeat(19990), 'z'.repeat(25000), 'Common Place Name: Old Place\n' + 'w'.repeat(30000), '']) {
        const sent = detailsWithPlace(saved, 'Probe Library');
        assert.equal(m.nextDetails(saved, sent), sent, `saved length ${saved.length}`);
        // choosing a place that is not a place takes the line off again
        assert.equal(m.nextDetails(sent, detailsWithPlace(sent, null)), detailsWithPlace(sent, null));
    }
    // the line itself is capped, and a place line is not a way to add other text
    refuses(() => m.nextDetails('z'.repeat(25000), detailsWithPlace('z'.repeat(25000), 'p'.repeat(500))), /too long/);
    refuses(() => m.nextDetails('z'.repeat(25000), detailsWithPlace('z'.repeat(25000), 'Library') + 'extra'), /too long/);
    // a changed text over the cap that is not a place change is still refused
    refuses(() => m.nextDetails('z'.repeat(25000), 'a different text ' + 'z'.repeat(25000)), /too long/);
});
