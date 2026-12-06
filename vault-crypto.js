const PBKDF2_ITERATIONS = 200000;

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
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

export async function decryptVault(vaultText, password) {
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
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('密码不正确，无法解密地图数据');
  }
}
