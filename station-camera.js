// Rotate the paper globe first. Pan only the distance the visible hemisphere cannot reach.
export function stationPose({view,project,syncProjection}, coords, x, y, centerX, centerY, minScale, maxScale) {
  const original={...view};
  Object.assign(view,{longitude:coords[0],latitude:coords[1],panX:0,panY:0});
  syncProjection();
  view.panY=centerY-project(coords)[1];
  const tx=x-centerX, ty=y-centerY;
  let lon=view.longitude,lat=view.latitude,endScale=1;
  let best=Infinity;
  for(const step of [30,15,7.5,3,1,.3]){
    for(let pass=0;pass<4;pass++){
      const originLon=lon,originLat=lat;
      for(const dx of [0,-step,step])for(const dy of [0,-step,step]){
        view.longitude=originLon+dx;
        view.latitude=Math.max(-89,Math.min(89,originLat+dy));
        syncProjection();
        const pin=project(coords);
        if(!pin || pin[2]<.5)continue;
        const px=pin[0]-centerX, py=pin[1]-centerY;
        // A slight approach can keep the tip attached without pushing the
        // whole globe toward the edge. Prefer the original scale on a tie.
        const fit=(px*tx+py*ty)/(px*px+py*py || 1);
        const scale=Math.max(minScale,Math.min(maxScale,fit));
        const error=Math.hypot(px*scale-tx,py*scale-ty)+12*(scale-1);
        if(error<best){best=error;lon=view.longitude;lat=view.latitude;endScale=scale;}
      }
      if(originLon===lon && originLat===lat)break;
    }
  }
  view.longitude=lon;view.latitude=lat;syncProjection();
  const destination=project(coords);
  const endPanX=view.panX+tx-(destination[0]-centerX)*endScale;
  const endPanY=view.panY+ty-(destination[1]-centerY)*endScale;
  Object.assign(view,original);
  syncProjection();
  return {coords:[lon,lat],panX:endPanX,panY:endPanY,scale:endScale};
}
