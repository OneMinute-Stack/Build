import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { copied, editorText, entry, expand, journey, menu, openFile, tab } from '../lib/journey.mjs';
import { png } from '../lib/project.mjs';

const button = name => ({ role: 'button', name });

journey('Explorer', {}, step => {
  step('creates files and folders where the user asks', async ({ main, project }) => {
    await main.click(button('New File'));
    await main.fill({ role: 'textbox', name: 'File name' }, 'hello.txt');
    await main.press('Enter');
    await main.see(tab('hello.txt'));
    assert.equal(project.read('hello.txt'), '');
    await menu({ main }, entry('src'), 'New Folder');
    await main.fill({ role: 'textbox', name: 'Folder name' }, 'lib');
    await main.press('Enter');
    await main.see(entry('lib'));
    assert.ok(project.has('src/lib'));
  });
  step('refuses a name that already exists', async ({ main }) => {
    await main.click(entry('README.md'));
    await main.click(button('New File'));
    await main.fill({ role: 'textbox', name: 'File name' }, 'README.md');
    await main.press('Enter');
    await main.see({ role: 'status', text: /exist/i });
    // The cursor stays in the field, so the name can be corrected right away.
    assert.equal(await main.eval('document.activeElement.name'), 'name');
    await main.press('Escape');
    await main.gone({ role: 'textbox', name: 'File name' });
  });
  step('renames an open file and keeps its tab', async ({ main, project }) => {
    await menu({ main }, entry('hello.txt'), 'Rename');
    await main.fill({ role: 'textbox', name: 'New name' }, 'renamed.txt');
    await main.click({ ...button('Rename'), within: { role: 'dialog' } });
    await main.see(entry('renamed.txt'));
    await main.see(tab('renamed.txt'));
    assert.ok(project.has('renamed.txt') && !project.has('hello.txt'));
  });
  step('copies and moves with the menu', async ({ main, project }) => {
    await expand({ main }, 'docs');
    await menu({ main }, entry('notes.txt'), /^Copy (?:⌘|Ctrl)/);
    await menu({ main }, entry('src'), 'Paste');
    await main.until(() => project.has('src/notes.txt'), 'the copy');
    assert.ok(project.has('docs/notes.txt'));
    await menu({ main }, entry('renamed.txt'), 'Cut');
    await menu({ main }, entry('docs'), 'Paste');
    await main.until(() => project.has('docs/renamed.txt') && !project.has('renamed.txt'), 'the move');
  });
  step('copies paths and shows files in the system file manager', async ({ app, main, project }) => {
    await menu({ main }, entry('package.json'), 'Copy Relative Path');
    await main.until(async () => await copied(app) === 'package.json', 'the relative path');
    await menu({ main }, entry('package.json'), 'Copy Path');
    await main.until(async () => (await copied(app)).endsWith(join('shop', 'package.json')), 'the full path');
    await menu({ main }, entry('package.json'), 'Reveal in');
    await main.until(async () => (await app.opened()).at(-1)?.endsWith(join('shop', 'package.json')), 'the file manager');
  });
  step('moves files to the trash only after confirmation', async ({ app, main, project }) => {
    await menu({ main }, entry('package.json'), 'Delete');
    await main.click({ ...button('Cancel'), within: { role: 'dialog' } });
    assert.ok(project.has('package.json'));
    await menu({ main }, entry('package.json'), 'Delete');
    await main.click({ ...button(/^Move to/), within: { role: 'dialog' } });
    await main.gone(entry('package.json'));
    assert.ok(!project.has('package.json'));
    if (process.platform === 'darwin') assert.deepEqual(readdirSync(join(app.directory, 'trash')), ['package.json']);
  });
  step('shows changes made outside Build', async ({ main, project }) => {
    await project.write('outside.md', '# From outside\n');
    await main.click(button('Refresh Explorer'));
    await main.see(entry('outside.md'));
    await rm(project.file('outside.md'));
    await main.click(button('Refresh Explorer'));
    await main.gone(entry('outside.md'));
    await main.click(button('Collapse All'));
    await main.gone(entry('notes.txt'));
  });
  step('moves through the files with the keyboard', async ({ main }) => {
    await main.focus(entry('docs'));
    await main.press('ArrowRight');
    await main.see(entry('notes.txt'));
    await main.press('ArrowDown');
    await main.press('Enter');
    await main.press('ArrowLeft');
    await main.until(async () => (await main.state(entry('docs'))).focused || await main.count({ role: 'dialog' }), 'the parent folder');
  });
});

// What READMEs on GitHub use, followed by what a hostile project could try.
const html = `<p align="center">
  <a href="./docs/other.md"><img src="./pixel.png" width="40" alt="Centered logo" /></a>
</p>

<h2 align="center">Built <em>by hand</em></h2>

<details><summary>More</summary>

Hidden **details**

</details>

<script>window.__ran = 'script'</script>
<img src="./missing.png" alt="Trap" onerror="window.__ran = 'handler'" />
<p style="position: fixed; inset: 0" onclick="window.__ran = 'click'">Overlay</p>
<iframe src="https://example.com"></iframe>
<a href="javascript:window.__ran = 'link'">Bad link</a>
`;

journey('Viewing files', { files: { 'page.md': html, 'README.md': '# Shop\n\nA **bold** word and [a link](docs/other.md).\n\n![Logo](pixel.png)\n\n```mermaid\ngraph TD; A-->B;\n```\n', 'docs/other.md': '# Other page\n', 'pixel.png': png, 'data.bin': Buffer.from([0, 1, 2, 255, 254, 0]), 'big.txt': 'line\n'.repeat(20_000) } }, step => {
  step('previews Markdown and follows links inside the project', async ({ app, main }) => {
    await openFile(app, 'README.md');
    await main.click(button('Markdown view'));
    await main.click({ role: 'menuitem', name: 'Markdown Preview' });
    await main.see({ css: '.markdown-preview h1', text: 'Shop' });
    await main.see({ css: 'strong', text: 'bold' });
    await main.until(() => main.eval(`[...document.querySelectorAll('.markdown-preview img')].some(image => image.complete && image.naturalWidth === 1)`), 'the picture in the document');
    await main.click({ role: 'link', name: 'a link' });
    await main.see(tab('other.md'));
  });
  step('shows the HTML in a document without running any of it', async ({ app, main }) => {
    await openFile(app, 'page.md');
    if (!await main.count({ css: '.markdown-preview' })) {
      await main.click(button('Markdown view'));
      await main.click({ role: 'menuitem', name: 'Markdown Preview' });
    }
    await main.see({ css: '.markdown-preview h2 em', text: 'by hand' });
    await main.until(() => main.eval(`[...document.querySelectorAll('.markdown-preview img')].some(image => image.alt === 'Centered logo' && image.naturalWidth === 1 && image.width === 40)`), 'the picture at its own size');
    const page = await main.eval(`(() => {
      const root = document.querySelector('.markdown-preview');
      for (const node of root.querySelectorAll('p, a')) if (/Overlay|Bad link/.test(node.textContent)) node.click();
      return { text: root.textContent, align: getComputedStyle(root.querySelector('h2')).textAlign, strong: root.querySelector('details strong')?.textContent,
        unsafe: root.querySelectorAll('script, iframe, [style], [onclick], [onerror], [href^="javascript:"]').length, ran: window.__ran ?? null };
    })()`);
    assert.match(page.align, /center/);
    assert.equal(page.strong, 'details');
    assert.doesNotMatch(page.text, /<\/?[a-z]|__ran/, 'no tags or scripts appear as text');
    assert.deepEqual([page.unsafe, page.ran], [0, null]);
    await main.click({ css: '.markdown-preview a[href="./docs/other.md"]' });
    await main.until(async () => (await main.state(tab('other.md'))).selected, 'the linked file');
  });
  step('shows pictures', async ({ app, main }) => {
    await openFile(app, 'pixel.png');
    await main.until(() => main.eval(`[...document.querySelectorAll('[aria-label="Image preview"] img')].some(image => image.complete && image.naturalWidth === 1)`), 'the picture');
  });
  step('explains files it cannot edit, and opens long ones', async ({ app, main }) => {
    await main.click(entry('data.bin'));
    await main.see(/binary|not a text|UTF-8|cannot be (?:opened|edited)/i);
    await openFile(app, 'big.txt');
    await main.until(async () => (await editorText(app)).startsWith('line'), 'the long file');
  });
});
