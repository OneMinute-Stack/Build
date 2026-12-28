import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { go, journey } from '../lib/journey.mjs';

const button = name => ({ role: 'button', name });
const group = name => ({ role: 'region', name });
const file = (name, inside) => ({ css: '.scm-file-open', text: name, within: group(inside) });
const refresh = main => main.click(button('Refresh Source Control'));

// Known: Monaco loads its TypeScript features after its services were fixed, so
// opening a comparison logs missing services. The comparison itself works.
journey('Source control', { git: true, known: /depends on UNKNOWN service/ }, step => {
  step('lists changes and shows what changed', async ({ app, main, project }) => {
    await project.write('src/cart.ts', 'export const total = () => 42;\n');
    await project.write('new file.txt', 'new\n');
    await go(app, 'Source Control');
    await main.see(file('cart.ts', 'Changes'));
    await main.see(file('new file.txt', 'Changes'));
    await main.click(file('cart.ts', 'Changes'));
    await main.see({ role: 'tab', name: /cart\.ts \(Changes\)/ });
    await main.until(() => main.eval(`document.querySelectorAll('.monaco-diff-editor .view-line').length > 1 && document.querySelector('.monaco-diff-editor').textContent.replace(/\\u00a0/g, ' ').includes('=> 42')`), 'the comparison');
  });
  step('stages, unstages and commits', async ({ main, project }) => {
    await main.click(button('Stage src/cart.ts'));
    await main.see(file('cart.ts', 'Staged changes'));
    assert.equal(project.git('diff', '--cached', '--name-only'), 'src/cart.ts');
    await main.click(button('Unstage src/cart.ts'));
    await main.gone(file('cart.ts', 'Staged changes'));
    await main.click(button('Stage all changes'));
    await main.see(file('new file.txt', 'Staged changes'));
    await main.fill({ role: 'textbox', name: 'Commit message' }, 'Change the total');
    await main.click(button('✓ Commit'));
    await main.see('Working tree is clean');
    assert.equal(project.git('log', '-1', '--format=%s'), 'Change the total');
    assert.equal(project.git('status', '--porcelain'), '');
  });
  step('switches branches after confirmation', async ({ main, project }) => {
    project.git('branch', 'feature');
    await refresh(main);
    await main.until(async () => (await main.texts({ css: 'option', hidden: true })).includes('feature'), 'the new branch');
    await main.choose({ css: '[aria-label="Current branch"]' }, 'feature');
    await main.click({ ...button('Switch branch'), within: { role: 'dialog' } });
    await main.until(() => project.git('branch', '--show-current') === 'feature', 'the switch');
  });
  step('pushes and pulls', async ({ app, main, project }) => {
    const remote = join(app.directory, 'remote.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
    project.git('remote', 'add', 'origin', remote);
    await refresh(main);
    await main.click(button('Push'));
    await main.until(() => { try { return project.git('ls-remote', 'origin', 'feature'); } catch { return false; } }, 'the pushed branch', 20_000);
    // Someone else pushes a commit.
    const other = join(app.directory, 'other');
    execFileSync('git', ['clone', '-q', '-b', 'feature', remote, other]);
    execFileSync('git', ['-c', 'user.name=Other', '-c', 'user.email=other@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'From someone else'], { cwd: other });
    execFileSync('git', ['push', '-q'], { cwd: other, stdio: 'ignore' });
    await main.until(async () => !(await main.state(button('Pull'))).disabled, 'Pull to be ready');
    await main.click(button('Pull'));
    await main.click({ ...button('Pull'), within: { role: 'dialog' } });
    await main.until(() => project.git('log', '-1', '--format=%s') === 'From someone else', 'the pulled commit', 20_000);
  });
});

journey('A new repository', {}, step => {
  step('starts version control for a plain folder', async ({ app, main, project }) => {
    await go(app, 'Source Control');
    await main.click(button('Initialize Repository'));
    await main.see(file('README.md', 'Changes'));
    assert.ok(project.has('.git/HEAD'));
  });
});
