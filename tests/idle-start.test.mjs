// Unit tests for "Start when idle" wording and limits (src/idleStartLogic.ts, issues #51, #52).
// Run with: node tests/idle-start.test.mjs
import assert from 'node:assert/strict';
import { canToggleIdleStart, idleStartNote, normalizeIdleMinutes, showIdleStart } from '../src/idleStartLogic.ts';

const status = (platform, extra = {}) => ({ platform, enabled: false, blocked: null, ...extra });

assert.equal(normalizeIdleMinutes('10'), 10);
assert.equal(normalizeIdleMinutes('2.6'), 3);
assert.equal(normalizeIdleMinutes('0'), 1);
assert.equal(normalizeIdleMinutes(9999), 120);
for (const bad of ['', ' ', 'abc', undefined, NaN]) assert.equal(normalizeIdleMinutes(bad), 3);

assert.equal(showIdleStart(status('macos')), true);
assert.equal(showIdleStart(status('linux', { blocked: 'no-idle-protocol' })), true, 'shown, but explained');
assert.equal(showIdleStart(status('windows', { blocked: 'unsupported' })), false);
assert.equal(showIdleStart(null), false, 'browser mode');

assert.equal(canToggleIdleStart(status('linux')), true);
assert.equal(canToggleIdleStart(status('linux', { blocked: 'no-idle-protocol' })), false);
assert.equal(canToggleIdleStart(status('linux', { blocked: 'no-idle-protocol', enabled: true })), true, 'can still be turned off');

assert.match(idleStartNote(status('macos')), /doesn't lock/);
assert.match(idleStartNote(status('linux')), /not both/);
assert.match(idleStartNote(status('linux', { blocked: 'no-idle-protocol' })), /README/);
assert.match(idleStartNote(status('macos', { blocked: 'move-app' })), /Applications/);
assert.match(idleStartNote(status('linux', { blocked: 'something-new' })), /can't be started/);

console.log('✅ idle-start: all passed');
