/**
 * TAK-CAD REST client.
 *
 * All endpoints are routed through CloudTAK's Marti proxy:
 *   /api/marti/<path>  →  https://tak-server:8443/Marti/api/<path>
 *
 * GET  /api/marti/plugins/takcad/submit?fn=<method>[&uid=<uid>]
 * PUT  /api/marti/plugins/takcad/submit/result?fn=<method>   (JSON body)
 * DEL  /api/marti/plugins/takcad/submit?fn=<method>&uid=<uid>   (deleteVehicleResponse: &incidentUid=&vehicleUid= instead of uid)
 */

import { std } from '../../../src/std.ts';
import Subscription from '../../../src/base/subscription.ts';
import { numberFromFeatures, numberFromChanges, resolveIncidentNumber } from './incident-number.ts';
import type {
    IncidentRef, IncidentMetadata, IncidentTypeRef,
    VehicleRef, VehicleType,
    PersonRef, Role,
    ResponseMessage,
} from './takcad-types.ts';

// Routed through CloudTAK's std() helper so requests carry the user's Bearer
// token (from Capacitor Preferences). Raw fetch() has no auth → "No Auth Present".
const BASE     = '/api/marti/plugins/takcad/submit';
const BASE_PUT = '/api/marti/plugins/takcad/submit/result';

export class TakCadError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'TakCadError';
    }
}

async function cadGet<T>(fn: string, params: Record<string, string> = {}): Promise<T> {
    const qs = new URLSearchParams({ fn, ...params });
    return await std(`${BASE}?${qs.toString()}`, { method: 'GET' }) as T;
}

// Inserts → PUT /submit/result (onSubmitDataWithResult), returns a ResponseMessage.
async function cadPut<T>(fn: string, body: unknown): Promise<T> {
    return await std(`${BASE_PUT}?fn=${encodeURIComponent(fn)}`, { method: 'PUT', body }) as T;
}

// Updates → POST /submit?fn=&uid= (updateInPlugin → onUpdateData). NOTE: the server
// routes update via a DIFFERENT endpoint than insert (PUT /submit/result gives
// "method not implemented"), AND requires the uid as a query param ("missing uid"
// otherwise). onUpdateData is fire-and-forget (void) → TAK Server returns a generic
// 200 ack, not a ResponseMessage, so we synthesize success on a clean call.
async function cadUpdate(fn: string, uid: string, body: unknown): Promise<ResponseMessage> {
    const qs = new URLSearchParams({ fn, uid });
    await std(`${BASE}?${qs.toString()}`, { method: 'POST', body });
    return { success: true, result: null, warnings: [], errors: [] };
}

// `ids` is the uid of the object, or the named ids for a delete that needs more than one (deleteVehicleResponse).
async function cadDelete(fn: string, ids: string | Record<string, string>): Promise<void> {
    const qs = new URLSearchParams({ fn, ...(typeof ids === 'string' ? { uid: ids } : ids) });
    await std(`${BASE}?${qs.toString()}`, { method: 'DELETE' });
}

// ── Incidents ────────────────────────────────────────────────────────────────
export const getIncidentMetadata = ()                      => cadGet<IncidentMetadata[]>('getIncidentMetadata');
export const getIncident         = (uid: string)           => cadGet<IncidentRef>('getIncident', { uid });
export const insertIncident      = (i: IncidentRef)        => cadPut<ResponseMessage>('insertIncident', i);
export const updateIncident      = (i: IncidentRef)        => cadUpdate('updateIncident', i.uid, i);
export const deleteIncident      = (uid: string)           => cadDelete('deleteIncident', uid);
export const getIncidentTypes    = ()                      => cadGet<IncidentTypeRef[]>('getIncidentTypes');

// ── Vehicles ─────────────────────────────────────────────────────────────────
export const getVehicles      = ()                 => cadGet<VehicleRef[]>('getVehicles');
export const insertVehicle    = (v: VehicleRef)    => cadPut<ResponseMessage>('insertVehicle', v);
export const updateVehicle    = (v: VehicleRef)    => cadUpdate('updateVehicle', v.uid, v);
export const deleteVehicle    = (uid: string)      => cadDelete('deleteVehicle', uid);
export const getVehicleTypes  = ()                 => cadGet<VehicleType[]>('getVehicleTypes');

// Vehicle-to-incident assignment uses a separate VehicleResponseMetadata DTO —
// NOT updateIncident.vehicleUidsRequested (the server ignores that field on update).
// insertVehicleResponse → PUT /submit/result (onSubmitDataWithResult).
// deleteVehicleResponse → DELETE /submit?incidentUid=&vehicleUid= (named by the two ids, NOT by the response uid:
// a POST or a DELETE with the response uid is answered 200 and the vehicle stays on the incident, ops #1624).
export interface VehicleResponseMetadata {
    uid:            string;
    callsign:       string;
    vehicleUid:     string;
    incidentUid:    string;
    responseStatus: string | null;
    eta:            number | null;
    arrivalTime:    string | null;
}
export const insertVehicleResponse = (r: VehicleResponseMetadata) => cadPut<ResponseMessage>('insertVehicleResponse', r);
export const deleteVehicleResponse = (incidentUid: string, vehicleUid: string) => cadDelete('deleteVehicleResponse', { incidentUid, vehicleUid });

// ── Personnel ────────────────────────────────────────────────────────────────
export const getPersonnel   = ()                => cadGet<PersonRef[]>('getPersonnel');
export const insertPerson   = (p: PersonRef)    => cadPut<ResponseMessage>('insertPerson', p);
export const updatePerson   = (p: PersonRef)    => cadUpdate('updatePerson', p.uid, p);
export const deletePerson   = (uid: string)     => cadDelete('deletePerson', uid);
export const getRoles       = ()                => cadGet<Role[]>('getRoles');

// ── Missions / DataSync feeds ─────────────────────────────────────────────────
export interface MissionRef {
    guid:        string;
    name:        string;
    description?: string;
    // Channel(s) the feed lives in — Marti returns a single string when there's one.
    groups?:     string | string[];
}

export function feedChannels(f: Pick<MissionRef, 'groups'>): string[] {
    if (!f.groups) return [];
    return Array.isArray(f.groups) ? f.groups : [f.groups];
}

export async function getMissions(): Promise<MissionRef[]> {
    const resp = await std('/api/marti/mission', { method: 'GET' }) as { items?: MissionRef[] } | null;
    return resp?.items ?? [];
}

// Feeds the user is actually subscribed to (CloudTAK local DB, no network call).
// Incident markers are written INTO the event's feed, so an unsubscribed dispatcher
// sees no markers — the pickers disable unsubscribed feeds and the event bar warns.
export async function getSubscribedFeedGuids(): Promise<Set<string>> {
    try {
        const subs = await Subscription.localList({ subscribed: true });
        return new Set([...subs].map(s => s.guid));
    } catch {
        return new Set();
    }
}

// ── Channels (Marti groups) ───────────────────────────────────────────────────

// Channels the user is a member of (deduped: TAK returns IN/OUT rows per channel).
export async function getUserChannels(): Promise<string[]> {
    const resp = await std('/api/marti/group?useCache=true', { method: 'GET' }) as { data?: { name: string }[] } | null;
    return [...new Set((resp?.data ?? []).map(g => g.name))].sort();
}

export interface CreatedFeed {
    guid: string;
    name: string;
    token?: string;
    groups?: string | string[];
}

// Create a DataSync feed (Marti mission) scoped to a single channel; caller becomes owner.
// CAUTION: TAK Server keys missions by NAME — "creating" an existing name can return the
// pre-existing mission instead of a new one. Callers must verify the returned groups
// contain the requested channel (see EventsView.submitCreate) before using the feed.
export async function createFeed(name: string, channel: string, description = ''): Promise<CreatedFeed> {
    const resp = await std('/api/marti/mission', {
        method: 'POST',
        body: { name, group: [channel], description },
    }) as { guid?: string; name?: string; token?: string; groups?: string | string[] } | null;
    if (!resp?.guid) throw new Error('Feed creation failed — no mission returned');
    return { guid: resp.guid, name: resp.name ?? name, token: resp.token, groups: resp.groups };
}

// Read the mission log entries (for incident number counting).
// CloudTAK's log route keys by mission NAME; entries carry a `content` field.
export async function getMissionLog(missionName: string): Promise<{ content: string }[]> {
    const resp = await std(
        `/api/marti/missions/${encodeURIComponent(missionName)}/log`,
        { method: 'GET' }
    ) as { items?: { content: string }[] } | null;
    return resp?.items ?? [];
}

// The number this incident was given when it was created. TAK-CAD itself keeps no number, and the feed's log
// line carries no uid, so read it from the incident's marker on the feed (same uid): its callsign starts with it.
// An incident edited on 1.8.5 has a marker with no number; its number is still on the earlier versions of the
// marker in the feed's change history (`squashed=false` keeps them), so look there when the marker has none (ops #2121).
// '' when neither has it or the feed can't be read.
export async function getIncidentNumber(feed: MissionRef, uid: string): Promise<string> {
    const base = `/api/marti/missions/${encodeURIComponent(feed.name)}`;
    return resolveIncidentNumber(uid, {
        marker: async () => numberFromFeatures(await std(`${base}/cot`, { method: 'GET' }) as
            { features?: { id?: unknown; properties?: { callsign?: unknown } | null }[] } | null, uid),
        history: async () => numberFromChanges(await std(`${base}/changes?squashed=false`, { method: 'GET' }) as
            { data?: { type?: unknown; contentUid?: unknown; timestamp?: unknown; details?: { callsign?: unknown } | null }[] } | null, uid),
    });
}

// Post a free-text entry to the mission log.
export async function postMissionLog(missionName: string, content: string): Promise<void> {
    if (!missionName) return;  // broadcast Events have no feed, so no feed log
    await std(`/api/marti/missions/${encodeURIComponent(missionName)}/log`, {
        method: 'POST',
        body:   { content },
    });
}

// Generate next incident number from feed name + current CFS log count.
// Format: FEEDNAME-001  (feed name sanitized, max 12 chars, uppercase)
export async function getNextIncidentNumber(feed: MissionRef): Promise<string> {
    const prefix = feed.name
        .replace(/[^A-Z0-9]/gi, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .toUpperCase()
        .slice(0, 12);
    try {
        const log = await getMissionLog(feed.name);
        const count = log.filter(e => e.content?.startsWith('CALL FOR SERVICE:')).length;
        return `${prefix}-${String(count + 1).padStart(3, '0')}`;
    } catch {
        return `${prefix}-001`;
    }
}

// ── Geocoding ────────────────────────────────────────────────────────────────
// Proxied through CloudTAK (server route plugin-takcad.ts → Nominatim).
// A direct browser call to nominatim.openstreetmap.org is blocked by CloudTAK's CSP
// (connect-src is 'self' only), so it must go server-side. Auth via std().
export interface GeocodeSuggestion {
    label:      string;
    lat:        number;
    lon:        number;
    streetName: string;
    city:       string;
    state:      string;
    zipCode:    string;
    country:    string;
}

// `limited` is true when the server was over its public-service allowance and sent no public matches (ops #1682).
export async function geocodeSearch(query: string): Promise<{ suggestions: GeocodeSuggestion[]; limited: boolean }> {
    const qs = new URLSearchParams({ q: query });
    const resp = await std(`/api/takcad/geocode?${qs.toString()}`, { method: 'GET' }) as { suggestions?: GeocodeSuggestion[]; limited?: boolean };
    return { suggestions: resp.suggestions ?? [], limited: resp.limited === true };
}

export async function geocodeAddress(query: string): Promise<GeocodeSuggestion[]> {
    return (await geocodeSearch(query)).suggestions;
}

// Reverse geocode a map-clicked point into an address (for "pick on map").
// `limited` is true when the server was over its public-service allowance and looked nothing up (ops #1682).
export async function reverseSearch(lat: number, lon: number): Promise<{ suggestion: GeocodeSuggestion | null; limited: boolean }> {
    const qs = new URLSearchParams({ lat: String(lat), lon: String(lon) });
    const resp = await std(`/api/takcad/geocode/reverse?${qs.toString()}`, { method: 'GET' }) as { suggestion?: GeocodeSuggestion | null; limited?: boolean };
    return { suggestion: resp.suggestion ?? null, limited: resp.limited === true };
}

export async function reverseGeocode(lat: number, lon: number): Promise<GeocodeSuggestion | null> {
    return (await reverseSearch(lat, lon)).suggestion;
}
