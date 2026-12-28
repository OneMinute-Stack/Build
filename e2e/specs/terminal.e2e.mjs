import { entry, journey, menu } from '../lib/journey.mjs';

const button = name => ({ role: 'button', name });
const windows = process.platform === 'win32';
const input = { role: 'textbox', name: 'Terminal input' };
const screen = main => main.eval(`[...document.querySelectorAll('.xterm-rows')].filter(rows => rows.offsetParent).map(rows => [...rows.children].map(row => row.textContent).join('\\n')).join('\\n')`);
async function run(main, command) {
  await main.focus(input);
  // The terminal accepts input once its shell has started.
  await main.until(() => main.eval('document.activeElement.matches(".xterm-helper-textarea") && !document.activeElement.readOnly'), 'the shell', 20_000);
  await main.type(command);
  await main.press('Enter');
}

journey('Terminal', {}, step => {
  step('runs commands in the project folder', async ({ app, main, project }) => {
    await app.shortcut('terminal');
    await main.see(input, 20_000);
    await run(main, windows ? 'echo made-here > made.txt' : 'echo "sum: $((20+22))" && echo made-here > made.txt');
    if (!windows) await main.until(async () => (await screen(main)).includes('sum: 42'), 'the output');
    // Redirection creates the file before the shell writes the output.
    await main.until(() => project.has('made.txt') && project.read('made.txt').replace(/\0/g, '').includes('made-here'), 'the command output in made.txt');
  });
  step('keeps several terminals apart', async ({ main }) => {
    await main.click(button('New terminal'));
    await main.see(button('Close terminal 2'));
    await run(main, 'echo second-terminal');
    await main.until(async () => (await screen(main)).includes('second-terminal'), 'the second terminal');
    await main.click(button('Close terminal 2'));
    await main.gone(button('Close terminal 2'));
    await main.until(async () => !(await screen(main)).includes('second-terminal'), 'the first terminal');
  });
  step('opens in a chosen folder', async ({ main, project }) => {
    await menu({ main }, entry('docs'), 'Open in Integrated Terminal');
    await main.see(button('Close terminal 2'));
    await run(main, 'echo here > where.txt');
    await main.until(() => project.has('docs/where.txt'), 'a file in the chosen folder');
  });
  step('hides, returns and ends', async ({ app, main }) => {
    await main.click(button('Hide terminal'));
    await main.gone(input);
    await app.shortcut('terminal');
    await main.see(input);
    await main.click(button('Terminate terminal'));
    await main.click(button('Terminate terminal'));
    await main.gone(input);
  });
});
