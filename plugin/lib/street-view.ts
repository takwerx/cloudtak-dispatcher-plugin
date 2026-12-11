// Street View in its own browser window (parity with the TAK-CAD WinTAK plugin, which shows Google Street
// View for an incident). CloudTAK's Content-Security-Policy blocks Google frames and scripts inside the
// app, so the view opens as a separate window of the Google Maps site instead. The dispatcher can move it
// to another monitor; pressing the button again for another incident reuses the same window.
// No API key is needed. No imports: plugin/test/street-view.test.ts loads this file as it ships.

export const STREET_VIEW_WINDOW = 'dispatcher-street-view';

// Google Maps URL that opens the Street View panorama nearest to a point. Returns null for a point
// that cannot be a real location (missing, not a number, out of range, or 0,0, which is "no location").
export function streetViewUrl(lat: unknown, lon: unknown): string | null {
    if (typeof lat !== 'number' || typeof lon !== 'number') return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    if (lat === 0 && lon === 0) return null;
    return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lon.toFixed(6)}`;
}

// Opens (or reuses) the Street View window. Returns false when there is no usable point or the browser
// blocked the window.
export function openStreetView(lat: unknown, lon: unknown, win: Pick<Window, 'open'> = window): boolean {
    const url = streetViewUrl(lat, lon);
    if (!url) return false;
    const w = win.open(url, STREET_VIEW_WINDOW, 'popup,width=960,height=640');
    if (!w) return false;
    // The Google page must not get a handle back to CloudTAK. 'noopener' cannot go in the features,
    // because with it a second press opens a new window instead of reusing this one.
    try { w.opener = null; } catch { /* cross-origin handle: already cut */ }
    try { w.focus(); } catch { /* ignore */ }
    return true;
}
