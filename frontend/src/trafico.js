let carga;

export function cargarTrafico() {
  carga ??= fetch(import.meta.env.BASE_URL + "ves-horarios.json")
    .then(respuesta => {
      if (!respuesta.ok) throw new Error("No se pudieron cargar los horarios.");
      return respuesta.json();
    })
    .then(tramos => {
      const porNombre = new Map();
      for (const tramo of tramos) {
        const clave = claveVia(tramo.nombre);
        if (!porNombre.has(clave)) porNombre.set(clave, []);
        porNombre.get(clave).push(tramo);
      }
      return porNombre;
    })
    .catch(error => {
      carga = undefined;
      throw error;
    });
  return carga;
}

export function claveVia(nombre = "") {
  return nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().trim().replace(/^(av(?:enida)?|jr|jiron|calle)\.?\s+/, "")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/^pastor sevilla$/, "mariano pastor sevilla");
}

export const horas = Array.from({ length: 48 }, (_, i) =>
  `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
);

export function horaLima(fecha = new Date()) {
  const reloj = new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
  });
  const [hora, minuto] = reloj.format(fecha).split(":").map(Number);
  return hora * 2 + Math.floor(minuto / 30);
}
