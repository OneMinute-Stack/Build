import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { go, journey } from '../lib/journey.mjs';
import { button } from '../lib/chat.mjs';

const platform = { role: 'combobox', name: 'Platform' };

// Real simulators, emulators and phones need gigabytes of tools or hardware.
// These steps cover everything up to the point where the user allows them.
const unsupported = process.platform !== 'darwin' && process.arch !== 'x64' && 'Google’s Android tools need an x64 computer or a Mac';

journey('Devices', { network: ['github.com', 'google.com', 'android.com'] }, step => {
  step('opens', async ({ app, main }) => {
    await go(app, 'Devices');
    await main.see({ role: 'region', name: process.platform === 'darwin' ? /simulator|emulator/i : 'Android emulator' }, 30_000);
  });
  step('asks before downloading the Android tools', async ({ app, main }) => {
    if (process.platform === 'darwin') await main.choose(platform, 'Android Emulator');
    await main.see(button(/^Accept & (?:install|create)$/), 30_000);
    assert.deepEqual(app.services.refused.filter(address => /google|android/i.test(address)), [], 'nothing is downloaded without consent');
    await main.click(button('Android SDK licence'));
    await main.until(async () => (await app.opened()).includes('https://developer.android.com/studio/terms'), 'the licence to open outside the app');
  }, { skip: unsupported });
  step('explains a download that fails, and can check again', async ({ app, main }) => {
    await main.click(button(/^Accept & (?:install|create)$/));
    await main.see({ role: 'region', name: 'Android emulator', text: /Couldn’t prepare Android/ }, 60_000);
    await main.click(button('Check setup again'));
    await main.see(button(/^Accept & (?:install|create)$/), 30_000);
  }, { timeout: 120_000, skip: unsupported });
  step('guides the user through connecting a phone', async ({ app, main }) => {
    await main.click(button('Connect'));
    await main.see({ role: 'heading', name: 'Connect a device' });
    await main.click(button(/^Android/));
    await main.see({ role: 'heading', name: 'Connect your Android phone' });
    await main.see(button('Set up & continue'), 30_000);
    assert.equal(existsSync(join(app.data, 'development', 'phones', 'platform-tools')), false);
    await main.click(button('Back'));
    await main.gone({ role: 'heading', name: 'Connect your Android phone' });
  }, { skip: unsupported });
  step('lists iOS simulators without starting one', async ({ app, main }) => {
    await main.click(button('Create virtual device'));
    await main.choose(platform, 'iOS Simulator');
    await main.see({ role: 'region', name: 'iOS simulator', text: /Model|Xcode|install/i }, 30_000);
  }, { skip: process.platform !== 'darwin' && 'iOS simulators need macOS' });
});
