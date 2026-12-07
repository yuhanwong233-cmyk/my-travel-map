import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args, cwd = root) =>
  execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: cmd === 'npm' && process.platform === 'win32' });

const remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' }).trim();
if (!remoteUrl) throw new Error('未配置 git origin 远程仓库');

run('npm', ['run', 'check']);
run('npm', ['run', 'build']);

// Preserve existing encrypted vault.enc and vault/* media chunks from origin/gh-pages so code updates never overwrite user data.
let existingVaultFiles = [];
try {
  execFileSync('git', ['fetch', 'origin', 'gh-pages'], { cwd: root, stdio: 'ignore' });
  const names = execFileSync('git', ['ls-tree', '-r', '--name-only', 'FETCH_HEAD'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  })
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
  existingVaultFiles = names.filter(p => p === 'vault.enc' || p.startsWith('vault/'));
} catch {
  existingVaultFiles = [];
}
const hasExistingVault = existingVaultFiles.includes('vault.enc');

const stage = join(root, 'dist', '.gh-pages');
await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });

if (hasExistingVault) {
  // Strip plaintext personal trips/journal from index.html when encrypted vault.enc is active
  let html = await readFile(join(root, 'dist', 'travel-map.html'), 'utf8');
  html = html.replace(
    /(<script\b[^>]*\bid=["']travel-state["'][^>]*>)([\s\S]*?)(<\/script>)/i,
    (_, open, jsonText, close) => {
      const state = JSON.parse(jsonText);
      const builtInCatalog = (state.catalog ?? []).filter(place =>
        (place.items ?? []).every(item => !item.art?.startsWith('custom-stickers/'))
      ).map(({ subPlaces: _strip, ...rest }) => rest);
      const extraArt = (state.art ?? []).filter(p => p.startsWith('stickers/'));
      const builtInArt = new Set(['place-mark.svg', 'replay/ufo.webp', 'icons/wand.webp', 'icons/save.webp', ...extraArt]);
      for (const place of builtInCatalog) {
        for (const item of place.items ?? []) if (item.art) builtInArt.add(item.art);
      }
      const builtInAssets = {};
      for (const path of builtInArt) {
        if (state.assets?.[path]) builtInAssets[path] = state.assets[path];
      }
      const cleanState = {
        schemaVersion: state.schemaVersion ?? 1,
        exportedAt: new Date().toISOString(),
        vaultEncrypted: true,
        art: [...builtInArt],
        assets: builtInAssets,
        journal: {},
        catalog: builtInCatalog,
        trips: [],
        memberAvatars: {},
      };
      return open + JSON.stringify(cleanState).replaceAll('<', '\\u003c') + close;
    }
  );
  await writeFile(join(stage, 'index.html'), html);
  for (const relPath of existingVaultFiles) {
    const buf = execFileSync('git', ['show', `FETCH_HEAD:${relPath}`], {
      cwd: root,
      maxBuffer: 200 * 1024 * 1024,
    });
    const dest = join(stage, relPath);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, buf);
  }
  const mediaCount = existingVaultFiles.filter(p => p.startsWith('vault/')).length;
  console.log(
    `已检测到线上加密数据 vault.enc${mediaCount ? ` 及 ${mediaCount} 个加密媒体分片` : ''}，自动保留密文并剥离网页明文数据。`
  );
} else {
  await copyFile(join(root, 'dist', 'travel-map.html'), join(stage, 'index.html'));
}
await writeFile(join(stage, '.nojekyll'), '');

const gitName = execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8' }).trim() || 'travel-map';
const gitEmail = execFileSync('git', ['config', 'user.email'], { cwd: root, encoding: 'utf8' }).trim() || 'travel-map@users.noreply.github.com';

run('git', ['init', '-b', 'gh-pages'], stage);
run('git', ['config', 'user.name', gitName], stage);
run('git', ['config', 'user.email', gitEmail], stage);
run('git', ['add', '-A'], stage);
run('git', ['commit', '-m', 'deploy: update travel map'], stage);
run('git', ['remote', 'add', 'origin', remoteUrl], stage);
run('git', ['push', '--force', 'origin', 'gh-pages'], stage);
await rm(stage, { recursive: true, force: true });
console.log('已成功部署到 gh-pages 分支！');
