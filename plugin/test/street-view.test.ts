// Proof tests for the Street View window (lib/street-view.ts, no imports, loaded as it ships):
//   node --test plugin/test/*.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { streetViewUrl, openStreetView, STREET_VIEW_WINDOW } from '../lib/street-view.ts';

test('a real point gives the Google Maps panorama URL, six decimals', () => {
    assert.equal(
        streetViewUrl(42.3601, -71.0589),
        'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=42.360100,-71.058900',
    );
});

test('no point, a bad point or 0,0 gives no URL', () => {
    for (const [lat, lon] of [[null, null], [undefined, 1], ['42', '-71'], [NaN, 1], [1, Infinity], [91, 0], [0, -181], [0, 0]]) {
        assert.equal(streetViewUrl(lat, lon), null, `${String(lat)},${String(lon)}`);
    }
});

function fakeWindow(ret: object | null) {
    const calls: unknown[][] = [];
    return { calls, win: { open: (...a: unknown[]) => { calls.push(a); return ret; } } as unknown as Pick<Window, 'open'> };
}

test('opens one named popup window, so a second press reuses it, and cuts the opener', () => {
    const popup = { opener: {} as unknown, focused: false, focus() { this.focused = true; } };
    const { calls, win } = fakeWindow(popup);
    assert.equal(openStreetView(42.36, -71.05, win), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1], STREET_VIEW_WINDOW);
    assert.match(String(calls[0][2]), /popup/);
    assert.doesNotMatch(String(calls[0][2]), /noopener/);
    assert.equal(popup.opener, null);
    assert.equal(popup.focused, true);
});

test('no point: no window; blocked popup: reports false', () => {
    const a = fakeWindow({});
    assert.equal(openStreetView(0, 0, a.win), false);
    assert.equal(a.calls.length, 0);
    const b = fakeWindow(null);
    assert.equal(openStreetView(42.36, -71.05, b.win), false);
});
