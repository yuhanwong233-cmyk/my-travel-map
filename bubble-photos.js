import { stationPose } from './station-camera.js';
import { places, placeLabel } from './places.js';
import './bubble-photos.css';

// The same sequence of curves as the painted label, with a shorter relative tail
// at reading size. Each control point travels from its map position to the sheet.
const verbs = ['M','C','Q','C','C','Q','Q','Q','Q'];
function contour(x,y,half,side,dy,scale) {
  const p = [[-half+7,-7.2],[-half*.25,-8.9,half*.46,-7.1,half-5.1,-7.4],
    [half+1.1,-6.8,half+.5,-1.3],[half+1.1,3.5,half-1.4,7.1,half-6,7.4],
    [half*.37,8.5,-half*.44,7,-half+5.4,7.2],[-half+.9,7.2,-half,3],
    [-half-1,2.4,-half-5,-dy],[-half+.3,-.2,-half-.2,-2.1],[-half+.2,-7.1,-half+7,-7.2]];
  return p.map(seg=>seg.map((v,i)=>i%2 ? y+v*scale : x+v*side*scale));
}
export function expanded(w,h,side,dy,style,contentHeight=Infinity) {
  const marginX=Math.min(35,w*.05), marginY=Math.min(32,h*.045);
  const tail=Math.min(22,marginX*.72);
  // Reserve room for the tip, uneven curves and ink within the outer limits.
  const width=Math.min(w-2*marginX,style.albumMaxWidth-tail-5);
  const height=Math.min(h-2*marginY,style.albumMaxHeight-12,contentHeight);
  const left=(w-width+side*tail)/2, top=(h-height)/2;
  const a=width/2, b=height/2;
  const bend = Math.min(5,b*.024), tipY = b*(dy<0?.52:-.57);
  const p=[[-a+22,-b],[-a*.48,-b-bend,a*.48,-b+bend,a-24,-b],
    [a+1,-b+1,a,-b+24],[a-1,-b*.35,a+3,b-21,a-12,b-3],
    [a*.53,b+3,-a*.51,b-2,-a+18,b],[-a,b+1,-a,tipY+5],
    [-a-2,tipY+4,-a-tail,tipY-Math.sign(dy)*tail*.85],
    [-a-2,tipY-4,-a,tipY-5],[-a-2,-b+1,-a+22,-b]];
  const curve=p.map(seg=>seg.map((v,i)=>i%2 ? top+b+v : left+a+v*side));
  return {curve,left,top,width,height};
}
export function expandedPath(curve) {
  return curve.map((seg,i)=>verbs[i]+seg.join(' ')).join(' ')+'Z';
}
// Use the same reading area for the globe and the album, above the timeline.
export function detailHeight(map) {
  const timeline=map.querySelector('#timeline');
  return timeline && !timeline.hidden ? timeline.offsetTop : map.clientHeight;
}

function cameraRoute({view, project, syncProjection, draw, canvas, setDetailScale}, coords, tip, fallback, readingHeight) {
  const original = {...view};
  const box = canvas.getBoundingClientRect();
  const target=stationPose({view,project,syncProjection},coords,tip[0]-box.left,tip[1]-box.top,
    box.width/2,readingHeight/2,1,Math.max(1,Math.min(1.3,1.5/original.zoom)));
  const [lon,lat]=target.coords;
  const {panX:endPanX,panY:endPanY,scale:endScale}=target;
  const deltaLon=((lon-original.longitude)%360+540)%360-180;
  let last = 0;
  return t => {
    if (last !== t) {
      view.longitude = original.longitude+deltaLon*t;
      view.latitude = original.latitude+(lat-original.latitude)*t;
      setDetailScale(1+(endScale-1)*t);
      view.panX = original.panX+(endPanX-original.panX)*t;
      view.panY = original.panY+(endPanY-original.panY)*t;
      draw();
      last=t;
    }
    const point = project(coords);
    return point ? [point[0]+box.left,point[1]+box.top] : fallback;
  };
}
export function mountBubblePhotos(map, { mountGallery } = {}) {
  const {coverLabel} = map;
  const dialog = document.createElement('dialog');
  dialog.className='bp-dialog';
  dialog.innerHTML='<svg class="bp-shell" aria-hidden="true"><path fill="var(--map-paper)" stroke-linecap="round" stroke-linejoin="round"/><text text-anchor="middle" dominant-baseline="central" fill="#20201e"/></svg><div class="bp-scroll"><div class="bp-photos"></div></div>';
  document.body.append(dialog);
  const path=dialog.querySelector('path'), scroll=dialog.querySelector('.bp-scroll'), gallery=dialog.querySelector('.bp-photos');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const name=dialog.querySelector('.bp-shell text');
  let phase=0, frame=0, from, to, route, activeId, closing=false, press;
  const clamp01 = n => Math.min(1,Math.max(0,n));
  let fitSheet, fitFrame;
  function requestFit(){
    if(!fitSheet || closing || fitFrame)return;
    fitFrame=requestAnimationFrame(()=>{fitFrame=0;if(!closing)fitSheet?.();});
  }
  const wall = mountGallery?.(dialog,scroll,gallery,requestFit);
  const scrollElement=wall?.scrollElement ?? scroll;
  function paint(t) {
    phase=t;
    const fade=clamp01(t/.5);
    map.setDetailFocus?.(activeId,fade*fade*(3-2*fade));
    const travel=clamp01(t/.76);
    const [pinX,pinY]=route(travel*travel*(3-2*travel));
    const u=clamp01((t-.22)/.78);
    const growth=1-(1-u)**3*Math.cos(4.6*u);
    // Both contours share the moving pin at every frame, including the bounce.
    const d=from.map((seg,j)=>verbs[j]+seg.map((a,k)=>{
      const axis=k%2, pin=axis?pinY:pinX;
      const local=a-from[6][2+axis], full=to[j][k]-to[6][2+axis];
      return (pin+local+(full-local)*growth).toFixed(2);
    }).join(' ')).join(' ')+'Z';
    path.setAttribute('d',d);
    name.setAttribute('x',pinX-from[6][2]);
    name.setAttribute('y',pinY-from[6][3]);
    name.style.opacity=1-clamp01(u*7);
    const tipX=to[6][2], tipY=to[6][3];
    scroll.style.transform = t===1 ? 'none' : 'translate('+(pinX-tipX)+'px,'+(pinY-tipY)+'px) scale('+growth+')';
    scroll.style.opacity=clamp01((u-.05)/.32);
  }
  function animate(opening,done) {
    cancelAnimationFrame(frame);
    const start=performance.now(), initial=phase, end=opening?1:0;
    const ms=(opening?930:740)*Math.abs(end-initial);
    const tick=now=>{
      const t=reduced.matches || !ms?1:clamp01((now-start)/ms);
      paint(initial+(end-initial)*t);
      if(t<1) frame=requestAnimationFrame(tick);
      else done?.();
    };
    tick(start);
  }
  function finish() {
    cancelAnimationFrame(frame);cancelAnimationFrame(fitFrame);fitFrame=0;fitSheet=null;
    map.setDetailFocus?.(null,0);
    route(0);
    dialog.close();coverLabel(null);gallery.replaceChildren();
    wall?.closed();
    closing=false;press=null;
  }
  function close() {
    if(!dialog.open || closing)return;
    closing=true;
    wall?.closing?.();
    animate(false,finish);
  }
  dialog.oncancel=e=>{if(e.target===dialog){e.preventDefault();close();}};
  dialog.onpointerdown=e=>{
    press=e.isPrimary && e.button===0 && !e.target.closest('figure,[data-wall-tools]') ? [e.clientX,e.clientY,scrollElement.scrollTop] : null;
  };
  dialog.onpointercancel=()=>{press=null;};
  dialog.onpointerup=e=>{
    if(press && !e.target.closest('figure,[data-wall-tools]') && Math.hypot(e.clientX-press[0],e.clientY-press[1])<7 && Math.abs(scrollElement.scrollTop-press[2])<3)close();
    press=null;
  };
  let openingWidth, openingHeight;
  window.addEventListener('resize',()=>{
    if(!dialog.open)return;
    // A mobile keyboard resizes the viewport while a friend is typing.
    if (Math.abs(innerWidth-openingWidth)>2 || (!dialog.querySelector('dialog[open], .pin-popup:not([hidden]) textarea') && Math.abs(innerHeight-openingHeight)>120)) finish();
  });
  return (id,x,y,label,albumId)=>{
    if(dialog.open)return;
    activeId=id;openingWidth=innerWidth;openingHeight=innerHeight;
    const [defaultSide,defaultDy]=places[id].bubble;
    const {half=18,side=defaultSide,dy=defaultDy,scale=1,ink='#353830'}=label??{};
    from=contour(0,0,half,side,dy,scale);
    const readingHeight=detailHeight(map.canvas.closest('main'));
    const width=map.canvas.clientWidth;
    const largest=expanded(width,readingHeight,side,dy,map.style);
    const pad=Math.min(22,largest.width*.055,largest.height*.055);
    scroll.style.width=(largest.width-2*pad)+'px';
    let lastHeight;
    route=null;
    fitSheet=()=>{
      const content=wall?.contentHeight?.() ?? Infinity;
      const sheet=expanded(width,readingHeight,side,dy,map.style,Math.ceil(content+2*pad));
      if(sheet.height===lastHeight)return;
      lastHeight=sheet.height;
      // Start each fit from the original globe pose so closing retraces the same trip.
      route?.(0);
      to=sheet.curve;
      Object.assign(scroll.style,{left:(sheet.left+pad)+'px',top:(sheet.top+pad)+'px',
        height:(sheet.height-2*pad)+'px'});
      scroll.style.transformOrigin=(to[6][2]-sheet.left-pad)+'px '+(to[6][3]-sheet.top-pad)+'px';
      route=cameraRoute(map,places[id].coords,to[6].slice(2),[x+from[6][2],y+from[6][3]],readingHeight);
      paint(phase);
    };
    name.textContent=placeLabel(places[id]);
    name.style.fontSize=(10.5*scale)+'px';
    path.setAttribute('stroke',ink);
    path.setAttribute('stroke-width','1.25');
    dialog.setAttribute('aria-label',placeLabel(places[id])+'照片，点击留白或按 Escape 收起');
    phase=0;press=null;
    coverLabel(id);dialog.showModal();scrollElement.scrollTop=0;
    wall?.opened(albumId);
    fitSheet();
    animate(true,()=>wall?.settled?.());
  };
}
