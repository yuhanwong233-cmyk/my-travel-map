import initialCatalog from './data/destinations.json' with {type:'json'};
import initialRecords from './data/trips.json' with {type:'json'};
import extraStickerList from './data/extra-stickers.json' with {type:'json'};

export const extraStickers = extraStickerList;

const stateNode = typeof document !== 'undefined' ? document.querySelector('#travel-state') : null;
const portableState = stateNode?.textContent ? JSON.parse(stateNode.textContent) : null;

export const labelSize = {min:60,max:150,initial:93};
export const placeLabel = p => p.region && p.region!=='中国' ? p.region+'·'+p.name : p.name;
export const tripName = trip => trip.places.map(id=>placeLabel(places[id])).join(' · ');
export const replayStops = trip => trip.entries.flatMap(record=>record.places);

export const catalogData = structuredClone(portableState?.catalog ?? initialCatalog);
export const tripRecords = structuredClone(portableState?.trips ?? initialRecords);
export const allDestinations = [];
export const wishPlaces = [];
export const places = Object.create(null);
export const albums = Object.create(null);
export const trips = [];

function syncPlaces() {
  const visited = new Set(tripRecords.flatMap(record=>record.places));
  const destinations = catalogData.map(place=>({
    ...place, bubble:place.bubble ?? [1,-9],
    subPlaces:(place.subPlaces ?? []).map(sub=>({
      ...sub, art:sub.art || 'place-mark.svg',
    })),
    items:(place.items.length ? place.items : [{name:place.name,art:'place-mark.svg'}]).map(item=>({
      ...item,id:item.id ?? item.art.split('/').pop().split('.')[0],
    })),
  }));
  allDestinations.splice(0, allDestinations.length, ...destinations);
  wishPlaces.splice(0, wishPlaces.length, ...destinations.filter(place=>!visited.has(place.id)));
  for (const key of Object.keys(places)) delete places[key];
  for (const place of destinations) if (visited.has(place.id)) places[place.id] = place;

  const months = new Map();
  for (const key of Object.keys(albums)) delete albums[key];
  for (const record of [...tripRecords].sort((a,b)=>a.year-b.year || a.month-b.month)) {
    const key = record.year+'-'+record.month;
    if(!months.has(key))months.set(key,{year:record.year,month:record.month+'月',places:[],entries:[]});
    const month=months.get(key);
    month.entries.push(record);
    for(const place of record.places){
      if(!places[place])throw Error('未知地点 '+place+'，请检查旅行 '+record.id);
      if(!month.places.includes(place))month.places.push(place);
      albums[record.id+'--'+place]=record;
      for(const sub of places[place].subPlaces ?? []){
        albums[record.id+'--'+place+'--'+sub.id]=record;
      }
    }
  }
  trips.splice(0, trips.length, ...months.values());
}

export function applyCatalogAndTrips(nextCatalog, nextRecords) {
  if (nextCatalog) catalogData.splice(0, catalogData.length, ...structuredClone(nextCatalog));
  if (nextRecords) tripRecords.splice(0, tripRecords.length, ...structuredClone(nextRecords));
  syncPlaces();
}

syncPlaces();
