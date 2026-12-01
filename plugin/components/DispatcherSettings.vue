<!-- Dispatcher Settings: everything shared by every event and every dispatcher on this CloudTAK
     (stored in dispatcher_settings). Opened from the Settings button in the Dispatcher's top bar, with or without
     an event open. Things that belong to one event (its report) open from that event's Event report button. -->
<template>
    <div class='d-flex flex-column h-100 overflow-hidden'>
        <div class='d-flex align-items-center px-3 py-2 border-bottom flex-shrink-0 gap-2'>
            <button
                class='btn btn-sm btn-outline-secondary'
                @click='emit("close")'
            >
                ← Back
            </button>
            <span class='fw-semibold'>Dispatcher Settings</span>
        </div>

        <div class='flex-grow-1 overflow-auto p-3 d-flex flex-column gap-3'>
            <div class='text-muted small'>
                These apply to every event and every dispatcher on this CloudTAK.
                An event's own report opens from its Report button while that event is open.
            </div>

            <!-- The saved settings did not load: nothing shared can be changed until they do. -->
            <div
                v-if='settingsState === "failed"'
                class='alert alert-danger d-flex align-items-center gap-2 py-1 px-2 small mb-0'
                data-test='settings-load-failed'
            >
                <span class='flex-grow-1'>Could not load the saved settings. Nothing can be changed until they load.</span>
                <button
                    class='btn btn-sm btn-outline-secondary flex-shrink-0'
                    type='button'
                    data-test='settings-retry'
                    @click='loadSettings'
                >
                    Retry
                </button>
            </div>

            <!-- Display Mode: one monitor (windows over the map) or several (the workspace window). Per computer:
                 any dispatcher sets it, it is remembered in this browser and changes nothing for anyone else. -->
            <div>
                <div class='small text-muted fw-semibold text-uppercase mb-1 d-flex align-items-center gap-2'>
                    Display Mode
                    <span
                        class='badge bg-info text-dark fw-normal'
                        title='Remembered in this browser on this computer; it does not change anyone else'
                    >This computer only</span>
                </div>
                <div class='card border'>
                    <div class='card-body py-2 px-3 d-flex flex-column gap-2 small'>
                        <div
                            v-for='m in displayModeChoices'
                            :key='m.value'
                            class='form-check mb-0'
                        >
                            <input
                                :id='`displayMode-${m.value}`'
                                v-model='displayMode'
                                class='form-check-input'
                                type='radio'
                                name='displayMode'
                                :value='m.value'
                                :data-test='`display-mode-${m.value}`'
                                @change='saveMode'
                            >
                            <label
                                class='form-check-label'
                                :for='`displayMode-${m.value}`'
                            >
                                <span class='fw-semibold'>{{ m.label }}</span>
                                <span class='d-block text-muted'>{{ m.help }}</span>
                            </label>
                        </div>
                        <span class='text-muted'>
                            Changing it closes the open incident windows, and a popped-out Dispatcher returns to the
                            menu. In Single Monitor Mode the incidents reopen over the map when you go back to the
                            list; in Multi-Monitor Mode they reopen when you press Workspace.
                        </span>
                        <span
                            v-if='displayModeSaved'
                            class='text-muted d-inline-flex align-items-center gap-1'
                        ><IconCheck
                            :size='16'
                            stroke='1'
                        />Saved on this computer</span>
                    </div>
                </div>
            </div>

            <hr class='my-1'>

            <!-- Caller details on map markers -->
            <div>
                <div class='small text-muted fw-semibold text-uppercase mb-1'>
                    Caller Details
                </div>
                <div class='card border'>
                    <div class='card-body py-2 px-3 d-flex flex-column gap-2 small'>
                        <div class='form-check form-switch mb-0'>
                            <input
                                id='callerOnMarkers'
                                v-model='callerOnMarkers'
                                class='form-check-input'
                                type='checkbox'
                                :disabled='!settingsReady || savingCaller'
                                @change='saveCallerOnMarkers'
                            >
                            <label
                                class='form-check-label'
                                for='callerOnMarkers'
                            >Show callers on incident markers</label>
                        </div>
                        <div class='text-muted small'>
                            On: field units see every caller (name, phone, note) and can tap the primary
                            caller's number to call. Off: no caller details reach field devices; they stay
                            in the Dispatcher only. Applies to every dispatcher on this
                            CloudTAK; markers already on the map update the next time the incident changes.
                        </div>
                        <div
                            v-if='callerError'
                            class='text-danger small'
                        >
                            {{ callerError }}
                        </div>
                    </div>
                </div>
            </div>

            <hr class='my-1'>

            <!-- Agency header + logo, printed on every event's report -->
            <div>
                <div class='small text-muted fw-semibold text-uppercase mb-1'>
                    Report Header
                </div>
                <div class='card border'>
                    <div class='card-body py-2 px-3 d-flex flex-column gap-2 small'>
                        <div class='text-muted small'>
                            Appears at the top of every event's after-action report.
                        </div>
                        <label class='mb-0 text-muted'>Agency name
                            <input
                                v-model='agency.name'
                                type='text'
                                class='form-control form-control-sm border'
                                :disabled='!settingsReady'
                                placeholder='e.g. New Hanover Co PS Comms'
                            >
                        </label>
                        <label class='mb-0 text-muted'>Agency ID
                            <input
                                v-model='agency.id'
                                type='text'
                                class='form-control form-control-sm border'
                                :disabled='!settingsReady'
                                placeholder='e.g. FDID / ORI'
                            >
                        </label>
                        <div class='d-flex align-items-center gap-2'>
                            <img
                                v-if='agency.logo'
                                :src='agency.logo'
                                alt='Agency logo'
                                style='max-height:40px;max-width:90px'
                            >
                            <input
                                type='file'
                                accept='image/*'
                                class='form-control form-control-sm border flex-grow-1'
                                data-test='agency-logo-file'
                                :disabled='!settingsReady'
                                @change='onLogoFile'
                            >
                            <button
                                v-if='agency.logo'
                                class='btn btn-sm btn-link text-danger p-0 text-decoration-none'
                                title='Remove logo'
                                aria-label='Remove logo'
                                :disabled='!settingsReady'
                                @click='agency.logo = null'
                            >
                                <IconX
                                    :size='16'
                                    stroke='1'
                                />
                            </button>
                        </div>
                        <div
                            v-if='agencyError'
                            class='alert alert-danger py-1 px-2 small mb-0'
                        >
                            {{ agencyError }}
                        </div>
                        <div class='d-flex gap-2'>
                            <button
                                class='btn btn-sm btn-outline-secondary'
                                data-test='agency-save'
                                :disabled='!settingsReady || savingAgency'
                                @click='saveAgency'
                            >
                                <span
                                    v-if='savingAgency'
                                    class='spinner-border spinner-border-sm me-1'
                                /><IconCheck
                                    v-if='agencySaved'
                                    :size='16'
                                    stroke='1'
                                    class='me-1'
                                />{{ agencySaved ? 'Saved' : 'Save header' }}
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            <hr class='my-1'>

            <!-- CJIS reminder line on every standalone incident. CloudTAK system admin only. -->
            <div>
                <div class='small text-muted fw-semibold text-uppercase mb-1 d-flex align-items-center gap-2'>
                    CJIS Reminder
                    <span
                        class='badge bg-secondary text-white fw-normal'
                        title='Only a CloudTAK system admin can change this'
                    >CloudTAK admin only</span>
                </div>
                <div class='card border'>
                    <div class='card-body py-2 px-3 d-flex flex-column gap-2 small'>
                        <div class='form-check form-switch mb-0'>
                            <input
                                id='cjisReminderEnabled'
                                v-model='cjisEnabled'
                                class='form-check-input'
                                type='checkbox'
                                data-test='cjis-enabled'
                                :disabled='!isAdmin || !settingsReady || savingCjis'
                                @change='saveCjisEnabled'
                            >
                            <label
                                class='form-check-label'
                                for='cjisReminderEnabled'
                            >Show the reminder on every incident</label>
                        </div>
                        <label class='mb-0 text-muted'>Reminder text
                            <input
                                v-model='cjisText'
                                type='text'
                                maxlength='300'
                                class='form-control form-control-sm border'
                                data-test='cjis-text'
                                :disabled='!isAdmin || !settingsReady || savingCjis'
                                :placeholder='CJIS_REMINDER_DEFAULT_TEXT'
                                @keyup.enter='saveCjisText'
                            >
                        </label>
                        <div class='d-flex align-items-center gap-2'>
                            <button
                                class='btn btn-sm btn-outline-secondary'
                                type='button'
                                data-test='cjis-save'
                                :disabled='!isAdmin || !settingsReady || savingCjis'
                                @click='saveCjisText'
                            >
                                <span
                                    v-if='savingCjis'
                                    class='spinner-border spinner-border-sm me-1'
                                /><IconCheck
                                    v-if='cjisSaved'
                                    :size='16'
                                    stroke='1'
                                    class='me-1'
                                />{{ cjisSaved ? 'Saved' : 'Save text' }}
                            </button>
                            <span class='text-muted small'>Blank resets to the default wording.</span>
                        </div>
                        <div class='text-muted small'>
                            One line at the top of every standalone incident, for every dispatcher on this
                            CloudTAK. Only the CloudTAK system admin account can turn it off or change the wording.
                        </div>
                        <div
                            v-if='cjisError'
                            class='text-danger small'
                        >
                            {{ cjisError }}
                        </div>
                    </div>
                </div>
            </div>

            <hr class='my-1'>

            <!-- Who can use the Dispatcher: limit it to chosen TAK groups. Off (empty list) by default. CloudTAK system admin only. -->
            <div>
                <div class='small text-muted fw-semibold text-uppercase mb-1 d-flex align-items-center gap-2'>
                    Who Can Use The Dispatcher
                    <span
                        class='badge bg-secondary text-white fw-normal'
                        title='Only a CloudTAK system admin can change this'
                    >CloudTAK admin only</span>
                </div>
                <div class='card border'>
                    <div class='card-body py-2 px-3 d-flex flex-column gap-2 small'>
                        <div class='text-muted small'>
                            Leave the list empty and everyone signed in to CloudTAK gets the Dispatcher. Add TAK
                            groups and only members of those groups get it. CloudTAK system admins always do.
                            Everyone else loses the menu item, and the server refuses them too.
                        </div>
                        <div
                            v-if='allowedGroups.length'
                            class='d-flex flex-wrap gap-1'
                            data-test='allowed-groups'
                        >
                            <span
                                v-for='g in allowedGroups'
                                :key='g'
                                class='badge bg-secondary text-white fw-normal d-inline-flex align-items-center gap-1'
                            >
                                {{ g }}
                                <button
                                    v-if='isAdmin'
                                    type='button'
                                    class='btn btn-sm p-0 border-0 bg-transparent text-white lh-1'
                                    :title='`Remove ${g}`'
                                    :disabled='!settingsReady || savingGroups'
                                    @click='removeGroup(g)'
                                ><IconX
                                    :size='14'
                                    stroke='2'
                                /></button>
                            </span>
                        </div>
                        <div
                            v-else-if='settingsReady'
                            class='text-muted small'
                        >
                            No groups listed: everyone can use the Dispatcher.
                        </div>
                        <div class='d-flex align-items-center gap-2'>
                            <input
                                v-model='newGroup'
                                type='text'
                                class='form-control form-control-sm border'
                                list='dispatcherAllowedGroupChoices'
                                placeholder='TAK group name'
                                maxlength='200'
                                data-test='allowed-group-input'
                                :disabled='!isAdmin || !settingsReady || savingGroups'
                                @keyup.enter='addGroup'
                            >
                            <datalist id='dispatcherAllowedGroupChoices'>
                                <option
                                    v-for='g in myGroups'
                                    :key='g'
                                    :value='g'
                                />
                            </datalist>
                            <button
                                type='button'
                                class='btn btn-sm btn-primary'
                                data-test='allowed-group-add'
                                :disabled='!isAdmin || !settingsReady || savingGroups || !newGroup.trim()'
                                @click='addGroup'
                            >
                                Add
                            </button>
                            <span
                                v-if='savingGroups'
                                class='spinner-border spinner-border-sm'
                            />
                        </div>
                        <div class='text-muted small'>
                            The suggestions are your own TAK groups. You can type any group name, even one you are not in.
                            A change in a person's TAK groups can take a few minutes to show: TAK Server updates its own list first, then the Dispatcher checks it about once a minute.
                        </div>
                        <div
                            v-if='groupsError'
                            class='text-danger small'
                        >
                            {{ groupsError }}
                        </div>
                    </div>
                </div>
            </div>

            <hr class='my-1'>

            <!-- Employee numbers (who took, dispatched and closed each call). Off by default. CloudTAK system admin only. -->
            <div>
                <div class='small text-muted fw-semibold text-uppercase mb-1 d-flex align-items-center gap-2'>
                    Employee Numbers
                    <span
                        class='badge bg-secondary text-white fw-normal'
                        title='Only a CloudTAK system admin can change this'
                    >CloudTAK admin only</span>
                </div>
                <div class='card border'>
                    <div class='card-body py-2 px-3 d-flex flex-column gap-2 small'>
                        <div class='form-check form-switch mb-0'>
                            <input
                                id='operatorNumbersEnabled'
                                v-model='operatorNumbers'
                                class='form-check-input'
                                type='checkbox'
                                data-test='operator-numbers'
                                :disabled='!isAdmin || !settingsReady || savingOperatorNumbers'
                                @change='saveOperatorNumbers'
                            >
                            <label
                                class='form-check-label'
                                for='operatorNumbersEnabled'
                            >Record who took, dispatched and closed each call, by employee number</label>
                        </div>
                        <div class='text-muted small'>
                            For desks that share one CloudTAK login. When on, each dispatcher signs in once
                            with their employee number at the top of the Dispatcher, and every incident
                            records who took each call, the initial dispatcher, who closed it, and who wrote
                            each note, in the incident and on the report. It is not a password login: it
                            records who did what. Off leaves the Dispatcher as it is.
                        </div>
                        <div
                            v-if='operatorNumbersError'
                            class='text-danger small'
                        >
                            {{ operatorNumbersError }}
                        </div>
                    </div>
                </div>
            </div>

            <hr class='my-1'>

            <!-- Broadcast mode: how long a closed incident's marker stays on field devices. CloudTAK system admin only. -->
            <div>
                <div class='small text-muted fw-semibold text-uppercase mb-1 d-flex align-items-center flex-wrap gap-2'>
                    Broadcast Mode Incident Closed Marker Retention
                    <span
                        class='badge bg-secondary text-white fw-normal text-nowrap'
                        title='Only a CloudTAK system admin can change this'
                    >CloudTAK admin only</span>
                </div>
                <div class='card border'>
                    <div class='card-body py-2 px-3 d-flex flex-column gap-2 small'>
                        <div class='d-flex align-items-center gap-2'>
                            <select
                                id='closedMarkerMinutes'
                                v-model.number='closedMinutes'
                                class='form-select form-select-sm border'
                                style='width: auto'
                                data-test='closed-minutes'
                                :disabled='!isAdmin || !settingsReady || savingClosed'
                                @change='saveClosedMinutes'
                            >
                                <option
                                    v-for='m in closedMinuteChoices'
                                    :key='m'
                                    :value='m'
                                >
                                    {{ m === 0 ? '0 minutes (as soon as possible)' : `${m} minutes` }}
                                </option>
                            </select>
                            <span
                                v-if='savingClosed'
                                class='spinner-border spinner-border-sm'
                            />
                            <span
                                v-else-if='closedSaved'
                                class='text-muted d-inline-flex align-items-center gap-1'
                            ><IconCheck
                                :size='16'
                                stroke='1'
                            />Saved</span>
                        </div>
                        <div class='text-muted small'>
                            Markers for closed incidents go stale after the set time and are no longer visible on the map.
                        </div>
                        <div
                            v-if='closedError'
                            class='text-danger small'
                        >
                            {{ closedError }}
                        </div>
                    </div>
                </div>
            </div>

            <hr class='my-1'>

            <!-- Incident types: the admin's own list (CSV file or typed in) and the switch that removes
                 the built-in ones. CloudTAK system admin only. -->
            <div>
                <IncidentTypesSettings :is-admin='isAdmin' />
            </div>

            <hr class='my-1'>

            <!-- Local address data (verified points, intersections, place names). Admin only. -->
            <AddressSources :is-admin='isAdmin' />
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { IconX, IconCheck } from '@tabler/icons-vue';
import { getDispatcherSettings, putDispatcherSetting, getAccessGroups } from '../lib/events-client.ts';
import type { AgencySettings } from '../lib/events-client.ts';
import { dispatcherStore, applyOperatorNumbers } from '../lib/dispatcher-store.ts';
import { CJIS_REMINDER_DEFAULT_TEXT, cjisReminderFrom, isSystemAdmin } from '../lib/cjis-reminder.ts';
import { OPERATOR_SETTING, operatorNumbersFrom } from '../lib/operator.ts';
import IncidentTypesSettings from './IncidentTypesSettings.vue';
import {
    CLOSED_MARKER_MINUTE_CHOICES, closedMarkerMinutes, closedMarkerMinutesFrom, isClosedMarkerMinutes,
    setClosedMarkerMinutes,
} from '../lib/closed-window.ts';
import { saveDisplayMode } from '../lib/display-mode.ts';
import type { DisplayMode } from '../lib/display-mode.ts';
import AddressSources from './AddressSources.vue';
import { ALLOWED_GROUPS_SETTING, allowedGroupsFrom, withGroup, withoutGroup } from '../lib/access.ts';

const emit = defineEmits<{
    (e: 'close'): void;
}>();

// CloudTAK system admin (profile flag). Gates the CJIS reminder, employee numbers, the closed-marker
// window and the incident types (IncidentTypesSettings); the server refuses those writes for anyone else anyway.
const isAdmin = ref(false);

// The read of the saved settings. Until it is 'ready' the editors below show defaults, not what is
// stored, so none of them may save: one group added to a list that never loaded would replace the
// whole stored list, and Save header would wipe the stored agency name, ID and logo.
const settingsState = ref<'loading' | 'ready' | 'failed'>('loading');
const settingsReady = computed(() => settingsState.value === 'ready');

// ── Caller details on markers (deployment-shared; default on) ──
const callerOnMarkers = ref(true);
const savingCaller    = ref(false);
const callerError     = ref('');

async function saveCallerOnMarkers() {
    savingCaller.value = true;
    callerError.value = '';
    const want = callerOnMarkers.value;
    try {
        await putDispatcherSetting('caller_on_markers', want);
        dispatcherStore.callerOnMarkers = want;
    } catch (e) {
        callerOnMarkers.value = !want;
        callerError.value = e instanceof Error ? e.message : String(e);
    } finally {
        savingCaller.value = false;
    }
}

// ── CJIS reminder (deployment-shared; default on; CloudTAK system admin only) ──
const cjisEnabled = ref(true);
const cjisText    = ref('');
const savingCjis  = ref(false);
const cjisSaved   = ref(false);
const cjisError   = ref('');

// ── Employee numbers (deployment-shared; default off; CloudTAK system admin only) ──
const operatorNumbers       = ref(false);
const savingOperatorNumbers = ref(false);
const operatorNumbersError  = ref('');

async function saveOperatorNumbers() {
    savingOperatorNumbers.value = true;
    operatorNumbersError.value = '';
    const want = operatorNumbers.value;
    try {
        await putDispatcherSetting(OPERATOR_SETTING, want);
        applyOperatorNumbers(want);
    } catch (e) {
        operatorNumbers.value = !want;
        operatorNumbersError.value = e instanceof Error ? e.message : String(e);
    } finally {
        savingOperatorNumbers.value = false;
    }
}

async function saveCjisEnabled() {
    savingCjis.value = true;
    cjisError.value = '';
    const want = cjisEnabled.value;
    try {
        await putDispatcherSetting('cjis_reminder_enabled', want);
        dispatcherStore.cjisReminder = { ...dispatcherStore.cjisReminder, enabled: want };
    } catch (e) {
        cjisEnabled.value = !want;
        cjisError.value = e instanceof Error ? e.message : String(e);
    } finally {
        savingCjis.value = false;
    }
}

async function saveCjisText() {
    savingCjis.value = true;
    cjisError.value = '';
    const text = cjisText.value.trim();
    try {
        // The server stores the default when the text is blank; mirror that locally.
        await putDispatcherSetting('cjis_reminder_text', text);
        cjisText.value = text || CJIS_REMINDER_DEFAULT_TEXT;
        dispatcherStore.cjisReminder = { ...dispatcherStore.cjisReminder, text: cjisText.value };
        cjisSaved.value = true;
        setTimeout(() => { cjisSaved.value = false; }, 2000);
    } catch (e) {
        cjisError.value = e instanceof Error ? e.message : String(e);
    } finally {
        savingCjis.value = false;
    }
}

// ── Display Mode (per computer: remembered in this browser; default Single Monitor; anyone can set it) ──
const displayModeChoices: { value: DisplayMode; label: string; help: string }[] = [
    {
        value: 'single',
        label: 'Single Monitor Mode (default)',
        help:  'Undock opens an incident in a window over the map, inside CloudTAK. Best for one screen.',
    },
    {
        value: 'multi',
        label: 'Multi-Monitor Mode',
        help:  'The Dispatcher pop-out opens a workspace window to drag onto another monitor and maximize: '
             + 'the Dispatcher pinned on its right, undocked incidents opening in the space beside it, the map '
             + 'staying on the first monitor. It closes if the CloudTAK tab is closed or reloaded (one click '
             + 'reopens it). The browser may ask once to allow pop-ups for this site.',
    },
];
const displayMode      = ref<DisplayMode>(dispatcherStore.displayMode);
const displayModeSaved = ref(false);

function saveMode() {
    dispatcherStore.displayMode = displayMode.value = saveDisplayMode(displayMode.value);
    displayModeSaved.value = true;
    setTimeout(() => { displayModeSaved.value = false; }, 2000);
}

// ── Closed-marker retention (deployment-shared; broadcast mode; CloudTAK system admin only) ──
// A value set outside the dropdown's choices (an older or hand-edited setting) is still offered so
// the dropdown shows what is actually in force.
const closedMinutes = ref<number>(closedMarkerMinutes());
const closedMinuteChoices = computed(() => {
    const list = [...CLOSED_MARKER_MINUTE_CHOICES];
    if (!list.includes(closedMinutes.value)) list.push(closedMinutes.value);
    return list.sort((a, b) => a - b);
});
const savingClosed  = ref(false);
const closedSaved   = ref(false);
const closedError   = ref('');

async function saveClosedMinutes() {
    closedError.value = '';
    const want = closedMinutes.value;
    const before = closedMarkerMinutes();
    if (!isClosedMarkerMinutes(want)) {
        closedMinutes.value = before;
        return;
    }
    savingClosed.value = true;
    try {
        await putDispatcherSetting('closed_marker_minutes', want);
        setClosedMarkerMinutes(want);
        closedSaved.value = true;
        setTimeout(() => { closedSaved.value = false; }, 2000);
    } catch (e) {
        closedMinutes.value = before;
        closedError.value = e instanceof Error ? e.message : String(e);
    } finally {
        savingClosed.value = false;
    }
}

// ── Who can use the Dispatcher (deployment-shared; default everyone; CloudTAK system admin only) ──
// A list of TAK group names. Empty: everyone signed in gets the Dispatcher. With names: only members of those
// groups, and CloudTAK system admins. The server refuses everyone else; their menu item is hidden.
const allowedGroups      = ref<string[]>([]);
const myGroups           = ref<string[]>([]);
const newGroup           = ref('');
const savingGroups       = ref(false);
const groupsError        = ref('');

async function saveAllowedGroups(next: string[]) {
    if (!settingsReady.value) return;
    savingGroups.value = true;
    groupsError.value = '';
    try {
        await putDispatcherSetting(ALLOWED_GROUPS_SETTING, next);
        allowedGroups.value = next;
    } catch (e) {
        groupsError.value = e instanceof Error ? e.message : String(e);
    } finally {
        savingGroups.value = false;
    }
}

async function addGroup() {
    if (!settingsReady.value) return;
    const next = withGroup(allowedGroups.value, newGroup.value);
    if (!next) {
        if (newGroup.value.trim()) groupsError.value = 'That group is already in the list, or the list is full.';
        return;
    }
    await saveAllowedGroups(next);
    if (!groupsError.value) newGroup.value = '';
}

async function removeGroup(name: string) {
    await saveAllowedGroups(withoutGroup(allowedGroups.value, name));
}

// ── Agency header (moved here from ReportView; reports read it at export time) ──
const agency       = reactive<AgencySettings>({ name: '', id: '', logo: null });
const savingAgency = ref(false);
const agencySaved  = ref(false);
const agencyError  = ref('');

async function saveAgency() {
    if (!settingsReady.value) return;
    savingAgency.value = true;
    agencyError.value = '';
    try {
        await putDispatcherSetting('agency', { name: agency.name.trim(), id: agency.id.trim(), logo: agency.logo });
        agencySaved.value = true;
        setTimeout(() => { agencySaved.value = false; }, 2000);
    } catch (e) {
        agencyError.value = e instanceof Error ? e.message : String(e);
    } finally {
        savingAgency.value = false;
    }
}

// Downscale the chosen image to a bounded data URI (≤120px tall) so the logo fits the
// settings row cap and prints crisply without shipping a multi-MB original.
function onLogoFile(ev: Event) {
    agencyError.value = '';
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, 120 / img.height, 360 / img.width);
        const canvas = document.createElement('canvas');
        canvas.width  = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) { agencyError.value = 'Could not process image'; return; }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        agency.logo = canvas.toDataURL('image/png');
    };
    img.onerror = () => {
        URL.revokeObjectURL(url);
        agencyError.value = 'Could not read image file';
    };
    img.src = url;
}

// Read the saved settings into the editors. Also what Retry runs after a failed read.
async function loadSettings() {
    settingsState.value = 'loading';
    try {
        const s = await getDispatcherSettings();
        callerOnMarkers.value = s.caller_on_markers !== false;
        dispatcherStore.callerOnMarkers = callerOnMarkers.value;
        const cjis = cjisReminderFrom(s);
        cjisEnabled.value = cjis.enabled;
        cjisText.value    = cjis.text;
        dispatcherStore.cjisReminder = cjis;
        operatorNumbers.value = operatorNumbersFrom(s);
        applyOperatorNumbers(operatorNumbers.value);
        closedMinutes.value = setClosedMarkerMinutes(closedMarkerMinutesFrom(s));
        allowedGroups.value = allowedGroupsFrom(s);
        const saved = s.agency as Partial<AgencySettings> | undefined;
        if (saved) {
            agency.name = saved.name ?? '';
            agency.id   = saved.id ?? '';
            agency.logo = saved.logo ?? null;
        }
        settingsState.value = 'ready';
    } catch {
        settingsState.value = 'failed';
    }
}

onMounted(() => {
    isSystemAdmin().then(async (admin) => {
        isAdmin.value = admin;
        if (admin) { try { myGroups.value = await getAccessGroups(); } catch { /* typing a name still works */ } }
    });
    void loadSettings();
});
</script>
