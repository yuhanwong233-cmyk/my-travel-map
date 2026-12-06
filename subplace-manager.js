import { albums, allDestinations, applyCatalogAndTrips, catalogData, extraStickers, placeLabel, places, tripRecords } from './places.js';
import { assetUrl, portable, replacePortableState } from './portable-map.js';

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function makeUniqueSlug(prefix, existing) {
  const base = prefix.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sub';
  if (!existing.has(base) && slugPattern.test(base)) return base;
  let n = 2;
  while (existing.has(base + '-' + n)) n++;
  return base + '-' + n;
}

// Real-world landmarks for popular cities so users can add geographically accurate sub-places in 1 tap
const LANDMARK_PRESETS = {
  sydney: [
    { name: '悉尼歌剧院', coords: [151.215, -33.857], art: 'wishes/sydney.webp' },
    { name: '邦迪海滩', coords: [151.274, -33.891], art: 'stickers/beach.webp' },
    { name: '达令港', coords: [151.199, -33.873], art: 'stickers/pier.webp' },
    { name: '圣玛丽大教堂', coords: [151.213, -33.871], art: 'stickers/church.webp' },
    { name: '维多利亚街区', coords: [151.207, -33.872], art: 'stickers/victorian-street.webp' },
    { name: '悉尼大学', coords: [151.187, -33.889], art: 'stickers/usyd.webp' },
    { name: '海港大桥', coords: [151.211, -33.852] },
    { name: '曼利海滩', coords: [151.289, -33.797], art: 'stickers/beach.webp' },
    { name: '塔龙加动物园', coords: [151.241, -33.843] },
    { name: '蓝山', coords: [150.312, -33.715] },
  ],
  giza: [
    { name: '胡夫金字塔', coords: [31.134, 29.979], art: 'wishes/giza.webp' },
    { name: '狮身人面像', coords: [31.138, 29.975] },
    { name: '大埃及博物馆', coords: [31.119, 29.994] },
    { name: '汗哈利利市场', coords: [31.262, 30.048] },
    { name: '萨卡拉阶梯金字塔', coords: [31.217, 29.871] },
  ],
  fuji: [
    { name: '河口湖', coords: [138.752, 35.517], art: 'wishes/fuji.webp' },
    { name: '新仓山浅间公园', coords: [138.801, 35.501] },
    { name: '忍野八海', coords: [138.833, 35.460] },
    { name: '山中湖', coords: [138.875, 35.412] },
    { name: '箱根大涌谷', coords: [139.021, 35.242] },
  ],
  nara: [
    { name: '奈良公园', coords: [135.843, 34.685], art: 'wishes/nara.webp' },
    { name: '东大寺', coords: [135.840, 34.689] },
    { name: '春日大社', coords: [135.848, 34.681] },
    { name: '若草山', coords: [135.854, 34.691] },
  ],
  paris: [
    { name: '埃菲尔铁塔', coords: [2.294, 48.858], art: 'wishes/paris.webp' },
    { name: '卢浮宫', coords: [2.337, 48.861] },
    { name: '凯旋门', coords: [2.295, 48.874] },
    { name: '圣母院', coords: [2.350, 48.853] },
    { name: '蒙马特高地', coords: [2.343, 48.887] },
  ],
};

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

export function mountSubPlaceManager({ homepage, replayAlbum, onSubPlaceChanged }) {
  const main = document.querySelector('main');

  // Wire clicking sub-place pill in album bubble to globe highlight & album switch
  replayAlbum?.onSelectSubPlace(subId => {
    homepage.setActiveSubPlace(subId);
  });

  // Top-left Level-1 city focus HUD (name, lit date, + sub-place, cancel lighting, back)
  const cityHud = document.createElement('aside');
  cityHud.className = 'city-focus-hud';
  cityHud.setAttribute('aria-label', '当前一级地点');
  cityHud.hidden = true;
  cityHud.innerHTML = `
    <div class="city-hud-bar">
      <button type="button" class="city-hud-back" aria-label="返回世界地图" title="返回世界地图">←</button>
      <strong class="city-hud-name"></strong>
      <button type="button" class="city-hud-date" title="更改点亮时间"></button>
      <button type="button" class="city-hud-icon" title="更换该一级地点图标">换图标</button>
      <button type="button" class="city-hud-add">+ 子地点</button>
      <button type="button" class="city-hud-del" title="取消点亮该地点">取消点亮</button>
    </div>
    <p class="city-hud-empty" hidden>点「+ 子地点」添加这里的二级打卡点</p>
  `;
  main.append(cityHud);

  const hudBackBtn = cityHud.querySelector('.city-hud-back');
  const hudNameEl = cityHud.querySelector('.city-hud-name');
  const hudDateBtn = cityHud.querySelector('.city-hud-date');
  const hudIconBtn = cityHud.querySelector('.city-hud-icon');
  const hudAddBtn = cityHud.querySelector('.city-hud-add');
  const hudDelBtn = cityHud.querySelector('.city-hud-del');
  const hudEmptyEl = cityHud.querySelector('.city-hud-empty');
  let activeCityFocus = null;

  hudBackBtn.onclick = () => homepage.exitCityFocus();

  function syncCityHud(focus) {
    activeCityFocus = focus;
    const partyEl = main.querySelector('.map-party');
    if (!focus) {
      cityHud.hidden = true;
      if (partyEl) partyEl.hidden = false;
      return;
    }
    const place = places[focus.placeId];
    const record = albums[focus.baseKey];
    if (!place) {
      cityHud.hidden = true;
      if (partyEl) partyEl.hidden = false;
      return;
    }
    if (partyEl) partyEl.hidden = true;
    cityHud.hidden = false;
    const writable = Boolean(import.meta.env.DEV || portable);
    hudNameEl.textContent = placeLabel(place);
    if (record) {
      hudDateBtn.hidden = false;
      hudDateBtn.textContent = writable ? `${record.year}年${record.month}月 ✎` : `${record.year}年${record.month}月`;
      hudDateBtn.disabled = !writable;
      hudDateBtn.onclick = writable ? () => replayAlbum?.triggerEditDate({ record, placeId: focus.placeId, key: focus.baseKey }) : null;
    } else {
      hudDateBtn.hidden = true;
    }
    hudIconBtn.hidden = !writable;
    hudIconBtn.onclick = writable ? () => replayAlbum?.triggerEditIcon({
      parentId: focus.placeId,
      subId: null,
      name: placeLabel(place),
      currentArt: place.items?.[0]?.art || 'place-mark.svg',
      openKey: focus.baseKey,
    }) : null;
    hudAddBtn.hidden = !writable;
    hudAddBtn.onclick = writable ? () => replayAlbum?.triggerAddSubPlace({ record, parentId: focus.placeId, baseKey: focus.baseKey }) : null;
    hudDelBtn.hidden = !writable || !record;
    hudDelBtn.onclick = (writable && record) ? () => replayAlbum?.triggerDeletePlace({ record, placeId: focus.placeId, key: focus.baseKey }) : null;
    hudEmptyEl.hidden = !writable || (place.subPlaces?.length ?? 0) > 0;
  }

  homepage.setCityFocusHandler(syncCityHud);

  // Coordinate-pick banner for sub-places
  const pickBanner = document.createElement('div');
  pickBanner.className = 'coord-pick-banner';
  pickBanner.hidden = true;
  pickBanner.innerHTML = `
    <span>点击地图上该子地点的位置（可先缩放或拖动）</span>
    <button type="button">返回表单</button>
  `;
  main.append(pickBanner);
  const pickCancelBtn = pickBanner.querySelector('button');

  // Add Sub-Place Dialog
  const addDialog = document.createElement('dialog');
  addDialog.className = 'trip-dialog subplace-dialog';
  addDialog.setAttribute('aria-label', '添加二级子地点');
  addDialog.innerHTML = `
    <form class="trip-form" method="dialog" novalidate>
      <div class="trip-head">
        <h2>添加二级子地点</h2>
        <button type="button" class="trip-close" aria-label="关闭">×</button>
      </div>
      <div class="trip-body">
        <p class="date-edit-target sub-parent-hint"></p>

        <div class="sub-presets-wrap" hidden>
          <span class="trip-section-label">⚡ 常见真实地标（一键填名称和坐标）</span>
          <div class="sub-presets-list"></div>
        </div>

        <label>
          <span class="trip-section-label">子地点名称</span>
          <input class="trip-input" name="subName" type="text" placeholder="如：邦迪海滩、蓝山、达令港…" required>
        </label>

        <div>
          <span class="trip-section-label">真实地理位置（经度 / 纬度，支持直接粘贴 Google Maps 坐标）</span>
          <div class="trip-custom-grid" style="margin-top:0">
            <input class="trip-input" name="subLon" type="number" step="0.001" min="-180" max="180" placeholder="经度（如 151.274）">
            <input class="trip-input" name="subLat" type="number" step="0.001" min="-90" max="90" placeholder="纬度（如 -33.891）">
          </div>
          <div class="trip-custom-actions">
            <button type="button" class="trip-sub-btn" data-action="pick-sub-globe">📍 在地图上点选位置</button>
          </div>
        </div>

        <div class="trip-custom-icon-box" style="margin-top:0">
          <div class="trip-icon-preview-row">
            <img class="trip-icon-preview" alt="子地点图标预览">
            <div class="trip-icon-controls">
              <span class="trip-icon-label">子地点图标：默认定位标</span>
              <div class="trip-icon-btns">
                <label class="trip-sub-btn trip-icon-upload">
                  <input type="file" name="subIconFile" accept="image/*">
                  <span>🖼️ 上传图标</span>
                </label>
                <button type="button" class="trip-sub-btn" data-action="toggle-sub-builtin">🎨 选内置贴纸</button>
                <button type="button" class="trip-sub-btn" data-action="reset-sub-icon" hidden>恢复默认</button>
              </div>
            </div>
          </div>
          <div class="trip-builtin-icons" hidden></div>
        </div>

        <p class="trip-error" role="alert"></p>
      </div>
      <div class="trip-foot">
        <button type="button" class="trip-cancel-btn">取消</button>
        <button type="submit" class="trip-submit-btn">添加子地点</button>
      </div>
    </form>
  `;
  main.append(addDialog);

  const form = addDialog.querySelector('.trip-form');
  const parentHint = addDialog.querySelector('.sub-parent-hint');
  const presetsWrap = addDialog.querySelector('.sub-presets-wrap');
  const presetsList = addDialog.querySelector('.sub-presets-list');
  const nameInput = form.elements.subName;
  const lonInput = form.elements.subLon;
  const latInput = form.elements.subLat;
  const iconInput = form.elements.subIconFile;
  const iconPreview = addDialog.querySelector('.trip-icon-preview');
  const iconLabel = addDialog.querySelector('.trip-icon-label');
  const toggleBuiltinBtn = addDialog.querySelector('[data-action="toggle-sub-builtin"]');
  const resetIconBtn = addDialog.querySelector('[data-action="reset-sub-icon"]');
  const builtinBox = addDialog.querySelector('.trip-builtin-icons');
  const pickBtn = addDialog.querySelector('[data-action="pick-sub-globe"]');
  const errorEl = addDialog.querySelector('.trip-error');
  const submitBtn = addDialog.querySelector('.trip-submit-btn');

  addDialog.querySelector('.trip-close').onclick = () => addDialog.close();
  addDialog.querySelector('.trip-cancel-btn').onclick = () => addDialog.close();

  let ctx = null;
  let draftIcon = { art: 'place-mark.svg', dataUrl: null, label: '默认定位标' };

  function syncIconUI() {
    iconPreview.src = draftIcon.dataUrl || assetUrl(draftIcon.art);
    iconLabel.textContent = '子地点图标：' + draftIcon.label;
    resetIconBtn.hidden = draftIcon.art === 'place-mark.svg' && !draftIcon.dataUrl;
  }

  function renderBuiltinIconsInto(box, onSelect) {
    if (box.childElementCount) return;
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
      btn.onclick = () => onSelect(item);
      box.append(btn);
    }
  }
  function renderBuiltinIcons() {
    renderBuiltinIconsInto(builtinBox, item => {
      draftIcon = { art: item.art, dataUrl: null, label: item.name };
      iconInput.value = '';
      syncIconUI();
      builtinBox.hidden = true;
    });
  }

  iconInput.onchange = async () => {
    const file = iconInput.files?.[0];
    if (!file) return;
    errorEl.textContent = '';
    try {
      const dataUrl = await encodeStickerFile(file);
      draftIcon = { art: 'place-mark.svg', dataUrl, label: file.name };
      syncIconUI();
      builtinBox.hidden = true;
    } catch (error) {
      errorEl.textContent = error.message || '图片读取失败';
    }
  };
  toggleBuiltinBtn.onclick = () => {
    renderBuiltinIcons();
    builtinBox.hidden = !builtinBox.hidden;
  };
  resetIconBtn.onclick = () => {
    draftIcon = { art: 'place-mark.svg', dataUrl: null, label: '默认定位标' };
    iconInput.value = '';
    syncIconUI();
  };

  // Smart paste: pasting "lat, lon" from Google Maps into either box fills both!
  function handleCoordPaste(e) {
    const text = e.clipboardData?.getData('text') || '';
    const m = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return;
    const a = Number(m[1]), b = Number(m[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return;
    e.preventDefault();
    // Google Maps copies "lat, lon"; if |a|<=90 and parent's lat is closer to a than b, treat as lat, lon
    const parent = ctx ? places[ctx.parentId] : null;
    const isLatLon = parent
      ? Math.abs(a - parent.coords[1]) + Math.abs(b - parent.coords[0]) < Math.abs(a - parent.coords[0]) + Math.abs(b - parent.coords[1])
      : Math.abs(a) <= 90 && Math.abs(b) > 90;
    lonInput.value = String(Math.round((isLatLon ? b : a) * 1000) / 1000);
    latInput.value = String(Math.round((isLatLon ? a : b) * 1000) / 1000);
  }
  lonInput.addEventListener('paste', handleCoordPaste);
  latInput.addEventListener('paste', handleCoordPaste);

  function endPick(reopen = true) {
    pickBanner.hidden = true;
    homepage.setLocationPicker(null);
    if (reopen && !addDialog.open) addDialog.showModal();
  }
  pickBtn.onclick = () => {
    errorEl.textContent = '';
    addDialog.close();
    if (ctx) homepage.focusSubPlaceArea(ctx.parentId);
    pickBanner.hidden = false;
    homepage.setLocationPicker(coords => {
      if (!coords) return;
      lonInput.value = String(coords[0]);
      latInput.value = String(coords[1]);
      endPick(true);
      nameInput.focus();
    });
  };
  pickCancelBtn.onclick = () => endPick(true);

  replayAlbum?.onAddSubPlace(({ record, parentId, baseKey }) => {
    ctx = { record, parentId, baseKey };
    const parent = places[parentId];
    errorEl.textContent = '';
    parentHint.textContent = `在「${placeLabel(parent)}」下添加二级子地点，选中该城市时将在地图上按真实方位展开。`;
    nameInput.value = '';
    lonInput.value = String(parent.coords[0]);
    latInput.value = String(parent.coords[1]);
    iconInput.value = '';
    draftIcon = { art: 'place-mark.svg', dataUrl: null, label: '默认定位标' };
    builtinBox.hidden = true;
    syncIconUI();

    const presets = LANDMARK_PRESETS[parentId] ?? [];
    const existingNames = new Set((parent.subPlaces ?? []).map(s => s.name));
    presetsWrap.hidden = !presets.length;
    presetsList.replaceChildren(...presets.map(item => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'trip-place-option';
      btn.disabled = existingNames.has(item.name);
      btn.textContent = item.name + (existingNames.has(item.name) ? ' ✓' : '');
      btn.onclick = () => {
        nameInput.value = item.name;
        lonInput.value = String(item.coords[0]);
        latInput.value = String(item.coords[1]);
        if (item.art) {
          draftIcon = { art: item.art, dataUrl: null, label: item.name };
          syncIconUI();
        }
        errorEl.textContent = '';
      };
      return btn;
    }));

    if (!addDialog.open) addDialog.showModal();
  });

  form.onsubmit = async event => {
    event.preventDefault();
    if (!ctx) return;
    errorEl.textContent = '';
    const name = nameInput.value.trim();
    const lon = Number(lonInput.value);
    const lat = Number(latInput.value);
    if (!name) { errorEl.textContent = '请填写子地点名称'; return; }
    if (!lonInput.value || !latInput.value || !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
      errorEl.textContent = '请填写有效经纬度，或点「在地图上点选位置」';
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = '正在添加…';
    try {
      const { parentId, baseKey } = ctx;
      if (portable) {
        const nextCatalog = structuredClone(catalogData);
        const parent = nextCatalog.find(p => p.id === parentId);
        if (!parent) throw new Error('未找到对应的父地点');
        parent.subPlaces ??= [];
        const subId = makeUniqueSlug('sub-' + Date.now().toString(36), new Set(parent.subPlaces.map(s => s.id)));
        let artPath = draftIcon.art || 'place-mark.svg';
        if (draftIcon.dataUrl) {
          artPath = `custom-stickers/${parentId}-${subId}.webp`;
          portable.assets[artPath] = draftIcon.dataUrl;
          if (!portable.art.includes(artPath)) portable.art.push(artPath);
        }
        const sub = { id: subId, name, coords: [Math.round(lon * 1000) / 1000, Math.round(lat * 1000) / 1000], art: artPath };
        parent.subPlaces.push(sub);
        applyCatalogAndTrips(nextCatalog, tripRecords);
        replacePortableState({ catalog: nextCatalog });
        addDialog.close();
        onSubPlaceChanged(`${baseKey}--${subId}`);
        showNotice(`已添加子地点「${name}」，记得点保存图标同步上线`);
      } else {
        const response = await fetch(import.meta.env.BASE_URL + 'api/travel-trips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'add-subplace',
            parentId,
            name,
            coords: [lon, lat],
            art: draftIcon.art,
            artDataUrl: draftIcon.dataUrl,
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || '添加子地点失败');
        const openKey = `${baseKey}--${data.subPlace.id}`;
        try { sessionStorage.setItem('travel-map.just-added', openKey); } catch { /* ignore */ }
        applyCatalogAndTrips(data.catalog, data.trips);
        addDialog.close();
        onSubPlaceChanged(openKey);
        showNotice(`已添加子地点「${name}」`);
      }
    } catch (error) {
      errorEl.textContent = error.message || '添加失败，请重试';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '添加子地点';
    }
  };

  // Delete Sub-Place Confirm Dialog
  const delDialog = document.createElement('dialog');
  delDialog.className = 'trip-dialog date-edit-dialog';
  delDialog.setAttribute('aria-label', '删除子地点');
  delDialog.innerHTML = `
    <div class="trip-form">
      <div class="trip-head">
        <h2>删除二级子地点？</h2>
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
  main.append(delDialog);
  const delHint = delDialog.querySelector('.date-edit-target');
  const delErr = delDialog.querySelector('.trip-error');
  const delBtn = delDialog.querySelector('.trip-danger-btn');
  delDialog.querySelector('.trip-close').onclick = () => delDialog.close();
  delDialog.querySelector('.trip-cancel-btn').onclick = () => delDialog.close();

  let delCtx = null;
  replayAlbum?.onDeleteSubPlace(({ record, parentId, subPlace, key }) => {
    delCtx = { record, parentId, subPlace, key };
    delErr.textContent = '';
    delHint.textContent = `确定删除子地点「${subPlace.name}」吗？该子地点下的照片和评论将一并移除。`;
    if (!delDialog.open) delDialog.showModal();
  });

  delBtn.onclick = async () => {
    if (!delCtx) return;
    const { record, parentId, subPlace } = delCtx;
    const baseKey = `${record.id}--${parentId}`;
    delBtn.disabled = true;
    delBtn.textContent = '正在删除…';
    try {
      if (portable) {
        const nextCatalog = structuredClone(catalogData);
        const parent = nextCatalog.find(p => p.id === parentId);
        if (parent) parent.subPlaces = (parent.subPlaces ?? []).filter(s => s.id !== subPlace.id);
        const nextJournal = structuredClone(portable.journal ?? {});
        const suffix = `--${parentId}--${subPlace.id}`;
        for (const k of Object.keys(nextJournal)) if (k.endsWith(suffix)) delete nextJournal[k];
        applyCatalogAndTrips(nextCatalog, tripRecords);
        replacePortableState({ catalog: nextCatalog, journal: nextJournal });
        delDialog.close();
        onSubPlaceChanged(baseKey);
        showNotice(`已删除子地点「${subPlace.name}」`);
      } else {
        const response = await fetch(import.meta.env.BASE_URL + 'api/travel-trips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete-subplace', parentId, subId: subPlace.id }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || '删除失败');
        try { sessionStorage.setItem('travel-map.just-added', baseKey); } catch { /* ignore */ }
        applyCatalogAndTrips(data.catalog, data.trips);
        delDialog.close();
        onSubPlaceChanged(baseKey);
        showNotice(`已删除子地点「${subPlace.name}」`);
      }
    } catch (error) {
      delErr.textContent = error.message || '删除失败';
    } finally {
      delBtn.disabled = false;
      delBtn.textContent = '确认删除';
    }
  };

  // Edit Icon Dialog (supports modifying ANY Level-1 destination OR Level-2 sub-place icon!)
  const iconDialog = document.createElement('dialog');
  iconDialog.className = 'trip-dialog subplace-dialog';
  iconDialog.setAttribute('aria-label', '修改地点图标');
  iconDialog.innerHTML = `
    <form class="trip-form" method="dialog" novalidate>
      <div class="trip-head">
        <h2>修改地点图标</h2>
        <button type="button" class="trip-close" aria-label="关闭">×</button>
      </div>
      <div class="trip-body">
        <p class="date-edit-target edit-icon-target"></p>
        <div class="trip-custom-icon-box" style="margin-top:0">
          <div class="trip-icon-preview-row">
            <img class="trip-icon-preview edit-icon-preview" alt="当前图标预览">
            <div class="trip-icon-controls">
              <span class="trip-icon-label edit-icon-label">当前图标</span>
              <div class="trip-icon-btns">
                <label class="trip-sub-btn primary trip-icon-upload">
                  <input type="file" name="editIconFile" accept="image/*">
                  <span>🖼️ 上传自定义图标</span>
                </label>
                <button type="button" class="trip-sub-btn" data-action="edit-reset-icon">默认定位标</button>
              </div>
            </div>
          </div>
          <div class="trip-builtin-icons edit-builtin-icons"></div>
        </div>
        <p class="trip-error" role="alert"></p>
      </div>
      <div class="trip-foot">
        <button type="button" class="trip-cancel-btn">取消</button>
        <button type="submit" class="trip-submit-btn">保存图标</button>
      </div>
    </form>
  `;
  main.append(iconDialog);

  const editIconForm = iconDialog.querySelector('.trip-form');
  const editIconTarget = iconDialog.querySelector('.edit-icon-target');
  const editIconPreview = iconDialog.querySelector('.edit-icon-preview');
  const editIconLabel = iconDialog.querySelector('.edit-icon-label');
  const editIconInput = editIconForm.elements.editIconFile;
  const editResetBtn = iconDialog.querySelector('[data-action="edit-reset-icon"]');
  const editBuiltinBox = iconDialog.querySelector('.edit-builtin-icons');
  const editIconErr = iconDialog.querySelector('.trip-error');
  const editIconSubmit = iconDialog.querySelector('.trip-submit-btn');

  iconDialog.querySelector('.trip-close').onclick = () => iconDialog.close();
  iconDialog.querySelector('.trip-cancel-btn').onclick = () => iconDialog.close();

  let editIconCtx = null;
  let editDraft = { art: 'place-mark.svg', dataUrl: null, label: '当前图标' };

  function syncEditIconUI() {
    editIconPreview.src = editDraft.dataUrl || assetUrl(editDraft.art || 'place-mark.svg');
    editIconLabel.textContent = '已选图标：' + editDraft.label;
  }

  editIconInput.onchange = async () => {
    const file = editIconInput.files?.[0];
    if (!file) return;
    editIconErr.textContent = '';
    try {
      const dataUrl = await encodeStickerFile(file);
      editDraft = { art: 'place-mark.svg', dataUrl, label: file.name };
      syncEditIconUI();
    } catch (error) {
      editIconErr.textContent = error.message || '图片读取失败';
    }
  };
  editResetBtn.onclick = () => {
    editIconInput.value = '';
    editDraft = { art: 'place-mark.svg', dataUrl: null, label: '默认定位标' };
    syncEditIconUI();
  };

  replayAlbum?.onEditIcon(({ parentId, subId, name, currentArt, openKey }) => {
    editIconCtx = { parentId, subId, name, openKey };
    editIconErr.textContent = '';
    editIconInput.value = '';
    editIconTarget.textContent = `为「${name}」更换内置贴纸或上传新图标`;
    editDraft = { art: currentArt || 'place-mark.svg', dataUrl: null, label: '当前图标' };
    syncEditIconUI();
    renderBuiltinIconsInto(editBuiltinBox, item => {
      editIconInput.value = '';
      editDraft = { art: item.art, dataUrl: null, label: item.name };
      syncEditIconUI();
    });
    if (!iconDialog.open) iconDialog.showModal();
  });

  editIconForm.onsubmit = async event => {
    event.preventDefault();
    if (!editIconCtx) return;
    const { parentId, subId, name, openKey } = editIconCtx;
    editIconErr.textContent = '';
    editIconSubmit.disabled = true;
    editIconSubmit.textContent = '正在保存…';
    try {
      if (portable) {
        const nextCatalog = structuredClone(catalogData);
        const parent = nextCatalog.find(p => p.id === parentId);
        if (!parent) throw new Error('未找到对应的地点');
        let artPath = editDraft.art || 'place-mark.svg';
        if (editDraft.dataUrl) {
          const stamp = Date.now().toString(36);
          artPath = `custom-stickers/${parentId}${subId ? '-' + subId : ''}-${stamp}.webp`;
          portable.assets[artPath] = editDraft.dataUrl;
          if (!portable.art.includes(artPath)) portable.art.push(artPath);
        }
        if (subId) {
          const sub = (parent.subPlaces ?? []).find(s => s.id === subId);
          if (!sub) throw new Error('未找到对应的子地点');
          sub.art = artPath;
        } else {
          parent.items = parent.items?.length ? parent.items : [{ name: parent.name, art: artPath }];
          parent.items[0].art = artPath;
        }
        applyCatalogAndTrips(nextCatalog, tripRecords);
        replacePortableState({ catalog: nextCatalog });
        iconDialog.close();
        onSubPlaceChanged(openKey);
        showNotice(`已更新「${name}」的图标，记得点保存图标同步上线`);
      } else {
        const response = await fetch(import.meta.env.BASE_URL + 'api/travel-trips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update-icon',
            parentId,
            subId,
            art: editDraft.art,
            artDataUrl: editDraft.dataUrl,
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || '更新图标失败');
        try { sessionStorage.setItem('travel-map.just-added', openKey); } catch { /* ignore */ }
        applyCatalogAndTrips(data.catalog, data.trips);
        iconDialog.close();
        onSubPlaceChanged(openKey);
        showNotice(`已更新「${name}」的图标`);
      }
    } catch (error) {
      editIconErr.textContent = error.message || '保存失败，请重试';
    } finally {
      editIconSubmit.disabled = false;
      editIconSubmit.textContent = '保存图标';
    }
  };
}
