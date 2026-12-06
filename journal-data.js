import initialAvatars from './data/avatars.json' with {type:'json'};
import { albums } from './places.js';

const stateNode = typeof document !== 'undefined' ? document.querySelector('#travel-state') : null;
const portableState = stateNode?.textContent ? JSON.parse(stateNode.textContent) : null;

export const portraits=[];
export const memberAvatars = structuredClone(portableState?.memberAvatars ?? initialAvatars);

export function applyMemberAvatars(next = {}) {
  for (const key of Object.keys(memberAvatars)) delete memberAvatars[key];
  Object.assign(memberAvatars, structuredClone(next));
}

export function stationAlbum(id,journal={}){
  const originalPeople=(albums[id]?.friends ?? []).map(name=>({
    id:name,
    name,
    avatar:memberAvatars[name] || '',
  }));
  const journalPeople=(journal.people ?? []).map(person=>({
    ...person,
    avatar:memberAvatars[person.name] || person.avatar || '',
  }));
  const authors = [...originalPeople,...journalPeople];
  const removedPeople = new Set(journal.removedPeople ?? []);
  const removed = new Set(journal.hidden ?? []);
  const photos=[...(journal.photos ?? [])].filter(photo=>!removed.has(photo.id));
  if(journal.photoOrder?.length){
    const rank=new Map(journal.photoOrder.map((id,index)=>[id,index]));
    // Stable sort keeps newly added, unranked photos in upload order.
    photos.sort((a,b)=>(rank.get(a.id) ?? Infinity)-(rank.get(b.id) ?? Infinity));
  }
  return {
    authors,
    people:authors.filter(person=>!removedPeople.has(person.id)),
    photos,
    comments:journal.comments ?? [],
  };
}
