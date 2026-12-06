import { groups, readStyle, styleDraftKey } from './style-data.js';
import { expanded, expandedPath, detailHeight } from './bubble-photos.js';

export function mountGlobeEditor(panel, style, defaults, redraw) {
  panel.innerHTML = `
      <div class="groups" role="group" aria-label="参数分组"></div>
      <div class="controls"></div>
      <footer><button data-action="export">导出 JSON</button><button data-action="import">导入</button><button data-action="reset">恢复默认</button>
      <input type="file" accept=".json,application/json" hidden></footer>
      <p role="status">草稿自动保存在此浏览器</p>
    `;
  const notice = panel.querySelector('[role=status]');
  try {
    const draft=JSON.parse(localStorage.getItem(styleDraftKey));
    if(draft && draft.base===JSON.stringify(defaults))Object.assign(style,readStyle(draft.values,defaults));
  } catch {
    notice.textContent = '无法读取本地草稿，已载入默认参数';
  }

  function save(message) {
    redraw();
    try {
      localStorage.setItem(styleDraftKey,JSON.stringify({base:JSON.stringify(defaults),values:style}));
      notice.textContent = message;
    } catch {
      notice.textContent = '浏览器无法保存草稿，可导出 JSON';
    }
  }

  const fields = new Map();
  const tabs = new Map();
  const map = document.querySelector('main');
  const preview = document.createElementNS('http://www.w3.org/2000/svg','svg');
  preview.classList.add('album-frame-preview');
  preview.setAttribute('aria-hidden','true');
  const outline = document.createElementNS(preview.namespaceURI,'path');
  preview.append(outline);
  map.append(preview);
  const previewSize=document.createElement('p');
  let activeGroup;
  function updatePreview() {
    const visible = activeGroup === '相册气泡' && !panel.closest('[hidden]');
    preview.style.display = visible ? 'block' : 'none';
    if (!visible) return;
    const sheet=expanded(map.clientWidth,detailHeight(map),1,-9,style);
    outline.setAttribute('d',expandedPath(sheet.curve));
    outline.setAttribute('stroke',style.bubbleEdgeInk);
    const box=outline.getBBox();
    previewSize.textContent='当前预览 '+Math.ceil(box.width+1.25)+' × '+Math.ceil(box.height+1.25)+' px';
  }
  new ResizeObserver(updatePreview).observe(map);
  function sync() {
    for (const [key, { input, value, unit }] of fields) {
      input.value = style[key];
      value.textContent = typeof style[key] === 'number' ? style[key] + unit : style[key];
    }
    updatePreview();
  }
  for (const [name, specs] of Object.entries(groups)) {
    const section = document.createElement('div');
    panel.querySelector('.controls').append(section);
    const tab = document.createElement('button');
    tab.textContent = name;
    panel.querySelector('.groups').append(tab);
    tabs.set(name, { section, tab });
    tab.onclick = () => {
      activeGroup=name;
      for (const [group, entry] of tabs) {
        entry.section.hidden = group !== name;
        entry.tab.setAttribute('aria-pressed', String(group === name));
      }
      updatePreview();
    };
    for (const [key, label, min, max, step, unit='%'] of specs) {
      const row = document.createElement('label');
      const value = document.createElement('span');
      value.setAttribute('aria-hidden', 'true');
      const input = document.createElement('input');
      input.setAttribute('aria-label', label);
      input.dataset.tuneId = key;
      if (min === undefined) {
        input.type = 'color';
      } else {
        Object.assign(input, { type: 'range', min, max, step });
      }
      row.append(label, value, input);
      section.append(row);
      fields.set(key, { input, value, unit });
      input.oninput = () => {
        style[key] = input.type === 'color' ? input.value : input.valueAsNumber;
        sync();
        save('草稿已保存');
      };
    }
  }
  tabs.get('相册气泡').section.append(previewSize);
  tabs.get(new URLSearchParams(location.search).get('edit')==='bubble' ? '相册气泡' : '球形').tab.click();
  sync();
  redraw();

  panel.querySelector('[data-action=reset]').onclick = () => {
    Object.assign(style, defaults);
    sync();
    save('已恢复首页默认参数');
  };
  panel.querySelector('[data-action=export]').onclick = () => {
    const file = new Blob([JSON.stringify(style, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'globe-style.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const picker = panel.querySelector('[type=file]');
  panel.querySelector('[data-action=import]').onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    try {
      const values = readStyle(JSON.parse(await file.text()), defaults);
      Object.assign(style, values);
      sync();
      save('已导入并保存参数');
    } catch (error) {
      notice.textContent = error instanceof SyntaxError ? '导入失败，请选择 JSON 参数文件' : '导入失败，' + error.message;
    }
    picker.value = '';
  };
  return {updatePreview};
}
