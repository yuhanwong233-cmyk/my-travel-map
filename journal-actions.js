import { portraits, stationAlbum } from './journal-data.js';

function invalid(message) { throw Object.assign(new Error(message),{status:400}); }
function value(form,key) { return String(form.get(key) ?? '').trim(); }

function notePosition(form) {
  const coordinates=['x','y'].map(key=>value(form,key));
  if(coordinates.some(raw=>!raw || !Number.isFinite(Number(raw)) || Number(raw)<0 || Number(raw)>1)) invalid('留言位置超出照片范围');
  return {x:Number(coordinates[0]),y:Number(coordinates[1])};
}

export async function editAlbum(place,entry,form,{id,imageAsset,legacyId,removeAsset}) {
  entry.people ??= [];
  entry.photos ??= [];
  entry.comments ??= [];
  entry.hidden ??= [];
  const {people,photos}=stationAlbum(place,entry);
  const action=value(form,'action'), token=value(form,'requestId'), author=value(form,'author');
  if(token && [entry.photos,entry.comments,entry.people].some(items=>items.some(item=>item.requestId===token)))return entry;
  if(author && action!=='edit-comment' && !people.some(person=>person.id===author))invalid('请重新选择本站朋友');
  if (action==='photo' || action==='legacy') {
    const file = form.get('image');
    let photoId = id;
    if (action==='legacy') {
      if (!file?.size) invalid('缺少原照片');
      photoId = await legacyId(file,value(form,'oldId'));
      if (entry.photos.some(photo=>photo.id===photoId) || entry.hidden.includes(photoId)) return entry;
    }
    const asset = await imageAsset(file,2048);
    entry.photos.push({id:photoId,name:file.name,author,requestId:token,...asset});
  } else if (action==='person') {
    const name = value(form,'name');
    if (!name || people.some(person=>person.name===name)) invalid('请输入本站尚未使用的昵称');
    const preset = value(form,'preset');
    const file = form.get('image');
    const avatar = file?.size ? (await imageAsset(file,192)).file :
      portraits.includes(preset) ? 'avatars/'+preset+'.webp' : '';
    entry.people.push({id,name,avatar,requestId:token});
  } else if (action==='move-photo') {
    const photo=value(form,'photo'),target=value(form,'target'),side=value(form,'side');
    if(side!=='before' && side!=='after')invalid('请选择照片的放置位置');
    const order=photos.map(p=>p.id);
    if(photo===target || !order.includes(photo) || !order.includes(target))invalid('照片已变化，请重新打开相册');
    order.splice(order.indexOf(photo),1);
    order.splice(order.indexOf(target)+(side==='after'?1:0),0,photo);
    entry.photoOrder=order;
  } else if (action==='swap-photos') {
    const order=photos.map(photo=>photo.id);
    const from=order.indexOf(value(form,'photo')),to=order.indexOf(value(form,'target'));
    if(from<0 || to<0 || from===to)invalid('照片已变化，请重新打开相册');
    // A repeated drop must not swap the pair back.
    if((from<to)!==(value(form,'sourceBefore')==='true'))return entry;
    [order[from],order[to]]=[order[to],order[from]];
    entry.photoOrder=order;
  } else if (action==='remove-person') {
    const person=value(form,'person');
    const removed=entry.removedPeople ??= [];
    if(removed.includes(person))return entry;
    if(!people.some(p=>p.id===person))invalid('这位朋友不在本站名单中');
    removed.push(person);
  } else if (action==='comment') {
    const photo = value(form,'photo'), text = value(form,'text');
    if (!author || !text || !photos.some(item=>item.id===photo)) invalid('请选照片、署名并填写评论');
    const position=form.has('x') || form.has('y') ? notePosition(form) : undefined;
    entry.comments.push({id,photo,author,text,position,requestId:token});
  } else if (action==='move-comment' || action==='edit-comment') {
    const note=entry.comments.find(item=>item.id===value(form,'comment') && item.photo===value(form,'photo'));
    if(!note)invalid('这条留言已移除，请重新打开照片');
    if(action==='move-comment')note.position=notePosition(form);
    else {
      const text=value(form,'text');
      if(!text || !author)invalid('请选择署名并填写留言');
      if(author!==note.author && !people.some(person=>person.id===author))invalid('请重新选择本站朋友');
      note.text=text;note.author=author;
    }
  } else if (action==='delete-comment') {
    const photo = value(form,'photo'), commentId = value(form,'comment');
    if (!photo || !commentId) invalid('请选择要删除的评论');
    const note = entry.comments.find(item=>item.id===commentId);
    if (!note) return entry;
    if (note.photo!==photo) invalid('这条评论属于其他照片');
    entry.comments = entry.comments.filter(item=>item.id!==commentId);
  } else if (action==='delete') {
    const ids = new Set(form.getAll('photo'));
    if (!ids.size || [...ids].some(key=>!photos.some(photo=>photo.id===key))) invalid('照片已变化，请重新打开');
    for (const photo of entry.photos.filter(photo=>ids.has(photo.id))) {
      for (const file of [photo.file,photo.preview].filter(Boolean)) removeAsset(file);
    }
    entry.hidden.push(...ids);
    if(entry.photoOrder)entry.photoOrder=entry.photoOrder.filter(id=>!ids.has(id));
    entry.photos = entry.photos.filter(photo=>!ids.has(photo.id));
    entry.comments = entry.comments.filter(note=>!ids.has(note.photo));
  } else invalid('未知操作');
  return entry;
}
