import { applyMemberAvatars, memberAvatars } from './journal-data.js';
import { albums, tripRecords } from './places.js';
import { assetUrl, portable, readJournal, savePortableSetting } from './portable-map.js';
import { avatar } from './travel-gallery.js';

async function encodeSquareAvatar(file, edge = 192) {
  if (!file?.size) throw new Error('请选择图片文件');
  const bitmap = await createImageBitmap(file);
  try {
    const size = Math.min(bitmap.width, bitmap.height);
    const sx = (bitmap.width - size) / 2;
    const sy = (bitmap.height - size) / 2;
    const canvas = document.createElement('canvas');
    canvas.width = edge;
    canvas.height = edge;
    canvas.getContext('2d').drawImage(bitmap, sx, sy, size, size, 0, 0, edge, edge);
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
  }, 5000);
}

export function mountAvatarManager() {
  const main = document.querySelector('main');
  const dialog = document.createElement('dialog');
  dialog.className = 'trip-dialog avatar-dialog';
  dialog.setAttribute('aria-label', '定制成员头像');
  dialog.innerHTML = `
    <div class="trip-form">
      <div class="trip-head">
        <h2>定制成员头像</h2>
        <button type="button" class="trip-close" aria-label="关闭">×</button>
      </div>
      <div class="trip-body">
        <p class="sync-intro">为每位成员上传专属头像（自动居中裁切为圆形头像），设置后将同步显示在地图左上角、所有相册与留言气泡中。</p>
        <div class="avatar-member-list"></div>
        <p class="trip-error" role="alert"></p>
      </div>
      <div class="trip-foot">
        <button type="button" class="trip-cancel-btn">完成</button>
      </div>
    </div>
  `;
  main.append(dialog);

  const listEl = dialog.querySelector('.avatar-member-list');
  const errorEl = dialog.querySelector('.trip-error');
  dialog.querySelector('.trip-close').onclick = () => dialog.close();
  dialog.querySelector('.trip-cancel-btn').onclick = () => dialog.close();

  async function collectMemberNames() {
    const names = new Set();
    for (const record of tripRecords) {
      for (const f of record.friends ?? []) names.add(f);
    }
    try {
      const journal = await readJournal();
      for (const key of Object.keys(albums)) {
        for (const p of journal[key]?.people ?? []) if (p.name) names.add(p.name);
      }
    } catch { /* ignore */ }
    for (const name of Object.keys(memberAvatars)) names.add(name);
    return [...names];
  }

  async function saveAvatarFor(name, dataUrl) {
    errorEl.textContent = '';
    if (portable) {
      const next = { ...memberAvatars };
      if (dataUrl) {
        const key = 'avatars/member-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6) + '.webp';
        portable.assets[key] = dataUrl;
        if (!portable.art.includes(key)) portable.art.push(key);
        next[name] = key;
      } else {
        delete next[name];
      }
      applyMemberAvatars(next);
      savePortableSetting('memberAvatars', next);
      window.dispatchEvent(new Event('travel-avatars-updated'));
      window.dispatchEvent(new Event('travel-trips-updated'));
      showNotice(dataUrl ? `已更新「${name}」的定制头像，记得点「同步上线」或「保存地图」` : `已恢复「${name}」的默认头像`);
    } else {
      const response = await fetch(import.meta.env.BASE_URL + 'api/travel-avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, dataUrl }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '头像保存失败');
      applyMemberAvatars(data.memberAvatars);
      window.dispatchEvent(new Event('travel-avatars-updated'));
      window.dispatchEvent(new Event('travel-trips-updated'));
      showNotice(dataUrl ? `已更新「${name}」的定制头像` : `已恢复「${name}」的默认头像`);
    }
  }

  async function renderList() {
    errorEl.textContent = '';
    const names = await collectMemberNames();
    listEl.replaceChildren();
    if (!names.length) {
      const empty = document.createElement('p');
      empty.className = 'sync-sub';
      empty.textContent = '还没有旅途成员，新增旅途并填写同行者后即可在这里定制头像。';
      listEl.append(empty);
      return;
    }
    for (const name of names) {
      const row = document.createElement('div');
      row.className = 'avatar-member-row';
      const person = { id: name, name, avatar: memberAvatars[name] || '' };
      const face = avatar(person);
      const label = document.createElement('strong');
      label.className = 'avatar-member-name';
      label.textContent = name;

      const actions = document.createElement('div');
      actions.className = 'avatar-member-actions';

      const uploadLabel = document.createElement('label');
      uploadLabel.className = 'trip-sub-btn primary trip-icon-upload';
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      const span = document.createElement('span');
      span.textContent = person.avatar ? '更换头像' : '上传头像';
      uploadLabel.append(input, span);

      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        uploadLabel.style.opacity = '.6';
        try {
          const dataUrl = await encodeSquareAvatar(file);
          await saveAvatarFor(name, dataUrl);
          await renderList();
        } catch (error) {
          errorEl.textContent = error.message || '头像上传失败';
        } finally {
          uploadLabel.style.opacity = '';
          input.value = '';
        }
      };

      actions.append(uploadLabel);
      if (person.avatar) {
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'trip-sub-btn';
        resetBtn.textContent = '恢复默认';
        resetBtn.onclick = async () => {
          resetBtn.disabled = true;
          try {
            await saveAvatarFor(name, null);
            await renderList();
          } catch (error) {
            errorEl.textContent = error.message || '操作失败';
            resetBtn.disabled = false;
          }
        };
        actions.append(resetBtn);
      }

      row.append(face, label, actions);
      listEl.append(row);
    }
  }

  window.addEventListener('travel-open-avatar-manager', async () => {
    await renderList();
    if (!dialog.open) dialog.showModal();
  });

  // Expose quick single-member upload helper for album friend roster
  return {
    open: async () => {
      await renderList();
      if (!dialog.open) dialog.showModal();
    },
  };
}
