import { labelSize,places,wishPlaces } from './places.js';

export const wishItemKey = (place,item) => place.id+'/'+item.id;

export const stickerStations=[];
export function rebuildStickerStations() {
  stickerStations.splice(0, stickerStations.length, ...Object.entries(places).map(([id,place])=>({
    id,places:[id],defaults:place.items.map((item,i)=>({
      id:item.id,name:item.name,art:item.art,
      x:item.x ?? (i-(place.items.length-1)/2)*19,y:item.y ?? -10,
      scalePercent:item.scalePercent ?? 100,hidden:false,
    })),
  })));
}
rebuildStickerStations();

export const stickerSizeRange = { min: 5, max: 75 };
export const limits = { x: [-90, 90], y: [-90, 90], scalePercent: [25, 250] };

export const wishControls = [
  { key:'sizePercent', label:'未解锁贴纸大小', min:25, max:200, initial:100 },
  { key:'opacityPercent', label:'未解锁贴纸不透明度', min:0, max:100, initial:62 },
];

export function readWishStyle(data = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('未解锁贴纸参数无效');
  const style = {};
  for (const {key,label,min,max,initial} of wishControls) {
    const value = data[key] === undefined ? initial : data[key];
    if (!Number.isInteger(value) || value < min || value > max) throw Error(label + '超出范围');
    style[key] = value;
  }
  const sizes = data.itemSizes ?? {};
  if (typeof sizes !== 'object' || Array.isArray(sizes)) throw Error('单张贴纸大小无效');
  style.itemSizes = {};
  for (const place of [...wishPlaces,...Object.values(places)]) {
    for (const item of place.items) {
      const key = wishItemKey(place,item);
      if (!Object.hasOwn(sizes,key)) continue;
      const value = sizes[key];
      const [min,max] = limits.scalePercent;
      if (!Number.isFinite(value) || value < min || value > max) throw Error('单张贴纸大小超出范围');
      style.itemSizes[key] = value;
    }
  }
  return style;
}

export const replaySizeControls = [
  { key:'ufo', label:'飞碟大小', initial:65 },
  { key:'people', label:'人物大小', initial:145 },
];

export const replayActors = [
  ['ufo','飞碟'],
];
export const replayOffsetLimit = 160;

// Offsets are in 390px-screen units relative to each actor's original pose.
export function readReplayPositions(data = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('站点摆位无效');
  const result = {};
  for (const [id,place] of Object.entries(places)) {
    if (!place.coords) continue;
    const positions = {};
    for (const [actor] of replayActors) {
      const value = data[id]?.[actor] ?? {x:0,y:0};
      if (![value.x,value.y].every(n => Number.isFinite(n) && Math.abs(n) <= replayOffsetLimit)) throw Error('回放位置超出范围');
      positions[actor] = { x:value.x, y:value.y };
    }
    result[id] = positions;
  }
  return result;
}

export function readReplaySizes(data = {}) {
  const sizes = {};
  for (const {key, initial} of replaySizeControls) {
    const value = data[key] === undefined ? initial : data[key];
    if (!Number.isInteger(value) || value < 25 || value > 250) throw Error('回放尺寸超出范围');
    sizes[key] = value;
  }
  return sizes;
}

export function readStickerHidden(value = false) {
  if (typeof value !== 'boolean') throw Error('贴纸显示状态无效');
  return value;
}

export function readLabelSize(value) {
  if (!Number.isInteger(value) || value < labelSize.min || value > labelSize.max) throw Error('地点标签大小超出范围');
  return value;
}

// Layout overrides refer to stable IDs. New places and stickers inherit their catalog defaults.
export function readPublishedLayout(data) {
  if(data?.version!==2 || !data.stations)throw Error('布局格式无效');
  const groups=data.stations;
  const edge = data.stickerLongEdge;
  if (!Number.isFinite(edge) || edge < stickerSizeRange.min || edge > stickerSizeRange.max) throw Error('贴纸大小超出范围');
  const stations = {};
  const wishStyle = readWishStyle(data.wishStyle);
  for (const station of stickerStations) {
    const entries=groups[station.id] ?? [];
    if(!Array.isArray(entries))throw Error('贴纸列表无效');
    stations[station.id]=station.defaults.map(original=>{
      const {id,name,place}=original;
      const entry={...original,scalePercent:wishStyle.itemSizes[wishItemKey(station,original)] ?? original.scalePercent,...entries.find(item=>item?.id===id)};
      const owners=station.places;
      const result = { id, name, hidden:readStickerHidden(entry.hidden) };
      if (place) {
        if (!owners.includes(entry.place)) throw Error('贴纸所属地点无效');
        result.place = entry.place;
      }
      for (const [key, [min, max]] of Object.entries(limits)) {
        const value = entry[key];
        if (!Number.isFinite(value) || value < min || value > max) throw Error('贴纸参数超出范围');
        result[key] = value;
      }
      return result;
    });
  }
  return { version:2, stickerLongEdge:edge, wishStyle, labelSizePercent:readLabelSize(data.labelSizePercent), replaySizes:readReplaySizes(data.replaySizes), replayPositions:readReplayPositions(data.replayPositions), stations };
}
