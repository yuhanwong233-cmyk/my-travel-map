import {portable,readJournal} from './portable-map.js';
import { albums, places, placeLabel } from './places.js';
import { mountTravelGallery } from './travel-gallery.js';
import './replay-album.css';

const clamp=(n,low,high)=>Math.max(low,Math.min(n,high));

export function createReplayAlbum(style,timeline) {
  const panel=document.createElement('dialog');
  panel.className='replay-album journal-ui';
  panel.innerHTML=`<svg class="replay-paper" aria-hidden="true"><path/></svg>
    <div class="station-heading"><div class="station-title-group"><strong></strong><button type="button" class="station-date-btn" hidden></button><button type="button" class="station-delete-btn" hidden></button></div><button type="button" class="station-close" aria-label="收起相册">×</button></div>
    <div class="station-content"><div class="bp-photos"></div></div>`;
  document.querySelector('main').append(panel);
  const title=panel.querySelector('strong');
  const dateBtn=panel.querySelector('.station-date-btn');
  const deletePlaceBtn=panel.querySelector('.station-delete-btn');
  const close=panel.querySelector('.station-close');
  const content=panel.querySelector('.station-content');
  const paper=panel.querySelector('.replay-paper path');
  const hud=document.querySelector('.map-hud');
  let active, playback, anchor, layoutKey, closeTimer, settleTimer, manifest, pause, dismiss, editDate, deletePlace;
  const refit=()=>{if(anchor)position(...anchor);};
  const wall=mountTravelGallery(panel,content,content.firstElementChild,refit);
  new ResizeObserver(refit).observe(panel);
  const viewport=wall.scrollElement;
  const read=()=>{if(playback)pause?.();};
  viewport.addEventListener('wheel',read,{passive:true});
  viewport.addEventListener('touchmove',read,{passive:true});
  viewport.addEventListener('scroll',()=>{if(viewport.scrollTop>0)read();},{passive:true});
  panel.addEventListener('click',e=>{if(e.target.closest('.photo-pin,.pin-popup'))read();},true);
  close.onclick=()=>dismiss?.();
  document.addEventListener('keydown',e=>{
    if(active && e.key==='Escape' && !e.defaultPrevented && !document.querySelector('dialog:modal')){
      e.preventDefault();dismiss?.();
    }
  });

  function hide(){
    if(!active)return;
    active=null;anchor=null;layoutKey='';clearTimeout(settleTimer);
    panel.inert=true;panel.classList.remove('shown');
    wall.closing();
    closeTimer=setTimeout(()=>{panel.close();wall.closed();},180);
  }
  const readingTop=()=>(hud?.getBoundingClientRect().bottom ?? 0)+8;
  function position(ship,labels,visit,edge) {
    const w=innerWidth, padding=8, gap=15, limit=timeline.offsetTop-35;
    const visible=labels.filter(label=>label.r>0 && label.l<w && label.b>0 && label.t<limit);
    const label=visible.find(label=>label.id===visit.placeId)
      ?? visible.find(label=>visit.focusedPlaces.includes(label.id));
    const x=label?.x ?? ship?.x ?? w/2;
    const y=label ? (label.t+label.b)/2 : ship?.dockY ?? limit/2;
    // Keep the destination and the hovering UFO together outside the photo panel.
    const l=Math.min(label?.l ?? x,ship ? ship.x-97*ship.pixel : x);
    const r=Math.max(label?.r ?? x,ship ? ship.x+97*ship.pixel : x);
    const t=Math.min(label?.t ?? y,ship ? ship.dockY-99*ship.pixel-5 : y);
    const b=Math.max(label?.b ?? y,ship ? ship.dockY+12*ship.pixel+5 : y);
    const ceiling=readingTop();
    const right=w-padding;
    // The camera chooses once from the incoming label position. Keep the
    // tail on that edge while the globe turns and as photos finish loading.
    const regions={
      top:['below',padding,Math.max(ceiling,b+gap),right,limit],
      bottom:['above',padding,ceiling,right,Math.min(limit,t-gap)],
      left:['right',Math.max(padding,r+gap),ceiling,right,limit],
      right:['left',padding,ceiling,Math.min(right,l-gap),limit],
    };
    const [side,x0,y0,x1,y1]=regions[edge];
    const width=Math.min(style.albumMaxWidth,Math.max(0,x1-x0));
    const maxHeight=Math.min(style.albumMaxHeight,Math.max(0,y1-y0));
    panel.style.visibility=label && width>140 && maxHeight>85 ? '' : 'hidden';
    const widthChanged=panel.style.width!==width+'px';
    if(widthChanged)panel.style.width=width+'px';
    if(panel.style.maxHeight!==maxHeight+'px')panel.style.maxHeight=maxHeight+'px';
    const height=panel.offsetHeight;
    let left=clamp(x-width/2,x0,x1-width);
    let top=clamp(y-height/2,y0,y1-height);
    // Keep the edge with the tail next to the map anchor when a size limit applies.
    if(side==='right')left=x0;
    if(side==='left')left=x1-width;
    if(side==='below')top=y0;
    if(side==='above')top=y1-height;
    const tx=clamp(x-left,20,width-20), ty=clamp(y-top,20,height-20);
    const key=[side,left,top,width,height,tx,ty,x,y,label?.scale].join('/');
    if(key===layoutKey)return;
    layoutKey=key;
    Object.assign(panel.style,{left:left+'px',top:top+'px'});
    const tipX=side==='right'?-9:side==='left'?width+9:tx;
    const tipY=side==='below'?-9:side==='above'?height+9:ty;
    // Collapse the paper back towards the actual label, including the gap beside the UFO.
    panel.style.setProperty('--label-x',(x-left-tipX)+'px');
    panel.style.setProperty('--label-y',(y-top-tipY)+'px');
    panel.style.setProperty('--label-w',Math.min(1,(label ? label.r-label.l : 36)/Math.max(1,width)));
    panel.style.setProperty('--label-h',Math.min(1,(label ? label.b-label.t : 15)/Math.max(1,height)));
    panel.style.transformOrigin=tipX+'px '+tipY+'px';
    const topTail=side==='below'?`L${tx-7} 2 l7 -11 7 11`:'';
    const bottomTail=side==='above'?`L${tx+7} ${height-2} l-7 11 -7 -11`:'';
    const rightTail=side==='left'?`L${width-2} ${ty-7} l11 7 -11 7`:'';
    const leftTail=side==='right'?`L2 ${ty+7} l-11 -7 11 -7`:'';
    paper.setAttribute('d',`M16 2 ${topTail} Q${width*.78} 1 ${width-14} 2 Q${width-2} 1 ${width-2} 14
      ${rightTail} Q${width} ${height*.8} ${width-3} ${height-12} Q${width-4} ${height-2} ${width-15} ${height-2}
      ${bottomTail} Q${width*.27} ${height} 13 ${height-3} Q2 ${height-3} 2 ${height-15}
      ${leftTail} Q1 ${height*.2} 2 13 Q2 3 16 2Z`);
  }
  function show(visit,ship,labels,fromPlayback,edge){
    anchor=[ship,labels,visit,edge];
    if(active===visit && playback===fromPlayback){refit();return;}
    clearTimeout(closeTimer);clearTimeout(settleTimer);
    wall.closed();
    active=visit;
    playback=fromPlayback;
    panel.inert=false;
    const name=placeLabel(places[visit.placeId]);
    title.textContent=name;
    const key=visit.recordId ? visit.recordId+'--'+visit.placeId : visit.placeId;
    const record=albums[key];
    const canEditDate=Boolean(record && !playback && (import.meta.env.DEV || portable));
    dateBtn.hidden=!canEditDate;
    deletePlaceBtn.hidden=!canEditDate;
    if(canEditDate){
      dateBtn.textContent=`${record.year}年${record.month}月 ✎`;
      dateBtn.setAttribute('aria-label',`更改${name}点亮时间，当前 ${record.year}年${record.month}月`);
      dateBtn.title='更改点亮时间';
      dateBtn.onclick=()=>editDate?.({record,placeId:visit.placeId,key});
      deletePlaceBtn.textContent='取消点亮';
      deletePlaceBtn.setAttribute('aria-label',`删除错误点亮的地点 ${name}`);
      deletePlaceBtn.title='删除错误点亮的地点';
      deletePlaceBtn.onclick=()=>deletePlace?.({record,placeId:visit.placeId,key});
    } else {
      dateBtn.onclick=null;
      deletePlaceBtn.onclick=null;
    }
    panel.setAttribute('aria-label',name+'旅行回忆');
    panel.toggleAttribute('data-playback',playback);
    if(!panel.open)panel.show();
    refit();
    wall.opened(key,{playback,manifest:playback ? manifest : undefined});
    viewport.scrollTop=0;
    refit();
    requestAnimationFrame(()=>{if(active===visit)panel.classList.add('shown');});
    settleTimer=setTimeout(()=>wall.settled(),230);
  }
  return {
    readingTop,load:readJournal,use(data){manifest=data;},show,hide,
    onRead(handler){pause=handler;},onClose(handler){dismiss=handler;},onEditDate(handler){editDate=handler;},onDeletePlace(handler){deletePlace=handler;},
  };
}
