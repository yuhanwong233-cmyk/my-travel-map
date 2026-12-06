import { assetUrl } from './portable-map.js';
import { geoAzimuthalEquidistant } from 'd3-geo';
import { stickerSizeRange } from './layout-data.js';
import { places, placeLabel } from './places.js';

const replayStickerOpacity = .42;
export const defaultStickerLongEdge = 30.4;
export let stickerLongEdge = defaultStickerLongEdge;
export function setStickerLongEdge(value) {
  if (!Number.isFinite(value) || value < stickerSizeRange.min || value > stickerSizeRange.max) {
    throw new RangeError('贴纸大小超出范围');
  }
  stickerLongEdge = Math.round(value * 10) / 10;
}

// Use a small alpha mask so clear sticker corners leave the artwork underneath clickable.
function hitMask(image){
  const sample=document.createElement('canvas');
  const scale=Math.min(1,96/Math.max(image.naturalWidth,image.naturalHeight));
  const w=sample.width=Math.max(1,Math.round(image.naturalWidth*scale));
  const h=sample.height=Math.max(1,Math.round(image.naturalHeight*scale));
  const ctx=sample.getContext('2d');
  ctx.drawImage(image,0,0,w,h);
  const pixels=ctx.getImageData(0,0,w,h).data;
  return {opaqueAt:(u,v)=>pixels[4*(Math.floor(v*h)*w+Math.floor(u*w))+3]>16};
}

export function createStickers(project, redraw, station) {
  const name = station.places.map(id => placeLabel(places[id])).join(' · ');
  const locals = Object.fromEntries(station.places.map(id => [
    id, geoAzimuthalEquidistant().rotate(places[id].coords.map(v => -v)).scale(174).translate([0, 0]),
  ]));
  const items = station.defaults.map(item => ({ scalePercent: 100, hidden:false, ...item }));
  const images = new Map();
  const masks = new Map();
  let boxes = [];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let lift = null;
  function liftScale(now) {
    if (!lift || reduced.matches) return 1;
    const t = Math.min(1, Math.max(0, (now-lift.start)/lift.duration));
    const u = t-1;
    const ease = lift.held ? 1-u*u : 1+2.5*u*u*u+1.5*u*u;
    return lift.from + ((lift.held ? 1.09 : 1)-lift.from)*ease;
  }
  const point = (x, y, item) => project(locals[item.place ?? station.places[0]].invert([x, y]));
  for (const item of items) {
    const img = new Image();
    img.onload = ()=>{
      masks.set(item.id,hitMask(img));
      redraw();
    };
    img.src = assetUrl(item.art);
    images.set(item.id, img);
  }

  const scene = {
    items, name, station, selected: null, point,
    get boxes() { return boxes; },
    reanchor(x, y, from, to) { return locals[to](locals[from].invert([x, y])); },
    lift(id, held) {
      const now = performance.now();
      const from = lift?.id === id ? liftScale(now) : 1;
      lift = reduced.matches ? null : { id, held, from, start:now, duration:held ? 100 : 230 };
      redraw();
    },
    hit(x, y) {
      return boxes.findLast(b => Math.abs(x-b.x) <= b.w/2+1 && Math.abs(y-b.y) <= b.h/2+1)?.id;
    },
    paint(ctx, screenScale, focus) {
      boxes = [];
      const now = performance.now();
      const liftSize = liftScale(now);
      const animating = lift && !reduced.matches && now < lift.start + lift.duration;
      if (!animating && !lift?.held) lift = null;
      ctx.save();
      for (const item of items) {
        if (item.hidden) continue;
        const placeId = item.place ?? station.places[0];
        const img = images.get(item.id);
        const center = point(item.x, item.y, item);
        if (!center || !img.naturalWidth) continue;
        const [x, y, horizonAlpha] = center;
        ctx.globalAlpha = horizonAlpha * (replayStickerOpacity + (1 - replayStickerOpacity) * focus[placeId]);
        const longEdge = screenScale * stickerLongEdge * item.scalePercent / 100;
        const scale = (lift?.id === item.id ? liftSize : 1) * longEdge / Math.max(img.naturalWidth, img.naturalHeight);
        const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
        ctx.drawImage(img, x-w/2, y-h/2, w, h);
        if (horizonAlpha > .12) boxes.push({id:item.id, placeId, x, y, w, h, mask:masks.get(item.id)});
        if (item.id === scene.selected && focus.overview === 1) {
          ctx.save();
          ctx.strokeStyle = '#50694e';
          ctx.setLineDash([3, 3]);
          ctx.strokeRect(x-w/2-2,y-h/2-2,w+4,h+4);
          ctx.restore();
        }
      }
      ctx.restore();
      return animating;
    },
  };
  return scene;
}
