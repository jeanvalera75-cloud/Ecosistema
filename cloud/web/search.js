const normalize = name => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/^(av\.?|avenida|calle|jiron|jr\.?) +/, '').trim();
const index = Promise.all(['establecimientos','calles'].map(async name => {
  const rows = await (await fetch('/vesmove_'+name+'.json')).json();
  return rows.map(([name,lat,lon,area,kind,aliases=[]]) => ({
    place:{name,lat,lon}, area:area || 'Villa El Salvador',
    key:normalize([name,...aliases, name.includes('Tecnológica de Lima Sur') ? 'untels' : ''].join(' '))
  }));
})).then(groups=>groups.flat());

export function bindSearch(input, select, reset) {
  const field = input.parentElement, list = field.nextElementSibling;
  const clear = field.querySelector('.clear');
  const close = () => { list.hidden = true; list.replaceChildren(); };
  if (clear) clear.onclick = () => { input.value = ''; clear.hidden = true; close(); input.focus(); };
  input.oninput = async () => {
    const query = normalize(input.value);
    close();
    reset();
    if (clear) clear.hidden = !query;
    if (query.length < 2) return;
    try {
      const all = await index;
      if (query !== normalize(input.value) || document.activeElement !== input) return;
      const seen = new Set();
      const results = all.filter(({key}) => query.split(/\s+/).every(word => key.includes(word)))
        .sort((a,b)=>a.key.indexOf(query)-b.key.indexOf(query));
      for (const {place,area} of results) {
        if (seen.has(place.name)) continue;
        seen.add(place.name);
        const button = document.createElement('button');
        button.textContent = place.name;
        button.title = area;
        button.onclick = () => { close(); select(place); };
        list.append(button);
        if (seen.size === 9) break;
      }
      if (!list.childElementCount) list.textContent = 'Sin resultados. Prueba otra dirección.';
    } catch { list.textContent = 'El índice de calles no está disponible.'; }
    list.hidden = false;
  };
  input.onkeydown = e => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter') list.querySelector('button')?.click();
  };
  document.addEventListener('click', e => { if (!list.contains(e.target) && e.target !== input) close(); });
}
