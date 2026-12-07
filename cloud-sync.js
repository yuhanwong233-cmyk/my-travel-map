import { applyCatalogAndTrips, catalogData, tripRecords } from './places.js';
import { memberAvatars } from './journal-data.js';
import {
  assetUrl,
  buildCleanShellHtml,
  markPortableSynced,
  portable,
  recompressPhotoDataUrl,
  replacePortableState,
} from './portable-map.js';
import { mergeTravelState, STATE_SCHEMA_VERSION } from './state-sync.js';
import { base64ToBytes, decryptVault, encryptMediaBlob, encryptVaultV2 } from './vault-crypto.js';
import seedBatches from './data/seed-batches.json';

const TOKEN_KEY = 'travel-map.gh-token';
const REPO_KEY = 'travel-map.gh-repo';
const BRANCH_KEY = 'travel-map.gh-branch';
const PASS_KEY = 'travel-map.vault-pass';
const DEFAULT_REPO = 'yuhanwong233-cmyk/my-travel-map';
const DEFAULT_BRANCH = 'gh-pages';

function detectDefaultRepo() {
  try {
    const saved = localStorage.getItem(REPO_KEY);
    if (saved) return saved;
  } catch { /* ignore */ }
  if (location.hostname.endsWith('.github.io')) {
    const owner = location.hostname.replace(/\.github\.io$/, '');
    const repo = location.pathname.split('/').filter(Boolean)[0];
    if (owner && repo) return `${owner}/${repo}`;
  }
  return DEFAULT_REPO;
}

function showNotice(text) {
  const notice = document.querySelector('#export-notice');
  if (!notice) return;
  notice.textContent = text;
  clearTimeout(notice._tripTimer);
  notice._tripTimer = setTimeout(() => {
    if (notice.textContent === text) notice.textContent = '';
  }, 6500);
}

async function ghRequest(token, path, options = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) throw new Error('GitHub Token 无效或已过期，请检查后重试');
    if (res.status === 403) throw new Error('Token 权限不足，请确认已开启该仓库的 Contents (Read and write) 权限');
    if (res.status === 404) throw new Error('找不到对应仓库或分支，请检查仓库名和 Token 授权范围');
    throw new Error(data.message || `GitHub 同步失败（HTTP ${res.status}）`);
  }
  return data;
}

const sessionMediaCache = new Map();

async function fetchVaultMedia(id) {
  if (sessionMediaCache.has(id)) return sessionMediaCache.get(id);
  let res = await fetch(`./vault/media/${id}.enc`, { cache: 'force-cache' });
  if (!res.ok) {
    res = await fetch(`./vault/media/${id}.enc?r=${Date.now()}`, { cache: 'no-store' });
  }
  if (!res.ok) throw new Error(`照片分片加载失败（${id}），请稍后刷新重试`);
  const buf = await res.arrayBuffer();
  sessionMediaCache.set(id, buf);
  return buf;
}

async function optimizeBloatedPhotos(payload, onStatus) {
  const entries = Object.entries(payload.journal ?? {});
  const targets = [];
  for (const [albumKey, entry] of entries) {
    for (const photo of entry.photos ?? []) {
      const ref = photo.file;
      if (typeof ref !== 'string') continue;
      if (ref.startsWith('data:image/')) {
        if (ref.startsWith('data:image/png') || ref.length > 900_000) {
          targets.push({ albumKey, photo, assetKey: null, src: ref });
        }
      } else if (payload.assets?.[ref]?.startsWith('data:image/')) {
        const src = payload.assets[ref];
        if (src.startsWith('data:image/png') || src.length > 900_000) {
          targets.push({ albumKey, photo, assetKey: ref, src });
        }
      }
    }
  }
  let optimizedCount = 0;
  for (let i = 0; i < targets.length; i++) {
    onStatus?.(`正在优化照片体积 ${i + 1}/${targets.length}…`);
    const { albumKey, photo, assetKey, src } = targets[i];
    const next = await recompressPhotoDataUrl(src, 1600, 0.82);
    if (!next) continue;
    if (assetKey) {
      payload.assets[assetKey] = next.file;
      if (portable?.assets) portable.assets[assetKey] = next.file;
    } else {
      photo.file = next.file;
    }
    photo.width = next.width;
    photo.height = next.height;
    const livePhoto = portable?.journal?.[albumKey]?.photos?.find(p => p.id === photo.id);
    if (livePhoto) {
      if (!assetKey) livePhoto.file = next.file;
      livePhoto.width = next.width;
      livePhoto.height = next.height;
    }
    optimizedCount++;
  }
  return optimizedCount;
}

async function pushVaultV2ToGitHub({
  token,
  repo,
  branch,
  vaultText,
  key,
  mediaMap,
  canReuseRemoteMedia,
  cleanIndexHtml,
  onStatus,
}) {
  onStatus?.('正在连接 GitHub…');
  const ref = await ghRequest(token, `/repos/${repo}/git/ref/heads/${branch}`);
  const headSha = ref.object.sha;
  const commit = await ghRequest(token, `/repos/${repo}/git/commits/${headSha}`);
  const baseTreeSha = commit.tree.sha;
  const existingTree = await ghRequest(token, `/repos/${repo}/git/trees/${baseTreeSha}?recursive=1`);

  const existingMediaShas = new Map();
  const preservedEntries = [];
  for (const item of existingTree.tree ?? []) {
    if (item.type !== 'blob') continue;
    if (item.path.startsWith('vault/media/')) {
      existingMediaShas.set(item.path, item.sha);
      continue;
    }
    if (item.path === 'vault.enc' || item.path.startsWith('vault/')) continue;
    if (cleanIndexHtml && item.path === 'index.html') continue;
    preservedEntries.push({
      path: item.path,
      mode: item.mode || '100644',
      type: 'blob',
      sha: item.sha,
    });
  }

  const mediaEntries = [];
  const toUpload = [];
  let reusedCount = 0;
  for (const [id, dataUrl] of mediaMap.entries()) {
    const path = `vault/media/${id}.enc`;
    if (canReuseRemoteMedia && existingMediaShas.has(path)) {
      mediaEntries.push({ path, mode: '100644', type: 'blob', sha: existingMediaShas.get(path) });
      reusedCount++;
    } else {
      toUpload.push({ id, path, dataUrl });
    }
  }

  let uploadedCount = 0;
  if (toUpload.length) {
    let cursor = 0;
    const concurrency = 3;
    async function uploadWorker() {
      while (cursor < toUpload.length) {
        const item = toUpload[cursor++];
        onStatus?.(`正在加密上传照片 ${uploadedCount + 1}/${toUpload.length}…`);
        const base64Cipher = await encryptMediaBlob(item.dataUrl, key);
        sessionMediaCache.set(item.id, base64ToBytes(base64Cipher).buffer);
        const blob = await ghRequest(token, `/repos/${repo}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({ content: base64Cipher, encoding: 'base64' }),
        });
        mediaEntries.push({ path: item.path, mode: '100644', type: 'blob', sha: blob.sha });
        uploadedCount++;
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, toUpload.length) }, uploadWorker));
  }

  onStatus?.('正在写入加密索引…');
  const vaultBlob = await ghRequest(token, `/repos/${repo}/git/blobs`, {
    method: 'POST',
    body: JSON.stringify({ content: vaultText, encoding: 'utf-8' }),
  });

  const newEntries = [
    { path: 'vault.enc', mode: '100644', type: 'blob', sha: vaultBlob.sha },
    ...mediaEntries,
  ];
  if (cleanIndexHtml) {
    const htmlBlob = await ghRequest(token, `/repos/${repo}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({ content: cleanIndexHtml, encoding: 'utf-8' }),
    });
    newEntries.push({ path: 'index.html', mode: '100644', type: 'blob', sha: htmlBlob.sha });
  }

  const treeBody = existingTree.truncated
    ? { base_tree: baseTreeSha, tree: newEntries }
    : { tree: [...preservedEntries, ...newEntries] };

  const tree = await ghRequest(token, `/repos/${repo}/git/trees`, {
    method: 'POST',
    body: JSON.stringify(treeBody),
  });

  const newCommit = await ghRequest(token, `/repos/${repo}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: 'sync: update encrypted travel vault',
      tree: tree.sha,
      parents: [headSha],
    }),
  });

  await ghRequest(token, `/repos/${repo}/git/refs/heads/${branch}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: newCommit.sha }),
  });

  return { uploadedCount, reusedCount };
}

function collectUserVaultPayload() {
  const currentCatalog = portable?.catalog ?? catalogData;
  const currentTrips = portable?.trips ?? tripRecords;
  const currentJournal = portable?.journal ?? {};
  const userAssets = {};
  const customArt = [];
  for (const place of currentCatalog) {
    for (const item of place.items ?? []) {
      if (item.art?.startsWith('custom-stickers/') && portable?.assets?.[item.art]) {
        userAssets[item.art] = portable.assets[item.art];
        customArt.push(item.art);
      }
    }
    for (const sub of place.subPlaces ?? []) {
      if (sub.art?.startsWith('custom-stickers/') && portable?.assets?.[sub.art]) {
        userAssets[sub.art] = portable.assets[sub.art];
        customArt.push(sub.art);
      }
    }
  }
  for (const entry of Object.values(currentJournal)) {
    for (const photo of entry.photos ?? []) {
      if (photo.file && !photo.file.startsWith('data:') && portable?.assets?.[photo.file]) {
        userAssets[photo.file] = portable.assets[photo.file];
      }
      if (photo.preview && !photo.preview.startsWith('data:') && portable?.assets?.[photo.preview]) {
        userAssets[photo.preview] = portable.assets[photo.preview];
      }
    }
    for (const person of entry.people ?? []) {
      if (person.avatar && !person.avatar.startsWith('data:') && portable?.assets?.[person.avatar]) {
        userAssets[person.avatar] = portable.assets[person.avatar];
      }
    }
  }
  const currentAvatars = portable?.memberAvatars ?? memberAvatars;
  for (const av of Object.values(currentAvatars)) {
    if (typeof av === 'string' && !av.startsWith('data:') && portable?.assets?.[av]) {
      userAssets[av] = portable.assets[av];
      customArt.push(av);
    }
  }
  const payload = {
    schemaVersion: STATE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    catalog: structuredClone(currentCatalog),
    trips: structuredClone(currentTrips),
    journal: structuredClone(currentJournal),
    memberAvatars: structuredClone(currentAvatars),
    assets: userAssets,
    art: customArt,
  };
  if (portable?.layout) payload.layout = structuredClone(portable.layout);
  if (portable?.style) payload.style = structuredClone(portable.style);
  if (typeof portable?.wishesHidden === 'boolean') payload.wishesHidden = portable.wishesHidden;
  if (Array.isArray(portable?.appliedSeeds) && portable.appliedSeeds.length) {
    payload.appliedSeeds = [...new Set(portable.appliedSeeds)];
  }
  return payload;
}

export function mountCloudSync({ onVaultLoaded }) {
  const main = document.querySelector('main');
  const moreWrap = main.querySelector('.map-more-wrap');
  const exportBtn = main.querySelector('#map-export');

  let sessionPassword = '';
  let sessionSalt = '';
  let sessionVaultVersion = 0;
  let vaultExistsRemote = Boolean(portable?.vaultEncrypted);
  let lastVaultText = null;
  let lockOverlay = null;

  // Insert icon-only save button into toolbar before "⋯ 更多"
  const cloudBtn = document.createElement('button');
  cloudBtn.id = 'map-cloud-sync';
  cloudBtn.className = 'map-icon-btn';
  cloudBtn.type = 'button';
  cloudBtn.setAttribute('aria-label', '同步上线');
  cloudBtn.title = '同步上线';
  const cloudIcon = document.createElement('img');
  cloudIcon.src = assetUrl('icons/save.webp');
  cloudIcon.alt = '';
  cloudBtn.append(cloudIcon);
  (moreWrap ?? exportBtn).before(cloudBtn);

  function hydrateDecryptedVault(decrypted, mode = 'replace') {
    const current = {
      catalog: portable?.catalog ?? catalogData,
      trips: portable?.trips ?? tripRecords,
      journal: portable?.journal ?? {},
      assets: portable?.assets ?? {},
      art: portable?.art ?? [],
      layout: portable?.layout,
      style: portable?.style,
      wishesHidden: portable?.wishesHidden,
      memberAvatars: portable?.memberAvatars ?? memberAvatars,
      appliedSeeds: portable?.appliedSeeds ?? [],
    };
    const merged = mergeTravelState(current, decrypted, mode);
    const appliedSeeds = new Set(merged.appliedSeeds ?? []);
    const catalogById = new Map((merged.catalog ?? []).map(p => [p.id, p]));
    const litIds = new Set();
    const litNames = new Set();
    for (const t of merged.trips ?? []) {
      for (const pid of t.places ?? []) {
        litIds.add(pid);
        const name = catalogById.get(pid)?.name;
        if (name) litNames.add(name);
      }
    }
    let seededCount = 0;
    for (const batch of seedBatches) {
      if (!batch?.id || appliedSeeds.has(batch.id)) continue;
      for (const seedTrip of batch.trips ?? []) {
        const pid = seedTrip.places?.[0];
        const place = catalogById.get(pid);
        if (!place || litIds.has(pid) || litNames.has(place.name)) continue;
        merged.trips.push(structuredClone(seedTrip));
        litIds.add(pid);
        litNames.add(place.name);
        seededCount++;
      }
      appliedSeeds.add(batch.id);
    }
    if (appliedSeeds.size) merged.appliedSeeds = [...appliedSeeds];

    applyCatalogAndTrips(merged.catalog, merged.trips);
    if (portable) {
      replacePortableState(merged);
      markPortableSynced();
    }
    onVaultLoaded(merged);
    if (seededCount > 0) {
      showNotice(`✨ 已自动点亮新增的 ${seededCount} 个一级地点，改完日期后点右下角保存同步即可`);
    }
  }

  function showLockScreen(vaultText, hintText = '') {
    lastVaultText = vaultText;
    if (lockOverlay) lockOverlay.remove();
    lockOverlay = document.createElement('div');
    lockOverlay.className = 'vault-lock-screen';
    lockOverlay.innerHTML = `
      <form class="vault-lock-card" novalidate>
        <div class="vault-lock-icon" aria-hidden="true">🔒</div>
        <h1>私人旅行地图</h1>
        <p class="vault-lock-desc">数据已在 GitHub 上端到端加密（AES-256），请输入访问密码解锁查看与编辑。</p>
        <input class="trip-input vault-pass-input" type="password" autocomplete="current-password" placeholder="输入访问密码" required>
        <label class="vault-remember">
          <input type="checkbox" name="remember" checked>
          <span>在本设备记住密码（下次打开自动解锁）</span>
        </label>
        <p class="trip-error" role="alert"></p>
        <button type="submit" class="trip-submit-btn vault-unlock-btn">解锁地图</button>
      </form>
    `;
    document.body.append(lockOverlay);
    const form = lockOverlay.querySelector('form');
    const passInput = lockOverlay.querySelector('.vault-pass-input');
    const rememberBox = form.elements.remember;
    const errEl = lockOverlay.querySelector('.trip-error');
    const unlockBtn = lockOverlay.querySelector('.vault-unlock-btn');
    if (hintText) errEl.textContent = hintText;
    requestAnimationFrame(() => passInput.focus());

    form.onsubmit = async event => {
      event.preventDefault();
      const pass = passInput.value;
      if (!pass) { errEl.textContent = '请输入访问密码'; return; }
      errEl.textContent = '';
      unlockBtn.disabled = true;
      unlockBtn.textContent = '正在解密…';
      try {
        const result = await decryptVault(vaultText, pass, {
          fetchMedia: fetchVaultMedia,
          onProgress(done, total) {
            unlockBtn.textContent = `正在解密照片 ${done}/${total}…`;
          },
        });
        sessionPassword = pass;
        sessionSalt = result.saltBase64;
        sessionVaultVersion = result.version;
        try {
          if (rememberBox.checked) localStorage.setItem(PASS_KEY, pass);
          else localStorage.removeItem(PASS_KEY);
        } catch { /* ignore */ }
        hydrateDecryptedVault(result.data, 'replace');
        lockOverlay.remove();
        lockOverlay = null;
      } catch (error) {
        errEl.textContent = error.message || '密码不正确';
        unlockBtn.disabled = false;
        unlockBtn.textContent = '解锁地图';
        passInput.select();
      }
    };
  }

  // Startup check: if hosted on HTTP/HTTPS and vault.enc exists, enforce lock screen
  async function checkRemoteVaultOnBoot() {
    if (!portable || !location.protocol.startsWith('http')) return;
    try {
      const res = await fetch(`./vault.enc?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const text = await res.text();
      if (!text.includes('travel-map-vault')) return;
      vaultExistsRemote = true;
      let savedPass = '';
      try { savedPass = localStorage.getItem(PASS_KEY) || ''; } catch { /* ignore */ }
      if (savedPass) {
        try {
          const result = await decryptVault(text, savedPass, {
            fetchMedia: fetchVaultMedia,
            onProgress(done, total) {
              showNotice(`正在加载加密照片 ${done}/${total}…`);
            },
          });
          sessionPassword = savedPass;
          sessionSalt = result.saltBase64;
          sessionVaultVersion = result.version;
          lastVaultText = text;
          hydrateDecryptedVault(result.data, 'replace');
          const notice = document.querySelector('#export-notice');
          if (notice?.textContent.startsWith('正在加载加密照片')) notice.textContent = '';
          return;
        } catch (err) {
          if (String(err?.message || '').includes('密码不正确')) {
            try { localStorage.removeItem(PASS_KEY); } catch { /* ignore */ }
            showLockScreen(text, '云端密码已更新，请重新输入新密码');
          } else {
            showLockScreen(text, err?.message || '自动解密失败，请重试');
          }
          return;
        }
      }
      showLockScreen(text);
    } catch { /* no remote vault yet */ }
  }
  checkRemoteVaultOnBoot();

  // Cloud Sync Dialog
  const dialog = document.createElement('dialog');
  dialog.className = 'trip-dialog cloud-sync-dialog';
  dialog.setAttribute('aria-label', '云端加密同步');
  dialog.innerHTML = `
    <form class="trip-form" method="dialog" novalidate>
      <div class="trip-head">
        <h2>☁️ 加密同步到线上</h2>
        <button type="button" class="trip-close" aria-label="关闭">×</button>
      </div>
      <div class="trip-body">
        <div class="cloud-status-pill"></div>
        <p class="sync-intro">你的所有旅途、照片、评论和自定义图标都会在手机/电脑本地先用 <strong>AES-256</strong> 分片加密再增量上传到 GitHub，公开仓库里不会暴露任何私人内容，照片再多也不会超出单文件限制。</p>

        <label>
          <span class="trip-section-label">地图加密密码（所有设备通用，≥ 4 位）</span>
          <input class="trip-input" name="vaultPass" type="password" autocomplete="new-password" placeholder="设置或输入你的访问密码">
        </label>

        <label>
          <span class="trip-section-label">GitHub Token（仅保存在当前设备，绝不上传）</span>
          <input class="trip-input" name="ghToken" type="password" autocomplete="off" placeholder="粘贴 github_pat_... 或 ghp_...">
        </label>

        <details class="trip-custom-details cloud-help">
          <summary>? 如何创建只授权本仓库的安全 Token（一次性配置）</summary>
          <ol class="cloud-steps">
            <li>打开 <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub Fine-grained Token 页面</a></li>
            <li>Repository access 选 <strong>Only select repositories</strong> → 只勾选 <code>my-travel-map</code></li>
            <li>Permissions → Repository permissions → <strong>Contents</strong> 设为 <strong>Read and write</strong>，生成后粘贴到上方即可</li>
          </ol>
        </details>

        <details class="trip-custom-details">
          <summary>⚙️ 仓库与分支设置（已自动填好）</summary>
          <div class="trip-custom-grid" style="margin-top:8px">
            <input class="trip-input" name="ghRepo" type="text" placeholder="owner/repo">
            <input class="trip-input" name="ghBranch" type="text" placeholder="gh-pages">
          </div>
        </details>

        <p class="trip-error" role="alert"></p>
      </div>
      <div class="trip-foot cloud-foot">
        <div class="cloud-foot-left">
          <button type="button" class="trip-sub-btn" data-action="lock-now" hidden>🔒 锁定</button>
          <button type="button" class="trip-sub-btn" data-action="clear-token" hidden>清除 Token</button>
        </div>
        <div class="cloud-foot-right">
          <button type="button" class="trip-cancel-btn">取消</button>
          <button type="submit" class="trip-submit-btn">🔒 加密并同步上线</button>
        </div>
      </div>
    </form>
  `;
  main.append(dialog);

  const form = dialog.querySelector('.trip-form');
  const statusPill = dialog.querySelector('.cloud-status-pill');
  const passInput = form.elements.vaultPass;
  const tokenInput = form.elements.ghToken;
  const repoInput = form.elements.ghRepo;
  const branchInput = form.elements.ghBranch;
  const errorEl = dialog.querySelector('.trip-error');
  const submitBtn = dialog.querySelector('.trip-submit-btn');
  const lockNowBtn = dialog.querySelector('[data-action="lock-now"]');
  const clearTokenBtn = dialog.querySelector('[data-action="clear-token"]');

  dialog.querySelector('.trip-close').onclick = () => dialog.close();
  dialog.querySelector('.trip-cancel-btn').onclick = () => dialog.close();

  function refreshDialogState() {
    errorEl.textContent = '';
    statusPill.textContent = vaultExistsRemote
      ? '🔒 已启用端到端分片加密（GitHub 仅存 AES-256 密文）'
      : '🔓 首次同步将自动分片加密所有数据，并清除线上明文';
    statusPill.dataset.encrypted = String(vaultExistsRemote);
    let savedToken = '';
    let savedBranch = DEFAULT_BRANCH;
    try {
      savedToken = localStorage.getItem(TOKEN_KEY) || '';
      savedBranch = localStorage.getItem(BRANCH_KEY) || DEFAULT_BRANCH;
    } catch { /* ignore */ }
    tokenInput.value = savedToken;
    repoInput.value = detectDefaultRepo();
    branchInput.value = savedBranch;
    passInput.value = sessionPassword || '';
    lockNowBtn.hidden = !vaultExistsRemote || !lastVaultText;
    clearTokenBtn.hidden = !savedToken;
  }

  cloudBtn.onclick = () => {
    refreshDialogState();
    if (!dialog.open) dialog.showModal();
  };

  clearTokenBtn.onclick = () => {
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
    tokenInput.value = '';
    clearTokenBtn.hidden = true;
    showNotice('已清除当前设备保存的 GitHub Token');
  };

  lockNowBtn.onclick = () => {
    try { localStorage.removeItem(PASS_KEY); } catch { /* ignore */ }
    sessionPassword = '';
    dialog.close();
    if (lastVaultText) showLockScreen(lastVaultText);
  };

  form.onsubmit = async event => {
    event.preventDefault();
    errorEl.textContent = '';
    const password = passInput.value;
    const token = tokenInput.value.trim();
    const repo = repoInput.value.trim();
    const branch = branchInput.value.trim() || DEFAULT_BRANCH;
    if (password.length < 4) { errorEl.textContent = '请设置至少 4 位加密密码'; return; }
    if (!token) { errorEl.textContent = '请先粘贴 GitHub Token（只存在本机）'; return; }
    if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) { errorEl.textContent = '仓库格式应为 用户名/仓库名'; return; }

    submitBtn.disabled = true;
    submitBtn.textContent = '正在准备同步…';
    try {
      const payload = collectUserVaultPayload();
      const optimized = await optimizeBloatedPhotos(payload, text => {
        submitBtn.textContent = text;
      });
      const canReuseSalt = Boolean(sessionSalt && sessionVaultVersion === 2 && password === sessionPassword);
      if (!canReuseSalt) sessionMediaCache.clear();
      submitBtn.textContent = '正在 AES-256 加密…';
      const { vaultText, saltBase64, key, mediaMap } = await encryptVaultV2(payload, password, {
        existingSaltBase64: canReuseSalt ? sessionSalt : undefined,
      });
      // On first encryption from online portable HTML, also strip plaintext trips/journal from index.html in the same commit
      const shouldStripIndex = Boolean(portable && !portable.vaultEncrypted && location.protocol.startsWith('http'));
      const cleanHtml = shouldStripIndex ? buildCleanShellHtml() : null;

      const { uploadedCount, reusedCount } = await pushVaultV2ToGitHub({
        token,
        repo,
        branch,
        vaultText,
        key,
        mediaMap,
        canReuseRemoteMedia: canReuseSalt,
        cleanIndexHtml: cleanHtml,
        onStatus(text) {
          submitBtn.textContent = text;
        },
      });

      sessionPassword = password;
      sessionSalt = saltBase64;
      sessionVaultVersion = 2;
      lastVaultText = vaultText;
      vaultExistsRemote = true;
      if (portable) {
        portable.vaultEncrypted = true;
        markPortableSynced();
      }
      try {
        localStorage.setItem(TOKEN_KEY, token);
        localStorage.setItem(REPO_KEY, repo);
        localStorage.setItem(BRANCH_KEY, branch);
        localStorage.setItem(PASS_KEY, password);
      } catch { /* ignore */ }
      dialog.close();
      const extra = [];
      if (optimized) extra.push(`已压缩 ${optimized} 张大图`);
      if (uploadedCount || reusedCount) {
        extra.push(`本次上传 ${uploadedCount} 个分片${reusedCount ? `，跳过 ${reusedCount} 个已有分片` : ''}`);
      }
      showNotice(`✅ 已 AES-256 加密同步到线上${extra.length ? `（${extra.join('；')}）` : ''}！约 20–30 秒后生效`);
    } catch (error) {
      errorEl.textContent = error.message || '同步失败，请检查网络和 Token 权限';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '🔒 加密并同步上线';
    }
  };
}
