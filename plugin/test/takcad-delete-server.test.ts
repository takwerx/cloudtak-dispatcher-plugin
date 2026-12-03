// Proof test for ops #1605: TAK-CAD deletes (deleteIncident, deleteVehicle, deletePerson) answered 400
// "error accesing PluginManager process" on TAK Server 5.8. Cause (verified on a real TAK Server 5.8, TAK-CAD plugin
// in /opt/tak/lib): TAK Server's DELETE handler for plugin data throws when the request has no Content-Type header,
// and hides the real error behind that message. With `Content-Type: application/json` the call reaches the plugin
// and the object is deleted. Plain node, no CloudTAK, no TAK Server:
//   node --test plugin/test/takcad-delete-server.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const server = readFileSync(new URL('../../server/plugin-takcad.ts', import.meta.url), 'utf8');
const block = server.slice(server.indexOf('// <takcad-allow-pure>'), server.indexOf('// </takcad-allow-pure>'));

const dir = mkdtempSync(join(tmpdir(), 'takcad-del-'));
const file = join(dir, 'pure.ts');
writeFileSync(file, `
export class Err extends Error { status: number; constructor(status: number, _x: unknown, message: string) { super(message); this.status = status; } }
${block}
export { takcadDeleteInit };
`);
const m = await import(pathToFileURL(file).href);

test('the delete request carries a Content-Type header (TAK Server 5.8 refuses a plugin DELETE without one)', () => {
    const init = m.takcadDeleteInit();
    assert.equal(init.method, 'DELETE');
    assert.equal(init.headers['Content-Type'], 'application/json');
    assert.equal(init.headers.Accept, 'application/json');
});

test('the DELETE route sends exactly that request to TAK Server', () => {
    const route = server.slice(server.indexOf("schema.delete('/marti/plugins/takcad/submit'"));
    assert.ok(route.length > 100, 'could not find the DELETE route');
    assert.match(route, /api\.fetch\([^;]*takcadDeleteInit\(\)/, 'the DELETE route must call TAK Server with takcadDeleteInit()');
    assert.doesNotMatch(route, /method: 'DELETE', headers: \{ Accept/, 'the DELETE route builds its own headers without a Content-Type');
});
