import {portable,assetUrl,readJournal,writePortableEntry} from './portable-map.js';
import { mountPhotoLayout } from './photo-wall-layout.js';
import { stationAlbum, portraits } from './journal-data.js';
import { photoTile } from './photo-wall-tiles.js';
import './travel-gallery.css';
import { photoReorder } from './photo-reorder.js';
import { photoPins } from './photo-pins.js';
import { createPhotoLightbox } from './photo-lightbox.js';
import { nicknameTail, journalChoices, journalFileField, journalViewport, journalInk, toolIcon } from './journal-ui.js';

const base = import.meta.env.BASE_URL;
const writable = import.meta.env.DEV || Boolean(portable);
const ring = 'M15.6 2.9C9.9 1.2 3.8 5.2 2.8 11.3 1.5 17.2 5.7 22.8 11.6 23.3 17.4 24.2 22.9 20.2 23.3 14.1 24 8.5 20.5 3.7 15 3.1';
const strokes = {
  trash:'M8.4 10.1L17.9 9.8M11.1 8L14.6 7.8M9.8 11.8L10.5 17.9Q13.2 18.6 16.2 17.7L16.9 11.7',
  cancel:'M9.1 9.3L17 17M16.8 9.1L9 17',
};
function setIcon(button,icon,label) {
  button.setAttribute('aria-label',label);
  button.title=label;
  button.innerHTML='<svg viewBox="0 0 26 26" aria-hidden="true"><path class="wall-ring" d="'+ring+'"/><path d="'+strokes[icon]+'"/></svg>';
}
export function avatar(person) {
  if (!person.avatar) {
    const initial=document.createElement('span');
    initial.className='friend-initial';initial.textContent=nicknameTail(person.name);
    initial.setAttribute('aria-hidden','true');return initial;
  }
  const img=new Image();img.src=assetUrl(person.avatar);img.alt='';img.className='friend-avatar';return img;
}
export function partyAvatar(person){
  const member=document.createElement('span');
  member.className='party-portrait';
  member.append(avatar(person));
  return member;
}
const rosterChannel=!portable && typeof BroadcastChannel==='function' ? new BroadcastChannel('travel-roster:'+base) : null;
function notifyRoster(detail){
  window.dispatchEvent(new CustomEvent('travel-roster-saved',{detail}));
}
rosterChannel?.addEventListener('message',e=>notifyRoster(e.data));
async function postEntry(id,form) {
  const response=await fetch(base+'api/travel-journal/'+id,{method:'POST',body:form});
  if (!response.ok) throw new Error((await response.json()).error ?? '保存失败，请重试');
  return response.json();
}
async function writeEntry(id,form) {
  const entry=portable ? await writePortableEntry(id,form) : await postEntry(id,form);
  if(['person','remove-person'].includes(form.get('action'))){
    const detail={id,entry:{people:entry.people,removedPeople:entry.removedPeople}};
    notifyRoster(detail);rosterChannel?.postMessage(detail);
  }
  return entry;
}

export function mountTravelGallery(dialog,scroll,gallery,requestFit) {
  dialog.classList.add('journal-ui');
  const tools=document.createElement('header');
  tools.className='travel-wall-tools';tools.dataset.wallTools='';
  tools.innerHTML='<div class="travel-companions" role="group" aria-label="朋友们"></div><div class="travel-actions"><button data-action="person"></button><button data-action="add"></button><button data-action="comment"></button><button data-action="toggle-notes"></button><button data-action="trash"></button></div><output role="status"></output>';
  scroll.prepend(tools);
  const photoViewport=journalViewport(gallery);
  journalInk(dialog);
  const empty=document.createElement('div');
  empty.className='journal-empty';empty.hidden=true;
  const emptyMessage=document.createElement('p');
  emptyMessage.textContent='这里还没有旅行照片';
  empty.append(emptyMessage);
  if(writable){
    const firstPhoto=document.createElement('button');
    firstPhoto.type='button';firstPhoto.dataset.wallTools='';
    firstPhoto.textContent='添加第一张照片';firstPhoto.onclick=photoSheet;
    empty.append(firstPhoto);
  }
  photoViewport.append(empty);
  const companions=tools.querySelector('.travel-companions'), actions=tools.querySelector('.travel-actions');
  const nickname=document.createElement('span');
  nickname.className='friend-nickname';nickname.hidden=true;
  nickname.setAttribute('aria-hidden','true');
  tools.append(nickname);
  function hideNickname(){nickname.hidden=true;}
  function showNickname(friend){
    nickname.textContent=friend.querySelector('.friend-name').textContent;
    nickname.hidden=false;
    const center=companions.offsetLeft+friend.offsetLeft-companions.scrollLeft+friend.offsetWidth/2;
    const left=Math.max(1,Math.min(center-nickname.offsetWidth/2,tools.clientWidth-nickname.offsetWidth-1));
    nickname.style.left=left+'px';
    nickname.style.top=(companions.offsetTop+friend.offsetTop+friend.offsetHeight+2)+'px';
    nickname.style.setProperty('--tip-x',Math.max(7,Math.min(center-left,nickname.offsetWidth-7))+'px');
  }
  companions.addEventListener('scroll',hideNickname,{passive:true});
  dialog.addEventListener('pointerdown',event=>{
    if(!event.target.closest('.travel-companions .friend'))hideNickname();
  },true);
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !nickname.hidden){
      hideNickname();event.preventDefault();event.stopPropagation();
    }
  },true);
  function fitFriends() {
    if (!companions.clientWidth) return;
    hideNickname();
    if(companions.scrollWidth>companions.clientWidth)companions.tabIndex=0;
    else companions.removeAttribute('tabindex');
  }
  new ResizeObserver(fitFriends).observe(companions);
  const [personBtn,addBtn,noteBtn,hideNotesBtn,trashBtn]=actions.children;
  let notesHidden=false;
  const status=tools.querySelector('output');
  const sheet=document.createElement('dialog');
  sheet.className='journal-sheet';sheet.dataset.wallTools='';
  sheet.innerHTML='<form><header><h2></h2><button type="button" class="sheet-close"></button></header><div class="sheet-body"></div><output role="status"></output><button type="submit" class="sheet-save">保存</button></form>';
  dialog.append(sheet);
  const form=sheet.querySelector('form'), body=form.querySelector('.sheet-body'), save=form.querySelector('.sheet-save');
  const message=form.querySelector('output'), closeBtn=form.querySelector('.sheet-close');
  setIcon(closeBtn,'cancel','关闭');
  let resumeAfterDismiss;
  const dismiss=()=>{
    if(form.inert)return;
    sheet.close();
    const resume=resumeAfterDismiss;
    resumeAfterDismiss=null;
    if(dialog.open)resume?.();
  };
  closeBtn.onclick=dismiss;
  sheet.oncancel=e=>{e.preventDefault();e.stopPropagation();dismiss();};
  gallery.dataset.wallLayout='collage';gallery.dataset.ink='';
  const arrangePhotos=mountPhotoLayout(gallery);
  const lightbox=createPhotoLightbox(avatar);
  let current;
  const pins=photoPins(photoViewport,avatar,saveJournalChange,writable,personSheet);
  const reorder=writable ? photoReorder(gallery,photoViewport,
    ()=>current && !current.playback && !current.mode && !current.busy && current.album.photos.length>1 && !sheet.open &&
      !dialog.querySelector('.pin-popup:not([hidden],[data-scroll-hidden])'),
    (photo,target,side)=>{
      arrangePhotos();
      return saveJournalChange(current,{action:'move-photo',photo,target,side});
    }
  ) : null;
  const hint=document.createElement('output');
  hint.className='pin-mode-hint';hint.textContent='点照片写评论';hint.setAttribute('role','status');
  tools.append(hint);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  dialog.addEventListener('pointerdown',()=>dialog.toggleAttribute('data-pointer',true),true);
  dialog.addEventListener('keydown',()=>dialog.removeAttribute('data-pointer'),true);
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('button,summary');
    if(!button || button.disabled || button.classList.contains('wall-photo-select') || reduced.matches)return;
    button.animate([{scale:'.94'},{scale:'1.035',offset:.55},{scale:'1'}],
      {duration:205,easing:'ease-out'});
  },true);
  async function saveJournalChange(session,fields){
    if(session!==current || session.busy)throw new Error('请稍后重试');
    session.busy=true;gallery.inert=true;controls();
    const data=new FormData();
    for(const [key,value] of Object.entries(fields))if(value!=null)data.set(key,value);
    let failure;
    try{
      session.entry=await writeEntry(session.id,data);
      if(current===session){
        render();
      }
    }catch(error){
      failure=error;
      if(current===session && fields.action==='move-photo')render();
      throw error;
    }
    finally{
      if(current===session){
        session.busy=false;gallery.inert=false;controls();
        if(failure)status.textContent=failure.message;
      }
    }
  }
  function controls() {
    const {mode,selected,busy,album}=current;
    const deleting=mode==='delete';
    toolIcon(personBtn,'person','朋友们','朋友们');
    toolIcon(addBtn,deleting?'cancel':'add',deleting?'取消':'照片',deleting?'取消删除':'添加照片');
    toolIcon(noteBtn,'comment','评论','评论模式');
    noteBtn.setAttribute('aria-pressed',String(mode==='comment'));
    toolIcon(hideNotesBtn,notesHidden?'showNotes':'hideNotes',notesHidden?'显评论':'隐评论',notesHidden?'显示照片评论':'隐藏照片评论');
    hideNotesBtn.setAttribute('aria-pressed',String(notesHidden));
    toolIcon(trashBtn,deleting?'done':'trash',deleting?'确认':'删除',deleting?'删除所选照片':'删除模式');
    for (const button of actions.children) button.disabled=busy;
    noteBtn.disabled=busy || !album.photos.length || mode==='delete';
    hideNotesBtn.disabled=busy || mode==='delete';
    trashBtn.disabled=busy || !album.photos.length || (mode==='delete' && !selected.size);
    personBtn.disabled=busy || mode==='delete';
    companions.inert=busy;
    actions.hidden=!writable || current.playback;
    const addFirst=empty.querySelector('button');
    if(addFirst)addFirst.hidden=current.playback;
    status.textContent=mode==='delete'?(selected.size?'已选 '+selected.size+' 张':'选择要删除的照片'):
      '';
    gallery.toggleAttribute('data-deleting',mode==='delete');
    gallery.toggleAttribute('data-commenting',mode==='comment');
    gallery.toggleAttribute('data-notes-hidden',notesHidden);
    hint.toggleAttribute('data-visible',mode==='comment');
  }
  function render() {
    const s=current;
    reorder?.cancel();pins.close();
    s.album=stationAlbum(s.id,s.entry);
    if(sheet.open)body.querySelector('.journal-friends')?.replaceWith(friendRoster(s));
    if(s.author && !s.album.people.some(p=>p.id===s.author))s.author='';
    companions.replaceChildren(...s.album.people.map(p=>{
      const el=document.createElement('span');el.className='friend';el.tabIndex=0;
      el.onpointerenter=e=>{if(e.pointerType!=='touch')showNickname(el);};
      el.onpointerleave=e=>{if(e.pointerType!=='touch')hideNickname();};
      el.onfocus=el.onclick=()=>showNickname(el);
      el.onblur=hideNickname;
      const name=document.createElement('span');name.className='friend-name';
      name.textContent=p.name;
      el.append(avatar(p),name);
      return el;
    }));
    fitFriends();
    gallery.replaceChildren(...s.album.photos.map((photo,index)=>{
      const url=assetUrl(photo.file);
      const tile=photoTile({...photo,url},index);
      tile.dataset.photoId=photo.id;
      const notes=s.album.comments.filter(n=>n.photo===photo.id);
      const hit=document.createElement('button');hit.type='button';hit.className='wall-photo-select';
      if(s.mode==='delete'){
        hit.setAttribute('aria-label','选择照片 '+photo.name);hit.setAttribute('aria-pressed',String(s.selected.has(photo.id)));
        hit.onclick=()=>{if(s.selected.has(photo.id))s.selected.delete(photo.id);else s.selected.add(photo.id);
          hit.setAttribute('aria-pressed',String(s.selected.has(photo.id)));controls();};
      } else hit.setAttribute('aria-label','评论 '+photo.name);
      tile.append(hit);pins.attach(tile,photo,notes,s,hit);
      tile.addEventListener('click',e=>{
        if(s.mode || s.busy || e.target.closest('button,.photo-pin,.pin-popup,figcaption'))return;
        if(Date.now()-Number(gallery.dataset.draggedAt || 0)<300)return;
        lightbox.open(s.album.photos,index,notesHidden?[]:s.album.comments,s.album.authors);
      });
      return tile;
    }));
    arrangePhotos();
    empty.hidden=s.loading || !!s.error || s.album.photos.length>0;
    controls();
    if(s.revealPhoto){
      const added=gallery.querySelector('[data-photo-id="'+CSS.escape(s.revealPhoto)+'"]');
      if(added){
        const tile=added.getBoundingClientRect(),view=photoViewport.getBoundingClientRect();
        if(tile.bottom>view.bottom || tile.top<view.top)photoViewport.scrollTop+=tile.top-view.top;
      }
      s.revealPhoto=null;
    }
    pins.syncVisibility();
  }
  window.addEventListener('travel-roster-saved',({detail:{id,entry}})=>{
    if(current?.id!==id || current.busy)return;
    Object.assign(current.entry,{people:entry.people,removedPeople:entry.removedPeople});
    render();
  });
  window.addEventListener('travel-avatars-updated',()=>{
    if(current && !current.busy)render();
  });
  function setMode(mode) {
    current.mode=mode;current.selected.clear();render();

  }
  function openSheet(title,submitLabel) {
    resumeAfterDismiss=null;
    if(sheet.open)sheet.close();
    delete sheet.dataset.kind;
    sheet.setAttribute('aria-label',title);form.querySelector('h2').textContent=title;
    body.replaceChildren();message.textContent='';save.textContent=submitLabel;save.hidden=!submitLabel;
    save.disabled=false;
    form.inert=false;form.onsubmit=e=>e.preventDefault();
  }
  function submitWith(work,{keepOpen=false}={}) {
    const s=current;
    form.onsubmit=async e=>{
      e.preventDefault();if(form.inert)return;
      form.inert=true;message.textContent='正在保存…';
      try {
        await work(s);
        if(current===s){render();if(!keepOpen)sheet.close();}
      } catch(error){if(current===s){render();message.textContent=error.message;}}
      finally{if(current===s)form.inert=false;}
    };
  }
  function friendRoster(session) {
    const list=document.createElement('div');
    list.className='journal-friends';list.setAttribute('role','group');list.setAttribute('aria-label','已添加的朋友');
    function draw(){
      list.replaceChildren(...session.album.people.map(person=>{
        const row=document.createElement('div');
        const name=document.createElement('span');name.textContent=person.name;
        const remove=document.createElement('button');remove.type='button';
        const label='移除'+person.name;
        remove.setAttribute('aria-label',label);remove.title=label;
        remove.innerHTML='<svg viewBox="0 0 26 26" aria-hidden="true"><path d="'+strokes.trash+'"/></svg>';
        remove.onclick=async()=>{
          if(form.inert)return;
          form.inert=true;
          try{
            const data=new FormData();data.set('action','remove-person');data.set('person',person.id);
            session.entry=await writeEntry(session.id,data);
            if(session!==current)return;
            render();message.textContent='已移除'+person.name;
          }catch(error){if(session===current)message.textContent=error.message;}
          finally{if(session===current)form.inert=false;}
        };
        const avatarBtn=document.createElement('button');avatarBtn.type='button';
        avatarBtn.className='friend-avatar-edit';
        avatarBtn.textContent='换头像';
        avatarBtn.onclick=()=>{
          sheet.close();
          window.dispatchEvent(new Event('travel-open-avatar-manager'));
        };
        row.append(avatar(person),name,avatarBtn,remove);
        return row;
      }));
    }
    draw();return list;
  }
  function personSheet(after) {
    openSheet('朋友们','添加');
    body.innerHTML='<label>昵称<input name="nickname" required autocomplete="off"></label><label>头像<select name="preset"></select></label><label>或上传自己的头像<input name="image" type="file" accept="image/*"></label>';
    const heading=document.createElement('h3');
    heading.className='friend-form-title';heading.textContent='添加好友';
    body.prepend(friendRoster(current),heading);
    const preset=form.elements.preset;
    preset.add(new Option('使用昵称尾字',''));
    for(const name of portraits)preset.add(new Option(name,name));
    let suggestedName='';
    preset.onchange=()=>{
      const nickname=form.elements.nickname;
      if(!nickname.value || nickname.value===suggestedName)nickname.value=preset.value;
      suggestedName=preset.value;
    };
    const file=form.elements.image;
    journalChoices(preset,name=>name ? avatar({name,avatar:'avatars/'+name+'.webp'}) : null);
    journalFileField(file,'上传头像');
    preset.addEventListener('change',()=>{file.value='';file.dispatchEvent(new Event('change'));});
    file.addEventListener('change',()=>{
      if(file.files.length)body.querySelectorAll('.journal-choices button').forEach(btn=>btn.setAttribute('aria-pressed','false'));
    });
    const s=current;
    let requestId=crypto.randomUUID();
    submitWith(async()=>{
      const data=new FormData(form);data.set('requestId',requestId);data.set('action','person');data.set('name',data.get('nickname'));
      s.entry=await writeEntry(s.id,data);
      const added=s.entry.people.find(person=>person.requestId===requestId);
      s.author=added.id;
      if(current!==s)return;
      requestId=crypto.randomUUID();
      form.reset();
      preset.dispatchEvent(new Event('change'));
      message.textContent='已添加'+added.name;
      resumeAfterDismiss=after;
    },{keepOpen:true});
    sheet.showModal();
    if(current.album.people.length)closeBtn.focus({preventScroll:true});
    else form.elements.nickname.focus();
  }
  function photoSheet() {
    openSheet('添加照片','保存');
    body.innerHTML='<label>照片<input name="images" type="file" accept="image/*" multiple required></label>';
    journalFileField(form.elements.images,'选择照片');
    let pending=[];
    const input=form.elements.images;
    save.disabled=true;
    input.onchange=()=>{
      pending=Array.from(input.files,file=>({file,token:crypto.randomUUID()}));
      save.disabled=!pending.length;message.textContent='';
    };
    submitWith(async s=>{
      const count=pending.length;
      const failed=[];
      for(const item of pending) {
        const data=new FormData();data.set('action','photo');data.set('image',item.file);
        data.set('requestId',item.token);
        message.textContent='正在保存 '+item.file.name;
        try {
          s.entry=await writeEntry(s.id,data);
          s.revealPhoto=s.entry.photos.find(photo=>photo.requestId===item.token)?.id;
        }
        catch(error){failed.push({...item,error:error.message});}
      }
      pending=failed;
      if(failed.length)throw new Error(failed.length+' 张未保存。'+failed[0].file.name+'：'+failed[0].error);
      if(current===s){
        input.value='';input.dispatchEvent(new Event('change'));
        message.textContent='已添加 '+count+' 张照片';
      }
    },{keepOpen:true});
    sheet.showModal();
  }
  personBtn.onclick=()=>personSheet();
  noteBtn.onclick=()=>{
    if(current.mode!=='comment' && notesHidden){notesHidden=false;}
    setMode(current.mode==='comment'?'':'comment');
  };
  hideNotesBtn.onclick=()=>{
    notesHidden=!notesHidden;
    if(notesHidden){
      pins.close(false);
      if(current.mode==='comment')current.mode='';
    }
    controls();
  };
  addBtn.onclick=()=>{if(current.mode==='delete')setMode('');else photoSheet();};
  trashBtn.onclick=async()=>{
    const s=current;
    if(s.mode!=='delete'){setMode('delete');return;}
    s.busy=true;gallery.inert=true;controls();
    try{
      const data=new FormData();data.set('action','delete');for(const id of s.selected)data.append('photo',id);
      s.entry=await writeEntry(s.id,data);
      if(current===s)setMode('');
    } catch(error){if(current===s)s.error=error.message;}
    finally{if(current===s){s.busy=false;gallery.inert=false;controls();if(s.error){status.textContent=s.error;s.error='';}}}
  };
  function revealNotes(){
    if(current?.settled && !current.loading){
      pins.syncVisibility();
      gallery.removeAttribute('data-notes-pending');
    }
  }
  const contentObserver=new ResizeObserver(requestFit);
  for(const el of [tools,gallery,empty])contentObserver.observe(el);
  return {
    contentHeight(){
      const header=tools.offsetHeight+parseFloat(getComputedStyle(tools).marginBottom);
      // The viewport is capped by the shell. Measure its independently sized contents.
      if(!gallery.childElementCount)return header+Math.max(80,empty.offsetHeight);
      const style=getComputedStyle(gallery);
      return header+gallery.offsetHeight+parseFloat(style.marginTop)+parseFloat(style.marginBottom);
    },
    scrollElement:photoViewport,
    settled(){if(current){current.settled=true;revealNotes();}},
    closing(){if(current)current.settled=false;},
    async opened(id,{playback=false, manifest}={}) {
      companions.scrollLeft=0;
      gallery.setAttribute('data-notes-pending','');
      const s=current={id,playback,entry:{},album:stationAlbum(id),author:'',mode:'',selected:new Set(),loading:true,busy:true};
      gallery.inert=false;render();
      try{
        if(!manifest)manifest=await readJournal();
        s.entry=manifest[id] ?? {};
      } catch(error){s.error=error.message;}
      finally {if(current===s){s.loading=false;s.busy=false;render();revealNotes();if(s.error)status.textContent=s.error;}}
    },
    closed(){hideNickname();reorder?.cancel();pins.close();if(sheet.open)sheet.close();current=null;},
  };
}
