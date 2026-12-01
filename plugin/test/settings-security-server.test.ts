// Proof tests for three security fixes. Plain node, no CloudTAK and no database:
//   node --test plugin/test/*.test.ts
// 1. The settings PUT stores only known keys, each checked; the address settings are not written there.
// 2. The whole notes list an older plugin build sends can only add notes, never replace the log.
// 3. The report and the quick reference take only our own PNG as the logo, and escape what they print.
// The server logic sits between `// <settings-pure>` and `// <notes-pure>` markers in
// server/plugin-dispatcher.ts. This test cuts those blocks out of the real file and runs them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildReportHtml, buildStats } from '../lib/report.ts';
import { buildQuickReferenceHtml } from '../lib/quick-reference.ts';
import type { DispatcherEvent, AgencySettings } from '../lib/events-client.ts';

const src = readFileSync(new URL('../../server/plugin-dispatcher.ts', import.meta.url), 'utf8');
const cut = (name: string) => src.slice(src.indexOf(`// <${name}>`), src.indexOf(`// </${name}>`));
assert.ok(cut('settings-pure').includes('function normOpenSetting'), 'could not find the settings logic in the server file');
assert.ok(cut('notes-pure').includes('function withLegacyNotes'), 'could not find the notes logic in the server file');

const dir = mkdtempSync(join(tmpdir(), 'sec-'));
const file = join(dir, 'server.ts');
writeFileSync(file, `
export class Err extends Error { status: number; constructor(status: number, _x: unknown, message: string) { super(message); this.status = status; } }
${cut('settings-pure')}
${cut('notes-pure')}
export { normAgency, normOpenSetting, AGENCY_TEXT_MAX, AGENCY_LOGO, withLegacyNotes, readableNotes, NOTE_TEXT_MAX, NOTES_MAX };
`);
const m = await import(pathToFileURL(file).href);

const refuses = (fn: () => unknown, re: RegExp) =>
    assert.throws(fn, (e: { status?: number; message?: string }) => e.status === 400 && re.test(e.message ?? ''));

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const NOW = '2026-01-02T03:04:05.000Z';

// ── 1. Settings ─────────────────────────────────────────────────────────────────

test('the report header is stored as trimmed text and our own PNG, or no logo', () => {
    assert.deepEqual(m.normAgency({ name: '  County Comms ', id: ' 12345 ', logo: PNG }), { name: 'County Comms', id: '12345', logo: PNG });
    assert.deepEqual(m.normAgency({ name: 'County Comms', id: '', logo: null }), { name: 'County Comms', id: '', logo: null });
    assert.deepEqual(m.normAgency({}), { name: '', id: '', logo: null });
    // Anything else sent along is not stored.
    assert.deepEqual(m.normAgency({ name: 'A', id: 'B', logo: null, extra: 'x'.repeat(1000) }), { name: 'A', id: 'B', logo: null });
    assert.equal(m.normAgency({ name: 'x'.repeat(m.AGENCY_TEXT_MAX) }).name.length, m.AGENCY_TEXT_MAX);
});

test('a header that is not that shape is refused in plain words', () => {
    for (const v of [undefined, null, 'County Comms', 7, true, [], [{ name: 'A' }]]) refuses(() => m.normAgency(v), /agency must be/);
    refuses(() => m.normAgency({ name: 7 }), /Agency name must be text/);
    refuses(() => m.normAgency({ name: 'A', id: { a: 1 } }), /Agency ID must be text/);
    refuses(() => m.normAgency({ name: 'x'.repeat(m.AGENCY_TEXT_MAX + 1) }), /Agency name is too long \(200 characters max\)/);
    refuses(() => m.normAgency({ id: 'x'.repeat(m.AGENCY_TEXT_MAX + 1) }), /Agency ID is too long/);
});

test('a logo that is not our own PNG is refused', () => {
    for (const logo of [
        `${PNG}' onerror='alert(1)`,
        'data:image/svg+xml;base64,PHN2Zz4=',
        'data:image/png;base64,',
        'data:image/png;base64,ab cd',
        'data:text/html;base64,PGI+',
        'https://example.com/logo.png',
        '',
        7,
        { src: PNG },
    ]) refuses(() => m.normAgency({ name: 'A', id: 'B', logo }), /logo must be a picture/);
});

test('a dispatcher may write the two open keys and no other', () => {
    assert.equal(m.normOpenSetting('caller_on_markers', true), true);
    assert.equal(m.normOpenSetting('caller_on_markers', false), false);
    for (const v of ['on', 1, null, undefined, {}]) refuses(() => m.normOpenSetting('caller_on_markers', v), /caller_on_markers must be true or false/);
    assert.deepEqual(m.normOpenSetting('agency', { name: 'A', id: 'B', logo: null }), { name: 'A', id: 'B', logo: null });
    refuses(() => m.normOpenSetting('agency', 'A'), /agency must be/);
    for (const k of ['', 'junk', 'Agency', 'agency ', '__proto__', 'x'.repeat(500)]) refuses(() => m.normOpenSetting(k, 'anything'), /^Unknown setting$/);
});

test('the address settings are not written through this route, by anyone', () => {
    refuses(() => m.normOpenSetting('local_addressing', { enabled: false }), /Address settings are changed in Dispatcher Settings/);
    // It is the key the address route owns.
    const addressing = readFileSync(new URL('../../server/plugin-addressing.ts', import.meta.url), 'utf8');
    assert.match(addressing, /export const ADDRESS_SETTINGS_KEY = 'local_addressing';/);
});

test('the route checks every key that is not admin-only, before it stores anything', () => {
    const route = src.slice(src.indexOf("schema.put('/dispatcher/settings/:key'"), src.indexOf('// ── Events ──'));
    assert.match(route, /\} else \{[^}]*value = normOpenSetting\(req\.params\.key, value\);\s*\}/);
    assert.ok(route.indexOf('normOpenSetting(') < route.indexOf('INSERT INTO dispatcher_settings'));
});

test('every key the settings pages write is either admin-only or one of the two open keys', () => {
    const written = new Set<string>();
    for (const f of ['DispatcherSettings.vue', 'IncidentTypesSettings.vue']) {
        const vue = readFileSync(new URL(`../components/${f}`, import.meta.url), 'utf8');
        for (const hit of vue.matchAll(/putDispatcherSetting\(([^,]+),/g)) written.add(hit[1]);
    }
    assert.deepEqual([...written].sort(), [
        "'agency'", "'caller_on_markers'", "'cjis_reminder_enabled'", "'cjis_reminder_text'", "'closed_marker_minutes'",
        'ALLOWED_GROUPS_SETTING', 'INCIDENT_TYPES_ONLY_SETTING', 'INCIDENT_TYPES_SETTING', 'OPERATOR_SETTING',
    ].sort());
});

test('Dispatcher Settings makes the logo the check accepts', () => {
    const vue = readFileSync(new URL('../components/DispatcherSettings.vue', import.meta.url), 'utf8');
    assert.match(vue, /agency\.logo = canvas\.toDataURL\('image\/png'\);/);
    assert.equal(String(m.AGENCY_LOGO), String(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/));
});

// ── 2. The whole notes list from an older plugin build ──────────────────────────

const STORED = [
    { text: 'first', time: '2026-01-01T10:00:00.000Z', by: '2308' },
    { text: 'E6: Assigned → En Route', time: '2026-01-01T10:05:00.000Z' },
    { text: 'Closed: Fire out', time: '2026-01-01T10:30:00.000Z' },
];

test('an empty or shorter list removes nothing', () => {
    assert.deepEqual(m.withLegacyNotes(STORED, [], NOW), STORED);
    assert.deepEqual(m.withLegacyNotes(STORED, [STORED[1]], NOW), STORED);
    assert.equal(STORED.length, 3);
});

test('entries that are not a note with text are ignored', () => {
    assert.deepEqual(m.withLegacyNotes(STORED, [null, undefined, 7, 'note', [], {}, { text: 7 }, { text: '   ' }, { time: NOW }], NOW), STORED);
});

test('a new entry goes after the stored notes, once, as text and time only', () => {
    const added = { text: '  caller called back  ', time: '2026-01-01T10:09:00.000Z', by: '9999', extra: 'x' };
    assert.deepEqual(m.withLegacyNotes(STORED, [...STORED, added, added], NOW),
        [...STORED, { text: 'caller called back', time: '2026-01-01T10:09:00.000Z' }]);
    // What the current plugin sends: the stored notes and one new.
    const once = m.withLegacyNotes(STORED, [...STORED, { text: 'second', time: NOW }], NOW);
    assert.equal(once.length, 4);
    // Sending the list that came back adds nothing more.
    assert.deepEqual(m.withLegacyNotes(once, once, NOW), once);
});

test('a time that is not a date is replaced with the server time', () => {
    for (const time of [undefined, null, 7, '', 'yesterday', `2026-01-01T10:09:00.000Z${' '.repeat(40)}`]) {
        assert.deepEqual(m.withLegacyNotes([], [{ text: 'n', time }], NOW), [{ text: 'n', time: NOW }]);
    }
});

test('a stored note cannot be changed: a changed copy is at most one more note', () => {
    const forged = { ...STORED[0], by: '0001' };
    assert.deepEqual(m.withLegacyNotes(STORED, [forged, STORED[1], STORED[2]], NOW), STORED);
    const reworded = { ...STORED[0], text: 'first, reworded' };
    const out = m.withLegacyNotes(STORED, [reworded, STORED[1], STORED[2]], NOW);
    assert.deepEqual(out.slice(0, 3), STORED);
    assert.deepEqual(out.slice(3), [{ text: 'first, reworded', time: STORED[0].time }]);
});

test('a new entry over the length limit is refused; a long note already stored may come back', () => {
    const atLimit = 'x'.repeat(m.NOTE_TEXT_MAX);
    assert.equal(m.withLegacyNotes([], [{ text: atLimit, time: NOW }], NOW).length, 1);
    refuses(() => m.withLegacyNotes([], [{ text: atLimit + 'y', time: NOW }], NOW), /too long \(2000 characters max\)/);
    const old = [{ text: atLimit + 'y', time: 't1' }];
    assert.deepEqual(m.withLegacyNotes(old, old, NOW), old);
});

test('the list cannot take the incident past the most notes it can keep', () => {
    const full = Array.from({ length: m.NOTES_MAX }, (_, i) => ({ text: `n${i}`, time: 't' }));
    assert.deepEqual(m.withLegacyNotes(full, full, NOW), full);
    refuses(() => m.withLegacyNotes(full, [...full, { text: 'one more', time: NOW }], NOW), /most notes it can keep \(500\)/);
});

test('the PATCH adds to the notes of the row it has locked, so only the added ones are stamped', () => {
    assert.match(src, /notes: withAddedNote\(withLegacyNotes\(asArray\(cur\.notes\), b\.notes \?\? \[\], now\), b\.note_add, now\),/);
    assert.ok(!/b\.notes \?\? asArray\(cur\.notes\)/.test(src), 'the sent list must not replace the stored notes');
    // The stored notes come first and unchanged, so the count stampNewNotes skips is still right.
    const out = m.withLegacyNotes(STORED, [{ text: 'new', time: NOW }], NOW);
    assert.deepEqual(out.slice(0, STORED.length), STORED);
    assert.match(src, /if \(numbersOn\) next\.notes = stampNewNotes\(asArray\(cur\.notes\)\.length, next\.notes, operator\);/);
});

test('the current plugin sends the stored notes plus one new, and that still works', () => {
    const actions = readFileSync(new URL('../lib/incident-actions.ts', import.meta.url), 'utf8');
    assert.match(actions, /patchIncident\(inc\.id, \{ notes: \[\.\.\.notes, \{ text, time: new Date\(\)\.toISOString\(\) \}\] \}\)/);
});

test('a bad stored row does not reach the boards', () => {
    const good = [{ text: 'first', time: 't1' }, { text: '', time: 't2', by: '2308' }];
    assert.deepEqual(m.readableNotes([null, good[0], 7, 'note', {}, { text: 7 }, [], good[1]]), good);
    assert.match(src, /notes: readableNotes\(asArray\(row\.notes\)\),/);
});

// ── 3. The report and the quick reference ───────────────────────────────────────

const EVENT = { id: 'e1', name: 'Drill', prefix: 'DR', feed_name: 'Drill feed', delivery: 'datasync' } as unknown as DispatcherEvent;
const RANGE = { start: new Date('2026-01-01T00:00:00Z'), end: new Date('2026-01-02T00:00:00Z') };
const report = (agency: unknown) =>
    buildReportHtml(EVENT, [], buildStats([], RANGE), [], RANGE, 'Dispatcher', agency as AgencySettings);

test('the report shows our own PNG as the logo', () => {
    assert.ok(report({ name: 'County Comms', id: '12345', logo: PNG }).includes(`<img class='logo' src='${PNG}' alt='Agency logo'>`));
    assert.ok(!report({ name: 'County Comms', id: '12345', logo: null }).includes("<img class='logo'"));
});

test('a logo that is not our own PNG is left out, so nothing can be added to the tag', () => {
    for (const logo of [`${PNG}' onerror='alert(1)`, "data:image/png;base64,' onerror='alert(1)", 'data:image/svg+xml;base64,PHN2Zz4=']) {
        const html = report({ name: 'A', id: 'B', logo });
        assert.ok(!html.includes('onerror'), logo);
        assert.ok(!html.includes("<img class='logo'"), logo);
    }
});

test('a quote in the header text stays text', () => {
    const html = report({ name: "O'Brien <b>County</b>", id: "' onclick='x", logo: null });
    assert.ok(html.includes("<div class='agency'>O&#39;Brien &lt;b&gt;County&lt;/b&gt;</div>"));
    assert.ok(html.includes('Agency ID: &#39; onclick=&#39;x<br>'));
});

test('settings that are not text do not stop the report', () => {
    for (const agency of [{ name: 7, id: { a: 1 }, logo: 42 }, { name: null, id: [], logo: {} }, { logo: true }, null, undefined]) {
        const html = report(agency);
        assert.ok(html.includes('Dispatch Report'));
        assert.ok(!html.includes("<img class='logo'"));
        assert.ok(!html.includes("<div class='agency'>"));
    }
});

test('the quick reference leaves out a logo that is not our own PNG and a name that is not text', () => {
    const page = (agency: unknown) => buildQuickReferenceHtml({ types: [], dispositions: [], generated: 'now', agency } as never);
    for (const logo of [`${PNG}' onerror='alert(1)`, 'data:image/svg+xml;base64,PHN2Zz4=']) {
        const html = page({ name: 'A', id: 'B', logo });
        assert.ok(!html.includes('onerror'), logo);
        assert.ok(!html.includes("<img class='logo'"), logo);
    }
    assert.ok(page({ name: 'A', logo: PNG }).includes(`<img class='logo' src='${PNG}'`));
    assert.ok(!page({ name: 7, logo: 7 }).includes("<div class='agency'>"));
});
