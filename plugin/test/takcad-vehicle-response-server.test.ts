// Proof test for ops #1624: "remove vehicle from incident" did nothing in TAK-CAD mode. The screen sent
// POST fn=deleteVehicleResponse&uid=<response uid>; TAK Server answered 200, the TAK-CAD plugin did not delete anything
// ("not implemented") and the vehicle stayed on the incident. Verified on a real TAK Server 5.8 with the TAK-CAD plugin:
//   POST   ?fn=deleteVehicleResponse&uid=<response uid>                       -> 200, row stays
//   DELETE ?fn=deleteVehicleResponse&uid=<response uid>                       -> 200, row stays
//   DELETE ?fn=deleteVehicleResponse&incidentUid=<incident>&vehicleUid=<veh>  -> 200, row gone
// Plain node, no CloudTAK, no TAK Server:
//   node --test plugin/test/takcad-vehicle-response-server.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const server = readFileSync(new URL('../../server/plugin-takcad.ts', import.meta.url), 'utf8');
const client = readFileSync(new URL('../lib/takcad-client.ts', import.meta.url), 'utf8');
const screen = readFileSync(new URL('../components/IncidentListView.vue', import.meta.url), 'utf8');
const block = server.slice(server.indexOf('// <takcad-allow-pure>'), server.indexOf('// </takcad-allow-pure>'));

const dir = mkdtempSync(join(tmpdir(), 'takcad-vr-'));
const file = join(dir, 'pure.ts');
writeFileSync(file, `
export class Err extends Error { status: number; constructor(status: number, _x: unknown, message: string) { super(message); this.status = status; } }
${block}
export { TAKCAD_FUNCTIONS, checkTakcadFunction, takcadDeleteParams };
`);
const m = await import(pathToFileURL(file).href);
// what the route's refusal looks like to the test (an Error with an HTTP status)
type Thrown = { status?: number; message?: string };

test('deleteVehicleResponse is a DELETE call, no longer a POST', () => {
    m.checkTakcadFunction('DELETE', 'deleteVehicleResponse');
    assert.throws(() => m.checkTakcadFunction('POST', 'deleteVehicleResponse'), (e: Thrown) => e.status === 400);
});

test('the query for deleteVehicleResponse names the incident and the vehicle, not a response uid', () => {
    const p = m.takcadDeleteParams({ fn: 'deleteVehicleResponse', incidentUid: 'INC-1', vehicleUid: 'VEH-1' });
    assert.equal(p.toString(), 'fn=deleteVehicleResponse&incidentUid=INC-1&vehicleUid=VEH-1');
    assert.equal(p.has('uid'), false);
    // a response uid alone is the call that does nothing on TAK Server: refuse it, do not forward it
    for (const q of [{ fn: 'deleteVehicleResponse', uid: 'RESP-1' }, { fn: 'deleteVehicleResponse', incidentUid: 'INC-1' }, { fn: 'deleteVehicleResponse', vehicleUid: 'VEH-1' }]) {
        assert.throws(() => m.takcadDeleteParams(q), (e: Thrown) => e.status === 400 && /incidentUid and vehicleUid/.test(e.message ?? ''), JSON.stringify(q));
    }
});

test('the other deletes still take one uid, exactly as before', () => {
    for (const fn of ['deleteIncident', 'deleteVehicle', 'deletePerson']) {
        assert.equal(m.takcadDeleteParams({ fn, uid: 'U-1' }).toString(), `fn=${fn}&uid=U-1`);
        assert.throws(() => m.takcadDeleteParams({ fn }), (e: Thrown) => e.status === 400, fn);
    }
});

test('the DELETE route builds its query with takcadDeleteParams and accepts the two ids', () => {
    const route = server.slice(server.indexOf("schema.delete('/marti/plugins/takcad/submit'"));
    assert.ok(route.length > 100, 'could not find the DELETE route');
    assert.match(route, /takcadDeleteParams\(req\.query\)/);
    assert.match(route, /incidentUid: Type\.Optional\(Type\.String\(\)\)/);
    assert.match(route, /vehicleUid: Type\.Optional\(Type\.String\(\)\)/);
    assert.ok(route.indexOf('takcadDeleteParams(req.query)') < route.indexOf('takServerApi(config, req)'), 'refuse a bad query before the certificate is used');
});

test('the screen client sends a DELETE with the incident id and the vehicle id', () => {
    assert.match(client, /export const deleteVehicleResponse = \(incidentUid: string, vehicleUid: string\) => cadDelete\('deleteVehicleResponse', \{ incidentUid, vehicleUid \}\)/);
    assert.doesNotMatch(client, /cadUpdate\('deleteVehicleResponse'/);
});

test('Save responders removes a vehicle by incident and vehicle id', () => {
    assert.match(screen, /await deleteVehicleResponse\(incidentUid, vehUid\)/);
    assert.doesNotMatch(screen, /deleteVehicleResponse\(respUid\)/);
});
