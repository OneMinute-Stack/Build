import assert from 'node:assert/strict';
import { go, journey } from '../lib/journey.mjs';
import { ask, button, message, openChat } from '../lib/chat.mjs';
import { loudness, replaceMicrophone, virtualMicrophone } from '../lib/microphone.mjs';
import { mod } from '../lib/page.mjs';

const page = { role: 'region', name: 'Profile' };
const sections = { role: 'navigation', name: 'Profile sections' };
const card = name => ({ css: '.profile-card', text: name });

journey('Profile', { git: true }, step => {
  step('shows each plan’s limits', async ({ app, main }) => {
    await go(app, 'Profile');
    await main.see({ ...card('ChatGPT Pro'), text: /27% used.*41% used/ }, 20_000);
    await main.see({ ...card('Claude Max'), text: /18% used.*33% used/ }, 20_000);
    await main.click(button('Refresh all'));
    await main.see({ ...card('Claude Max'), text: /18% used/ }, 20_000);
  });
  step('counts the tokens used by this project', async ({ app, main }) => {
    await openChat(main, 'codex');
    await ask(main, 'Count me');
    await go(app, 'Profile');
    await main.click({ ...button('Project tokens'), within: sections });
    await main.see({ role: 'heading', name: 'Usage by model' }, 20_000);
    await main.see({ ...page, text: /1,540|1\.5K/ }, 20_000);
  });
  step('disconnects an account after asking, and connects it again', async ({ app, main, agents }) => {
    await main.click({ ...button('Connected accounts'), within: sections });
    await main.see({ ...card('claude@example.com') });
    await main.see({ ...card('codex@example.com') });
    await main.click({ ...button('Disconnect'), within: card('claude@example.com') });
    await main.click({ ...button('Cancel'), within: { role: 'dialog' } });
    assert.equal(agents.accounts().claude.connected, true);
    await main.click({ ...button('Disconnect'), within: card('claude@example.com') });
    await main.click({ ...button('Disconnect'), within: { role: 'dialog' } });
    await main.gone(card('claude@example.com'), 20_000);
    await main.click(button('Sign in through Claude Code'));
    await main.click(button('Cancel sign-in'));
    await main.gone(button('Cancel sign-in'));
    await main.click(button('Sign in through Claude Code'));
    await main.until(() => agents.accounts().claude.connected || agents.requests().some(({ agent, kind }) => agent === 'claude' && kind === 'login'), 'the sign-in to start', 20_000);
    if (!agents.accounts().claude.connected) await agents.setAccount('claude', { connected: true });
    await main.see(card('claude@example.com'), 20_000);
  });
  step('signs out of ChatGPT and offers to connect it in the chat', async ({ main, agents }) => {
    await main.click({ ...button('Disconnect'), within: card('codex@example.com') });
    await main.click({ ...button('Disconnect'), within: { role: 'dialog' } });
    await main.until(() => !agents.accounts().codex.connected, 'the sign-out', 20_000);
    await main.see(button('Connect ChatGPT'), 20_000);
    await main.click(button('Close Profile'));
    await main.gone(page);
  });
});

const microphone = await virtualMicrophone();

journey('Voice', { git: true, env: microphone }, step => {
  step('turns speech into a message', async ({ app, main }) => {
    await main.press('k', mod);
    await main.see(message);
    if (!microphone) await replaceMicrophone(main);
    await main.until(async () => !(await main.state(button('Dictate message'))).disabled, 'dictation to be ready', 20_000);
    await main.click(button('Dictate message'));
    await main.see({ role: 'group', name: 'Voice dictation' });
    await new Promise(resolve => setTimeout(resolve, 2500));
    await main.click(button('Stop recording'));
    await main.until(async () => /hello from the microphone/.test(await main.value(message)), 'the transcript', 20_000);
    const [request] = app.services.received.filter(({ path }) => path === '/v1/voice/transcriptions');
    assert.equal(request.invalid, undefined);
    assert.equal(request.type, 'audio/wav');
    assert.equal(request.body.subarray(0, 4).toString(), 'RIFF');
    assert.equal(request.body.readUInt16LE(20), 1, 'PCM encoding');
    assert.equal(request.body.readUInt16LE(22), 1, 'mono');
    assert.equal(request.body.readUInt32LE(24), 16_000, 'sample rate');
    assert.equal(request.body.readUInt16LE(34), 16, 'bits per sample');
    assert.equal(request.body.readUInt32LE(40), request.body.length - 44, 'sample data length');
    assert.ok(loudness(request.body) > .05, 'The recording is silent.');
  });
  step('cancels a recording without sending it, and explains a failure', async ({ app, main }) => {
    const sent = () => app.services.received.filter(({ path }) => path === '/v1/voice/transcriptions').length, before = sent();
    await main.click(button('Dictate message'));
    await main.click(button('Cancel recording'));
    await main.see(button('Dictate message'));
    assert.equal(sent(), before);
    app.services.state.voiceStatus = 503;
    await main.click(button('Dictate message'));
    await main.see({ role: 'group', name: 'Voice dictation' });
    await new Promise(resolve => setTimeout(resolve, 2500));
    await main.click(button('Stop recording'));
    await main.see('Voice transcription unavailable now', 20_000);
  });
});
