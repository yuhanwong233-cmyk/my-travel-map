import { assetUrl } from './portable-map.js';
import './photo-wall-tiles.css';

// Slight variations in the long edges and a small break where the pen lifts.
const inkContours = [
  'M 1,0 Q 21,-.6 43,.15 T 78,-.2 L 100,-.4 Q 99.6,23 100.2,42 T 100,76 L 100.3,100 Q 79,99.5 58,100.2 T 24,99.8 L -.2,100.3 Q .35,73 -.15,54 T .2,22 L -.2,2',
  'M 0,3 L -.3,0 Q 25,.45 49,-.2 T 80,.2 L 100.2,-.3 Q 99.7,29 100.1,51 T 99.8,81 L 100.2,100.1 Q 77,100.5 52,99.8 T 20,100.2 L -.2,100 Q .35,80 -.2,52 T .15,19 L .1,5',
  'M 2,100 L -.2,100.2 Q .4,78 -.15,58 T .1,20 L -.2,-.2 Q 24,.45 46,-.25 T 81,.2 L 100.2,0 Q 99.65,24 100.2,47 T 99.8,79 L 100.1,100.3 Q 79,99.6 55,100.15 T 23,99.85 L 4,100',
];

function inkFrame(index) {
  const ns = 'http://www.w3.org/2000/svg';
  const frame = document.createElementNS(ns,'svg');
  frame.setAttribute('viewBox','0 0 100 100');
  frame.setAttribute('preserveAspectRatio','none');
  frame.setAttribute('aria-hidden','true');
  frame.classList.add('wall-ink');
  const stroke = document.createElementNS(ns,'path');
  stroke.setAttribute('d',inkContours[index % inkContours.length]);
  stroke.setAttribute('vector-effect','non-scaling-stroke');
  frame.append(stroke);
  return frame;
}

export function readPhoto(file) {
  const url = URL.createObjectURL(file);
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve({url, width:image.naturalWidth, height:image.naturalHeight, name:file.name});
    image.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    image.src = url;
  });
}


export function photoTile(photo,index) {
  const tile = document.createElement('figure');
  const image = new Image();
  image.alt = photo.name;
  image.decoding = 'async';
  image.width = photo.width;
  image.height = photo.height;
  const source = photo.preview ? assetUrl(photo.preview) : photo.url;
  if (photo.preview) image.addEventListener('error',()=>{image.src=photo.url;},{once:true});
  if ('IntersectionObserver' in window) image.dataset.src = source;
  else image.src = source;
  tile.append(image,inkFrame(index));
  return tile;
}
