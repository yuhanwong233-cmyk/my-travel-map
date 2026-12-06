import { applyCatalogAndTrips, catalogData, tripRecords } from './places.js';
import { memberAvatars } from './journal-data.js';
import { exportDataPack, portable, replacePortableState } from './portable-map.js';
import { extractStateFromText, mergeTravelState, summarizeState } from './state-sync.js';

function showNotice(text) {
  const notice = document.querySelector('#export-notice');
  if (!notice) return;
  notice.textContent = text;
  clearTimeout(notice._tripTimer);
  notice._tripTimer = setTimeout(() => {
    if (notice.textContent === text) notice.textContent = '';
  }, 6500);
}

export function mountDataSync({ onStateImported }) {
  const main = document.querySelector('main');
  const exportBtn = document.querySelector('#map-export');

  // Place "数据迁移" inside the folded "⋯ 更多" menu alongside "隐藏未点亮" & "保存地图"
  const moreMenu = main.querySelector('.map-more-menu');
  const syncBtn = document.createElement('button');
  syncBtn.id = 'map-data-sync';
  syncBtn.type = 'button';
  syncBtn.setAttribute('role', 'menuitem');
  syncBtn.textContent = '📦 数据迁移';
  if (moreMenu) {
    exportBtn.before(syncBtn);
  } else {
    exportBtn.before(syncBtn);
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'trip-dialog data-sync-dialog';
  dialog.setAttribute('aria-label', '数据备份与版本升级迁移');
  dialog.innerHTML = `
    <div class="trip-form">
      <div class="trip-head">
        <h2>数据备份与版本迁移</h2>
        <button type="button" class="trip-close" aria-label="关闭">×</button>
      </div>
      <div class="trip-body">
        <p class="sync-intro">以后升级新版地图功能或跨电脑同步时，可直接把旧版「旅行地图.html」或独立「.json」数据包里的全部照片、留言、旅途和自定义城市无损迁入，不会覆盖丢数据。</p>

        <section class="sync-card">
          <h3>📥 从旧版地图 / 数据包迁入</h3>
          <label class="sync-file-pick">
            <input type="file" accept=".html,.htm,.json,text/html,application/json">
            <span>选择旧版「旅行地图.html」或「数据包.json」</span>
          </label>
          <div class="sync-summary" hidden></div>
          <div class="sync-modes" hidden>
            <label class="sync-radio">
              <input type="radio" name="syncMode" value="merge" checked>
              <span><strong>智能合并（推荐）</strong>：保留两边所有不重复的旅途、照片和留言，并沿用新版功能与贴纸</span>
            </label>
            <label class="sync-radio">
              <input type="radio" name="syncMode" value="replace">
              <span><strong>覆盖用户数据</strong>：用选中的文件替换当前旅途与相册，仅保留新版界面与功能</span>
            </label>
          </div>
          <p class="trip-error" role="alert"></p>
          <div class="sync-card-actions">
            <button type="button" class="trip-submit-btn" data-action="apply-import" disabled>确认无损迁入</button>
          </div>
        </section>

        <section class="sync-card">
          <h3>📦 单独备份纯数据包</h3>
          <p class="sync-sub">把当前全部行程、自定义地点、照片、评论和同行者导出成独立 <code>.json</code> 文件（与网页代码解耦，方便长期备份或跨设备同步）。</p>
          <div class="sync-card-actions">
            <button type="button" class="trip-sub-btn primary" data-action="export-pack">导出纯数据包 (.json)</button>
          </div>
        </section>
      </div>
      <div class="trip-foot">
        <button type="button" class="trip-cancel-btn">关闭</button>
      </div>
    </div>
  `;
  main.append(dialog);

  const closeBtn = dialog.querySelector('.trip-close');
  const cancelBtn = dialog.querySelector('.trip-cancel-btn');
  const fileInput = dialog.querySelector('input[type="file"]');
  const fileLabelSpan = dialog.querySelector('.sync-file-pick span');
  const summaryBox = dialog.querySelector('.sync-summary');
  const modesBox = dialog.querySelector('.sync-modes');
  const errorEl = dialog.querySelector('.trip-error');
  const applyBtn = dialog.querySelector('[data-action="apply-import"]');
  const exportPackBtn = dialog.querySelector('[data-action="export-pack"]');

  let parsedIncoming = null;

  function resetDialog() {
    parsedIncoming = null;
    fileInput.value = '';
    fileLabelSpan.textContent = '选择旧版「旅行地图.html」或「数据包.json」';
    summaryBox.hidden = true;
    summaryBox.textContent = '';
    modesBox.hidden = true;
    errorEl.textContent = '';
    applyBtn.disabled = true;
    applyBtn.textContent = '确认无损迁入';
  }

  syncBtn.onclick = () => {
    resetDialog();
    if (!dialog.open) dialog.showModal();
  };
  closeBtn.onclick = () => dialog.close();
  cancelBtn.onclick = () => dialog.close();

  fileInput.onchange = async () => {
    errorEl.textContent = '';
    parsedIncoming = null;
    applyBtn.disabled = true;
    summaryBox.hidden = true;
    modesBox.hidden = true;
    const file = fileInput.files?.[0];
    if (!file) return;
    fileLabelSpan.textContent = '正在解析 ' + file.name + '…';
    try {
      const text = await file.text();
      const state = extractStateFromText(text, file.name);
      const stats = summarizeState(state, catalogData);
      parsedIncoming = state;
      fileLabelSpan.textContent = '已选择：' + file.name;
      summaryBox.textContent = `解析成功（v${state.schemaVersion}）：${stats.tripCount} 趟旅途 · ${stats.photoCount} 张照片 · ${stats.commentCount} 条留言 · ${stats.peopleCount} 位同行者`
        + (stats.customPlaceCount ? ` · ${stats.customPlaceCount} 个自定义城市` : '');
      summaryBox.hidden = false;
      modesBox.hidden = false;
      applyBtn.disabled = false;
    } catch (error) {
      fileLabelSpan.textContent = '选择旧版「旅行地图.html」或「数据包.json」';
      errorEl.textContent = error.message || '无法解析该文件';
    }
  };

  applyBtn.onclick = async () => {
    if (!parsedIncoming) return;
    const mode = dialog.querySelector('input[name="syncMode"]:checked')?.value || 'merge';
    applyBtn.disabled = true;
    applyBtn.textContent = '正在迁入…';
    errorEl.textContent = '';
    try {
      if (portable) {
        const current = {
          catalog: portable.catalog ?? catalogData,
          trips: portable.trips ?? tripRecords,
          journal: portable.journal ?? {},
          memberAvatars: portable.memberAvatars ?? memberAvatars,
          assets: portable.assets ?? {},
          art: portable.art ?? [],
          layout: portable.layout,
          style: portable.style,
        };
        const merged = mergeTravelState(current, parsedIncoming, mode);
        applyCatalogAndTrips(merged.catalog, merged.trips);
        replacePortableState(merged);
        dialog.close();
        onStateImported(merged);
        showNotice('数据已无损迁入！点右下角「保存地图」即可保存为最新完整文件');
      } else {
        const response = await fetch(import.meta.env.BASE_URL + 'api/travel-import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, state: parsedIncoming }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || '导入失败，请确认本机开发服务正在运行');
        applyCatalogAndTrips(data.catalog, data.trips);
        dialog.close();
        onStateImported(data);
        showNotice('已无损同步到本地项目，所有照片与行程已保留');
      }
    } catch (error) {
      errorEl.textContent = error.message || '迁入失败，请重试';
      applyBtn.disabled = false;
      applyBtn.textContent = '确认无损迁入';
    }
  };

  exportPackBtn.onclick = async () => {
    exportPackBtn.disabled = true;
    exportPackBtn.textContent = '正在打包数据…';
    try {
      if (portable) {
        // Export user data + only user-referenced assets (photos/avatars/custom stickers) to keep JSON tidy
        const usedPaths = new Set();
        const customArt = [];
        for (const place of portable.catalog ?? catalogData) {
          for (const item of place.items ?? []) {
            if (item.art?.startsWith('custom-stickers/')) {
              usedPaths.add(item.art);
              customArt.push(item.art);
            }
          }
          for (const sub of place.subPlaces ?? []) {
            if (sub.art?.startsWith('custom-stickers/')) {
              usedPaths.add(sub.art);
              customArt.push(sub.art);
            }
          }
        }
        for (const entry of Object.values(portable.journal ?? {})) {
          for (const p of entry.photos ?? []) {
            if (p.file && !p.file.startsWith('data:')) usedPaths.add(p.file);
            if (p.preview && !p.preview.startsWith('data:')) usedPaths.add(p.preview);
          }
          for (const person of entry.people ?? []) {
            if (person.avatar && !person.avatar.startsWith('data:')) usedPaths.add(person.avatar);
          }
        }
        const currentAvatars = portable.memberAvatars ?? memberAvatars;
        for (const av of Object.values(currentAvatars)) {
          if (typeof av === 'string' && !av.startsWith('data:')) {
            usedPaths.add(av);
            customArt.push(av);
          }
        }
        const slimAssets = {};
        for (const path of usedPaths) {
          if (portable.assets?.[path]) slimAssets[path] = portable.assets[path];
        }
        exportDataPack({
          catalog: portable.catalog ?? catalogData,
          trips: portable.trips ?? tripRecords,
          journal: portable.journal ?? {},
          memberAvatars: currentAvatars,
          assets: slimAssets,
          art: customArt,
          layout: portable.layout,
          style: portable.style,
        });
      } else {
        const response = await fetch(import.meta.env.BASE_URL + 'api/travel-datapack', { cache: 'no-store' });
        const pack = await response.json();
        if (!response.ok) throw new Error(pack.error || '导出失败');
        exportDataPack(pack);
      }
      showNotice('已导出纯数据包 (.json)，以后升级新版本可直接导入恢复');
    } catch (error) {
      errorEl.textContent = error.message || '导出数据包失败';
    } finally {
      exportPackBtn.disabled = false;
      exportPackBtn.textContent = '导出纯数据包 (.json)';
    }
  };
}
