import {assetUrl,portable,readJournal} from './portable-map.js';
import { albums, places, placeLabel } from './places.js';
import { mountTravelGallery } from './travel-gallery.js';
import './replay-album.css';

const clamp=(n,low,high)=>Math.max(low,Math.min(n,high));

export function createReplayAlbum(style,timeline) {
  const panel=document.createElement('dialog');
  panel.className='replay-album journal-ui';
  panel.innerHTML=`<div class="subplace-float-bar" hidden></div>
    <div class="album-card">
      <svg class="replay-paper" aria-hidden="true"><path/></svg>
      <div class="station-heading"><div class="station-title-group"><strong></strong><button type="button" class="station-date-btn" hidden></button><button type="button" class="station-icon-btn" hidden></button><button type="button" class="station-delete-btn" hidden></button></div><button type="button" class="station-close" aria-label="收起相册">×</button></div>
      <div class="subplaces-bar" hidden></div>
      <div class="station-content"><div class="bp-photos"></div></div>
    </div>`;
  document.querySelector('main').append(panel);
  const floatBar=panel.querySelector('.subplace-float-bar');
  const card=panel.querySelector('.album-card');
  const heading=panel.querySelector('.station-heading');
  const titleGroup=panel.querySelector('.station-title-group');
  const title=panel.querySelector('strong');
  const dateBtn=panel.querySelector('.station-date-btn');
  const iconBtn=panel.querySelector('.station-icon-btn');
  const deletePlaceBtn=panel.querySelector('.station-delete-btn');
  const close=panel.querySelector('.station-close');
  const subBar=panel.querySelector('.subplaces-bar');
  const content=panel.querySelector('.station-content');
  const paper=panel.querySelector('.replay-paper path');
  const hud=document.querySelector('.map-hud');
  let active, activeSub=null, playback, anchor, layoutKey, closeTimer, settleTimer, manifest, pause, dismiss, editDate, deletePlace, selectSub, addSub, deleteSub, editIcon;
  const refit=()=>{if(anchor)position(...anchor);};
  const wall=mountTravelGallery(panel,content,content.firstElementChild,refit);
  const panelResize=new ResizeObserver(refit);
  panelResize.observe(panel);
  panelResize.observe(card);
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
    active=null;activeSub=null;anchor=null;layoutKey='';clearTimeout(settleTimer);
    panel.inert=true;panel.classList.remove('shown');
    wall.closing();
    closeTimer=setTimeout(()=>{panel.close();wall.closed();},180);
  }
  const readingTop=()=>{
    const cityHud=document.querySelector('.city-focus-hud:not([hidden])');
    const topEl=cityHud || hud;
    return (topEl?.getBoundingClientRect().bottom ?? 0)+8;
  };
  function position(ship,labels,visit,edge,subAnchor=null) {
    const w=innerWidth, ceiling=readingTop();
    if(activeSub && !playback){
      const padX=Math.min(20,Math.max(10,Math.round(w*0.03)));
      const bottom=innerHeight-Math.max(14,Math.round(innerHeight*0.02));
      const width=Math.min(860,Math.max(260,w-padX*2));
      const maxHeight=Math.max(260,bottom-ceiling);
      panel.style.visibility='';
      if(panel.style.width!==width+'px')panel.style.width=width+'px';
      if(panel.style.maxHeight!==maxHeight+'px')panel.style.maxHeight=maxHeight+'px';
      const height=Math.min(panel.offsetHeight,maxHeight);
      const cardW=card.offsetWidth || width;
      const cardH=card.offsetHeight || Math.max(80,height-floatBar.offsetHeight);
      const left=Math.round((w-width)/2);
      const top=Math.round(ceiling+Math.max(0,(bottom-ceiling-height)*0.32));
      const ax=subAnchor?.x ?? w/2, ay=subAnchor?.y ?? (top+height/2);
      const ox=clamp(ax-left,24,width-24), oy=clamp(ay-top,24,height-24);
      const key=['sub-sheet',left,top,width,height,cardW,cardH,Math.round(ox),Math.round(oy)].join('/');
      if(key===layoutKey)return;
      layoutKey=key;
      Object.assign(panel.style,{left:left+'px',top:top+'px'});
      panel.style.setProperty('--label-x',(ax-left-ox)+'px');
      panel.style.setProperty('--label-y',(ay-top-oy)+'px');
      panel.style.setProperty('--label-w',Math.min(1,44/Math.max(1,width)));
      panel.style.setProperty('--label-h',Math.min(1,44/Math.max(1,height)));
      panel.style.transformOrigin=ox+'px '+oy+'px';
      paper.setAttribute('d',`M16 2 Q${cardW*.78} 1 ${cardW-14} 2 Q${cardW-2} 1 ${cardW-2} 14
        Q${cardW} ${cardH*.8} ${cardW-3} ${cardH-12} Q${cardW-4} ${cardH-2} ${cardW-15} ${cardH-2}
        Q${cardW*.27} ${cardH} 13 ${cardH-3} Q2 ${cardH-3} 2 ${cardH-15}
        Q1 ${cardH*.2} 2 13 Q2 3 16 2Z`);
      return;
    }
    const padding=8, gap=14, limit=timeline.offsetTop-35;
    const visible=labels.filter(label=>label.r>0 && label.l<w && label.b>0 && label.t<limit);
    const label=subAnchor ? null : (visible.find(label=>label.id===visit.placeId)
      ?? visible.find(label=>visit.focusedPlaces.includes(label.id)));
    const x=subAnchor?.x ?? label?.x ?? ship?.x ?? w/2;
    const y=subAnchor?.y ?? (label ? (label.t+label.b)/2 : ship?.dockY ?? limit/2);
    // Keep the destination (or sub-place icon) and the hovering UFO outside the photo panel.
    const l=subAnchor ? x-subAnchor.w/2 : Math.min(label?.l ?? x,ship ? ship.x-97*ship.pixel : x);
    const r=subAnchor ? x+subAnchor.w/2 : Math.max(label?.r ?? x,ship ? ship.x+97*ship.pixel : x);
    const t=subAnchor ? y-subAnchor.h/2 : Math.min(label?.t ?? y,ship ? ship.dockY-99*ship.pixel-5 : y);
    const b=subAnchor ? y+subAnchor.h/2 : Math.max(label?.b ?? y,ship ? ship.dockY+12*ship.pixel+5 : y);
    const right=w-padding;
    // The camera chooses once from the incoming label position. For sub-places, pick the largest open side.
    const regions={
      top:['below',padding,Math.max(ceiling,b+gap),right,limit],
      bottom:['above',padding,ceiling,right,Math.min(limit,t-gap)],
      left:['right',Math.max(padding,r+gap),ceiling,right,limit],
      right:['left',padding,ceiling,Math.min(right,l-gap),limit],
    };
    let chosenEdge=edge;
    if(subAnchor){
      let bestScore=-1;
      for(const [k,[,rx0,ry0,rx1,ry1]] of Object.entries(regions)){
        const rw=Math.min(style.albumMaxWidth,Math.max(0,rx1-rx0));
        const rh=Math.min(style.albumMaxHeight,Math.max(0,ry1-ry0));
        const score=(rw>150 && rh>110) ? rw*rh : rw*rh*0.01;
        if(score>bestScore){bestScore=score;chosenEdge=k;}
      }
    }
    const [side,x0,y0,x1,y1]=regions[chosenEdge];
    const width=Math.min(style.albumMaxWidth,Math.max(0,x1-x0));
    const maxHeight=Math.min(style.albumMaxHeight,Math.max(0,y1-y0));
    panel.style.visibility=(subAnchor || label) && width>140 && maxHeight>85 ? '' : 'hidden';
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
  function show(visit,ship,labels,fromPlayback,edge,subPlaceId=null,subAnchor=null){
    anchor=[ship,labels,visit,edge,subAnchor];
    const place=places[visit.placeId];
    const subs=place?.subPlaces ?? [];
    const subPlace=subPlaceId ? subs.find(s=>s.id===subPlaceId) ?? null : null;
    const resolvedSubId=subPlace?.id ?? null;
    const subSignature=subs.map(s=>s.id+':'+s.art).join(',');
    if(active===visit && playback===fromPlayback && activeSub===resolvedSubId && subBar.dataset.sig===subSignature){refit();return;}
    clearTimeout(closeTimer);clearTimeout(settleTimer);
    wall.closed();
    active=visit;
    activeSub=resolvedSubId;
    playback=fromPlayback;
    panel.inert=false;
    const parentName=placeLabel(place);
    const displayName=subPlace ? subPlace.name : parentName;
    title.textContent=displayName;
    const baseKey=visit.recordId ? visit.recordId+'--'+visit.placeId : visit.placeId;
    const key=subPlace ? baseKey+'--'+subPlace.id : baseKey;
    const record=albums[baseKey];
    const writable=Boolean(import.meta.env.DEV || portable);
    const canEdit=Boolean(record && !playback && writable);
    dateBtn.hidden=!canEdit || Boolean(subPlace);
    iconBtn.hidden=!canEdit;
    deletePlaceBtn.hidden=!canEdit;
    if(canEdit){
      dateBtn.textContent=`${record.year}年${record.month}月 ✎`;
      dateBtn.setAttribute('aria-label',`更改${parentName}点亮时间，当前 ${record.year}年${record.month}月`);
      dateBtn.title='更改点亮时间';
      dateBtn.onclick=()=>editDate?.({record,placeId:visit.placeId,key:baseKey});
      iconBtn.textContent='换图标';
      iconBtn.title='修改当前地点图标';
      if(subPlace){
        iconBtn.onclick=()=>editIcon?.({parentId:visit.placeId,subId:subPlace.id,name:subPlace.name,currentArt:subPlace.art,openKey:key});
        deletePlaceBtn.textContent='删除子地点';
        deletePlaceBtn.setAttribute('aria-label',`删除子地点 ${subPlace.name}`);
        deletePlaceBtn.title='删除此二级子地点';
        deletePlaceBtn.onclick=()=>deleteSub?.({record,parentId:visit.placeId,subPlace,key});
      } else {
        iconBtn.onclick=()=>editIcon?.({parentId:visit.placeId,subId:null,name:parentName,currentArt:place.items[0]?.art,openKey:baseKey});
        deletePlaceBtn.textContent='取消点亮';
        deletePlaceBtn.setAttribute('aria-label',`删除错误点亮的地点 ${parentName}`);
        deletePlaceBtn.title='删除错误点亮的地点';
        deletePlaceBtn.onclick=()=>deletePlace?.({record,placeId:visit.placeId,key:baseKey});
      }
    } else {
      dateBtn.onclick=null;
      iconBtn.onclick=null;
      deletePlaceBtn.onclick=null;
    }

    // Sub-place switcher strip when viewing a sub-place (switch siblings or add more)
    subBar.dataset.sig=subSignature;
    const showSubBar=!playback && Boolean(subPlace) && subs.length>1;
    subBar.hidden=!showSubBar;
    if(showSubBar){
      const chips=[];
      for(const sub of subs){
        const chip=document.createElement('button');
        chip.type='button';chip.className='subplace-chip';
        chip.setAttribute('aria-pressed',String(sub.id===resolvedSubId));
        const icon=document.createElement('img');
        icon.src=assetUrl(sub.art || 'place-mark.svg');icon.alt='';
        const txt=document.createElement('span');txt.textContent=sub.name;
        chip.append(icon,txt);
        chip.onclick=()=>selectSub?.(sub.id);
        chips.push(chip);
      }
      subBar.replaceChildren(...chips);
    } else {
      subBar.replaceChildren();
    }

    panel.setAttribute('aria-label',displayName+'旅行回忆');
    panel.toggleAttribute('data-playback',playback);
    const isSubSheet=Boolean(subPlace && !playback);
    panel.toggleAttribute('data-subplace',isSubSheet);
    floatBar.hidden=!isSubSheet;
    if(isSubSheet){
      if(titleGroup.parentElement!==floatBar)floatBar.append(titleGroup);
      if(subBar.parentElement!==floatBar)floatBar.append(subBar);
    } else {
      if(titleGroup.parentElement!==heading)heading.prepend(titleGroup);
      if(subBar.parentElement!==card)heading.after(subBar);
    }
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
    onRead(handler){pause=handler;},onClose(handler){dismiss=handler;},
    onEditDate(handler){editDate=handler;},onDeletePlace(handler){deletePlace=handler;},
    onSelectSubPlace(handler){selectSub=handler;},onAddSubPlace(handler){addSub=handler;},onDeleteSubPlace(handler){deleteSub=handler;},
    onEditIcon(handler){editIcon=handler;},
    triggerEditDate(payload){editDate?.(payload);},
    triggerDeletePlace(payload){deletePlace?.(payload);},
    triggerAddSubPlace(payload){addSub?.(payload);},
    triggerEditIcon(payload){editIcon?.(payload);},
  };
}
