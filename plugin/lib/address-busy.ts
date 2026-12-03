// What the New Incident form does when the public address service is over its allowance (ops #1682).
// The server (server/plugin-addressing.ts and plugin-takcad.ts) keeps this server inside the public
// service's policy and, over the allowance, answers with no public matches and `limited: true`.
// Kept out of the component so the proof tests (plugin/test/address-busy.test.ts) can run it. No CloudTAK imports.

// The server as a whole gets one lookup a second, so one second plus a little is the first time
// another lookup can go out. One person's own allowance refills slower (one every 4 seconds): the
// line under the box then asks the dispatcher to press Search.
export const BUSY_RETRY_MS = 1200;

export const BUSY_LINE = 'Address search is busy. Press Search in a moment.';
// After a map click there is no Search to press: the line asks the dispatcher to click again.
export const BUSY_CLICK_LINE = 'Address search is busy. Click the map again in a moment.';

export interface Lookup { limited?: boolean }

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// Ask once. If the server says it was limited and the typed text is still the one wanted, wait a moment
// and ask one more time. Never more than two asks, so this adds at most one lookup to the shared allowance.
export async function askAgain<T extends Lookup>(
    ask: () => Promise<T>,
    stillWanted: () => boolean,
    wait: (ms: number) => Promise<void> = sleep,
): Promise<T> {
    const first = await ask();
    if (!first.limited || !stillWanted()) return first;
    await wait(BUSY_RETRY_MS);
    if (!stillWanted()) return first;
    return ask();
}
