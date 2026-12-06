import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args, cwd = root) =>
  execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: cmd === 'npm' && process.platform === 'win32' });

const remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' }).trim();
if (!remoteUrl) throw new Error('未配置 git origin 远程仓库');

run('npm', ['run', 'check']);
run('npm', ['run', 'build']);

const stage = join(root, 'dist', '.gh-pages');
await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
await copyFile(join(root, 'dist', 'travel-map.html'), join(stage, 'index.html'));
await writeFile(join(stage, '.nojekyll'), '');

const gitName = execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8' }).trim() || 'travel-map';
const gitEmail = execFileSync('git', ['config', 'user.email'], { cwd: root, encoding: 'utf8' }).trim() || 'travel-map@users.noreply.github.com';

run('git', ['init', '-b', 'gh-pages'], stage);
run('git', ['config', 'user.name', gitName], stage);
run('git', ['config', 'user.email', gitEmail], stage);
run('git', ['add', 'index.html', '.nojekyll'], stage);
run('git', ['commit', '-m', 'deploy: update travel map'], stage);
run('git', ['remote', 'add', 'origin', remoteUrl], stage);
run('git', ['push', '--force', 'origin', 'gh-pages'], stage);
await rm(stage, { recursive: true, force: true });
console.log('已成功部署到 gh-pages 分支！');
