// Proof test for the minimatch Dependabot alert (ops #530, GHSA: denial of service via globparts
// amplification, affects minimatch >= 7.0.0 and < 11.0.1). Plain node, no install needed:
//   node --test plugin/test/*.test.ts
// Reads plugin/package-lock.json and fails if any copy of minimatch in the vulnerable range comes back,
// or if the override that keeps it out is removed. Build-time packages only; none of this ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const major = (v: string) => Number(v.split('.')[0]);
const minor = (v: string) => Number(v.split('.')[1]);
const patch = (v: string) => Number(v.split('.')[2].split('-')[0]);
const vulnerable = (v: string) => {
    if (major(v) < 7) return false;
    if (major(v) > 11) return false;
    if (major(v) === 11) return minor(v) === 0 && patch(v) < 1;
    return true;
};

test('the lockfile has no minimatch in the vulnerable range', () => {
    const copies = Object.entries<{ version: string }>(lock.packages)
        .filter(([path]) => path === 'node_modules/minimatch' || path.endsWith('/node_modules/minimatch'));
    assert.ok(copies.length > 0, 'no minimatch found in the lockfile; has the test lost its target?');
    for (const [path, p] of copies) {
        assert.ok(!vulnerable(p.version), `${path} is ${p.version}, vulnerable (needs 11.0.1 or newer)`);
    }
});

test('package.json keeps the minimatch override', () => {
    assert.equal(pkg.overrides?.minimatch, '^11.0.25');
});

test('glob 10 (cannot run on minimatch 11) is not in the lockfile', () => {
    // glob 10 returns no matches at all on minimatch 11, so the override above needs archiver-utils on glob 13.
    for (const [path, p] of Object.entries<{ version: string }>(lock.packages)) {
        if (path === 'node_modules/glob' || path.endsWith('/node_modules/glob')) {
            assert.ok(major(p.version) >= 13, `${path} is ${p.version}; glob below 13 breaks on minimatch 11`);
        }
    }
});

// Dependabot alerts #30, #32, #33, #35 (ops #1728), all build-time packages in plugin/package-lock.json:
//   glob 13.0.5 to 14.0.5 (fixed in 14.0.6), cross-spawn 7.0.0 to 7.0.x (fixed in 7.1.0),
//   minimatch 11.0.0 to 11.0.7 (fixed in 11.0.8; GHSA-cf2h-pxjq-68xw and GHSA-c859-jr93-m5j4).
const atLeast = (v: string, min: [number, number, number]) => {
    const got = [major(v), minor(v), patch(v)];
    for (let i = 0; i < 3; i++) {
        if (got[i] !== min[i]) return got[i] > min[i];
    }
    return true;
};
const copiesOf = (name: string) => Object.entries<{ version: string }>(lock.packages)
    .filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`));

test('glob is held at 14.0.6 or newer (alert 30, build-time package)', () => {
    assert.equal(pkg.overrides?.glob, '^14.0.6');
    const copies = copiesOf('glob');
    assert.ok(copies.length > 0, 'no glob found in the lockfile; has the test lost its target?');
    for (const [path, p] of copies) {
        assert.ok(atLeast(p.version, [14, 0, 6]), `${path} is ${p.version}; needs 14.0.6 or newer`);
    }
});

// Alert #37: minimatch 11.0.0 to 11.0.24 (fixed in 11.0.25; GHSA-p9q2-3w37-w9wr).
test('minimatch is 11.0.25 or newer (alerts 33, 35 and 37, build-time package)', () => {
    for (const [path, p] of copiesOf('minimatch')) {
        assert.ok(atLeast(p.version, [11, 0, 25]), `${path} is ${p.version}; needs 11.0.25 or newer`);
    }
});

test('cross-spawn is 7.1.0 or newer (alert 32, build-time package)', () => {
    const copies = copiesOf('cross-spawn');
    assert.ok(copies.length > 0, 'no cross-spawn found in the lockfile; has the test lost its target?');
    for (const [path, p] of copies) {
        assert.ok(atLeast(p.version, [7, 1, 0]), `${path} is ${p.version}; needs 7.1.0 or newer`);
    }
});
