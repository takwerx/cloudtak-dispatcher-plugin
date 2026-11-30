import { dispatcherStore, applyOperatorNumbers } from './dispatcher-store.ts';
import { listIncidents, getDispatcherSettings } from './events-client.ts';
import { cjisReminderFrom } from './cjis-reminder.ts';
import { operatorNumbersFrom } from './operator.ts';
import { closedMarkerMinutesFrom, setClosedMarkerMinutes } from './closed-window.ts';
import { incidentTypeOptions } from './incident-types.ts';
import { getContacts } from './contacts-client.ts';
import type { TakContact } from './contacts-client.ts';

// Shared 15s poll of the open Event's incidents, so multiple dispatchers converge. Reference
// counted: the menu panel's incident list and every undocked card hold it while mounted, and
// the interval runs once however many of them are open. Undocked cards therefore stay live
// after the menu panel is closed.
const POLL_MS = 15_000;

let holders = 0;
let timer: ReturnType<typeof setInterval> | undefined;

// Every incident this browser saved and put on the board itself (applyIncident in incident-actions.ts)
// is counted here. A list that was asked for before such a save can be older than the save.
let writes = 0;
export function incidentWritten(): void {
    writes++;
}

// One list request. A reply that lands after this browser saved an incident is dropped, and the list is
// asked for once more; when that one is overtaken too, the board stays as it is until the next poll.
async function fetchIncidents(): Promise<void> {
    const ev = dispatcherStore.activeEvent;
    if (!ev) return;
    for (let attempt = 0; attempt < 2; attempt++) {
        const before = writes;
        try {
            const list = await listIncidents(ev.id);
            // A reply that lands after Switch event belongs to the old Event: drop it.
            if (dispatcherStore.activeEvent?.id !== ev.id) return;
            if (writes === before) {
                dispatcherStore.incidents = list;
                return;
            }
        } catch { return; /* keep previous list */ }
    }
}

// Only one list request runs at a time.
let running: Promise<void> | undefined;
let queued: Promise<void> | undefined;

function startFetch(): Promise<void> {
    const mine = fetchIncidents().finally(() => {
        if (running === mine) running = undefined;
    });
    running = mine;
    return mine;
}

// Read the board again. The list the caller gets was asked for after this call: while a request is
// running (it left before the call, so it can miss what the caller wants to see), every caller waits for
// one shared request that starts when the running one ends.
export function loadIncidents(): Promise<void> {
    if (!running) return startFetch();
    if (!queued) {
        queued = running.then(() => {
            queued = undefined;
            return running ?? startFetch();
        });
    }
    return queued;
}

// The 15 s tick: a slow request still running is enough, no second one is started behind it.
function pollIncidents(): void {
    if (!running) startFetch();
}

// The Dispatcher Settings (caller details on markers, CJIS reminder, employee numbers, incident types) are shared across
// dispatchers, so re-read them when the board starts and when an incident is opened (cheap)
// rather than on every poll (the settings blob can carry the agency logo).
export function refreshSharedSettings(): void {
    getDispatcherSettings().then((s) => {
        dispatcherStore.callerOnMarkers = s.caller_on_markers !== false;
        dispatcherStore.cjisReminder = cjisReminderFrom(s);
        applyOperatorNumbers(operatorNumbersFrom(s));
        setClosedMarkerMinutes(closedMarkerMinutesFrom(s));
        dispatcherStore.incidentTypes = incidentTypeOptions(s);
    }).catch(() => { /* keep last */ });
}

// One contacts fetch for every detail that asks at the same moment (restoring several cards after a
// reload mounts them together); a later call fetches fresh, so newly connected users still show up.
let contactsInFlight: Promise<TakContact[]> | undefined;
export function fetchContactsShared(): Promise<TakContact[]> {
    if (!contactsInFlight) {
        contactsInFlight = getContacts().finally(() => { contactsInFlight = undefined; });
    }
    return contactsInFlight;
}

// Start (or join) the poll; returns a release function. Loads at once on the first hold.
export function acquireIncidentPoll(): () => void {
    holders++;
    if (!timer) {
        loadIncidents();
        refreshSharedSettings();
        timer = setInterval(pollIncidents, POLL_MS);
    }
    let released = false;
    return () => {
        if (released) return;
        released = true;
        holders--;
        if (holders <= 0) {
            holders = 0;
            clearInterval(timer);
            timer = undefined;
        }
    };
}

// The open Event changed: drop the current interval so the next holder starts fresh against
// the new Event (the holders themselves re-acquire).
export function restartIncidentPoll(): void {
    if (!timer) return;
    clearInterval(timer);
    timer = undefined;
    if (holders > 0) {
        loadIncidents();
        refreshSharedSettings();
        timer = setInterval(pollIncidents, POLL_MS);
    }
}
