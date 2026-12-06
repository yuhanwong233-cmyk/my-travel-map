import assert from 'node:assert/strict';
import {stat,readFile} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';
import catalog from '../data/destinations.json' with {type:'json'};
import records from '../data/trips.json' with {type:'json'};
import {albums} from '../places.js';
import {readPublishedLayout} from '../layout-data.js';
import layout from '../home-layout.json' with {type:'json'};

const root=resolve(import.meta.dirname,'../public');
const slug=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function unique(list,what){
  assert.equal(new Set(list).size,list.length,what+'重复');
}
async function checkArt(file){
  assert.equal(typeof file,'string','素材须填写相对 public 的文件名');
  const path=resolve(root,file),rel=relative(root,path);
  assert(rel && !rel.startsWith('..') && !isAbsolute(file),'素材路径超出 public');
  assert((await stat(path)).isFile(),'缺少素材 '+file);
}
unique(catalog.map(p=>p.id),'地点 ID');
unique(records.map(t=>t.id),'旅行 ID');
for(const p of catalog){
  assert(slug.test(p.id) && p.name && p.region,'地点缺少标识或名称');
  assert(p.coords?.length===2 && p.coords.every(Number.isFinite) &&
    Math.abs(p.coords[0])<=180 && Math.abs(p.coords[1])<=90,'经纬度无效 '+p.id);
  assert(Array.isArray(p.items),'需要贴纸列表 '+p.id);
  unique(p.items.map(i=>i.id ?? i.art.split('/').pop().split('.')[0]),'地点内贴纸 ID '+p.id);
  for(const item of p.items){assert(item.name);await checkArt(item.art);}
  if(p.subPlaces){
    unique(p.subPlaces.map(s=>s.id),'子地点 ID '+p.id);
    for(const sub of p.subPlaces){
      assert(slug.test(sub.id) && sub.name,'子地点缺少标识或名称 '+p.id);
      assert(sub.coords?.length===2 && sub.coords.every(Number.isFinite) &&
        Math.abs(sub.coords[0])<=180 && Math.abs(sub.coords[1])<=90,'子地点经纬度无效 '+sub.id);
      if(sub.art)await checkArt(sub.art);
    }
  }
}
for(const t of records){
  assert(slug.test(t.id) && Number.isInteger(t.year) && t.year>=1 && Number.isInteger(t.month) &&
    t.month>=1 && t.month<=12 && t.places?.length,'旅行日期或地点无效 '+t.id);
  unique(t.places,'同一趟内的地点');
  for(const id of t.places)assert(catalog.some(p=>p.id===id),'未知地点 '+id);
  if(t.icon)await checkArt(t.icon);
  if(t.friends){assert(t.friends.every(n=>typeof n==='string' && n.trim()));unique(t.friends,'同行昵称');}
}
readPublishedLayout(layout);
const journal=JSON.parse(await readFile(resolve(root,'travel-journal/index.json'),'utf8'));
for(const [key,entry] of Object.entries(journal)){
  assert(Object.hasOwn(albums,key),'相册找不到对应的旅行地点 '+key);
  for(const photo of entry.photos){
    await checkArt(photo.file);
    if(photo.preview)await checkArt(photo.preview);
  }
  for(const person of entry.people)if(person.avatar)await checkArt(person.avatar);
}
console.log('通过：'+catalog.length+' 个地点，'+records.length+' 趟旅行，'+Object.keys(journal).length+' 份相册记录');
