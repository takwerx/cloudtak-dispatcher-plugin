// Two fixes from the review, run with stand-ins for the server (plain node, no CloudTAK):
//   1. a note or a caller change on an incident somebody else just closed does not put its marker back;
//   2. a list the poll asked for before this browser saved an incident does not undo that save, and only
//      one list request runs at a time.
//   node --test plugin/test/*.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const src = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const actionsSrc = src('lib/incident-actions.ts');
const pollSrc = src('lib/incident-poll.ts');

// One function, cut out of its file by its first line (it ends at the first "}" in column one).
function cut(text: string, firstLine: string): string {
    const at = text.indexOf(firstLine);
    assert.notEqual(at, -1, `not found: ${firstLine}`);
    return text.slice(at, text.indexOf('\n}\n', at) + 3).replace(/^export /, '');
}
const plain = (ts: string) => stripTypeScriptTypes(ts);
const tick = () => new Promise<void>(r => setImmediate(r));

interface Inc { id: string; event_id: string; status: string }
const inc = (id: string, status = 'active', event_id = 'ev1'): Inc => ({ id, event_id, status });

// ── 1. The marker ─────────────────────────────────────────────────────────────

function markerHarness() {
    const sent: Inc[] = [];
    const resendMarker = new Function('showIncident', 'markerFor', `${plain(cut(actionsSrc, 'async function resendMarker('))}; return resendMarker;`)(
        async (_map: unknown, marker: Inc) => { sent.push(marker); },
        (i: Inc) => i,
    ) as (ctx: unknown, updated: Inc) => Promise<void>;
    const ctx = { mapStore: {}, eventFor: () => null };
    return { sent, resendMarker, ctx };
}

test('the marker of an active incident is sent again; the marker of a closed one is not', async () => {
    const h = markerHarness();
    await h.resendMarker(h.ctx, inc('a', 'active'));
    assert.deepEqual(h.sent.map(i => i.id), ['a']);
    await h.resendMarker(h.ctx, inc('b', 'closed'));
    assert.deepEqual(h.sent.map(i => i.id), ['a'], 'nothing goes out for an incident somebody else closed');
});

test('wiring: a note, a caller change and the unit buttons reach the marker only through resendMarker', () => {
    for (const name of ['addNoteAction', 'callerAction', 'assignAction', 'unitStatusAction', 'removeUnitAction', 'reopenAction']) {
        const fn = cut(actionsSrc, `export async function ${name}(`);
        assert.match(fn, /await resendMarker\(ctx, updated\);/, name);
        assert.doesNotMatch(fn, /showIncident\(/, name);
    }
    // showIncident is called in one place only, behind the check.
    assert.equal(actionsSrc.split('showIncident(').length - 1, 1);
    // Close tells the field itself; reopen saves status 'active', so its marker goes out.
    assert.match(cut(actionsSrc, 'export async function closeAction('), /await closeIncidentInField\(ctx\.mapStore, markerFor\(updated, ctx\.eventFor\(updated\)\)\);/);
    assert.match(cut(actionsSrc, 'export async function reopenAction('), /patchIncident\(inc\.id, \{ status: 'active', \.\.\.kept \}\)/);
});

// ── 2. The poll ───────────────────────────────────────────────────────────────

// The real loadIncidents (and the 15 s tick, and applyIncident), with a list request this test answers by hand.
function pollHarness() {
    const store: { activeEvent: { id: string } | null; incidents: Inc[] } = { activeEvent: { id: 'ev1' }, incidents: [] };
    const requests: { eventId: string; reply: (list: Inc[]) => void; fail: () => void }[] = [];
    const listIncidents = (eventId: string) => new Promise<Inc[]>((resolve, reject) => {
        requests.push({ eventId, reply: resolve, fail: () => reject(new Error('network')) });
    });
    const body = pollSrc.slice(pollSrc.indexOf('let writes = 0;'), pollSrc.indexOf('// The Dispatcher Settings'));
    const made = new Function('dispatcherStore', 'listIncidents', `
        ${plain(body.replace(/^export /gm, ''))}
        ${plain(cut(actionsSrc, 'export function applyIncident('))}
        return { loadIncidents, pollIncidents, applyIncident };
    `)(store, listIncidents) as { loadIncidents: () => Promise<void>; pollIncidents: () => void; applyIncident: (i: Inc) => void };
    return { store, requests, ...made };
}

test('a list asked for before a save is dropped, and a newer list is fetched', async () => {
    const h = pollHarness();
    h.store.incidents = [inc('a')];
    let done = false;
    h.loadIncidents().then(() => { done = true; });
    assert.equal(h.requests.length, 1);

    h.applyIncident(inc('a', 'closed'));        // the dispatcher closes it while the list is on its way
    h.requests[0].reply([inc('a', 'active')]);  // the old list lands
    await tick();
    assert.equal(h.store.incidents[0].status, 'closed', 'the save is not undone');
    assert.equal(h.requests.length, 2, 'the list is asked for again');
    assert.equal(done, false);

    h.requests[1].reply([inc('a', 'closed'), inc('b')]);
    await tick();
    assert.deepEqual(h.store.incidents.map(i => `${i.id}:${i.status}`), ['a:closed', 'b:active']);
    assert.equal(done, true);
});

test('a new incident put on the board by hand counts as a save too', async () => {
    const h = pollHarness();
    h.pollIncidents();
    h.applyIncident(inc('new'));
    h.requests[0].reply([]);  // asked for before the incident existed
    await tick();
    assert.deepEqual(h.store.incidents.map(i => i.id), ['new']);
    const saved = /function onStandaloneSaved\([^)]*\) \{([^]*?)\n\}/.exec(src('components/IncidentListView.vue'))?.[1] ?? '';
    assert.match(saved, /applyIncident\(inc\);/);
    assert.doesNotMatch(saved, /incidents\.push\(/);
});

test('saves that keep coming do not make a loop: one more request, then the next poll', async () => {
    const h = pollHarness();
    let done = false;
    h.loadIncidents().then(() => { done = true; });
    h.applyIncident(inc('a'));
    h.requests[0].reply([]);
    await tick();
    h.applyIncident(inc('b'));
    h.requests[1].reply([inc('a')]);
    await tick();
    assert.equal(h.requests.length, 2, 'no third request');
    assert.equal(done, true);
    assert.deepEqual(h.store.incidents.map(i => i.id), ['a', 'b'], 'the board keeps what was saved');

    h.pollIncidents();  // the next tick reads normally
    h.requests[2].reply([inc('a'), inc('b'), inc('c')]);
    await tick();
    assert.equal(h.store.incidents.length, 3);
});

test('a list with no save in between is put on the board; a failed request keeps the old one', async () => {
    const h = pollHarness();
    h.applyIncident(inc('a'));  // a save from before the request does not matter
    const first = h.loadIncidents();
    h.requests[0].reply([inc('a'), inc('b')]);
    await first;
    assert.equal(h.store.incidents.length, 2);

    const second = h.loadIncidents();
    h.requests[1].fail();
    await second;
    assert.equal(h.store.incidents.length, 2);
    assert.equal(h.requests.length, 2);
});

test('poll ticks that overlap make one request', async () => {
    const h = pollHarness();
    h.pollIncidents();
    h.pollIncidents();  // 15 s later the first is still running
    h.pollIncidents();
    assert.equal(h.requests.length, 1);
    h.requests[0].reply([inc('a')]);
    await tick();
    assert.equal(h.requests.length, 1, 'nothing was waiting behind it');
    h.pollIncidents();
    assert.equal(h.requests.length, 2, 'the next tick asks again');
});

test('a caller that waits for the list gets one asked for after its call; never two requests at once', async () => {
    const h = pollHarness();
    h.pollIncidents();  // the poll is on its way (it left before the refusal below)
    const order: string[] = [];
    const a = h.loadIncidents().then(() => { order.push(`a sees ${h.store.incidents.map(i => i.id).join()}`); });
    const b = h.loadIncidents().then(() => { order.push('b'); });
    assert.equal(h.requests.length, 1, 'not started beside the running one');

    h.requests[0].reply([inc('old')]);
    await tick();
    assert.deepEqual(order, [], 'the list from before the call is not what the callers wait for');
    assert.equal(h.requests.length, 2, 'one request for both callers');

    h.pollIncidents();  // a tick in between joins it
    assert.equal(h.requests.length, 2);
    h.requests[1].reply([inc('fresh')]);
    await Promise.all([a, b]);
    assert.deepEqual(order, ['a sees fresh', 'b']);
    assert.equal(h.requests.length, 2);
});

test('a reply for another Event is dropped', async () => {
    const h = pollHarness();
    // A function, not h.store.incidents itself: assert.deepEqual below narrows that to never[] for the type check.
    const ids = () => h.store.incidents.map(i => i.id);
    h.store.incidents = [inc('a')];
    const first = h.loadIncidents();
    h.store.activeEvent = { id: 'ev2' };  // Switch event
    h.store.incidents = [];
    const second = h.loadIncidents();     // what restartIncidentPoll does
    h.requests[0].reply([inc('a')]);
    await first;
    assert.deepEqual(h.store.incidents, [], 'the old Event\'s list is not shown');
    await tick();
    assert.equal(h.requests.length, 2);
    assert.equal(h.requests[1].eventId, 'ev2', 'the new Event is asked for once the old request is done');
    h.requests[1].reply([inc('z', 'active', 'ev2')]);
    await second;
    assert.deepEqual(ids(), ['z']);

    // A save answered after the switch is not put on the new board either.
    h.applyIncident(inc('a', 'closed', 'ev1'));
    assert.deepEqual(ids(), ['z']);
});

test('wiring: the timer uses the tick, and every save on the board is counted', () => {
    assert.equal(pollSrc.split('setInterval(pollIncidents, POLL_MS)').length - 1, 2);
    assert.doesNotMatch(pollSrc, /setInterval\(loadIncidents/);
    assert.match(actionsSrc, /export function applyIncident\(updated: DispatcherIncident\): void \{\s+incidentWritten\(\);/);
    // No import cycle: the poll does not know the actions.
    assert.doesNotMatch(pollSrc, /^import .*incident-actions/m);
});
