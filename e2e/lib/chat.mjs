// Talking to the scripted agents through the real chat.
import { mod } from './page.mjs';

export const button = name => ({ role: 'button', name });
export const message = { role: 'textbox', name: 'Message' };
export const approval = { role: 'region', name: 'Agent permission request' };
export const said = text => ({ css: '.agent-transcript', text });
export const models = { codex: /^GPT-7 Codex(?! Mini)/, mini: /^GPT-7 Codex Mini/, claude: /Opus 5\.6/, sonnet: /^Sonnet 5\.6/ };

/** Bring the chat into view, whichever page is open. */
export async function showChat(main) {
  if (!await main.count(message)) await main.press('k', mod);
  await main.see(message);
}
export async function openChat(main, provider = 'codex') {
  await showChat(main);
  await pickModel(main, models[provider]);
}
export async function pickModel(main, name) {
  await main.until(async () => !(await main.state(button('Chat model'))).disabled, 'the models', 20_000);
  await main.click(button('Chat model'));
  await main.click({ role: 'menuitem', name });
  await main.until(async () => name.test(await main.text(button('Chat model'))), 'the chosen model');
}
/** Pick an entry from one of the composer's menus. */
export async function pick(main, menu, item) {
  await main.click(button(menu));
  await main.click({ role: 'menuitem', name: item });
}
const sendButton = button(/^Send (?:message|follow-up)/);
export async function send(main, text) {
  // Each conversation keeps its own draft, so type again if another one is still opening.
  await main.until(async () => { await main.fill(message, text); return !(await main.state(sendButton)).disabled; }, 'the message to be ready to send');
  await main.click(sendButton);
}
export const idle = main => main.gone(button('Stop response'), 20_000);
/** Send a message and wait for the whole answer. */
export async function ask(main, text, answer = 'Finished: ' + text) {
  await send(main, text);
  await main.see(said(answer), 20_000);
  await idle(main);
}
/** What an agent was asked to do, oldest first. Kinds are listed in agents/play.mjs. */
export const asked = (agents, agent, kind) => agents.requests().filter(entry => entry.agent === agent && entry.kind === kind);
