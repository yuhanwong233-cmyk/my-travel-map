import {readJournal} from './portable-map.js';
import { albums } from './places.js';
import { stationAlbum } from './journal-data.js';
import { partyAvatar } from './travel-gallery.js';

export function mountMapHud(timeline){
  const hud=document.createElement('aside');
  hud.className='map-hud';hud.setAttribute('aria-label','旅行小队与方向');
  hud.innerHTML='<div class="map-party" role="group" aria-label="旅行小队"></div><svg role="img" aria-label="北方" viewBox="0 0 44 55"><text x="22" y="11" text-anchor="middle">N</text><path d="m22 16 4.2 14 13 5-13.5 3.3L21.8 51l-3.9-13.2L5 34.9l13.3-4.5Z" fill="var(--map-paper)"/><path d="m22 16 4.2 14-4.3 5-3.6-4.6Z" fill="#da6553"/></svg>';
  timeline.before(hud);
  const party=hud.querySelector('.map-party');
  function closePersona(event){
    const open=party.querySelector('details[open]');
    if(!open)return;
    if(event.type==='keydown'){
      if(event.key!=='Escape')return;
      open.querySelector('summary').focus();
    }else if(open.contains(event.target))return;
    open.open=false;
  }
  document.addEventListener('pointerdown',closePersona,true);
  document.addEventListener('keydown',closePersona);
  function render(people){
    party.replaceChildren(...people.slice(0,5).map(person=>{
      const face=partyAvatar(person);
      const openBtn=document.createElement('button');
      openBtn.type='button';
      openBtn.className='party-avatar-btn';
      openBtn.setAttribute('aria-label',person.name+'（点击定制头像）');
      openBtn.title=person.name+' · 点击定制头像';
      openBtn.append(face);
      openBtn.onclick=()=>window.dispatchEvent(new Event('travel-open-avatar-manager'));
      if(!person.persona)return openBtn;
      const profile=document.createElement('details');
      profile.className='party-profile';profile.name='map-party-profile';
      const trigger=document.createElement('summary');
      trigger.setAttribute('aria-label',person.name+'的旅行人格');
      profile.addEventListener('pointerenter',event=>{
        if(event.pointerType==='mouse')profile.open=true;
      });
      profile.addEventListener('pointerleave',event=>{
        if(event.pointerType==='mouse')profile.open=false;
      });
      trigger.addEventListener('click',event=>{
        if(event.pointerType==='mouse' && event.detail){
          event.preventDefault();
          window.dispatchEvent(new Event('travel-open-avatar-manager'));
        }
      });
      face.removeAttribute('title');
      trigger.append(face);
      const card=document.createElement('div');
      card.className='party-persona';
      const nickname=document.createElement('strong');
      nickname.textContent=person.name;
      const trait=document.createElement('span');
      trait.textContent=person.persona;
      card.append(nickname,trait);
      profile.append(trigger,card);
      return profile;
    }));
  }
  const entries={};
  function update(){
    const friends=new Map();
    for(const key of Object.keys(albums)){
      for(const person of stationAlbum(key,entries[key]).people){
        const previous=friends.get(person.name);
        if(!previous?.avatar)friends.set(person.name,person);
      }
    }
    render([...friends.values()]);
  }
  update();
  const edited=new Set();
  window.addEventListener('travel-roster-saved',({detail:{id,entry}})=>{
    edited.add(id);entries[id]=entry;update();
  });
  window.addEventListener('travel-trips-updated',()=>{
    readJournal().then(saved=>{
      for(const key of Object.keys(entries))delete entries[key];
      Object.assign(entries,saved);
      update();
    }).catch(()=>{ update(); });
  });
  readJournal().then(saved=>{
    for(const [id,entry] of Object.entries(saved))if(!edited.has(id))entries[id]=entry;
    update();
  }).catch(()=>{});
}
