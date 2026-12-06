import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import sharp from 'sharp';
import { editAlbum } from './journal-actions.js';
import { exportProjectDataPack, importStateToProject } from './scripts/import-portable.mjs';

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function makeUniqueSlug(prefix, existing) {
  const base = prefix.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
  if (!existing.has(base) && slugPattern.test(base)) return base;
  let n = 2;
  while (existing.has(base + '-' + n)) n++;
  return base + '-' + n;
}

function invalidImage(message) { throw Object.assign(new Error(message),{status:400}); }

async function writePreview(input, file) {
  await sharp(input).resize({width:768,height:768,fit:'inside',withoutEnlargement:true})
    .webp({quality:76}).toFile(file);
}

async function saveManifest(manifest, journal) {
  const temp = manifest+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(temp,JSON.stringify(journal,null,2)+'\n');
    await rename(temp,manifest);
  } finally {
    await rm(temp,{force:true}).catch(()=>{});
  }
}

export function journalPlugin() {
  return {name:'local-travel-journal',async configureServer(server) {
    const root = join(server.config.publicDir,'travel-journal');
    const manifest = join(root,'index.json');
    const tripsPath = join(server.config.root,'data/trips.json');
    const catalogPath = join(server.config.root,'data/destinations.json');
    async function hasAlbum(key) {
      try {
        const records = JSON.parse(await readFile(tripsPath,'utf8'));
        const catalog = JSON.parse(await readFile(catalogPath,'utf8'));
        const byId = new Map(catalog.map(p => [p.id, p]));
        return records.some(record => record.places.some(place => {
          if (record.id + '--' + place === key) return true;
          return (byId.get(place)?.subPlaces ?? []).some(sub => record.id + '--' + place + '--' + sub.id === key);
        }));
      } catch { return false; }
    }
    // Upgrade previously uploaded photos before accepting edits to the journal.
    const journal = JSON.parse(await readFile(manifest,'utf8'));
    let upgraded = false;
    for (const [place,entry] of Object.entries(journal)) {
      for (const photo of entry.photos ?? []) {
        if (photo.preview || !/^[\w-]+$/.test(place)) continue;
        const filename = photo.file?.split('/').pop();
        if (!/^[a-f\d-]{36}\.webp$/.test(filename) || photo.file !== 'travel-journal/'+place+'/'+filename) continue;
        const preview = filename.replace('.webp','-preview.webp');
        try {
          await writePreview(join(root,place,filename),join(root,place,preview));
          photo.preview = 'travel-journal/'+place+'/'+preview;
          upgraded = true;
        } catch (error) { server.config.logger.warn('相册预览生成失败 '+filename+' '+error.message); }
      }
    }
    if (upgraded) await saveManifest(manifest,journal);
    // This directory is excluded from Vite's watcher to keep open albums on screen.
    // Serve generated images from disk even when they were added after Vite started.
    server.middlewares.use(server.config.base+'travel-journal',async(req,res,next)=>{
      if(req.method!=='GET' && req.method!=='HEAD')return next();
      const path=(req.url ?? '').split('?')[0];
      if(path==='/index.json'){
        try{
          const json=await readFile(manifest);
          res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
          res.end(req.method==='HEAD'?undefined:json);
        }catch(error){next(error);}
        return;
      }
      if(!path.endsWith('.webp'))return next();
      const match=/^\/([\w-]+)\/([a-f\d-]{36}(?:-preview)?\.webp)$/.exec(path);
      if(!match || !(await hasAlbum(match[1]))){res.writeHead(404);res.end();return;}
      try{
        const image=await readFile(join(root,match[1],match[2]));
        res.writeHead(200,{'Content-Type':'image/webp','Content-Length':image.length,'Cache-Control':'private, max-age=31536000, immutable'});
        res.end(req.method==='HEAD'?undefined:image);
      }catch(error){
        if(error.code!=='ENOENT')return next(error);
        res.writeHead(404);res.end();
      }
    });
    // Edits use an HTTP response to update their own bubble. Asset writes must not reload other open bubbles.
    let queue = Promise.resolve();
    async function save(place,form) {
      const journal = JSON.parse(await readFile(manifest,'utf8'));
      const entry = journal[place] ??= {people:[],photos:[],comments:[],hidden:[]};
      const action=form.get('action');
      const id=randomUUID();
      const created = [];
      const obsolete = [];
      async function imageAsset(file,edge) {
        if (!file?.size || typeof file.arrayBuffer !== 'function') invalidImage('请选择图片');
        let img;
        try {
          img = await sharp(Buffer.from(await file.arrayBuffer()),{limitInputPixels:100_000_000})
            .autoOrient().resize({width:edge,height:edge,fit:'inside',withoutEnlargement:true})
            .webp({quality:88}).toBuffer({resolveWithObject:true});
        } catch {invalidImage('这张图片无法读取，请选择 JPG、PNG 或 WebP');}
        await mkdir(join(root,place),{recursive:true});
        const filename = join(root,place,id+'.webp');
        created.push(filename);
        await writeFile(filename,img.data);
        const asset = {file:'travel-journal/'+place+'/'+id+'.webp',width:img.info.width,height:img.info.height};
        if (action==='photo' || action==='legacy') {
          const preview = id+'-preview.webp';
          created.push(join(root,place,preview));
          await writePreview(img.data,join(root,place,preview));
          asset.preview = 'travel-journal/'+place+'/'+preview;
        }
        return asset;
      }
      try {
        await editAlbum(place,entry,form,{
          id,imageAsset,
          legacyId:async(file,oldId)=>'legacy-'+createHash('sha256').update(Buffer.from(await file.arrayBuffer())).update(oldId).digest('hex'),
          removeAsset:file=>obsolete.push(join(root,place,file.split('/').pop())),
        });
        await saveManifest(manifest,journal);
      } catch (error) {
        for (const file of created) await rm(file,{force:true}).catch(()=>{});
        throw error;
      }
      for (const file of obsolete) await rm(file,{force:true}).catch(error=>server.config.logger.warn(error.message));
      return entry;
    }
    server.middlewares.use('/api/travel-journal',async(req,res)=>{
      const respond=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
      try {
        if (req.method!=='POST') return respond(405,{error:'请使用相册编辑按钮'});
        const origin = new URL(req.headers.origin ?? 'about:blank');
        if (!['localhost','127.0.0.1','[::1]'].includes(origin.hostname) || origin.host!==req.headers.host) return respond(403,{error:'请从本机项目打开'});
        const place = (req.url ?? '').slice(1);
        if (!(await hasAlbum(place))) return respond(404,{error:'未知地点'});
        const chunks=[];let size=0;
        for await (const chunk of req) {
          size+=chunk.length;
          if (size>80*1024*1024) return respond(413,{error:'单张图片请小于 80 MB'});
          chunks.push(chunk);
        }
        const form = await new Response(Buffer.concat(chunks),{headers:{'Content-Type':req.headers['content-type'] ?? ''}}).formData();
        const result=queue.then(()=>save(place,form));
        queue=result.catch(()=>{});
        respond(200,await result);
      } catch (error) { respond(error.status ?? 500,{error:error.status ? error.message : '项目写入失败，请检查文件与磁盘空间'}); }
    });
    server.middlewares.use('/api/travel-trips',async(req,res)=>{
      const respond=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
      try {
        if (req.method!=='POST') return respond(405,{error:'请使用新增旅途按钮'});
        const origin = new URL(req.headers.origin ?? 'about:blank');
        if (!['localhost','127.0.0.1','[::1]'].includes(origin.hostname) || origin.host!==req.headers.host) return respond(403,{error:'请从本机项目打开'});
        const chunks=[];let size=0;
        for await (const chunk of req) {
          size+=chunk.length;
          if (size>12*1024*1024) return respond(413,{error:'请求过大'});
          chunks.push(chunk);
        }
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const saveTrip = async () => {
          const catalog = JSON.parse(await readFile(catalogPath,'utf8'));
          const records = JSON.parse(await readFile(tripsPath,'utf8'));
          if (payload.action === 'update-date') {
            const year = Number(payload.year);
            const month = Number(payload.month);
            if (!Number.isInteger(year) || year<1 || year>9999 || !Number.isInteger(month) || month<1 || month>12) {
              invalidImage('请选择有效的年份和月份');
            }
            const target = records.find(t => t.id === payload.tripId);
            if (!target) invalidImage('未找到对应的旅途记录');
            target.year = year;
            target.month = month;
            await saveManifest(tripsPath, records);
            const pid = target.places.includes(payload.placeId) ? payload.placeId : target.places[0];
            return { trip: target, catalog, trips: records, openKey: target.id + '--' + pid };
          }
          if (payload.action === 'delete-place') {
            const tripId = String(payload.tripId ?? '');
            const placeId = String(payload.placeId ?? '');
            const idx = records.findIndex(t => t.id === tripId);
            if (idx < 0) invalidImage('未找到对应的旅途记录');
            records[idx].places = records[idx].places.filter(id => id !== placeId);
            if (!records[idx].places.length) records.splice(idx, 1);
            const stillUsed = records.some(t => t.places.includes(placeId));
            let catalogChanged = false;
            if (!stillUsed) {
              const pIdx = catalog.findIndex(p => p.id === placeId);
              if (pIdx >= 0) {
                const isCustom = (catalog[pIdx].items ?? []).every(i =>
                  i.art === 'place-mark.svg' || i.art?.startsWith('custom-stickers/')
                );
                if (isCustom) {
                  catalog.splice(pIdx, 1);
                  catalogChanged = true;
                }
              }
            }
            const albumKey = tripId + '--' + placeId;
            const journal = JSON.parse(await readFile(manifest, 'utf8'));
            if (Object.hasOwn(journal, albumKey)) {
              delete journal[albumKey];
              await saveManifest(manifest, journal);
              await rm(join(root, albumKey), { recursive: true, force: true }).catch(() => {});
            }
            if (catalogChanged) await saveManifest(catalogPath, catalog);
            await saveManifest(tripsPath, records);
            return { catalog, trips: records };
          }
          if (payload.action === 'add-subplace') {
            const parentId = String(payload.parentId ?? '');
            const parent = catalog.find(p => p.id === parentId);
            if (!parent) invalidImage('未找到对应的父地点');
            const name = String(payload.name ?? '').trim();
            const coords = payload.coords;
            if (!name || !Array.isArray(coords) || coords.length !== 2 ||
                !coords.every(Number.isFinite) || Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 90) {
              invalidImage('子地点需要名称和有效经纬度');
            }
            parent.subPlaces ??= [];
            const subIds = new Set(parent.subPlaces.map(s => s.id));
            const subId = makeUniqueSlug(payload.id || ('sub-' + Date.now().toString(36)), subIds);
            let art = 'place-mark.svg';
            if (typeof payload.artDataUrl === 'string' && payload.artDataUrl.startsWith('data:')) {
              const match = /^data:image\/[^;,]+;base64,(.+)$/s.exec(payload.artDataUrl);
              if (!match) invalidImage('自定义图标格式无效');
              const outDir = join(server.config.publicDir, 'custom-stickers');
              await mkdir(outDir, { recursive: true });
              await sharp(Buffer.from(match[1], 'base64'), { limitInputPixels: 50_000_000 })
                .autoOrient().resize({ width: 384, height: 384, fit: 'inside', withoutEnlargement: true })
                .webp({ quality: 90 }).toFile(join(outDir, `${parentId}-${subId}.webp`));
              art = `custom-stickers/${parentId}-${subId}.webp`;
            } else if (typeof payload.art === 'string' && payload.art && !isAbsolute(payload.art)) {
              const full = resolve(server.config.publicDir, payload.art);
              const rel = relative(server.config.publicDir, full);
              if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
                try { if ((await stat(full)).isFile()) art = payload.art; } catch { /* fallback */ }
              }
            }
            const sub = { id: subId, name, coords: [Math.round(coords[0]*1000)/1000, Math.round(coords[1]*1000)/1000], art };
            parent.subPlaces.push(sub);
            await saveManifest(catalogPath, catalog);
            return { subPlace: sub, catalog, trips: records };
          }
          if (payload.action === 'delete-subplace') {
            const parentId = String(payload.parentId ?? '');
            const subId = String(payload.subId ?? '');
            const parent = catalog.find(p => p.id === parentId);
            if (!parent) invalidImage('未找到对应的父地点');
            parent.subPlaces = (parent.subPlaces ?? []).filter(s => s.id !== subId);
            const journal = JSON.parse(await readFile(manifest, 'utf8'));
            let journalChanged = false;
            const suffix = '--' + parentId + '--' + subId;
            for (const key of Object.keys(journal)) {
              if (key.endsWith(suffix)) {
                delete journal[key];
                journalChanged = true;
                await rm(join(root, key), { recursive: true, force: true }).catch(() => {});
              }
            }
            if (journalChanged) await saveManifest(manifest, journal);
            await saveManifest(catalogPath, catalog);
            return { catalog, trips: records };
          }
          if (payload.action === 'update-icon') {
            const parentId = String(payload.parentId ?? '');
            const subId = payload.subId ? String(payload.subId) : null;
            const parent = catalog.find(p => p.id === parentId);
            if (!parent) invalidImage('未找到对应的地点');
            let art = 'place-mark.svg';
            if (typeof payload.artDataUrl === 'string' && payload.artDataUrl.startsWith('data:')) {
              const match = /^data:image\/[^;,]+;base64,(.+)$/s.exec(payload.artDataUrl);
              if (!match) invalidImage('自定义图标格式无效');
              const outDir = join(server.config.publicDir, 'custom-stickers');
              await mkdir(outDir, { recursive: true });
              const stamp = Date.now().toString(36);
              const fname = `${parentId}${subId ? '-' + subId : ''}-${stamp}.webp`;
              await sharp(Buffer.from(match[1], 'base64'), { limitInputPixels: 50_000_000 })
                .autoOrient().resize({ width: 384, height: 384, fit: 'inside', withoutEnlargement: true })
                .webp({ quality: 90 }).toFile(join(outDir, fname));
              art = `custom-stickers/${fname}`;
            } else if (typeof payload.art === 'string' && payload.art && !isAbsolute(payload.art)) {
              const full = resolve(server.config.publicDir, payload.art);
              const rel = relative(server.config.publicDir, full);
              if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
                try { if ((await stat(full)).isFile()) art = payload.art; } catch { /* fallback */ }
              }
            }
            if (subId) {
              const sub = (parent.subPlaces ?? []).find(s => s.id === subId);
              if (!sub) invalidImage('未找到对应的子地点');
              sub.art = art;
            } else {
              parent.items = parent.items?.length ? parent.items : [{ name: parent.name, art }];
              parent.items[0].art = art;
            }
            await saveManifest(catalogPath, catalog);
            return { catalog, trips: records };
          }
          const placeIds = new Set(catalog.map(p=>p.id));
          const idMap = new Map();
          const addedPlaces = [];
          for (const raw of payload.newPlaces ?? []) {
            const name = String(raw?.name ?? '').trim();
            const region = String(raw?.region ?? '').trim();
            const coords = raw?.coords;
            if (!name || !region || !Array.isArray(coords) || coords.length!==2 ||
                !coords.every(Number.isFinite) || Math.abs(coords[0])>180 || Math.abs(coords[1])>90) {
              invalidImage('自定义地点需要名称、国家/地区与有效经纬度');
            }
            const id = makeUniqueSlug(raw.id || ('place-' + Date.now().toString(36)), placeIds);
            placeIds.add(id);
            if (raw.tempId) idMap.set(raw.tempId, id);
            const itemName = String(raw.itemName ?? '').trim() || name;
            let art = 'place-mark.svg';
            if (typeof raw.artDataUrl === 'string' && raw.artDataUrl.startsWith('data:')) {
              const match = /^data:image\/[^;,]+;base64,(.+)$/s.exec(raw.artDataUrl);
              if (!match) invalidImage('自定义图标格式无效');
              const outDir = join(server.config.publicDir, 'custom-stickers');
              await mkdir(outDir, { recursive: true });
              try {
                await sharp(Buffer.from(match[1], 'base64'), { limitInputPixels: 50_000_000 })
                  .autoOrient()
                  .resize({ width: 384, height: 384, fit: 'inside', withoutEnlargement: true })
                  .webp({ quality: 90 })
                  .toFile(join(outDir, id + '.webp'));
                art = 'custom-stickers/' + id + '.webp';
              } catch { invalidImage('自定义图标无法读取，请选择 PNG、JPG 或 WebP'); }
            } else if (typeof raw.art === 'string' && raw.art && !isAbsolute(raw.art)) {
              const full = resolve(server.config.publicDir, raw.art);
              const rel = relative(server.config.publicDir, full);
              if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
                try { if ((await stat(full)).isFile()) art = raw.art; } catch { /* fallback */ }
              }
            }
            const place = {
              name,
              coords: [Math.round(coords[0]*100)/100, Math.round(coords[1]*100)/100],
              items: [{ name: itemName, art }],
              region,
              id,
            };
            catalog.push(place);
            addedPlaces.push(place);
          }
          const year = Number(payload.year);
          const month = Number(payload.month);
          if (!Number.isInteger(year) || year<1 || year>9999 || !Number.isInteger(month) || month<1 || month>12) {
            invalidImage('请选择有效的年份和月份');
          }
          const rawPlaces = Array.isArray(payload.places) ? payload.places : [];
          const resolvedPlaces = [];
          for (const pid of rawPlaces) {
            const mapped = idMap.get(pid) ?? pid;
            if (!placeIds.has(mapped)) invalidImage('包含未知地点：'+mapped);
            if (!resolvedPlaces.includes(mapped)) resolvedPlaces.push(mapped);
          }
          if (!resolvedPlaces.length) invalidImage('请至少选择一个地点');
          const friends = [...new Set((payload.friends ?? []).map(f=>String(f ?? '').trim()).filter(Boolean))];
          const tripIds = new Set(records.map(t=>t.id));
          const tripId = makeUniqueSlug(`trip-${year}-${String(month).padStart(2,'0')}-${resolvedPlaces[0]}`, tripIds);
          const trip = { id: tripId, year, month, places: resolvedPlaces };
          if (friends.length) trip.friends = friends;
          records.push(trip);
          if (addedPlaces.length) await saveManifest(catalogPath, catalog);
          await saveManifest(tripsPath, records);
          return { trip, catalog, trips: records, openKey: tripId + '--' + resolvedPlaces[0] };
        };
        const result = queue.then(saveTrip);
        queue = result.catch(()=>{});
        respond(200, await result);
      } catch (error) { respond(error.status ?? 500,{error:error.status ? error.message : '旅途保存失败，请重试'}); }
    });
    server.middlewares.use('/api/travel-datapack',async(req,res)=>{
      const respond=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
      try {
        if (req.method!=='GET') return respond(405,{error:'请使用 GET 请求导出数据包'});
        const pack = await exportProjectDataPack(server.config.root);
        respond(200, pack);
      } catch (error) { respond(500,{error:error.message || '导出数据包失败'}); }
    });
    server.middlewares.use('/api/travel-import',async(req,res)=>{
      const respond=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
      try {
        if (req.method!=='POST') return respond(405,{error:'请使用导入数据按钮'});
        const origin = new URL(req.headers.origin ?? 'about:blank');
        if (!['localhost','127.0.0.1','[::1]'].includes(origin.hostname) || origin.host!==req.headers.host) return respond(403,{error:'请从本机项目打开'});
        const chunks=[];let size=0;
        for await (const chunk of req) {
          size+=chunk.length;
          if (size>250*1024*1024) return respond(413,{error:'数据包过大（上限 250 MB）'});
          chunks.push(chunk);
        }
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const mode = payload.mode === 'replace' ? 'replace' : 'merge';
        const result = queue.then(()=>importStateToProject(server.config.root, payload.state, mode));
        queue = result.catch(()=>{});
        respond(200, await result);
      } catch (error) { respond(error.status ?? 500,{error:error.status ? error.message : '导入数据失败，请重试'}); }
    });
    server.middlewares.use('/api/travel-avatars',async(req,res)=>{
      const respond=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
      try {
        if (req.method!=='POST') return respond(405,{error:'请使用上传头像按钮'});
        const origin = new URL(req.headers.origin ?? 'about:blank');
        if (!['localhost','127.0.0.1','[::1]'].includes(origin.hostname) || origin.host!==req.headers.host) return respond(403,{error:'请从本机项目打开'});
        const chunks=[];let size=0;
        for await (const chunk of req) {
          size+=chunk.length;
          if (size>12*1024*1024) return respond(413,{error:'头像文件过大'});
          chunks.push(chunk);
        }
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const name = String(payload.name ?? '').trim();
        if (!name) return respond(400,{error:'缺少成员名称'});
        const avatarsPath = join(server.config.root, 'data/avatars.json');
        const saveAvatar = async () => {
          let current = {};
          try { current = JSON.parse(await readFile(avatarsPath,'utf8')); } catch { current = {}; }
          if (payload.dataUrl) {
            const match = /^data:image\/[^;,]+;base64,(.+)$/s.exec(String(payload.dataUrl));
            if (!match) invalidImage('头像格式无效');
            const outDir = join(server.config.publicDir, 'avatars');
            await mkdir(outDir, { recursive: true });
            const file = 'member-' + randomUUID().slice(0, 8) + '.webp';
            await sharp(Buffer.from(match[1], 'base64'), { limitInputPixels: 50_000_000 })
              .autoOrient()
              .resize({ width: 192, height: 192, fit: 'cover' })
              .webp({ quality: 90 })
              .toFile(join(outDir, file));
            current[name] = 'avatars/' + file;
          } else {
            delete current[name];
          }
          await saveManifest(avatarsPath, current);
          return { memberAvatars: current };
        };
        const result = queue.then(saveAvatar);
        queue = result.catch(()=>{});
        respond(200, await result);
      } catch (error) { respond(error.status ?? 500,{error:error.status ? error.message : '头像保存失败'}); }
    });
  }};
}
