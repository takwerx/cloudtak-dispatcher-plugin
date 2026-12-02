// Proof tests for the size limits on what an admin can write into the local address data (ops #1599).
// Plain node, no CloudTAK and no database:
//   node --test plugin/test/*.test.ts
// The pure block of server/plugin-addressing.ts is cut out of the real file and run. The routes are driven
// against a real Postgres by .github/ci/tests/address-load-db.test.mjs (row cap, source cap, mapping cap).
// The last tests read the route file and fail if a schema loses its cap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const server = readFileSync(new URL('../../server/plugin-addressing.ts', import.meta.url), 'utf8');
const block = server.slice(server.indexOf('// <addressing-pure>'), server.indexOf('// </addressing-pure>'));
assert.ok(block.includes('export function toDbRow'), 'could not find the pure block in the server file');
const dir = mkdtempSync(join(tmpdir(), 'address-limits-'));
const sfile = join(dir, 'server.ts');
writeFileSync(sfile, block);
const s = await import(pathToFileURL(sfile).href);

const long = (n: number, ch = 'A') => ch.repeat(n);

test('the limits are generous: a real address file is nowhere near them', () => {
    assert.ok(s.ADDR_LIMITS.loadRows >= 3_000_000, 'a statewide file still fits');
    assert.ok(s.ADDR_LIMITS.text >= 500, 'a long place name or alias list still fits');
    assert.ok(s.ADDR_LIMITS.sources >= 100);
});

test('a normal point, intersection and place are stored exactly as before', () => {
    const p = s.toDbRow('points', { house_number: '123', street_name: 'Main', street_type: 'St', city: 'Town', state: 'OR', zip: '97000', lat: 44.5, lon: -123.2 });
    assert.equal(p.row.label, '123 Main St');
    assert.equal(p.row.street, 'MAIN ST');
    assert.equal(p.row.house_number, 123);
    const i = s.toDbRow('intersections', { street1: 'Main St', street2: 'Oak Ave', lat: 44.5, lon: -123.2 });
    assert.deepEqual(i.row.streets, ['MAIN ST', 'OAK AVE']);
    const pl = s.toDbRow('places', { name: 'Station 08', aliases: 'Fire Hall; Main Station', category: 'Fire', address: '1 Main St', lat: 44.5, lon: -123.2 });
    assert.equal(pl.row.name, 'Station 08');
    assert.equal(pl.row.aliases, 'Fire Hall; Main Station');
});

test('a huge text value in a row is cut, so one row cannot cost megabytes', () => {
    const r = s.toDbRow('points', { house_number: '1', street_name: long(500000), city: long(500000), full_address: long(500000), lat: 44.5, lon: -123.2 });
    assert.ok(r.row, 'the row is still usable');
    for (const k of ['label', 'street', 'city']) assert.ok(r.row[k].length <= s.ADDR_LIMITS.text, `${k} is held to the limit`);
    assert.ok(r.row.search.length <= s.ADDR_LIMITS.search);
});

test('a place with a very long alias list keeps a bounded search text', () => {
    const aliases = Array.from({ length: 5000 }, (_, i) => `alias number ${i}`).join('; ');
    const r = s.toDbRow('places', { name: 'Station', aliases, lat: 44.5, lon: -123.2 });
    assert.ok(r.row.aliases.length <= s.ADDR_LIMITS.text);
    assert.ok(r.row.search.length <= s.ADDR_LIMITS.search);
    assert.ok(r.row.search.includes('STATION'.toLowerCase()) || r.row.search.toUpperCase().includes('STATION'), 'the name is still searchable');
});

test('a list or an object where text belongs cannot make a row big', () => {
    const r = s.toDbRow('places', { name: Array.from({ length: 100000 }, () => 'x'), address: '1 Main St', lat: 44.5, lon: -123.2 });
    assert.ok(r.row.name.length <= 2 * 20, 'only the first 20 items are read');
});

test('fields that are not address fields are ignored, however many', () => {
    const extra: Record<string, unknown> = { house_number: '5', street_name: 'Elm', street_type: 'St', lat: 44.5, lon: -123.2 };
    for (let i = 0; i < 50000; i++) extra[`junk${i}`] = long(100);
    const clipped = s.clipInRow(extra);
    assert.deepEqual(Object.keys(clipped).sort(), ['house_number', 'lat', 'lon', 'street_name', 'street_type']);
    assert.equal(s.toDbRow('points', extra).row.label, '5 Elm St');
});

test('every field a file can be mapped to is kept when a row is read (a new mappable field must be added to the kept list)', () => {
    for (const kind of ['points', 'intersections', 'places']) {
        for (const field of Object.keys(s.FIELD_GUESSES[kind])) {
            const kept = s.clipInRow({ [field]: 'x' });
            assert.ok(field in kept, `${kind}: the field ${field} would be dropped before the row is shaped`);
        }
    }
});

test('a row that is not an object does not throw', () => {
    assert.equal(s.toDbRow('points', null as unknown as object).row, null);
    assert.equal(s.toDbRow('places', 'text' as unknown as object).row, null);
});

test('rows that were unusable before are still unusable, with the same reasons', () => {
    assert.equal(s.toDbRow('points', { street_name: 'Main', lat: 44, lon: -123 }).reason, 'no house number');
    assert.equal(s.toDbRow('points', { house_number: '1', lat: 44, lon: -123 }).reason, 'no street name');
    assert.equal(s.toDbRow('points', { house_number: '1', street_name: 'Main' }).reason, 'no coordinates');
    assert.equal(s.toDbRow('intersections', { street1: 'Main' }).reason, 'fewer than two street names');
    assert.equal(s.toDbRow('places', { aliases: 'x' }).reason, 'no name');
});

test('mappingProblem: a normal mapping passes, a huge one is refused', () => {
    assert.equal(s.mappingProblem(undefined), null);
    assert.equal(s.mappingProblem({}), null);
    const normal: Record<string, string> = {};
    for (const k of ['house_number', 'street_name', 'street_type', 'city', 'state', 'zip', 'lat', 'lon', 'status']) normal[k] = k.toUpperCase();
    assert.equal(s.mappingProblem(normal), null);
    const many: Record<string, string> = {};
    for (let i = 0; i <= s.ADDR_LIMITS.mapping; i++) many[`f${i}`] = 'c';
    assert.match(s.mappingProblem(many), /up to 100 fields/);
    assert.match(s.mappingProblem({ [long(101)]: 'c' }), /up to 100 characters/);
});

// ── the routes keep their caps ──────────────────────────────────────────────────────────────
const routeBody = (name: string) => {
    const i = server.indexOf(`name: '${name}'`);
    assert.ok(i >= 0, `no route named ${name}`);
    return server.slice(i, server.indexOf('\n    });', i));
};

test('the load routes cap their path ids, the commit its numbers, the probe its kind', () => {
    assert.ok(!/sourceid: Type\.String\(\)/.test(server), 'a sourceid with no length cap');
    assert.ok(!/loadid: Type\.String\(\)/.test(server), 'a loadid with no length cap');
    const commit = routeBody('Commit Address Load');
    assert.match(commit, /dropped: Type\.Optional\(Type\.Integer\(\{ minimum: 0, maximum: 2147483647 \}\)\)/, 'dropped must fit the integer column');
    assert.match(commit, /data_as_of: Type\.Optional\(Type\.String\(\{ maxLength: 100 \}\)\)/);
    assert.match(routeBody('Probe Address URL'), /kind: Type\.Optional\(Type\.String\(\{ maxLength: 20 \}\)\)/);
});

test('create and update of a source cap the mapping, the list of statuses and the date', () => {
    for (const name of ['Create Address Source', 'Update Address Source']) {
        const b = routeBody(name);
        assert.match(b, /maxProperties: ADDR_LIMITS\.mapping/, `${name}: mapping size`);
        assert.match(b, /Type\.String\(\{ maxLength: 200 \}\), \{ maxProperties/, `${name}: mapping value length`);
        assert.match(b, /status_keep:.*maxItems: 500/, `${name}: status list size`);
        assert.match(b, /data_as_of: Type\.Optional\(Type\.String\(\{ maxLength: 100 \}\)\)/, `${name}: date length`);
        assert.match(b, /mappingProblem\(b\.mapping\)/, `${name}: key length`);
    }
    assert.match(routeBody('Create Address Source'), /ADDR_LIMITS\.sources/, 'a cap on how many sources');
});

test('the rows route and the web pull both stop at the row cap, and the cap never touches reading', () => {
    const rows = routeBody('Add Address Load Rows');
    assert.match(rows, /have \+ rows\.length > ADDR_LIMITS\.loadRows/);
    assert.match(rows, /Err\(413/);
    assert.ok(rows.indexOf('ADDR_LIMITS.loadRows') < rows.indexOf('insertRows('), 'the cap is checked before anything is written');
    assert.match(server, /pulled > ADDR_LIMITS\.loadRows/);
    // Reading and searching never look at a limit.
    for (const name of ['Address Suggest', 'Address Reverse', 'List Address Sources', 'Get Local Addressing Settings']) {
        assert.ok(!routeBody(name).includes('ADDR_LIMITS'), `${name} must not apply a write limit to saved data`);
    }
});
