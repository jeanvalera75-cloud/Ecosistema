const $ = id => document.getElementById(id);
const coords = p => [p.lon, p.lat];
const mobile = () => matchMedia('(max-width:760px)').matches;
const center = [-76.94572, -12.21846];
const markers = new Map();
const empty = {type: 'FeatureCollection', features: []};
let map, ready = false;
let street = 'Av. Mariano Pastor Sevilla', points = [], traffic = empty;
export const avenues = [
  ['Av. Pastor Sevilla', -12.2184577, -76.9457235],
  ['Av. Revolución', -12.2131886, -76.9367543],
  ['Av. El Sol', -12.200507, -76.9444782],
  ['Av. César Vallejo', -12.2158257, -76.940661],
  ['Av. José Carlos Mariátegui', -12.2236592, -76.9364314],
  ['Av. Separadora Industrial', -12.2133248, -76.9299674]
].map(([name, lat, lon]) => ({name, lat, lon}));
export const demo = [
  {name:'Pastor Sevilla · norte',lat:-12.208437,lon:-76.9517118},
  {name:'Pastor Sevilla · sur',lat:-12.2310867,lon:-76.9381724}
];

export function pin(id, point, type = '', label = '') {
  let marker = markers.get(id);
  if (!point) {
    marker?.remove();
    markers.delete(id);
    return;
  }
  if (!map) return;
  if (!marker) {
    const el = document.createElement('div');
    el.className = 'pin ' + type;
    const dot = document.createElement('span');
    dot.className = 'dot';
    el.append(dot);
    if (label) el.append(document.createElement('b'));
    marker = new maplibregl.Marker({element:el}).setLngLat(coords(point)).addTo(map);
    markers.set(id, marker);
  }
  if (label) marker.getElement().querySelector('b').textContent = label;
  marker.setLngLat(coords(point));
  return marker.getElement().firstChild;
}

function offset() {
  return mobile() ? [0, -Math.min(innerHeight * .21, $('sheet').offsetHeight / 2)] : [185, 0];
}

export function focusPoint(point, zoom = 14) {
  map?.easeTo({center:coords(point), zoom, offset:offset(), duration:520});
}

export function showAvenue(index, focus = true) {
  const p = avenues[index];
  street = p ? (index === 0 ? 'Av. Mariano Pastor Sevilla' : p.name) : '';
  if (ready) {
    for (const id of ['highlight','glow']) map.setFilter(id, ['==','name',street || '_']);
  }
  pin('avenue', p, 'avenue', p?.name);
  if (p && focus) focusPoint(p, 13.65);
}

export function setPath(path, fit = true) {
  points = path;
  if (!ready) return;
  map.getSource('route').setData(path.length < 2 ? empty : {type:'LineString', coordinates:path});
  if (!fit || path.length < 2) return;
  const box = new maplibregl.LngLatBounds();
  path.forEach(p => box.extend(p));
  const bottom = mobile() ? Math.min($('sheet').offsetHeight + 40, innerHeight * .58) : 80;
  map.fitBounds(box, {maxZoom:16, padding:{left:mobile()?38:450,right:85,top:100,bottom},duration:480});
}

export function setTraffic(fc = empty) {
  traffic = fc;
  if (ready) map.getSource('traffic').setData(fc);
}

export async function setUpMap(onPick) {
  new ResizeObserver(() => document.documentElement.style.setProperty('--sheet-height', $('sheet').offsetHeight + 'px')).observe($('sheet'));
  try {
    const style = await (await fetch('/map/style.json')).json();
    style.glyphs = location.origin + '/map/{fontstack}/{range}.pbf';
    style.sources.ves.data = location.origin + '/map/district.geojson';
    map = new maplibregl.Map({container:'map', center, zoom:13.45, minZoom:10.5, maxZoom:19,
      style, attributionControl:false, maxBounds:[[-77.07,-12.34],[-76.81,-12.09]]});
    map.addControl(new maplibregl.AttributionControl({compact:false}));
    map.addControl(new maplibregl.ScaleControl({unit:'metric',maxWidth:110}));
    map.jumpTo({center,zoom:13.65});
    map.panBy(offset().map(n=>-n), {duration:0});
    map.on('click', e => {
      const {lat,lng} = e.lngLat;
      onPick({lat,lon:lng,name:lat.toFixed(5) + ', ' + lng.toFixed(5)});
    });
    map.on('rotate', () => { $('north').querySelector('svg').style.transform = 'rotate('+(-map.getBearing())+'deg)'; });
    $('zoomIn').onclick = () => map.zoomIn();
    $('zoomOut').onclick = () => map.zoomOut();
    $('north').onclick = () => map.resetNorthPitch();
    map.once('load', () => {
      for (const id of ['traffic','route']) map.addSource(id, {type:'geojson',data:empty});
      function line(id, source, color, width, opacity=1, filter) {
        map.addLayer({id, type:'line', source, ...(filter && {filter}),
          layout:{'line-join':'round','line-cap':'round'},
          paint:{'line-color':color,'line-width':width,'line-opacity':opacity}},'local-label');
      }
      line('glow','ves','#27d9df',13,.2,['==','name',street || '_']);
      line('highlight','ves','#45e5db',3,.95,['==','name',street || '_']);
      line('traffic','traffic',['match',['get','estado'],'fluido','#46d994','moderado','#f5c759',
        'congestionado','#ff8536','severo','#fa5c62','#768191'],3,.86);
      line('outline','route','#092632',11);
      line('path','route','#51f5e6',6);
      ready = true;
      setTraffic(traffic);
      setPath(points);
      if (street) showAvenue(Math.max(0, avenues.findIndex(p => p.name === street)), false);
    });
  } catch {
    $('mapError').hidden = false;
    document.querySelector('.tools').hidden = true;
  }
}
