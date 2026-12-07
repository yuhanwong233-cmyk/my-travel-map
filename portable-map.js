import { editAlbum } from './journal-actions.js';

const dataNode=document.querySelector('#travel-state');
export const portable=dataNode ? JSON.parse(dataNode.textContent) : null;
// Keep the opening document shell, before the globe, dialogs and album forms mount.
const shell=portable ? document.documentElement.cloneNode(true) : null;
if(shell)shell.querySelector('#travel-state').textContent='';
let revision=0, downloaded=0;
let writes=Promise.resolve();

export function assetUrl(path) {
  if(!portable)return import.meta.env.BASE_URL+path;
  return portable.assets[path] ?? path;
}
export async function readJournal() {
  if(portable)return portable.journal;
  const response=await fetch(import.meta.env.BASE_URL+'travel-journal/index.json',{cache:'no-store'});
  if(!response.ok)throw Error('相册加载失败');
  return response.json();
}

function markChanged() {
  revision++;
}
export function savePortableSetting(key,value) {
  portable[key]=value;
  markChanged();
}
export function savePortableTrips(catalog,trips) {
  if (!portable) return;
  portable.catalog = structuredClone(catalog);
  portable.trips = structuredClone(trips);
  markChanged();
}
export function replacePortableState(nextState) {
  if (!portable) return;
  for (const key of ['schemaVersion','exportedAt','catalog','trips','journal','assets','art','layout','style','wishesHidden','memberAvatars','appliedSeeds']) {
    if (nextState[key] !== undefined) portable[key] = structuredClone(nextState[key]);
  }
  markChanged();
}
export function markPortableSynced() {
  downloaded = revision;
}
export function buildCleanShellHtml() {
  if (!portable || !shell) return null;
  const builtInCatalog = (portable.catalog ?? []).filter(place =>
    (place.items ?? []).every(item => !item.art?.startsWith('custom-stickers/'))
  ).map(({ subPlaces: _strip, ...rest }) => rest);
  const extraArt = (portable.art ?? []).filter(p => p.startsWith('stickers/'));
  const builtInArt = new Set(['place-mark.svg', 'replay/ufo.webp', 'icons/wand.webp', 'icons/save.webp', ...extraArt]);
  for (const place of builtInCatalog) {
    for (const item of place.items ?? []) if (item.art) builtInArt.add(item.art);
  }
  const builtInAssets = {};
  for (const path of builtInArt) {
    if (portable.assets?.[path]) builtInAssets[path] = portable.assets[path];
  }
  const cleanState = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    vaultEncrypted: true,
    art: [...builtInArt],
    assets: builtInAssets,
    journal: {},
    catalog: builtInCatalog,
    trips: [],
    memberAvatars: {},
  };
  const node = shell.querySelector('#travel-state');
  node.textContent = JSON.stringify(cleanState).replaceAll('<', '\\u003c');
  try {
    return '<!doctype html>\n' + shell.outerHTML;
  } finally {
    node.textContent = '';
  }
}
export function exportDataPack(state) {
  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    catalog: state.catalog ?? [],
    trips: state.trips ?? [],
    journal: state.journal ?? {},
    assets: state.assets ?? {},
    art: state.art ?? [],
    ...(state.memberAvatars ? { memberAvatars: state.memberAvatars } : {}),
    ...(state.appliedSeeds?.length ? { appliedSeeds: state.appliedSeeds } : {}),
    ...(state.layout ? { layout: state.layout } : {}),
    ...(state.style ? { style: state.style } : {}),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `旅行地图数据包-${stamp}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
let webpEncodeSupported = null;
function canEncodeWebp() {
  if (webpEncodeSupported !== null) return webpEncodeSupported;
  try {
    const probe = document.createElement('canvas');
    probe.width = probe.height = 1;
    webpEncodeSupported = probe.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    webpEncodeSupported = false;
  }
  return webpEncodeSupported;
}

function encodeCanvasImage(canvas, keepAlpha, quality = 0.82) {
  if (canEncodeWebp()) return canvas.toDataURL('image/webp', quality);
  if (keepAlpha) return canvas.toDataURL('image/png');
  return canvas.toDataURL('image/jpeg', quality);
}

export async function recompressPhotoDataUrl(dataUrl, maxEdge = 1600, quality = 0.82) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;
  const img = new Image();
  const loaded = await new Promise(resolve => {
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = dataUrl;
  });
  if (!loaded || !img.naturalWidth || !img.naturalHeight) return null;
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!canEncodeWebp()) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(img, 0, 0, width, height);
  const next = encodeCanvasImage(canvas, false, quality);
  if (!next || next.length >= dataUrl.length) return null;
  return { file: next, width, height };
}

async function imageAsset(file,edge) {
  if(!file?.size)throw Error('请选择图片');
  const bitmap=await createImageBitmap(file);
  try {
    const isPhoto = edge > 512;
    const targetEdge = isPhoto ? Math.min(edge, 1600) : edge;
    const scale=Math.min(1,targetEdge/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');
    if(isPhoto && !canEncodeWebp()){
      ctx.fillStyle='#ffffff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
    }
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return {file:encodeCanvasImage(canvas,!isPhoto,isPhoto?0.82:0.88),width:canvas.width,height:canvas.height};
  } finally {bitmap.close();}
}
export function writePortableEntry(id,form) {
  const result=writes.then(async()=>{
    const entry=structuredClone(portable.journal[id] ?? {});
    await editAlbum(id,entry,form,{id:crypto.randomUUID(),imageAsset,removeAsset(){}});
    portable.journal[id]=entry;
    markChanged();
    return entry;
  });
  writes=result.catch(()=>{});
  return result;
}
function serializeMap(template,state) {
  const paths=new Set(state.art);
  for(const place of state.catalog ?? []){
    for(const item of place.items ?? [])if(item.art)paths.add(item.art);
    for(const sub of place.subPlaces ?? [])if(sub.art)paths.add(sub.art);
  }
  for(const av of Object.values(state.memberAvatars ?? {}))if(av)paths.add(av);
  for(const entry of Object.values(state.journal)){
    for(const photo of entry.photos ?? []){paths.add(photo.file);paths.add(photo.preview);}
    for(const person of entry.people ?? [])paths.add(person.avatar);
  }
  const assets=Object.fromEntries(Object.entries(state.assets).filter(([path])=>paths.has(path)));
  const node=template.querySelector('#travel-state');
  node.textContent=JSON.stringify({...state,assets}).replaceAll('<','\\u003c');
  try{return new Blob(['<!doctype html>\n',template.outerHTML],{type:'text/html;charset=utf-8'});}
  finally{node.textContent='';}
}

export function mountExport(getAppliedSettings) {
  const button=document.querySelector('#map-export');
  const notice=document.querySelector('#export-notice');
  let noticeTimer;
  if(portable)window.addEventListener('beforeunload',event=>{
    if(revision!==downloaded){event.preventDefault();event.returnValue='';}
  });
  button.onclick=async()=>{
    button.disabled=true;
    button.textContent='正在打包…';
    try{
      let file;
      if(portable){
        await writes;
        file=serializeMap(shell,portable);
      }else{
        const response=await fetch(import.meta.env.BASE_URL+'travel-map.html',{cache:'no-store'});
        if(!response.ok)throw Error('读取地图失败');
        const doc=new DOMParser().parseFromString(await response.text(),'text/html');
        const node=doc.querySelector('#travel-state');
        if(!node)throw Error('请重新构建地图后再导出');
        const state=JSON.parse(node.textContent);
        Object.assign(state,getAppliedSettings());
        file=serializeMap(doc.documentElement,state);
      }
      const url=URL.createObjectURL(file),link=document.createElement('a');
      link.href=url;link.download='旅行地图.html';document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
      downloaded=revision;
      notice.textContent='地图已导出，已保存最新的旅行记录';
      clearTimeout(noticeTimer);
      noticeTimer=setTimeout(()=>{notice.textContent='';},5000);
    }catch(error){
      alert('地图导出失败：'+error.message);
    }finally{button.textContent='保存地图';button.disabled=false;}
  };
}
