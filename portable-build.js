import { readFile, realpath } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { build } from 'vite';

const mime = { '.svg':'image/svg+xml', '.webp':'image/webp', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.avif':'image/avif' };
const jsonForHtml = value => JSON.stringify(value).replaceAll('<','\\u003c');

async function renderPortable(root, bundle) {
  const html = bundle['index.html'].source;
  const script = Object.values(bundle).find(file=>file.type==='chunk' && file.isEntry);
  const css = Object.values(bundle).find(file=>file.fileName.endsWith('.css'));
  const publicDir = await realpath(join(root,'public'));
  const json = async path => JSON.parse(await readFile(join(root,path),'utf8'));
  async function image(path) {
    const full = await realpath(resolve(publicDir,path));
    const type = mime[extname(full).toLowerCase()];
    if (!full.startsWith(publicDir+sep) || !type) throw Error('无法导出地图图片 '+path);
    return 'data:'+type+';base64,'+(await readFile(full)).toString('base64');
  }
  const catalog = await json('data/destinations.json');
  const trips = await json('data/trips.json');
  const journal = await json('public/travel-journal/index.json');
  let extraStickers = [];
  try { extraStickers = await json('data/extra-stickers.json'); } catch { extraStickers = []; }
  let memberAvatars = {};
  try { memberAvatars = await json('data/avatars.json'); } catch { memberAvatars = {}; }
  const art = new Set(['place-mark.svg','replay/ufo.webp','icons/wand.webp','icons/save.webp',...extraStickers.map(s=>s.art).filter(Boolean),...trips.map(trip=>trip.icon).filter(Boolean),...Object.values(memberAvatars).filter(v=>typeof v==='string' && !v.startsWith('data:'))]);
  for (const place of catalog) {
    for (const item of place.items) art.add(item.art);
    for (const sub of place.subPlaces ?? []) if (sub.art) art.add(sub.art);
  }
  const paths = new Set(art);
  for (const album of Object.values(journal)) {
    for (const photo of album.photos ?? []) {
      paths.add(photo.file);
      if (photo.preview) paths.add(photo.preview);
    }
    for (const person of album.people ?? []) if (person.avatar) paths.add(person.avatar);
  }
  const assets = {};
  for (const path of paths) assets[path]=await image(path);
  let style = String(css.source);
  for (const svg of ['button','border']) {
    const path='vendor/doodlecss/'+svg+'.svg';
    style=style.replaceAll('../'+path,await image(path));
  }
  const state={schemaVersion:1,exportedAt:new Date().toISOString(),art:[...art],assets,journal,catalog,trips,memberAvatars};
  const notices=await Promise.all(['LICENSE',...['d3-array','d3-geo','internmap','justified-layout','doodlecss'].map(id=>'public/vendor/'+id+'/LICENSE')].map(file=>readFile(join(root,file),'utf8')));
  const code=script.code.replace(/<\/script/gi,'<\\/script');
  return html.replace(/<script\b[^>]*\bsrc="[^"]+"[^>]*><\/script>/,'')
    .replace(/<link\b[^>]*rel="stylesheet"[^>]*>/,()=>'<style>'+style+'</style>')
    .replace('</body>',()=>'<script id="travel-state" type="application/json">'+jsonForHtml(state)+'</script>\n<script type="application/json" id="licenses">'+jsonForHtml(notices)+'</script>\n<script type="module">'+code+'</script>\n</body>');
}

export function portablePlugin() {
  let root;
  return {
    name:'portable-travel-map',
    configResolved(config){root=config.root;},
    generateBundle:{order:'post',async handler(_,bundle){
      this.emitFile({type:'asset',fileName:'travel-map.html',source:await renderPortable(root,bundle)});
    }},
    configureServer(server){
      server.middlewares.use('/travel-map.html',async(req,res,next)=>{
        if(req.method!=='GET')return next();
        try {
          const result=await build({root,base:'./',build:{write:false},logLevel:'error'});
          const file=result.output.find(item=>item.fileName==='travel-map.html');
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
          res.end(file.source);
        } catch(error){next(error);}
      });
    },
  };
}
