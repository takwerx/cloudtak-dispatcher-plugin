// Proof tests for two address fixes. Plain node: node --test plugin/test/*.test.ts
//  A. A typed street whose last word is also a street type word ("Mill Creek") meets the stored
//     street ("MILL CREEK RD"): the pure block is cut out of the server file and run, and SQL
//     LIKE is played by a small matcher.
//  B. streetWithUnit keeps a unit that is the same text as the end of the street ("COUNTY ROAD 4", unit 4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { streetWithUnit } from '../lib/address-form.ts';

const server = readFileSync(new URL('../../server/plugin-addressing.ts', import.meta.url), 'utf8');
const block = server.slice(server.indexOf('// <addressing-pure>'), server.indexOf('// </addressing-pure>'));
const sfile = join(mkdtempSync(join(tmpdir(), 'review-address-')), 'server.ts');
writeFileSync(sfile, block);
const s = await import(pathToFileURL(sfile).href);

// SQL LIKE: % is any text, _ is one character, the rest is itself.
const like = (value: string, pattern: string) => new RegExp('^' + pattern.split('').map(c =>
    c === '%' ? '.*' : c === '_' ? '.' : c.replace(/[^A-Z0-9 ]/, '\\$&')).join('') + '$').test(value);
// Does the stored street come back for what was typed after the house number?
const typedStreet = (typed: string) => s.parseQuery(`123 ${typed}`).street;
const finds = (typed: string, stored: string, anyWord = false) =>
    s.streetPatterns(typedStreet(typed), anyWord).some((p: string) => like(stored, p));

// ── A: street matching ────────────────────────────────────────────────────────────────────────

test('a typed name that ends in a type word finds the stored street, at every keystroke', () => {
    assert.equal(s.normStreet('Mill Creek Rd'), 'MILL CREEK RD', 'stored: the type word inside stays long');
    assert.equal(typedStreet('Mill Creek'), 'MILL CRK', 'typed: the same word is last, so it is shortened');
    for (const typed of ['Mill', 'Mill Cree', 'Mill Creek', 'Mill Creek R', 'Mill Creek Rd', 'Mill Creek Road']) {
        assert.ok(finds(typed, 'MILL CREEK RD'), `"${typed}" finds MILL CREEK RD`);
    }
    assert.ok(finds('Mill Creek', 'MILL CRK'), 'data without a type is stored short and still found');
    assert.ok(finds('Mill Creek', 'N MILL CREEK RD'), 'with a direction in front');
    assert.ok(finds('Mill Creek', 'NW MILL CREEK RD'));
    assert.ok(finds('Mill Creek W', 'MILL CREEK WAY'), 'a trailing letter that reads as a direction');
    for (const [typed, stored] of [['Valley View', 'VALLEY VIEW DR'], ['Oak Hill', 'OAK HILL RD'], ['Cedar Ridge', 'CEDAR RIDGE LN'],
        ['Deer Creek', 'DEER CREEK TRL'], ['Town Center', 'TOWN CENTER BLVD'], ['Eagle Point', 'EAGLE POINT DR'], ['Main St', 'MAIN STREET EXT']]) {
        assert.ok(finds(typed, stored), `"${typed}" finds ${stored}`);
    }
});

test('data that writes the inner type word short is found by the long word', () => {
    assert.equal(s.normStreet('Mill Crk Rd'), 'MILL CRK RD');
    for (const typed of ['Mill Creek', 'Mill Creek R', 'Mill Creek Rd']) assert.ok(finds(typed, 'MILL CRK RD'), typed);
    assert.equal(s.streetScore('MILL CRK RD', 'MILL CREEK RD'), 0);
});

test('streetForms: only the forms a street can be stored in, the typed one first', () => {
    assert.deepEqual(s.streetForms('MAIN'), ['MAIN']);
    assert.deepEqual(s.streetForms('MILL CREE'), ['MILL CREE']);
    assert.deepEqual(s.streetForms('HWY 191'), ['HWY 191']);
    assert.deepEqual(s.streetForms('CREEK'), ['CREEK'], 'one word is a name');
    assert.deepEqual(s.streetForms('PARK'), ['PARK']);
    assert.deepEqual(s.streetForms('OAK PARK'), ['OAK PARK'], 'a type with no shorter form');
    assert.deepEqual(s.streetForms('MAIN ST'), ['MAIN ST', 'MAIN STREET']);
    assert.deepEqual(s.streetForms('MILL CRK'), ['MILL CRK', 'MILL CREEK']);
    assert.deepEqual(s.streetForms('N MILL CRK'), ['N MILL CRK', 'N MILL CREEK']);
    assert.deepEqual(s.streetForms('MILL CRK N'), ['MILL CRK N', 'MILL CREEK N']);
    assert.deepEqual(s.streetForms('CEDAR CT'), ['CEDAR CT', 'CEDAR COURT'], 'the full word, not CRT');
    assert.deepEqual(s.streetForms('MILL CREEK RD'), ['MILL CREEK RD', 'MILL CREEK ROAD', 'MILL CRK RD']);
    assert.deepEqual(s.streetForms('LAKE SHORE PKWY'), ['LAKE SHORE PKWY', 'LAKE SHORE PARKWAY'], 'the first word stays');
});

test('streetPatterns: "MAIN" and "MAIN ST" find what they found before, and nothing else', () => {
    assert.deepEqual(s.streetPatterns('MAIN'), ['MAIN%', '_ MAIN%', '__ MAIN%']);
    assert.deepEqual(s.streetPatterns('MAIN ST').slice(0, 3), ['MAIN ST%', '_ MAIN ST%', '__ MAIN ST%']);
    assert.deepEqual(s.streetPatterns('HWY 191', true), ['HWY 191%', '_ HWY 191%', '__ HWY 191%', '% HWY 191%']);
    for (const stored of ['MAIN ST', 'N MAIN ST', 'NE MAIN ST', 'MAIN ST N']) {
        assert.ok(finds('Main', stored) && finds('Main St', stored) && finds('Main Street', stored), stored);
    }
    assert.ok(finds('Main', 'MAINE AVE') && !finds('Main St', 'MAINE AVE'));
    for (const stored of ['OAK ST', 'MAIN AVE', 'OLD MAIN ST', 'MAIN', 'MAPLE CREEK RD']) assert.ok(!finds('Main St', stored), stored);
    assert.ok(!finds('Mill Creek', 'MILL RD') && !finds('Mill Creek', 'MILLER CREEK RD') && !finds('Mill Creek', 'OLD MILL CREEK RD'));
    assert.ok(finds('Mill Creek', 'OLD MILL CREEK RD', true), 'a later word, where the caller asks for it');
    assert.ok(finds('Highway 191', 'KENTUCKY HWY 191', true));
});

test('the patterns come from normalised text only: no % or _ from what was typed', () => {
    for (const typed of ['50%_ Creek', 'Mill_Creek', 'Mill % Creek', "O'Brien Creek", 'Mill\\ Creek']) {
        for (const p of s.streetPatterns(typedStreet(typed), true)) {
            assert.match(p, /^(% |__? )?[A-Z0-9#&/@| ]+%$/, `${typed} → ${p}`);
        }
    }
    assert.match(server, /function streetLike\([^)]*\) \{\s*return sql`\(\$\{sql\.join\(streetPatterns\(typed, anyWord\)\.map\(p => sql`\$\{col\} LIKE \$\{p\}`\), sql` OR `\)\}\)`;/,
        'every pattern is a bound value');
    assert.ok(!/LIKE \$\{[^}]*pq\.street/.test(server), 'no street pattern is built outside streetLike');
});

test('streetScore: the exact street first, then the whole name, then longer names', () => {
    assert.equal(s.streetScore('MILL CRK', 'MILL CRK'), 0);
    assert.equal(s.streetScore('MILL CREEK RD', 'MILL CRK'), 1, 'the whole name was typed; only the type is missing');
    assert.equal(s.streetScore('N MILL CREEK RD', 'MILL CRK'), 1);
    assert.equal(s.streetScore('MILL CREEK ESTATES DR', 'MILL CRK'), 2, 'a longer name');
    assert.equal(s.streetScore('MILL CREEKSIDE DR', 'MILL CRK'), 3, 'only starts with it');
    assert.equal(s.streetScore('MILLER RD', 'MILL CRK'), 9);
    assert.equal(s.streetScore('MILL CREEK RD', 'MILL CREEK RD'), 0);
    assert.equal(s.streetScore('MAIN ST', 'MAIN ST'), 0);
    assert.equal(s.streetScore('MAIN ST', 'MAIN'), 1);
    assert.equal(s.streetScore('MAIN STREET EXT', 'MAIN ST'), 1);
    assert.equal(s.streetScore('MAINE AVE', 'MAIN'), 3);
    const typed = typedStreet('Mill Creek');
    const rows = ['MILL CREEKSIDE DR', 'MILL CREEK ESTATES DR', 'MILL CREEK RD', 'MILL CRK'];
    assert.deepEqual([...rows].sort((a, b) => s.streetScore(a, typed) - s.streetScore(b, typed)),
        ['MILL CRK', 'MILL CREEK RD', 'MILL CREEK ESTATES DR', 'MILL CREEKSIDE DR']);
    assert.equal(s.intersectionScore(['MILL CREEK RD', 'MAIN ST'], 'MILL CRK', 'MAIN'), 2, 'intersections use the same score');
});

// ── B: the unit on the street line ────────────────────────────────────────────────────────────

test('streetWithUnit: a unit that is the same text as the end of the street is kept', () => {
    assert.equal(streetWithUnit('450 COUNTY ROAD 4', '4'), '450 COUNTY ROAD 4 #4');
    assert.equal(streetWithUnit('100 HIGHWAY 1', '1'), '100 HIGHWAY 1 #1');
    assert.equal(streetWithUnit('200 AVENUE B', 'B'), '200 AVENUE B #B');
    assert.equal(streetWithUnit('300 MAIN ST N', 'N'), '300 MAIN ST N #N');
    assert.equal(streetWithUnit('300 Main St N', 'n'), '300 Main St N #n');
    assert.equal(streetWithUnit('450 COUNTY ROAD 4', '#4'), '450 COUNTY ROAD 4 #4');
    assert.equal(streetWithUnit('12 OLD FORT 4', 'Fort 4'), '12 OLD FORT 4 Fort 4', 'no unit word: not on the line yet');
    assert.equal(streetWithUnit('7 CARPET 4', '4'), '7 CARPET 4 #4', 'APT inside a word is not a unit word');
    assert.equal(streetWithUnit('7 MAIN ST #14', '4'), '7 MAIN ST #14 #4');
});

test('streetWithUnit: a unit already on the line after a unit word or # is not added twice', () => {
    for (const mark of ['#', '# ', 'APT ', 'Apt ', 'apartment ', 'UNIT ', 'STE ', 'Suite ', 'LOT ', 'RM ', 'ROOM ', 'BLDG ', 'SPC ', 'SPACE ', 'TRLR ', 'FL ', 'FLOOR ']) {
        const line = `450 COUNTY ROAD 4 ${mark}4`;
        assert.equal(streetWithUnit(line, '4'), line, line);
        assert.equal(streetWithUnit(line, '#4'), line, `${line} with the sign`);
    }
    assert.equal(streetWithUnit('125 N Main St APT 1', '1'), '125 N Main St APT 1');
    assert.equal(streetWithUnit('9 Lake Shore Pkwy #B', 'b'), '9 Lake Shore Pkwy #B');
    assert.equal(streetWithUnit('125 N MAIN ST APT 4', 'Apt 4'), '125 N MAIN ST APT 4', 'typed with its word');
    assert.equal(streetWithUnit('125 N MAIN ST Apt 4', '#Apt 4'), '125 N MAIN ST Apt 4');
    assert.equal(streetWithUnit('APT 4', '4'), 'APT 4');
});
