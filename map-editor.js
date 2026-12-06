import {portable,savePortableSetting} from './portable-map.js';
import { mountGlobeEditor } from './globe-editor.js';
import { mountStickerEditor } from './sticker-editor.js';
import './globe-editor.css';

export function mountMapEditor({style, publishedStyle, scene, scenes, homepage, appliedKey, styleKey, startWithStickers}) {
  const panel = document.createElement('aside');
  panel.className = 'globe-editor';
  panel.setAttribute('aria-label', '地图编辑器');
  panel.innerHTML = `<header><h1>地图编辑器</h1><button class="fold" aria-controls="map-editor-body" aria-expanded="true">收起</button></header>
    <div id="map-editor-body">
      <div class="editor-modes" role="group" aria-label="编辑内容">
        <button aria-controls="editor-body">地球参数</button><button aria-controls="sticker-body">插画摆放</button>
      </div>
      <button class="apply-layout"></button><p class="apply-status" role="status"></p>
      <section id="editor-body" aria-label="地球参数"></section>
      <section id="sticker-body" aria-label="插画摆放"></section>
    </div>`;
  document.body.classList.add('tuning-globe');
  document.body.append(panel);
  const body = panel.querySelector('#map-editor-body');
  const globe = panel.querySelector('#editor-body');
  const stickers = panel.querySelector('#sticker-body');
  const [globeButton, stickerButton] = panel.querySelectorAll('.editor-modes button');
  const publish = panel.querySelector('.apply-layout');
  const notice = panel.querySelector('.apply-status');
  const fold = panel.querySelector('.fold');
  let stickerMode = startWithStickers;
  stickers.hidden = !stickerMode;
  const globeControls=mountGlobeEditor(globe, style, publishedStyle, homepage.redraw);
  const layout = mountStickerEditor(stickers, scene, homepage, scenes);

  function sync() {
    globe.hidden = body.hidden || stickerMode;
    stickers.hidden = body.hidden || !stickerMode;
    globeControls.updatePreview();
    globeButton.setAttribute('aria-pressed', String(!stickerMode));
    stickerButton.setAttribute('aria-pressed', String(stickerMode));
    publish.textContent = stickerMode ? '保存并应用插画布局到首页' : '保存并应用地球参数到首页';
    layout.refresh();
  }
  function switchMode(next) {
    stickerMode = next;
    notice.textContent = '';
    sync();
  }
  globeButton.onclick = () => switchMode(false);
  stickerButton.onclick = () => switchMode(true);
  fold.onclick = () => {
    body.hidden = !body.hidden;
    document.body.classList.toggle('tuner-folded', body.hidden);
    fold.setAttribute('aria-expanded', String(!body.hidden));
    fold.textContent = body.hidden ? '展开' : '收起';
    sync();
  };
  publish.onclick = async () => {
    const savingLayout = stickerMode;
    const getData = savingLayout ? layout.snapshot : () => style;
    const json = JSON.stringify(getData());
    const label = savingLayout ? '插画布局' : '地球参数';
    publish.disabled = true;
    try {
      if (import.meta.env.DEV) {
        const endpoint = savingLayout ? 'home-layout' : 'globe-style';
        const response = await fetch(import.meta.env.BASE_URL + 'api/' + endpoint, {
          method:'POST', headers:{'Content-Type':'application/json'}, body:json,
        });
        if (response.status !== 204) throw Error();
      } else if(portable){
        savePortableSetting(savingLayout ? 'layout' : 'style',JSON.parse(json));
      } else {
        localStorage.setItem(savingLayout ? appliedKey : styleKey, json);
      }
      if (!savingLayout) Object.assign(publishedStyle, JSON.parse(json));
      notice.textContent = JSON.stringify(getData()) === json
        ? label + (import.meta.env.DEV ? '已写入项目并应用到首页' : portable ? '已应用，点「保存地图」即可保存' : '已应用到此浏览器的首页')
        : label + '已应用，最新调整仍是草稿';
    } catch {
      notice.textContent = label + '应用失败，可以重试或导出草稿';
    } finally {
      publish.disabled = false;
    }
  };
  sync();
}
