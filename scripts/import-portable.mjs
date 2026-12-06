import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { extractStateFromText, mergeTravelState, STATE_SCHEMA_VERSION } from '../state-sync.js';

const mimeByExt = {
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif',
};

async function atomicWriteJson(file, data) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(data, null, 2) + '\n');
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

function decodeDataUrl(dataUrl) {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(String(dataUrl ?? ''));
  if (!match) return null;
  return { mime: match[1].toLowerCase(), buffer: Buffer.from(match[2], 'base64') };
}

async function exists(file) {
  try { return (await stat(file)).isFile(); } catch { return false; }
}

function safePublicPath(publicDir, relPath) {
  if (!relPath || typeof relPath !== 'string' || isAbsolute(relPath)) return null;
  const full = resolve(publicDir, relPath);
  const rel = relative(publicDir, full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  return full;
}

async function writeWebpWithPreview(buffer, journalDir, albumKey, id, makePreview) {
  const dir = join(journalDir, albumKey);
  await mkdir(dir, { recursive: true });
  const mainName = id + '.webp';
  const mainPath = join(dir, mainName);
  const img = await sharp(buffer, { limitInputPixels: 100_000_000 })
    .autoOrient()
    .webp({ quality: 88 })
    .toBuffer({ resolveWithObject: true });
  await writeFile(mainPath, img.data);
  const result = {
    file: 'travel-journal/' + albumKey + '/' + mainName,
    width: img.info.width,
    height: img.info.height,
  };
  if (makePreview) {
    const prevName = id + '-preview.webp';
    await sharp(img.data)
      .resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 76 })
      .toFile(join(dir, prevName));
    result.preview = 'travel-journal/' + albumKey + '/' + prevName;
  }
  return result;
}

export async function exportProjectDataPack(projectRoot) {
  const publicDir = join(projectRoot, 'public');
  const catalog = JSON.parse(await readFile(join(projectRoot, 'data/destinations.json'), 'utf8'));
  const trips = JSON.parse(await readFile(join(projectRoot, 'data/trips.json'), 'utf8'));
  const journal = JSON.parse(await readFile(join(publicDir, 'travel-journal/index.json'), 'utf8'));
  let memberAvatars = {};
  try { memberAvatars = JSON.parse(await readFile(join(projectRoot, 'data/avatars.json'), 'utf8')); } catch { memberAvatars = {}; }
  const paths = new Set();
  const customArt = [];
  for (const av of Object.values(memberAvatars)) {
    if (typeof av === 'string' && !av.startsWith('data:')) {
      paths.add(av);
      customArt.push(av);
    }
  }
  for (const place of catalog) {
    for (const item of place.items ?? []) {
      if (item.art?.startsWith('custom-stickers/')) {
        paths.add(item.art);
        customArt.push(item.art);
      }
    }
    for (const sub of place.subPlaces ?? []) {
      if (sub.art?.startsWith('custom-stickers/')) {
        paths.add(sub.art);
        customArt.push(sub.art);
      }
    }
  }
  for (const entry of Object.values(journal)) {
    for (const p of entry.photos ?? []) {
      if (p.file) paths.add(p.file);
      if (p.preview) paths.add(p.preview);
    }
    for (const person of entry.people ?? []) {
      if (person.avatar) paths.add(person.avatar);
    }
  }
  const assets = {};
  for (const relPath of paths) {
    const full = safePublicPath(publicDir, relPath);
    if (!full || !(await exists(full))) continue;
    const type = mimeByExt[extname(full).toLowerCase()];
    if (!type) continue;
    assets[relPath] = 'data:' + type + ';base64,' + (await readFile(full)).toString('base64');
  }
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    catalog,
    trips,
    journal,
    memberAvatars,
    assets,
    art: customArt,
  };
}

export async function importStateToProject(projectRoot, incoming, mode = 'merge') {
  const publicDir = join(projectRoot, 'public');
  const journalDir = join(publicDir, 'travel-journal');
  const catalogPath = join(projectRoot, 'data/destinations.json');
  const tripsPath = join(projectRoot, 'data/trips.json');
  const manifestPath = join(journalDir, 'index.json');
  const avatarsPath = join(projectRoot, 'data/avatars.json');

  const currentCatalog = JSON.parse(await readFile(catalogPath, 'utf8'));
  const currentTrips = JSON.parse(await readFile(tripsPath, 'utf8'));
  const currentJournal = JSON.parse(await readFile(manifestPath, 'utf8'));
  let currentAvatars = {};
  try { currentAvatars = JSON.parse(await readFile(avatarsPath, 'utf8')); } catch { currentAvatars = {}; }

  const merged = mergeTravelState(
    { catalog: currentCatalog, trips: currentTrips, journal: currentJournal, memberAvatars: currentAvatars, assets: {}, art: [] },
    incoming,
    mode
  );

  // Materialize any embedded data URLs or missing relative photo/avatar assets to disk
  const incomingAssets = incoming.assets ?? {};
  for (const [albumKey, entry] of Object.entries(merged.journal)) {
    if (!/^[\w-]+$/.test(albumKey)) continue;
    for (const photo of entry.photos ?? []) {
      if (typeof photo.file === 'string' && photo.file.startsWith('data:')) {
        const decoded = decodeDataUrl(photo.file);
        if (!decoded) continue;
        const uuid = /^[a-f\d-]{36}$/.test(photo.id) ? photo.id : randomUUID();
        const saved = await writeWebpWithPreview(decoded.buffer, journalDir, albumKey, uuid, true);
        photo.file = saved.file;
        photo.preview = saved.preview;
        if (!photo.width) photo.width = saved.width;
        if (!photo.height) photo.height = saved.height;
      } else if (typeof photo.file === 'string') {
        const full = safePublicPath(publicDir, photo.file);
        if (full && !(await exists(full)) && incomingAssets[photo.file]) {
          const decoded = decodeDataUrl(incomingAssets[photo.file]);
          if (decoded) {
            await mkdir(dirname(full), { recursive: true });
            await writeFile(full, decoded.buffer);
            if (photo.preview) {
              const prevFull = safePublicPath(publicDir, photo.preview);
              if (prevFull && !(await exists(prevFull))) {
                const prevDecoded = decodeDataUrl(incomingAssets[photo.preview]);
                if (prevDecoded) {
                  await writeFile(prevFull, prevDecoded.buffer);
                } else {
                  await sharp(decoded.buffer)
                    .resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true })
                    .webp({ quality: 76 })
                    .toFile(prevFull);
                }
              }
            }
          }
        }
      }
    }
    for (const person of entry.people ?? []) {
      if (typeof person.avatar === 'string' && person.avatar.startsWith('data:')) {
        const decoded = decodeDataUrl(person.avatar);
        if (!decoded) continue;
        const uuid = randomUUID();
        const saved = await writeWebpWithPreview(decoded.buffer, journalDir, albumKey, uuid, false);
        person.avatar = saved.file;
      } else if (typeof person.avatar === 'string' && person.avatar) {
        const full = safePublicPath(publicDir, person.avatar);
        if (full && !(await exists(full)) && incomingAssets[person.avatar]) {
          const decoded = decodeDataUrl(incomingAssets[person.avatar]);
          if (decoded) {
            await mkdir(dirname(full), { recursive: true });
            await writeFile(full, decoded.buffer);
          }
        }
      }
    }
  }

  // Materialize custom city & sub-place stickers from incoming assets, or fallback to place-mark.svg if missing
  for (const place of merged.catalog) {
    for (const item of [...(place.items ?? []), ...(place.subPlaces ?? [])]) {
      const full = safePublicPath(publicDir, item.art);
      if (full && !(await exists(full)) && incomingAssets[item.art]) {
        const decoded = decodeDataUrl(incomingAssets[item.art]);
        if (decoded) {
          await mkdir(dirname(full), { recursive: true });
          await sharp(decoded.buffer, { limitInputPixels: 50_000_000 })
            .autoOrient()
            .resize({ width: 384, height: 384, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 90 })
            .toFile(full);
          continue;
        }
      }
      if (!full || !(await exists(full))) {
        item.art = 'place-mark.svg';
      }
    }
  }

  // Materialize memberAvatars to public/avatars/
  const nextAvatars = {};
  for (const [name, av] of Object.entries(merged.memberAvatars ?? {})) {
    if (typeof av === 'string' && av.startsWith('data:')) {
      const decoded = decodeDataUrl(av);
      if (!decoded) continue;
      const outDir = join(publicDir, 'avatars');
      await mkdir(outDir, { recursive: true });
      const file = 'member-' + randomUUID().slice(0, 8) + '.webp';
      await sharp(decoded.buffer, { limitInputPixels: 50_000_000 })
        .autoOrient().resize({ width: 192, height: 192, fit: 'cover' }).webp({ quality: 90 })
        .toFile(join(outDir, file));
      nextAvatars[name] = 'avatars/' + file;
    } else if (typeof av === 'string' && av) {
      const full = safePublicPath(publicDir, av);
      if (full && !(await exists(full)) && incomingAssets[av]) {
        const decoded = decodeDataUrl(incomingAssets[av]);
        if (decoded) {
          await mkdir(dirname(full), { recursive: true });
          await sharp(decoded.buffer, { limitInputPixels: 50_000_000 })
            .autoOrient().resize({ width: 192, height: 192, fit: 'cover' }).webp({ quality: 90 })
            .toFile(full);
        }
      }
      if (full && (await exists(full))) nextAvatars[name] = av;
    }
  }

  await atomicWriteJson(catalogPath, merged.catalog);
  await atomicWriteJson(tripsPath, merged.trips);
  await atomicWriteJson(manifestPath, merged.journal);
  await atomicWriteJson(avatarsPath, nextAvatars);

  return {
    catalog: merged.catalog,
    trips: merged.trips,
    journal: merged.journal,
    memberAvatars: nextAvatars,
  };
}

// Allow running directly from CLI: node scripts/import-portable.mjs <旅行地图.html | 数据包.json> [--replace]
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const replaceFlag = args.includes('--replace');
  const fileArg = args.find(a => !a.startsWith('--'));
  if (!fileArg) {
    console.error('用法：node scripts/import-portable.mjs <旅行地图.html 或 数据包.json> [--replace]');
    process.exit(1);
  }
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const rawText = await readFile(resolve(fileArg), 'utf8');
  const incoming = extractStateFromText(rawText, fileArg);
  const result = await importStateToProject(projectRoot, incoming, replaceFlag ? 'replace' : 'merge');
  const photoTotal = Object.values(result.journal).reduce((n, e) => n + (e.photos?.length ?? 0), 0);
  console.log(`导入成功：${result.catalog.length} 个地点，${result.trips.length} 趟旅行，${photoTotal} 张照片`);
}
