export const distance = meters => (meters / 1000).toLocaleString('es-PE', {maximumFractionDigits:2}) + ' km';
export function duration(seconds) {
  const minutes = Math.round(seconds / 60);
  if (seconds < 60) return Math.max(1, Math.round(seconds)) + ' s';
  return minutes >= 60 ? Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min' : minutes + ' min';
}

export function meters(a, b) {
  const dy = (a.lat - b.lat) * 111195;
  const dx = (a.lon - b.lon) * 111195 * Math.cos((a.lat + b.lat) * Math.PI / 360);
  return Math.hypot(dx, dy);
}

// Each segment is weighted by length. A red signal freezes the marker at its own fraction.
export function playback(route) {
  const path = route.geometria.coordinates.map(([lon,lat]) => ({lon,lat}));
  const cumulative = [0];
  for (let i = 1; i < path.length; i++) {
    cumulative.push(cumulative[i-1] + meters(path[i-1],path[i]));
  }
  return seconds => {
    let waiting = false, waited = 0;
    for (const event of route.eventos) {
      const elapsed = seconds - event.llegada_s;
      if (elapsed < 0) break;
      waited += Math.min(elapsed,event.espera_s);
      if (elapsed < event.espera_s) { waiting = true; break; }
    }
    const fraction = Math.max(0, Math.min(1, (seconds-waited)/route.movimiento_s));
    const target = fraction * cumulative.at(-1);
    let i = 1;
    while (i < path.length-1 && cumulative[i] < target) i++;
    const f = (target-cumulative[i-1]) / (cumulative[i]-cumulative[i-1] || 1);
    const a = path[i-1], b = path[i];
    return {waiting, fraction, point:{lat:a.lat+(b.lat-a.lat)*f,lon:a.lon+(b.lon-a.lon)*f}};
  };
}
