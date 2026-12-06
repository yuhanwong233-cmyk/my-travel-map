import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import {createHash} from 'node:crypto';
import {albums} from '../places.js';

const [album,...files]=process.argv.slice(2);
if(!Object.hasOwn(albums,album) || !files.length)throw Error('用法：node scripts/import-photos.mjs 旅行ID--地点ID 图片路径…');
const origin=new URL(process.env.MAP_LOCAL_URL ?? 'http://127.0.0.1:4175').origin;
if(!['localhost','127.0.0.1','[::1]'].includes(new URL(origin).hostname))throw Error('请选择本机开发服务');
for(const path of files){
  const bytes=await readFile(path);
  const data=new FormData();
  data.set('action','photo');
  data.set('requestId',createHash('sha256').update(album).update(bytes).digest('hex'));
  data.set('image',new Blob([bytes]),basename(path));
  const response=await fetch(origin+'/api/travel-journal/'+album,{method:'POST',headers:{Origin:origin},body:data});
  if(!response.ok)throw Error(basename(path)+' '+await response.text());
  console.log('已导入 '+basename(path));
}
