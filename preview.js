import { mountMapEditor } from './map-editor.js';
import { mountExport, portable } from './portable-map.js';
import { mountMapHud } from './map-hud.js';
import { createReplayAlbum } from './replay-album.js';
import { geoArea, geoBounds, geoContains, geoDistance, geoOrthographic, geoPath, geoTransform } from 'd3-geo';
import defaults from './globe-style.json';
import { readStyle } from './style-data.js';
import { createStickers, setStickerLongEdge } from './stickers.js';
import { readPublishedLayout, rebuildStickerStations, stickerStations } from './layout-data.js';
import { places } from './places.js';
import projectLayout from './home-layout.json';
import { createShuttle, rebuildReplay } from './ufo-replay.js';
import { mountTripCreator } from './trip-creator.js';
import { mountDataSync } from './data-sync.js';
import { mountCloudSync } from './cloud-sync.js';
import { mountAvatarManager } from './avatar-manager.js';
import { mountSubPlaceManager } from './subplace-manager.js';
import { applyMemberAvatars } from './journal-data.js';
import './bubble-photos.css';
import { mountHome } from './home.js';
import landSource from './data/ne_110m_land.geojson?raw';
import coastSource from './data/ne_110m_coastline.geojson?raw';
import lakesSource from './data/ne_110m_lakes.geojson?raw';

const container = document.querySelector('#globe');
const canvas = document.createElement('canvas');
const mapLayer = document.createElement('canvas');
const ctx = mapLayer.getContext('2d');
const screen = canvas.getContext('2d');
const publishedStyle = { ...defaults };
const style = { ...publishedStyle };
const query = new URLSearchParams(location.search);
const editing = query.has('arrange') || query.get('tune') === '1' || query.has('edit');
const timeline = document.querySelector('#timeline');
const home = {
  longitude: editing ? 112 : 86.1, latitude: editing ? 35 : 33.8,
  zoom: 1, panX: 0, panY: 0,
};
const view = { ...home };
canvas.tabIndex = 0;
canvas.setAttribute('aria-label', '旅行地球。拖动旋转，Shift 拖动或中键拖动平移，滚轮以指针为中心缩放。触屏双指平移或捏合。方向键旋转，加减键缩放，Home 回到概览');
const clamp = (n, low, high) => Math.max(low, Math.min(n, high));
const rad = Math.PI / 180;

function loadPolygons(source) {
  const collection = JSON.parse(source);
  for (const { geometry } of collection.features) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const coordinates of polygons) {
      if (geoArea({ type: 'Polygon', coordinates }) > 2 * Math.PI)
        coordinates.forEach(ring => ring.reverse());
    }
  }
  return collection;
}

const land = loadPolygons(landSource);
const lakes = loadPolygons(lakesSource);
const globe = geoOrthographic().translate([0, 0]).scale(1).precision(.0018);
let width = 1;
let height = 1;
let centerY = 0;
let radius = 1;
let screenScale = 1;

// Lift the orthographic point back onto the visible hemisphere. Its radius
// depends on its position on the earth, so the profile turns with the coast.
let sinLon, cosLon, sinLat, cosLat;
// Geographic axes of the approved paper relief, independent of the opening camera.
const shapeSinLon = Math.sin(112 * rad), shapeCosLon = Math.cos(112 * rad);
const shapeSinLat = Math.sin(35 * rad), shapeCosLat = Math.cos(35 * rad);
function paperPoint(x, y) {
  const depth = Math.sqrt(Math.max(0, 1 - x * x - y * y));
  const meridian = depth * cosLat + y * sinLat;
  const east = meridian * cosLon - x * sinLon;
  const north = depth * sinLat - y * cosLat;
  const across = meridian * sinLon + x * cosLon;
  // Shape in geographic coordinates so the ink and the rim turn together.
  const along = east * shapeCosLon + across * shapeSinLon;
  const side = across * shapeCosLon - east * shapeSinLon;
  const up = north * shapeCosLat - along * shapeSinLat;
  const front = along * shapeCosLat + north * shapeSinLat;
  // Equal weight on all axes keeps the broad, gently flattened arcs balanced.
  // The asymmetric stroke reverses across the centre, preserving the diameter.
  const shoulders = (style.shoulders / 100) * (.6 - side ** 4 - up ** 4 - front ** 4);
  const heightAdjustment = (style.heightRatio / 100 - 1) * up * up;
  const relief = 1 + heightAdjustment + shoulders + (style.asymmetry / 100) * side * (3 * up * up - side * side)
    + (style.ripple / 100) * Math.sin(5 * north + 2 * east) * Math.cos(3 * across);
  return [width / 2 + view.panX + radius * x * relief, centerY + view.panY + radius * y * relief];
}
const warp = geoTransform({
  point(x, y) { this.stream.point(...paperPoint(x, y)); },
});
const path = geoPath({ stream: sink => globe.stream(warp.stream(sink)) }, ctx);

function fillGeography(shape, color) {
  ctx.beginPath();
  path(shape);
  ctx.fillStyle = color;
  ctx.fill();
}

// Sample the deformed horizon. Pigment varies with geographic direction so
// the gaps move with the land and stay in place when the camera rests.
const horizon = Array.from({ length: 361 }, (_, degree) => [
  Math.cos(degree * rad), Math.sin(degree * rad),
]);
function drawRim() {
  if (!style.rimWeight) return;
  ctx.save();
  ctx.strokeStyle = style.rimInk;
  ctx.lineCap = 'round';
  ctx.lineWidth = clamp(.68 * Math.sqrt(radius / 174), .55, 1.05) * style.rimWeight / 100;
  let previous;
  for (const [x, y] of horizon) {
    const meridian = y * sinLat;
    const u = meridian * cosLon - x * sinLon;
    const v = meridian * sinLon + x * cosLon;
    const w = -y * cosLat;
    const pressure = .56 * Math.sin(26*u + 11*v - 9*w)
      + .32 * Math.sin(8*u - 23*v + 16*w) + .12 * Math.sin(71*v + 29*w);
    const offset = .18 + .18 * Math.sin(39*u - 26*w);
    const point = paperPoint(x, y);
    point[0] += x * offset;
    point[1] += y * offset;
    if (previous && pressure > (style.rimGaps - 50) / 50) {
      ctx.globalAlpha = .12 + .31 * Math.max(0, pressure);
      ctx.beginPath();
      ctx.moveTo(...previous);
      ctx.lineTo(...point);
      ctx.stroke();
    }
    previous = point;
  }
  ctx.restore();
}

// Group connected runs by pigment strength. Distance is measured along the
// real coastline, so a dry patch stays on the same headland at every zoom.
function coastBrushRuns(coast) {
  const groups = Array.from({ length: 3 }, () => ({ type: 'MultiLineString', coordinates: [] }));
  for (const feature of coast.features) {
    const lines = feature.geometry.type === 'LineString'
      ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    for (const line of lines) {
      const [lon, lat] = line[0];
      const phase = (lon * .31 + lat * .57);
      let travel = 0;
      let previousTone = -1;
      for (let i = 1; i < line.length; i++) {
        const length = geoDistance(line[i - 1], line[i]);
        const middle = travel + length / 2;
        const pressure = .68 * Math.sin(12 * middle + phase) + .32 * Math.sin(41 * middle - phase);
        const tone = pressure < -.30 ? -1 : pressure < .18 ? 0 : pressure < .60 ? 1 : 2;
        if (tone >= 0) {
          const runs = groups[tone].coordinates;
          if (previousTone !== tone) runs.push([line[i - 1]]);
          runs[runs.length - 1].push(line[i]);
        }
        previousTone = tone;
        travel += length;
      }
    }
  }
  return groups;
}

const coastRuns = coastBrushRuns(JSON.parse(coastSource));
function drawLandEdges() {
  if (!style.coastWeight) return;
  // The active path is still the land fill. Keep pigment on the green side,
  // including a hairline at land silhouettes on the horizon.
  ctx.save();
  ctx.clip();
  const unit = radius / 165 * style.coastWeight / 100;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.strokeStyle = style.coastBaseInk;
  ctx.lineWidth = .52 * unit;
  ctx.stroke();
  ctx.strokeStyle = style.coastInk;
  coastRuns.forEach((runs, tone) => {
    ctx.beginPath();
    path(runs);
    ctx.lineWidth = (.60 + .16 * tone) * unit;
    ctx.stroke();
  });
  ctx.restore();
}

// Fixed, near-even anchors on the whole earth, jittered once for a loose rhythm.
let seed = 15717;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
const landRegions = land.features.map(shape => ({ shape, bounds: geoBounds(shape) }));
function onLand(lon, lat) {
  return landRegions.some(({ shape, bounds: [[west, south], [east, north]] }) => {
    if (lat < south || lat > north) return false;
    const withinLongitude = west <= east ? lon >= west && lon <= east : lon >= west || lon <= east;
    return withinLongitude && geoContains(shape, [lon, lat]);
  });
}

function waveFitsAtSea(wave) {
  const [lon, lat] = wave.location;
  // Check the pen's tip, centre and tail once in geographic space so a
  // coastal mark doesn't pop in or out as the user rotates the globe.
  const span = wave.width / rad;
  return [wave.broken ? -.89 : -.53, -.25, 0, .25, wave.twin ? .8 : .49].every(offset => {
    const longitude = lon + offset * span * Math.cos(wave.slope) / Math.cos(lat * rad);
    return !onLand(((longitude + 540) % 360) - 180, lat - offset * span * Math.sin(wave.slope));
  });
}

function makeWaves(longitudeOffset) {
  return Array.from({ length: 770 }, (_, i) => ({
    location: [((i * 137.508 + longitudeOffset + random() * 6) % 360) - 180,
      Math.asin(1 - 2 * (i + .15 + .7 * random()) / 770) / rad],
    width: .030 + random() * .047,
    bend: .12 + random() * .15,
    slope: (random() - .5) * .42,
    twin: random() < .28,
    broken: random() < .19,
    edge: .10 + .55 * random(),
  })).filter(waveFitsAtSea);
}

const waves = makeWaves(0);
let extraWaves;

function drawWaves() {
  if (!style.waveDensity) return;
  ctx.strokeStyle = style.waveInk;
  ctx.lineCap = 'round';
  // Interleave sites across latitudes. Existing strokes stay put as density changes.
  if (style.waveDensity > 100 && !extraWaves) extraWaves = makeWaves(67);
  for (const [layer, limit] of [[waves, style.waveDensity], [extraWaves, style.waveDensity - 100]]) {
    if (limit > 0) drawWaveLayer(layer, limit);
  }
}

function drawWaveLayer(layer, limit) {
  for (const [index, wave] of layer.entries()) {
    if ((index * 37) % 100 >= limit) continue;
    const [lon, lat] = wave.location;
    const z = sinLat * Math.sin(lat * rad) + cosLat *
      Math.cos(lat * rad) * Math.cos((lon - view.longitude) * rad);
    const emergence = clamp((z - wave.edge) / .16, 0, 1);
    if (!emergence) continue;
    const [x, y] = paperPoint(...globe(wave.location));
    const w = radius * wave.width * emergence;
    const h = w * wave.bend;
    ctx.save();
    ctx.translate(x, y);
    // Project the local east/north axes as well as the anchor. Ink marks
    // turn and foreshorten with their patch of ocean as it approaches the rim.
    const delta = (lon - view.longitude) * rad;
    ctx.transform(Math.cos(delta), -sinLat * Math.sin(delta),
      Math.sin(lat * rad) * Math.sin(delta),
      cosLat * Math.cos(lat * rad) + sinLat * Math.sin(lat * rad) * Math.cos(delta), 0, 0);
    ctx.rotate(wave.slope);
    ctx.lineWidth = Math.max(.35, radius * .0043) * emergence * style.waveWeight / 100;
    ctx.beginPath();
    if (wave.broken) { ctx.moveTo(-w * .89, h * .38); ctx.lineTo(-w * .74, h * .12); }
    ctx.moveTo(-w * .53, h * .25);
    ctx.bezierCurveTo(-w * .29, -h * 1.4, -w * .17, -h, .02 * w, -.15 * h);
    ctx.quadraticCurveTo(w * .18, h * .86, w * .49, -h * .27);
    if (wave.twin) ctx.quadraticCurveTo(w * .67, -h * 1.1, w * .8, -h * .4);
    ctx.stroke();
    ctx.restore();
  }
}

function syncProjection() {
  sinLon = Math.sin(view.longitude * rad);
  cosLon = Math.cos(view.longitude * rad);
  sinLat = Math.sin(view.latitude * rad);
  cosLat = Math.cos(view.latitude * rad);
  globe.rotate([-view.longitude, -view.latitude]);
}

function project(location) {
  const [lon, lat] = location;
  const depth = sinLat * Math.sin(lat * rad) + cosLat * Math.cos(lat * rad) * Math.cos((lon - view.longitude) * rad);
  if (depth <= 0) return null;
  const [x,y] = paperPoint(...globe(location));
  const t = Math.min(1, depth / .16);
  return [x, y, t*t*(3-2*t)];
}

function screenToGeo(sx, sy) {
  syncProjection();
  let nx = (sx - (width / 2 + view.panX)) / radius;
  let ny = (sy - (centerY + view.panY)) / radius;
  if (nx * nx + ny * ny > 1.08) return null;
  for (let i = 0; i < 3; i++) {
    const r2 = nx * nx + ny * ny;
    if (r2 > 1) { const s = 1 / Math.sqrt(r2); nx *= s; ny *= s; }
    const [px, py] = paperPoint(nx, ny);
    nx += (sx - px) / radius;
    ny += (sy - py) / radius;
  }
  if (nx * nx + ny * ny > 1) return null;
  const coords = globe.invert([nx, ny]);
  if (!coords || !coords.every(Number.isFinite)) return null;
  return [Math.round(coords[0] * 100) / 100, Math.round(coords[1] * 100) / 100];
}

function draw() {
  width = container.clientWidth;
  height = container.clientHeight;
  if (!width || !height) return;
  // Use the browser viewport even when the editor panel occupies part of the map.
  screenScale = Math.min(window.innerWidth,window.innerHeight,520) / 390;
  let baseRadius;
  if (editing) {
    centerY = height / 2 - Math.min(36, height * .04);
    baseRadius = Math.min(width, height * .80, 736) * .445;
  } else {
    // Fit the square reference composition into the space above the timeline.
    const availableHeight = timeline.hidden ? height : timeline.offsetTop;
    const frameSize = Math.min(width, availableHeight, 736);
    centerY = availableHeight / 2 + frameSize * .047;
    baseRadius = frameSize * .451;
  }
  radius = baseRadius * view.zoom *  style.size / 100;
  const density = Math.min(devicePixelRatio, 2);
  const pixelWidth = Math.round(width * density);
  const pixelHeight = Math.round(height * density);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = mapLayer.width = pixelWidth;
    canvas.height = mapLayer.height = pixelHeight;
  }
  ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
  ctx.clearRect(0, 0, width, height);
  syncProjection();
  fillGeography({ type: 'Sphere' }, style.ocean);
  ctx.save();
  ctx.clip();
  fillGeography(land, style.land);
  drawLandEdges();
  fillGeography(lakes, style.ocean);
  ctx.restore();
  drawRim();
  ctx.save();
  ctx.beginPath();
  path({ type: 'Sphere' });
  ctx.clip();
  drawWaves();
  ctx.restore();
  return paintReplay();
}

// Each stop crossfades its label and all of its artwork together.
// Retarget from the visible frame when playback starts, changes stops or ends.
const focusWeights = Object.fromEntries(['overview', ...Object.keys(places)].map(key => [key,1]));
let targetFocus = null, startWeights, transitionStart = 0, overlayFrame = 0;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function paintReplay() {
  if (overlayFrame) cancelAnimationFrame(overlayFrame);
  overlayFrame = 0;
  const target = homepage.focusedPlaces;
  const now = performance.now();
  if (target !== targetFocus) {
    startWeights = { ...focusWeights };
    targetFocus = target;
    for (const icon of document.querySelectorAll('.date [data-place]')) {
      const selected = icon.closest('button').getAttribute('aria-pressed') === 'true';
      icon.classList.toggle('quiet-stop', selected && target !== null && Number(icon.dataset.stop)!==homepage.focusedStopIndex);
    }
    transitionStart = now;
  }
  if (startWeights) {
    const t = reducedMotion.matches ? 1 : Math.min(1,(now-transitionStart)/240);
    const blend = t*t*(3-2*t);
    for (const key of Object.keys(focusWeights)) {
      const end = target === null || target.includes(key) ? 1 : 0;
      focusWeights[key] = startWeights[key] + (end-startWeights[key])*blend;
    }
    if (t === 1) startWeights = null;
    else overlayFrame = requestAnimationFrame(paintReplay);
  }
  screen.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
  screen.clearRect(0,0,width,height);
  screen.drawImage(mapLayer,0,0,width,height);
  const weights = focusWeights, wishOpacity = 1;
  const iconScale = screenScale * clamp(Math.pow(Math.max(view.zoom, 0.5), 0.62), 0.65, 3.4);
  homepage.paintWishes(screen,project,iconScale,wishOpacity);
  let lifting = false;
  if (!homepage.cityFocusId) {
    for (const scene of scenes) if (scene.paint(screen,iconScale,weights)) lifting = true;
  }
  const layout = homepage.layoutStops(screen,project,screenScale,weights);
  const flight = homepage.shuttleFrame(project,screenScale,layout);
  shuttle.paintTrail(screen,flight);
  if(!flight?.flying)shuttle.paintShip(screen,flight);
  homepage.paintStops(screen,project,screenScale,style.bubbleEdgeInk,scenes.flatMap(scene => scene.boxes),weights,wishOpacity,layout,flight);
  if(flight?.flying)shuttle.paintShip(screen,flight);
  return lifting;
}

container.append(canvas);
const shuttle = createShuttle();
if(!editing)mountMapHud(timeline);
const replayAlbum = editing ? null : createReplayAlbum(style,timeline);
const homepage = mountHome(canvas, view, home, draw, () => radius, () => centerY, shuttle, paintReplay, editing,replayAlbum,syncProjection,screenToGeo);
const scenes = stickerStations.map(station => createStickers(project, homepage.redraw, station));
const styleKey = 'open-friendship-globe.applied-style:' + import.meta.env.BASE_URL;
const appliedKey = 'open-friendship-globe.applied:' + import.meta.env.BASE_URL;

function applySnapshot(snapshot) {
  if (!snapshot) return;
  const layout = readPublishedLayout(snapshot);
  setStickerLongEdge(layout.stickerLongEdge);
  Object.assign(homepage.wishStyle, layout.wishStyle);
  homepage.labelSizePercent = layout.labelSizePercent;
  homepage.replayPositions = layout.replayPositions;
  Object.assign(homepage.replaySizes,layout.replaySizes);
  for (const scene of scenes) {
    scene.items.forEach((item,i) => Object.assign(item,layout.stations[scene.station.id][i]));
  }
  homepage.redraw();
}
applySnapshot(projectLayout);
function applyStyle(data) {
  Object.assign(publishedStyle, readStyle(data, defaults));
  if (!editing) Object.assign(style, publishedStyle);
  homepage.redraw();
}
mountExport(()=>{
  if(import.meta.env.DEV)return {};
  const settings={};
  for(const [key,name] of [[appliedKey,'layout'],[styleKey,'style']]){
    try {const saved=localStorage.getItem(key);if(saved)settings[name]=JSON.parse(saved);}catch{}
  }
  return settings;
});
if(portable){
  if(portable.layout)applySnapshot(portable.layout);
  if(portable.style)applyStyle(portable.style);
} else if (import.meta.env.PROD) {
  try { applySnapshot(JSON.parse(localStorage.getItem(appliedKey))); } catch { /* Use the project layout. */ }
  try {
    const saved = localStorage.getItem(styleKey);
    if (saved) applyStyle(JSON.parse(saved));
  } catch { /* Use the project style. */ }
  if (!editing) window.addEventListener('storage', event => {
    if (!event.newValue) return;
    if (event.key === appliedKey) applySnapshot(JSON.parse(event.newValue));
    if (event.key === styleKey) applyStyle(JSON.parse(event.newValue));
  });
}
if (import.meta.hot) {
  import.meta.hot.accept('./home-layout.json', mod => {
    if (mod && !editing) applySnapshot(mod.default);
  });
  import.meta.hot.accept('./globe-style.json', mod => {
    if (mod) applyStyle(mod.default);
  });
}

new ResizeObserver(homepage.redraw).observe(container);
draw();

if (!editing) {
  function refreshAfterDataChange(openKey, imported) {
    rebuildReplay();
    rebuildStickerStations();
    for (const id of Object.keys(places)) {
      if (!(id in focusWeights)) focusWeights[id] = 1;
    }
    for (let i = scenes.length - 1; i >= 0; i--) {
      const station = stickerStations.find(s => s.id === scenes[i].station.id);
      const oldArt = scenes[i].items.map(it => it.art).join(',');
      const newArt = station?.defaults.map(it => it.art).join(',');
      if (!station || oldArt !== newArt) scenes.splice(i, 1);
    }
    const existingIds = new Set(scenes.map(s => s.station.id));
    for (const station of stickerStations) {
      if (!existingIds.has(station.id)) {
        scenes.push(createStickers(project, homepage.redraw, station));
      }
    }
    if (imported?.layout) applySnapshot(imported.layout);
    else applySnapshot(portable?.layout ?? projectLayout);
    if (imported?.style) applyStyle(imported.style);
    if (imported?.memberAvatars) {
      applyMemberAvatars(imported.memberAvatars);
      window.dispatchEvent(new Event('travel-avatars-updated'));
    }
    if (typeof imported?.wishesHidden === 'boolean') {
      homepage.wishesHidden = imported.wishesHidden;
      const btn = document.querySelector('#map-toggle-wishes');
      if (btn) {
        btn.setAttribute('aria-pressed', String(imported.wishesHidden));
        btn.textContent = imported.wishesHidden ? '👁️ 显示未点亮' : '🙈 隐藏未点亮';
      }
    }
    window.dispatchEvent(new Event('travel-trips-updated'));
    homepage.syncTrips(openKey);
    draw();
  }
  mountAvatarManager();
  mountSubPlaceManager({
    homepage,
    replayAlbum,
    onSubPlaceChanged(openKey) {
      refreshAfterDataChange(openKey);
    },
  });
  mountTripCreator({
    homepage,
    replayAlbum,
    onTripsUpdated(openKey) {
      refreshAfterDataChange(openKey);
    },
  });
  mountDataSync({
    onStateImported(imported) {
      refreshAfterDataChange(null, imported);
    },
  });
  mountCloudSync({
    onVaultLoaded(decrypted) {
      refreshAfterDataChange(null, decrypted);
    },
  });
}

if (editing) {
  Object.assign(style, publishedStyle);
  const scene = scenes.find(scene => scene.station.id === query.get('arrange')) ?? scenes[0];
  mountMapEditor({style, publishedStyle, scene, scenes, homepage, appliedKey, styleKey,
    startWithStickers:query.has('arrange') || query.get('edit') === 'stickers'});
}
