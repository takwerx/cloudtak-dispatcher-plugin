// Review fixes in the settings pages and the New Event form, checked in the component source:
// no form reset under a running address upload, no whole-list save from a list that never
// loaded, and a typed incident prefix that the event name no longer overwrites.
// Run: node --test plugin/test/review-fixes-settings.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (name: string) => readFileSync(new URL(`../components/${name}`, import.meta.url), 'utf8');

// The opening tag that holds `marker` (an attribute of it), from its '<' to its '>'.
function tagWith(text: string, marker: string): string {
    const at = text.indexOf(marker);
    assert.ok(at > 0, `${marker} is in the template`);
    assert.equal(text.indexOf(marker, at + 1), -1, `${marker} is there once`);
    return text.slice(text.lastIndexOf('<', at), text.indexOf('>', at) + 1);
}

// One function's text, from its header to the next function or section at the left margin.
function fn(text: string, header: string): string {
    const at = text.indexOf(header);
    assert.ok(at > 0, `${header} exists`);
    const end = text.indexOf('\n}\n', at);
    assert.ok(end > at);
    return text.slice(at, end + 2);
}

test('address sources: Add source and Replace file are off while an upload runs', () => {
    const vue = src('AddressSources.vue');
    assert.match(tagWith(vue, "@click='openAdd()'"), /:disabled='!isAdmin \|\| add\.busy'/);
    assert.match(tagWith(vue, "@click='openAdd(s)'"), /:disabled='!isAdmin \|\| add\.busy'/);
    // the only other way to close the form
    assert.match(tagWith(vue, "@click='add.open = false'"), /:disabled='add\.busy'/);
    // and the reset itself refuses, whoever calls it
    assert.match(fn(vue, 'function openAdd('), /\{\s+(?:\/\/[^\n]*\n\s*)*if \(add\.busy\) return;\s+Object\.assign\(add,/);
    assert.equal(vue.split('Object.assign(add,').length - 1, 1, 'one place resets the form');
});

test('address sources: a running upload reads the form once, before its first request', () => {
    const vue = src('AddressSources.vue');
    const load = fn(vue, 'async function load() {');
    const firstAwait = load.indexOf('await ');
    const tryAt = load.indexOf('try {');
    assert.ok(tryAt > 0 && firstAwait > tryAt);
    const head = load.slice(0, tryAt);
    assert.match(head, /const mapping = \{ \.\.\.add\.mapping \};/, 'a copy, not the form\'s own object');
    assert.match(head, /kind = add\.kind\b/);
    assert.match(head, /file = add\.file\b/);
    assert.match(head, /const statusKeep = statusLeftOut\.value \? \[\.\.\.add\.statusKeep\] : undefined;/);
    assert.match(head, /const dataAsOf = add\.asOf \?/);
    assert.match(head, /const replace = add\.replace\b/);
    // after that the form is only written to (progress, result, the emptied picker), never read
    const rest = load.slice(tryAt);
    assert.doesNotMatch(rest, /add\.(mapping|kind|asOf|statusKeep|replace|mode|url|refreshHours|name)\b/);
    assert.deepEqual(rest.match(/add\.file\b[^\n]*/g), ['add.file = null;']);
    assert.doesNotMatch(rest, /statusLeftOut/);
    const loop = rest.slice(rest.indexOf('for (let i = 0;'), rest.indexOf('commitAndConfirm('));
    assert.match(loop, /applyMapping\(mapping, r\)/);
    assert.match(loop, /await pushAddressRows\(sourceId, loadId, batch\)/);
});

test('dispatcher settings: nothing is saved until the saved settings have loaded', () => {
    const vue = src('DispatcherSettings.vue');
    assert.match(vue, /const settingsState = ref<'loading' \| 'ready' \| 'failed'>\('loading'\);/);
    assert.match(vue, /const settingsReady = computed\(\(\) => settingsState\.value === 'ready'\);/);
    // ready only after every editor is filled; failed when the read throws
    const load = fn(vue, 'async function loadSettings() {');
    assert.match(load, /^async function loadSettings\(\) \{\s+settingsState\.value = 'loading';\s+try \{\s+const s = await getDispatcherSettings\(\);/);
    assert.match(load, /allowedGroups\.value = allowedGroupsFrom\(s\);[\s\S]+agency\.logo = saved\.logo \?\? null;\s+\}\s+settingsState\.value = 'ready';\s+\} catch \{\s+settingsState\.value = 'failed';\s+\}/);
    assert.equal(vue.split("settingsState.value = 'ready'").length - 1, 1);
    assert.equal(vue.split('await getDispatcherSettings()').length - 1, 1);
    // the whole-value savers refuse before they send anything
    for (const header of ['async function saveAllowedGroups(next: string[]) {', 'async function addGroup() {', 'async function saveAgency() {']) {
        assert.match(fn(vue, header), /\{\s+if \(!settingsReady\.value\) return;/, header);
    }
    // allowed groups: add, its box, remove
    assert.match(tagWith(vue, "data-test='allowed-group-add'"), /:disabled='!isAdmin \|\| !settingsReady \|\| savingGroups \|\| !newGroup\.trim\(\)'/);
    assert.match(tagWith(vue, "data-test='allowed-group-input'"), /:disabled='!isAdmin \|\| !settingsReady \|\| savingGroups'/);
    assert.match(tagWith(vue, "@click='removeGroup(g)'"), /:disabled='!settingsReady \|\| savingGroups'/);
    // "everyone can use it" is only said about a list that was read
    assert.match(vue, /v-else-if='settingsReady'\s+class='text-muted small'\s+>\s+No groups listed/);
    // report header: both boxes, the logo picker, remove logo, save
    assert.match(tagWith(vue, "v-model='agency.name'"), /:disabled='!settingsReady'/);
    assert.match(tagWith(vue, "v-model='agency.id'"), /:disabled='!settingsReady'/);
    assert.match(tagWith(vue, "@change='onLogoFile'"), /:disabled='!settingsReady'/);
    assert.match(tagWith(vue, "@click='agency.logo = null'"), /:disabled='!settingsReady'/);
    assert.match(tagWith(vue, "@click='saveAgency'"), /:disabled='!settingsReady \|\| savingAgency'/);
    // the switches and the dropdown are not offered from defaults either
    for (const marker of ["@change='saveCallerOnMarkers'", "@change='saveCjisEnabled'", "@click='saveCjisText'", "data-test='cjis-text'", "@change='saveOperatorNumbers'", "@change='saveClosedMinutes'"]) {
        assert.match(tagWith(vue, marker), /:disabled='[^']*!settingsReady[^']*'/, marker);
    }
});

test('dispatcher settings: a failed read says so, with Retry as the one way to read again', () => {
    const vue = src('DispatcherSettings.vue');
    assert.match(tagWith(vue, "data-test='settings-load-failed'"), /v-if='settingsState === "failed"'/);
    assert.match(vue, /Could not load the saved settings\. Nothing can be changed until they load\./);
    assert.match(tagWith(vue, "data-test='settings-retry'"), /@click='loadSettings'/);
    assert.match(vue, /data-test='settings-retry'\s+@click='loadSettings'\s+>\s+Retry\s+<\/button>/);
    assert.equal(vue.split("@click='loadSettings'").length - 1, 1);
    assert.match(vue, /onMounted\(\(\) => \{[\s\S]+void loadSettings\(\);\s+\}\);/);
    assert.doesNotMatch(vue, /catch \{ \/\* older server/, 'the read no longer fails silently');
});

test('incident types: the list is not saved until the saved list has loaded', () => {
    const vue = src('IncidentTypesSettings.vue');
    assert.match(vue, /const listState = ref<'loading' \| 'ready' \| 'failed'>\('loading'\);/);
    assert.match(vue, /const listReady = computed\(\(\) => listState\.value === 'ready'\);/);
    const load = fn(vue, 'async function loadTypes() {');
    assert.match(load, /^async function loadTypes\(\) \{\s+listState\.value = 'loading';\s+try \{\s+const s = await getDispatcherSettings\(\);/);
    assert.match(load, /shareTypes\(\);\s+listState\.value = 'ready';\s+\} catch \{\s+listState\.value = 'failed';\s+\}/);
    assert.equal(vue.split("listState.value = 'ready'").length - 1, 1);
    assert.match(fn(vue, 'async function saveTypes('), /\{\s+if \(!listReady\.value\) return false;/);
    assert.match(fn(vue, 'async function saveOnly() {'), /\{\s+if \(!listReady\.value\) return;/);
    // every save goes through one of those two
    assert.equal(vue.split('putDispatcherSetting(').length - 1, 2);
    for (const marker of ["data-test='incident-types-only'", "data-test='incident-types-file'", "data-test='incident-type-code'", "data-test='incident-type-name'"]) {
        assert.match(tagWith(vue, marker), /:disabled='!isAdmin \|\| !listReady \|\| saving'/, marker);
    }
    assert.match(tagWith(vue, "@click='addType'"), /:disabled='!isAdmin \|\| !listReady \|\| /);
    assert.match(tagWith(vue, "@click='removeType(t)'"), /:disabled='!listReady \|\| saving'/);
    // "No incident types loaded yet" is only said about a list that was read
    assert.match(vue, /v-if='listReady && !types\.length'/);
});

test('incident types: a failed read says so, with Retry as the one way to read again', () => {
    const vue = src('IncidentTypesSettings.vue');
    assert.match(tagWith(vue, "data-test='incident-types-load-failed'"), /v-if='listState === "failed"'/);
    assert.match(vue, /Could not load the incident types\. Nothing can be changed until they load\./);
    assert.match(vue, /data-test='incident-types-retry'\s+@click='loadTypes'\s+>\s+Retry\s+<\/button>/);
    assert.equal(vue.split("@click='loadTypes'").length - 1, 1);
    assert.match(vue, /onMounted\(loadTypes\);/);
    assert.doesNotMatch(vue, /catch \{ \/\* older server/, 'the read no longer fails silently');
});

test('new event: a typed prefix is kept, an emptied one follows the name again', () => {
    const vue = src('EventsView.vue');
    assert.match(tagWith(vue, "v-model='form.prefix'"), /@input='onPrefixInput'/);
    assert.match(fn(vue, 'function onPrefixInput('), /\{\s+prefixDirty = \(ev\.target as HTMLInputElement\)\.value\.trim\(\) !== '';\s+\}/);
    assert.match(fn(vue, 'function onNameInput() {'), /if \(!prefixDirty\) form\.prefix = derivePrefix\(form\.name\);/);
    // a new form starts by following the name
    assert.match(fn(vue, 'function openCreate() {'), /form\.prefix = '';\s+prefixDirty = false;/);
    // and Create never sends an empty prefix
    assert.equal(vue.split("(form.prefix || derivePrefix(form.name) || 'INC').toUpperCase()").length - 1, 2);
});
