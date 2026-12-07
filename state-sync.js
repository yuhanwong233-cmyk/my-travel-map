export const STATE_SCHEMA_VERSION = 1;

export function extractStateFromText(text, filename = '') {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) throw new Error('文件内容为空');
  let raw;
  if (trimmed.startsWith('{')) {
    try { raw = JSON.parse(trimmed); } catch { throw new Error('JSON 数据格式无效'); }
  } else {
    const match = trimmed.match(/<script\b[^>]*\bid=["']travel-state["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!match) {
      throw new Error(filename ? `未在「${filename}」中找到旅行地图数据` : '未找到旅行地图数据，请选择「旅行地图.html」或导出的「.json」数据包');
    }
    try { raw = JSON.parse(match[1]); } catch { throw new Error('HTML 中的旅行地图数据已损坏'); }
  }
  if (!raw || typeof raw !== 'object' || (!raw.journal && !raw.trips && !raw.catalog)) {
    throw new Error('该文件不包含有效的旅行地图数据');
  }
  return {
    schemaVersion: Number(raw.schemaVersion) || 1,
    exportedAt: raw.exportedAt ?? null,
    catalog: Array.isArray(raw.catalog) ? raw.catalog : null,
    trips: Array.isArray(raw.trips) ? raw.trips : null,
    journal: raw.journal && typeof raw.journal === 'object' ? raw.journal : {},
    assets: raw.assets && typeof raw.assets === 'object' ? raw.assets : {},
    art: Array.isArray(raw.art) ? raw.art : [],
    layout: raw.layout ?? undefined,
    style: raw.style ?? undefined,
    wishesHidden: typeof raw.wishesHidden === 'boolean' ? raw.wishesHidden : undefined,
    memberAvatars: raw.memberAvatars && typeof raw.memberAvatars === 'object' ? raw.memberAvatars : undefined,
    appliedSeeds: Array.isArray(raw.appliedSeeds) ? raw.appliedSeeds : undefined,
  };
}

export function summarizeState(state, baseCatalog = []) {
  const baseIds = new Set(baseCatalog.map(p => p.id));
  const trips = state.trips ?? [];
  const customPlaces = (state.catalog ?? []).filter(p => !baseIds.has(p.id));
  let photos = 0;
  let comments = 0;
  const people = new Set();
  for (const t of trips) for (const f of t.friends ?? []) people.add(f);
  for (const entry of Object.values(state.journal ?? {})) {
    const hidden = new Set(entry.hidden ?? []);
    photos += (entry.photos ?? []).filter(p => !hidden.has(p.id)).length;
    comments += (entry.comments ?? []).length;
    for (const p of entry.people ?? []) if (p.name) people.add(p.name);
  }
  return {
    tripCount: trips.length,
    customPlaceCount: customPlaces.length,
    photoCount: photos,
    commentCount: comments,
    peopleCount: people.size,
  };
}

function mergeJournalEntry(base = {}, incoming = {}) {
  const hidden = [...new Set([...(base.hidden ?? []), ...(incoming.hidden ?? [])])];
  const removedPeople = [...new Set([...(base.removedPeople ?? []), ...(incoming.removedPeople ?? [])])];

  const photoMap = new Map();
  const seenReq = new Set();
  for (const p of base.photos ?? []) {
    photoMap.set(p.id, structuredClone(p));
    if (p.requestId) seenReq.add(p.requestId);
  }
  for (const p of incoming.photos ?? []) {
    if (photoMap.has(p.id) || (p.requestId && seenReq.has(p.requestId))) continue;
    photoMap.set(p.id, structuredClone(p));
    if (p.requestId) seenReq.add(p.requestId);
  }

  const peopleByKey = new Map();
  for (const person of [...(base.people ?? []), ...(incoming.people ?? [])]) {
    const key = person.name || person.id;
    const prev = peopleByKey.get(key);
    if (!prev || (!prev.avatar && person.avatar) || (!prev.persona && person.persona)) {
      peopleByKey.set(key, { ...(prev ?? {}), ...structuredClone(person) });
    }
  }

  const commentMap = new Map();
  for (const c of [...(base.comments ?? []), ...(incoming.comments ?? [])]) {
    commentMap.set(c.id, structuredClone(c));
  }

  const result = {
    people: [...peopleByKey.values()],
    photos: [...photoMap.values()],
    comments: [...commentMap.values()],
    hidden,
  };
  if (removedPeople.length) result.removedPeople = removedPeople;
  if (incoming.photoOrder?.length || base.photoOrder?.length) {
    result.photoOrder = [...new Set([...(incoming.photoOrder ?? []), ...(base.photoOrder ?? [])])];
  }
  return result;
}

export function mergeTravelState(current, incoming, mode = 'merge') {
  // Always keep current built-in catalog entries & artwork, plus any custom places and subPlaces from incoming.
  const catalog = structuredClone(current.catalog ?? []);
  const catalogById = new Map(catalog.map(p => [p.id, p]));
  for (const place of incoming.catalog ?? []) {
    const existing = catalogById.get(place.id);
    if (!existing) {
      const clone = structuredClone(place);
      catalog.push(clone);
      catalogById.set(clone.id, clone);
    } else {
      if (mode === 'replace' && Array.isArray(place.items) && place.items.length) {
        existing.items = structuredClone(place.items);
      }
      if (Array.isArray(place.subPlaces)) {
        if (mode === 'replace') {
          existing.subPlaces = structuredClone(place.subPlaces);
        } else {
          const subMap = new Map((existing.subPlaces ?? []).map(s => [s.id, structuredClone(s)]));
          for (const sub of place.subPlaces) subMap.set(sub.id, structuredClone(sub));
          existing.subPlaces = [...subMap.values()];
        }
      }
    }
  }
  const catalogIds = new Set(catalogById.keys());

  // Merge or replace trips
  let trips;
  if (mode === 'replace' && incoming.trips) {
    trips = structuredClone(incoming.trips).filter(t =>
      Array.isArray(t.places) && t.places.every(id => catalogIds.has(id))
    );
  } else {
    const tripMap = new Map();
    for (const t of current.trips ?? []) tripMap.set(t.id, structuredClone(t));
    for (const t of incoming.trips ?? []) {
      if (Array.isArray(t.places) && t.places.every(id => catalogIds.has(id))) {
        tripMap.set(t.id, structuredClone(t));
      }
    }
    trips = [...tripMap.values()];
  }

  // Valid album keys from resulting trips (including sub-places)
  const validKeys = new Set();
  for (const t of trips) {
    for (const pid of t.places) {
      validKeys.add(t.id + '--' + pid);
      for (const sub of catalogById.get(pid)?.subPlaces ?? []) {
        validKeys.add(t.id + '--' + pid + '--' + sub.id);
      }
    }
  }

  // Merge or replace journal entries
  const journal = {};
  if (mode === 'replace') {
    for (const [key, entry] of Object.entries(incoming.journal ?? {})) {
      if (validKeys.has(key)) journal[key] = structuredClone(entry);
    }
  } else {
    const allKeys = new Set([
      ...Object.keys(current.journal ?? {}),
      ...Object.keys(incoming.journal ?? {}),
    ]);
    for (const key of allKeys) {
      if (!validKeys.has(key)) continue;
      journal[key] = mergeJournalEntry(current.journal?.[key], incoming.journal?.[key]);
    }
  }

  // Merge assets: keep all current built-in art, bring in all user photo/avatar/custom-place assets from incoming
  const assets = { ...(current.assets ?? {}) };
  for (const [path, dataUrl] of Object.entries(incoming.assets ?? {})) {
    if (!(path in assets) || path.startsWith('travel-journal/') || path.startsWith('avatars/') || path.startsWith('custom-stickers/')) {
      assets[path] = dataUrl;
    }
  }
  const art = [...new Set([...(current.art ?? []), ...(incoming.art ?? [])])];

  const memberAvatars = mode === 'replace' && incoming.memberAvatars
    ? structuredClone(incoming.memberAvatars)
    : { ...(current.memberAvatars ?? {}), ...(incoming.memberAvatars ?? {}) };

  const merged = {
    schemaVersion: STATE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    catalog,
    trips,
    journal,
    assets,
    art,
    memberAvatars,
  };
  if (incoming.layout ?? current.layout) merged.layout = structuredClone(incoming.layout ?? current.layout);
  if (incoming.style ?? current.style) merged.style = structuredClone(incoming.style ?? current.style);
  if (typeof (incoming.wishesHidden ?? current.wishesHidden) === 'boolean') merged.wishesHidden = incoming.wishesHidden ?? current.wishesHidden;
  const seeds = [...new Set([...(current.appliedSeeds ?? []), ...(incoming.appliedSeeds ?? [])])];
  if (seeds.length) merged.appliedSeeds = seeds;
  return merged;
}
