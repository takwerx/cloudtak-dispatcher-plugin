// CloudTAK lints copied plugin routes with its OWN house-style rules, which differ across
// versions: @stylistic/brace-style flips between 13.2 (Stroustrup) and 13.3 (1TBS), and
// isn't even defined on 12.82 (naming it in a disable errors there). A plugin can't satisfy
// every CloudTAK version, so opt this route file out of CloudTAK's lint — the plugin repo
// owns its correctness (vue-tsc/eslint in dev).
/* eslint-disable */
import { Type } from '@sinclair/typebox';
import Schema from '@openaddresses/batch-schema';
import Err from '@openaddresses/batch-error';
// CloudTAK 13.45+ (hub/api split) — see plugin-dispatcher.ts header; same contract:
// api/stateless/routes/ placement, libs from api/common/, ConfigStateless signature.
import Auth from '../../common/auth.js';
import type ConfigStateless from '../config.js';
import { TAKAPI, APIAuthCertificate } from '@tak-ps/node-tak';
import { sql } from 'drizzle-orm';

// ── Who may use the Dispatcher ──────────────────────────────────────────────────
// Optional limit set by a CloudTAK system admin in Dispatcher Settings (dispatcher_settings key
// `allowed_groups`, a list of TAK group names). An empty or missing list is OFF: every signed-in user
// gets the Dispatcher, exactly as before. With names in the list, a signed-in user gets it only when
// they are a CloudTAK system admin or a member of one of those TAK groups; anyone else is refused
// with a 403 on every route of the plugin, and the plugin hides its menu item (GET /dispatcher/access).
// The list is read on every request, so a change takes effect at once. A user's TAK groups come from
// TAK Server with their own certificate and are cached for a minute. If the list cannot be read or the
// groups cannot be looked up, the user is refused (never let in by accident); admins never need the lookup.
// The same block is in plugin-dispatcher.ts, plugin-addressing.ts and plugin-takcad.ts (CloudTAK loads
// each route file on its own, so they cannot share one); plugin/test/access-server.test.ts fails if the
// three copies differ. Group names are compared ignoring upper and lower case, spaces at the ends ignored.
// <access-gate>
const ALLOWED_GROUPS_SETTING = 'allowed_groups';
const ACCESS_DENIED = 'The Dispatcher is limited to certain TAK groups, and your account is not in one of them. Ask your CloudTAK admin.';
const ACCESS_GROUP_TTL_MS = 60_000;
const accessGroupCache = new Map<string, { ts: number; groups: string[] }>();

// The stored setting as a limit. Off for no value, '' or an empty list. A list with names is on. Anything
// else (a hand-edited value that is not a list) is on with no names, so only admins get in until an admin fixes it.
function parseAllowedGroups(stored: unknown): { limited: boolean; groups: string[] } {
    let v: unknown = stored;
    for (let i = 0; i < 2 && typeof v === 'string'; i++) {
        try { v = JSON.parse(v); } catch { break; }
    }
    if (v === null || v === undefined || v === '') return { limited: false, groups: [] };
    if (!Array.isArray(v)) return { limited: true, groups: [] };
    if (v.length === 0) return { limited: false, groups: [] };
    const groups = v.filter((g): g is string => typeof g === 'string').map(g => g.trim()).filter(g => g.length > 0);
    return { limited: true, groups };
}

// May this user use the Dispatcher: no limit, or an admin, or a member of one of the listed groups.
function mayUseDispatcher(limit: { limited: boolean; groups: string[] }, isAdmin: boolean, memberOf: Iterable<string>): boolean {
    if (!limit.limited || isAdmin) return true;
    const wanted = new Set(limit.groups.map(g => g.toLowerCase()));
    for (const g of memberOf) {
        if (typeof g === 'string' && wanted.has(g.trim().toLowerCase())) return true;
    }
    return false;
}

async function readDispatcherLimit(config: ConfigStateless): Promise<{ limited: boolean; groups: string[] }> {
    try {
        const rows = await config.pg.execute(sql`
            SELECT value FROM dispatcher_settings WHERE key = ${ALLOWED_GROUPS_SETTING}
        `) as unknown as { value: unknown }[];
        return parseAllowedGroups(rows[0]?.value);
    } catch (err) {
        console.error('[dispatcher] could not read who may use the Dispatcher', err);
        throw new Err(503, null, 'Could not check who may use the Dispatcher. Try again in a moment.');
    }
}

// The TAK groups the user belongs to, as TAK Server shows them with the user's own certificate.
async function dispatcherUserGroups(config: ConfigStateless, email: string): Promise<string[]> {
    const hit = accessGroupCache.get(email);
    if (hit && Date.now() - hit.ts < ACCESS_GROUP_TTL_MS) return hit.groups;
    try {
        const profile = await config.models.Profile.from(email);
        const auth = profile.auth;
        if (!auth) throw new Error('no certificate yet');
        const api = await TAKAPI.init(new URL(String(config.server.api)), new APIAuthCertificate(auth.cert, auth.key));
        const list = await api.Group.list({}) as { data?: { name: string }[] };
        const groups = (list.data ?? []).map(g => String(g.name));
        accessGroupCache.set(email, { ts: Date.now(), groups });
        return groups;
    } catch (err) {
        console.error('[dispatcher] could not read the TAK groups of a user', err);
        throw new Err(503, null, 'Could not check your TAK groups right now. Try again in a moment.');
    }
}

// Who made each request, kept for the rest of that request (the public geocoder allowance counts per person,
// and a route must not check the token a second time to learn who that is).
const accessCaller = new WeakMap<object, any>();

// What the caller may do: `limited` says whether the admin's list is on; `allowed` whether this caller gets in.
async function dispatcherAccess(config: ConfigStateless, req: any): Promise<{ allowed: boolean; limited: boolean; admin: boolean }> {
    const auth = await Auth.is_auth(config, req) as any;
    if (req && typeof req === 'object') accessCaller.set(req, auth);
    const limit = await readDispatcherLimit(config);
    const isUser = !!auth && typeof auth.is_admin === 'function' && typeof auth.email === 'string' && auth.email.length > 0;
    const admin = isUser && auth.is_admin() === true;
    if (!limit.limited) return { allowed: true, limited: false, admin };
    // A resource token (layer or connection) is not a person in a TAK group: refused while the limit is on.
    if (!isUser) return { allowed: false, limited: true, admin: false };
    if (admin) return { allowed: true, limited: true, admin: true };
    const groups = await dispatcherUserGroups(config, auth.email);
    return { allowed: mayUseDispatcher(limit, false, groups), limited: true, admin: false };
}

// First line of every route: signed in, and allowed by the admin's list.
async function requireDispatcherAccess(config: ConfigStateless, req: any): Promise<void> {
    const access = await dispatcherAccess(config, req);
    if (!access.allowed) throw new Err(403, null, ACCESS_DENIED);
}
// </access-gate>

// ── Public geocoder allowance ───────────────────────────────────────────────────
// Every lookup that goes to the public geocoder (OpenStreetMap Nominatim) leaves from this server's one
// address, and its usage policy allows about one request a second from one address. Without a limit, one
// signed-in user could get the whole server blocked for everybody (seen on a test box: two quick bursts of
// 20 lookups and OpenStreetMap began answering with a block page, HTTP 629). So the server as a
// whole stays at the public policy (a burst of 3, then one a second), and each user has a smaller share
// (a burst of 8, then one more every 4 seconds), so one user cannot use up the allowance of the others.
// Typing an address takes a handful of lookups. Over the allowance a lookup gets no public results (local results are
// still returned) and the answer says `limited: true`. Nothing errors, because the form falls back to the
// TAK-CAD proxy on any error and that would only ask the geocoder again. Both proxies draw on the same
// allowance: the counters live on globalThis because CloudTAK loads each route file on its own. The same
// block is in plugin-addressing.ts and plugin-takcad.ts; plugin/test/osm-limit-server.test.ts fails if
// the two copies differ, and cuts this block out of the real file and runs it.
// <osm-limit>
const OSM_USER_BURST = 8;
const OSM_USER_REFILL_MS = 4000;
const OSM_ALL_BURST = 3;
const OSM_ALL_REFILL_MS = 1000;
const OSM_MAX_USERS = 2000;
const OSM_IDLE_MS = 10 * 60 * 1000;
type OsmBucket = { tokens: number; at: number };
const OSM_STATE_KEY = Symbol.for('dispatcher.osm-allowance');
function osmState(): { users: Map<string, OsmBucket>; all: OsmBucket } {
    const g = globalThis as any;
    if (!g[OSM_STATE_KEY]) g[OSM_STATE_KEY] = { users: new Map<string, OsmBucket>(), all: { tokens: OSM_ALL_BURST, at: Date.now() } };
    return g[OSM_STATE_KEY];
}
function osmRefill(b: OsmBucket, burst: number, refillMs: number, now: number): void {
    b.tokens = Math.min(burst, b.tokens + Math.max(0, now - b.at) / refillMs);
    b.at = now;
}
// One lookup for this caller: true and it is counted, or false and nothing is counted.
function osmTake(key: string, now: number = Date.now()): boolean {
    const st = osmState();
    osmRefill(st.all, OSM_ALL_BURST, OSM_ALL_REFILL_MS, now);
    let u = st.users.get(key);
    if (!u) {
        if (st.users.size >= OSM_MAX_USERS) {
            for (const [k, v] of st.users) if (now - v.at > OSM_IDLE_MS) st.users.delete(k);
            while (st.users.size >= OSM_MAX_USERS) st.users.delete(st.users.keys().next().value as string);
        }
        u = { tokens: OSM_USER_BURST, at: now };
        st.users.set(key, u);
    } else {
        osmRefill(u, OSM_USER_BURST, OSM_USER_REFILL_MS, now);
    }
    if (u.tokens < 1 || st.all.tokens < 1) return false;
    u.tokens -= 1;
    st.all.tokens -= 1;
    return true;
}
// Who is asking: the signed-in person, or the resource token (layer or connection) as one caller. Read from
// what the access gate saw for this request (no second token check); a request it never saw shares one allowance.
function osmAllow(_config: ConfigStateless, req: any): boolean {
    const auth = req && typeof req === 'object' ? accessCaller.get(req) : undefined;
    let key = 'unknown';
    if (auth && typeof auth.email === 'string' && auth.email) key = 'u:' + auth.email.toLowerCase();
    else if (auth) key = 't:' + String(auth.type ?? '') + ':' + String(auth.id ?? '');
    return osmTake(key);
}
// </osm-limit>

// Server-side proxy for the TAK-CAD TAK Server plugin.
//
// The CloudTAK web plugin (api/web/plugins/takcad) runs in the browser and can
// only reach CloudTAK's own /api routes. CloudTAK has no generic passthrough to
// arbitrary /Marti/api/plugins/* endpoints, so this route forwards TAK-CAD calls
// to TAK Server using the caller's client-certificate auth (via TAKAPI.fetch).
//
// Auto-loaded by CloudTAK's schema.load('./routes/'). Installed and kept in
// place across CloudTAK updates by the infra-TAK plugin installer.

// TAK Server's plugin data API (DistributedPluginManager.requestDataFromPlugin)
// looks the plugin up by its fully-qualified class name, NOT a short alias.
// Path segment 'takcad' → "no plugin with class name takcad is currently installed".
const TAKCAD_BASE = '/Marti/api/plugins/tak.server.plugins.TakCadServerPlugin/submit';

// The TAK-CAD functions this plugin calls, per kind of call. The TAK-CAD server plugin has more
// (insertNote, deleteNote, setVehicleCallsign, getVehicleByCallsign): through them any dispatcher could
// add a note to any incident under another person's name or rename a vehicle's callsign, which the
// screen never does. plugin/test/takcad-allowlist-server.test.ts checks this list against
// plugin/lib/takcad-client.ts, so a function the client starts to use fails that test until it is added.
// Older plugin builds (a browser page can be cached from one) also read getIncidents, getPerson and
// getVehicle: they are listed as OLDER_READS, they only read.
// <takcad-allow-pure>
const OLDER_READS = ['getIncidents', 'getPerson', 'getVehicle'];
const TAKCAD_FUNCTIONS: Record<'GET' | 'PUT' | 'POST' | 'DELETE', string[]> = {
    GET: ['getIncidentMetadata', 'getIncident', 'getIncidentTypes', 'getVehicles', 'getVehicleTypes', 'getPersonnel', 'getRoles', ...OLDER_READS],
    PUT: ['insertIncident', 'insertVehicle', 'insertVehicleResponse', 'insertPerson'],
    POST: ['updateIncident', 'updateVehicle', 'updatePerson'],
    DELETE: ['deleteIncident', 'deleteVehicle', 'deletePerson', 'deleteVehicleResponse'],
};
function checkTakcadFunction(method: 'GET' | 'PUT' | 'POST' | 'DELETE', fn: string): void {
    if (!TAKCAD_FUNCTIONS[method].includes(fn)) throw new Err(400, null, 'That TAK-CAD function is not available here');
}

// The request the DELETE route sends to TAK Server. TAK Server 5.8's DELETE handler for plugin data
// (PluginDataApi.deleteFromPlugin) throws when the request has no Content-Type header and answers
// 400 "error accesing PluginManager process - is it running?", which hides the real cause. Without the
// header every deleteIncident, deleteVehicle and deletePerson failed (ops #1605). With it the call reaches the
// TAK-CAD plugin (onDeleteData) and the object is deleted. DELETE has no body, so the header is sent on its own.
function takcadDeleteInit(): { method: 'DELETE'; headers: Record<string, string> } {
    return { method: 'DELETE', headers: { Accept: 'application/json', 'Content-Type': 'application/json' } };
}
// The query TAK Server gets for a DELETE. Removing a vehicle from an incident (deleteVehicleResponse) is answered
// by the TAK-CAD plugin only when the call names the incident and the vehicle. The call the screen used before,
// a POST with the response uid, was answered 200 and did nothing, and a DELETE with the response uid did nothing
// either (ops #1624, checked on a real TAK Server 5.8 with the TAK-CAD plugin). The other deletes take one uid.
function takcadDeleteParams(q: { fn: string; uid?: string; incidentUid?: string; vehicleUid?: string }): URLSearchParams {
    const params = new URLSearchParams();
    params.set('fn', q.fn);
    if (q.fn === 'deleteVehicleResponse') {
        if (!q.incidentUid || !q.vehicleUid) throw new Err(400, null, 'deleteVehicleResponse needs incidentUid and vehicleUid');
        params.set('incidentUid', q.incidentUid);
        params.set('vehicleUid', q.vehicleUid);
    } else {
        if (!q.uid) throw new Err(400, null, `${q.fn} needs uid`);
        params.set('uid', q.uid);
    }
    return params;
}
// </takcad-allow-pure>

// Nominatim (OpenStreetMap) geocoding — no API key required, better US address coverage.
const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const NOMINATIM_HEADERS = { 'User-Agent': 'infra-TAK-dispatcher/1.0 (contact@takwerx.com)' };

type NominatimFeature = {
    display_name: string;
    lat: string;
    lon: string;
    address: Record<string, string>;
};

function nominatimToSuggestion(f: NominatimFeature) {
    const a = f.address || {};
    const street = [a.house_number, a.road || a.pedestrian || a.footway || a.path].filter(Boolean).join(' ');
    return {
        label: f.display_name || '',
        lat: parseFloat(f.lat),
        lon: parseFloat(f.lon),
        streetName: street || '',
        city: a.city || a.town || a.village || a.hamlet || a.county || '',
        state: a.state || '',
        zipCode: a.postcode || '',
        country: a.country || '',
    };
}

// CloudTAK changed Auth.is_connection in 14.21.1 (ops #2663). Up to 14.21.0 it is
// (config, req, opts, connectionid): 4 parameters. From 14.21.1 it is (config, req, connectionid, bind = {}):
// the default makes its length 3. One call cannot type-check on both (tsc stopped the CloudTAK build on
// 14.21.1+), so this picks the call by the function's own length and goes through `any`. The access rule is the
// same on both: a system admin, or an agency admin of that connection's agency.
async function isConnection(config: ConfigStateless, req: any, connectionid: number): Promise<any> {
    const auth: any = Auth;
    if (auth.is_connection.length >= 4) return await auth.is_connection(config, req, {}, connectionid);
    return await auth.is_connection(config, req, connectionid);
}

// The TAK Server client every proxy route below uses. Without ?connection= it acts as the
// caller's own profile certificate. With ?connection= it acts as that connection's certificate,
// so the caller must be allowed to use that connection: Auth.is_connection (the same check
// CloudTAK's own marti.ts proxy makes) lets a system admin, or an agency admin of that
// connection's agency, through and refuses everyone else. Every route must get its client here,
// never straight from config.models.Connection (the proof test in dispatcher.test.mjs checks it).
async function takServerApi(config: ConfigStateless, req: any): Promise<TAKAPI> {
    if (req.query.connection) {
        const { connection } = await isConnection(config, req, Number(req.query.connection));
        return await TAKAPI.init(new URL(String(config.server.api)), new APIAuthCertificate(connection.auth.cert, connection.auth.key));
    }

    const user = await Auth.as_user(config, req);
    const profile = await config.models.Profile.from(user.email);
    const auth = profile.auth;
    if (!auth) throw new Err(401, null, 'User has been provisioned but has not yet logged in');
    return await TAKAPI.init(new URL(String(config.server.api)), new APIAuthCertificate(auth.cert, auth.key));
}

// CloudTAK 14.21.1 dropped the default `security` (bearer sign-in) that every route used to get (ops #2663). Since then
// a route that declares none is refused when the API starts ("must declare security"), CloudTAK's API restarts in a
// loop, and the sign-in the route reads back (Auth.as_user, Auth.is_auth) is only there for a route that declares it.
// Auth.security() (users only) exists from 14.10; older CloudTAK has no such method and gives every route the default
// itself, so nothing is declared there. Spread into each route's options.
function routeSecurity(): { security?: Array<Record<string, Array<string>>> } {
    const auth: any = Auth;
    return typeof auth.security === 'function' ? { security: auth.security({}) } : {};
}

export default async function router(schema: Schema, config: ConfigStateless) {
    // Forward geocode — CloudTAK's CSP (connect-src 'self') blocks the browser from
    // calling nominatim.openstreetmap.org directly, so proxy it through the API host.
    await schema.get('/takcad/geocode', {
        name: 'TAK-CAD Geocode',
        group: 'TAKCAD',
        ...routeSecurity(),
        description: 'Proxy an address geocode lookup to Nominatim (OpenStreetMap)',
        query: Type.Object({
            q: Type.String({ maxLength: 200 }),
        }),
        res: Type.Any(),
    }, async (req, res) => {
        try {
            await requireDispatcherAccess(config, req);
            if (!osmAllow(config, req)) {
                res.json({ suggestions: [], limited: true });
                return;
            }

            // A typed address is short; a longer text is cut, not refused.
            const qs = new URLSearchParams({ q: String(req.query.q).slice(0, 200), format: 'json', addressdetails: '1', limit: '5' });
            const r = await fetch(`${NOMINATIM_BASE}/search?${qs.toString()}`, { headers: NOMINATIM_HEADERS });
            if (!r.ok) {
                res.json({ suggestions: [] });
                return;
            }
            const json = await r.json() as NominatimFeature[];
            res.json({ suggestions: (Array.isArray(json) ? json : []).map(nominatimToSuggestion) });
        } catch (err) {
            Err.respond(err, res);
        }
    });

    // Reverse geocode — turn a map-clicked lat/lon into an address (for "pick on map").
    await schema.get('/takcad/geocode/reverse', {
        name: 'TAK-CAD Reverse Geocode',
        group: 'TAKCAD',
        ...routeSecurity(),
        description: 'Proxy a reverse geocode (lat/lon → address) to Nominatim (OpenStreetMap)',
        query: Type.Object({
            lat: Type.Number(),
            lon: Type.Number(),
        }),
        res: Type.Any(),
    }, async (req, res) => {
        try {
            await requireDispatcherAccess(config, req);
            if (!osmAllow(config, req)) {
                res.json({ suggestion: null, limited: true });
                return;
            }

            const qs = new URLSearchParams({ lat: String(req.query.lat), lon: String(req.query.lon), format: 'json', addressdetails: '1' });
            const r = await fetch(`${NOMINATIM_BASE}/reverse?${qs.toString()}`, { headers: NOMINATIM_HEADERS });
            if (!r.ok) {
                res.json({ suggestion: null });
                return;
            }
            const f = await r.json() as NominatimFeature;
            res.json({ suggestion: f && f.lat ? nominatimToSuggestion(f) : null });
        } catch (err) {
            Err.respond(err, res);
        }
    });

    // NOTE: Incident map markers are NOT posted via this server route. TAK Server has
    // no REST CoT-injection endpoint (POST /Marti/api/cot/xml → 404), and a raw CoT
    // does not persist into a DataSync mission. Instead the plugin draws markers
    // browser-side via mapStore.worker.db.add() with a Mission origin (see
    // plugin/lib/map-marker.ts) — the same supported mechanism the ping plugin uses.

    // GET — getIncidents, getIncidentMetadata, getIncident, getVehicles, etc.
    await schema.get('/marti/plugins/takcad/submit', {
        name: 'TAK-CAD GET',
        group: 'TAKCAD',
        ...routeSecurity(),
        description: 'Proxy a TAK-CAD read (fn) to TAK Server using client-cert auth',
        query: Type.Object({
            fn: Type.String(),
            uid: Type.Optional(Type.String()),
            connection: Type.Optional(Type.Integer()),
        }),
        res: Type.Any(),
    }, async (req, res) => {
        try {
            await requireDispatcherAccess(config, req);
            checkTakcadFunction('GET', String(req.query.fn));

            const api = await takServerApi(config, req);

            const params = new URLSearchParams();
            params.set('fn', String(req.query.fn));
            if (req.query.uid) params.set('uid', String(req.query.uid));

            // TAK Server's DistributedPluginManager requires a non-null Accept
            // header ("accept must be specified") — node-tak sends none by default.
            const data = await api.fetch(new URL(`${TAKCAD_BASE}?${params.toString()}`, String(config.server.api)), { method: 'GET', headers: { Accept: 'application/json' } });
            res.json(data);
        } catch (err) {
            Err.respond(err, res);
        }
    });

    // POST — updateIncident, updateVehicle, updatePerson (JSON body).
    // Updates route through TAK Server's updateInPlugin (onUpdateData), which is
    // POST /submit (NOT /submit/result — that's onSubmitDataWithResult, inserts only)
    // and requires the uid as a query param ("Cannot process request, missing uid").
    await schema.post('/marti/plugins/takcad/submit', {
        name: 'TAK-CAD POST (update)',
        group: 'TAKCAD',
        ...routeSecurity(),
        description: 'Proxy a TAK-CAD update (fn + uid) to TAK Server using client-cert auth',
        query: Type.Object({
            fn: Type.String(),
            uid: Type.String(),
            connection: Type.Optional(Type.Integer()),
        }),
        body: Type.Record(Type.String(), Type.Any()),
        res: Type.Any(),
    }, async (req, res) => {
        try {
            await requireDispatcherAccess(config, req);
            checkTakcadFunction('POST', String(req.query.fn));

            const api = await takServerApi(config, req);

            const params = new URLSearchParams();
            params.set('fn', String(req.query.fn));
            params.set('uid', String(req.query.uid));

            const data = await api.fetch(new URL(`${TAKCAD_BASE}?${params.toString()}`, String(config.server.api)), {
                method: 'POST',
                headers: { Accept: 'application/json' },
                body: req.body,
            });
            res.json(data);
        } catch (err) {
            Err.respond(err, res);
        }
    });

    // PUT — insertIncident, insertVehicle, insertPerson, etc. (JSON body)
    await schema.put('/marti/plugins/takcad/submit/result', {
        name: 'TAK-CAD PUT',
        group: 'TAKCAD',
        ...routeSecurity(),
        description: 'Proxy a TAK-CAD insert (fn) to TAK Server using client-cert auth',
        query: Type.Object({
            fn: Type.String(),
            connection: Type.Optional(Type.Integer()),
        }),
        body: Type.Record(Type.String(), Type.Any()),
        res: Type.Any(),
    }, async (req, res) => {
        try {
            await requireDispatcherAccess(config, req);
            checkTakcadFunction('PUT', String(req.query.fn));

            const api = await takServerApi(config, req);

            const data = await api.fetch(new URL(`${TAKCAD_BASE}/result?fn=${encodeURIComponent(String(req.query.fn))}`, String(config.server.api)), {
                method: 'PUT',
                headers: { Accept: 'application/json' },
                body: req.body,
            });
            res.json(data);
        } catch (err) {
            Err.respond(err, res);
        }
    });

    // DELETE — deleteIncident, deleteVehicle, deletePerson, etc.
    await schema.delete('/marti/plugins/takcad/submit', {
        name: 'TAK-CAD DELETE',
        group: 'TAKCAD',
        ...routeSecurity(),
        description: 'Proxy a TAK-CAD delete (fn + uid) to TAK Server using client-cert auth',
        query: Type.Object({
            fn: Type.String(),
            uid: Type.Optional(Type.String()),
            incidentUid: Type.Optional(Type.String()),
            vehicleUid: Type.Optional(Type.String()),
            connection: Type.Optional(Type.Integer()),
        }),
        res: Type.Any(),
    }, async (req, res) => {
        try {
            await requireDispatcherAccess(config, req);
            checkTakcadFunction('DELETE', String(req.query.fn));

            const params = takcadDeleteParams(req.query);

            const api = await takServerApi(config, req);

            const data = await api.fetch(new URL(`${TAKCAD_BASE}?${params.toString()}`, String(config.server.api)), takcadDeleteInit());
            res.json(data ?? { status: 200, message: 'deleted' });
        } catch (err) {
            Err.respond(err, res);
        }
    });
}
