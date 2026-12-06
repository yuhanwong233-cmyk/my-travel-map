// Work in the same CSS pixels as the canvas projection. A point collides when
// the visible ink of the UFO (including its small hover) would cover a label.
export function replayClearance(labels, pixel, scale, width, height) {
  const half = 97*pixel+7, head = 99*pixel+6*scale+4, foot = 21*pixel+7;
  const blocks = labels.filter(b=>b.r>0 && b.l<width && b.b>0 && b.t<height)
    .map(b=>({l:b.l-half,r:b.r+half,t:b.t-foot,b:b.b+head}));
  const inside = (x,y,b)=>x>b.l && x<b.r && y>b.t && y<b.b;
  const blocked = (x,y)=>blocks.some(b=>inside(x,y,b));
  function dock(x,y) {
    if (!blocked(x,y)) return [x,y];
    // The nearest free point can be on any edge, or between overlapping boxes.
    const xs=[x,...blocks.flatMap(b=>[b.l,b.r])];
    const ys=[y,...blocks.flatMap(b=>[b.t,b.b])];
    let best=[x,y], cost=Infinity;
    for (const nx of xs) for (const ny of ys) {
      if (blocked(nx,ny)) continue;
      const outside=Math.max(0,half-nx,nx+half-width,head-ny,ny+foot-height);
      const distance=Math.hypot(nx-x,ny-y)+outside*3+(ny>y?2:0);
      if (distance<cost) {cost=distance;best=[nx,ny];}
    }
    return best;
  }

  const docks=new Map();
  return {
    dock(x,y) {
      const key=x+','+y;
      if(!docks.has(key))docks.set(key,dock(x,y));
      return docks.get(key);
    }
  };
}
