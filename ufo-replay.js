import { assetUrl } from './portable-map.js';
import { geoDistance, geoRotation } from 'd3-geo';
import { places, trips } from './places.js';

const rad = Math.PI / 180;
const dwellMs = 2550;
const closeMs = 180;
export const travelCameraMs = 540;
const sampleCount = 64;

function makeRoute(from,to) {
  const distance=geoDistance(from,to);
  // In this local frame the departure is (1,0,0). The tangent and its
  // perpendicular define a single geographic arc, independent of the camera.
  const local=geoRotation([-from[0],-from[1]]);
  const [lon,lat]=local(to).map(degrees=>degrees*rad);
  const east=Math.cos(lat)*Math.sin(lon), north=Math.sin(lat);
  const length=Math.hypot(east,north);
  const e=length>1e-10 ? east/length : 1;
  const n=length>1e-10 ? north/length : 0;
  const bend=Math.min(8*rad, distance*1.25);
  const side=e<0 ? -1 : 1;
  function point(t) {
    if(t<=0)return from;
    if(t>=1)return to;
    const along=distance*t, lift=bend*4*t*(1-t)*side;
    const x=Math.cos(along)*Math.cos(lift);
    const forward=Math.sin(along)*Math.cos(lift), cross=Math.sin(lift);
    const y=forward*e-cross*n, z=forward*n+cross*e;
    return local.invert([Math.atan2(y,x)/rad,Math.atan2(z,Math.hypot(x,y))/rad]);
  }
  return {point,distance,samples:Array.from({length:sampleCount+1},(_,i)=>point(i/sampleCount))};
}

export function flightProgress(visit,elapsed,reduced) {
  if(!visit.route || elapsed<=visit.takeoff)return 0;
  if(reduced)return 1;
  const t=Math.min(1,(elapsed-visit.takeoff)/(visit.end-visit.takeoff));
  return t*t*(3-2*t);
}

let stops = [], visits = [], orderedVisits = [], byPlace = new Map();
export function rebuildReplay() {
  stops = trips.map(trip => trip.entries.flatMap(record=>record.places.map((placeId,i)=>({
    placeId, recordId:record.id, art:(i===0 && record.icon) || places[placeId].items[0].art,
  })))).map(month=>month.filter(stop=>places[stop.placeId].coords));
  visits = stops.map((month,index) => {
    let start = 0;
    return month.map((stop,i) => {
      const {placeId} = stop;
      const next = month[i+1]?.placeId ?? (trips[index+1]?.year===trips[index].year ? stops[index+1]?.[0]?.placeId : undefined);
      const route=next && makeRoute(places[placeId].coords,places[next].coords);
      const closeAt=start+dwellMs, prepareAt=closeAt+closeMs, takeoff=prepareAt+travelCameraMs;
      const end=route ? takeoff+(route.distance<8*rad ? 950 : 1900) : prepareAt;
      const visit={...stop,next,route,start,closeAt,prepareAt,takeoff,end,focusedPlaces:[placeId]};
      start = end;
      return visit;
    });
  });
  orderedVisits = visits.flat();
  byPlace = new Map(orderedVisits.map(visit => [visit.placeId,visit]));
}
rebuildReplay();
export function monthVisits(index) { return visits[index] ?? []; }

export function tripDuration(index) {
  return visits[index].at(-1)?.end ?? 2400;
}

export function placeStart(index,stopIndex) {
  return visits[index][stopIndex].start;
}

export function currentVisit(index, elapsed) {
  return visits[index].find(visit => elapsed < visit.end) ?? visits[index].at(-1);
}

export function replayFocus(index, elapsed) {
  return currentVisit(index,elapsed)?.focusedPlaces ?? trips[index].places;
}

export function replayPlace(index, elapsed) {
  return currentVisit(index,elapsed)?.placeId ?? null;
}

function trailPath(route,progress,project) {
  const path=new Path2D();
  let visible=false;
  function add(coords) {
    const p=project(coords);
    if(p){
      if(visible)path.lineTo(p[0],p[1]);
      else path.moveTo(p[0],p[1]);
    }
    visible=Boolean(p);
  }
  const last=Math.floor(progress*sampleCount);
  for(let i=0;i<=last;i++)add(route.samples[i]);
  if(last<progress*sampleCount)add(route.point(progress));
  return path;
}

export function createShuttle() {
  const sticker = new Image();
  let loading, previewBox;
  function load() {
    if (!loading) {
      sticker.src = assetUrl('replay/ufo.webp');
      loading = sticker.decode().catch(error => { loading = null; throw error; });
    }
    return loading;
  }

  function frame(project,scale,sizes,positions,index,elapsed,reduced,previewPlace,firstVisit) {
    previewBox=null;
    if(!sticker.naturalWidth)return null;
    const visit=previewPlace ? byPlace.get(previewPlace) : currentVisit(index,elapsed);
    const trails=[];
    if(!previewPlace && firstVisit){
      const first=orderedVisits.indexOf(firstVisit);
      const until=visit ? orderedVisits.indexOf(visit) : visits.slice(0,index).flat().length;
      for(const leg of orderedVisits.slice(first,until)){
        if(leg.route)trails.push({path:trailPath(leg.route,1,project),alpha:.52});
      }
    }
    if(!visit)return {trails,scale};
    const progress=previewPlace ? 0 : flightProgress(visit,elapsed,reduced);
    if(progress>0)trails.push({path:trailPath(visit.route,progress,project),alpha:.78});
    const point=progress>0 ? visit.route.point(progress) : places[visit.placeId].coords;
    const pin=project(point);
    let ship;
    if(pin){
      const pixel=86/240*sizes.ufo/100*scale;
      let [x,y]=pin;
      if(previewPlace){
        const offset=positions[previewPlace].ufo;
        x+=offset.x*scale;
        y+=(offset.y-4)*scale+2*pixel;
        previewBox={actor:'ufo',placeId:previewPlace,scale,x,y:y-49*pixel,w:192*pixel,h:106*pixel};
      }
      ship={x,y,pixel,dockY:y};
    }
    return {trails,scale,ship,flying:progress>0 && progress<1};
  }

  function paintTrail(ctx,frame) {
    if (!frame?.trails.length) return;
    ctx.save();
    ctx.strokeStyle = '#565343';
    ctx.lineWidth = 1.35*frame.scale;
    ctx.setLineDash([3.2*frame.scale,4.4*frame.scale]);
    ctx.lineCap = 'round';
    for (const {path,alpha} of frame.trails) {
      ctx.globalAlpha = alpha;
      ctx.stroke(path);
    }
    ctx.restore();
  }
  function paintShip(ctx,frame) {
    if (!frame?.ship) return;
    const {x,y,pixel} = frame.ship;
    // The disc touches the geographic point at (120,128) inside the 240px asset.
    ctx.drawImage(sticker,x-120*pixel,y-128*pixel,240*pixel,240*pixel);
  }
  function hit(x,y) {
    if (previewBox && Math.abs(x-previewBox.x)<=previewBox.w/2 && Math.abs(y-previewBox.y)<=previewBox.h/2) return previewBox;
  }
  return { load, frame, paintShip, paintTrail, hit };
}
