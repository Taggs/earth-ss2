// End-to-end test of the Windows self-update (issue #75). CI only: it installs per machine.
//   node scripts/updater-test-windows.mjs good|tampered <kit folder>
// The kit holds v0.0.1.exe, v0.0.2.exe and v0.0.2.exe.sig, built by .github/workflows/updater-test.yml.
// CI runners have no UAC prompt, so the wait for it is only imitated: begin_update_install, then try to close.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from '@playwright/test';

const [mode, kit] = process.argv.slice(2);
if (!process.env.CI || !['good', 'tampered'].includes(mode) || !kit) {
  console.error('CI only. Usage: updater-test-windows.mjs good|tampered <kit folder>');
  process.exit(2);
}
const EXE = 'C:\\Program Files\\Earth Screensaver\\Earth Screensaver.exe';
const SCR = 'C:\\Windows\\System32\\Earth Screensaver.scr';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ps = script => execFileSync('pwsh', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim();
const version = file => ps(`(Get-Item '${file}').VersionInfo.ProductVersion`);
const pids = () => ps(`(Get-Process 'Earth Screensaver' -ErrorAction Ignore).Id -join ','; exit 0`);
const must = (ok, message) => { if (!ok) throw new Error(message); };
async function waitFor(seconds, what, test) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1000)) {
    if (await test()) return;
  }
  throw new Error(`timed out: ${what}`);
}

const installer = fs.readFileSync(path.join(kit, 'v0.0.2.exe'));
const served = mode === 'good' ? installer : Buffer.concat([installer, Buffer.from('x')]); // same signature, one extra byte
let downloads = 0;
const server = http.createServer((req, res) => {
  if (req.url === '/latest.json') {
    res.end(JSON.stringify({
      version: '0.0.2', notes: 'test',
      platforms: { 'windows-x86_64': { url: 'http://127.0.0.1:8123/update.exe', signature: fs.readFileSync(path.join(kit, 'v0.0.2.exe.sig'), 'utf8').trim() } },
    }));
  } else {
    downloads++;
    res.end(served);
  }
}).listen(8123, '127.0.0.1');

let browser, lastError;
try {
  ps(`Get-Process 'Earth Screensaver' -ErrorAction Ignore | Stop-Process -Force; Remove-Item -Recurse -Force "$env:APPDATA\\com.earthscreensaver.app" -ErrorAction Ignore; exit 0`);
  execFileSync(path.join(kit, 'v0.0.1.exe'), ['/S']);
  must(version(EXE) === '0.0.1', `installed ${version(EXE)}, not 0.0.1`);

  spawn(EXE, { detached: true, stdio: 'ignore' }).unref();
  await waitFor(60, 'the app to start', async () => {
    browser = await chromium.connectOverCDP('http://127.0.0.1:9333').catch(err => { lastError = err; return null; });
    return browser?.contexts()[0]?.pages().length;
  });
  const page = browser.contexts()[0].pages()[0];
  const first = pids();
  await waitFor(120, 'the update to download', () => downloads > 0);

  if (mode === 'tampered') {
    await sleep(15_000);
    must(!(await page.$('#update-restart-btn')), 'a tampered update was offered');
    must(version(EXE) === '0.0.1' && pids() === first, 'a tampered update was installed, or the app restarted');
  } else {
    await page.waitForSelector('#update-restart-btn', { state: 'visible', timeout: 60_000 });
    const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
    await invoke('begin_update_install');
    await invoke('plugin:window|close', { label: 'main' });
    await sleep(3000);
    must(pids() === first, 'the app closed while an install was pending');
    must(await page.evaluate(() => innerWidth) < 1000, 'the app stayed full screen, over the permission prompt');
    await invoke('end_update_install');
    console.log('Close refused while installing');

    await page.evaluate(() => document.getElementById('update-restart-btn').click());
    await waitFor(120, 'v0.0.2 to be installed', () => { try { return version(EXE) === '0.0.2'; } catch { return false; } });
    await waitFor(60, 'the app to restart', () => { const now = pids(); return now && now !== first; });
    must(version(SCR) === '0.0.2', 'the System32 copy was not updated');
    const second = pids();
    await sleep(10_000);
    must(pids() === second, 'the new version did not stay up');
  }
  console.log(`PASS (${mode})`);
  process.exitCode = 0;
} catch (err) {
  console.error(`FAIL (${mode}):`, err, '\nLast connection error:', lastError?.message);
  console.error(ps(`Get-CimInstance Win32_Process | Where-Object Name -match 'Earth|msedgewebview2|installer' | Select-Object ProcessId, Name, CommandLine | Format-List | Out-String -Width 400; exit 0`));
  process.exitCode = 1;
} finally {
  ps(`Get-Process 'Earth Screensaver' -ErrorAction Ignore | Stop-Process -Force; exit 0`);
  server.close();
}
process.exit();
