// Proof tests for the broadcast-to-channel delivery (ops #410): the logic that lives in code,
// not on screen. Run: node --import ./.github/ci/tests/register.mjs --test .github/ci/tests/
// Needs node 22.18+ (runs the plugin's .ts files directly).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const fd = await import('../../../plugin/lib/field-delivery.ts')
const mm = await import('../../../plugin/lib/map-marker.ts')
const cw = await import('../../../plugin/lib/closed-window.ts')
const cc = await import('../../../plugin/lib/contacts-client.ts')

const MINUTE = 60 * 1000
const incident = (over = {}) => ({
    uid: 'inc-1', number: '26-001', name: 'Structure Fire', type: 'Fire', address: '1 Main St',
    lat: 44.5, lon: -123.2, time: '2026-11-01T20:00:00.000Z', dispatcher: 'Dana', details: 'smoke showing',
    delivery: 'broadcast', channel: 'TAKDEV-EMU', coreEventId: null, closedAt: null, ...over,
})
const mapStore = () => {
    const ops = []
    return { ops, worker: { db: {
        add: async (feat, o) => { ops.push({ op: 'add', feat, o }) },
        remove: async (uid, o) => { ops.push({ op: 'remove', uid, o }) },
    } } }
}
const calls = () => globalThis.__calls
const writes = () => calls().filter(c => c.method !== 'GET')
const respond = (url, opts) => {
    if (url.startsWith('/api/marti/group')) return { data: [{ name: 'OTHER', bitpos: 3 }, { name: 'TAKDEV-EMU', bitpos: 7 }] }
    if (url === '/api/core/event' && opts.method === 'POST') return { id: 'core-1' }
    if (url.startsWith('/api/dispatcher/incidents/')) return { incident: {} }
    return {}
}

beforeEach(() => { globalThis.__calls = []; globalThis.__chats = []; globalThis.__respond = respond })

// --- delivery choice -------------------------------------------------------------------------

test('broadcast: showIncident creates one Core Event shared with the channel and draws no plugin marker', async () => {
    const ms = mapStore()
    await fd.showIncident(ms, incident({ uid: 'b-new' }))
    assert.deepEqual(ms.ops, [], 'no DataSync marker may be dropped for a broadcast incident')
    const post = writes().filter(c => c.url === '/api/core/event')
    assert.equal(post.length, 1, 'exactly one Core Event is created')
    assert.deepEqual(post[0].body.channels, [7], 'shared with the channel bitpos')
    assert.equal(post[0].body.editable, true)
    assert.equal(post[0].body.ended, null)
    assert.equal(post[0].body.name, '26-001 Structure Fire')
    assert.deepEqual(post[0].body.geometry.coordinates, [-123.2, 44.5])
    assert.equal(post[0].body.metadata.incident, 'b-new')
    // the new Core Event id is saved on the incident so later updates PATCH instead of creating again
    const save = writes().find(c => c.url === '/api/dispatcher/incidents/b-new')
    assert.deepEqual(save.body, { core_event_id: 'core-1' }, 'the Core Event id is saved back on the incident')
})

test('broadcast: never asks for a DataSync feed (no feed log, no feed chat, no mission calls)', async () => {
    await mm.postMissionCallLog('', incident())
    await mm.postFeedChat(mapStore(), { guid: '', name: '' }, 'hello')
    assert.equal(calls().length, 0, 'an empty feed makes no request')
    assert.equal(globalThis.__chats.length, 0, 'an empty feed sends no chat')
    await fd.showIncident(mapStore(), incident({ uid: 'b-nofeed', feedGuid: undefined }))
    assert.ok(!calls().some(c => c.url.includes('/missions')), 'no mission/feed request in broadcast mode')
})

test('feed log and feed chat still work for a real DataSync feed', async () => {
    await mm.postMissionCallLog('My Feed', incident())
    assert.equal(calls()[0].url, '/api/marti/missions/My%20Feed/log')
    await mm.postFeedChat(mapStore(), { guid: 'g-1', name: 'My Feed' }, 'hello')
    assert.deepEqual(globalThis.__chats, [{ guid: 'g-1', name: 'My Feed', message: 'hello' }])
})

test('broadcast: a second update PATCHes the same Core Event, never creates another', async () => {
    const ms = mapStore()
    await fd.showIncident(ms, incident({ uid: 'b-twice' }))
    await fd.showIncident(ms, incident({ uid: 'b-twice', name: 'Structure Fire (2nd alarm)' }))   // board hasn't returned the id yet
    const posts = writes().filter(c => c.method === 'POST' && c.url === '/api/core/event')
    assert.equal(posts.length, 1, 'one create only')
    const patch = writes().find(c => c.method === 'PATCH' && c.url === '/api/core/event/core-1')
    assert.ok(patch, 'second update goes to the known Core Event')
})

test('broadcast: updating a known Core Event sends no channels or editable (403 for non-creators)', async () => {
    await fd.showIncident(mapStore(), incident({ coreEventId: 'core-9' }))
    const patch = writes().find(c => c.url === '/api/core/event/core-9')
    assert.equal(patch.method, 'PATCH')
    assert.ok(!('channels' in patch.body), 'channels must not be sent on update')
    assert.ok(!('editable' in patch.body), 'editable must not be sent on update')
    assert.ok(!calls().some(c => c.url.startsWith('/api/marti/group')), 'no channel lookup needed on update')
})

test('broadcast without a channel is refused before anything is sent', async () => {
    await assert.rejects(fd.showIncident(mapStore(), incident({ uid: 'b-nochan', channel: null })), /no channel/)
    assert.equal(writes().length, 0)
})

test('unknown channel is refused and the channel list is re-read next time', async () => {
    await assert.rejects(fd.showIncident(mapStore(), incident({ uid: 'b-badchan', channel: 'NOPE' })), /not found/)
    assert.equal(writes().length, 0)
    const before = calls().filter(c => c.url.startsWith('/api/marti/group')).length
    await fd.showIncident(mapStore(), incident({ uid: 'b-goodchan' }))
    assert.equal(calls().filter(c => c.url.startsWith('/api/marti/group')).length, before + 1)
})

test('datasync: showIncident drops the plugin marker and touches no Core Event', async () => {
    const ms = mapStore()
    await fd.showIncident(ms, incident({ delivery: 'datasync', feedGuid: 'feed-1', channel: null }))
    assert.equal(ms.ops.length, 1)
    assert.equal(ms.ops[0].op, 'add')
    assert.deepEqual(ms.ops[0].feat.origin, { mode: 'Mission', mode_id: 'feed-1' })
    assert.equal(calls().length, 0)
    // an incident with no delivery field at all (older rows) is DataSync too
    const ms2 = mapStore()
    await fd.showIncident(ms2, incident({ delivery: undefined }))
    assert.equal(ms2.ops.length, 1)
    assert.equal(calls().length, 0)
})

test('long names are cut to the 64 characters CloudTAK allows', async () => {
    await fd.showIncident(mapStore(), incident({ uid: 'b-long', name: 'x'.repeat(100) }))
    assert.equal(writes().find(c => c.url === '/api/core/event').body.name.length, 64)
})

// --- close / reopen / withdraw ---------------------------------------------------------------

test('close: name starts with CLOSED and ended is closed time + 60 minutes', async () => {
    const closedAt = '2026-11-01T21:00:00.000Z'
    await fd.closeIncidentInField(mapStore(), incident({ coreEventId: 'core-2', closedAt }))
    const patch = writes().find(c => c.url === '/api/core/event/core-2')
    assert.equal(patch.body.name, 'CLOSED 26-001 Structure Fire')
    assert.equal(patch.body.ended, new Date(Date.parse(closedAt) + 60 * MINUTE).toISOString())
})

test('close: the admin-set window (closed_marker_minutes) replaces the 60 minutes; 0 ends a minute from now', async () => {
    const closedAt = '2026-11-01T21:00:00.000Z'
    try {
        cw.setClosedMarkerMinutes(cw.closedMarkerMinutesFrom({ closed_marker_minutes: 15 }))
        await fd.closeIncidentInField(mapStore(), incident({ coreEventId: 'core-2a', closedAt }))
        assert.equal(writes().find(c => c.url === '/api/core/event/core-2a').body.ended,
            new Date(Date.parse(closedAt) + 15 * MINUTE).toISOString())

        cw.setClosedMarkerMinutes(1440)
        await fd.closeIncidentInField(mapStore(), incident({ coreEventId: 'core-2b', closedAt }))
        assert.equal(writes().find(c => c.url === '/api/core/event/core-2b').body.ended,
            new Date(Date.parse(closedAt) + 1440 * MINUTE).toISOString())

        const t0 = Date.now()
        cw.setClosedMarkerMinutes(0)
        await fd.closeIncidentInField(mapStore(), incident({ coreEventId: 'core-2c', closedAt }))
        const ended = Date.parse(writes().find(c => c.url === '/api/core/event/core-2c').body.ended)
        assert.ok(ended >= t0 + 59 * 1000 && ended <= Date.now() + 61 * 1000, 'about a minute out, not in the past')

        // a withdraw of that 0-minute close must not push `ended` back out
        await fd.withdrawIncident(mapStore(), incident({ coreEventId: 'core-2c', closedAt }))
        assert.equal(writes().filter(c => c.url === '/api/core/event/core-2c').length, 1)
    } finally {
        cw.setClosedMarkerMinutes(cw.CLOSED_MARKER_MINUTES_DEFAULT)
    }
})

test('close with no closedAt yet stamps now, so ended is about an hour out', async () => {
    const t0 = Date.now()
    await fd.closeIncidentInField(mapStore(), incident({ coreEventId: 'core-3' }))
    const ended = Date.parse(writes().find(c => c.url === '/api/core/event/core-3').body.ended)
    assert.ok(ended >= t0 + 60 * MINUTE && ended <= Date.now() + 60 * MINUTE)
})

test('reopen: the CLOSED prefix goes and ended is cleared (null)', async () => {
    await fd.showIncident(mapStore(), incident({ coreEventId: 'core-4', closedAt: null }))
    const patch = writes().find(c => c.url === '/api/core/event/core-4')
    assert.equal(patch.body.name, '26-001 Structure Fire')
    assert.equal(patch.body.ended, null, 'null is sent so CloudTAK clears ended')
    assert.ok('ended' in patch.body)
})

test('close in datasync mode still removes the marker (as before)', async () => {
    const ms = mapStore()
    await fd.closeIncidentInField(ms, incident({ delivery: 'datasync' }))
    assert.deepEqual(ms.ops, [{ op: 'remove', uid: 'inc-1', o: { mission: true } }])
    assert.equal(calls().length, 0)
})

test('withdraw: ends the Core Event about a minute out', async () => {
    const t0 = Date.now()
    await fd.withdrawIncident(mapStore(), incident({ coreEventId: 'core-5' }))
    const patch = writes().find(c => c.url === '/api/core/event/core-5')
    assert.deepEqual(Object.keys(patch.body), ['ended'])
    const ended = Date.parse(patch.body.ended)
    assert.ok(ended >= t0 + 59 * 1000 && ended <= Date.now() + 61 * 1000)
})

test('withdraw never pushes a closed incident\'s end time later', async () => {
    const closedAt = new Date(Date.now() - 59 * MINUTE).toISOString()   // ends in about 1 minute or less
    await fd.withdrawIncident(mapStore(), incident({ coreEventId: 'core-6', closedAt }))
    assert.equal(writes().length, 0)
    const longClosed = new Date(Date.now() - 5 * MINUTE).toISOString()   // ends in 55 minutes: pull it in
    await fd.withdrawIncident(mapStore(), incident({ coreEventId: 'core-6', closedAt: longClosed }))
    assert.equal(writes().length, 1)
})

test('withdraw goes by the end time the Core Event really has, not by today\'s window', async () => {
    // closed 10 minutes ago under a 5-minute window, so its marker ended 5 minutes ago; the admin has
    // since set the window to 60 minutes. A recomputed end time (closed + 60) would look "later
    // than a minute from now" and pull the dead marker back onto devices for a minute.
    const closedAt = new Date(Date.now() - 10 * MINUTE).toISOString()
    const stored = new Date(Date.parse(closedAt) + 5 * MINUTE).toISOString()
    globalThis.__respond = (url, opts) => url === '/api/core/event/core-7' && opts.method === 'GET' ? { ended: stored } : respond(url, opts)
    await fd.withdrawIncident(mapStore(), incident({ coreEventId: 'core-7', closedAt }))
    assert.equal(writes().length, 0, 'an already-ended marker is left alone')

    // stored end time is far out (closed a minute ago under a 60-minute window): still pulled in
    const closedNow = new Date(Date.now() - MINUTE).toISOString()
    const farOut = new Date(Date.parse(closedNow) + 60 * MINUTE).toISOString()
    globalThis.__respond = (url, opts) => url === '/api/core/event/core-8' && opts.method === 'GET' ? { ended: farOut } : respond(url, opts)
    await fd.withdrawIncident(mapStore(), incident({ coreEventId: 'core-8', closedAt: closedNow }))
    assert.equal(writes().filter(c => c.url === '/api/core/event/core-8').length, 1)

    // CloudTAK can't be read: fall back to the end time the current window gives
    globalThis.__respond = (url, opts) => { if (opts.method === 'GET') throw new Error('offline'); return respond(url, opts) }
    await fd.withdrawIncident(mapStore(), incident({ coreEventId: 'core-9', closedAt: new Date(Date.now() - 59 * MINUTE).toISOString() }))
    assert.equal(writes().filter(c => c.url === '/api/core/event/core-9').length, 0)
})

test('withdraw with no Core Event does nothing', async () => {
    await fd.withdrawIncident(mapStore(), incident({ uid: 'never-sent' }))
    assert.equal(calls().length, 0)
})

// --- remarks / marker --------------------------------------------------------------------------

test('buildRemarks joins type, start, dispatcher and details, skipping blanks', () => {
    const r = mm.buildRemarks(incident())
    assert.match(r, /^Fire \| Start: \d\d:\d\d \| Dispatcher: Dana \| smoke showing$/)
    assert.equal(mm.buildRemarks(incident({ dispatcher: '', details: '' })).split(' | ').length, 2)
})

// --- both features together (caller details from ops #403 + broadcast from ops #410) ----------

test('broadcast + caller details: the Core Event remarks carry the caller, and clearing it removes it', async () => {
    await fd.showIncident(mapStore(), incident({ uid: 'b-caller', coreEventId: 'core-5',
        callers: [{ name: 'Pat Doe', phone: '+1 555 010 2999', primary: true }] }))
    const withCaller = writes().find(c => c.method === 'PATCH' && c.url === '/api/core/event/core-5')
    assert.match(withCaller.body.remarks, /\| Caller: Pat Doe · \+1 555 010 2999 \|/)
    globalThis.__calls = []
    await fd.showIncident(mapStore(), incident({ uid: 'b-caller', coreEventId: 'core-5', callers: [] }))
    const cleared = writes().find(c => c.method === 'PATCH' && c.url === '/api/core/event/core-5')
    assert.ok(!/Caller/.test(cleared.body.remarks), 'a cleared caller (or Caller Details off) leaves no caller in the remarks')
})

test('broadcast + two callers: the Core Event remarks carry both, primary first, on create and on update', async () => {
    const callers = [
        { name: 'Sam Lee', phone: '555 010 3000', note: 'neighbour', primary: false },
        { name: 'Pat Doe', phone: '+1 555 010 2999', primary: true },
    ]
    const expected = /\| Callers: Pat Doe · \+1 555 010 2999 \(primary\); Sam Lee · 555 010 3000 — neighbour \|/
    await fd.showIncident(mapStore(), incident({ uid: 'b-two', callers }))
    const post = writes().find(c => c.method === 'POST' && c.url === '/api/core/event')
    assert.match(post.body.remarks, expected, 'create carries both callers, primary first')
    globalThis.__calls = []
    await fd.showIncident(mapStore(), incident({ uid: 'b-two', coreEventId: 'core-9', callers }))
    const patch = writes().find(c => c.method === 'PATCH' && c.url === '/api/core/event/core-9')
    assert.match(patch.body.remarks, expected, 'an update carries both callers too')
    globalThis.__calls = []
    await fd.showIncident(mapStore(), incident({ uid: 'b-two', coreEventId: 'core-9', callers: callers.slice(0, 1) }))
    const one = writes().find(c => c.method === 'PATCH' && c.url === '/api/core/event/core-9')
    assert.ok(!/Pat Doe/.test(one.body.remarks) && /Caller: Sam Lee/.test(one.body.remarks), 'removing the primary leaves the other caller only')
})

// --- TAK-CAD routes: who may use a connection (ops #1201) -------------------------------------
// Loads the real server/plugin-takcad.ts. CloudTAK's auth, node-tak and typebox are the stand-ins in
// ./stubs; the access rule in stubs/cloudtak-auth.mjs is a copy of CloudTAK's own Auth.is_connection.

const takcad = await import('../../../server/plugin-takcad.ts')

const ROUTES = ['GET /marti/plugins/takcad/submit', 'POST /marti/plugins/takcad/submit',
    'PUT /marti/plugins/takcad/submit/result', 'DELETE /marti/plugins/takcad/submit']

const loadRoutes = async () => {
    const routes = {}
    const schema = {}
    for (const m of ['get', 'post', 'put', 'delete']) {
        schema[m] = async (path, _opts, handler) => { routes[`${m.toUpperCase()} ${path}`] = handler }
    }
    await takcad.default(schema, { server: { api: 'https://tak.example:8443' },
        // The admin's "who can use the Dispatcher" list, read per request (ops #1257): globalThis.__limit, none by default.
        pg: { execute: async () => globalThis.__limit === undefined ? [] : [{ value: globalThis.__limit }] },
        models: {
        Profile: { from: async (email) => globalThis.__profiles[email] },
        // Plain row lookup, as CloudTAK's model gives it.
        Connection: { from: async (id) => globalThis.__connections[id] },
    } })
    return routes
}

const callRoute = async (handler, query) => {
    const out = { status: 200, body: undefined }
    const res = { status(s) { out.status = s; return res }, json(b) { out.body = b; return res } }
    await handler({ query, body: { x: 1 } }, res)
    return out
}

const signIn = (email) => { globalThis.__caller = { email, is_admin: () => globalThis.__profiles[email]?.system_admin === true } }

beforeEach(() => {
    globalThis[Symbol.for('dispatcher.osm-allowance')] = undefined   // the public geocoder allowance starts full (ops #1599)
    globalThis.__tak = { clients: [], requests: [] }
    globalThis.__limit = undefined
    globalThis.__isConnectionShape = undefined   // CloudTAK's older Auth.is_connection unless a test says 'new' (ops #2663)
    globalThis.__isConnectionCalls = []
    globalThis.__authHasSecurity = true
    globalThis.__groupsByCert = {}
    globalThis.__connections = {
        5: { id: 5, agency: 100, auth: { cert: 'CERT-AGENCY-100', key: 'KEY-100' } },
        6: { id: 6, agency: 200, auth: { cert: 'CERT-AGENCY-200', key: 'KEY-200' } },
        7: { id: 7, agency: null, auth: { cert: 'CERT-NO-AGENCY', key: 'KEY-7' } },
    }
    globalThis.__profiles = {
        'sys@x': { email: 'sys@x', system_admin: true, auth: { cert: 'CERT-SYS', key: 'K' } },
        'agency100@x': { email: 'agency100@x', system_admin: false, agency_admin: [100], auth: { cert: 'CERT-OWN-100', key: 'K' } },
        'plain@x': { email: 'plain@x', system_admin: false, agency_admin: null, auth: { cert: 'CERT-OWN-PLAIN', key: 'K' } },
        'notyet@x': { email: 'notyet@x', system_admin: false, agency_admin: null, auth: null },
    }
})

// A function the plugin's own client calls, for each kind of route (the proxy refuses the others).
const FN_FOR = { GET: 'getIncidentMetadata', POST: 'updateIncident', PUT: 'insertIncident', DELETE: 'deleteIncident' }
const queryFor = (route, extra = {}) => ({ fn: FN_FOR[String(route).split(' ')[0]] ?? 'getIncidentMetadata', uid: 'u-1', ...extra })

test('TAK-CAD: all four proxy routes are registered', async () => {
    const routes = await loadRoutes()
    for (const r of ROUTES) assert.equal(typeof routes[r], 'function', `${r} is registered`)
})

// CloudTAK 14.21.1 changed Auth.is_connection from (config, req, opts, connectionid) to
// (config, req, connectionid, bind = {}) (ops #2663: tsc stopped the CloudTAK build with TS2345). The route must work
// on both, so each connection test below runs once per shape; the stand-in keeps the real function lengths (4 and 3).
const SHAPES = ['old', 'new']
const perShape = (name, fn) => {
    for (const shape of SHAPES) {
        test(`${name} [CloudTAK ${shape} Auth.is_connection]`, async () => {
            globalThis.__isConnectionShape = shape
            await fn(shape)
        })
    }
}

perShape('TAK-CAD: a user who does not administer the connection\'s agency is refused on every route, and nothing reaches TAK Server', async () => {
    const routes = await loadRoutes()
    for (const who of ['plain@x', 'agency100@x']) {
        signIn(who)
        for (const r of ROUTES) {
            // agency100 may use connection 5 but not 6 (other agency) or 7 (no agency); plain may use none
            const refused = who === 'plain@x' ? [5, 6, 7] : [6, 7]
            for (const id of refused) {
                globalThis.__tak = { clients: [], requests: [] }
                const out = await callRoute(routes[r], queryFor(r, { connection: id }))
                assert.equal(out.status, 401, `${who} on ${r} connection ${id}: refused`)
                assert.deepEqual(globalThis.__tak.requests, [], `${who} on ${r} connection ${id}: no request sent to TAK Server`)
                assert.deepEqual(globalThis.__tak.clients, [], `${who} on ${r} connection ${id}: no certificate used`)
            }
        }
    }
})

perShape('TAK-CAD: an agency admin and a system admin can use the connections they administer, with that connection\'s certificate', async () => {
    const routes = await loadRoutes()
    for (const r of ROUTES) {
        signIn('agency100@x')
        globalThis.__tak = { clients: [], requests: [] }
        let out = await callRoute(routes[r], queryFor(r, { connection: 5 }))
        assert.equal(out.status, 200, `agency admin on ${r}`)
        assert.deepEqual(globalThis.__tak.requests.map(q => q.cert), ['CERT-AGENCY-100'], `agency admin on ${r} uses connection 5's certificate`)

        signIn('sys@x')
        for (const [id, cert] of [[5, 'CERT-AGENCY-100'], [6, 'CERT-AGENCY-200'], [7, 'CERT-NO-AGENCY']]) {
            globalThis.__tak = { clients: [], requests: [] }
            out = await callRoute(routes[r], queryFor(r, { connection: id }))
            assert.equal(out.status, 200, `system admin on ${r} connection ${id}`)
            assert.deepEqual(globalThis.__tak.requests.map(q => q.cert), [cert], `system admin on ${r} connection ${id} uses its certificate`)
        }
    }
})

// Proof for ops #2663: the call arrives in the shape the installed CloudTAK expects. On the base branch the route
// always sends (config, req, {}, id): the [new] leg gets {} where it expects the id and fails, as tsc did at build time.
perShape('TAK-CAD: the connection check is called the way the installed CloudTAK declares it', async (shape) => {
    const routes = await loadRoutes()
    signIn('sys@x')
    for (const r of ROUTES) {
        globalThis.__isConnectionCalls = []
        globalThis.__tak = { clients: [], requests: [] }
        const out = await callRoute(routes[r], queryFor(r, { connection: 5 }))
        assert.equal(out.status, 200, `${r} on a ${shape} CloudTAK`)
        assert.equal(globalThis.__isConnectionCalls.length, 1, `${r}: one connection check`)
        const call = globalThis.__isConnectionCalls[0]
        assert.equal(call.shape, shape, `${r}: the call matches the ${shape} signature`)
        assert.equal(call.connectionid, 5, `${r}: the connection id is the number from ?connection=`)
        if (shape === 'old') assert.deepEqual(call.opts, {}, `${r}: old CloudTAK gets an empty opts object`)
    }
    // And with no ?connection= nothing is checked against a connection at all.
    globalThis.__isConnectionCalls = []
    await callRoute(routes[ROUTES[0]], queryFor(ROUTES[0]))
    assert.deepEqual(globalThis.__isConnectionCalls, [], 'no connection check without ?connection=')
})

perShape('TAK-CAD: an unknown connection is still Item Not Found', async () => {
    const routes = await loadRoutes()
    signIn('sys@x')
    const out = await callRoute(routes[ROUTES[0]], queryFor(ROUTES[0], { connection: 99 }))
    assert.equal(out.status, 404)
})

// The one call that must stay behind the helper: any other Auth.is_connection( in server/ would put back the build
// error on CloudTAK 14.21.1+ (the plugin's own tsc check cannot run without a CloudTAK checkout).
test('server routes call Auth.is_connection only through the shape-picking helper (ops #2663)', async () => {
    const { readFileSync, readdirSync } = await import('node:fs')
    const dir = new URL('../../../server/', import.meta.url)
    for (const f of readdirSync(dir).filter(n => n.endsWith('.ts'))) {
        const src = readFileSync(new URL(f, dir), 'utf8')
        const direct = src.split('\n').filter(l => /\bAuth\.is_connection\s*\(/.test(l) && !/^\s*\/\//.test(l))
        assert.deepEqual(direct, [], `${f}: no direct Auth.is_connection( call`)
    }
    const takcad = readFileSync(new URL('plugin-takcad.ts', dir), 'utf8')
    assert.match(takcad, /auth\.is_connection\.length >= 4/, 'the helper picks the call by the declared length')
})

// ops #2663: CloudTAK 14.21.1 removed the default `security` every route used to get. @openaddresses/batch-schema then
// refuses, at API start, a route that declares none ("GET /x must declare security when securityHandlers are set"),
// and the CloudTAK API restarts in a loop (seen on a real box with CloudTAK 14.21.2). The strict stand-in below does
// the same refusal. The three route files are each loaded against a CloudTAK that has Auth.security (14.10 and later)
// and one that has none (older: it gives every route the default itself, so nothing may be declared there).
const ROUTE_FILES = ['plugin-dispatcher', 'plugin-addressing', 'plugin-takcad']
const registerAll = async (file, { strict }) => {
    const mod = await import(`../../../server/${file}.ts`)
    const seen = []
    const schema = {}
    for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
        schema[m] = async (path, opts) => {
            if (strict && !opts.security) throw new Error(`${m.toUpperCase()} ${path} must declare security when securityHandlers are set - use [] for a public route`)
            seen.push({ route: `${m.toUpperCase()} ${path}`, security: opts.security })
        }
    }
    await mod.default(schema, { server: { api: 'https://tak.example:8443' }, pg: { execute: async () => [] }, models: {} })
    return seen
}

for (const file of ROUTE_FILES) {
    test(`${file}: every route declares security on CloudTAK 14.21.1+ (it refuses a route that has none)`, async () => {
        globalThis.__authHasSecurity = true
        const seen = await registerAll(file, { strict: true })
        assert.ok(seen.length >= 6, `${file} registered its routes (${seen.length})`)
        for (const r of seen) assert.deepEqual(r.security, [{ bearerAuth: [] }], `${r.route} declares the users-only security`)
    })

    test(`${file}: on a CloudTAK with no Auth.security, no route declares one (the old default applies)`, async () => {
        globalThis.__authHasSecurity = false
        const seen = await registerAll(file, { strict: false })
        assert.ok(seen.length >= 6, `${file} registered its routes (${seen.length})`)
        for (const r of seen) assert.equal(r.security, undefined, `${r.route} declares nothing`)
    })
}

test('TAK-CAD: with no connection given, every route still uses the caller\'s own certificate (the way the plugin calls them)', async () => {
    const routes = await loadRoutes()
    for (const who of ['plain@x', 'agency100@x', 'sys@x']) {
        signIn(who)
        for (const r of ROUTES) {
            globalThis.__tak = { clients: [], requests: [] }
            const out = await callRoute(routes[r], queryFor(r))
            assert.equal(out.status, 200, `${who} on ${r}`)
            assert.deepEqual(globalThis.__tak.requests.map(q => q.cert), [globalThis.__profiles[who].auth.cert], `${who} on ${r} uses their own certificate`)
        }
    }
})

test('TAK-CAD: a function the plugin does not use is refused on every route, and nothing reaches TAK Server', async () => {
    const routes = await loadRoutes()
    signIn('plain@x')
    for (const r of ROUTES) {
        for (const fn of ['insertNote', 'deleteNote', 'setVehicleCallsign', 'getVehicleByCallsign', 'insertRole', 'nothing', '']) {
            globalThis.__tak = { clients: [], requests: [] }
            const out = await callRoute(routes[r], queryFor(r, { fn }))
            assert.equal(out.status, 400, `${r} fn=${fn || '(empty)'}: refused`)
            assert.deepEqual(globalThis.__tak.requests, [], `${r} fn=${fn}: no request sent to TAK Server`)
            assert.deepEqual(globalThis.__tak.clients, [], `${r} fn=${fn}: no certificate used`)
        }
    }
})

test('TAK-CAD: a signed-in user who has not logged in to CloudTAK yet is still told so, and a request with no sign-in is refused', async () => {
    const routes = await loadRoutes()
    signIn('notyet@x')
    const out = await callRoute(routes[ROUTES[0]], queryFor(ROUTES[0]))
    assert.equal(out.status, 401)
    assert.match(out.body.message, /not yet logged in/)
    globalThis.__caller = undefined
    const anon = await callRoute(routes[ROUTES[0]], queryFor(ROUTES[0], { connection: 5 }))
    assert.equal(anon.status, 401)
    assert.deepEqual(globalThis.__tak.requests, [])
})

// --- One sign-in check per request (ops #1563) ----------------------------------------------------
// requireDispatcherAccess already runs Auth.is_auth first. A second call right after it only made every
// request check the token twice, so a route that does it again is a bug. Still refused with no sign-in.

test('TAK-CAD: each route checks the sign-in once per request, and still refuses a request with none', async () => {
    const routes = await loadRoutes()
    const realFetch = globalThis.fetch
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => [], text: async () => '[]' })
    try {
        signIn('plain@x')
        const all = [...ROUTES, 'GET /takcad/geocode', 'GET /takcad/geocode/reverse']
        for (const r of all) {
            assert.equal(typeof routes[r], 'function', `${r} is registered`)
            globalThis.__isAuthCalls = 0
            const out = await callRoute(routes[r], queryFor(r, { q: 'Main St', lat: '44.5', lon: '-123.2' }))
            assert.equal(out.status, 200, `${r} works`)
            assert.equal(globalThis.__isAuthCalls, 1, `${r} checks the sign-in once`)
        }
        globalThis.__caller = undefined
        for (const r of all) {
            const out = await callRoute(routes[r], queryFor(r, { q: 'Main St', lat: '44.5', lon: '-123.2', connection: 5 }))
            assert.equal(out.status, 401, `${r} refuses a request with no sign-in`)
        }
    } finally { globalThis.fetch = realFetch }
})

// ops #1599: one signed-in user must not be able to send the server's whole allowance of public geocoder
// lookups (OpenStreetMap allows about one a second from one address and answered a test box's bursts with a
// block page). Over the allowance the answer is empty and says limited, never an error: the form falls back
// to the geocode proxy on any error. The per-person share and the refill over time are in
// plugin/test/osm-limit-server.test.ts (a clock it can move); this is the real routes.
test('geocode proxies: a burst across both routes sends 3 lookups on and answers the rest as limited, never as an error', async () => {
    const routes = await loadRoutes()
    const realFetch = globalThis.fetch
    let upstream = 0
    globalThis.fetch = async () => { upstream++; return { ok: true, status: 200, json: async () => [], text: async () => '[]' } }
    try {
        signIn('plain@x')
        const answers = []
        for (let i = 0; i < 25; i++) {
            const geo = i % 2 === 0
            answers.push(await callRoute(routes[geo ? 'GET /takcad/geocode' : 'GET /takcad/geocode/reverse'], { q: 'Main St', lat: '44.5', lon: '-123.2' }))
        }
        assert.ok(upstream >= 3 && upstream <= 4, `only the burst left the server (${upstream})`)
        assert.ok(answers.every(a => a.status === 200), 'never an error status')
        assert.equal(answers.filter(a => a.body.limited === true).length, 25 - upstream)
        assert.deepEqual(answers[24].body, { suggestions: [], limited: true })
        assert.deepEqual(answers[23].body, { suggestion: null, limited: true })
        assert.equal(answers[0].body.limited, undefined, 'a normal answer carries no flag')
        // The server-wide allowance is shared: another person asking right then is limited too ...
        signIn('agency100@x')
        assert.equal((await callRoute(routes['GET /takcad/geocode'], { q: 'Main St' })).body.limited, true)
        const before = upstream
        // ... and once it has refilled (a fresh start here), their own share lets them through.
        globalThis[Symbol.for('dispatcher.osm-allowance')] = undefined
        const other = await callRoute(routes['GET /takcad/geocode'], { q: 'Main St' })
        assert.equal(other.body.limited, undefined)
        assert.equal(upstream, before + 1)
        // A request with no sign-in is still refused, not counted.
        globalThis.__caller = undefined
        assert.equal((await callRoute(routes['GET /takcad/geocode'], { q: 'Main St' })).status, 401)
        // A long typed text is cut before it is sent on.
        signIn('third@x')
        let sent = ''
        globalThis.fetch = async (url) => { sent = String(url); return { ok: true, status: 200, json: async () => [], text: async () => '[]' } }
        await callRoute(routes['GET /takcad/geocode'], { q: 'x'.repeat(5000) })
        assert.ok(sent.length < 600, `a 5000 character text was sent on whole (${sent.length})`)
    } finally { globalThis.fetch = realFetch }
})

test('every server file: no sign-in check straight after the access check (the three routes files)', async () => {
    const { readFileSync } = await import('node:fs')
    for (const f of ['plugin-addressing.ts', 'plugin-dispatcher.ts', 'plugin-takcad.ts']) {
        const src = readFileSync(new URL(`../../../server/${f}`, import.meta.url), 'utf8')
        assert.ok(!/await requireDispatcherAccess\(config, req\);\s*\n\s*await Auth\.is_auth\(config, req\);/.test(src), `${f}: a route checks the token twice`)
        assert.ok(!/\}\s*else\s*\{\s*await Auth\.is_auth\(config, req\);/.test(src), `${f}: a settings branch checks the token a second time`)
    }
})

// --- Address loads: a big commit the page stops waiting on (#108) -------------------------------
// The server carries on with a commit whatever the page does. The page must not call a load that
// went live "Upload cancelled", and must not cancel it. The server side is address-load-db.test.mjs.

const addr = await import('../../../plugin/lib/addressing.ts')
const LOAD_URL = '/api/dispatcher/address/sources/s1/loads/l1'
const timedOut = () => { throw new Error(`Request timed out after 20000ms: ${LOAD_URL}/commit`) }
const noSleep = async () => {}
const answer = (states) => (url, opts) => {
    if (url === `${LOAD_URL}/commit`) return timedOut()
    if (url === LOAD_URL && opts.method === 'GET') return states.shift()
    return { ok: true }
}

test('address load: the commit and a web pull get far more than the 20 s default to finish', async () => {
    await addr.commitAddressLoad('s1', 'l1', { dropped: 0 })
    await addr.refreshAddressSource('s1')
    for (const c of calls()) assert.ok(c.timeout >= 10 * MINUTE, `${c.url} waits at least 10 minutes (got ${c.timeout})`)
})

test('address load: a commit the page lost the answer to, that the server finished, counts as loaded and is not cancelled', async () => {
    const source = { id: 's1', record_count: 1460000, status: 'ok', last_error: null }
    globalThis.__respond = answer([{ state: 'committing' }, { state: 'committing' }, { state: 'live', source, unresolved: [] }])
    const done = await addr.commitAndConfirm('s1', 'l1', { dropped: 0 }, { pollMs: 1, sleep: noSleep })
    assert.equal(done.source.record_count, 1460000)
    assert.ok(!calls().some(c => c.url.endsWith('/abort')), 'no abort is sent for a load that went live')
    assert.equal(calls().filter(c => c.url === LOAD_URL).length, 3, 'it asked the server until the commit was done')
})

test('address load: a commit that never reached the server is cancelled and the error shown', async () => {
    globalThis.__respond = answer([{ state: 'staged' }])
    await assert.rejects(addr.commitAndConfirm('s1', 'l1', {}, { pollMs: 1, sleep: noSleep }), /timed out/)
    assert.equal(calls().filter(c => c.url === `${LOAD_URL}/abort`).length, 1)
})

test('address load: a commit the server refused keeps the server\'s own reason (no extra abort)', async () => {
    globalThis.__respond = (url, opts) => {
        if (url === `${LOAD_URL}/commit`) throw new Error('The load has no usable rows; the previous data is kept')
        if (url === LOAD_URL && opts.method === 'GET') return { state: 'gone' }
        return {}
    }
    await assert.rejects(addr.commitAndConfirm('s1', 'l1', {}, { pollMs: 1, sleep: noSleep }), /no usable rows/)
    assert.ok(!calls().some(c => c.url.endsWith('/abort')), 'no abort overwrites the server\'s reason with Upload cancelled')
})

test('address load: the page gives up asking after the wait limit, and still sends no abort while the server is committing', async () => {
    globalThis.__respond = answer(Array.from({ length: 10 }, () => ({ state: 'committing' })))
    await assert.rejects(addr.commitAndConfirm('s1', 'l1', {}, { pollMs: 1, maxWaitMs: 5, sleep: noSleep }), /timed out/)
    assert.equal(calls().filter(c => c.url === LOAD_URL).length, 5)
    assert.ok(!calls().some(c => c.url.endsWith('/abort')))
})

// --- assignment and update chat messages on CloudTAK 14.0.x and 14.1.0 (ops #1211) -------------
// 14.1.0 (Chatroom Revamp) changed the chat code: a room is made with Chatroom.direct({uid, callsign})
// and send() takes (message, sender, opts). The plugin's old call (new Chatroom(callsign), send with a
// worker and a contact) fails the type check on 14.1.0 and the stub below throws the way 14.1.0 would.

const CONTACT = { uid: 'ANDROID-abc', callsign: 'Engine 7' }
const INC = { name: '26-001 Fire', address: '1 Main St' }
const SENDER = { uid: 'ANDROID-CloudTAK-tester', callsign: 'tester' }

const withChatroom = (version) => { globalThis.__chatroomVersion = version; globalThis.__sent = []; globalThis.__rooms = []; globalThis.__serverRefuses = false }

test('chat on CloudTAK 14.1.0: an assignment message goes to the contact\'s direct room, with two arguments', async () => {
    withChatroom('14.1.0')
    const ms = mapStore()
    await cc.sendAssignmentMessage(ms, CONTACT, INC)
    assert.equal(globalThis.__sent.length, 1, 'exactly one chat is sent')
    const [s] = globalThis.__sent
    assert.equal(s.version, '14.1.0')
    assert.equal(s.room, 'room-ANDROID-abc', 'sent to the direct room made for the contact uid')
    assert.equal(s.message, 'You have been assigned to: 26-001 Fire at 1 Main St. Incident on your map.')
    assert.deepEqual(s.sender, SENDER)
})

test('chat on CloudTAK 14.1.0: an update message reaches the same room as the assignment', async () => {
    withChatroom('14.1.0')
    await cc.sendAssignmentMessage(mapStore(), CONTACT, INC)
    await cc.sendUpdateMessage(mapStore(), CONTACT, { name: '26-001 Fire' }, 'Location changed to 2 Oak St')
    assert.equal(globalThis.__sent.length, 2)
    assert.equal(globalThis.__sent[1].room, globalThis.__sent[0].room, 'one room per contact, not a new room per message')
    assert.equal(globalThis.__sent[1].message, 'UPDATE \u2014 26-001 Fire: Location changed to 2 Oak St')
    assert.equal(globalThis.__rooms.length, 1)
})

test('chat on CloudTAK 14.1.0: a message the server refuses is reported to the caller, not lost silently', async () => {
    withChatroom('14.1.0')
    globalThis.__serverRefuses = true
    await assert.rejects(() => cc.sendAssignmentMessage(mapStore(), CONTACT, INC), /was not sent/)
})

test('chat on CloudTAK 14.0.x: still sent the old way (room named by callsign, worker and contact passed)', async () => {
    withChatroom('14.0.x')
    const ms = mapStore()
    await cc.sendAssignmentMessage(ms, CONTACT, INC)
    assert.equal(globalThis.__sent.length, 1)
    const [s] = globalThis.__sent
    assert.equal(s.version, '14.0.x')
    assert.equal(s.room, 'Engine 7')
    assert.equal(s.worker, ms.worker, 'the map worker is passed through')
    assert.deepEqual(s.recipient, CONTACT)
    assert.deepEqual(s.sender, SENDER)
})

// --- Who can use the Dispatcher (ops #1257) -----------------------------------------------------
// With the admin's list on, every TAK-CAD route refuses a user outside the listed TAK groups before it does
// anything, and TAK Server is asked nothing for the request. System admins and members get through as before.

test('limit on: a user outside the listed groups is refused on every TAK-CAD route, and nothing reaches TAK Server', async () => {
    const routes = await loadRoutes()
    globalThis.__limit = ['Fire Dispatch']
    globalThis.__groupsByCert = { 'CERT-OWN-100': ['EMS'] }
    signIn('agency100@x')
    for (const r of ROUTES) {
        globalThis.__tak = { clients: [], requests: [] }
        const out = await callRoute(routes[r], queryFor(r, { connection: 5 }))
        assert.equal(out.status, 403, `${r} is refused`)
        assert.deepEqual(globalThis.__tak.requests, [], `${r} sent nothing to TAK Server`)
    }
})

// --- CloudTAK deleted the Core Event (retention, CloudTAK 14.13.0; ops #1961) ----------------------
// std() keeps the server's message, not the status code: CloudTAK answers "Item Not Found" (404).

const gone = id => (url, opts) => { if (url === `/api/core/event/${id}` && opts.method === 'PATCH') throw new Error('Item Not Found'); return respond(url, opts) }
const savedWith = uid => writes().filter(c => c.url === `/api/dispatcher/incidents/${uid}`)

test('broadcast: a reopened incident whose Core Event was deleted gets a new one, and its id is saved', async () => {
    globalThis.__respond = gone('core-dead')
    await fd.showIncident(mapStore(), incident({ uid: 'r-1', coreEventId: 'core-dead' }))
    const created = writes().filter(c => c.method === 'POST' && c.url === '/api/core/event')
    assert.equal(created.length, 1, 'one new Core Event')
    assert.deepEqual(created[0].body.channels, [7], 'shared with the channel, as on the first send')
    assert.equal(created[0].body.editable, true)
    assert.equal(created[0].body.name, '26-001 Structure Fire')
    assert.deepEqual(savedWith('r-1').map(c => c.body), [{ core_event_id: 'core-1', replace_core_event_id: 'core-dead' }],
        'the new id is saved and the id CloudTAK lost is named')
    assert.equal(writes().filter(c => c.method === 'PATCH' && c.url === '/api/core/event/core-dead').length, 1, 'the old one was tried once')
})

test('broadcast: the next update, before the board shows the new id, goes to the new Core Event', async () => {
    globalThis.__respond = gone('core-dead-2')
    await fd.showIncident(mapStore(), incident({ uid: 'r-2', coreEventId: 'core-dead-2' }))
    globalThis.__calls = []
    await fd.showIncident(mapStore(), incident({ uid: 'r-2', coreEventId: 'core-dead-2', name: 'Structure Fire (2nd alarm)' }))
    assert.deepEqual(writes().map(c => `${c.method} ${c.url}`), ['PATCH /api/core/event/core-1'], 'no second create, no second try of the dead id')
    // and when the board has caught up it names the new id
    globalThis.__calls = []
    await fd.showIncident(mapStore(), incident({ uid: 'r-2', coreEventId: 'core-1' }))
    assert.deepEqual(writes().map(c => `${c.method} ${c.url}`), ['PATCH /api/core/event/core-1'])
})

test('broadcast: closing an incident whose Core Event was deleted makes a new, CLOSED one', async () => {
    globalThis.__respond = gone('core-dead-3')
    await fd.closeIncidentInField(mapStore(), incident({ uid: 'r-3', coreEventId: 'core-dead-3', closedAt: new Date().toISOString() }))
    const post = writes().find(c => c.method === 'POST' && c.url === '/api/core/event')
    assert.ok(post, 'a new Core Event is made')
    assert.match(post.body.name, /^CLOSED /)
    assert.ok(post.body.ended, 'it carries the end time')
})

test('broadcast: the older CloudTAK wording "Status Code: 404" also counts as gone', async () => {
    globalThis.__respond = (url, opts) => { if (url === '/api/core/event/core-dead-4' && opts.method === 'PATCH') throw new Error('Status Code: 404: Unexpected token'); return respond(url, opts) }
    await fd.showIncident(mapStore(), incident({ uid: 'r-4', coreEventId: 'core-dead-4' }))
    assert.equal(writes().filter(c => c.method === 'POST' && c.url === '/api/core/event').length, 1)
})

test('broadcast: any other error on update is not turned into a new Core Event', async () => {
    for (const message of ['Only the Event creator can modify sharing', 'Failed to fetch', 'Status Code: 500: boom', '401']) {
        globalThis.__calls = []
        globalThis.__respond = (url, opts) => { if (url === '/api/core/event/core-live' && opts.method === 'PATCH') throw new Error(message); return respond(url, opts) }
        await assert.rejects(fd.showIncident(mapStore(), incident({ uid: 'r-5', coreEventId: 'core-live' })), new RegExp(message.slice(0, 12)))
        assert.equal(writes().filter(c => c.method === 'POST').length, 0, `${message}: nothing created`)
    }
})

test('broadcast: a Core Event that exists is updated as before (no create, no replace)', async () => {
    await fd.showIncident(mapStore(), incident({ uid: 'r-6', coreEventId: 'core-live' }))
    assert.deepEqual(writes().map(c => `${c.method} ${c.url}`), ['PATCH /api/core/event/core-live'])
})

test('broadcast: two dispatchers find it gone; the second keeps the first one\'s Core Event and ends its own', async () => {
    // the server keeps the id that was saved first and returns it
    globalThis.__respond = (url, opts) => {
        if (url === '/api/core/event/core-dead-7' && opts.method === 'PATCH') throw new Error('Item Not Found')
        if (url === '/api/dispatcher/incidents/r-7') return { incident: { core_event_id: 'core-first' } }
        return respond(url, opts)
    }
    await fd.showIncident(mapStore(), incident({ uid: 'r-7', coreEventId: 'core-dead-7' }))
    const ended = writes().find(c => c.method === 'PATCH' && c.url === '/api/core/event/core-1')
    assert.ok(ended && Date.parse(ended.body.ended) < Date.now() + 5 * MINUTE, 'the Core Event just made is ended')
    const update = writes().find(c => c.method === 'PATCH' && c.url === '/api/core/event/core-first')
    assert.equal(update.body.name, '26-001 Structure Fire', 'the update goes to the saved one')
    assert.ok(!('channels' in update.body) && !('editable' in update.body))
    globalThis.__calls = []
    globalThis.__respond = respond
    await fd.showIncident(mapStore(), incident({ uid: 'r-7', coreEventId: 'core-dead-7' }))
    assert.deepEqual(writes().map(c => `${c.method} ${c.url}`), ['PATCH /api/core/event/core-first'])
})

test('broadcast: a server that keeps the old id does not end the new Core Event', async () => {
    globalThis.__respond = (url, opts) => {
        if (url === '/api/core/event/core-dead-8' && opts.method === 'PATCH') throw new Error('Item Not Found')
        if (url === '/api/dispatcher/incidents/r-8') return { incident: { core_event_id: 'core-dead-8' } }
        return respond(url, opts)
    }
    await fd.showIncident(mapStore(), incident({ uid: 'r-8', coreEventId: 'core-dead-8' }))
    assert.deepEqual(writes().map(c => `${c.method} ${c.url}`).filter(x => x.startsWith('PATCH /api/core')), ['PATCH /api/core/event/core-dead-8'],
        'only the failed try of the old id; the new Core Event is left alone')
    globalThis.__calls = []
    await fd.showIncident(mapStore(), incident({ uid: 'r-8', coreEventId: 'core-dead-8' }))
    assert.deepEqual(writes().map(c => `${c.method} ${c.url}`).filter(x => !x.includes('/api/dispatcher/')), ['PATCH /api/core/event/core-1'],
        'this page keeps using the new Core Event')
})

test('withdraw: a Core Event CloudTAK already deleted is nothing left to take off, not an error', async () => {
    globalThis.__respond = gone('core-dead-9')
    await fd.withdrawIncident(mapStore(), incident({ coreEventId: 'core-dead-9' }))
    globalThis.__respond = (url, opts) => { if (opts.method === 'PATCH') throw new Error('Failed to fetch'); return respond(url, opts) }
    await assert.rejects(fd.withdrawIncident(mapStore(), incident({ coreEventId: 'core-live-9' })), /Failed to fetch/)
})

test('limit on: a member of a listed group (any case) and a system admin use the routes as before', async () => {
    const routes = await loadRoutes()
    globalThis.__limit = ['Fire Dispatch']
    // plain@x, not the user above: the route file keeps a user's groups for a minute, as it does in production.
    globalThis.__groupsByCert = { 'CERT-OWN-PLAIN': ['fire dispatch'] }
    signIn('plain@x')
    for (const r of ROUTES) {
        globalThis.__tak = { clients: [], requests: [] }
        const out = await callRoute(routes[r], queryFor(r))
        assert.equal(out.status, 200, `${r} works for a member`)
        assert.ok(globalThis.__tak.requests.length >= 1, `${r} reached TAK Server`)
    }
    signIn('sys@x')
    for (const r of ROUTES) {
        globalThis.__tak = { clients: [], requests: [] }
        const out = await callRoute(routes[r], queryFor(r, { connection: 6 }))
        assert.equal(out.status, 200, `${r} works for a system admin who is in no listed group`)
    }
})

test('limit off (empty list): the routes work as before for a user in no group', async () => {
    const routes = await loadRoutes()
    globalThis.__limit = []
    signIn('agency100@x')
    for (const r of ROUTES) {
        const out = await callRoute(routes[r], queryFor(r, { connection: 5 }))
        assert.equal(out.status, 200, `${r} works with no limit`)
    }
})
