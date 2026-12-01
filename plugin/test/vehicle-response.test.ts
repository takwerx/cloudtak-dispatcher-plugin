// Proof test for ops #1624 (second cause): the Dispatcher's TAK-CAD screen read `vr.vehicle.vehicleUid`, but TAK Server 5.8
// with the TAK-CAD plugin answers getIncident with the whole vehicle, so the field is `uid`. On a real box the
// Responding Vehicles list showed a blank name, Assign Responders showed the assigned vehicle unticked, and Save
// Assignments could never remove it. Plain node, no CloudTAK:
//   node --test plugin/test/vehicle-response.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { responseVehicleUid, responseVehicleLabel } from '../lib/vehicle-response.ts';

// The shape a real TAK-CAD answered with (trimmed).
const whole = { uid: '72537c01-f820-4189-a526-af9d5b69fd3c', name: 'OPS1624 probe vehicle', callsign: 'OPS1624VC', vehicleType: { uid: 'x', name: 'Ladder Truck' } };

test('the uid comes from the whole vehicle TAK-CAD answers with', () => {
    assert.equal(responseVehicleUid(whole), whole.uid);
});
test('the older { vehicleUid, assigned } shape is still read', () => {
    assert.equal(responseVehicleUid({ vehicleUid: 'abc', assigned: true }), 'abc');
});
test('an entry that names no vehicle gives an empty uid, never undefined', () => {
    assert.equal(responseVehicleUid({}), '');
    assert.equal(responseVehicleUid(undefined), '');
    assert.equal(responseVehicleUid(null), '');
});
test('the label is the callsign, else the name, else the uid', () => {
    assert.equal(responseVehicleLabel(whole), 'OPS1624VC');
    assert.equal(responseVehicleLabel({ uid: 'u1', name: 'Engine 1' }), 'Engine 1');
    assert.equal(responseVehicleLabel({ vehicleUid: 'abc' }), 'abc');
});

test('the screen reads the vehicle through the helper, never by the one field name', () => {
    const vue = readFileSync(new URL('../components/IncidentListView.vue', import.meta.url), 'utf8');
    assert.ok(!/vr\.vehicle\.vehicleUid/.test(vue), 'IncidentListView.vue still reads vr.vehicle.vehicleUid');
    assert.ok(/resMap\.set\(responseVehicleUid\(vr\.vehicle\), vr\.uid\)/.test(vue), 'Assign Responders does not key the response by the helper');
    assert.ok(/responseVehicleLabel\(vr\.vehicle\)/.test(vue), 'the Responding Vehicles list does not show the helper label');
});
