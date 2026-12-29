import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { journey } from '../lib/journey.mjs';
import { asked, button, idle, message, models, openChat, pickModel, said, send } from '../lib/chat.mjs';
import { scriptedScreen } from '../lib/device-screen.mjs';

const indicator = { css: '[data-activity-id="devices"] .preview-activity-pulse' };
const action = (action, args) => ({ tool: 'build_device', args: { action, ...args } });
journey('Testing apps in Devices', step => {
  step('asks for a virtual device when none exists', async ({ agents, main }) => {
    await openChat(main);
    await agents.script([{ when: 'Check for a simulator', steps: [action('list'), action('open'), { say: 'Create a device first.' }] }]);
    await send(main, 'Check for a simulator');
    await main.see(said('Create a device first.'));
    await idle(main);
    const [list, open] = asked(agents, 'codex', 'tool');
    assert.ok(list.success);
    assert.deepEqual(JSON.parse(list.text).devices, []);
    assert.equal(open.success, false);
    assert.match(open.text, /ask the user to create/i);
  });
  step('a mention alone leaves both live previews idle', async ({ app, main, agents }) => {
    const folder = join(app.data, 'development', 'devices');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'virtual-devices.json'), JSON.stringify([
      { id: 'other', name: 'Other Pixel', version: '15' }, { id: 'test_pixel', name: 'Test Pixel', version: '16' },
    ]));
    await writeFile(join(app.directory, 'emulator'), '');
    await main.eval('(' + scriptedScreen.toString() + ')()');
    await main.fill(message, 'Explain the configuration for @Devices/');
    await main.click({ role: 'option', name: 'Test Pixel' });
    await agents.script([{ when: 'Explain the configuration', steps: [{ say: 'Configuration explained.' }] }]);
    await main.click(button(/^Send message/));
    await main.see(said('Configuration explained.'));
    await idle(main);
    const { context } = asked(agents, 'codex', 'turn').at(-1);
    assert.match(context.build_user_preferences.value, /Skip device discovery, startup and browser preview/);
    await main.gone({ css: '.preview-activity-pulse' });
    await main.gone({ css: '.devices-workspace' });
    assert.deepEqual(await main.eval('window.deviceInputs'), []);
  });
  step('selects a mentioned emulator, tests its screen and honors takeover', async ({ app, main, agents }) => {
    await main.fill(message, 'Run my app on @Devices/');
    await main.click({ role: 'option', name: 'Test Pixel' });
    assert.match(await main.value(message), /@Devices\/Test_Pixel/);
    await main.gone(indicator);
    await agents.hold('device');
    await agents.script([{ when: 'Run my app', steps: [
      action('list'), action('open', { target: 'android:other' }), action('open'), action('screenshot'),
      action('tap', { x: .25, y: .75 }), action('swipe', { x: .5, y: .8, toX: .5, toY: .2 }), action('type', { text: 'Hi' }),
      { hold: 'device' }, action('type', { text: 'z'.repeat(240) }), action('tap', { x: .8, y: .8 }), action('open'), { say: 'Control returned.' },
    ] }]);
    const results = () => asked(agents, 'codex', 'tool').slice(2);
    await main.click(button(/^Send message/));
    await app.answer('confirm', true, shown => assert.match(shown.message, /Test Pixel/));
    await main.see(button('Take over'));
    await main.see(button('Devices · Agent testing in progress'));
    await main.see(indicator);
    await main.gone({ css: '[data-activity-id="browser"] .preview-activity-pulse' });
    await main.until(() => results().length === 7, 'Codex to exercise Devices', 20_000);
    assert.equal(await main.eval(`getComputedStyle(document.querySelector('.device-stage'), '::after').boxShadow !== 'none'`), true);
    assert.equal(await main.eval(`document.querySelector('.device-view').inert`), true);
    assert.deepEqual(results().map(r => r.success), [true, false, true, true, true, true, true], JSON.stringify(results()).slice(0, 1500));
    assert.deepEqual(JSON.parse(results()[0].text).selected, ['android:test_pixel']);
    assert.doesNotMatch(JSON.stringify(results()), /test-serial|test-stream-token|127\.0\.0\.1/);
    assert.ok(results()[3].images[0] > 500);
    const before = await main.eval('window.deviceInputs');
    assert.ok(before.some(e => e.action === 'down' && e.x === .25 && e.y === .75));
    assert.ok(before.some(e => e.action === 'move'));
    assert.ok(before.some(e => e.type === 'text' && e.text === 'H'));
    await agents.release('device');
    await main.until(() => main.eval("window.deviceInputs.some(e => e.text === 'z')"), 'typing to begin');
    await main.click(button('Take over'));
    const stopped = await main.eval('window.deviceInputs');
    assert.ok(stopped.filter(e => e.text === 'z').length < 240);
    await main.gone(button('Take over'));
    await main.gone(indicator);
    assert.equal(await main.eval(`document.querySelector('.device-view').inert`), false);
    await main.see(said('Control returned.'));
    await idle(main);
    assert.deepEqual(results().slice(-3).map(r => r.success), [false, false, false]);
    assert.deepEqual(await main.eval('window.deviceInputs'), stopped);
    await main.see({ role: 'heading', name: 'Test Pixel' });
  });
  step('lets Claude reuse the running session without a mention and releases it at turn end', async ({ app, main, agents }) => {
    await main.click(button('New chat'));
    await pickModel(main, models.claude);
    await agents.script([{ when: 'Try the live emulator', steps: [action('open'), action('screenshot'), { say: 'Screen checked.' }] }]);
    await send(main, 'Try the live emulator');
    await app.answer('confirm', true, shown => assert.match(shown.message, /Claude.*Test Pixel/));
    await main.see(said('Screen checked.'), 20_000);
    await idle(main);
    await main.gone(button('Take over'));
    await main.gone(indicator);
    const results = asked(agents, 'claude', 'tool');
    assert.match(JSON.stringify(asked(agents, 'claude', 'turn').at(-1)), /Browser and device previews are optional/);
    assert.ok(results[0].success && results[1].images[0] > 500);
    await main.see(button('Stop'));
    await main.see(button('Devices'));
  });
  step('installs and launches only the project build on the selected session', async ({ app, main, agents, project }) => {
    const tools = join(app.data, 'development', 'devices', 'sdk', 'platform-tools');
    const adb = join(tools, 'adb');
    const shell = process.platform !== 'win32';
    if (shell) {
      await mkdir(tools, { recursive: true });
      await writeFile(adb, '#!/bin/sh\necho "$@" >> "$0.calls"\n', { mode: 0o700 });
    }
    await project.write('outputs/project app.apk', 'fixture');
    const previous = asked(agents, 'claude', 'tool').length;
    await agents.script([{ when: 'Run the project build', steps: [
      action('open'), action('install', { path: '../unrelated.apk' }), action('launch', { appId: 'a.b; id' }),
      ...(shell ? [action('install', { path: 'outputs/project app.apk' }), action('launch', { appId: 'dev.build.example' })] : []),
      { say: 'Finished the app check.' },
    ] }]);
    await send(main, 'Run the project build on @Devices/Test_Pixel now');
    await app.answer('confirm', true, shown => assert.match(shown.message, /Test Pixel/));
    await main.see(said('Finished the app check.'), 20_000);
    await idle(main);
    const results = asked(agents, 'claude', 'tool').slice(previous);
    assert.deepEqual(results.map(r => r.success), [true, false, false, ...(shell ? [true, true] : [])]);
    if (shell) assert.deepEqual((await readFile(adb + '.calls', 'utf8')).trim().split('\n'), [
      '-P 44321 -s test-serial install -r ' + project.file('outputs/project app.apk'),
      '-P 44321 -s test-serial shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -p dev.build.example',
    ]);
  });
  step('requires a phone selection and honors denial for the rest of the turn', async ({ app, main, agents }) => {
    await writeFile(join(app.directory, 'phone'), '');
    const previous = asked(agents, 'claude', 'tool').length;
    await agents.script([{ when: 'Check phone access', steps: [
      action('list'), action('open', { target: 'phone:opaque-reference' }), { say: 'Pick the phone.' },
    ] }]);
    await send(main, 'Check phone access');
    await main.see(said('Pick the phone.'));
    await idle(main);
    const results = () => asked(agents, 'claude', 'tool').slice(previous);
    assert.doesNotMatch(results()[0].text, /private-serial/);
    assert.match(results()[1].text, /select this phone/i);
    await agents.script([{ when: 'Test my phone', steps: [
      action('open'), action('open'), { say: 'Access declined.' },
    ] }]);
    await main.fill(message, 'Test my phone @Devices/');
    await main.click({ role: 'option', name: 'Test Phone' });
    await main.click(button(/^Send message/));
    await app.answer('confirm', false, shown => assert.match(shown.message, /Test Phone/));
    await main.see(said('Access declined.'));
    await idle(main);
    assert.deepEqual(results().slice(-2).map(r => r.success), [false, false]);
    await main.fill(message, 'Test after disconnect @Devices/');
    await main.click({ role: 'option', name: 'Test Phone' });
    await rm(join(app.directory, 'phone'));
    await agents.script([{ when: 'Test after disconnect', steps: [action('open'), { say: 'Phone disconnected.' }] }]);
    await main.click(button(/^Send message/));
    await main.see(said('Phone disconnected.'));
    await idle(main);
    assert.match(results().at(-1).text, /reconnect or select/i);
  });
});
