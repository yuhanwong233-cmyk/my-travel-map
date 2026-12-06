import { limits, stickerSizeRange, wishControls, wishItemKey } from './layout-data.js';
import { wishPlaces } from './places.js';
import { stickerLongEdge,setStickerLongEdge } from './stickers.js';

const bounded=(key,n)=>Math.round(Math.max(limits[key][0],Math.min(limits[key][1],n))*10)/10;

export function mountStickerEditor(panel,initialScene,home,scenes){
  let scene=initialScene,item=scene?.items[0];
  const fields=[];
  function slider(label,min,max,step,read,write,suffix=''){
    const row=document.createElement('label');
    const value=document.createElement('span'),input=document.createElement('input');
    Object.assign(input,{type:'range',min,max,step});input.setAttribute('aria-label',label);
    input.oninput=()=>{write(input.valueAsNumber);refresh();};
    row.append(label,value,input);panel.append(row);
    fields.push(()=>{input.value=read();value.textContent=input.value+suffix;});
  }
  for(const c of wishControls)slider(c.label,c.min,c.max,1,()=>home.wishStyle[c.key],n=>{home.wishStyle[c.key]=n;});
  if(wishPlaces.length){
    const row=document.createElement('label'),picker=document.createElement('select');
    row.className='wish-sticker-choice';
    row.append('通用贴纸',picker);panel.append(row);
    const entries=new Map();
    for(const place of wishPlaces)for(const sticker of place.items){
      const key=wishItemKey(place,sticker);
      entries.set(key,{place,sticker});
      picker.add(new Option([place.region,place.name,sticker.name].filter(Boolean).join(' · '),key));
    }
    picker.onchange=()=>{
      const {place,sticker}=entries.get(picker.value);
      home.focusWish(place,sticker);refresh();
    };
    home.setWishPickHandler((place,sticker)=>{
      if(panel.hidden)return;
      picker.value=wishItemKey(place,sticker);refresh();
    });
    slider('单张通用贴纸大小',...limits.scalePercent,1,()=>home.wishStyle.itemSizes[picker.value] ?? 100,n=>{
      if(n===100)delete home.wishStyle.itemSizes[picker.value];
      else home.wishStyle.itemSizes[picker.value]=n;
    },'%');
  }
  slider('已去地点贴纸大小',stickerSizeRange.min,stickerSizeRange.max,.1,()=>stickerLongEdge,setStickerLongEdge);
  slider('地点标签大小',60,150,1,()=>home.labelSizePercent,n=>{home.labelSizePercent=n;});
  const select=document.createElement('select');
  function choose(group,sticker){
    if(scene)scene.selected=null;
    scene=group;item=sticker;select.value=group.station.id+'/'+sticker.id;refresh();
  }
  if(scene){
    const row=document.createElement('label');
    row.append('当前贴纸',select);panel.append(row);
    for(const group of scenes)for(const sticker of group.items){
      select.add(new Option(group.name+' · '+sticker.name,group.station.id+'/'+sticker.id));
    }
    select.onchange=()=>{
      const [id,key]=select.value.split('/');
      const group=scenes.find(group=>group.station.id===id);
      choose(group,group.items.find(sticker=>sticker.id===key));home.focusPlace(id);
    };
    for(const [key,label] of [['scalePercent','这张贴纸大小'],['x','左右位置'],['y','上下位置']]){
      slider(label,...limits[key],.1,()=>item[key],n=>{item[key]=n;});
    }
    const rowVisible=document.createElement('label'),check=document.createElement('input');
    check.type='checkbox';rowVisible.append('显示贴纸',check);panel.append(rowVisible);
    fields.push(()=>{check.checked=!item.hidden;});check.onchange=()=>{item.hidden=!check.checked;refresh();};
  }
  function refresh(){
    if(scene)scene.selected=panel.hidden ? null : item.id;
    for(const update of fields)update();
    home.redraw();
  }
  home.setStickerDrag((x,y) => {
    if (panel.hidden) return;
    const group = scenes.findLast(candidate => candidate.hit(x,y));
    if (!group) return;
    const id = group.hit(x,y);
    const item = group.items.find(item => item.id === id);
    choose(group,item);
    const p = group.point(item.x,item.y,item);
    const dx = x-p[0], dy = y-p[1];
    refresh();
    group.lift(id,true);
    function move(mx,my) {
      // Invert the actual deformed projection locally, including the current zoom.
      for (let i=0;i<4;i++) {
        const p = group.point(item.x,item.y,item), px = group.point(item.x+1,item.y,item), py = group.point(item.x,item.y+1,item);
        if (!p || !px || !py) break;
        const ex = mx-dx-p[0], ey = my-dy-p[1];
        if (Math.hypot(ex,ey)<.2) break;
        const ax=px[0]-p[0], ay=px[1]-p[1], bx=py[0]-p[0], by=py[1]-p[1];
        const det=ax*by-ay*bx;
        if (Math.abs(det)<.01) break;
        const x=bounded('x',item.x+(by*ex-bx*ey)/det);
        const y=bounded('y',item.y+(ax*ey-ay*ex)/det);
        if (!group.point(x,y,item)) break;
        Object.assign(item,{x,y});
      }
      refresh();
    }
    return { move, end: () => group.lift(id,false) };
  });
  return {refresh,snapshot:()=>({
    version:2,stickerLongEdge,wishStyle:{...home.wishStyle},labelSizePercent:home.labelSizePercent,
    replaySizes:home.replaySizes,replayPositions:home.replayPositions,
    stations:Object.fromEntries(scenes.map(s=>[s.station.id,s.items.map(({id,x,y,scalePercent,hidden})=>({id,x,y,scalePercent,hidden}))])),
  })};
}
