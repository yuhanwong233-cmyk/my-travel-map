import './trip-creator.css';
import {
  allDestinations,
  applyCatalogAndTrips,
  catalogData,
  extraStickers,
  placeLabel,
  places,
  tripRecords,
} from './places.js';
import { assetUrl, portable, readJournal, replacePortableState, savePortableSetting, savePortableTrips } from './portable-map.js';

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function makeUniqueSlug(prefix, existing) {
  const base = prefix.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
  if (!existing.has(base) && slugPattern.test(base)) return base;
  let n = 2;
  while (existing.has(base + '-' + n)) n++;
  return base + '-' + n;
}

async function encodeStickerFile(file, maxEdge = 384) {
  if (!file?.size) throw new Error('请选择图片文件');
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.9);
  } finally {
    bitmap.close();
  }
}

function showNotice(text) {
  const notice = document.querySelector('#export-notice');
  if (!notice) return;
  notice.textContent = text;
  clearTimeout(notice._tripTimer);
  notice._tripTimer = setTimeout(() => {
    if (notice.textContent === text) notice.textContent = '';
  }, 5500);
}

export function mountTripCreator({ homepage, replayAlbum, onTripsUpdated }) {
  const main = document.querySelector('main');
  const exportBtn = document.querySelector('#map-export');

  // 1. Bottom-right toolbar: "+ 新增旅途", (cloud sync inserted here), and folded "⋯ 更多" menu
  let toolbar = main.querySelector('.map-toolbar');
  if (!toolbar) {
    toolbar = document.createElement('div');
    toolbar.className = 'map-toolbar';
    exportBtn.before(toolbar);
  }
  const addBtn = document.createElement('button');
  addBtn.id = 'map-add-trip';
  addBtn.className = 'map-icon-btn';
  addBtn.type = 'button';
  addBtn.setAttribute('aria-label', '新增旅途');
  addBtn.title = '新增旅途';
  const addIcon = document.createElement('img');
  addIcon.src = assetUrl('icons/wand.webp');
  addIcon.alt = '';
  addBtn.append(addIcon);

  const moreWrap = document.createElement('div');
  moreWrap.className = 'map-more-wrap';
  const moreBtn = document.createElement('button');
  moreBtn.id = 'map-more-btn';
  moreBtn.type = 'button';
  moreBtn.setAttribute('aria-haspopup', 'menu');
  moreBtn.setAttribute('aria-expanded', 'false');
  moreBtn.textContent = '⋯ 更多';
  const moreMenu = document.createElement('div');
  moreMenu.className = 'map-more-menu';
  moreMenu.setAttribute('role', 'menu');
  moreMenu.hidden = true;

  const wishesKey = 'travel-map.wishes-hidden';
  const toggleWishesBtn = document.createElement('button');
  toggleWishesBtn.id = 'map-toggle-wishes';
  toggleWishesBtn.type = 'button';
  toggleWishesBtn.setAttribute('role', 'menuitem');

  moreMenu.append(toggleWishesBtn, exportBtn);
  moreWrap.append(moreBtn, moreMenu);
  toolbar.append(addBtn, moreWrap);

  function setMoreOpen(open) {
    moreMenu.hidden = !open;
    moreBtn.setAttribute('aria-expanded', String(open));
  }
  moreBtn.onclick = e => {
    e.stopPropagation();
    setMoreOpen(moreMenu.hidden);
  };
  document.addEventListener('pointerdown', e => {
    if (!moreMenu.hidden && !moreWrap.contains(e.target)) setMoreOpen(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !moreMenu.hidden) { setMoreOpen(false); moreBtn.focus(); }
  });
  moreMenu.addEventListener('click', () => setMoreOpen(false));

  function syncWishesToggle(hidden) {
    homepage.wishesHidden = hidden;
    toggleWishesBtn.setAttribute('aria-pressed', String(hidden));
    toggleWishesBtn.textContent = hidden ? '👁️ 显示未点亮' : '🙈 隐藏未点亮';
    toggleWishesBtn.title = hidden ? '显示地图上尚未点亮的淡色贴纸' : '隐藏地图上尚未点亮的淡色贴纸';
  }
  let initialHidden = false;
  if (typeof portable?.wishesHidden === 'boolean') {
    initialHidden = portable.wishesHidden;
  } else {
    try { initialHidden = localStorage.getItem(wishesKey) === '1'; } catch { /* ignore */ }
  }
  syncWishesToggle(initialHidden);
  toggleWishesBtn.onclick = () => {
    const next = !homepage.wishesHidden;
    syncWishesToggle(next);
    if (portable) savePortableSetting('wishesHidden', next);
    try { localStorage.setItem(wishesKey, next ? '1' : '0'); } catch { /* ignore */ }
  };

  // 2. Floating action bar when an unvisited (wish) sticker is clicked
  const wishBar = document.createElement('div');
  wishBar.className = 'wish-action-bar';
  wishBar.hidden = true;
  wishBar.innerHTML = `
    <span class="wish-title"></span>
    <button type="button" class="wish-light-btn">✨ 点亮这里</button>
    <button type="button" class="wish-close-btn" aria-label="关闭提示">×</button>
  `;
  main.append(wishBar);
  const wishTitle = wishBar.querySelector('.wish-title');
  const wishLightBtn = wishBar.querySelector('.wish-light-btn');
  const wishCloseBtn = wishBar.querySelector('.wish-close-btn');
  let activeWish = null;

  // 3. Coordinate picking banner for custom places
  const pickBanner = document.createElement('div');
  pickBanner.className = 'coord-pick-banner';
  pickBanner.hidden = true;
  pickBanner.innerHTML = `
    <span>点击地球上新城市的位置（可先拖动旋转或滚轮缩放）</span>
    <button type="button">返回表单</button>
  `;
  main.append(pickBanner);
  const pickCancelBtn = pickBanner.querySelector('button');

  // 4. Unified modal dialog
  const dialog = document.createElement('dialog');
  dialog.className = 'trip-dialog';
  dialog.setAttribute('aria-label', '新增旅途或点亮地点');
  const now = new Date();
  const monthOptions = Array.from({ length: 12 }, (_, i) =>
    `<option value="${i + 1}">${i + 1} 月</option>`
  ).join('');
  dialog.innerHTML = `
    <form class="trip-form" method="dialog" novalidate>
      <div class="trip-head">
        <h2>新增旅途 / 点亮地点</h2>
        <button type="button" class="trip-close" aria-label="关闭">×</button>
      </div>
      <div class="trip-body">
        <div class="trip-date-row">
          <label>
            <span class="trip-section-label">年份</span>
            <input class="trip-input" name="year" type="number" min="1950" max="2100" required value="${now.getFullYear()}">
          </label>
          <label>
            <span class="trip-section-label">月份</span>
            <select class="trip-select" name="month">${monthOptions}</select>
          </label>
        </div>

        <div>
          <span class="trip-section-label">本次旅途地点（可多选，按顺序连线）</span>
          <div class="trip-selected-list" aria-live="polite"></div>
          <input class="trip-input" name="search" type="search" placeholder="搜索国家或城市（如：日本、东京、奈良、悉尼…）" autocomplete="off">
          <div class="trip-place-list" role="group" aria-label="可选地点"></div>
          <details class="trip-custom-details">
            <summary>+ 地图里没有？添加新城市</summary>
            <div class="trip-custom-grid">
              <input class="trip-input" name="customName" type="text" placeholder="城市/景点名（如：东京）">
              <input class="trip-input" name="customRegion" type="text" placeholder="国家/地区（如：日本）">
              <input class="trip-input" name="customLon" type="number" step="0.01" min="-180" max="180" placeholder="经度（如 139.69）">
              <input class="trip-input" name="customLat" type="number" step="0.01" min="-90" max="90" placeholder="纬度（如 35.69）">
            </div>
            <div class="trip-custom-icon-box">
              <div class="trip-icon-preview-row">
                <img class="trip-icon-preview" alt="图标预览">
                <div class="trip-icon-controls">
                  <span class="trip-icon-label">地图图标：默认定位标</span>
                  <div class="trip-icon-btns">
                    <label class="trip-sub-btn trip-icon-upload">
                      <input type="file" name="customIconFile" accept="image/*">
                      <span>🖼️ 上传自定义图标</span>
                    </label>
                    <button type="button" class="trip-sub-btn" data-action="toggle-builtin-icons">🎨 选内置贴纸</button>
                    <button type="button" class="trip-sub-btn" data-action="reset-icon" hidden>恢复默认</button>
                  </div>
                </div>
              </div>
              <div class="trip-builtin-icons" hidden></div>
            </div>
            <div class="trip-custom-actions">
              <button type="button" class="trip-sub-btn" data-action="pick-globe">📍 在地球上点选位置</button>
              <button type="button" class="trip-sub-btn primary" data-action="add-custom">加入本次地点</button>
            </div>
          </details>
        </div>

        <div>
          <span class="trip-section-label">同行者（可选，点选已有成员或输入新昵称）</span>
          <div class="trip-friends-pool"></div>
          <input class="trip-input" name="extraFriends" type="text" placeholder="输入其他同行者昵称，多个用逗号或空格隔开">
        </div>

        <p class="trip-error" role="alert"></p>
      </div>
      <div class="trip-foot">
        <button type="button" class="trip-cancel-btn">取消</button>
        <button type="submit" class="trip-submit-btn">✨ 点亮并保存</button>
      </div>
    </form>
  `;
  main.append(dialog);

  const form = dialog.querySelector('.trip-form');
  const titleEl = dialog.querySelector('.trip-head h2');
  const closeBtn = dialog.querySelector('.trip-close');
  const cancelBtn = dialog.querySelector('.trip-cancel-btn');
  const submitBtn = dialog.querySelector('.trip-submit-btn');
  const yearInput = form.elements.year;
  const monthSelect = form.elements.month;
  const searchInput = form.elements.search;
  const selectedBox = dialog.querySelector('.trip-selected-list');
  const placeListBox = dialog.querySelector('.trip-place-list');
  const customDetails = dialog.querySelector('.trip-custom-details');
  const customName = form.elements.customName;
  const customRegion = form.elements.customRegion;
  const customLon = form.elements.customLon;
  const customLat = form.elements.customLat;
  const customIconInput = form.elements.customIconFile;
  const iconPreviewImg = dialog.querySelector('.trip-icon-preview');
  const iconLabelEl = dialog.querySelector('.trip-icon-label');
  const toggleBuiltinIconsBtn = dialog.querySelector('[data-action="toggle-builtin-icons"]');
  const resetIconBtn = dialog.querySelector('[data-action="reset-icon"]');
  const builtinIconsBox = dialog.querySelector('.trip-builtin-icons');
  const pickGlobeBtn = dialog.querySelector('[data-action="pick-globe"]');
  const addCustomBtn = dialog.querySelector('[data-action="add-custom"]');
  const friendsPool = dialog.querySelector('.trip-friends-pool');
  const extraFriendsInput = form.elements.extraFriends;
  const errorEl = dialog.querySelector('.trip-error');

  let selectedIds = [];
  let pendingNewPlaces = [];
  let knownFriends = [];
  let chosenFriends = new Set();
  let draftIcon = { art: 'place-mark.svg', dataUrl: null, label: '默认定位标' };

  function syncDraftIconUI() {
    iconPreviewImg.src = draftIcon.dataUrl || assetUrl(draftIcon.art);
    iconLabelEl.textContent = '地图图标：' + draftIcon.label;
    resetIconBtn.hidden = draftIcon.art === 'place-mark.svg' && !draftIcon.dataUrl;
  }

  function renderBuiltinIcons() {
    if (builtinIconsBox.childElementCount) return;
    const seen = new Set();
    const list = [
      ...extraStickers.map(s => ({ name: s.name, art: s.art })),
      ...allDestinations.flatMap(dest => (dest.items ?? []).map(item => ({ name: item.name || dest.name, art: item.art }))),
    ];
    for (const item of list) {
      if (!item.art || item.art === 'place-mark.svg' || seen.has(item.art)) continue;
      seen.add(item.art);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'trip-builtin-icon-btn';
      btn.title = item.name;
      const img = document.createElement('img');
      img.src = assetUrl(item.art);
      img.alt = item.name;
      img.loading = 'lazy';
      btn.append(img);
      btn.onclick = () => {
        draftIcon = { art: item.art, dataUrl: null, label: item.name };
        customIconInput.value = '';
        syncDraftIconUI();
        builtinIconsBox.hidden = true;
      };
      builtinIconsBox.append(btn);
    }
  }

  customIconInput.onchange = async () => {
    const file = customIconInput.files?.[0];
    if (!file) return;
    errorEl.textContent = '';
    try {
      const dataUrl = await encodeStickerFile(file);
      draftIcon = { art: 'place-mark.svg', dataUrl, label: file.name };
      syncDraftIconUI();
      builtinIconsBox.hidden = true;
    } catch (error) {
      errorEl.textContent = error.message || '图片读取失败，请换一张 PNG/JPG/WebP';
    }
  };
  toggleBuiltinIconsBtn.onclick = () => {
    renderBuiltinIcons();
    builtinIconsBox.hidden = !builtinIconsBox.hidden;
  };
  resetIconBtn.onclick = () => {
    draftIcon = { art: 'place-mark.svg', dataUrl: null, label: '默认定位标' };
    customIconInput.value = '';
    syncDraftIconUI();
  };

  function allSelectablePlaces() {
    return [...allDestinations, ...pendingNewPlaces];
  }

  function findPlaceById(id) {
    return allSelectablePlaces().find(p => p.id === id);
  }

  async function refreshKnownFriends() {
    const names = new Set();
    for (const record of tripRecords) {
      for (const f of record.friends ?? []) names.add(f);
    }
    try {
      const journal = await readJournal();
      for (const entry of Object.values(journal ?? {})) {
        for (const p of entry.people ?? []) if (p.name) names.add(p.name);
      }
    } catch { /* ignore */ }
    knownFriends = [...names];
  }

  function renderSelectedStops() {
    selectedBox.replaceChildren();
    if (!selectedIds.length) {
      const empty = document.createElement('span');
      empty.className = 'trip-selected-empty';
      empty.textContent = '还没选地点，在下方搜索点选或添加新城市';
      selectedBox.append(empty);
      return;
    }
    selectedIds.forEach((id, idx) => {
      const place = findPlaceById(id);
      if (!place) return;
      const chip = document.createElement('span');
      chip.className = 'trip-stop-chip';
      const label = document.createElement('span');
      label.textContent = `${idx + 1}. ${placeLabel(place)}`;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.setAttribute('aria-label', '移除 ' + place.name);
      rm.onclick = () => {
        selectedIds = selectedIds.filter(item => item !== id);
        renderSelectedStops();
        renderPlaceList();
      };
      chip.append(label, rm);
      selectedBox.append(chip);
    });
  }

  function renderPlaceList() {
    const q = searchInput.value.trim().toLowerCase();
    const list = allSelectablePlaces().filter(p => {
      if (!q) return true;
      const hay = [p.name, p.region, p.id, ...(p.items ?? []).map(i => i.name)].join(' ').toLowerCase();
      return hay.includes(q);
    });
    // Put unvisited places first when browsing without search, or matching results cleanly
    list.sort((a, b) => {
      const aSel = selectedIds.includes(a.id) ? 0 : 1;
      const bSel = selectedIds.includes(b.id) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      const aVis = places[a.id] ? 1 : 0;
      const bVis = places[b.id] ? 1 : 0;
      return aVis - bVis;
    });
    placeListBox.replaceChildren();
    if (!list.length) {
      const hint = document.createElement('span');
      hint.className = 'trip-selected-empty';
      hint.style.padding = '4px 6px';
      hint.textContent = '没找到匹配地点，可点下方「+ 添加新城市」自建地点';
      placeListBox.append(hint);
      return;
    }
    for (const p of list.slice(0, 60)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'trip-place-option';
      const picked = selectedIds.includes(p.id);
      btn.setAttribute('aria-pressed', String(picked));
      const text = document.createElement('span');
      text.textContent = placeLabel(p);
      btn.append(text);
      if (places[p.id]) {
        const badge = document.createElement('span');
        badge.className = 'trip-place-badge';
        badge.textContent = '已点亮';
        btn.append(badge);
      } else if (pendingNewPlaces.some(n => n.id === p.id)) {
        const badge = document.createElement('span');
        badge.className = 'trip-place-badge';
        badge.textContent = '新城市';
        btn.append(badge);
      }
      btn.onclick = () => {
        if (selectedIds.includes(p.id)) {
          selectedIds = selectedIds.filter(id => id !== p.id);
        } else {
          selectedIds.push(p.id);
        }
        errorEl.textContent = '';
        renderSelectedStops();
        renderPlaceList();
      };
      placeListBox.append(btn);
    }
  }

  function renderFriendsPool() {
    friendsPool.replaceChildren();
    for (const name of knownFriends) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'trip-friend-chip';
      chip.setAttribute('aria-pressed', String(chosenFriends.has(name)));
      chip.textContent = name;
      chip.onclick = () => {
        if (chosenFriends.has(name)) chosenFriends.delete(name);
        else chosenFriends.add(name);
        chip.setAttribute('aria-pressed', String(chosenFriends.has(name)));
      };
      friendsPool.append(chip);
    }
  }

  async function openDialog(prefillPlace = null) {
    errorEl.textContent = '';
    pendingNewPlaces = [];
    selectedIds = prefillPlace ? [prefillPlace.id] : [];
    titleEl.textContent = prefillPlace ? `点亮「${placeLabel(prefillPlace)}」` : '新增旅途 / 点亮地点';
    const currentDate = new Date();
    yearInput.value = String(currentDate.getFullYear());
    monthSelect.value = String(currentDate.getMonth() + 1);
    searchInput.value = '';
    extraFriendsInput.value = '';
    customDetails.open = false;
    customName.value = '';
    customRegion.value = '';
    customLon.value = '';
    customLat.value = '';
    customIconInput.value = '';
    draftIcon = { art: 'place-mark.svg', dataUrl: null, label: '默认定位标' };
    builtinIconsBox.hidden = true;
    syncDraftIconUI();
    await refreshKnownFriends();
    chosenFriends = new Set(knownFriends);
    renderSelectedStops();
    renderPlaceList();
    renderFriendsPool();
    wishBar.hidden = true;
    if (!dialog.open) dialog.showModal();
  }

  // Pick coordinates directly on globe
  function endLocationPick(reopen = true) {
    pickBanner.hidden = true;
    homepage.setLocationPicker(null);
    if (reopen && !dialog.open) dialog.showModal();
  }
  pickGlobeBtn.onclick = () => {
    errorEl.textContent = '';
    dialog.close();
    pickBanner.hidden = false;
    homepage.setLocationPicker(coords => {
      if (!coords) return;
      customLon.value = String(coords[0]);
      customLat.value = String(coords[1]);
      customDetails.open = true;
      endLocationPick(true);
      customName.focus();
    });
  };
  pickCancelBtn.onclick = () => endLocationPick(true);

  addCustomBtn.onclick = () => {
    const name = customName.value.trim();
    const region = customRegion.value.trim();
    const lon = Number(customLon.value);
    const lat = Number(customLat.value);
    if (!name || !region) {
      errorEl.textContent = '请填写新城市的名称和国家/地区';
      return;
    }
    if (!customLon.value || !customLat.value || !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
      errorEl.textContent = '请填写有效经纬度，或点「在地球上点选位置」';
      return;
    }
    const existingIds = new Set(allSelectablePlaces().map(p => p.id));
    const tempId = makeUniqueSlug('place-' + Date.now().toString(36), existingIds);
    const customArt = draftIcon.dataUrl ? `custom-stickers/${tempId}.webp` : draftIcon.art;
    const newPlace = {
      id: tempId,
      tempId,
      name,
      region,
      coords: [Math.round(lon * 100) / 100, Math.round(lat * 100) / 100],
      art: customArt,
      artDataUrl: draftIcon.dataUrl,
      items: [{ id: tempId, name, art: customArt }],
    };
    pendingNewPlaces.push(newPlace);
    selectedIds.push(tempId);
    customName.value = '';
    customRegion.value = '';
    customLon.value = '';
    customLat.value = '';
    customIconInput.value = '';
    draftIcon = { art: 'place-mark.svg', dataUrl: null, label: '默认定位标' };
    builtinIconsBox.hidden = true;
    syncDraftIconUI();
    customDetails.open = false;
    errorEl.textContent = '';
    renderSelectedStops();
    renderPlaceList();
  };

  searchInput.oninput = renderPlaceList;
  addBtn.onclick = () => openDialog(null);
  closeBtn.onclick = () => dialog.close();
  cancelBtn.onclick = () => dialog.close();

  wishLightBtn.onclick = () => {
    if (activeWish) openDialog(activeWish);
  };
  wishCloseBtn.onclick = () => {
    activeWish = null;
    wishBar.hidden = true;
  };

  homepage.setWishPickHandler((wish, _item, fromLabel) => {
    activeWish = wish || null;
    if (!wish) {
      wishBar.hidden = true;
      return;
    }
    if (fromLabel) {
      openDialog(wish);
      return;
    }
    wishTitle.textContent = placeLabel(wish);
    wishBar.hidden = false;
  });

  form.onsubmit = async event => {
    event.preventDefault();
    errorEl.textContent = '';
    const year = Number(yearInput.value);
    const month = Number(monthSelect.value);
    if (!Number.isInteger(year) || year < 1 || year > 9999) {
      errorEl.textContent = '请输入有效年份';
      return;
    }
    if (!selectedIds.length) {
      errorEl.textContent = '请至少选择一个地点';
      return;
    }
    const extraNames = extraFriendsInput.value
      .split(/[,，、\s]+/)
      .map(s => s.trim())
      .filter(Boolean);
    const friends = [...new Set([...chosenFriends, ...extraNames])];
    const usedNewPlaces = pendingNewPlaces.filter(p => selectedIds.includes(p.id));

    submitBtn.disabled = true;
    submitBtn.textContent = '正在点亮…';
    try {
      let openKey;
      let firstPlaceName = '';
      if (portable) {
        const nextCatalog = structuredClone(catalogData);
        const nextRecords = structuredClone(tripRecords);
        const placeIds = new Set(nextCatalog.map(p => p.id));
        const idMap = new Map();
        for (const p of usedNewPlaces) {
          const id = makeUniqueSlug(p.id, placeIds);
          placeIds.add(id);
          idMap.set(p.id, id);
          let artPath = p.art || 'place-mark.svg';
          if (p.artDataUrl) {
            artPath = `custom-stickers/${id}.webp`;
            portable.assets[artPath] = p.artDataUrl;
            if (!portable.art.includes(artPath)) portable.art.push(artPath);
          }
          nextCatalog.push({
            name: p.name,
            coords: p.coords,
            items: [{ name: p.name, art: artPath }],
            region: p.region,
            id,
          });
        }
        const resolvedPlaces = [...new Set(selectedIds.map(id => idMap.get(id) ?? id))];
        const tripIds = new Set(nextRecords.map(t => t.id));
        const tripId = makeUniqueSlug(`trip-${year}-${String(month).padStart(2, '0')}-${resolvedPlaces[0]}`, tripIds);
        const trip = { id: tripId, year, month, places: resolvedPlaces };
        if (friends.length) trip.friends = friends;
        nextRecords.push(trip);
        applyCatalogAndTrips(nextCatalog, nextRecords);
        savePortableTrips(nextCatalog, nextRecords);
        openKey = tripId + '--' + resolvedPlaces[0];
        firstPlaceName = placeLabel(places[resolvedPlaces[0]]);
        dialog.close();
        onTripsUpdated(openKey);
        showNotice(`已点亮「${firstPlaceName}」，上传照片后记得点右下角「保存地图」`);
      } else {
        const response = await fetch(import.meta.env.BASE_URL + 'api/travel-trips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            year,
            month,
            places: selectedIds,
            friends,
            newPlaces: usedNewPlaces.map(p => ({
              tempId: p.id,
              name: p.name,
              region: p.region,
              coords: p.coords,
              itemName: p.name,
              art: p.art,
              artDataUrl: p.artDataUrl,
            })),
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || '保存失败，请确认本机开发服务正在运行');
        openKey = data.openKey;
        try { sessionStorage.setItem('travel-map.just-added', openKey); } catch { /* ignore */ }
        applyCatalogAndTrips(data.catalog, data.trips);
        firstPlaceName = placeLabel(places[data.trip.places[0]]);
        dialog.close();
        onTripsUpdated(openKey);
        showNotice(`已点亮「${firstPlaceName}」，点开相册里的 + 即可添加照片`);
      }
    } catch (error) {
      errorEl.textContent = error.message || '保存失败，请重试';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '✨ 点亮并保存';
    }
  };

  // Auto-open newly added stop after Vite dev reload
  try {
    const pendingKey = sessionStorage.getItem('travel-map.just-added');
    if (pendingKey) {
      sessionStorage.removeItem('travel-map.just-added');
      requestAnimationFrame(() => homepage.openAlbumKey?.(pendingKey));
    }
  } catch { /* ignore */ }

  // 5. Compact dialog for changing a lit destination's date
  const dateDialog = document.createElement('dialog');
  dateDialog.className = 'trip-dialog date-edit-dialog';
  dateDialog.setAttribute('aria-label', '更改地点点亮时间');
  dateDialog.innerHTML = `
    <form class="trip-form" method="dialog" novalidate>
      <div class="trip-head">
        <h2>更改点亮时间</h2>
        <button type="button" class="trip-close" aria-label="关闭">×</button>
      </div>
      <div class="trip-body">
        <p class="date-edit-target"></p>
        <div class="trip-date-row">
          <label>
            <span class="trip-section-label">年份</span>
            <input class="trip-input" name="editYear" type="number" min="1950" max="2100" required>
          </label>
          <label>
            <span class="trip-section-label">月份</span>
            <select class="trip-select" name="editMonth">${monthOptions}</select>
          </label>
        </div>
        <p class="trip-error" role="alert"></p>
      </div>
      <div class="trip-foot">
        <button type="button" class="trip-cancel-btn">取消</button>
        <button type="submit" class="trip-submit-btn">保存时间</button>
      </div>
    </form>
  `;
  main.append(dateDialog);

  const dateForm = dateDialog.querySelector('.trip-form');
  const dateTargetEl = dateDialog.querySelector('.date-edit-target');
  const dateYearInput = dateForm.elements.editYear;
  const dateMonthSelect = dateForm.elements.editMonth;
  const dateErrorEl = dateDialog.querySelector('.trip-error');
  const dateSubmitBtn = dateDialog.querySelector('.trip-submit-btn');
  dateDialog.querySelector('.trip-close').onclick = () => dateDialog.close();
  dateDialog.querySelector('.trip-cancel-btn').onclick = () => dateDialog.close();

  let editingDateCtx = null;
  replayAlbum?.onEditDate(({ record, placeId, key }) => {
    editingDateCtx = { record, placeId, key };
    dateErrorEl.textContent = '';
    const name = places[placeId] ? placeLabel(places[placeId]) : placeId;
    if (record.places.length > 1) {
      const names = record.places.map(id => places[id] ? placeLabel(places[id]) : id).join(' · ');
      dateTargetEl.textContent = `当前修改「${name}」（同属一趟旅途：${names}，将同步调整该趟旅途时间）`;
    } else {
      dateTargetEl.textContent = `修改「${name}」的点亮年月`;
    }
    dateYearInput.value = String(record.year);
    dateMonthSelect.value = String(record.month);
    if (!dateDialog.open) dateDialog.showModal();
  });

  dateForm.onsubmit = async event => {
    event.preventDefault();
    if (!editingDateCtx) return;
    dateErrorEl.textContent = '';
    const year = Number(dateYearInput.value);
    const month = Number(dateMonthSelect.value);
    if (!Number.isInteger(year) || year < 1 || year > 9999) {
      dateErrorEl.textContent = '请输入有效年份';
      return;
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      dateErrorEl.textContent = '请选择有效月份';
      return;
    }
    const { record, placeId, key } = editingDateCtx;
    const placeName = places[placeId] ? placeLabel(places[placeId]) : placeId;
    dateSubmitBtn.disabled = true;
    dateSubmitBtn.textContent = '正在保存…';
    try {
      if (portable) {
        const nextRecords = structuredClone(tripRecords);
        const target = nextRecords.find(t => t.id === record.id);
        if (!target) throw new Error('未找到对应的旅途记录');
        target.year = year;
        target.month = month;
        applyCatalogAndTrips(null, nextRecords);
        savePortableTrips(catalogData, nextRecords);
        dateDialog.close();
        onTripsUpdated(key);
        showNotice(`已将「${placeName}」点亮时间改为 ${year}年${month}月，记得点「保存地图」保存`);
      } else {
        const response = await fetch(import.meta.env.BASE_URL + 'api/travel-trips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'update-date', tripId: record.id, placeId, year, month }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || '时间更新失败');
        try { sessionStorage.setItem('travel-map.just-added', data.openKey || key); } catch { /* ignore */ }
        applyCatalogAndTrips(data.catalog, data.trips);
        dateDialog.close();
        onTripsUpdated(data.openKey || key);
        showNotice(`已将「${placeName}」点亮时间改为 ${year}年${month}月`);
      }
    } catch (error) {
      dateErrorEl.textContent = error.message || '时间更新失败，请重试';
    } finally {
      dateSubmitBtn.disabled = false;
      dateSubmitBtn.textContent = '保存时间';
    }
  };

  // 6. Confirm dialog for deleting a mistakenly lit destination
  const deleteDialog = document.createElement('dialog');
  deleteDialog.className = 'trip-dialog date-edit-dialog';
  deleteDialog.setAttribute('aria-label', '删除错误点亮的地点');
  deleteDialog.innerHTML = `
    <div class="trip-form">
      <div class="trip-head">
        <h2>取消点亮该地点？</h2>
        <button type="button" class="trip-close" aria-label="关闭">×</button>
      </div>
      <div class="trip-body">
        <p class="date-edit-target"></p>
        <p class="trip-error" role="alert"></p>
      </div>
      <div class="trip-foot">
        <button type="button" class="trip-cancel-btn">再想想</button>
        <button type="button" class="trip-danger-btn">确认删除</button>
      </div>
    </div>
  `;
  main.append(deleteDialog);
  const delTargetEl = deleteDialog.querySelector('.date-edit-target');
  const delErrorEl = deleteDialog.querySelector('.trip-error');
  const delConfirmBtn = deleteDialog.querySelector('.trip-danger-btn');
  deleteDialog.querySelector('.trip-close').onclick = () => deleteDialog.close();
  deleteDialog.querySelector('.trip-cancel-btn').onclick = () => deleteDialog.close();

  let deletingCtx = null;
  replayAlbum?.onDeletePlace(({ record, placeId, key }) => {
    deletingCtx = { record, placeId, key };
    delErrorEl.textContent = '';
    const name = places[placeId] ? placeLabel(places[placeId]) : placeId;
    delTargetEl.textContent = `确定移除「${name}」（${record.year}年${record.month}月）吗？该站点相册中的照片与评论将一并删除，地点会恢复为未点亮状态。`;
    if (!deleteDialog.open) deleteDialog.showModal();
  });

  delConfirmBtn.onclick = async () => {
    if (!deletingCtx) return;
    const { record, placeId, key } = deletingCtx;
    const name = places[placeId] ? placeLabel(places[placeId]) : placeId;
    delErrorEl.textContent = '';
    delConfirmBtn.disabled = true;
    delConfirmBtn.textContent = '正在删除…';
    try {
      if (portable) {
        const nextRecords = structuredClone(tripRecords);
        const idx = nextRecords.findIndex(t => t.id === record.id);
        if (idx >= 0) {
          nextRecords[idx].places = nextRecords[idx].places.filter(id => id !== placeId);
          if (!nextRecords[idx].places.length) nextRecords.splice(idx, 1);
        }
        const stillUsed = nextRecords.some(t => t.places.includes(placeId));
        let nextCatalog = structuredClone(catalogData);
        if (!stillUsed) {
          const placeObj = nextCatalog.find(p => p.id === placeId);
          const isCustom = placeObj && (placeObj.items ?? []).every(i =>
            i.art === 'place-mark.svg' || i.art?.startsWith('custom-stickers/')
          );
          if (isCustom) nextCatalog = nextCatalog.filter(p => p.id !== placeId);
        }
        const nextJournal = structuredClone(portable.journal ?? {});
        delete nextJournal[key];
        applyCatalogAndTrips(nextCatalog, nextRecords);
        replacePortableState({ catalog: nextCatalog, trips: nextRecords, journal: nextJournal });
        deleteDialog.close();
        replayAlbum?.hide();
        onTripsUpdated(null);
        showNotice(`已取消点亮「${name}」，记得点「同步上线」或「保存地图」保存`);
      } else {
        const response = await fetch(import.meta.env.BASE_URL + 'api/travel-trips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete-place', tripId: record.id, placeId }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || '删除失败');
        applyCatalogAndTrips(data.catalog, data.trips);
        deleteDialog.close();
        replayAlbum?.hide();
        onTripsUpdated(null);
        showNotice(`已取消点亮「${name}」`);
      }
    } catch (error) {
      delErrorEl.textContent = error.message || '删除失败，请重试';
    } finally {
      delConfirmBtn.disabled = false;
      delConfirmBtn.textContent = '确认删除';
    }
  };
}
