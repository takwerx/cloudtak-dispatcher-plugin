// Proof test for the TAK-CAD proxy allowlist. Plain node, no CloudTAK, no TAK Server:
//   node --test plugin/test/takcad-allowlist-server.test.ts
// The proxy forwards `fn` to the TAK-CAD server plugin with the caller's own certificate. Only the
// functions the plugin's own client calls may pass; the rest of the TAK-CAD plugin (insertNote,
// deleteNote, setVehicleCallsign, getVehicleByCallsign) lets any dispatcher write a note under another
// person's name or rename a vehicle's callsign, which no screen does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const server = readFileSync(new URL('../../server/plugin-takcad.ts', import.meta.url), 'utf8');
const client = readFileSync(new URL('../lib/takcad-client.ts', import.meta.url), 'utf8');
const block = server.slice(server.indexOf('// <takcad-allow-pure>'), server.indexOf('// </takcad-allow-pure>'));
assert.ok(block.includes('function checkTakcadFunction'), 'could not find the allowlist in the server file');

const dir = mkdtempSync(join(tmpdir(), 'takcad-'));
const file = join(dir, 'allow.ts');
writeFileSync(file, `
export class Err extends Error { status: number; constructor(status: number, _x: unknown, message: string) { super(message); this.status = status; } }
${block}
export { TAKCAD_FUNCTIONS, OLDER_READS, checkTakcadFunction };
`);
const m = await import(pathToFileURL(file).href);
// what the route's refusal looks like to the test (an Error with an HTTP status)
type Thrown = { status?: number; message?: string };

// the kind of call each client helper makes
const KIND: Record<string, 'GET' | 'PUT' | 'POST' | 'DELETE'> = { cadGet: 'GET', cadPut: 'PUT', cadUpdate: 'POST', cadDelete: 'DELETE' };
const used: Record<string, Set<string>> = { GET: new Set(), PUT: new Set(), POST: new Set(), DELETE: new Set() };
for (const [, helper, fn] of client.matchAll(/\b(cadGet|cadPut|cadUpdate|cadDelete)(?:<[^>(]*>)?\(\s*'([A-Za-z]+)'/g)) used[KIND[helper]].add(fn);

test('the client calls something, so the check below is not empty', () => {
    const n = Object.values(used).reduce((a, s) => a + s.size, 0);
    assert.ok(n >= 15, `only found ${n} client calls`);
});

test('every function the client calls is allowed, and nothing else is (but the older reads)', () => {
    assert.deepEqual([...m.OLDER_READS].sort(), ['getIncidents', 'getPerson', 'getVehicle']);
    for (const method of ['GET', 'PUT', 'POST', 'DELETE'] as const) {
        const want = method === 'GET' ? [...used.GET, ...m.OLDER_READS] : [...used[method]];
        assert.deepEqual([...m.TAKCAD_FUNCTIONS[method]].sort(), want.sort(), `${method} list differs from takcad-client.ts`);
        for (const fn of used[method]) m.checkTakcadFunction(method, fn);
    }
});

test('the functions the screen never calls are refused', () => {
    for (const [method, fn] of [['PUT', 'insertNote'], ['POST', 'deleteNote'], ['DELETE', 'deleteNote'], ['POST', 'setVehicleCallsign'],
        ['GET', 'getVehicleByCallsign'], ['PUT', 'insertRole'], ['POST', 'getIncidents'], ['PUT', 'getIncidents'], ['GET', 'doesNotExist'], ['GET', '']] as const) {
        assert.throws(() => m.checkTakcadFunction(method, fn), (e: Thrown) => e.status === 400 && /not available/.test(e.message ?? ''), `${method} ${fn}`);
    }
    // a function allowed for one kind of call is not allowed for another
    assert.throws(() => m.checkTakcadFunction('DELETE', 'insertIncident'));
    assert.throws(() => m.checkTakcadFunction('GET', 'deleteIncident'));
});

test('all four submit routes call the check before they use the certificate', () => {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
        const i = server.indexOf(`checkTakcadFunction('${method}', String(req.query.fn))`);
        assert.ok(i > 0, `${method} route has no check`);
        assert.ok(i < server.indexOf('takServerApi(config, req)', i), `${method}: check must come before takServerApi`);
    }
});

test('the reads older plugin builds made (git history of takcad-client.ts) are still allowed', () => {
    for (const fn of ['getIncidents', 'getPerson', 'getVehicle']) m.checkTakcadFunction('GET', fn);
});
