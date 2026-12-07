const PBKDF2_ITERATIONS = 200000;
export const VAULT_MEDIA_PREFIX = 'vault-media://';
const MEDIA_SPLIT_THRESHOLD = 32768;

export function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x4000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

async function deriveKey(password, salt, iterations = PBKDF2_ITERATIONS) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('当前环境不支持浏览器加密（请使用 HTTPS 或本机地址打开）');
  }
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function extractMediaRefs(value, mediaMap) {
  if (typeof value === 'string') {
    if (value.startsWith('data:') && value.length >= MEDIA_SPLIT_THRESHOLD) {
      const id = 'm_' + (await sha256Hex(value)).slice(0, 24);
      if (!mediaMap.has(id)) mediaMap.set(id, value);
      return VAULT_MEDIA_PREFIX + id;
    }
    return value;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      value[i] = await extractMediaRefs(value[i], mediaMap);
    }
    return value;
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      value[key] = await extractMediaRefs(value[key], mediaMap);
    }
  }
  return value;
}

function collectMediaRefIds(value, ids) {
  if (typeof value === 'string') {
    if (value.startsWith(VAULT_MEDIA_PREFIX)) {
      ids.add(value.slice(VAULT_MEDIA_PREFIX.length));
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectMediaRefIds(item, ids);
    return;
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) collectMediaRefIds(value[key], ids);
  }
}

function hydrateMediaRefs(value, resolvedMap) {
  if (typeof value === 'string') {
    if (value.startsWith(VAULT_MEDIA_PREFIX)) {
      const id = value.slice(VAULT_MEDIA_PREFIX.length);
      return resolvedMap.get(id) ?? value;
    }
    return value;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      value[i] = hydrateMediaRefs(value[i], resolvedMap);
    }
    return value;
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      value[key] = hydrateMediaRefs(value[key], resolvedMap);
    }
  }
  return value;
}

export async function encryptMediaBlob(dataUrl, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(dataUrl);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)
  );
  const combined = new Uint8Array(12 + cipher.length);
  combined.set(iv, 0);
  combined.set(cipher, 12);
  return bytesToBase64(combined);
}

export async function decryptMediaBlob(arrayBuffer, key) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  if (bytes.length <= 12) throw new Error('加密照片分片数据损坏');
  const iv = bytes.subarray(0, 12);
  const ct = bytes.subarray(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new TextDecoder().decode(plain);
}

export async function encryptVault(data, password) {
  const secret = String(password ?? '');
  if (secret.length < 4) throw new Error('加密密码请至少设置 4 位');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(secret, salt, PBKDF2_ITERATIONS);
  const plain = new TextEncoder().encode(JSON.stringify(data));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)
  );
  return JSON.stringify({
    format: 'travel-map-vault',
    v: 1,
    kdf: 'PBKDF2-SHA256',
    iter: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(encrypted),
    updatedAt: new Date().toISOString(),
  });
}

export async function encryptVaultV2(data, password, { existingSaltBase64 } = {}) {
  const secret = String(password ?? '');
  if (secret.length < 4) throw new Error('加密密码请至少设置 4 位');
  const salt = existingSaltBase64 ? base64ToBytes(existingSaltBase64) : crypto.getRandomValues(new Uint8Array(16));
  const saltBase64 = existingSaltBase64 || bytesToBase64(salt);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(secret, salt, PBKDF2_ITERATIONS);
  const mediaMap = new Map();
  const metaPayload = await extractMediaRefs(structuredClone(data), mediaMap);
  const plain = new TextEncoder().encode(JSON.stringify(metaPayload));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)
  );
  const vaultText = JSON.stringify({
    format: 'travel-map-vault',
    v: 2,
    kdf: 'PBKDF2-SHA256',
    iter: PBKDF2_ITERATIONS,
    salt: saltBase64,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(encrypted),
    mediaCount: mediaMap.size,
    updatedAt: new Date().toISOString(),
  });
  return { vaultText, saltBase64, key, mediaMap };
}

export async function decryptVault(vaultText, password, { fetchMedia, onProgress } = {}) {
  let payload;
  try {
    payload = typeof vaultText === 'string' ? JSON.parse(vaultText) : vaultText;
  } catch {
    throw new Error('加密数据文件格式损坏');
  }
  if (!payload || payload.format !== 'travel-map-vault' || !payload.salt || !payload.iv || !payload.ct) {
    throw new Error('不是有效的旅行地图加密数据');
  }
  const salt = base64ToBytes(payload.salt);
  const iv = base64ToBytes(payload.iv);
  const ct = base64ToBytes(payload.ct);
  const key = await deriveKey(String(password ?? ''), salt, Number(payload.iter) || PBKDF2_ITERATIONS);
  let data;
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    data = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('密码不正确，无法解密地图数据');
  }

  const version = Number(payload.v) || 1;
  if (version >= 2) {
    const mediaIds = new Set();
    collectMediaRefIds(data, mediaIds);
    const list = [...mediaIds];
    if (list.length) {
      if (typeof fetchMedia !== 'function') {
        throw new Error('缺少加密媒体加载器');
      }
      const resolved = new Map();
      let done = 0;
      const concurrency = 6;
      let cursor = 0;
      async function worker() {
        while (cursor < list.length) {
          const id = list[cursor++];
          const buf = await fetchMedia(id);
          const decryptedUrl = await decryptMediaBlob(buf, key);
          resolved.set(id, decryptedUrl);
          done++;
          onProgress?.(done, list.length);
        }
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
      hydrateMediaRefs(data, resolved);
    }
  }
  return { data, saltBase64: payload.salt, version };
}
