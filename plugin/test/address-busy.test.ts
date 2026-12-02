// Proof tests for ops #1682: over the public address service's allowance the server answers with no public
// matches and `limited: true`. The form must not show a silent empty list: it asks once more after a moment
// and, if still limited, says so in one line under the box.
// Plain node: node --test plugin/test/*.test.ts. lib/address-busy.ts has no imports and runs as it ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { askAgain, BUSY_RETRY_MS, BUSY_LINE, BUSY_CLICK_LINE } from '../lib/address-busy.ts';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

// A server that answers the given list of results in order; counts the asks and the waits.
function fake(answers: { limited?: boolean; n: number }[]) {
    const log = { asks: 0, waits: [] as number[] };
    const ask = async () => answers[Math.min(log.asks++, answers.length - 1)];
    const wait = async (ms: number) => { log.waits.push(ms); };
    return { log, ask, wait };
}

test('a lookup that is not limited is asked once and never waits', async () => {
    const f = fake([{ n: 1 }]);
    assert.deepEqual(await askAgain(f.ask, () => true, f.wait), { n: 1 });
    assert.equal(f.log.asks, 1);
    assert.deepEqual(f.log.waits, []);
});

test('a limited lookup waits a moment, asks once more and returns the new answer', async () => {
    const f = fake([{ limited: true, n: 1 }, { n: 2 }]);
    assert.deepEqual(await askAgain(f.ask, () => true, f.wait), { n: 2 });
    assert.equal(f.log.asks, 2);
    assert.deepEqual(f.log.waits, [BUSY_RETRY_MS]);
    assert.ok(BUSY_RETRY_MS > 1000, 'longer than the one second the whole server needs to refill');
});

test('still limited after the second ask: the limited answer comes back, and there is no third ask', async () => {
    const f = fake([{ limited: true, n: 1 }, { limited: true, n: 2 }, { n: 3 }]);
    const r = await askAgain(f.ask, () => true, f.wait);
    assert.equal(r.limited, true);
    assert.equal(r.n, 2);
    assert.equal(f.log.asks, 2, 'at most one extra lookup goes into the shared allowance');
});

test('the text changed while waiting: no second ask for the old text', async () => {
    let wanted = true;
    const f = fake([{ limited: true, n: 1 }, { n: 2 }]);
    const wait = async (ms: number) => { f.log.waits.push(ms); wanted = false; };
    const r = await askAgain(f.ask, () => wanted, wait);
    assert.equal(f.log.asks, 1);
    assert.equal(r.limited, true);
});

test('the text changed before the answer came back: no wait and no second ask', async () => {
    const f = fake([{ limited: true, n: 1 }, { n: 2 }]);
    await askAgain(f.ask, () => false, f.wait);
    assert.equal(f.log.asks, 1);
    assert.deepEqual(f.log.waits, []);
});

test('an error from the lookup is not caught here: the form decides what an error means', async () => {
    await assert.rejects(askAgain(async () => { throw new Error('down'); }, () => true, async () => {}), /down/);
});

test('both lookups pass the server\'s limited flag to the form (red on 1.8.4: both dropped it)', () => {
    const addressing = read('../lib/addressing.ts');
    assert.match(addressing, /limited\?: boolean;/);
    assert.match(addressing, /limited: r\.limited === true,/, 'the local address route answer');
    const client = read('../lib/takcad-client.ts');
    assert.match(client, /export async function geocodeSearch\(query: string\): Promise<\{ suggestions: GeocodeSuggestion\[\]; limited: boolean \}>/);
    assert.match(client, /limited: resp\.limited === true/, 'the TAK-CAD proxy answer');
    assert.match(client, /export async function geocodeAddress\(query: string\): Promise<GeocodeSuggestion\[\]> \{\s+return \(await geocodeSearch\(query\)\)\.suggestions;/);
});

test('the New Incident form asks again on every lookup route and shows one line when still limited', () => {
    const form = read('../components/IncidentForm.vue');
    assert.ok(form.includes(`data-test='search-busy'`));
    assert.ok(form.includes('{{ BUSY_LINE }}'));
    assert.match(form, /askAgain\(\(\) => suggestAddress\(q\), current\)/, 'local address route');
    assert.equal(form.split('askAgain(() => legacySuggest(q), current)').length - 1, 2, 'TAK-CAD mode and the fallback for an older server');
    assert.match(form, /geoBusy\.value = r\.limited === true;/);
    // Over the allowance nothing errors, so the "search is not available" line is not the one to show.
    assert.ok(!/geoBusy\.value = true;\s*geoFailed/.test(form));
    // The line goes away when the text is cleared, a match is picked, or a lookup fails for another reason.
    const typed = form.slice(form.indexOf('function onGeoInput'), form.indexOf('// Local address data is a standalone feature'));
    assert.match(typed, /geoSuggestions\.value = \[\]; geoBusy\.value = false; return;/);
    const apply = form.slice(form.indexOf('function applySuggestion'), form.indexOf('// A local place or intersection'));
    assert.match(apply, /geoBusy\.value = false;/);
    assert.match(form.slice(form.indexOf('async function doGeocode')), /geoBusy\.value = false;\s+geoFailed\.value = true;/);
});

test('the line says what to do, in plain words', () => {
    assert.equal(BUSY_LINE, 'Address search is busy. Press Search in a moment.');
});

// The map-click lookup (reverse) is the same defect: the 1.8.4 limit answered `limited` and the form showed a blank address.
test('both reverse lookups pass the server\'s limited flag to the form (red on 1.8.4: both dropped it)', () => {
    const addressing = read('../lib/addressing.ts');
    assert.match(addressing.slice(addressing.indexOf('export interface ReverseResult'), addressing.indexOf('// ── Lookups')), /limited\?: boolean;/);
    assert.match(addressing, /settings: r\.settings \?\? \{ enabled: false \},\s+limited: r\.limited === true,/, 'the local address route answer');
    const client = read('../lib/takcad-client.ts');
    assert.match(client, /export async function reverseSearch\(lat: number, lon: number\): Promise<\{ suggestion: GeocodeSuggestion \| null; limited: boolean \}>/);
    assert.match(client, /limited: resp\.limited === true \};\s+\}\s+export async function reverseGeocode/, 'the TAK-CAD proxy answer');
    assert.match(client, /export async function reverseGeocode\(lat: number, lon: number\): Promise<GeocodeSuggestion \| null> \{\s+return \(await reverseSearch\(lat, lon\)\)\.suggestion;/);
});

test('a map click asks again on every lookup route and shows one line when nothing was found because of the limit', () => {
    const form = read('../components/IncidentForm.vue');
    assert.ok(form.includes(`data-test='click-busy'`));
    assert.ok(form.includes('{{ BUSY_CLICK_LINE }}'));
    const click = form.slice(form.indexOf('function pickOnMap'), form.indexOf('onMounted(async'));
    assert.match(click, /askAgain\(local, current\)/, 'local address route');
    assert.equal(click.split('askAgain(legacy, current)').length - 1, 2, 'TAK-CAD mode and the fallback for an older server');
    assert.match(click, /clickBusy\.value = !best && found\.limited;/, 'only when nothing was found: a local match still shows');
    // A newer click replaces the line, and the retry must be for the point still on the map.
    assert.match(click, /const current = \(\) => form\.lat === clickLat && form\.lon === clickLon;/);
    assert.match(click, /clickBusy\.value = false;\s+const current/);
    // The line also goes away when the dispatcher types or picks an address instead.
    assert.match(form.slice(form.indexOf('function onGeoInput')), /^function onGeoInput\(\) \{\s+clearTimeout\(geoDebounce\);\s+clickBusy\.value = false;/);
    assert.match(form.slice(form.indexOf('function applySuggestion'), form.indexOf('async function fillFromPublic')), /clickBusy\.value = false;/);
});

test('a limited map click does not also say "No address found near that point" (nothing was looked up)', () => {
    const form = read('../components/IncidentForm.vue');
    assert.match(form, /v-if='match && !clickBusy'\s+class='border rounded px-2 py-1 mb-1 small d-flex flex-column gap-1'\s+data-test='geo-match'/);
});

test('the map-click line says what to do: there is no Search to press after a click', () => {
    assert.equal(BUSY_CLICK_LINE, 'Address search is busy. Click the map again in a moment.');
});
