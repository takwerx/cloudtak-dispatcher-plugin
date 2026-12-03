// Proof tests for the public geocoder allowance (ops #1599): every lookup that goes to OpenStreetMap leaves
// from the server's one address, so one signed-in user must not be able to use it all up. Plain node, no
// CloudTAK and no database:
//   node --test plugin/test/*.test.ts
// The allowance sits between `// <osm-limit>` markers, the same text in plugin-addressing.ts and
// plugin-takcad.ts (CloudTAK loads each route file on its own). This test cuts the block out of each real
// file, checks the two are identical, stubs CloudTAK's Auth around it and runs it, so it tests the code that
// ships. The last tests read the route files and fail if a proxy route asks the geocoder without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const FILES = ['server/plugin-addressing.ts', 'server/plugin-takcad.ts'];
const src: Record<string, string> = {};
for (const f of FILES) src[f] = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const cut = (text: string, tag: string) => {
    const i = text.indexOf(`// <${tag}>`), j = text.indexOf(`// </${tag}>`);
    assert.ok(i >= 0 && j > i, `could not find the ${tag} block`);
    return text.slice(i, j);
};

test('the allowance is the same text in both route files', () => {
    assert.equal(cut(src[FILES[1]], 'osm-limit'), cut(src[FILES[0]], 'osm-limit'));
});

const dir = mkdtempSync(join(tmpdir(), 'osm-limit-'));
const file = join(dir, 'osm.ts');
writeFileSync(file, `
export const world: any = { auth: null as any };
// The access gate keeps who made each request here (checked below to be in the real gate).
const accessCaller = new WeakMap<object, any>();
export const callerOf = (auth: any) => { const req = {}; if (auth) accessCaller.set(req, auth); return req; };
type ConfigStateless = any;
${cut(src[FILES[0]], 'osm-limit')}
export { osmTake, osmAllow, accessCaller, osmState, OSM_USER_BURST, OSM_USER_REFILL_MS, OSM_ALL_BURST, OSM_ALL_REFILL_MS, OSM_MAX_USERS, OSM_STATE_KEY };
`);
const m = await import(pathToFileURL(file).href);
const w = m.world;

// A clean slate with the clock at t = 0: both buckets full.
const reset = () => {
    (globalThis as unknown as Record<string, unknown>)[m.OSM_STATE_KEY] = undefined;
    m.osmState().all.at = 0;
    w.auth = null;
};
const takeAll = (key: string, n: number, now = 0) => { let ok = 0; for (let i = 0; i < n; i++) if (m.osmTake(key, now)) ok++; return ok; };
// The server-wide bucket full before every lookup, to look at the per-user limit alone.
const freeAll = (now = 0) => { const a = m.osmState().all; a.tokens = m.OSM_ALL_BURST; a.at = now; };
const takeUserOnly = (key: string, n: number, now = 0) => { let ok = 0; for (let i = 0; i < n; i++) { freeAll(now); if (m.osmTake(key, now)) ok++; } return ok; };

test('a user gets a burst of 8 lookups, then the 9th is refused', () => {
    reset();
    assert.equal(m.OSM_USER_BURST, 8);
    assert.equal(takeUserOnly('u:a@x', 25), m.OSM_USER_BURST);
    freeAll();
    assert.equal(m.osmTake('u:a@x', 0), false);
});

test('the allowance comes back with time: one more lookup every 4 seconds', () => {
    reset();
    takeUserOnly('u:a@x', 25);
    freeAll(2000); assert.equal(m.osmTake('u:a@x', 2000), false, 'half a refill is not enough');
    freeAll(4000); assert.equal(m.osmTake('u:a@x', 4000), true, 'one lookup is back after 4 seconds');
    freeAll(4000); assert.equal(m.osmTake('u:a@x', 4000), false, 'only one');
    freeAll(4000 + 2 * m.OSM_USER_REFILL_MS); assert.equal(m.osmTake('u:a@x', 4000 + 2 * m.OSM_USER_REFILL_MS), true);
    // a long quiet time refills to the burst and no further
    assert.equal(takeUserOnly('u:a@x', 40, 10 * 60 * 1000), m.OSM_USER_BURST);
});

test('the server as a whole stays at the public policy: a burst of 3, then one a second', () => {
    reset();
    assert.equal(m.OSM_ALL_BURST, 3);
    let ok = 0;
    for (let i = 0; i < 10; i++) ok += takeAll(`u:user${i}@x`, 10); // ten people, ten lookups each, all at once
    assert.equal(ok, m.OSM_ALL_BURST);
    assert.equal(m.osmTake('u:fresh@x', 0), false, 'a fresh user is held back by the server-wide limit');
    assert.equal(m.osmTake('u:fresh@x', 500), false, 'half a second is not enough');
    assert.equal(m.osmTake('u:fresh@x', m.OSM_ALL_REFILL_MS), true, 'one a second after that');
    assert.equal(m.osmTake('u:other@x', m.OSM_ALL_REFILL_MS), false);
});

test('over any 60 seconds the whole server sends OpenStreetMap at most 3 + 60 lookups, whoever asks', () => {
    reset();
    let sent = 0;
    for (let ms = 0; ms < 60000; ms += 100) for (let u = 0; u < 20; u++) if (m.osmTake(`u:u${u}@x`, ms)) sent++; // twenty people ask ten times a second
    assert.ok(sent <= m.OSM_ALL_BURST + 60, `sent ${sent}`);
    assert.ok(sent >= 55, `and it does use the allowance: ${sent}`);
});

test('one user hammering the server cannot use up the allowance of the others', () => {
    reset();
    let flood = 0, quiet = 0, quietAsked = 0;
    for (let ms = 0; ms < 120000; ms += 250) {
        if (m.osmTake('u:flood@x', ms)) flood++; // four lookups a second, for two minutes
        if (ms % 10000 === 0) { quietAsked++; if (m.osmTake(`u:quiet${(ms / 10000) % 3}@x`, ms + 125)) quiet++; } // three people, one lookup each 10 s
    }
    assert.ok(flood <= m.OSM_USER_BURST + 120 / 4 + 1, `the flooder got ${flood}`);
    assert.equal(quiet, quietAsked, 'every quiet user lookup went through');
});

test('a refused lookup is not counted against anyone', () => {
    reset();
    takeAll('u:a@x', 25); // a is out
    const before = m.osmState().all.tokens;
    for (let i = 0; i < 50; i++) m.osmTake('u:a@x', 0);
    assert.equal(m.osmState().all.tokens, before, 'refused lookups left the server-wide count alone');
});

test('the table of users is bounded', () => {
    reset();
    m.osmState().all.tokens = 1e9;
    for (let i = 0; i < m.OSM_MAX_USERS + 500; i++) m.osmTake(`u:${i}@x`, 0);
    assert.ok(m.osmState().users.size <= m.OSM_MAX_USERS);
});

test('a clock that goes backwards never hands out extra lookups', () => {
    reset();
    takeAll('u:a@x', 25, 100000);
    assert.equal(m.osmTake('u:a@x', 0), false);
});

test('osmAllow counts per signed-in person, ignoring upper and lower case, and per resource token', () => {
    reset();
    let ok = 0;
    for (let i = 0; i < 30; i++) { freeAll(); if (m.osmAllow({}, m.callerOf({ email: 'Dispatcher@Example.org', is_admin: () => false }))) ok++; }
    assert.equal(ok, m.OSM_USER_BURST);
    freeAll(); assert.equal(m.osmAllow({}, m.callerOf({ email: 'dispatcher@example.org' })), false, 'the same person in another spelling shares one allowance');
    freeAll(); assert.equal(m.osmAllow({}, m.callerOf({ email: 'someone.else@example.org' })), true);
    freeAll(); assert.equal(m.osmAllow({}, m.callerOf({ type: 'layer', id: 7 })), true, 'a resource token is one caller of its own');
});

test('osmAllow for a request the access gate never saw still counts (one shared allowance), and never throws', () => {
    reset();
    let ok = 0;
    for (let i = 0; i < 30; i++) { freeAll(); if (m.osmAllow({}, {})) ok++; }
    assert.equal(ok, m.OSM_USER_BURST);
    freeAll(); assert.equal(m.osmAllow({}, undefined), false);
});

test('the access gate keeps the caller of each request, so the allowance never checks the token a second time', () => {
    for (const f of FILES) {
        const gate = cut(src[f], 'access-gate');
        assert.match(gate, /const accessCaller = new WeakMap<object, any>\(\)/, `${f}: no place to keep the caller`);
        assert.match(gate, /const auth = await Auth\.is_auth\(config, req\) as any;\n\s*if \(req && typeof req === 'object'\) accessCaller\.set\(req, auth\);/, `${f}: the gate does not keep the caller`);
    }
    for (const f of FILES) assert.ok(!cut(src[f], 'osm-limit').includes('is_auth'), `${f}: the allowance must not check the token itself`);
});

test('the two route files share one set of counters (globalThis), so both proxies draw on one allowance', () => {
    assert.ok(cut(src[FILES[0]], 'osm-limit').includes('globalThis'));
    assert.ok(cut(src[FILES[0]], 'osm-limit').includes("Symbol.for('dispatcher.osm-allowance')"));
});

// ── every proxy route asks first ────────────────────────────────────────────────────────────
// A route that reaches the public geocoder without the allowance is how a limit leaks.
const routeBody = (text: string, name: string) => {
    const i = text.indexOf(`name: '${name}'`);
    assert.ok(i >= 0, `no route named ${name}`);
    const j = text.indexOf('\n    });', i);
    return text.slice(i, j);
};

test('every route that asks the public geocoder asks the allowance first', () => {
    const routes: [string, string, string][] = [
        ['server/plugin-takcad.ts', 'TAK-CAD Geocode', 'fetch('],
        ['server/plugin-takcad.ts', 'TAK-CAD Reverse Geocode', 'fetch('],
        ['server/plugin-addressing.ts', 'Address Suggest', 'osmSuggest('],
        ['server/plugin-addressing.ts', 'Address Reverse', 'osmReverse('],
    ];
    for (const [f, name, call] of routes) {
        const body = routeBody(src[f], name);
        const ask = body.indexOf('osmAllow(config, req)');
        const go = body.indexOf(call);
        assert.ok(ask >= 0, `${name} does not ask the allowance`);
        assert.ok(go > ask, `${name} reaches the geocoder before it asks the allowance`);
        assert.ok(body.includes('limited'), `${name} does not say when it was limited`);
    }
});

test('no other code in the route files calls the public geocoder', () => {
    const count = (t: string, s: string) => t.split(s).length - 1;
    // addressing: the two helpers are the only callers of nominatim and each is called from one route only
    assert.equal(count(src[FILES[0]], 'osmSuggest('), 2, 'definition plus the one route call');
    assert.equal(count(src[FILES[0]], 'osmReverse('), 2, 'definition plus the one route call');
    assert.equal(count(src[FILES[0]], '${NOMINATIM_BASE}/'), 2);
    assert.equal(count(src[FILES[1]], '${NOMINATIM_BASE}/'), 2);
});
