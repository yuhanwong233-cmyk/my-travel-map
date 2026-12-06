import { albums } from './places.js';
export const portraits=[];
export function stationAlbum(id,journal={}){
  const originalPeople=(albums[id]?.friends ?? []).map(name=>({id:name,name,avatar:''}));
  const authors = [...originalPeople,...(journal.people ?? [])];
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
