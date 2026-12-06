import { assetUrl } from './portable-map.js';
import { stationPose } from './station-camera.js';
import { mountYearPicker } from './year-picker.js';
import { geoInterpolate } from 'd3-geo';
import { wishPlaces } from './places.js';

import { readWishStyle, readReplaySizes, readReplayPositions, wishItemKey } from './layout-data.js';
import { flightProgress, travelCameraMs, currentVisit, monthVisits, tripDuration, placeStart, replayPlace, replayFocus } from './ufo-replay.js';
import { labelSize, placeLabel, places, trips, tripName, replayStops } from './places.js';

const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const rad = Math.PI / 180;
const placeFocusZoom = 1.5;


export function mountHome(canvas, view, home, draw, radius, centerY, shuttle, paintReplay, editing, replayAlbum, syncProjection, screenToGeo) {
  const maxZoom = editing ? Infinity : 8;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const replaySizes = readReplaySizes();
  let replayPositions = readReplayPositions();
  let beginActorDrag, openDetail = replayAlbum && browsePlace, coveredLabel;
  let manualVisit = null, activeSubPlaceId = null;
  let stationDock, returnView, travelCamera;
  let previewPlace = null;
  let firstVisit = null;
  const wishStyle = readWishStyle();
  let wishPicked, locationPicker = null, wishesHidden = false;
  let cityFocusHandler = null;
  function notifyCityFocus() {
    if (!manualVisit || playbackVisible) {
      cityFocusHandler?.(null);
      return;
    }
    const baseKey = manualVisit.recordId ? manualVisit.recordId + '--' + manualVisit.placeId : manualVisit.placeId;
    cityFocusHandler?.({
      visit: manualVisit,
      placeId: manualVisit.placeId,
      baseKey,
      subId: activeSubPlaceId,
    });
  }
  let labelSizePercent = labelSize.initial;
  const labelFont = '300 10.5px ' + getComputedStyle(document.documentElement).fontFamily;
  const track = document.querySelector('.track-done');
  let elapsed = 0, lastTick = 0, replayFrame = 0, replayRequest = 0;
  let monthHighlighted = false;
  let playbackVisible = false, finished = false;
  const timeline = document.querySelector('#timeline');
  const yearPicker=document.querySelector('#travel-year');
  let years=[];
  let syncYearBubble = null;
  let yearMonths=[];
  const play = document.querySelector('#play');
  const exitReplay = document.querySelector('#exit-replay');
  // The clock and the presentation are separate: a paused journey retains its exact position.
  function syncAlbumMode() {
    if (!replayAlbum) return;
    const state = playbackVisible ? (playing ? 'playing' : 'paused') : 'browse';
    timeline.dataset.replayState = state;
    timeline.classList.toggle('replaying',state === 'playing');
    if (state === 'paused') {
      play.setAttribute('aria-label','继续播放');
      showProgress(yearMonths.indexOf(selected)+1);
    }
    if (state === 'browse') {
      play.setAttribute('aria-label','播放旅行');
      replayAlbum.hide();
    }
  }
  exitReplay.onclick = () => { endReplay(); select(selected); play.focus(); };
  const status = document.querySelector('#status');
  status.textContent = '';
  let selected = 0, playing = false, flight = null;
  let frame = 0, lastFrame = 0, zoomTarget = view.zoom, pivot = null;
  let vx = 0, vy = 0, movedAt = 0;
  let panTravelX = 0, panTravelY = 0;
  let coast = null, zoomVelocity = 0, zoomReturnAt = 0;
  let gestureZoom = view.zoom, zoomTravel = 0;
  const zoomSpringRate = .027;
  const limitZoom = value => clamp(value, .7, maxZoom);
  const spinDelay = 2600;
  const spinSpeed = 1.5; // Degrees of longitude per second at the overview zoom.
  let spinTimer = 0, spinStarted = 0, lastSpin = 0;
  function deferSpin() {
    clearTimeout(spinTimer);
    lastSpin = 0;
    if (!editing && !document.hidden && !reduced.matches) {
      spinTimer = setTimeout(spin, spinDelay);
    }
  }
  function spin() {
    if (editing || document.hidden || reduced.matches) return;
    if (pointers.size || flight || coast || zoomReturnAt || zoomTarget !== view.zoom ||
        playing || playbackVisible || manualVisit || previewPlace || coveredLabel ||
        document.querySelector('dialog[open], .year-trigger[aria-expanded="true"]')) {
      deferSpin();
      return;
    }
    const now = performance.now();
    if (!lastSpin) spinStarted = now;
    const seconds = lastSpin ? Math.min(now - lastSpin, 100) / 1000 : 0;
    const easeIn = Math.min((now - spinStarted) / 900, 1);
    const speed = spinSpeed * Math.min(1, home.zoom / view.zoom);
    view.longitude = ((view.longitude + seconds * speed * easeIn + 180) % 360 + 360) % 360 - 180;
    lastSpin = now;
    redraw();
    spinTimer = setTimeout(spin, 1000 / 30);
  }
  function recordZoomTravel(delta) {
    // Only the distance travelled in the final direction drives the rebound.
    zoomTravel = delta * zoomTravel < 0 ? delta : zoomTravel + delta;
  }
  function releaseZoom() {
    // A critically damped spring given velocity v travels v / (e * rate) from rest.
    const cap = zoomTarget * .012;
    const offset = clamp(zoomTravel * .09, -cap, cap);
    const travel = limitZoom(zoomTarget + offset) - zoomTarget;
    if (!reduced.matches) zoomVelocity += travel * Math.E * zoomSpringRate;
    zoomTravel = 0;
  }
  function rubberZoom(value) {
    const limit = limitZoom(value);
    if (reduced.matches || value === limit) return limit;
    return limit * (1 + .12 * Math.tanh(4.5 * Math.log(value / limit)));
  }
  function nudgeZoom(from, factor) {
    deferSpin();
    // Keep small trackpad deltas accumulating before applying edge resistance.
    const pushingOut = zoomReturnAt && (factor - 1) * (from - limitZoom(from)) > 0;
    const requested = (pushingOut ? gestureZoom : from) * factor;
    const edge = limitZoom(requested);
    gestureZoom = clamp(requested, edge / 1.8, edge * 1.8);
    zoomTarget = rubberZoom(gestureZoom);
    if (requested === edge && !reduced.matches) recordZoomTravel(zoomTarget - from);
    else zoomTravel = 0;
    zoomReturnAt = zoomTarget !== edge || zoomTravel !== 0 ? performance.now() + 150 : 0;
  }
  const pointers = new Map();
  let tap = null, hits = [], labels = [], subPlaceBoxes = [];
  let selectedWish = null, wishArtBoxes = [];
  const subImages = new Map();
  function getSubImage(art) {
    const key = art || 'place-mark.svg';
    let img = subImages.get(key);
    if (!img) {
      img = new Image();
      img.onload = redraw;
      img.src = assetUrl(key);
      subImages.set(key, img);
    }
    return img;
  }
  const wishImages = new Map();
  function loadWishImages() {
    for (const wish of wishPlaces) {
      for (const item of wish.items) {
        if (wishImages.has(item.art)) continue;
        const image = new Image();
        image.onload = redraw;
        image.src = assetUrl(item.art);
        wishImages.set(item.art,image);
      }
    }
  }
  loadWishImages();
  let wishLabel = null;
  function targetAt(x, y) {
    const subHit = subPlaceBoxes.findLast(b => Math.abs(x - b.x) <= b.w / 2 && Math.abs(y - b.y) <= b.h / 2);
    if (subHit) return subHit;
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.resetTransform();
    const contains = b => ctx.isPointInPath(b.path,(x-b.x)*b.side/b.scale,(y-b.y)/b.scale);
    const label = wishLabel && contains(wishLabel) ? wishLabel : labels.findLast(contains);
    ctx.restore();
    if(label)return label;
    const sticker=stickerBoxes.findLast(b=>{
      const u=(x-b.x)/b.w+.5, v=(y-b.y)/b.h+.5;
      return u>=0 && u<1 && v>=0 && v<1 && (!b.mask || b.mask.opaqueAt(u,v));
    });
    return sticker ?? wishArtBoxes.findLast(b=>Math.abs(x-b.x)<=b.w/2 && Math.abs(y-b.y)<=b.h/2);
  }
  let hover=null;
  function updateCursor(){
    const target=hover && !pointers.size && targetAt(hover.x,hover.y);
    canvas.toggleAttribute('data-map-link',Boolean(target && (target.subPlace || target.wish || openDetail)));
  }
  function trackMouse(e){
    if(e.pointerType!=='mouse')return;
    const box=canvas.getBoundingClientRect();
    hover={x:e.clientX-box.left,y:e.clientY-box.top};
    updateCursor();
    if (canvas.hasAttribute('data-map-link')) deferSpin();
  }
  canvas.onpointerleave=()=>{hover=null;updateCursor();};
  let mode = null, pinch = null, beginStickerDrag, moveSticker;
  let buttons = [];
  function rebuildTimeline() {
    for (const old of buttons) old.remove();
    years = [...new Set(trips.map(trip=>trip.year))].sort((a,b)=>b-a);
    timeline.hidden = !years.length;
    yearPicker.replaceChildren(...years.map(year => new Option(String(year), String(year))));
    if (years.length && !editing && !syncYearBubble) syncYearBubble = mountYearPicker(yearPicker);
    else syncYearBubble?.();
    buttons = trips.map((trip, index) => {
      const { month } = trip;
      const name = tripName(trip);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'date';
      button.setAttribute('aria-label', trip.year + '年' + month + '，' + name);
      button.setAttribute('aria-pressed', String(index === selected));
      const artRow = document.createElement('span');
      artRow.className = 'date-art';
      const visits = monthVisits(index);
      for (const [i,visit] of visits.entries()) {
        const icon=new Image();
        icon.className='thing';icon.alt='';icon.onload=redraw;
        icon.dataset.stop=String(i);
        icon.title=placeLabel(places[visit.placeId]);
        if(visits.length>1)icon.dataset.place=visit.placeId;
        icon.src=assetUrl(visit.art);
        artRow.append(icon);
      }
      const monthWrap = document.createElement('span');
      monthWrap.className = 'month';
      monthWrap.textContent = month;
      button.append(artRow, monthWrap);
      button.onclick = event => {
        const current = visits.indexOf(currentVisit(index,elapsed));
        const cycle = index===selected && (monthHighlighted || playbackVisible);
        const stop = event.target.dataset.stop;
        const visit = visits[stop ?? (cycle ? (current+1)%visits.length : 0)];
        if(openDetail===browsePlace && visit){browseStation(index,visit);return;}
        endReplay();
        monthHighlighted = true;
        select(index,visit?.start ?? 0);
      };
      timeline.append(button);
      return button;
    });
    if(years.length){
      setTimelineYear(years[0]);
      selected=yearMonths[0];
      buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===selected)));
      showProgress(1);
    } else {
      yearMonths=[];
      selected=0;
    }
  }

  function setTimelineYear(year){
    yearPicker.value=String(year);
    syncYearBubble?.();
    timeline.setAttribute('aria-label',year+'年，按月份看旅行');
    yearMonths=[];
    buttons.forEach((button,i)=>{
      button.hidden=trips[i].year!==year;
      if(!button.hidden)yearMonths.push(i);
    });
    const count=yearMonths.length,slots=count+1;
    timeline.style.setProperty('--slots',slots);
    timeline.style.setProperty('--first-stop',(50/slots)+'%');
    timeline.style.setProperty('--track-width',(100-100/slots)+'%');
    document.querySelector('#pencil-line').setAttribute('pathLength',count);
    track.setAttribute('stroke-dasharray',count);
  }
  rebuildTimeline();
  yearPicker.onchange=()=>{
    const browsing = manualVisit || playbackVisible;
    setTimelineYear(Number(yearPicker.value));
    const index=yearMonths[0];
    if(browsing && openDetail===browsePlace && monthVisits(index).length)browseStation(index,monthVisits(index)[0]);
    else {endReplay();select(index);}
  };
  function showProgress(position) {
    track.style.strokeDashoffset=String(yearMonths.length-position);
  }
  function endReplay(restoreView=true) {
    if(manualVisit)redraw();
    manualVisit = null;
    activeSubPlaceId = null;
    deferSpin();
    monthHighlighted = false;
    playbackVisible = false;
    pauseReplay();
    timeline.classList.remove('replaying');
    previewPlace = null;
    exitReplay.hidden = true;
    syncAlbumMode();
    stationDock=null;
    travelCamera=null;
    notifyCityFocus();
    if(returnView && restoreView){
      stopMotion();
      flyTo([returnView.longitude,returnView.latitude],returnView.zoom,returnView.panX,returnView.panY,420);
    }
    returnView=null;
  }
  function pauseReplay() {
    replayRequest++;
    cancelAnimationFrame(replayFrame);
    playing = false;
    play.setAttribute('aria-pressed','false');
    play.setAttribute('aria-label','播放旅行');
    if (replayAlbum && playbackVisible) {syncAlbumMode();paintReplay();}
  }
  function flyTo(coords, zoom, panX, panY, duration) {
    deferSpin();
    const wrapLon = l => ((l % 360) + 540) % 360 - 180;
    const fromLon = wrapLon(view.longitude);
    const toCoords = [wrapLon(coords[0]), clamp(coords[1], -89, 89)];
    view.longitude = fromLon;
    const route = geoInterpolate([fromLon, view.latitude], toCoords);
    flight = { route, coords: toCoords, from: view.zoom, zoom, panX: view.panX, panY: view.panY,
      endX: panX, endY: panY, start: performance.now(),
      duration: reduced.matches ? 0 : duration ?? 420 + Math.min(route.distance, 2) * 180 };
    redraw();
  }
  function select(index, start = 0) {
    if (selectedWish) wishPicked?.(null, null);
    selectedWish = null;
    if(trips[index].year!==Number(yearPicker.value))setTimelineYear(trips[index].year);
    selected = index;
    elapsed = start;
    finished = false;
    showProgress(yearMonths.indexOf(index)+1+(index===yearMonths.at(-1) ? 0 : start/tripDuration(index)));
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)));
    updateTripStatus();
    paintReplay();
  }
  function updateTripStatus() {
    const trip = trips[selected];
    if (playbackVisible && !firstVisit) firstVisit = currentVisit(selected,elapsed);
    const pending = trip.places.every(id => !places[id].coords);
    const id = (playbackVisible || monthHighlighted) && replayPlace(selected,elapsed);
    const name = id && replayStops(trip).length > 1 ? placeLabel(places[id]) : tripName(trip);
    const message = trip.month + ' · ' + ((id && places[id].memory) || name) + (pending ? '（位置待补）' : '');
    if (status.textContent !== message) status.textContent = message;
  }
  function focusCoords(coords) {
    stopMotion();
    flyTo(coords, clamp(view.zoom, placeFocusZoom, maxZoom), 0, 0);
  }
  function focusPlace(id) {
    const coords = places[id]?.coords;
    if (coords) focusCoords(coords);
  }
  function browseStation(index,visit,subId=null) {
    if(playing || playbackVisible){
      const original=returnView;
      endReplay(false);
      returnView=original;
    }
    manualVisit=visit;
    activeSubPlaceId=subId;
    monthHighlighted=true;
    notifyCityFocus();
    select(index,visit.start);
  }
  function browsePlace(id) {
    const here=currentVisit(selected,elapsed);
    if(here?.placeId===id){browseStation(selected,here);return;}
    const candidates=[selected,...yearMonths.slice().reverse(),...trips.map((_,i)=>i).reverse()];
    for(const index of candidates){
      const visit=monthVisits(index).findLast(item=>item.placeId===id);
      if(visit){browseStation(index,visit);return;}
    }
  }
  function readPlace(id,x,y,label) {
    stopMotion();
    if(openDetail!==browsePlace && (playing || playbackVisible))leaveForMap();
    openDetail(id,x,y,label);
  }
  function leaveForMap(restoreView=false) {
    endReplay(restoreView);
    select(selected);
    status.textContent = '';
  }
  replayAlbum?.onClose(()=>{
    if(manualVisit && !playbackVisible && activeSubPlaceId){
      activeSubPlaceId=null;
      replayAlbum.hide();
      notifyCityFocus();
      redraw();
      canvas.focus({preventScroll:true});
      return;
    }
    endReplay();redraw();canvas.focus({preventScroll:true});
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && !e.defaultPrevented && manualVisit && !playbackVisible && !activeSubPlaceId && !document.querySelector('dialog[open]')){
      e.preventDefault();
      leaveForMap(true);
    }
  });
  replayAlbum?.onRead(()=>{if (playing) pauseReplay();});
  if (replayAlbum) timeline.dataset.replayState='browse';
  function advance(now) {
    if (!playing) return;
    elapsed += now-lastTick;
    lastTick = now;
    while (elapsed >= tripDuration(selected)) {
      const duration = tripDuration(selected);
      if (selected === yearMonths.at(-1)) {
        elapsed = duration;
        finished = true;
        endReplay();
        break;
      } else {
        const overflow = elapsed-duration;
        select(yearMonths[yearMonths.indexOf(selected)+1],overflow);
      }
    }
    const fraction = selected === yearMonths.at(-1) ? 0 : elapsed/tripDuration(selected);
    showProgress(yearMonths.indexOf(selected)+1+fraction);
    updateTripStatus();
    if(!replayAlbum || !playing || !updateTravelCamera(currentVisit(selected,elapsed)))paintReplay();
    if (playing) replayFrame = requestAnimationFrame(advance);
  }
  play.onclick = async () => {
    if (playing) { pauseReplay(); return; }
    if (finished) select(yearMonths[0]);
    playing = true;
    const request = ++replayRequest;
    play.setAttribute('aria-pressed','true');
    play.setAttribute('aria-label','暂停播放');
    try {
      const [,albums] = await Promise.all([shuttle.load(),replayAlbum?.load()]);
      if (request !== replayRequest) return;
      replayAlbum?.use(albums);
    } catch {
      if (request === replayRequest) {
        pauseReplay();
        status.textContent = replayAlbum ? '回放加载失败，点播放重试' : '飞碟素材加载失败，点播放可重试';
      }
      return;
    }
    if (request !== replayRequest) return;
    if (selectedWish) wishPicked?.(null, null);
    selectedWish = null;
    if (!playbackVisible){
      firstVisit=currentVisit(selected,elapsed);
      if(replayAlbum)returnView ??= {...view};
    }
    if(manualVisit)redraw();
    manualVisit = null;
    playbackVisible = true;
    syncAlbumMode();
    timeline.classList.add('replaying');
    exitReplay.hidden = false;
    updateTripStatus();
    lastTick = performance.now();
    paintReplay();
    replayFrame = requestAnimationFrame(advance);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playing) pauseReplay();
    deferSpin();
  });
  reduced.addEventListener('change', deferSpin);
  deferSpin();
  function stopMotion() {
    deferSpin();
    vx = vy = 0;
    coast = null;
    flight = null;
    zoomVelocity = 0;
    zoomTravel = 0;
    zoomReturnAt = 0;
    zoomTarget = limitZoom(view.zoom);
    if (zoomTarget === view.zoom) pivot = null;
  }
  function redraw() {
    if (!frame) { lastFrame = performance.now(); frame = requestAnimationFrame(tick); }
  }
  function zoomTo(value) {
    if (pivot) {
      const ratio = value / view.zoom;
      view.panX = pivot.x + (view.panX - pivot.x) * ratio;
      view.panY = pivot.y + (view.panY - pivot.y) * ratio;
    }
    view.zoom = value;
  }
  function tick(now) {
    const dt = clamp(now - lastFrame, 1, 50);
    lastFrame = now;
    let more = false;
    if (flight) {
      const t = flight.duration && !reduced.matches ? clamp((now-flight.start)/flight.duration,0,1) : 1;
      const ease = t*t*t*(10+t*(-15+6*t));
      [view.longitude,view.latitude] = t === 1 ? flight.coords : flight.route(ease);
      view.panX = flight.panX + (flight.endX-flight.panX)*ease;
      view.panY = flight.panY + (flight.endY-flight.panY)*ease;
      view.zoom = zoomTarget = flight.from + (flight.zoom-flight.from)*ease;
      if (t === 1) flight = null; else more = true;
    } else {
      if (coast && !reduced.matches) {
        const t = clamp((now - coast.start) / coast.duration, 0, 1);
        if (coast.pan) {
          const progress = t*t*(3 - 2*t);
          const x = coast.dx * progress, y = coast.dy * progress;
          view.panX += x - coast.appliedX;
          view.panY += y - coast.appliedY;
          coast.appliedX = x;
          coast.appliedY = y;
        } else {
          const back = .85, u = t-1;
          const travel = coast.duration / (3+back) * (1+(1+back)*u**3+back*u*u);
          view.longitude = coast.x + coast.dx * travel;
          view.latitude = clamp(coast.y + coast.dy * travel,-89,89);
        }
        if (t < 1) more = true;
        else coast = null;
      } else {
        coast = null;
      }
      if (zoomReturnAt) {
        if (now >= zoomReturnAt || reduced.matches) {
          zoomTarget = limitZoom(zoomTarget);
          releaseZoom();
          zoomReturnAt = 0;
        } else more = true;
      }
      if (mode !== 'pinch' && (zoomTarget !== view.zoom || zoomVelocity)) {
        // Analytic critically damped spring in milliseconds, stable across frame rates.
        const omega = zoomSpringRate, offset = view.zoom - zoomTarget;
        const impulse = zoomVelocity + omega * offset;
        const decay = Math.exp(-omega * dt);
        const next = zoomTarget + (offset + impulse * dt) * decay;
        zoomVelocity = (zoomVelocity - omega * impulse * dt) * decay;
        if (reduced.matches || (Math.abs(next-zoomTarget)<.00015 && Math.abs(zoomVelocity)<.00001)) {
          zoomTo(zoomTarget);
          zoomVelocity = 0;
        } else {
          zoomTo(next);
          more = true;
        }
      }
    }
    if (draw() || flight) more = true;
    frame = more ? requestAnimationFrame(tick) : 0;
  }
  function focusOffset(x,y) {
    const box = canvas.getBoundingClientRect();
    return {x:x-box.left-box.width/2, y:y-box.top-centerY()};
  }
  function touchPair() {
    const [a,b] = pointers.values();
    return {
      ...focusOffset((a.x+b.x)/2, (a.y+b.y)/2),
      span: Math.max(1, Math.hypot(a.x-b.x,a.y-b.y)),
    };
  }
  canvas.onblur = () => canvas.classList.remove('pointer-focus');
  canvas.onpointerdown = e => {
    const pan = e.pointerType === 'mouse' && (e.shiftKey || e.button === 1);
    if ((e.button !== 0 && !(pan && e.button === 1)) || pointers.size >= 2) return;
    canvas.classList.add('pointer-focus');
    if (pan) {
      e.preventDefault();
      canvas.focus({preventScroll:true});
    }
    stopMotion();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    updateCursor();
    panTravelX = panTravelY = 0;
    movedAt = e.timeStamp;
    tap = null;
    moveSticker?.end();
    moveSticker = null;
    if (pointers.size === 2) {
      mode = 'pinch';
      pinch = {...touchPair(), zoom:view.zoom, panX:view.panX, panY:view.panY};
    } else if (pan) {
      mode = 'pan';
    } else {
      const box = canvas.getBoundingClientRect();
      const x = e.clientX-box.left, y = e.clientY-box.top;
      if (previewPlace && !playbackVisible && beginActorDrag) {
        const hit = shuttle.hit(x,y);
        if (hit?.placeId === previewPlace) moveSticker = beginActorDrag(hit,x,y);
      }
      if (!playbackVisible && !moveSticker && beginStickerDrag) {
        const target=targetAt(x,y);
        if(!target || target.placeId)moveSticker=beginStickerDrag(x,y);
      }
      mode = moveSticker ? 'sticker' : 'rotate';
      if (!moveSticker) tap = {x:e.clientX,y:e.clientY};
    }
  };
  canvas.onpointermove = e => {
    const prev = pointers.get(e.pointerId);
    if (!prev) {trackMouse(e);return;}
    const previousPair = mode === 'pinch' ? touchPair() : null;
    const dt = clamp(e.timeStamp-movedAt, 1, 100);
    const weight = 1 - Math.exp(-dt / 28);
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if (mode === 'pinch') {
      const pair = touchPair();
      panTravelX = pair.x - pinch.x;
      panTravelY = pair.y - pinch.y;
      const nextZoom = rubberZoom(pinch.zoom * pair.span / pinch.span);
      recordZoomTravel(nextZoom - view.zoom);
      zoomTarget = view.zoom = nextZoom;
      pivot = pair;
      vx += weight * ((pair.x-previousPair.x)/dt-vx);
      vy += weight * ((pair.y-previousPair.y)/dt-vy);
      const ratio = view.zoom / pinch.zoom;
      view.panX = pair.x + (pinch.panX - pinch.x) * ratio;
      view.panY = pair.y + (pinch.panY - pinch.y) * ratio;
    } else if (mode === 'pan') {
      panTravelX += e.clientX-prev.x;
      panTravelY += e.clientY-prev.y;
      vx += weight * ((e.clientX-prev.x)/dt-vx);
      vy += weight * ((e.clientY-prev.y)/dt-vy);
      view.panX += e.clientX-prev.x;
      view.panY += e.clientY-prev.y;
    } else if (mode === 'sticker') {
      const box = canvas.getBoundingClientRect();
      moveSticker.move(e.clientX-box.left, e.clientY-box.top);
    } else if (mode === 'rotate') {
      if (tap && Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<4) return;
      tap = null;
      const dx = -(e.clientX-prev.x)/radius()/rad;
      const dy = (e.clientY-prev.y)/radius()/rad;
      coast = null;
      view.longitude += dx;
      view.latitude = clamp(view.latitude+dy,-89,89);
      vx += weight * (dx / dt - vx);
      vy += weight * (dy / dt - vy);
    }
    if (replayAlbum && (playbackVisible || playing) &&
        (mode==='rotate' || Math.hypot(panTravelX,panTravelY)>4 || (mode==='pinch' && Math.abs(touchPair().span-pinch.span)>4))) {
      leaveForMap();
    } else if (replayAlbum && manualVisit && activeSubPlaceId &&
        (mode==='rotate' || Math.hypot(panTravelX,panTravelY)>4 || (mode==='pinch' && Math.abs(touchPair().span-pinch.span)>4))) {
      activeSubPlaceId = null;
      replayAlbum.hide();
      notifyCityFocus();
    }
    movedAt = e.timeStamp;
    redraw();
  };
  function release(e) {
    if (!pointers.has(e.pointerId)) return;
    deferSpin();
    const spanChanged = mode === 'pinch' && Math.abs(touchPair().span - pinch.span) > 1;
    pointers.delete(e.pointerId);
    const pan = mode === 'pan' || mode === 'pinch';
    const rebound = view.zoom !== limitZoom(view.zoom);
    // The two pointer moves of a parallel drag can briefly change the measured span.
    if (spanChanged && !rebound && e.type === 'pointerup') releaseZoom();
    if (rebound) zoomTarget = limitZoom(view.zoom);
    zoomTravel = 0;
    if ((pan || (mode === 'rotate' && !tap)) && !rebound && e.type === 'pointerup' && !reduced.matches) {
      const idle = Math.max(0, e.timeStamp - movedAt);
      const speed = Math.hypot(vx, vy);
      if (pan) {
        const distance = Math.hypot(panTravelX, panTravelY);
        const freshness = clamp((260 - idle) / 130, 0, 1);
        if (distance > 3 && freshness > 0) {
          const recoil = Math.min(9, distance * .13) * freshness;
          coast = { pan:true, start:performance.now(), duration:380,
            dx:-recoil * (speed > .02 ? vx/speed : panTravelX/distance),
            dy:-recoil * (speed > .02 ? vy/speed : panTravelY/distance),
            appliedX:0, appliedY:0 };
        }
      } else {
        const freshness = clamp((119 - idle) / 95, 0, 1);
        const launch = Math.min(speed * radius()*rad, .76) * freshness;
        if (launch > .06) {
          coast = { pan:false, x:view.longitude, y:view.latitude,
            dx:vx * launch/(speed * radius()*rad), dy:vy * launch/(speed * radius()*rad),
            start:performance.now(), duration:170 + 570*launch/.76 };
        }
      }
    }
    vx = vy = 0;
    moveSticker?.end();
    if (tap && e.type === 'pointerup') {
      const box = canvas.getBoundingClientRect();
      const x = e.clientX-box.left, y = e.clientY-box.top;
      const target=targetAt(x,y);
      const placeId=target?.placeId ?? target?.id;
      if (locationPicker) {
        const coords = screenToGeo?.(x, y);
        if (coords) locationPicker(coords);
      } else if (target?.subPlace) {
        activeSubPlaceId = activeSubPlaceId === target.subPlace.id ? null : target.subPlace.id;
        notifyCityFocus();
        redraw();
      } else if (target?.wish) {
        if (replayAlbum && (manualVisit || playbackVisible || playing)) leaveForMap();
        const fromLabel = target === wishLabel;
        focusWish(target.wish,target.item);
        wishPicked?.(target.wish,target.item,fromLabel);
      } else if(openDetail && placeId){
        if (selectedWish) wishPicked?.(null, null);
        selectedWish = null;
        // A sticker opens the same album, from the same label, as tapping the place name.
        const label=target.placeId ? labels.find(entry=>entry.id===placeId) : target;
        readPlace(placeId,box.left+(label?.x ?? x),box.top+(label?.y ?? y),label);
      } else if(manualVisit && !playbackVisible){
        if (activeSubPlaceId) {
          activeSubPlaceId = null;
          replayAlbum?.hide();
          notifyCityFocus();
        }
      } else if(playbackVisible){
        leaveForMap(true);
      } else {
        const nearest = hits.reduce((best,h)=>{
          const distance=Math.hypot(x-h.x,y-h.y);
          return distance<best.distance ? {id:h.id,distance} : best;
        },{distance:12});
        if (selectedWish) { status.textContent = ''; wishPicked?.(null, null); }
        selectedWish = null;
        monthHighlighted = false;
        focusPlace(placeId ?? nearest.id);
      }
    }
    tap = null;
    mode = pointers.size ? 'rotate' : null;
    moveSticker = null;
    pinch = null;
    if(e.type==='pointerup')trackMouse(e);
    movedAt = e.timeStamp;
    redraw();
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = release;
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    if (pointers.size) return;
    if(playbackVisible)leaveForMap();
    else if(manualVisit && activeSubPlaceId){activeSubPlaceId=null;replayAlbum?.hide();notifyCityFocus();}
    flight=null; coast=null; vx=vy=0;
    pivot=focusOffset(e.clientX,e.clientY);
    const delta = e.deltaY * (e.deltaMode===1 ? 16 : e.deltaMode===2 ? canvas.clientHeight : 1);
    if (delta) nudgeZoom(zoomTarget, Math.exp(-clamp(delta,-200,200)*.0025));
    redraw();
  },{passive:false});
  canvas.onkeydown = e => {
    if (openDetail && trips.length && e.key === 'Enter' && !e.repeat && !pointers.size) {
      e.preventDefault();
      const id = replayPlace(selected,elapsed) ?? trips[selected].places[0];
      const label = labels.find(label => label.id === id);
      const box = canvas.getBoundingClientRect();
      readPlace(id, box.left + (label?.x ?? box.width/2), box.top + (label?.y ?? box.height/2), label);
      return;
    }
    if (!['Home','+','=','-','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
    if (pointers.size) return;
    e.preventDefault();
    canvas.classList.remove('pointer-focus');
    if(manualVisit || playbackVisible)leaveForMap();
    const coords = flight?.coords ?? [view.longitude,view.latitude];
    const previousZoom = limitZoom(zoomTarget);
    stopMotion();
    if (e.key==='Home') {
      monthHighlighted = false;
      flyTo([home.longitude,home.latitude],home.zoom,0,0,320);
    } else if (['+','=','-'].includes(e.key)) {
      nudgeZoom(previousZoom, e.key==='-' ? .8 : 1.25);
    } else {
      const step = 8/view.zoom;
      const delta = {ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,step],ArrowDown:[0,-step]}[e.key];
      flyTo([coords[0]+delta[0],clamp(coords[1]+delta[1],-89,89)],limitZoom(view.zoom),view.panX,view.panY,160);
    }
    redraw();
  };

  function paintBubble(ctx,text,x,y,scale,side,dy,half,alpha,wish) {
    // One continuous ink contour. In local coordinates the pointed tip is the pin.
    const dx = half + 5;
    const path = new Path2D();
    path.moveTo(-half + 7,-7.2);
    path.bezierCurveTo(-half*.25,-8.9, half*.46,-7.1, half-5.1,-7.4);
    path.quadraticCurveTo(half+1.1,-6.8, half+.5,-1.3);
    path.bezierCurveTo(half+1.1,3.5, half-1.4,7.1, half-6,7.4);
    path.bezierCurveTo(half*.37,8.5, -half*.44,7, -half+5.4,7.2);
    path.quadraticCurveTo(-half+.9,7.2,-half,3);
    path.quadraticCurveTo(-half-1,2.4, -dx,-dy);
    path.quadraticCurveTo(-half+.3,-.2, -half-.2,-2.1);
    path.quadraticCurveTo(-half+.2,-7.1,-half+7,-7.2);
    path.closePath();

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x,y);
    ctx.scale(scale,scale);
    ctx.save();
    ctx.scale(side,1);
    ctx.fillStyle = wish ? 'rgba(252, 252, 247, .68)' : '#ffffff';
    if (wish) {
      ctx.setLineDash([2.8, 1.7]);
      ctx.strokeStyle = '#909e98';
    }
    ctx.fill(path);
    ctx.stroke(path);
    ctx.restore();
    ctx.fillStyle = wish ? '#53655f' : '#20201e';
    ctx.fillText(text,0,0);
    ctx.restore();
    return path;
  }

  function focusWish(wish,item) {
    monthHighlighted = false;
    selectedWish = {wish,item};
    focusCoords(wish.coords);
    status.textContent = [wish.region,wish.name,item.name].filter(Boolean).join('·');
  }
  function paintWishes(ctx,project,screenScale,wishOpacity) {
    wishArtBoxes = [];
    if (wishesHidden || (manualVisit && !playbackVisible) || (playbackVisible && (!replayAlbum || playing)) || previewPlace) return;
    const edge = 26 * screenScale * wishStyle.sizePercent / 100;
    const ordered = selectedWish ? [...wishPlaces.filter(p => p !== selectedWish.wish),selectedWish.wish] : wishPlaces;
    ctx.save();
    for (const wish of ordered) {
      const pin = project(wish.coords);
      if (!pin) continue;
      const [pinX,pinY,horizonAlpha] = pin;
      const opacity = wish === selectedWish?.wish ? 1 : wishStyle.opacityPercent / 100;
      if (opacity === 0) continue;
      ctx.globalAlpha = horizonAlpha * opacity * wishOpacity;
      // Fixed offsets within a city; Canvas clips only the pixels outside the viewport.
      wish.items.forEach((item,index) => {
        const image = wishImages.get(item.art);
        if (!image.naturalWidth) return;
        const itemEdge = edge * (wishStyle.itemSizes[wishItemKey(wish,item)] ?? 100) / 100;
        const factor = itemEdge/Math.max(image.naturalWidth,image.naturalHeight);
        const w = image.naturalWidth*factor, h = image.naturalHeight*factor;
        const x = pinX+(index-(wish.items.length-1)/2)*edge*.92, y = pinY-itemEdge*.5;
        ctx.drawImage(image,x-w/2,y-h/2,w,h);
        if (horizonAlpha>.12) wishArtBoxes.push({wish,item,x,y,w,h});
      });
    }
    ctx.restore();
  }

  let stickerBoxes = [];
  function layoutStops(ctx,project,screenScale,focus) {
    const layout=[];
    const zoomLabelFactor = clamp(Math.pow(Math.max(view.zoom, 0.5), 0.32), 0.82, 1.75);
    const scale=screenScale*zoomLabelFactor*labelSizePercent/100;
    ctx.save();
    ctx.font=labelFont;
    const ordered = Object.entries(places).sort(([a],[b]) => focus[a]-focus[b]);
    for (const [id, place] of ordered) {
      const pin = place.coords && project(place.coords);
      if (!pin) continue;
      const [pinX,pinY] = pin;
      const [side,dy] = place.bubble ?? [1,-9];
      const text = placeLabel(place);
      const half = ctx.measureText(text).width / 2 + 4.5;
      const dx = half + 5;
      const x = pinX + side * dx * scale, y = pinY + dy * scale;

      layout.push({id,pin,text,x,y,scale,side,dy,half,
        l:x-(half+1)*scale,r:x+(half+1)*scale,t:y-9*scale,b:y+9*scale});
    }
    ctx.restore();
    return layout;
  }
  function paintSubPlaces(ctx, project, screenScale) {
    subPlaceBoxes = [];
    if (!manualVisit || playbackVisible || previewPlace) return;
    const parent = places[manualVisit.placeId];
    const subs = parent?.subPlaces;
    if (!subs?.length || !parent.coords) return;
    const parentPin = project(parent.coords);
    if (!parentPin) return;
    const cosLat = Math.max(0.2, Math.cos(parent.coords[1] * rad));
    const subZoomFactor = clamp(Math.pow(Math.max(view.zoom, 0.5) / 3.6, 0.72), 0.45, 2.4);
    const subScale = screenScale * subZoomFactor;
    const minRadius = 22 * subScale;
    const minGap = 48 * subScale;

    const nodes = [];
    subs.forEach((sub, idx) => {
      const realPin = sub.coords ? project(sub.coords) : parentPin;
      if (!realPin) return;
      const dxReal = realPin[0] - parentPin[0];
      const dyReal = realPin[1] - parentPin[1];
      const realDist = Math.hypot(dxReal, dyReal);
      // True geographic compass bearing (east = +x, north = -y)
      const gdx = (sub.coords[0] - parent.coords[0]) * cosLat;
      const gdy = -(sub.coords[1] - parent.coords[1]);
      let angle = Math.hypot(gdx, gdy) > 1e-6
        ? Math.atan2(gdy, gdx)
        : (idx / subs.length) * Math.PI * 2 - Math.PI / 2;
      let x, y, expanded = false;
      if (realDist < minRadius) {
        const r = minRadius + Math.min(realDist * 0.65, 22 * subScale);
        x = parentPin[0] + Math.cos(angle) * r;
        y = parentPin[1] + Math.sin(angle) * r;
        expanded = true;
      } else {
        x = realPin[0];
        y = realPin[1];
      }
      nodes.push({ sub, realPin, x, y, angle, expanded });
    });

    // Gently separate overlapping sibling sub-places while preserving real relative order
    for (let iter = 0; iter < 5; iter++) {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i], b = nodes[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          let d = Math.hypot(dx, dy);
          if (d < 0.01) { dx = Math.cos(i + 0.7); dy = Math.sin(i + 0.7); d = 1; }
          if (d < minGap) {
            const push = (minGap - d) / 2;
            const ux = dx / d, uy = dy / d;
            a.x -= ux * push; a.y -= uy * push;
            b.x += ux * push; b.y += uy * push;
            a.expanded = true; b.expanded = true;
          }
        }
        // Keep clear of parent center
        const n = nodes[i];
        const pdx = n.x - parentPin[0], pdy = n.y - parentPin[1];
        const pd = Math.hypot(pdx, pdy);
        if (pd < minRadius * 0.92 && pd > 0.01) {
          n.x = parentPin[0] + (pdx / pd) * minRadius * 0.92;
          n.y = parentPin[1] + (pdy / pd) * minRadius * 0.92;
          n.expanded = true;
        }
      }
    }

    ctx.save();
    // 1. Subtle hand-drawn dashed leader lines connecting each sub-place to its true geographic spot
    ctx.strokeStyle = 'rgba(72, 74, 61, 0.52)';
    ctx.lineWidth = Math.max(1, 1.15 * subScale);
    ctx.setLineDash([3 * subScale, 3.5 * subScale]);
    ctx.lineCap = 'round';
    for (const n of nodes) {
      ctx.beginPath();
      ctx.moveTo(n.realPin[0], n.realPin[1]);
      ctx.lineTo(n.x, n.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Small true-coordinate anchor dots
    ctx.fillStyle = '#535749';
    for (const n of nodes) {
      ctx.beginPath();
      ctx.arc(n.realPin[0], n.realPin[1], Math.max(1.6, 2.2 * subScale), 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Sub-place icons and mini hand-drawn label pills
    const fontPx = clamp(Math.round(10.5 * subScale), 9, 17);
    ctx.font = '400 ' + fontPx + 'px ' + getComputedStyle(document.documentElement).fontFamily;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const n of nodes) {
      const selected = n.sub.id === activeSubPlaceId;
      const edge = (selected ? 34 : 28) * subScale;
      const img = getSubImage(n.sub.art);
      if (selected) {
        ctx.save();
        ctx.fillStyle = 'rgba(246, 223, 120, 0.72)';
        ctx.strokeStyle = '#535749';
        ctx.lineWidth = Math.max(1, 1.2 * subScale);
        ctx.beginPath();
        ctx.arc(n.x, n.y, edge * 0.58, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      if (img.naturalWidth) {
        const f = edge / Math.max(img.naturalWidth, img.naturalHeight);
        const w = img.naturalWidth * f, h = img.naturalHeight * f;
        ctx.drawImage(img, n.x - w / 2, n.y - h / 2, w, h);
      } else {
        ctx.fillStyle = '#f6df78';
        ctx.strokeStyle = '#35362c';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(n.x, n.y, 7 * subScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      const label = n.sub.name;
      const tw = ctx.measureText(label).width;
      const pillW = tw + 11 * subScale;
      const pillH = Math.max(14, 16 * subScale);
      const py = n.y + edge * 0.54 + pillH * 0.5;
      const px = n.x - pillW / 2;
      const r = pillH / 2;
      ctx.beginPath();
      ctx.roundRect(px, py - pillH / 2, pillW, pillH, r);
      ctx.fillStyle = selected ? '#f6df78' : 'rgba(255, 254, 250, 0.94)';
      ctx.strokeStyle = selected ? '#3f4434' : '#7b7d6e';
      ctx.lineWidth = Math.max(0.85, 1 * subScale);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#24251e';
      ctx.fillText(label, n.x, py + 0.5);

      const hitW = Math.max(edge + 8, pillW + 4);
      const hitH = edge + pillH + 10;
      subPlaceBoxes.push({
        subPlace: n.sub,
        parentId: manualVisit.placeId,
        anchorX: n.x,
        anchorY: n.y,
        x: n.x,
        y: n.y + pillH * 0.3,
        w: hitW,
        h: hitH,
      });
    }
    ctx.restore();
  }

  function paintStops(ctx, project, screenScale, bubbleEdgeInk, boxes, focus, wishOpacity,layout,shuttleFrame) {
    stickerBoxes = boxes;
    wishLabel = null;
    labels = [];
    hits = [];
    subPlaceBoxes = [];
    const zoomLabelFactor = clamp(Math.pow(Math.max(view.zoom, 0.5), 0.32), 0.82, 1.75);
    const scale = screenScale * zoomLabelFactor * (labelSizePercent / 100);
    ctx.save();
    ctx.font = labelFont;
    ctx.lineWidth = .85;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = bubbleEdgeInk;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (!manualVisit || playbackVisible) {
      for (const label of layout) {
        const {id,pin,x,y,scale,side,dy,half,text}=label;
        if (pin[2]>.12) hits.push({id,x:pin[0],y:pin[1]});
        if (id === coveredLabel) continue;
        let alpha = pin[2] * (.42 + .58*focus[id]);
        if(shuttleFrame?.flying && shuttleFrame.ship){
          const {x:sx,y:sy,pixel}=shuttleFrame.ship;
          const distance=Math.hypot(Math.max(label.l-sx,0,sx-label.r),Math.max(label.t-sy,0,sy-label.b));
          alpha*=.24+.76*clamp((distance-96*pixel)/(48*pixel),0,1);
        }
        const path = paintBubble(ctx,text,x,y,scale,side,dy,half,alpha,false);
        if (pin[2]>.12) labels.push({...label,ink:bubbleEdgeInk,path});
      }
    }
    if (selectedWish && !wishesHidden && !playbackVisible && !previewPlace) {
      const pin = project(selectedWish.wish.coords);
      if (pin) {
        const text = placeLabel(selectedWish.wish);
        const half = ctx.measureText(text).width/2+4.5;
        const tagScale = scale*.94;
        const x = pin[0]+(half+5)*tagScale, y = pin[1]+8*tagScale;
        const path = paintBubble(ctx,text,x,y,tagScale,1,8,half,.75*pin[2]*wishOpacity,true);
        if (pin[2]>.12) wishLabel = {...selectedWish,x,y,scale:tagScale,side:1,path};
      }
    }
    paintSubPlaces(ctx, project, screenScale);
    ctx.restore();
    if(hover)updateCursor();
  }
  function updateTravelCamera(visit) {
    if(!visit?.route || elapsed<visit.prepareAt)return false;
    if(travelCamera?.visit!==visit){
      stopMotion();
      stationDock=null;
      const route=visit.route;
      // Nearby stops share one stationary view. On longer legs the camera
      // keeps at most 22 degrees of the route ahead of or behind the ship.
      const lead=Math.min(.5,22*rad/route.distance);
      const start=route.point(lead);
      travelCamera={visit,lead,from:{...view},approach:geoInterpolate([view.longitude,view.latitude],start)};
    }
    const {lead,from,approach}=travelCamera;
    const t=reduced.matches ? 1 : clamp((elapsed-visit.prepareAt)/travelCameraMs,0,1);
    const ease=t*t*(3-2*t);
    const progress=flightProgress(visit,elapsed,reduced.matches);
    const coords=t<1 ? approach(ease) : visit.route.point(lead+(1-2*lead)*progress);
    const zoom=from.zoom+(placeFocusZoom-from.zoom)*ease;
    const panX=from.panX*(1-ease), panY=from.panY*(1-ease);
    if(view.longitude===coords[0] && view.latitude===coords[1] && view.zoom===zoom &&
        view.panX===panX && view.panY===panY)return false;
    [view.longitude,view.latitude]=coords;
    view.panX=panX;view.panY=panY;
    view.zoom=zoomTarget=zoom;
    draw();
    return true;
  }
  function dockStation(id,layout,screenScale,project) {
    const width=canvas.clientWidth, ceiling=replayAlbum.readingTop(), floor=timeline.offsetTop-35;
    const place=places[id];
    const subCount=(manualVisit && !playbackVisible) ? (place?.subPlaces?.length ?? 0) : 0;
    if(stationDock?.id===id && stationDock.width===width && stationDock.ceiling===ceiling && stationDock.floor===floor && stationDock.subCount===subCount)return;
    const label=layout.find(entry=>entry.id===id);
    const scale=screenScale*labelSizePercent/100;
    const ctx=canvas.getContext('2d');
    ctx.save();ctx.font=labelFont;
    const half=label?.half ?? ctx.measureText(placeLabel(place)).width/2+4.5;
    ctx.restore();
    const [side,dy]=place.bubble ?? [1,-9];
    const dx=side*(half+5)*scale;
    const midX=width/2, midY=(floor+ceiling)/2;
    // Behind the horizon, the bearing supplies a direction until a label is visible.
    const lonDelta=((place.coords[0]-view.longitude+540)%360+360)%360-180;
    const nx=label ? (label.x-midX)/midX : lonDelta/90;
    const ny=label ? (label.y-midY)/Math.max(1,(floor-ceiling)/2) : (view.latitude-place.coords[1])/90;
    const pixel=86/240*replaySizes.ufo/100*screenScale;
    // Give extra breathing room around the parent city when sub-places radiate around it.
    const subInset = subCount ? Math.min(72 * screenScale, Math.min(width, floor - ceiling) * 0.16) : 0;
    // Fit both the label and its UFO inside the reading area, in either mode.
    const xMin=8+subInset+Math.max((half+1)*scale,dx+97*pixel);
    const xMax=width-8-subInset-Math.max((half+1)*scale,-dx+97*pixel);
    const yMin=ceiling+subInset+Math.max(9*scale,dy*scale+99*pixel+5);
    const yMax=floor-subInset-Math.max(9*scale,-dy*scale+8*pixel+5);
    // A long label on a small phone can leave too little room beside it for photos.
    const sideRoom=xMax-xMin-15;
    const horizontal=Math.abs(nx)>Math.abs(ny) && sideRoom>=Math.min(220,width*.60);
    const edge=horizontal ? (nx<0?'left':'right') : (ny>0?'bottom':'top');
    const safeXMin = Math.min(xMin, xMax), safeXMax = Math.max(xMin, xMax);
    const safeYMin = Math.min(yMin, yMax), safeYMax = Math.max(yMin, yMax);
    let x=clamp(midX+clamp(nx,-.6,.6)*midX,safeXMin,safeXMax);
    let y=clamp(midY+clamp(ny,-.6,.6)*(midY-ceiling),safeYMin,safeYMax);
    if(horizontal)x=edge==='left' ? safeXMin : safeXMax;
    else y=edge==='top' ? safeYMin : safeYMax;
    returnView ??= {...view};
    let targetZoom = placeFocusZoom;
    if (manualVisit && !playbackVisible) {
      if (subCount) {
        const cosLat = Math.max(0.2, Math.cos(place.coords[1] * rad));
        let maxDeg = 0;
        for (const sub of place.subPlaces) {
          if (!sub.coords) continue;
          maxDeg = Math.max(maxDeg, Math.hypot((sub.coords[0] - place.coords[0]) * cosLat, sub.coords[1] - place.coords[1]));
        }
        targetZoom = clamp(3.4 / Math.max(maxDeg, 0.55), 3.0, 5.4);
      } else {
        targetZoom = 3.6;
      }
      const zoom = limitZoom(targetZoom);
      stationDock = { id, width, ceiling, floor, edge, subCount };
      stopMotion();
      flyTo(place.coords, zoom, 0, 0, 460);
      return;
    }
    const zoom=limitZoom(targetZoom);
    // Rotate directly to the destination (no crooked side-spin) and pan gently beside the album bubble.
    const endPanX=(x-dx)-midX;
    const endPanY=(y-dy*scale)-centerY();
    stationDock={id,width,ceiling,floor,edge,subCount};
    stopMotion();
    flyTo(place.coords,zoom,endPanX,endPanY,460);
  }
  return {
    coverLabel(id) { coveredLabel = id; deferSpin(); redraw(); },
    setOpenDetail(handler) { openDetail = handler; },
    focusWish, setWishPickHandler(handler) { wishPicked = handler; },
    setLocationPicker(handler) {
      locationPicker = handler;
      canvas.toggleAttribute('data-pick-coords', Boolean(handler));
      deferSpin();
    },
    openAlbumKey(albumKey) {
      const parts = albumKey.split('--');
      if (parts.length < 2) return;
      const [recordId, placeId, subId = null] = parts;
      for (let i = 0; i < trips.length; i++) {
        const visit = monthVisits(i).find(v => v.recordId === recordId && v.placeId === placeId);
        if (visit) {
          if (openDetail === browsePlace) browseStation(i, visit, subId);
          else { select(i, visit.start); focusPlace(placeId); }
          return;
        }
      }
    },
    setActiveSubPlace(subId) {
      activeSubPlaceId = subId || null;
      notifyCityFocus();
      redraw();
    },
    setCityFocusHandler(handler) {
      cityFocusHandler = handler;
      notifyCityFocus();
    },
    get cityFocusId() { return manualVisit && !playbackVisible ? manualVisit.placeId : null; },
    exitCityFocus() { leaveForMap(true); },
    focusSubPlaceArea(placeId) {
      const place = places[placeId];
      if (!place?.coords) return;
      stopMotion();
      flyTo(place.coords, limitZoom(Math.max(view.zoom, 4.2)), 0, 0, 360);
    },
    syncTrips(openKey) {
      endReplay(false);
      if (selectedWish) wishPicked?.(null, null);
      selectedWish = null;
      loadWishImages();
      rebuildTimeline();
      if (openKey) {
        this.openAlbumKey(openKey);
      } else if (years.length) {
        select(yearMonths[0]);
      }
      redraw();
    },
    wishStyle, redraw, layoutStops, paintStops, paintWishes, focusPlace,
    get focusedPlaces() { return playbackVisible || monthHighlighted ? replayFocus(selected,elapsed) : null; },
    get focusedStopIndex() { return monthVisits(selected)?.indexOf(currentVisit(selected,elapsed)) ?? -1; },
    overview() {
      monthHighlighted = false;
      stopMotion();
      flyTo([home.longitude,home.latitude],home.zoom,0,0,320);
    },
    replaySizes,
    get replayPositions() { return replayPositions; },
    set replayPositions(value) { replayPositions = value; },
    setActorDrag(handler) { beginActorDrag = handler; },
    playFromPlace(placeId) {
      const index = yearMonths.find(i=>replayStops(trips[i]).includes(placeId)) ?? trips.findIndex(trip=>replayStops(trip).includes(placeId));
      if (index < 0 || !places[placeId].coords) return;
      endReplay();
      select(index, placeStart(index,replayStops(trips[index]).indexOf(placeId)));
      play.click();
    },
    async previewShuttle(placeId) {
      previewPlace = placeId;
      if (placeId) {
        monthHighlighted = false;
        pauseReplay();
        playbackVisible = false;
        timeline.classList.remove('replaying');
        exitReplay.hidden = true;
        await shuttle.load();
      }
      redraw();
    },
    shuttleFrame(project,screenScale,layout) {
      const visit=manualVisit ?? (playbackVisible && currentVisit(selected,elapsed));
      const landed=visit && (visit===firstVisit || elapsed-visit.start>=140 || reduced.matches);
      const reading=visit && elapsed<visit.closeAt && landed;
      if(replayAlbum && (manualVisit || reading))dockStation(visit.placeId,layout,screenScale,project);
      if(manualVisit){
        if(activeSubPlaceId){
          const subBox = subPlaceBoxes.find(b => b.subPlace.id === activeSubPlaceId);
          const subAnchor = subBox ? { x: subBox.anchorX, y: subBox.anchorY, w: subBox.w, h: subBox.h } : null;
          replayAlbum.show(manualVisit,null,layout,false,stationDock.edge,activeSubPlaceId,subAnchor);
        } else {
          replayAlbum.hide();
        }
        return null;
      }
      if (!playbackVisible && !previewPlace) return null;
      const frame=shuttle.frame(project,screenScale,replaySizes,replayPositions,selected,elapsed,reduced.matches,
        playbackVisible ? null : previewPlace,firstVisit);
      if(replayAlbum && playbackVisible){
        if(reading && !flight)replayAlbum.show(visit,frame?.ship,layout,true,stationDock.edge);
        else replayAlbum.hide();
      }
      return frame;
    },
    get labelSizePercent() { return labelSizePercent; },
    set labelSizePercent(value) { labelSizePercent = value; },
    get wishesHidden() { return wishesHidden; },
    set wishesHidden(value) {
      wishesHidden = Boolean(value);
      if (wishesHidden && selectedWish) {
        selectedWish = null;
        status.textContent = '';
        wishPicked?.(null, null);
      }
      redraw();
    },
    setStickerDrag(handler) { beginStickerDrag = handler; },
  };
}
