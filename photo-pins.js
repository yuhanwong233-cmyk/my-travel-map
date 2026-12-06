import './photo-pins.css';

const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const inkPath='M9 2.4 Q46 .9 91 2.1 Q98 2.1 98 9 L97.7 23 Q98 30 90 30.4 L17 30.7 Q12 34.8 5 38 L7 30.6 Q2 30 2 24 L2.3 9 Q2 3.1 9 2.4Z';

const hideGap=8, revealGap=18;

function updateEdgeState(element,gap,availableGap=Infinity) {
  const wasHidden=element.hasAttribute('data-scroll-hidden');
  const threshold=Math.min(wasHidden ? revealGap : hideGap,availableGap);
  const hidden=gap<threshold;
  if(hidden!==wasHidden)element.toggleAttribute('data-scroll-hidden',hidden);
  return hidden;
}

function point(tile,event) {
  const box=tile.getBoundingClientRect();
  if(event.detail===0 && event.type==='click')return {x:.5,y:.5};
  return {x:clamp((event.clientX-box.left)/box.width,0,1),y:clamp((event.clientY-box.top)/box.height,0,1)};
}
function positionPin(pin,{x,y}) {
  pin.style.setProperty('--pin-room',Math.max(x,1-x)*100+'cqw');
  pin.style.left=x*100+'%';pin.style.top=y*100+'%';
  pin.toggleAttribute('data-left',x>.5);pin.toggleAttribute('data-down',y<.5);
}
function mark(tile,position,person,avatar,label,text){
  const pin=document.createElement('span');
  pin.className='photo-pin';positionPin(pin,position);
  const button=document.createElement('button');
  button.type='button';button.setAttribute('aria-label',label);
  button.innerHTML='<svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="'+inkPath+'"/></svg>';
  if(person)button.append(avatar(person));
  const excerpt=document.createElement('span');excerpt.className='pin-excerpt';excerpt.textContent=text;
  button.append(excerpt);pin.append(button);tile.append(pin);
  return {pin,button};
}
function glyph(label,character,handler) {
  const button=document.createElement('button');
  button.type='button';button.setAttribute('aria-label',label);button.title=label;
  button.textContent=character;button.onclick=handler;return button;
}

const symbols={
  check:'M5.5 12.5q2.2 1.9 4.2 4.5 3.8-5.1 9-10',
  cross:'M7 7.6q4.2 4 10 9.4 M16.6 7q-5 4.4-9.4 10',
  pencil:'M4.1 19.8l1.1-5.5L15.9 3.9q1.1-1 2.2.1l2 2q.8.9-.2 2L9.7 18.4l-5.6 1.4Z M13.9 6l4.1 4 M5.4 14.4l4.1 3.7',
  trash:'M4.7 7.9q7-.5 14.8-.3 M9.4 6.9l.7-2.1 4-.1 1 2.1 M6.9 9.9l.9 9.2q3.4.9 8.8-.1l.9-9.4 M10.4 11.6l.3 4.9 M14.3 11.3l-.3 5.1',
  down:'M6.5 9.8q2.4 2 5.7 5l5.4-5.5'
};
function drawnIcon(symbol,ring=false) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  svg.innerHTML=(ring?'<path d="M12 2.5C6.7 2.1 2.4 6.5 2.6 12.4c.1 5.3 4.4 9.3 9.8 9.1 5.9-.3 9.1-4.9 8.9-10.3-.3-4.9-4.2-8.4-8.8-8.5"/>':'')+
    '<path d="'+symbols[symbol]+'"/>';
  return svg;
}
function personPicker(people,initial,avatar,choose) {
  const picker=document.createElement('details');picker.className='pin-picker';
  const trigger=document.createElement('summary');trigger.setAttribute('aria-label','评论署名，'+initial.name);
  const list=document.createElement('div');list.className='pin-people';list.setAttribute('role','group');list.setAttribute('aria-label','朋友们');
  function display(person){
    trigger.replaceChildren(avatar(person),document.createTextNode(person.name),drawnIcon('down'));
    trigger.setAttribute('aria-label','评论署名，'+person.name);
    for(const item of list.children)item.setAttribute('aria-pressed',String(item.dataset.id===person.id));
  }
  for(const person of people){
    const item=glyph(person.name,'',()=>{
      choose(person);display(person);picker.open=false;trigger.focus({preventScroll:true});
    });
    item.dataset.id=person.id;item.append(avatar(person),document.createTextNode(person.name));list.append(item);
  }
  picker.onkeydown=e=>{
    if(e.key==='Escape' && picker.open){e.preventDefault();e.stopPropagation();picker.open=false;trigger.focus();}
  };
  display(initial);picker.append(trigger,list);return picker;
}

export function photoPins(viewport,avatar,mutate,writable,addPerson) {
  const frame=viewport.parentElement;
  const popup=document.createElement('section');
  popup.className='pin-popup';popup.dataset.wallTools='';popup.hidden=true;
  popup.tabIndex=-1;popup.setAttribute('role','group');popup.setAttribute('aria-label','照片留言');frame.append(popup);
  const ns='http://www.w3.org/2000/svg';
  const shell=document.createElementNS(ns,'svg'),outline=document.createElementNS(ns,'path');
  shell.setAttribute('aria-hidden','true');shell.classList.add('pin-shell');shell.append(outline);
  let anchor,temporary=false,exitMotion,openingScroll=0;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function close(animate=true){
    if(!anchor)return;
    if(temporary)anchor.remove();
    else anchor?.querySelector('button')?.setAttribute('aria-expanded','false');
    temporary=false;anchor=null;
    if(!animate || reduced.matches){popup.hidden=true;return;}
    popup.inert=true;
    exitMotion=popup.animate([
      {scale:getComputedStyle(popup).scale,opacity:getComputedStyle(popup).opacity},
      {scale:'1.025',opacity:1,offset:.23},
      {scale:'.84',opacity:0}
    ],{duration:190,easing:'ease-in-out',fill:'forwards'});
    exitMotion.onfinish=()=>{
      popup.hidden=true;popup.inert=false;exitMotion.cancel();exitMotion=null;
    };
  }
  // While reading a note, the first tap on blank paper dismisses just that note.
  const dialog=frame.closest('dialog');
  const outside=e=>anchor && !popup.hasAttribute('data-scroll-hidden') && !popup.inert && !e.target.closest('.pin-popup,.photo-pin,.travel-wall-tools,.journal-sheet');
  dialog.addEventListener('pointerdown',e=>{if(outside(e))e.stopPropagation();},true);
  dialog.addEventListener('click',e=>{
    if(outside(e)){e.stopPropagation();close();}
    else if(anchor && e.target.closest('.travel-wall-tools'))close();
  },true);
  function place(){
    if(!anchor || !anchor.isConnected || popup.hidden)return;
    const box=frame.getBoundingClientRect();
    const button=anchor.querySelector('button'), origin=anchor.getBoundingClientRect();
    if(!box.height)return;
    const ratio=frame.clientHeight/box.height;
    const right=!anchor.hasAttribute('data-left'),down=anchor.hasAttribute('data-down');
    // Use layout coordinates so the entry and edge animations cannot move the measured tip.
    const x=(origin.left-box.left)*ratio+button.offsetLeft+button.offsetWidth*(right ? .95 : .05);
    const y=(origin.top-box.top)*ratio+button.offsetTop+button.offsetHeight*(down ? .95 : .05);
    const w=popup.offsetWidth,h=popup.offsetHeight,frameHeight=frame.clientHeight;
    const left=clamp(x-w*(right ? .76 : .24),2,frame.clientWidth-w-2);
    const above=down?0:9,below=down?9:0;
    const room=Math.max(0,(frameHeight-h-above-below)/2);
    const inset=Math.min(revealGap+1,room);
    const travel=viewport.scrollTop-openingScroll;
    const preferred=down?y-h-below:y+above;
    // Fit once at the opening position, then let the expanded outline travel with the photo.
    const restingTop=clamp(preferred+travel,inset+above,frameHeight-inset-h-below)-travel;
    const gap=Math.min(restingTop-above,frameHeight-restingTop-h-below);
    updateEdgeState(popup,gap,room);
    const top=clamp(restingTop,above,frameHeight-h-below);
    const offset=right?8:-8;
    const tail=clamp(x-left-offset,right?w/2:17,right?w-17:w/2);
    const pointX=tail+offset,pointY=down?h+9:-9;
    popup.style.left=left+'px';popup.style.top=top+'px';
    popup.style.transformOrigin=pointX+'px '+pointY+'px';
    const picker=popup.querySelector('.pin-picker');
    if(picker){
      const rowTop=top+picker.offsetTop;
      const belowRow=frame.clientHeight-rowTop-picker.offsetHeight-4;
      const aboveRow=rowTop-4;
      const up=belowRow<110 && aboveRow>belowRow;
      picker.toggleAttribute('data-up',up);
      picker.style.setProperty('--menu-room',Math.max(1,up?aboveRow:belowRow)+'px');
    }
    const upper=down?'':`L${tail-5} 2 L${pointX} ${pointY} L${tail+6} 2`;
    const lower=down?`L${tail+6} ${h-2} L${pointX} ${pointY} L${tail-5} ${h-2}`:'';
    shell.setAttribute('viewBox',`0 0 ${w} ${h}`);
    outline.setAttribute('d',`M12 2.5 ${upper} Q${w*.7} 1 ${w-12} 2
      Q${w-.8} 2.5 ${w-2.3} 14 Q${w-3.4} ${h*.58} ${w-2} ${h-14} Q${w-1} ${h-2.5} ${w-13} ${h-2}
      ${lower} Q${w*.25} ${h-.5} 11 ${h-2} Q1.5 ${h-1} 2.6 ${h-12}
      Q1.3 ${h*.46} 3 12 Q3.3 3 12 2.5Z`);
  }
  function syncVisibility(){
    const bounds=viewport.getBoundingClientRect();
    if(!bounds.height)return;
    const ratio=viewport.clientHeight/bounds.height;
    const remaining=viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop;
    for(const pin of viewport.querySelectorAll('.photo-pin')){
      if(pin.classList.contains('dragging'))continue;
      const button=pin.firstElementChild;
      const top=(pin.getBoundingClientRect().top-bounds.top)*ratio+button.offsetTop;
      const bottom=viewport.clientHeight-top-button.offsetHeight;
      // At a scroll limit an edge note can have less than the normal reveal clearance.
      const reachable=top<bottom ? top+viewport.scrollTop : bottom+remaining;
      const hidden=updateEdgeState(pin,Math.min(top,bottom),reachable-.5);
      if(pin.inert!==hidden)pin.inert=hidden;
    }
    place();
  }
  viewport.addEventListener('scroll',syncVisibility,{passive:true});
  const size=new ResizeObserver(syncVisibility);
  size.observe(frame);size.observe(viewport.firstElementChild);size.observe(popup);
  function open(pin,photo,note,person,editing,session,isNew=false){
    if(anchor===pin && !editing){close();return;}
    close(false);
    exitMotion?.cancel();exitMotion=null;
    openingScroll=viewport.scrollTop;
    popup.removeAttribute('data-scroll-hidden');
    anchor=pin;temporary=isNew;popup.inert=false;popup.hidden=false;
    const trigger=pin.querySelector('button');trigger.setAttribute('aria-expanded','true');
    const cancel=()=>{close();if(trigger.isConnected)trigger.focus({preventScroll:true});};
    const head=document.createElement('div');head.className='pin-pop-head';
    let selected=person;
    if(editing && person){
      const friends=session.album.people;
      const options=friends.some(p=>p.id===person.id)?friends:[person,...friends];
      head.append(personPicker(options,person,avatar,p=>{selected=p;}));
    }else if(isNew){
      const add=glyph('添加朋友','添加朋友',()=>{
        const draft=field.value;
        addPerson(()=>{
          const target=Array.from(viewport.querySelectorAll('figure')).find(tile=>tile.dataset.photoId===photo.id);
          const author=session.album.people.find(p=>p.id===session.author);
          if(!target || !author)return;
          const {pin}=mark(target,note.position,author,avatar,'新留言','');
          open(pin,photo,{...note,text:draft},author,true,session,true);
        });
      });
      head.append(add);
    }else if(person){
      const name=document.createElement('span');name.textContent=person.name;head.append(avatar(person),name);
    }
    const field=document.createElement(editing?'textarea':'p');
    const status=document.createElement('output');status.setAttribute('role','status');
    async function save(action,values){
      popup.inert=true;
      try{await mutate(session,{action,photo:photo.id,comment:note.id,...values});}
      catch(e){status.textContent=e.message;}
      finally{popup.inert=false;}
    }
    const actions=document.createElement('div');actions.className='pin-actions';
    head.append(actions);
    if(editing){
      const dismiss=glyph('收起留言','',cancel);dismiss.append(drawnIcon('cross',true));actions.append(dismiss);
      field.setAttribute('aria-label','留言');field.rows=2;field.placeholder='写评论…';field.value=note.text;
      const publish=()=>{
        if(!selected){head.querySelector('select,button')?.focus();status.textContent='请选择人物';return;}
        status.textContent='';
        if(!field.value.trim()){field.focus();return;}
        save(isNew?'comment':'edit-comment',{text:field.value,author:selected.id,
          ...(isNew?{...note.position,requestId:note.requestId}:{})});
      };
      const submit=glyph('保存留言','',publish);submit.append(drawnIcon('check',true));actions.append(submit);
      field.onkeydown=e=>{if(e.key==='Enter' && (e.ctrlKey||e.metaKey) && !e.isComposing){e.preventDefault();publish();}};
    }else{
      field.textContent=note.text;
      if(writable && !session.playback){
        const edit=glyph('编辑留言','',()=>open(pin,photo,note,person,true,session));
        edit.append(drawnIcon('pencil'));actions.append(edit);
        const remove=glyph('删除留言','',()=>{
          remove.replaceChildren(drawnIcon('check',true));remove.title='确认删除';
          remove.setAttribute('aria-label','确认删除留言');status.textContent='确认删除？';
          remove.onclick=()=>save('delete-comment',{});
        });
        remove.append(drawnIcon('trash'));actions.append(remove);
      }
    }
    popup.replaceChildren(shell,head,field,status);place();
    popup.onclick=e=>{const picker=head.querySelector('details[open]');if(picker && !picker.contains(e.target))picker.open=false;};
    if(editing)field.focus({preventScroll:true});else popup.focus({preventScroll:true});
    popup.onkeydown=e=>{
      if(e.key==='Escape' && !e.isComposing){e.preventDefault();e.stopPropagation();cancel();}
    };
  }

  function attach(tile,photo,notes,session,hit) {
    const commenting=session.mode==='comment';
    tile.classList.add('pinned-photo');tile.dataset.photoId=photo.id;
    if(session.mode==='delete')return;
    if(hit)hit.onclick=e=>{
      if(!commenting || session.busy)return;
      const person=session.album.people[0];
      const position=point(tile,e);
      const note={text:'',position,requestId:crypto.randomUUID()};
      const {pin,button}=mark(tile,position,person,avatar,'新留言','');
      open(pin,photo,note,person,true,session,true);button.onclick=()=>popup.querySelector('textarea')?.focus();
    };
    notes.forEach((note,i)=>{
      const person=session.album.authors.find(p=>p.id===note.author);
      if(!person)return;
      // Old notes have no anchor. Lay them out until their first explicit move.
      const initial=note.position??{x:i%2?.96:.04,y:clamp(.93-Math.floor(i/2)*.28,.1,.93)};
      const {pin,button}=mark(tile,initial,person,avatar,person.name+'的留言',note.text);
      button.setAttribute('aria-expanded','false');
      let drag,suppress=false;
      button.onclick=()=>{
        if(suppress){suppress=false;return;}
        if(!session.busy)open(pin,photo,note,person,writable && commenting,session);
      };
      if(!writable || session.playback)return;
      const nextPosition=e=>{
        const rect=tile.getBoundingClientRect();
        return {x:clamp(initial.x+(e.clientX-drag.x)/rect.width,0,1),y:clamp(initial.y+(e.clientY-drag.y)/rect.height,0,1)};
      };
      button.onpointerdown=e=>{
        if(!e.isPrimary || e.button!==0 || session.busy)return;
        suppress=false;drag={x:e.clientX,y:e.clientY,id:e.pointerId,moved:false};
        button.setPointerCapture(e.pointerId);
      };
      button.onpointermove=e=>{
        if(!drag || drag.id!==e.pointerId)return;
        if(!drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)return;
        if(!drag.moved){close();drag.moved=true;pin.classList.add('dragging');}
        positionPin(pin,nextPosition(e));
      };
      button.onpointerup=async e=>{
        if(!drag || drag.id!==e.pointerId)return;
        const pos=nextPosition(e);suppress=drag.moved;drag=null;pin.classList.remove('dragging');
        if(!suppress)return;
        try{await mutate(session,{action:'move-comment',photo:photo.id,comment:note.id,...pos});}
        catch{positionPin(pin,initial);}
      };
      function cancelDrag(){
        if(!drag)return;
        drag=null;suppress=false;pin.classList.remove('dragging');positionPin(pin,initial);syncVisibility();
      }
      button.onpointercancel=cancelDrag;
      button.onlostpointercapture=cancelDrag;
    });
  }
  return {attach,close,syncVisibility};
}
