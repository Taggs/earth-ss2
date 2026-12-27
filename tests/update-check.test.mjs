// Unit tests for the daily self-update check's pure logic (src/updateLogic.ts, issue #31).
// Run with: node tests/update-check.test.mjs
import { afterManualCheck, cannotSelfUpdateMessage, manualCheckStatus, shouldCheckForUpdate, localIsoDate, updateReadyMessage } from '../src/updateLogic.ts';

let passed = 0;
let failed = 0;
function assert(name, cond) {
  if (cond) { console.log(`  ✅ PASS  ${name}`); passed++; }
  else { console.log(`  ❌ FAIL  ${name}`); failed++; }
}
const eq = (name, actual, expected) =>
  assert(`${name} (got ${JSON.stringify(actual)})`, JSON.stringify(actual) === JSON.stringify(expected));

const TODAY = '2026-12-09';

console.log('\nshouldCheckForUpdate — at most once per calendar day');
{
  eq('never checked → check', shouldCheckForUpdate('', TODAY, 'normal', true), true);
  eq('null lastCheck → check', shouldCheckForUpdate(null, TODAY, 'normal', true), true);
  eq('undefined lastCheck → check', shouldCheckForUpdate(undefined, TODAY, 'normal', true), true);
  eq('already checked today → skip', shouldCheckForUpdate(TODAY, TODAY, 'normal', true), false);
  eq('checked yesterday → check', shouldCheckForUpdate('2026-12-08', TODAY, 'normal', true), true);
  eq('checked last year → check', shouldCheckForUpdate('2025-12-09', TODAY, 'normal', true), true);
  eq('clock went backwards → check', shouldCheckForUpdate('2026-12-10', TODAY, 'normal', true), true);
}

console.log('\nshouldCheckForUpdate — never in screensaver modes');
{
  for (const mode of ['screensaver', 'configure', 'preview']) {
    eq(`${mode}, never checked → skip`, shouldCheckForUpdate('', TODAY, mode, true), false);
    eq(`${mode}, checked yesterday → skip`, shouldCheckForUpdate('2026-12-08', TODAY, mode, true), false);
  }
}

console.log('\nshouldCheckForUpdate — never when disabled');
{
  eq('disabled, never checked → skip', shouldCheckForUpdate('', TODAY, 'normal', false), false);
  eq('disabled, checked yesterday → skip', shouldCheckForUpdate('2026-12-08', TODAY, 'normal', false), false);
}

console.log('\nlocalIsoDate — local calendar date, zero-padded');
{
  eq('single-digit month/day padded', localIsoDate(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  eq('just after local midnight', localIsoDate(new Date(2026, 11, 9, 0, 1)), '2026-12-09');
  assert('defaults to now, YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(localIsoDate()));
}

console.log('\nupdateReadyMessage');
{
  eq('plain version', updateReadyMessage('1.3.0'), 'Earth Screensaver v1.3.0 is ready');
  eq('leading v not doubled', updateReadyMessage('v1.3.0'), 'Earth Screensaver v1.3.0 is ready');
}

console.log('\nafterManualCheck — Check now closes Settings only when there is an update (issue #44)');
{
  eq('update, no edits → close', afterManualCheck('ready', { open: true, unsaved: false }), 'close');
  eq('update, unsaved edits → warn', afterManualCheck('ready', { open: true, unsaved: true }), 'warn');
  eq('update, Settings already closed → stay', afterManualCheck('ready', { open: false, unsaved: true }), 'stay');
  for (const kind of ['up-to-date', 'failed']) {
    eq(`${kind} → stay`, afterManualCheck(kind, { open: true, unsaved: false }), 'stay');
    eq(`${kind}, unsaved edits → stay`, afterManualCheck(kind, { open: true, unsaved: true }), 'stay');
  }
  assert('no update wording', manualCheckStatus('up-to-date').startsWith('You are up to date'));
  assert('failure mentions the connection', manualCheckStatus('failed').includes('Check your connection'));
  assert('ready names the version', manualCheckStatus('ready', 'v1.5.0').startsWith('Version 1.5.0 is ready'));
}

console.log('\ncannotSelfUpdateMessage');
{
  assert('shows the version', cannotSelfUpdateMessage('1.5.0').startsWith("Version 1.5.0. This copy can't update itself."));
  assert('Mac: says to install it', cannotSelfUpdateMessage('1.5.0', true).includes('Applications folder'));
  assert('version unknown → no prefix', cannotSelfUpdateMessage('').startsWith("This copy can't update itself."));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
