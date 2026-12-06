// Let an ordinary swipe scroll natively. After the hold, take over touchmove
// before the browser starts scrolling; pointer capture alone can't do this on touch.
export function photoReorder(gallery,viewport,enabled,saveMove) {
  const dialog=gallery.closest('dialog');
  gallery.classList.add('reorderable');
  let hold, timer, frame, ghost, target;
  function cancel(){
    clearTimeout(timer);cancelAnimationFrame(frame);
    ghost?.remove();ghost=null;
    hold?.tile.classList.remove('photo-lifted');
    target?.classList.remove('photo-drop');target=null;hold=null;
  }
  function paint(autoScroll=true){
    const {x,y}=hold,rect=viewport.getBoundingClientRect();
    ghost.style.left=x+'px';ghost.style.top=y+'px';
    const inside=x>=rect.left && x<=rect.right && y>=rect.top && y<=rect.bottom;
    if(autoScroll && inside && Math.hypot(x-hold.startX,y-hold.startY)>8){
      const edge=Math.min(42,rect.height/5);
      const down=Math.max(0,(edge-(rect.bottom-y))/edge);
      const up=Math.max(0,(edge-(y-rect.top))/edge);
      viewport.scrollTop+=8*(down-up);
    }
    const tile=inside && document.elementFromPoint(x,y)?.closest('figure[data-photo-id]');
    const next=tile && tile!==hold.tile && gallery.contains(tile)?tile:null;
    if(next!==target){
      target?.classList.remove('photo-drop');target=next;target?.classList.add('photo-drop');
    }
  }
  function tick(){paint();frame=requestAnimationFrame(tick);}
  function begin(e,x,y,id){
    if(hold || !enabled() || e.target.closest('button,.photo-pin,figcaption'))return;
    const tile=e.target.closest('figure[data-photo-id]');
    if(!tile || !gallery.contains(tile))return;
    hold={tile,x,y,startX:x,startY:y,id};
    timer=setTimeout(()=>{
      if(!enabled() || !tile.isConnected){cancel();return;}
      const src=tile.querySelector('img'),rect=tile.getBoundingClientRect();
      ghost=src.cloneNode(false);ghost.removeAttribute('width');ghost.removeAttribute('height');
      ghost.alt='';ghost.className='photo-lift-preview';ghost.style.width=Math.min(104,rect.width)+'px';
      dialog.append(ghost);tile.classList.add('photo-lifted');tick();
    },380);
  }
  function move(x,y){
    if(!ghost && Math.hypot(x-hold.startX,y-hold.startY)>8){cancel();return;}
    hold.x=x;hold.y=y;
  }
  function end(x,y){
    if(!ghost){cancel();return;}
    gallery.dataset.draggedAt=String(Date.now());
    hold.x=x;hold.y=y;paint(false);
    const source=hold.tile,destination=target;
    cancel();
    if(destination && enabled()){
      const forward=Boolean(source.compareDocumentPosition(destination)&Node.DOCUMENT_POSITION_FOLLOWING);
      // Moving the existing tile lets CSS Grid assign its new span before the save responds.
      gallery.insertBefore(source,forward?destination.nextSibling:destination);
      saveMove(source.dataset.photoId,destination.dataset.photoId,forward?'after':'before').catch(()=>{});
    }
  }
  gallery.addEventListener('pointerdown',e=>{
    if(e.pointerType!=='touch' && e.isPrimary && e.button===0)begin(e,e.clientX,e.clientY,e.pointerId);
  });
  window.addEventListener('pointermove',e=>{if(hold?.id===e.pointerId && e.pointerType!=='touch')move(e.clientX,e.clientY);});
  window.addEventListener('pointerup',e=>{if(hold?.id===e.pointerId && e.pointerType!=='touch')end(e.clientX,e.clientY);});
  window.addEventListener('pointercancel',e=>{if(hold?.id===e.pointerId && e.pointerType!=='touch')cancel();});
  gallery.addEventListener('touchstart',e=>{
    if(e.touches.length!==1){cancel();return;}
    const t=e.touches[0];begin(e,t.clientX,t.clientY,'touch');
  },{passive:true});
  gallery.addEventListener('touchmove',e=>{
    if(hold?.id!=='touch')return;
    if(e.touches.length!==1 || !e.cancelable){cancel();return;}
    if(ghost)e.preventDefault();
    const t=e.touches[0];move(t.clientX,t.clientY);
  },{passive:false});
  gallery.addEventListener('touchend',e=>{
    if(hold?.id!=='touch')return;
    if(ghost && e.cancelable)e.preventDefault();
    const t=e.changedTouches[0];end(t.clientX,t.clientY);
  },{passive:false});
  gallery.addEventListener('touchcancel',cancel);
  gallery.addEventListener('contextmenu',e=>{if(hold)e.preventDefault();});
  gallery.addEventListener('dragstart',e=>{if(hold)e.preventDefault();});
  window.addEventListener('keydown',e=>{
    if(ghost && e.key==='Escape'){e.preventDefault();cancel();}
  });
  window.addEventListener('blur',cancel);
  return {cancel};
}
