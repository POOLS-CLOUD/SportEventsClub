/* =====================================================================
   POOL ONLINE (modo organizador) · Supabase
   Crear la pool, ver la lista en tiempo real, cerrar/abrir la inscripción,
   quitar jugadores, pasar los apuntados al sorteo y publicar el resultado.
   Usa las funciones de index.html: $, esc, toast, ask, store, state, save, go,
   remember, recall, norm, upcomingTuesday, renderCourts.
   ===================================================================== */
"use strict";
const SUPABASE_URL = "https://nskjnxtdkahuddhaggvl.supabase.co";
const SUPABASE_KEY = "sb_publishable_jcBmfQOnuJ5_258zhnPkdA_dJHojx38";   // clave pública (publishable)
// Actualizaciones de la APK: la web publica la última versión en apk/version.json (ver publicar_apk.sh)
// Precio: la cantidad y, si es por pareja, «pareja» («6€» = por persona, «6€ pareja»); los eventos antiguos traían «6€ PERSONA»
const RE_PRECIO = /^(\d+(?:[.,]\d+)?)\s*(?:€|eur(?:os?)?)?\s*(?:(?:por|\/)\s*)?(persona|pers\.?|pp|pareja|par)?$/i;
const importeTxt = (v, en) => {
  const s = String(v || "").trim(); if (!s) return "";
  const m = s.match(RE_PRECIO);
  if (!m) return s;   // texto libre: tal cual
  const pareja = /^par/i.test(m[2] || "");
  return en ? `€${m[1]} per ${pareja ? "pair" : "person"}` : `${m[1]}€ por ${pareja ? "pareja" : "persona"}`;
};
const partesPrecio = v => { const s = String(v || "").trim(), m = s.match(RE_PRECIO);
  return m ? {cant: m[1] + "€", pareja: /^par/i.test(m[2] || "")} : {cant: s, pareja: false}; };
window.importeTxt = importeTxt;
const URL_VERSION = () => WEB_URL + "apk/version.json";
// novedades de la versión: una por línea, con guion
const novedades = v => {
  const l = Array.isArray(v.cambios) && v.cambios.length ? v.cambios : String(v.notas || "").split("\n").map(x => x.replace(/^\s*-\s*/, "")).filter(x => x.trim());
  return l.length ? `<div style="font-weight:500;font-size:13px;margin-top:4px;line-height:1.35">${l.map(x => `– ${esc(x)}`).join("<br>")}</div>` : "";
};
async function comprobarActualizacion(){
  if (!(window.Android && Android.versionCode && Android.actualizar)) return;   // solo en la APK
  try {
    const r = await fetch(URL_VERSION() + "?t=" + Date.now(), {cache: "no-store"});
    if (!r.ok) return;
    const v = await r.json();
    if (!(v && +v.versionCode > Android.versionCode() && /^https:\/\/pools-cloud\.github\.io\/.+\.apk$/.test(v.url || ""))) return;
    if ($("avisoAct")) $("avisoAct").remove();
    const d = document.createElement("div"); d.id = "avisoAct";
    d.style.cssText = "position:sticky;top:0;z-index:30;background:#E4FF3A;color:#0B1A2E;padding:10px 14px;display:flex;gap:10px;align-items:center;font:600 14px system-ui;box-shadow:0 2px 8px rgba(0,0,0,.15)";
    d.innerHTML = `<span style="flex:1">🆕 Nueva versión <b>${esc(v.versionName || "")}</b> disponible${novedades(v)}</span>
      <button class="btn small primary" id="bAct">Actualizar</button><button class="x" id="bActNo" title="Más tarde" style="color:#0B1A2E">×</button>`;
    document.body.insertBefore(d, document.body.firstChild);
    $("bAct").onclick = () => Android.actualizar(v.url, String(v.versionName || ""));
    $("bActNo").onclick = () => d.remove();
  } catch(e) { /* sin conexión: ya se mirará la próxima vez */ }
}
setTimeout(comprobarActualizacion, 1500);
document.addEventListener("visibilitychange", () => { if (!document.hidden) comprobarActualizacion(); });
const WEB_URL = "https://pools-cloud.github.io/SportEventsClub/";

// La sesión del organizador se guarda en los mismos archivos de la app (no en el navegador)
const sbStorage = {
  getItem: k => { try { const v = window.Android ? Android.getItem("sb." + k) : localStorage.getItem("sb." + k); return v || null; } catch(e) { return null; } },
  setItem: (k, v) => { try { window.Android ? Android.setItem("sb." + k, v) : localStorage.setItem("sb." + k, v); } catch(e) {} },
  removeItem: k => { try { window.Android ? Android.removeItem("sb." + k) : localStorage.removeItem("sb." + k); } catch(e) {} },
};

const cloud = {
  vista: "menu",   // menu | lista | crear | evento
  sb: null, user: null, organizer: false, pool: null, inscritos: [], pools: [], channel: null, busy: false,
};
const DIAS = ["DOMINGO", "LUNES", "MARTES", "MIÉRCOLES", "JUEVES", "VIERNES", "SÁBADO"];
const MESES_C = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"];
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fromIso = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const DAYS_EN = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
const poolTitle = iso => { const d = fromIso(iso); return window.APP_LANG === "en" ? `${DAYS_EN[d.getDay()]} POOL` : `POOL DEL ${DIAS[d.getDay()]}`; };
const poolUrl = p => WEB_URL + "?pool=" + p.codigo;
// Formato del evento: Pool (parejas fijas) o Mixing; categoría; asignación de pistas
const CATEGORIAS = {mixto: "Mixto", chicos: "Masculino", chicas: "Femenino"};
// en un Pool «por orden» es lo mismo que «manual»: P1 contra P2 en la pista 1… según el orden de «Jugadores»
const asignacionDe = p => { const a = p.asignacion || (p.parejas_fijas ? "manual" : "azar"); return p.parejas_fijas && a === "orden" ? "manual" : a; };
// Pool, o Mixing ✋ Manual: cada jugador tiene su puesto (posicion) y la pareja k son los puestos 2k-2 y 2k-1
const porPuestos = p => !!p && (!!p.parejas_fijas || asignacionDe(p) === "manual");
const ASIGNACIONES = {azar: "🎲 pistas al azar", orden: "🔢 pistas por orden de registro", manual: "✋ pistas en el orden que pones en Jugadores"};
const formatoTxt = p => `${p.parejas_fijas ? "🤝 Pool (parejas fijas)" : "🔀 Mixing"} · ${CATEGORIAS[p.tipo_sorteo] || "Mixto"} · NIVEL: ${p.nivel || "-"} · ${ASIGNACIONES[asignacionDe(p)] || ASIGNACIONES.azar}`;
// Emojis de una opción de la encuesta según sus palabras («Padel y Paella» → «🎾🥘 Padel y Paella»)
const EMOJIS_OPCION = [[/p[aá]del/, "🎾"], [/tenis/, "🎾"], [/squash/, "🏸"], [/paella/, "🥘"], [/barbacoa|parrillada|asado/, "🍖"],
  [/pizza/, "🍕"], [/hamburgues/, "🍔"], [/sushi/, "🍣"], [/tapa/, "🍤"], [/marisco|gamba/, "🦐"], [/pescad|chiringuito|espeto/, "🐟"],
  [/cena|comida|almuerzo|restaurante|men[uú]/, "🍽️"], [/desayuno|caf[eé]/, "☕"], [/cerveza|ca[ñn]a/, "🍺"], [/vino/, "🍷"], [/copa|c[oó]ctel|gin/, "🍸"],
  [/tarta|pastel/, "🎂"], [/f[uú]tbol|partido de f/, "⚽"], [/baloncesto/, "🏀"], [/voley/, "🏐"], [/golf/, "⛳"], [/playa/, "🏖️"], [/piscina|nadar/, "🏊"],
  [/fiesta/, "🎉"], [/m[uú]sica|concierto|dj/, "🎶"], [/karaoke/, "🎤"], [/baile|bailar/, "💃"], [/torneo|trofeo/, "🏆"], [/^s[ií](\s|$)/, "✅"], [/^no(\s|$)/, "❌"]];
const conEmojis = t => {
  const n = String(t || "").toLowerCase(), em = [];
  EMOJIS_OPCION.map(([re, e]) => [n.search(re), e]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0]).forEach(([, e]) => { if (!em.includes(e)) em.push(e); });
  return em.length ? em.join("") + " " + t : String(t || "");
};
window.conEmojis = conEmojis;
// ¿Se pierden los votos? Solo si cambia la pregunta o alguna opción que ya había (añadir opciones al final los conserva)
const encuestaPierdeVotos = (vieja, nueva) => !!vieja && (!nueva || nueva.pregunta !== vieja.pregunta || nueva.opciones.length < vieja.opciones.length
  || vieja.opciones.some((o, k) => nueva.opciones[k] !== o));
// Encuesta del evento: una pregunta y sus opciones; en la web, cada persona elige una al apuntarse (se ve lo que vota cada uno)
async function pintarResultadosEncuesta(p){
  const box = $("cEncRes"); if (!box) return;
  const r = await cloud.sb.rpc("resultados_encuesta", {p_pool: p.id});
  if (!$("cEncRes") || !cloud.pool || cloud.pool.id !== p.id) return;
  const v = r.data || [], total = v.reduce((a, b) => a + (+b || 0), 0);
  box.innerHTML = `<b>📊 ${esc(p.encuesta.pregunta)}</b>` + p.encuesta.opciones.map((o, k) => { const n = +v[k] || 0, pc = total ? Math.round(n / total * 100) : 0;
    return `<div class="encfila"><span>${esc(conEmojis(o))}</span><span>${n} · ${pc}%</span></div><div class="encbar"><i style="width:${pc}%"></i></div>`; }).join("")
    + `<div class="help" style="margin:2px 0 0">${total} voto${total === 1 ? "" : "s"}</div>`;
}
function editarEncuesta(p){
  const e = p.encuesta || {pregunta: "", opciones: ["", ""]};
  let opciones = (e.opciones || []).slice(); while (opciones.length < 2) opciones.push("");
  const m = document.createElement("div"); m.className = "modal";
  m.innerHTML = `<div class="box"><p style="margin:0 0 8px;font-weight:700">📊 Encuesta</p>
    <label style="display:flex;gap:10px;align-items:center;font-weight:600;font-size:15px;padding:4px 0">
      <input type="checkbox" id="enOn" ${p.encuesta_activa ? "checked" : ""} style="width:22px;height:22px;margin:0"><span>Encuesta activada <span class="help" style="font-weight:400">(al apuntarse en la web hay que elegir una opción)</span></span></label>
    <div id="enBox">
      <label class="lbl" style="margin-top:8px">Pregunta<input type="text" id="enQ" maxlength="200" value="${esc(e.pregunta || "")}" placeholder="¿Qué preferís?"></label>
      <div id="enOps"></div>
      <button type="button" class="btn small ghost ancho" id="enMas" style="margin-top:6px">＋ Añadir opción</button>
    </div>
    <p class="help" id="enErr" style="color:#d32f2f;min-height:18px;margin:8px 0 0"></p>
    <div class="row" style="margin-top:8px;gap:8px"><button class="btn ghost" id="enNo" style="flex:1">Cancelar</button><button class="btn primary" id="enSi" style="flex:1">Guardar</button></div></div>`;
  document.body.appendChild(m);
  const pintar = () => {
    m.querySelector("#enOps").innerHTML = opciones.map((o, k) => `<div class="linea" style="margin-top:6px"><span style="flex:none;width:70px">Opción ${k + 1}</span>
      <input type="text" data-op="${k}" maxlength="80" value="${esc(o)}" style="flex:1;min-width:0;margin:0" placeholder="${k === 0 ? "Partido" : k === 1 ? "Partido con paella" : ""}">
      ${opciones.length > 2 ? `<button type="button" class="btn small ghost" data-quita="${k}" title="Quitar opción" style="flex:none">×</button>` : ""}</div>`).join("");
    m.querySelectorAll("[data-op]").forEach(x => x.oninput = () => { opciones[+x.dataset.op] = x.value; m.querySelector("#enErr").textContent = ""; });
    m.querySelectorAll("[data-quita]").forEach(b => b.onclick = () => { opciones.splice(+b.dataset.quita, 1); pintar(); });
  };
  pintar();
  m.querySelector("#enMas").onclick = () => { if (opciones.length >= 10) { m.querySelector("#enErr").textContent = "Como máximo, 10 opciones"; return; }
    opciones.push(""); pintar(); const l = m.querySelectorAll("[data-op]"); l[l.length - 1].focus(); };
  m.querySelector("#enNo").onclick = () => m.remove();
  m.querySelector("#enSi").onclick = async () => {
    const on = m.querySelector("#enOn").checked, pregunta = m.querySelector("#enQ").value.replace(/\s+/g, " ").trim();
    const ops = opciones.map(o => o.replace(/\s+/g, " ").trim()).filter(Boolean), err = t => m.querySelector("#enErr").textContent = t;
    if (on && !pregunta) return err("Escribe la pregunta");
    if (on && ops.length < 2) return err("Pon al menos dos opciones");
    const nueva = pregunta && ops.length >= 2 ? {pregunta, opciones: ops} : p.encuesta || null;
    const cambia = JSON.stringify(nueva) !== JSON.stringify(p.encuesta || null);
    if (cambia && encuestaPierdeVotos(p.encuesta, nueva) && !await ask("Has cambiado la pregunta o una opción que ya había.\n\nLos votos que ya había se pondrán a cero. (Añadir opciones nuevas no borra los votos.)", "Guardar")) return;
    m.remove();
    guard(async () => {
      const r = await cloud.sb.from("pools").update({encuesta_activa: on && !!nueva, encuesta: nueva}).eq("id", p.id);
      if (r.error) throw new Error(/encuesta/.test(r.error.message || "") ? "Falta ejecutar cambio_55_encuesta.sql en Supabase" : cloudError(r.error));
      await reloadPool(); cloud.pools = cloud.pools.map(x => x.id === p.id ? cloud.pool : x);
      toast(on ? "📊 Encuesta activada: en la web hay que elegir una opción al apuntarse" : "Encuesta desactivada");
    });
  };
}
// Aviso del evento en la web: suspendido o en stand by (solo se ven nombre, fecha, club y el cartel)
const AVISOS_EV = {suspendido: "⚠️ SUSPENDIDO", standby: "⏸️ EN STAND BY"};
function elegirAvisoEv(actual){
  return new Promise(res => {
    const m = document.createElement("div"); m.className = "modal";
    const op = (v, txt, sub, cls) => `<button class="btn ${cls}${(actual || null) === v ? " sel" : ""}" data-av="${v || ""}" style="width:100%;margin-top:8px;text-align:left">${txt}<small style="display:block;font-weight:400;opacity:.85">${sub}</small></button>`;
    m.innerHTML = `<div class="box"><p style="margin:0 0 4px;font-weight:700">Aviso en la web</p>
      <p class="help" style="margin:0">Con un aviso, en la web solo se ven el nombre, la fecha, el club y el cartel. Los jugadores y las pistas no se borran.</p>
      ${op("suspendido", "⚠️ SUSPENDIDO", "Cartel rojo de alerta", "avsus")}
      ${op("standby", "⏸️ EVENTO EN STAND BY", "Cartel naranja de pausa", "avsb")}
      ${op(null, "✅ Sin aviso", "El evento se ve con normalidad", "ghost")}
      <button class="btn ghost" id="avNo" style="width:100%;margin-top:12px">Cancelar</button></div>`;
    document.body.appendChild(m);
    const fin = v => { m.remove(); res(v); };
    m.querySelector("#avNo").onclick = () => fin(undefined);
    m.querySelectorAll("[data-av]").forEach(b => b.onclick = () => fin(b.dataset.av || null));
  });
}
// «cada semana · 10:00», «cada 3 días · 18:30», «cada 2 meses · 10:00»
const reglaTxt = p => { const n = Math.max(1, +p.repetir_n || 1), c = p.repetir_cada || "semana";
  const u = c === "dias" ? (n > 1 ? "días" : "día") : c === "mes" ? (n > 1 ? "meses" : "mes") : (n > 1 ? "semanas" : "semana");
  return `cada ${n > 1 ? n + " " : ""}${u} · ${String(p.repetir_hora || "10:00").slice(0, 5)}`; };
// Ubicación: solo enlaces de Google Maps (lo mismo que comprueba la base de datos); sin enlace, se busca el club por su nombre
const RE_MAPS = /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.(com|[a-z]{2}|com\.[a-z]{2}|co\.[a-z]{2})\/maps|maps\.google\.(com|[a-z]{2}|com\.[a-z]{2}|co\.[a-z]{2}))(\/|\?|$)/i;
const mapsUrl = p => p.ubicacion && RE_MAPS.test(p.ubicacion) ? p.ubicacion : p.club ? "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(p.club) : "";
window.poolUrl = poolUrl;
const ESTADOS = {abierta: ["Inscripción abierta", ""], cerrada: ["Inscripción cerrada", "warnp"], sorteada: ["Pistas asignadas · solo reservas", "okp"]};
// Lista y reservas de un evento. Con parejas fijas manda el hueco; si no, el orden de inscripción.
// Los que se apuntan después del sorteo (reserva = true) siempre van a reservas.
function partir(p, inscritos){
  const max = p.max_jugadores;
  if (p.parejas_fijas) return {lista: inscritos.filter(i => i.posicion != null && i.posicion < max), reservas: inscritos.filter(i => i.posicion != null && i.posicion >= max)};
  const normal = inscritos.filter(i => !i.reserva);
  return {lista: normal.slice(0, max), reservas: normal.slice(max).concat(inscritos.filter(i => i.reserva))};
}

/* Cabecera de las pistas (texto) <-> campos de la pool */
function poolToHeader(p){
  return [p.titulo, p.horario && `HORARIO: ${p.horario}`, p.importe && `IMPORTE: ${importeTxt(p.importe)}`, p.club && `CLUB: ${p.club}`, p.notas].filter(Boolean).join("\n");
}
function headerToFields(text){
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
  const f = {titulo: "", horario: "", importe: "", club: "", notas: ""}, extra = [];
  lines.forEach((l, i) => {
    const h = l.match(/^HORARIO:\s*(.+)$/i), m = l.match(/^IMPORTE:\s*(.+)$/i), c = l.match(/^CLUB:\s*(.+)$/i);
    if (h) f.horario = h[1].trim(); else if (m) f.importe = m[1].trim(); else if (c) f.club = c[1].trim();
    else if (!f.titulo && i === 0) f.titulo = l; else extra.push(l);
  });
  f.notas = extra.join("\n");
  return f;
}
/* Deporte y clubes memorizados */
const DEPORTES = {padel: "🎾 Pádel", tenis: "🎾 Tenis"};
// Tipo de evento: icono (emoji) y tipo; «custom» lleva su propio nombre. Sin icono, el de siempre (🎾)
const TIPOS_EV = {padel: "Pádel", tenis: "Tenis", squash: "Squash", custom: "Custom"};
const ICONOS_EV = ["🎾", "🏓", "🏸", "⚽", "🏀", "🏐", "🏈", "⚾", "🥎", "🏉", "🏒", "🏑", "🏏", "⛳", "🎳", "🥊", "🏊", "🚴", "🏃", "🧘", "🏋️", "🤸", "⛷️", "🏄", "🎯", "🎱", "♟️", "🏆", "🥇", "🎉", "🍻", "🥘", "🍽️", "🎂", "🎶", "💃", "📢", "⭐", "🔥", "❤️", "✅", "📅", "📍", "💬", "📱", "👥"];
const icoEv = p => (p && p.icono) || "🎾";
const tipoEvTxt = p => p && p.deporte === "custom" ? (p.deporte_nombre || "Evento") : TIPOS_EV[(p && p.deporte) || "padel"] || "Pádel";
const getClubes = () => { const l = store.get("clubes", null); return Array.isArray(l) ? l : ["Club de Raqueta de Benalmádena"]; };
function recordarClub(nombre){
  nombre = clean(nombre || ""); if (!nombre) return;
  const l = getClubes(); if (!l.some(c => norm(c) === norm(nombre))) { l.push(nombre); store.set("clubes", l); }
}
// Club: desplegable con los clubs ya usados y «✏️ Otro club…» para escribir uno nuevo (🗑 lo quita de la lista)
function clubSelectHtml(px, actual){
  const l = getClubes().slice(); if (actual && !l.some(c => norm(c) === norm(actual))) l.unshift(actual);
  return `<div class="lbl"><div class="linea"><span>Club</span><select id="${px}ClubSel" style="flex:1;min-width:0;margin:0">${l.map(c => `<option value="${esc(c)}"${norm(c) === norm(actual || "") ? " selected" : ""}>${esc(c)}</option>`).join("")}
      <option value="__otro"${!actual ? " selected" : ""}>✏️ Otro club…</option></select>
      <button type="button" class="btn small ghost" id="${px}ClubDel" title="Quitar este club de la lista" style="flex:none">🗑</button></div>
    <input type="text" id="${px}Club" value="${esc(actual || "")}" placeholder="Nombre del club" style="margin-top:6px"${actual ? " hidden" : ""}></div>`;
}
function wireUbicacion(px){
  const t = $(px + "UbiTog"), b = $(px + "UbiBox"); if (!t || !b) return;
  t.onclick = e => { e.preventDefault(); b.hidden = !b.hidden; t.querySelector("span").textContent = b.hidden ? "▼" : "▲"; if (!b.hidden) $(px + "Ubi").focus(); };
}
function wireClubSelect(px){
  const sel = $(px + "ClubSel"), inp = $(px + "Club"); if (!sel || !inp) return;
  sel.onchange = () => { const otro = sel.value === "__otro"; inp.hidden = !otro; inp.value = otro ? "" : sel.value; if (otro) inp.focus(); };
  $(px + "ClubDel").onclick = () => {
    if (sel.value === "__otro") return;
    const l = getClubes().filter(c => norm(c) !== norm(sel.value)); store.set("clubes", l);
    sel.querySelector(`option[value="${CSS.escape(sel.value)}"]`).remove(); sel.dispatchEvent(new Event("change")); toast("Club quitado de la lista");
  };
}
function clubChips(){
  const l = getClubes();
  return l.length ? l.map((c, i) => `<span class="chip" style="display:inline-flex;align-items:center;gap:6px;border-style:solid">
      <span data-club="${i}" style="cursor:pointer">${esc(c)}</span><button type="button" class="x" data-delclub="${i}" title="Quitar de la lista" style="font-size:18px;padding:0 2px">×</button></span>`).join("")
    : `<span class="help">No hay clubes guardados: escribe uno y se guardará al crear el evento.</span>`;
}
function wireClubChips(px){
  const box = $(px + "Clubs"); if (!box) return;
  box.querySelectorAll("[data-club]").forEach(el => el.onclick = () => { $(px + "Club").value = getClubes()[+el.dataset.club]; });
  box.querySelectorAll("[data-delclub]").forEach(b => b.onclick = () => {
    const l = getClubes(); l.splice(+b.dataset.delclub, 1); store.set("clubes", l);
    ["n", "e"].forEach(x => { if ($(x + "Clubs")) { $(x + "Clubs").innerHTML = clubChips(); wireClubChips(x); } });
  });
}
// Emails de otros administradores del evento. Al crear, se proponen los de la última vez (cada uno con su ×).
cloud.adminsForm = {};
const adminsRecordados = () => { const l = store.get("adminsRecordados", []); return Array.isArray(l) ? l : []; };
const listaAdmins = px => cloud.adminsForm[px] || (cloud.adminsForm[px] = px === "n" ? adminsRecordados().slice() : []);
// Quien creó el evento: sale el primero, con 👑, y no se puede quitar (al crear, es quien está conectado)
cloud.creadorForm = {};
const creadorDe = px => px === "n" ? String(cloud.user && cloud.user.email || "").toLowerCase() : cloud.creadorForm[px] || "";
function adminsChips(px){
  const c = creadorDe(px), l = listaAdmins(px).filter(e => e !== c);
  const cre = c ? `<span class="chip" style="display:inline-flex;align-items:center;gap:6px;border-style:solid;background:#fff7e0;border-color:#c9a227" title="Creó el evento: no se puede quitar">👑 ${esc(c)} <small style="color:#8a6d00">(creador)</small></span>` : "";
  return cre + (l.length ? l.map(e => `<span class="chip" style="display:inline-flex;align-items:center;gap:6px;border-style:solid">${esc(e)}<button type="button" class="x" data-deladm="${esc(e)}" title="Quitar" style="font-size:18px;padding:0 2px">×</button></span>`).join("")
    : `<span class="help" style="display:block;margin-top:4px">${c && px !== "n" ? "Nadie más." : "Nadie más: solo tú gestionarás este evento."}</span>`);
}
function wireAdmins(px){
  const box = $(px + "Adm"); if (!box) return;
  const pinta = () => { box.innerHTML = adminsChips(px); wireAdmins(px); };
  box.querySelectorAll("[data-deladm]").forEach(b => b.onclick = () => {
    const l = listaAdmins(px), k = l.indexOf(b.dataset.deladm); if (k >= 0) l.splice(k, 1);
    if (px === "n") store.set("adminsRecordados", l.slice());   // al crear, también se olvida para la próxima vez
    pinta();
  });
  const add = () => {
    const e = $(px + "AdmIn").value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { toast("Escribe un email válido"); return; }
    if (cloud.user && e === String(cloud.user.email || "").toLowerCase()) { toast("Ese eres tú: ya puedes gestionarlo"); return; }
    if (e === creadorDe(px)) { toast("Es quien creó el evento: ya puede gestionarlo"); return; }
    const l = listaAdmins(px); if (!l.includes(e)) l.push(e);
    if (px === "n") store.set("adminsRecordados", l.slice());
    $(px + "AdmIn").value = ""; pinta();
  };
  $(px + "AdmAdd").onclick = add;
  $(px + "AdmIn").onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); add(); } };
}
// Al abrir «Editar datos evento» se cargan los administradores actuales
async function cargarAdminsForm(px, p){
  cloud.creadorForm[px] = "";
  try {
    const [r, c] = await Promise.all([cloud.sb.rpc("admins_evento", {p_pool: p.id}),
      Promise.resolve(cloud.sb.rpc("creador_evento", {p_pool: p.id})).catch(() => ({error: true}))]);
    cloud.adminsForm[px] = r.error ? [] : (r.data || []).map(x => typeof x === "string" ? x : x.admins_evento);
    cloud.creadorForm[px] = c && !c.error && typeof c.data === "string" ? c.data.toLowerCase() : "";
  } catch(e) { cloud.adminsForm[px] = []; }
  if ($(px + "Adm")) { $(px + "Adm").innerHTML = adminsChips(px); wireAdmins(px); }
}
async function guardarAdmins(p, px, nuevo){
  const r = await cloud.sb.rpc("poner_admins", {p_pool: p.id, p_emails: listaAdmins(px)});
  if (r.error) { toast(r.error.code === "PGRST202" ? "Falta ejecutar cambio_20_admins_por_evento.sql en Supabase" : "No se pudieron guardar los administradores: " + cloudError(r.error)); return; }
  const sin = r.data || [];
  if (sin.length) setTimeout(() => toast(`Aviso: ${sin.join(", ")} aún no ${sin.length === 1 ? "es organizador" : "son organizadores"}. Podrá${sin.length === 1 ? "" : "n"} gestionarlo cuando tenga${sin.length === 1 ? "" : "n"} cuenta.`), 1500);
  if (nuevo) cloud.adminsForm.n = null;   // el siguiente evento vuelve a proponer los recordados
}

/* ---------- «Nueva semana»: el mismo evento, 7 días después, con la lista vacía ---------- */
async function nuevaSemana(p){
  const d = fromIso(p.fecha || isoDate(new Date())); d.setDate(d.getDate() + 7);
  const fijosEv = (p.iniciales || []).map(x => x.nombre).filter(Boolean);
  const nf = isoDate(d), ini = fijosEv.length || cuantosIniciales(!!p.sin_pistas);
  if (!await ask(`🔁 ¿Crear el evento de la semana siguiente?\n\n«${p.titulo}» · 🗓️ ${fechaCorta(nf)}\n\nMismos datos, administradores y canal de Telegram. La lista empieza vacía y con la inscripción abierta. Este evento se queda como historial.`,
    "Crear", ini ? `Apuntar ya a los jugadores iniciales (${ini})` : null)) return;
  const conIniciales = !!ini && $("modalCheck").checked;
  guard(async () => {
    const campos = ["titulo", "horario", "importe", "club", "notas", "deporte", "tipo_sorteo", "parejas_fijas", "max_jugadores", "max_reservas", "aviso_pista", "oculto", "ubicacion", "iniciales", "asignacion", "nivel", "max_por_movil", "icono", "deporte_nombre", "sin_pistas", "sorteo_auto_min"];
    const row = {fecha: nf, estado: "abierta"};
    campos.forEach(k => { if (p[k] !== undefined) row[k] = p[k]; });
    const data = await savePool(row);
    // mismos administradores
    try {
      const r = await cloud.sb.rpc("admins_evento", {p_pool: p.id});
      const l = r.error ? [] : (r.data || []).map(x => typeof x === "string" ? x : x.admins_evento);
      if (l.length) await cloud.sb.rpc("poner_admins", {p_pool: data.id, p_emails: l});
    } catch(e) { }
    cloud.pools.unshift(data); await selectPool(data); cloud.vista = "evento";
    state.header = poolToHeader(data); save();
    let n = 0;
    if (conIniciales) {
      const {nombres, numeros, telefonos} = fijosEv.length ? {nombres: fijosEv, numeros: [], telefonos: []} : parseNombres(getLista(!!p.sin_pistas));
      n = nombres.length ? await apuntarFijos(data, nombres, numeros) : 0;
      if (n && telefonos.some(Boolean)) await ponerTelefonos(data, nombres, telefonos);
    }
    // el canal al final: el bot publica un solo anuncio con el evento nuevo
    if (p.telegram_canal) { const rc = await cloud.sb.rpc("poner_canal", {p_pool: data.id, p_canal: p.telegram_canal}); if (!rc.error) await reloadPool(); }
    renderCloud();
    toast(`🔁 Evento del ${fechaCorta(nf)} creado${n ? ` con ${n} jugador(es)` : ""}${p.telegram_canal ? " y anunciado en Telegram" : ""}`);
  });
}

/* ---------- Telegram: cada canal se vincula una vez; cada evento elige el suyo ---------- */
cloud.canales = null;
const TG_FN = SUPABASE_URL + "/functions/v1/telegram";
// Alta, contraseña y baja de administradores (solo el creador): función «admins» del servidor
const ADMINS_FN = SUPABASE_URL + "/functions/v1/admins";
async function llamarAdmins(cuerpo){
  const { data } = await cloud.sb.auth.getSession(), t = data && data.session && data.session.access_token;
  if (!t) throw new Error("Vuelve a entrar con tu usuario");
  let r;
  try { r = await fetch(ADMINS_FN, {method: "POST", headers: {"Content-Type": "application/json", Authorization: "Bearer " + t, apikey: SUPABASE_KEY}, body: JSON.stringify(cuerpo)}); }
  catch(e) { throw new Error("Sin conexión con el servidor"); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 404 && !j.error) throw new Error("Falta crear la función «admins» en Supabase (Edge Functions)");
  if (r.status === 401 && !j.error) throw new Error("En la función «admins» de Supabase hay que desactivar «Enforce JWT Verification» (pestaña Settings)");
  if (!j.ok) throw new Error({SOLO_CREADOR: "Solo lo puede hacer el creador", EMAIL: "Ese email no es válido", PASSWORD_CORTA: "La contraseña debe tener al menos 12 caracteres",
    NO_EXISTE: "No hay ninguna cuenta con ese email", NO_ES_ADMIN: "Esa cuenta no es de un administrador", NO_A_TI_MISMO: "No te puedes quitar a ti mismo",
    ES_CREADOR: "Es el creador del sistema: no se puede quitar"}[j.error] || j.error || "No se pudo hacer");
  return j;
}
async function cargarCanales(){
  try { const r = await cloud.sb.rpc("mis_canales"); cloud.canales = r.error ? null : window.filtrarCanales ? filtrarCanales(r.data || []) : (r.data || []); } catch(e) { cloud.canales = null; }
  return cloud.canales;
}
const nombreCanal = id => ((cloud.canales || []).find(c => c.id === id) || {}).titulo || "";
async function nombreBot(){
  if (cloud.bot !== undefined) return cloud.bot;
  try { const r = await fetch(TG_FN); cloud.bot = (await r.json()).bot || null; } catch(e) { cloud.bot = null; }
  return cloud.bot;
}
// Ventana para vincular un canal nuevo: muestra el código y espera a que se publique en el canal
async function vincularCanal(pool){
  const r = await cloud.sb.rpc("codigo_telegram", {p_pool: pool ? pool.id : null, ...(window.clubId && clubId() ? {p_club: clubId()} : {})});
  if (r.error) { toast(r.error.code === "PGRST202" ? "Falta ejecutar 08_telegram.sql del proyecto de clubs en Supabase" : "No se pudo crear el código: " + cloudError(r.error)); return null; }
  const codigo = r.data, bot = await nombreBot(), antes = new Set((cloud.canales || []).map(c => c.id));
  return new Promise(res => {
    const m = document.createElement("div"); m.className = "modal";
    m.innerHTML = `<div class="box"><p style="margin:0 0 8px;font-weight:700">📣 Vincular un canal de Telegram</p>
      <ol class="help" style="margin:0 0 10px;padding-left:18px;display:grid;gap:6px">
        <li>En Telegram, abre tu canal → Administradores → Añadir administrador → busca <b>${esc(bot || "el bot de Sport Events")}</b> y dale permiso para <b>publicar mensajes</b>.</li>
        <li>Publica en el canal este código (caduca en 30 minutos):</li></ol>
      <div style="text-align:center;font:800 28px system-ui;letter-spacing:2px;padding:10px;border:2px dashed var(--accent);border-radius:12px;margin-bottom:6px">${esc(codigo)}</div>
      <button class="btn small" id="tgCopiar" style="width:100%;margin-bottom:10px">📋 Copiar código</button>
      <p class="help" id="tgEstado" style="margin:0 0 10px;text-align:center">⏳ Esperando a que publiques el código…</p>
      <button class="btn ghost" id="tgCerrar" style="width:100%">Cerrar</button></div>`;
    document.body.appendChild(m);
    let vivo = true;
    const fin = v => { vivo = false; m.remove(); res(v); };
    m.querySelector("#tgCopiar").onclick = async () => { await copyText(codigo); toast("📋 Código copiado"); };
    m.querySelector("#tgCerrar").onclick = () => fin(null);
    (async function esperar(){
      for (let k = 0; vivo && k < 600; k++) {
        await new Promise(t => setTimeout(t, 3000)); if (!vivo) return;
        const l = await cargarCanales() || [], nuevo = l.find(c => !antes.has(c.id));
        if (pool) { await reloadPool(); if (cloud.pool && cloud.pool.telegram_canal && !antes.has(cloud.pool.telegram_canal)) { toast(`✅ Canal «${nombreCanal(cloud.pool.telegram_canal)}» vinculado`); fin(cloud.pool.telegram_canal); return; } }
        if (nuevo) { toast(`✅ Canal «${nuevo.titulo}» vinculado`); fin(nuevo.id); return; }
      }
    })();
  });
}
// Elegir el canal de un evento ya creado
async function elegirCanal(p){
  await cargarCanales();
  if (cloud.canales === null) { toast("Falta ejecutar 08_telegram.sql del proyecto de clubs en Supabase"); return; }
  const actual = p.telegram_canal || "";
  const m = document.createElement("div"); m.className = "modal";
  m.innerHTML = `<div class="box"><p style="margin:0 0 10px;font-weight:700">📣 Canal de Telegram del evento</p>
    <div style="display:grid;gap:6px;margin-bottom:10px">
      ${cloud.canales.map(c => `<label style="display:flex;gap:8px;align-items:center;font-weight:600"><input type="radio" name="tgc" value="${esc(c.id)}"${c.id === actual ? " checked" : ""}> ${esc(c.titulo)}</label>`).join("")}
      <label style="display:flex;gap:8px;align-items:center;color:var(--muted)"><input type="radio" name="tgc" value=""${actual ? "" : " checked"}> Sin canal (no publicar en Telegram)</label>
    </div>
    <button class="btn small" id="tgNuevo" style="width:100%;margin-bottom:10px">＋ Vincular un canal nuevo</button>
    <div class="row"><button class="btn ghost" id="tgNo" type="button">Cancelar</button><button class="btn primary" id="tgSi" type="button">Guardar</button></div></div>`;
  document.body.appendChild(m);
  m.querySelector("#tgNo").onclick = () => m.remove();
  m.querySelector("#tgNuevo").onclick = async () => { m.remove(); if (await vincularCanal(p)) { await reloadPool(); renderCloud(); } };
  m.querySelector("#tgSi").onclick = () => guard(async () => {
    const v = (m.querySelector("input[name=tgc]:checked") || {}).value || null;
    m.remove();
    const r = await cloud.sb.rpc("poner_canal", {p_pool: p.id, p_canal: v});
    if (r.error) throw r.error;
    if (v) store.set("canalRecordado", v);
    await reloadPool(); renderCloud();
    toast(v ? `📣 Las novedades se publicarán en «${nombreCanal(v)}»` : "Este evento ya no publica en Telegram");
  });
}
// Selector de canal en el formulario de crear evento (propone el último usado)
// Canal de Telegram al crear: por defecto, ninguno (solo se marca el que se acaba de vincular)
function canalSelectHtml(rec = null){
  const l = cloud.canales || [];
  return `<option value="">Sin canal</option>` + l.map(c => `<option value="${esc(c.id)}"${c.id === rec ? " selected" : ""}>${esc(c.titulo)}</option>`).join("");
}
async function prepararCanalCrear(){
  await cargarCanales();
  const sel = $("nCanal"); if (!sel) return;
  if (cloud.canales === null) { $("nCanalBox").classList.add("hidden"); return; }
  sel.innerHTML = canalSelectHtml();
}

// Desplegable del 1 al 10 (si el evento ya tenía un valor mayor, también aparece)
const opciones1a10 = actual => { const l = [1,2,3,4,5,6,7,8,9,10]; if (actual > 10 && !l.includes(actual)) l.push(actual);
  return l.map(n => `<option value="${n}"${n === actual ? " selected" : ""}>${n}</option>`).join(""); };
// Formulario de pool (crear o editar)
// Encuesta en el formulario del evento: al crearlo ya se lanza con ella
function encuestaFormHtml(px, v){
  const e = v.encuesta || {}, ops = (e.opciones || []).slice(); while (ops.length < 2) ops.push("");
  return `<label style="display:flex;gap:10px;align-items:center;font-weight:600;font-size:15px;padding:4px 0">
        <input type="checkbox" id="${px}EncOn" ${v.encuesta_activa ? "checked" : ""} style="width:22px;height:22px;margin:0">
        <span>📊 Encuesta <span class="help" style="font-weight:400">(al apuntarse en la web eligen una opción; se ve junto a su nombre)</span></span></label>
      <div id="${px}EncBox" class="encbox${v.encuesta_activa ? "" : " hidden"}">
        <label class="lbl" style="margin:0">Pregunta<input type="text" id="${px}EncQ" maxlength="200" value="${esc(e.pregunta || "")}" placeholder="¿Qué preferís?"></label>
        <div id="${px}EncOps">${ops.map((o, k) => encuestaOpcionHtml(k, o, ops.length)).join("")}</div>
        <button type="button" class="btn small ghost ancho" id="${px}EncMas" style="margin-top:6px">＋ Añadir opción</button></div>`;
}
const encuestaOpcionHtml = (k, o, total) => `<div class="linea" style="margin-top:6px"><span style="flex:none;width:70px">Opción ${k + 1}</span>
  <input type="text" data-encop maxlength="80" value="${esc(o)}" style="flex:1;min-width:0;margin:0" placeholder="${k === 0 ? "Partido" : k === 1 ? "Partido con paella" : ""}">
  ${total > 2 ? `<button type="button" class="btn small ghost" data-encquita title="Quitar opción" style="flex:none">×</button>` : ""}</div>`;
function wireEncuestaForm(px){
  const on = $(px + "EncOn"), box = $(px + "EncBox"), ops = $(px + "EncOps"); if (!on || !box) return;
  const valores = () => [...ops.querySelectorAll("[data-encop]")].map(x => x.value);
  const pintar = l => { ops.innerHTML = l.map((o, k) => encuestaOpcionHtml(k, o, l.length)).join("");
    ops.querySelectorAll("[data-encquita]").forEach((b, k) => b.onclick = () => { const v = valores(); v.splice(k, 1); pintar(v); }); };
  pintar(valores());
  on.onchange = () => { box.classList.toggle("hidden", !on.checked); if (on.checked && !$(px + "EncQ").value) $(px + "EncQ").focus(); };
  $(px + "EncMas").onclick = () => { const v = valores(); if (v.length >= 10) { toast("Como máximo, 10 opciones"); return; }
    v.push(""); pintar(v); const l = ops.querySelectorAll("[data-encop]"); l[l.length - 1].focus(); };
}
// lo que dice el formulario: {activa, encuesta} o, si falta algo, {error}
function encuestaDeForm(px){
  if (!$(px + "EncOn")) return null;
  const activa = $(px + "EncOn").checked, pregunta = $(px + "EncQ").value.replace(/\s+/g, " ").trim();
  const opciones = [...$(px + "EncOps").querySelectorAll("[data-encop]")].map(x => x.value.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (activa && !pregunta) return {error: "Escribe la pregunta de la encuesta", foco: px + "EncQ"};
  if (activa && opciones.length < 2) return {error: "Pon al menos dos opciones en la encuesta"};
  return {activa: activa && !!pregunta, encuesta: pregunta && opciones.length >= 2 ? {pregunta, opciones} : null};
}
function plazasValidas(px){
  const e = $(px + "PlazasEv"); if (!e) return true;
  const n = Math.round(+e.value); if (n >= 1 && n <= 500) return true;
  toast("Pon entre 1 y 500 plazas"); e.focus(); return false;
}
function tipoValido(px){
  if (!$(px + "DepSel") || $(px + "DepSel").value !== "custom" || $(px + "DepNom").value.trim()) return true;
  toast("Escribe el nombre del tipo de evento"); $(px + "DepNom").focus(); return false;
}
function encuestaValida(px){
  const e = encuestaDeForm(px); if (!e || !e.error) return true;
  toast(e.error); if (e.foco) $(e.foco).focus(); return false;
}
function poolFormHtml(px, v, boton){
  return `<div style="display:grid;gap:8px;margin-top:10px">
      <div class="lbl">Tipo de evento
        <div class="linea" style="margin-top:4px">
          <select id="${px}Ico" class="peq icosel" title="Icono del evento">${(v.icono && !ICONOS_EV.includes(v.icono) ? [v.icono] : []).concat(ICONOS_EV).map(i => `<option value="${i}"${icoEv(v) === i ? " selected" : ""}>${i}</option>`).join("")}</select>
          <select id="${px}DepSel" style="flex:1;min-width:0;margin:0">${Object.keys(TIPOS_EV).map(k => `<option value="${k}"${(v.deporte || "padel") === k ? " selected" : ""}>${TIPOS_EV[k]}</option>`).join("")}</select></div>
        <input type="text" id="${px}DepNom" maxlength="30" value="${esc(v.deporte_nombre || "")}" placeholder="Nombre del tipo de evento (p. ej. Cena de equipo)" style="margin-top:6px"${v.deporte === "custom" ? "" : " hidden"}></div>
      <label class="lbl">Título<input type="text" id="${px}Title" value="${esc(v.titulo || "")}"></label>
      <div style="display:flex;gap:10px;align-items:flex-start">
        <label class="lbl" style="flex:1 1 0;min-width:0;margin:0">Fecha<input type="date" id="${px}Date" class="fechapeq" value="${esc(v.fecha || "")}"></label>
        <div class="lbl" style="flex:none;margin:0">Horario${horarioHtml(px, v.horario)}</div></div>
      ${(() => { const pr = partesPrecio(v.importe); return `<div class="lbl">Precio (€)
        <div style="display:flex;gap:8px;margin-top:4px"><input type="text" id="${px}Imp" value="${esc(pr.cant.replace(/\s*€$/, ""))}" placeholder="Introduce un precio" inputmode="decimal" style="flex:1;min-width:0">
          <select id="${px}ImpU" style="flex:1;min-width:0"><option value="persona"${pr.pareja ? "" : " selected"}>por persona</option><option value="pareja"${pr.pareja ? " selected" : ""}>por pareja</option></select></div></div>`; })()}
      ${clubSelectHtml(px, v.club ?? (getClubes()[0] || ""))}
      <div class="lbl"><a href="#" id="${px}UbiTog" style="color:inherit;text-decoration:none">📍 Ubicación en Google Maps <span style="font-weight:400">${v.ubicacion ? "▲" : "▼"}</span></a>
        <div id="${px}UbiBox"${v.ubicacion ? "" : " hidden"}><span class="help" style="font-weight:400;display:block;margin-bottom:4px">Opcional: en Google Maps, «Compartir» → copiar enlace. Si no, se busca el club por su nombre.</span>
        <input type="url" id="${px}Ubi" value="${esc(v.ubicacion || "")}" placeholder="https://maps.app.goo.gl/…" inputmode="url" autocomplete="off"></div></div>
      <label class="lbl">Notas (opcional, se ven en la web)<textarea id="${px}Notas" style="min-height:60px" placeholder="Ej.: PÁDEL INDOOR · Traed bolas">${esc(v.notas || "")}</textarea></label>
      <input type="hidden" id="${px}SinPistas" value="${v.sin_pistas ? 1 : 0}">
      ${v.sin_pistas && px === "e" ? `<div id="${px}ConvBox" style="border:1px dashed var(--line,#c9d3e3);border-radius:12px;padding:10px 12px">
        <button type="button" class="btn small" id="${px}Convertir" style="width:100%">🎾 Convertir en competición</button>
        <p class="help" style="margin:6px 0 0">Si lo creaste como evento por error: pasa a tener pistas, parejas y reservas. Los inscritos se mantienen.</p>
        <div id="${px}CopiarBox" hidden style="margin-top:8px"><div class="linea"><span>📋 Copiar ajustes de</span>
          <select id="${px}CopiarDe" class="peq" style="width:auto;max-width:60%;margin-left:auto"><option value="">— elige una competición —</option></select></div>
          <p class="help" style="margin:4px 0 0">Solo los ajustes (formato, categoría, nivel, pistas, reservas…): el título, la fecha y el horario no cambian.</p></div></div>` : ""}
      <div id="${px}CompBox" style="display:${v.sin_pistas ? "none" : "grid"};gap:8px">
      <div class="lbl">Formato
        <div class="modos" id="${px}Fmt" style="margin-top:4px">
          <button type="button" class="modo${v.parejas_fijas ? " on" : ""}" data-fmt="pool">🤝 Pool<small>parejas fijas: se apuntan por parejas</small></button>
          <button type="button" class="modo${v.parejas_fijas ? "" : " on"}" data-fmt="mixing">🔀 Mixing<small>se apuntan en una lista; las parejas se forman al azar</small></button></div>
        <input type="checkbox" id="${px}Fijas" ${v.parejas_fijas ? "checked" : ""} hidden></div>
      <div class="lbl">Categoría
        <div class="modos fila" id="${px}Tipo" style="margin-top:4px">${Object.keys(CATEGORIAS).map(k => `<button type="button" class="modo${(CATEGORIAS[v.tipo_sorteo] ? v.tipo_sorteo : "mixto") === k ? " on" : ""}" data-tipo="${k}">${modoHtml(k)}<small>${MODOS[k].d}</small></button>`).join("")}</div></div>
      <div class="lbl"><span>📶 Nivel <span class="help" style="font-weight:400">(– = sin nivel)</span></span>
        <div class="modos fila peque" id="${px}Nivel" style="margin-top:2px">${["", 1, 2, 3, 4, 5].map(n => `<button type="button" class="modo${String(v.nivel ?? "") === String(n) ? " on" : ""}" data-nivel="${n}">${n || "–"}</button>`).join("")}</div></div>
      <div class="lbl">Asignación de pistas <span class="help" style="font-weight:400">(quién juega contra quién y en qué pista)</span>
        <div class="modos fila" id="${px}Asig" style="margin-top:4px">
          <button type="button" class="modo${asignacionDe(v) === "azar" ? " on" : ""}" data-asig="azar">🎲 Al azar<small>parejas y pistas al azar</small></button>
          <button type="button" class="modo${asignacionDe(v) === "orden" ? " on" : ""}${v.parejas_fijas ? " hidden" : ""}" data-asig="orden">🔢 Por orden<small>los primeros, a la pista 1</small></button>
          <button type="button" class="modo${asignacionDe(v) === "manual" ? " on" : ""}" data-asig="manual">✋ Manual<small>tú las colocas en «Jugadores»</small></button></div></div>
      <div class="linea"><span>⏰ Asignar pistas solas <span class="help" style="font-weight:400">(antes de la hora de inicio)</span></span>
        <select id="${px}AutoMin" class="peq" style="width:auto;margin-left:auto">${[["", "10 min antes (por defecto)"], ["15", "15 min antes"], ["30", "30 min antes"], ["60", "1 hora antes"], ["120", "2 horas antes"]].map(([k, t]) => `<option value="${k}"${String(v.sorteo_auto_min || "") === k ? " selected" : ""}>${t}</option>`).join("")}</select></div>
      </div>
      <label style="display:flex;gap:10px;align-items:center;font-weight:600;font-size:15px;padding:4px 0">
        <input type="checkbox" id="${px}Oculto" ${v.oculto ? "checked" : ""} style="width:22px;height:22px;margin:0">
        <span>🔒 Evento oculto <span class="help" style="font-weight:400">(no sale en la lista de la web: solo entra quien tenga el enlace)</span></span></label>
      <label style="display:flex;gap:10px;align-items:center;font-weight:600;font-size:15px;padding:4px 0">
        <input type="checkbox" id="${px}Repetir" ${v.repetir_semanal ? "checked" : ""} style="width:22px;height:22px;margin:0">
        <span style="flex:1">🔁 Repetir evento cada</span>
        <select id="${px}RepCada" class="peq" style="width:auto;margin:0;flex:none" onclick="event.stopPropagation()">${[["dias", "día"], ["semana", "semana"], ["mes", "mes"]].map(([k, t]) => `<option value="${k}"${(v.repetir_cada || "semana") === k ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      <input type="hidden" id="${px}RepN" value="${+v.repetir_n || 1}"><input type="hidden" id="${px}RepHora" value="${esc(String(v.repetir_hora || "10:00").slice(0, 5))}">
      ${v.sin_pistas ? `<div class="linea" id="${px}PlazasEvLinea"><span>👥 Plazas</span><input type="number" id="${px}PlazasEv" min="1" max="500" step="1" inputmode="numeric" value="${v.max_jugadores || 30}" style="width:96px;margin:0 0 0 auto;text-align:center"></div>` : ""}
      <div id="${px}PistasBox" style="display:${v.sin_pistas ? "none" : "block"}">
      <div class="linea"><span>Pistas</span><select id="${px}Pistas" class="peq">${opciones1a10(Math.max(1, Math.round((v.max_jugadores || 20) / 4)))}</select>
        <span class="help" id="${px}Plazas" style="font-weight:400">(${Math.max(1, Math.round((v.max_jugadores || 20) / 4)) * 4} plazas)</span>
        <span id="${px}ResLbl" style="margin-left:auto">${v.parejas_fijas ? "Parejas de reserva" : "Reservas"}</span> <span class="help" id="${px}ResPlazas" hidden></span><select id="${px}Res" class="peq">${opciones1a10(v.parejas_fijas ? Math.min(10, Math.max(1, Math.ceil((v.max_reservas ?? 10) / 2))) : (v.max_reservas ?? 10))}</select></div>
      </div>
      <div class="linea"><span>📱 Máx. apuntados por móvil</span>
        <select id="${px}PorMovil" class="peq" style="margin-left:auto">${opcionesPorMovil(v.sin_pistas ? Math.min(60, v.max_jugadores || 30) : Math.max(1, Math.round((v.max_jugadores || 20) / 4)) * 4, v.max_por_movil ?? 5)}</select></div>
      ${encuestaFormHtml(px, v)}
      <div class="lbl">👥 Otros administradores <span class="help" style="font-weight:400">(podrán ver y gestionar este evento)</span>
        <div class="row" style="margin-top:4px"><input type="email" id="${px}AdmIn" placeholder="email@ejemplo.com" autocomplete="off" style="flex:1"><button type="button" class="btn small" id="${px}AdmAdd">Añadir</button></div>
        <div class="chips" id="${px}Adm" style="margin-top:6px">${adminsChips(px)}</div></div>
      <button class="btn primary" id="${px}Save">${boton}</button>
    </div>`;
}
// 0 … número de plazas (pistas × 4); por defecto 5
function opcionesPorMovil(plazas, valor){
  const v = Math.min(+valor, plazas);
  return Array.from({length: plazas + 1}, (_, k) => `<option value="${k}"${k === v ? " selected" : ""}>${k === 0 ? "0 (solo tú)" : k}</option>`).join("");
}
// Horario con desplegables: «Desde» hh:mm y «Hasta» hh:mm (se guarda como «21:30-23:00»)
const dos = n => String(n).padStart(2, "0");
function horasDe(t){
  const m = String(t || "").match(/(\d{1,2})(?:[:.h](\d{2})?)?\s*(?:-|–|a|hasta)\s*(\d{1,2})(?:[:.h](\d{2})?)?/i);
  return m ? [+m[1], +(m[2] || 0), +m[3], +(m[4] || 0)].map((x, k) => Math.min(x, k % 2 ? 59 : 24)) : [21, 30, 23, 0];
}
function horarioHtml(px, horario){
  const [dh, dm, hh, hm] = horasDe(horario);
  const sel = (id, max, val, paso = 1) => `<select id="${px}${id}" class="hsel">${Array.from({length: max + 1}, (_, k) => k).filter(k => k % paso === 0 || k === val).map(k => `<option value="${k}"${k === val ? " selected" : ""}>${dos(k)}</option>`).join("")}</select>`;
  return `<div class="horario">${sel("HorDh", 24, dh)}<i>:</i>${sel("HorDm", 59, dm, 5)}<i>–</i>${sel("HorHh", 24, hh)}<i>:</i>${sel("HorHm", 59, hm, 5)}</div>
    <input type="hidden" id="${px}Hor" value="${esc(horario || `${dos(dh)}:${dos(dm)}-${dos(hh)}:${dos(hm)}`)}">`;
}
function wireHorario(px){
  const ids = ["HorDh", "HorDm", "HorHh", "HorHm"].map(x => $(px + x));
  if (ids.some(x => !x)) return;
  ids.forEach(x => x.onchange = () => { const [a, b, c, d] = ids.map(y => +y.value); $(px + "Hor").value = `${dos(a)}:${dos(b)}-${dos(c)}:${dos(d)}`; });
}
// «6» / «6€» + por persona → «6€»; por pareja → «6€ pareja»; un texto libre se guarda tal cual
function precioDe(px){
  const c = $(px + "Imp").value.trim(), m = c.match(/^(\d+(?:[.,]\d+)?)\s*(?:€|eur(?:os?)?)?$/i);
  if (!m) return c;
  return m[1] + "€" + ($(px + "ImpU") && $(px + "ImpU").value === "pareja" ? " pareja" : "");
}
function readPoolForm(px){
  const tipo = $(px + "Tipo").querySelector(".modo.on");
  return {deporte: $(px + "DepSel") ? $(px + "DepSel").value : "padel", tipo_sorteo: tipo && !(tipo.dataset.tipo === "aleatorio" && $(px + "Fijas").checked) ? tipo.dataset.tipo : "mixto", club: $(px + "Club").value.trim() || null, parejas_fijas: $(px + "Fijas").checked,
    fecha: $(px + "Date").value, titulo: $(px + "Title").value.trim(), horario: $(px + "Hor").value.trim(), importe: precioDe(px),
    notas: $(px + "Notas").value.trim() || null, max_jugadores: Math.max(1, Math.round(+$(px + "Pistas").value) || 5) * 4,   /* 4 plazas por pista */ max_reservas: Math.max(0, +$(px + "Res").value || 0) * ($(px + "Fijas").checked ? 2 : 1), ...extrasForm(px)};
}
// La ubicación se comprueba antes de guardar (así, si está mal, no se pierde lo escrito en el formulario)
function ubicacionValida(px){
  const v = $(px + "Ubi") ? $(px + "Ubi").value.trim() : "";
  if (!v || RE_MAPS.test(v)) return true;
  toast("La ubicación debe ser un enlace de Google Maps (https://maps.app.goo.gl/… o https://www.google.com/maps/…)"); $(px + "Ubi").focus();
  return false;
}
// Ubicación, oculto y repetir (solo si el formulario los tiene)
function extrasForm(px){
  const o = {};
  if ($(px + "Ubi")) o.ubicacion = $(px + "Ubi").value.trim() || null;
  if ($(px + "Oculto")) o.oculto = $(px + "Oculto").checked;
  if ($(px + "Nivel")) { const nv = $(px + "Nivel").querySelector(".modo.on"); o.nivel = nv ? +nv.dataset.nivel || null : null; }
  if ($(px + "PorMovil")) o.max_por_movil = +$(px + "PorMovil").value;
  if ($(px + "Repetir")) o.repetir_semanal = $(px + "Repetir").checked;
  if ($(px + "AutoMin")) { o.sorteo_auto_min = +$(px + "AutoMin").value || null; o.sorteo_auto_hecho = null; }   // asignación automática (cambio 74); vacío = 10 min antes (cambio 77)
  const asig = $(px + "Asig") && $(px + "Asig").querySelector(".modo.on"); if (asig) o.asignacion = asig.dataset.asig;
  // en un Pool «manual» se guarda como «orden» (es lo mismo y no necesita el cambio 45)
  if (o.asignacion === "manual" && $(px + "Fijas") && $(px + "Fijas").checked) o.asignacion = "orden";
  if ($(px + "Ico")) o.icono = $(px + "Ico").value === "🎾" ? null : $(px + "Ico").value;
  if ($(px + "DepSel")) o.deporte_nombre = $(px + "DepSel").value === "custom" ? ($(px + "DepNom").value.replace(/\s+/g, " ").trim() || null) : null;
  if ($(px + "SinPistas") && $(px + "SinPistas").value === "0") o.sin_pistas = false;   // también al convertir un evento en competición
  if ($(px + "SinPistas") && $(px + "SinPistas").value === "1") {
    o.sin_pistas = true; o.parejas_fijas = false; o.max_reservas = 0; if ("sorteo_auto_min" in o) o.sorteo_auto_min = null;
    o.max_jugadores = Math.max(1, Math.min(500, Math.round(+$(px + "PlazasEv").value) || 1));
  }
  const enc = encuestaDeForm(px);
  if (enc && !enc.error) { o.encuesta_activa = enc.activa; if (enc.encuesta || !enc.activa) o.encuesta = enc.encuesta; }
  if ($(px + "RepCada")) { o.repetir_cada = $(px + "RepCada").value; o.repetir_n = +$(px + "RepN").value || 1; o.repetir_hora = $(px + "RepHora").value || "10:00"; }
  return o;
}
function wirePoolForm(px){
  const plazasEv = $(px + "PlazasEv");
  if (plazasEv) plazasEv.oninput = () => { const n = Math.max(1, Math.min(500, Math.round(+plazasEv.value) || 1)), sel = $(px + "PorMovil");
    if (sel) sel.innerHTML = opcionesPorMovil(Math.min(60, n), Math.min(+sel.value, Math.min(60, n))); };
  wireEncuestaForm(px);
  wireHorario(px); wireClubSelect(px); wireUbicacion(px);
  const niv = $(px + "Nivel");
  if (niv) niv.querySelectorAll("[data-nivel]").forEach(b => b.onclick = () => niv.querySelectorAll(".modo").forEach(x => x.classList.toggle("on", x === b)));
  const depSel = $(px + "DepSel");
  if (depSel) depSel.onchange = () => { const c = depSel.value === "custom"; $(px + "DepNom").hidden = !c; if (c && !$(px + "DepNom").value) $(px + "DepNom").focus(); };
  const pistas = $(px + "Pistas");
  if (pistas) pistas.onchange = pistas.oninput = () => { const n = Math.max(1, Math.round(+pistas.value) || 1); $(px + "Plazas").textContent = `(${n * 4} plazas)`;
    const pm = $(px + "PorMovil"); if (pm) pm.innerHTML = opcionesPorMovil(n * 4, pm.value); };
  const tipo = $(px + "Tipo");
  if (tipo) tipo.querySelectorAll("[data-tipo]").forEach(b => b.onclick = () => { if (b.disabled) return; tipo.querySelectorAll(".modo").forEach(x => x.classList.toggle("on", x === b)); });
  // Formato: Pool (parejas fijas) o Mixing (se marca la casilla oculta «parejas fijas», que es lo que se guarda)
  const fmt = $(px + "Fmt");
  if (fmt) fmt.querySelectorAll("[data-fmt]").forEach(b => b.onclick = () => {
    fmt.querySelectorAll(".modo").forEach(x => x.classList.toggle("on", x === b));
    const ch = $(px + "Fijas"), v = b.dataset.fmt === "pool"; if (ch.checked !== v) { ch.checked = v; ch.dispatchEvent(new Event("change")); }
    const as = $(px + "Asig"); if (as) {   // Pool: «por orden» y «manual» son lo mismo; solo se ve «manual»
      const ord = as.querySelector('[data-asig="orden"]'), man = as.querySelector('[data-asig="manual"]');
      ord.classList.toggle("hidden", v); if (v && ord.classList.contains("on")) { ord.classList.remove("on"); man.classList.add("on"); } } });
  const asig = $(px + "Asig");
  if (asig) asig.querySelectorAll("[data-asig]").forEach(b => b.onclick = () => asig.querySelectorAll(".modo").forEach(x => x.classList.toggle("on", x === b)));
  const repe = $(px + "Repetir");
  if (repe && $(px + "RepBox")) repe.addEventListener("change", () => $(px + "RepBox").classList.toggle("hidden", !repe.checked));
  // con parejas fijas no hay asignación aleatoria: el botón se desactiva (y si estaba elegido, pasa a mixto)
  const fijas = $(px + "Fijas");
  const ajustarFijas = () => {
    const al = tipo && tipo.querySelector('[data-tipo="aleatorio"]'); if (!al) return;
    const f = !!(fijas && fijas.checked);
    al.disabled = f; al.style.opacity = f ? ".35" : ""; al.title = f ? "No disponible con parejas fijas" : "";
    if (f && al.classList.contains("on")) { al.classList.remove("on"); tipo.querySelector('[data-tipo="mixto"]').classList.add("on"); }
  };
  if (fijas) fijas.addEventListener("change", ajustarFijas);
  // al marcar o desmarcar «Parejas fijas», las reservas pasan a contarse por parejas (y al revés)
  if (fijas && $(px + "Res")) fijas.addEventListener("change", () => {
    const sel = $(px + "Res"), n = +sel.value || 1;
    $(px + "ResLbl").textContent = fijas.checked ? "Parejas de reserva" : "Reservas";
    sel.value = String(fijas.checked ? Math.max(1, Math.ceil(n / 2)) : Math.min(10, n * 2));
    plazasReserva();
  });
  // con parejas fijas, debajo se ven las plazas de reserva: «(4 plazas)»
  const plazasReserva = () => {
    const sel = $(px + "Res"), out = $(px + "ResPlazas"); if (!sel || !out) return;
    const n = +sel.value || 0;
    out.textContent = fijas && fijas.checked ? `(${n * 2} plazas)` : "";
  };
  if ($(px + "Res")) $(px + "Res").addEventListener("change", plazasReserva);
  plazasReserva();
  ajustarFijas();
  wireClubChips(px);
  const dt = $(px + "Date");
  if (dt) dt.onchange = () => { if (/^POOL\s|\sPOOL$/i.test($(px + "Title").value) && dt.value) $(px + "Title").value = poolTitle(dt.value); };
  wireConvertir(px);
}
// «🎾 Convertir en competición» (al editar un evento sin pistas creado por error): aparecen los ajustes de competición
// y se pueden copiar los de otra competición. Título, fecha, horario, precio, club e icono no cambian.
function wireConvertir(px){
  const b = $(px + "Convertir"); if (!b) return;
  b.onclick = () => {
    $(px + "SinPistas").value = "0";
    $(px + "CompBox").style.display = "grid"; $(px + "PistasBox").style.display = "block";
    const pl = $(px + "PlazasEvLinea"); if (pl) pl.remove();   // ya no son «plazas» sueltas: pistas × 4
    const dep = $(px + "DepSel"); if (dep && dep.value === "custom") { dep.value = "padel"; $(px + "DepNom").hidden = true; }
    // pistas para que quepan los inscritos que ya hay (como mucho 10)
    const n = cloud.pool && cloud.pool.id && cloud.inscritos ? cloud.inscritos.length : 0;
    $(px + "Pistas").value = String(Math.min(10, Math.max(1, Math.ceil(n / 4)))); $(px + "Pistas").oninput();
    // competiciones de las que copiar: las más recientes, una por nombre y horario
    const vistas = new Set(), sel = $(px + "CopiarDe");
    (cloud.pools || []).filter(x => !x.sin_pistas && (!cloud.pool || x.id !== cloud.pool.id)).sort((a, c) => String(c.fecha).localeCompare(String(a.fecha)))
      .filter(x => { const k = normTitulo(x.titulo) + "|" + normHora(x.horario); if (vistas.has(k)) return false; vistas.add(k); return true; }).slice(0, 20)
      .forEach(x => sel.insertAdjacentHTML("beforeend", `<option value="${esc(x.id)}">${esc(x.titulo)} · ${esc(fechaCorta(x.fecha))}</option>`));
    sel.onchange = () => { const o = (cloud.pools || []).find(x => x.id === sel.value); if (o) copiarAjustes(px, o); };
    $(px + "CopiarBox").hidden = sel.options.length < 2;
    b.disabled = true; b.textContent = "🎾 Se guardará como competición";
    toast("Revisa los ajustes y pulsa «Guardar» para convertirlo");
  };
}
// Pone en el formulario los ajustes de otra competición (no el título, la fecha ni el horario)
function copiarAjustes(px, o){
  const clic = (box, attr, val) => { const x = $(px + box) && $(px + box).querySelector(`[${attr}="${val}"]`); if (x) x.click(); };
  if ($(px + "DepSel")) { $(px + "DepSel").value = o.deporte && TIPOS_EV[o.deporte] ? o.deporte : "padel"; $(px + "DepSel").onchange(); if (o.deporte === "custom") $(px + "DepNom").value = o.deporte_nombre || ""; }
  clic("Fmt", "data-fmt", o.parejas_fijas ? "pool" : "mixing");
  clic("Tipo", "data-tipo", CATEGORIAS[o.tipo_sorteo] ? o.tipo_sorteo : "mixto");
  clic("Nivel", "data-nivel", o.nivel ?? "");
  clic("Asig", "data-asig", o.parejas_fijas && asignacionDe(o) === "orden" ? "manual" : asignacionDe(o));
  if ($(px + "AutoMin")) $(px + "AutoMin").value = String(o.sorteo_auto_min || "");
  $(px + "Pistas").value = String(Math.min(10, Math.max(1, Math.round((o.max_jugadores || 20) / 4)))); $(px + "Pistas").oninput();
  $(px + "Res").value = String(Math.min(10, Math.max(1, o.parejas_fijas ? Math.ceil((o.max_reservas ?? 10) / 2) : (o.max_reservas ?? 10)))); $(px + "Res").dispatchEvent(new Event("change"));
  if ($(px + "PorMovil")) $(px + "PorMovil").value = String(Math.min(o.max_por_movil ?? 5, (+$(px + "Pistas").value) * 4));
  toast(`Ajustes copiados de «${o.titulo}»`);
}
// Guarda (insert/update) y, si la base de datos aún no tiene la columna «notas», reintenta sin ella
// No puede haber dos eventos con el mismo nombre, el mismo día y a la misma hora (con otra hora, sí)
const normTitulo = t => String(t || "").trim().replace(/\s+/g, " ").toLowerCase();
const normHora = h => String(h || "").replace(/\s/g, "").toLowerCase();
async function comprobarDuplicado(row, id){
  const prev = id ? (cloud.pools.find(p => p.id === id) || (cloud.pool && cloud.pool.id === id ? cloud.pool : {})) : {};
  const v = {...prev, ...row};
  if (!v.titulo || !v.fecha) return;
  // al editar, solo si cambia el nombre, la fecha o la hora
  if (id && normTitulo(v.titulo) === normTitulo(prev.titulo) && v.fecha === prev.fecha && normHora(v.horario) === normHora(prev.horario)) return;
  let q = cloud.sb.from("pools").select("id,titulo,horario").eq("fecha", v.fecha);
  if (v.club_id) q = q.eq("club_id", v.club_id);
  const { data, error } = await q;
  if (error) return;   // si no se puede comprobar, lo frena la base de datos
  if (data.some(p => p.id !== id && normTitulo(p.titulo) === normTitulo(v.titulo) && normHora(p.horario) === normHora(v.horario)))
    throw new Error("EVENTO_DUPLICADO");
}
async function savePool(row, id){
  await comprobarDuplicado(row, id);
  // «✋ Manual» necesita el cambio 45 (antes solo había azar / orden)
  const sinManual = e => e && /asignacion_valida/i.test(e.message || "");
  const run = r => id ? cloud.sb.from("pools").update(r).eq("id", id).select().single() : cloud.sb.from("pools").insert(r).select().single();
  let r = {...row}, res = await run(r), quitadas = [];
  if (sinManual(res.error)) throw new Error("Para la asignación ✋ Manual falta ejecutar en Supabase 11_configuracion_eventos.sql del proyecto de clubs");
  // columnas que la base de datos aún no tiene (falta ejecutar cambios_pendientes.sql): se quitan y se reintenta
  for (let k = 0; k < 5 && res.error; k++) {
    const col = ["notas", "club", "deporte", "parejas_fijas", "tipo_sorteo", "ubicacion", "oculto", "repetir_semanal", "aviso_pista", "iniciales", "asignacion", "repetir_cada", "repetir_n", "repetir_hora", "nivel", "max_por_movil", "encuesta_activa", "encuesta", "icono", "deporte_nombre", "sin_pistas"].find(c => c in r && new RegExp(c, "i").test(res.error.message || ""));
    if (!col) break;
    delete r[col]; quitadas.push(col); res = await run(r);
  }
  if (res.error) throw res.error;
  if (row.club) recordarClub(row.club);
  return quitadas.length ? {...res.data, _sinColumnas: quitadas} : res.data;
}
// qué archivo SQL añade cada columna
const SQL_COLUMNA = {tipo_sorteo: "cambio_12_tipo_sorteo.sql", parejas_fijas: "cambio_11_parejas_fijas.sql", aviso_pista: "06_puesta_al_dia_3_27.sql del proyecto de clubs",
  ubicacion: "07_puesta_al_dia_3_28.sql del proyecto de clubs", oculto: "07_puesta_al_dia_3_28.sql del proyecto de clubs", repetir_semanal: "07_puesta_al_dia_3_28.sql del proyecto de clubs",
  iniciales: "09_semanal_mismo_codigo.sql del proyecto de clubs", asignacion: "11_configuracion_eventos.sql del proyecto de clubs", repetir_cada: "11_configuracion_eventos.sql del proyecto de clubs",
  repetir_n: "11_configuracion_eventos.sql del proyecto de clubs", repetir_hora: "11_configuracion_eventos.sql del proyecto de clubs", nivel: "11_configuracion_eventos.sql del proyecto de clubs", max_por_movil: "11_configuracion_eventos.sql del proyecto de clubs"};
const avisoGuardado = (d, ok) => toast(d && d._sinColumnas ? `Guardado sin ${d._sinColumnas.join(", ")}: falta ejecutar en Supabase ${[...new Set(d._sinColumnas.map(c => SQL_COLUMNA[c] || "cambios_pendientes.sql"))].join(" y ")}` : ok);

/* ---------- inscribir jugadores desde la APK (al crear la pool o después) ---------- */
// Lista guardada: la última que se usó al crear una pool (o la antigua lista de «fijos»)
// Jugadores iniciales: las competiciones y los eventos tienen cada uno su lista (no se mezclan).
// En una competición, si su lista está vacía, se proponen los fijos de la última competición.
const claveIniciales = sp => sp ? "inscritosIniciales" : "jugadoresIniciales";
const getLista = (sp = false) => {
  const l = store.get(claveIniciales(sp), ""), txt = typeof l === "string" ? l : "";
  if (sp || txt.trim()) return txt;
  const ult = (cloud.pools || []).filter(x => !x.sin_pistas && (x.iniciales || []).length).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0];
  return ult ? ult.iniciales.map(x => x.nombre).filter(Boolean).join("\n") : "";
};
const cuantosIniciales = (sp = false) => parseNombres(getLista(sp)).nombres.length;
// Solo cuentan las líneas con número de orden delante; se quitan repetidos
function parseNombres(text){
  const nombres = [], numeros = [], telefonos = [], vistos = new Set(); let ignoradas = 0;
  text.split(/\r?\n/).forEach(l => {
    let linea = clean(l.replace(EMOJI, "")); if (!linea) return;
    // teléfono opcional al final de la línea: «Jose 600 123 456» o «Ana +34611223344»
    let tel = null; const mt = linea.match(/\s+(\+?\d[\d\s.-]{6,}\d)$/);
    if (mt) { tel = mt[1].replace(/[^\d+]/g, ""); linea = linea.slice(0, mt.index).trim(); }
    const np = numberedParts(linea);
    const n = np ? np.text : linea.replace(/^[-*•·]+\s*/, "");      // sin número: se acepta y va al siguiente hueco libre
    if (!n || n.length > 40) { ignoradas++; return; }
    if (vistos.has(norm(n))) return;
    vistos.add(norm(n)); const m = state.memory[norm(n)];
    nombres.push(m ? m.name : n); numeros.push(np ? np.num : null); telefonos.push(tel);
  });
  return {nombres, numeros, telefonos, ignoradas};
}
// Guarda los teléfonos escritos al apuntar (privados: solo los ve el organizador)
async function ponerTelefonos(pool, nombres, telefonos){
  let n = 0, falta = false;
  for (let i = 0; i < nombres.length; i++) {
    if (!telefonos || !telefonos[i]) continue;
    const r = await cloud.sb.rpc("poner_telefono_nombre", {p_pool: pool.id, p_nombre: nombres[i], p_tel: telefonos[i]});
    if (r.error) { if (r.error.code === "PGRST202") falta = true; } else if (r.data) n++;
  }
  if (falta) toast("Falta ejecutar cambio_27_telefono_desde_manager.sql en Supabase para guardar teléfonos");
  return n;
}
// Apunta en la pool a los nombres dados, en ese orden, saltando los que ya están
async function apuntarFijos(pool, nombres, numeros = []){
  await ofrecerMixto(pool, nombres);
  const ya = new Set(cloud.inscritos.map(i => norm(i.nombre)));
  const cap = pool.max_jugadores + pool.max_reservas;
  const libres = cap - cloud.inscritos.length;
  const nuevos = nombres.map((n, i) => ({n, num: numeros[i] ?? null})).filter(x => !ya.has(norm(x.n))).slice(0, Math.max(0, libres));
  if (!nuevos.length) return 0;
  const t0 = Date.now();   // horas consecutivas para conservar el orden de la lista
  const ocupados = new Set(cloud.inscritos.map(i => i.posicion).filter(x => x != null));
  if (pool.parejas_fijas) {
    // primero los que piden un hueco concreto (si está libre); después, el resto en orden en los siguientes huecos libres
    const pend = new Map();
    nuevos.forEach(x => { const k = x.num != null ? x.num - 1 : -1; if (k >= 0 && k < cap && !ocupados.has(k)) { x.pos = k; ocupados.add(k); pend.set(k, x.n); } });
    let k = 0;
    nuevos.forEach(x => { if (x.pos != null) return; while (k < cap && ocupados.has(k)) k++; if (k < cap) { x.pos = k; ocupados.add(k); pend.set(k, x.n); } });
    if ((pool.tipo_sorteo || "mixto") === "mixto") nuevos.forEach(a => {
      if (a.pos == null || a.pos % 2) return;
      const b = nuevos.find(x => x.pos === a.pos + 1);
      if (b && recall(a.n) === "M" && recall(b.n) === "H") { [a.pos, b.pos] = [b.pos, a.pos]; pend.set(a.pos, a.n); pend.set(b.pos, b.n); }
    });
    // ¿alguna pareja no encaja con el tipo de evento? Se pregunta (sin mover a nadie)
    const listaMalas = () => {
      const vistas = new Set(), malas = [];
      nuevos.forEach(x => {
        if (x.pos == null || vistas.has(x.pos >> 1)) return;
        const mal = parejaNoValida(pool, x.n, x.pos, pend);
        if (mal) { vistas.add(x.pos >> 1); malas.push(`P${(x.pos >> 1) + 1}: ${mal}`); }
      });
      return malas;
    };
    // «Corregir ahora» (mixto): dentro de cada pareja, el chico al hueco ♂ y la chica al ♀ (nadie cambia de pareja)
    const corregir = () => {
      let n = 0;
      const malLado = (nombre, k) => { const g = recall(nombre); return g === "H" ? k % 2 : g === "M" ? 1 - k % 2 : 0; };
      nuevos.forEach(a => {
        if (a.pos == null || a.pos % 2) return;
        const b = nuevos.find(x => x.pos === a.pos + 1), libre = !b && !ocupados.has(a.pos + 1) ? a.pos + 1 : null;
        if (b) {
          if (malLado(a.n, a.pos) + malLado(b.n, b.pos) > malLado(a.n, b.pos) + malLado(b.n, a.pos)) { [a.pos, b.pos] = [b.pos, a.pos]; pend.set(a.pos, a.n); pend.set(b.pos, b.n); n++; }
        } else if (libre != null && malLado(a.n, a.pos)) { pend.delete(a.pos); ocupados.delete(a.pos); a.pos = libre; ocupados.add(libre); pend.set(libre, a.n); n++; }
      });
      nuevos.forEach(b => {   // alguien solo en un hueco ♀ que es chico: al ♂ de su pareja si está libre
        if (b.pos == null || !(b.pos % 2) || nuevos.some(x => x.pos === b.pos - 1) || ocupados.has(b.pos - 1) || !malLado(b.n, b.pos)) return;
        pend.delete(b.pos); ocupados.delete(b.pos); b.pos -= 1; ocupados.add(b.pos); pend.set(b.pos, b.n); n++;
      });
      return n;
    };
    let malas = listaMalas(), intentado = false;
    while (malas.length) {
      const puedeCorregir = (pool.tipo_sorteo || "mixto") === "mixto" && !intentado;
      const r = await elegir(`⚠️ Según el sexo que recuerda la app, ${malas.length === 1 ? "esta pareja no encaja" : "estas parejas no encajan"} con el tipo de evento:\n\n• ${malas.join("\n• ")}\n\n¿Qué hago?`,
        [...(puedeCorregir ? [["corregir", "🔀 Corregir ahora (♂ izquierda, ♀ derecha)", "primary"]] : []), ["asi", "Apuntar así, lo corrijo yo después", ""], ["no", "Cancelar", "ghost"]]);
      if (r === "no" || r == null) return 0;
      if (r === "asi") break;
      intentado = true;
      if (!corregir()) { await avisar("No se puede corregir solo cambiando de lado: hay parejas de dos chicos o dos chicas. Apúntalos así y cámbialos de pareja en «Jugadores» con los desplegables P1, P2…"); }
      malas = listaMalas();
      if (!malas.length) toast("🔀 Corregido: cada chico en ♂ y cada chica en ♀");
    }
    const sinHueco = nuevos.filter(x => x.pos == null).map(x => x.n);
    if (sinHueco.length) setTimeout(() => avisar(`⚠️ No queda hueco libre para: ${sinHueco.join(", ")}`), 300);
  }
  const filas = nuevos.filter(x => !pool.parejas_fijas || x.pos != null)
    .map((x, i) => ({pool_id: pool.id, nombre: x.n, created_at: new Date(t0 + i * 10).toISOString(), ...(pool.parejas_fijas ? {posicion: x.pos} : pool.estado === "sorteada" ? {reserva: true} : {})}));
  const { error } = await cloud.sb.from("inscripciones").insert(filas);
  if (error) throw error;
  await loadInscritos();
  return filas.length;
}

/* Parejas fijas: según la asignación de pistas, ¿se puede poner a «nombre» en el hueco k?
   Mixto: no dos chicos ni dos chicas · Masculino: solo chicos · Femenino: solo chicas.
   Solo se comprueba si la app recuerda el sexo. Devuelve el motivo o null si se puede. */
// Evento de parejas fijas masculino o femenino y en la lista hay jugadores del otro sexo (según la agenda):
// se pregunta si se pasa a mixto; si se acepta, se cambia en el evento (y en la web) antes de apuntarlos.
async function ofrecerMixto(pool, nombres){
  if (!pool.parejas_fijas || !["chicos", "chicas"].includes(pool.tipo_sorteo) || pool._sinMixto) return;
  const otro = pool.tipo_sorteo === "chicos" ? "M" : "H";
  const distintos = nombres.filter(n => recall(n) === otro);
  if (!distintos.length) return;
  const que = pool.tipo_sorteo === "chicos" ? "masculina (dos chicos)" : "femenina (dos chicas)";
  if (!await ask(`La asignación de «${pool.titulo}» es ${que}, pero en la lista ${distintos.length === 1 ? "hay" : "hay"} ${pool.tipo_sorteo === "chicos" ? "chicas" : "chicos"}: ${distintos.join(", ")}.\n\n¿Cambiar el evento a mixto (chico + chica) para poder apuntarlos?`, "Sí, cambiar a mixto", null, "No")) {
    pool._sinMixto = true; return;
  }
  const r = await cloud.sb.from("pools").update({tipo_sorteo: "mixto"}).eq("id", pool.id).select().single();
  if (r.error) { toast("No se pudo cambiar a mixto: " + cloudError(r.error)); return; }
  pool.tipo_sorteo = "mixto";
  [cloud.pool, ...(cloud.pools || [])].forEach(x => { if (x && x.id === pool.id) x.tipo_sorteo = "mixto"; });
  state.modo = "mixto"; save();
  toast("👫 Evento cambiado a mixto");
}
// «🔀 Reordenar parejas»: guarda los huecos que se ven en «Jugadores» (pos 0 = primer hueco; P = pos / 2).
// Antes avisa si alguna pareja no encaja con el tipo de evento (según el H / M marcado).
window.cloudMaxJugadores = () => cloud.pool ? cloud.pool.max_jugadores : 0;
window.reordenarParejas = async (jugadores, auto) => {
  const p = cloud.pool; if (!porPuestos(p)) return;
  if (jugadores.some(j => j.pos < 0 || j.pos >= p.max_jugadores)) { toast("No caben tantas parejas en la lista de este evento"); return; }
  const porPar = new Map();
  jugadores.forEach(j => { const k = (j.pos >> 1) + 1; if (!porPar.has(k)) porPar.set(k, []); porPar.get(k).push(j); });
  const tipo = p.tipo_sorteo || "mixto", malas = [], sexo = j => j.g || recall(j.name);
  if (["mixto", "chicos", "chicas"].includes(tipo)) [...porPar].sort((a, b) => a[0] - b[0]).forEach(([k, l]) => {
    l.sort((a, b) => a.pos - b.pos);
    const nombres = l.map(j => j.name).join(" + ");
    if (tipo === "chicos" && l.some(j => sexo(j) === "M")) malas.push(`P${k}: ${nombres} (el evento es masculino)`);
    else if (tipo === "chicas" && l.some(j => sexo(j) === "H")) malas.push(`P${k}: ${nombres} (el evento es femenino)`);
    else if (tipo === "mixto" && l.some(j => sexo(j) && (j.pos % 2 === 0) !== (sexo(j) === "H")))
      malas.push(`P${k}: ${nombres} (en mixto, chico en ♂ izquierda y chica en ♀ derecha)`);
  });
  if (malas.length && !auto && !await ask(`⚠️ Según el sexo marcado (H / M) en «Jugadores», estas parejas no encajan con el tipo de evento:\n\n• ${malas.join("\n• ")}\n\n¿Guardar igualmente?`, "Sí, guardar", null, "Cancelar")) return;
  await guard(async () => {
    const r = await cloud.sb.rpc("reordenar_parejas", {p_pool: p.id, p_ids: jugadores.map(j => j.id), p_pos: jugadores.map(j => j.pos)});
    if (r.error) throw new Error(r.error.code === "PGRST202" ? "Falta ejecutar cambio_37_reordenar_parejas.sql en Supabase" : /NO_FIJAS/.test(r.error.message || "") ? "Falta ejecutar 11_configuracion_eventos.sql del proyecto de clubs en Supabase" : cloudError(r.error));
    await loadInscritos();
    toast(auto ? "💾 Orden guardado" : "🔀 Parejas reordenadas");
  });
  if (state.step === 2) renderPlayers();
};
// Ventana con varias opciones: devuelve la clave del botón pulsado
function elegir(msg, opciones){
  return new Promise(res => {
    const m = document.createElement("div"); m.className = "modal";
    m.innerHTML = `<div class="box"><p style="white-space:pre-line;margin:0 0 14px">${esc(msg)}</p>
      <div style="display:grid;gap:8px">${opciones.map(([k, t, c]) => `<button class="btn ${c}" data-op="${esc(k)}" style="width:100%">${esc(t)}</button>`).join("")}</div></div>`;
    document.body.appendChild(m);
    m.querySelectorAll("[data-op]").forEach(b => b.onclick = () => { m.remove(); res(b.dataset.op); });
  });
}
// Aviso con un solo botón
async function avisar(msg){ $("modalNo").classList.add("hidden"); try { await ask(msg, "Entendido"); } finally { $("modalNo").classList.remove("hidden"); } }
function parejaNoValida(pool, nombre, k, pendientes){
  if (!porPuestos(pool)) return null;
  const tipo = pool.tipo_sorteo || "mixto", g = recall(nombre);
  if (!["mixto", "chicos", "chicas"].includes(tipo) || (g !== "H" && g !== "M")) return null;
  if (tipo === "chicos" && g === "M") return `${nombre} es chica y la asignación es masculina (dos chicos)`;
  if (tipo === "chicas" && g === "H") return `${nombre} es chico y la asignación es femenina (dos chicas)`;
  // mixto: el hueco izquierdo (♂) es de chico y el derecho (♀) de chica
  if (tipo === "mixto" && (k % 2 === 0) !== (g === "H")) return `${nombre} es ${g === "H" ? "chico" : "chica"} y el hueco ${k + 1} es de ${k % 2 === 0 ? "chico (♂)" : "chica (♀)"}`;
  return null;
}

/* Apuntar en un puesto concreto («3 Jose»): pregunta qué hacer con quien ocupa ese puesto ahora.
   - Evento normal: «Sí, eliminarlo» → Jose ocupa su lugar; «No, intercalar» → Jose entra en el 3 y los demás bajan un puesto.
   - Parejas fijas: el número es el hueco; si está ocupado y no se elimina a quien está, Jose va al siguiente hueco libre. */
async function apuntarEnPuesto(pool, nombre, num){
  if (cloud.inscritos.some(i => norm(i.nombre) === norm(nombre))) { toast(`${nombre} ya estaba apuntado`); return 0; }
  const cap = pool.max_jugadores + pool.max_reservas;
  const insertar = async fila => {
    const { error } = await cloud.sb.from("inscripciones").insert({pool_id: pool.id, nombre, ...fila});
    if (error) throw error;
    await loadInscritos(); return 1;
  };
  const quitar = async i => { const { error } = await cloud.sb.from("inscripciones").delete().eq("id", i.id); if (error) throw error; };

  if (porPuestos(pool)) {
    const k = num - 1;
    if (k < 0 || k >= (pool.parejas_fijas ? cap : pool.max_jugadores)) return apuntarFijos(pool, [nombre]);   // Mixing manual: los puestos son solo los de la lista
    await ofrecerMixto(pool, [nombre]);
    const mal = parejaNoValida(pool, nombre, k);
    if (mal && !await ask(`⚠️ Según el sexo que recuerda la app: ${mal}.\n\n¿Poner a ${nombre} en el hueco ${num} igualmente?`, "Sí, ponerlo", null, "Cancelar")) return 0;
    const ocupa = cloud.inscritos.find(i => i.posicion === k);
    if (!ocupa) return insertar({posicion: k, created_at: new Date().toISOString()});
    const sitio = k < pool.max_jugadores ? `pareja ${Math.floor(k / 2) + 1}` : `pareja de reserva ${Math.floor((k - pool.max_jugadores) / 2) + 1}`;
    if (await ask(`El hueco ${num} (${sitio}) lo ocupa ${ocupa.nombre}.\n\n¿Quieres eliminar a ${ocupa.nombre} y poner a ${nombre} en su lugar?\n\nSi no, ${nombre} irá al siguiente hueco libre.`, `Sí, eliminar a ${ocupa.nombre}`, null, "No, siguiente hueco")) {
      await quitar(ocupa); return insertar({posicion: k, created_at: new Date().toISOString()});
    }
    return apuntarFijos(pool, [nombre]);
  }

  // evento normal: el orden es el de inscripción (fecha y hora de apuntarse)
  const orden = cloud.inscritos.slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  if (num < 1 || num > orden.length) return apuntarFijos(pool, [nombre]);   // detrás del último
  const actual = orden[num - 1], anterior = orden[num - 2];
  const eliminar = await ask(`En el puesto ${num} está ${actual.nombre}.\n\n¿Quieres eliminar a ${actual.nombre} y poner a ${nombre} en su lugar?\n\nSi eliges «No, intercalar», ${nombre} entra en el puesto ${num} y ${actual.nombre} pasa al ${num + 1} (los demás bajan un puesto).`,
    `Sí, eliminar a ${actual.nombre}`, null, "No, intercalar");
  if (eliminar) { await quitar(actual); return insertar({created_at: actual.created_at}); }
  if (orden.length >= cap) { toast("La lista y las reservas están completas: para intercalar hay que eliminar a alguien"); return 0; }
  // hora justo entre el puesto anterior y el actual → queda intercalado
  const tAct = Date.parse(actual.created_at), tAnt = anterior ? Date.parse(anterior.created_at) : tAct - 2000;
  let t = Math.floor((tAnt + tAct) / 2); if (t <= tAnt || t >= tAct) t = tAct - 1;
  return insertar({created_at: new Date(t).toISOString()});
}

function cloudError(e){
  const m = String(e && (e.message || e.error_description) || e);
  if (/Invalid login credentials/i.test(m)) return "Email o contraseña incorrectos.";
  if (/HUECO_OCUPADO|HUECO_REPETIDO/.test(m)) return "Alguno de esos huecos ya está ocupado. Recarga y vuelve a intentarlo.";
  if (/PAREJA_MIXTA/.test(m)) return "Evento mixto: el hueco ♂ (izquierda) es de chico y el ♀ (derecha) de chica.";
  if (/PAREJA_SOLO_CHICOS/.test(m)) return "La asignación es masculina: solo pueden apuntarse chicos.";
  if (/PAREJA_SOLO_CHICAS/.test(m)) return "La asignación es femenina: solo pueden apuntarse chicas.";
  if (/EVENTO_DUPLICADO|pools_unico/i.test(m)) return "Ya hay un evento con ese nombre, ese día y a esa hora. Cambia la hora o el nombre.";
  if (/Failed to fetch|NetworkError|network/i.test(m)) return "Sin conexión a internet.";
  if (/row-level security|permission denied/i.test(m)) return "Tu usuario no tiene permiso de organizador.";
  if (/mostrar_sorteo|notas|agenda/i.test(m) && /column|schema|exist|find/i.test(m)) return "Falta ejecutar cambios_pendientes.sql en Supabase.";
  return "Error: " + m;
}

async function cloudInit(){
  if (!window.supabase) { cloud.sb = null; return; }
  cloud.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: {storage: sbStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false},
  });
  const { data } = await cloud.sb.auth.getSession();
  await setUser(data.session ? data.session.user : null);
}

/* ---------- un solo móvil activo por administrador ---------- */
// 'ok' | 'libre' | 'otro' | 'no_organizador'. Si la base de datos aún no tiene esta función, se da por buena.
async function sesionEstado(){
  const { data, error } = await cloud.sb.rpc("estado_sesion");
  if (error) return "ok";   // función aún no creada en Supabase o sin conexión: no se bloquea
  return data;
}
async function reclamarSesion(){ try { await cloud.sb.rpc("reclamar_sesion"); } catch(e) {} }
// Otro móvil ha entrado con este usuario: este se desconecta
async function expulsar(){
  if (cloud.channel) { cloud.sb.removeChannel(cloud.channel); cloud.channel = null; }
  if (cloud.chConteos) { cloud.sb.removeChannel(cloud.chConteos); cloud.chConteos = null; }
  try { await cloud.sb.auth.signOut({scope: "local"}); } catch(e) {}
  cloud.user = null; cloud.organizer = false; cloud.pool = null; cloud.pools = []; cloud.inscritos = [];
  cloud.expulsado = true;
  toast("Tu usuario se ha abierto en otro móvil");
  if (state.step === 0) renderCloud();
}
// Comprueba antes de cada acción que este móvil sigue siendo el activo
async function sigoActivo(){
  if (!cloud.user) return false;
  const st = await sesionEstado();
  if (st === "otro") { await expulsar(); return false; }
  if (st === "libre") await reclamarSesion();
  return true;
}

async function setUser(user){
  cloud.user = user; cloud.organizer = false;
  if (user) {
    const st = await sesionEstado();
    if (st === "otro") { await expulsar(); return; }
    if (st === "libre") await reclamarSesion();
    const [org, sa] = await Promise.all([
      cloud.sb.from("organizadores").select("user_id").eq("user_id", user.id).maybeSingle(),
      Promise.resolve(cloud.sb.rpc("es_superadmin")).catch(() => ({error: true})),
    ]);
    cloud.creador = !sa.error && sa.data === true;
    cloud.organizer = !!(org && org.data) || cloud.creador;
    if (cloud.organizer) {
      // la agenda (sexo de cada jugador) y los eventos se cargan a la vez; al final se repasan los jugadores
      await Promise.all([syncAgenda(), loadPools()]);
      syncPlayers();
      registrarDispositivo();
      marcarActividad();
    }
  }
}
// «Última actividad» del administrador (Panel del creador): al abrir la app y al hacer cambios, como mucho cada 5 min
function marcarActividad(){
  if (!cloud.organizer || Date.now() - (marcarActividad.t || 0) < 5 * 60 * 1000) return;
  marcarActividad.t = Date.now();
  Promise.resolve(cloud.sb.rpc("marcar_actividad")).catch(() => {});
}
// Solo en la app: el móvil recibe una clave para que el aviso en segundo plano lea los comentarios de sus eventos
async function registrarDispositivo(){
  if (!(window.Android && Android.setItem)) return;
  try {
    if (!store.get("disp", null)) { const r = await cloud.sb.rpc("registrar_dispositivo"); if (!r.error && r.data) store.set("disp", r.data); }
    actualizarDispositivo();
  } catch(e) {}
}
// Panel del creador → «Dispositivos con la app»: modelo del móvil, versión instalada y email conectado
async function actualizarDispositivo(reintento){
  const k = store.get("disp", null); if (!k) return;
  let mod = ""; try { mod = Android.modelo ? Android.modelo() : ""; } catch(e) {}
  const m = /Android [\d.]+; ([^;)]+)/.exec(navigator.userAgent || ""), modelo = mod || (m ? m[1].replace(/\s*Build\/.*$/, "").trim() : "");
  let version = ""; try { version = Android.version ? Android.version() : ""; } catch(e) {}
  const r = await cloud.sb.rpc("actualizar_dispositivo", {p_clave: k, p_modelo: modelo, p_version: version});
  if (!r.error && r.data === false && !reintento) {   // la clave ya no existe (se borró por antigua): se registra de nuevo
    store.set("disp", null); const n = await cloud.sb.rpc("registrar_dispositivo");
    if (!n.error && n.data) { store.set("disp", n.data); actualizarDispositivo(true); }
  }
}
async function olvidarDispositivo(){
  const k = store.get("disp", null); if (!k) return;
  store.set("disp", null);
  try { await cloud.sb.rpc("olvidar_dispositivo", {p_clave: k}); } catch(e) {}
}

/* ---------- agenda en la nube: copia del sexo de cada jugador ---------- */
// Al entrar: lo que haya en la nube y no esté en el móvil se recupera; lo del móvil se sube.
async function syncAgenda(){
  try {
    const { data, error } = await cloud.sb.from("agenda").select("clave,nombre,sexo").eq("club_id", clubId());
    if (error) throw error;
    let recuperados = 0;
    data.forEach(r => { if (!state.memory[r.clave]) { state.memory[r.clave] = {name: r.nombre, g: r.sexo}; recuperados++; } });
    if (recuperados) { save(); toast(`☁ Recuperado el sexo de ${recuperados} jugador(es)`); }
    const enNube = new Map(data.map(r => [r.clave, r]));
    const subir = Object.entries(state.memory)
      .filter(([k, m]) => m && (m.g === "H" || m.g === "M") && (!enNube.has(k) || enNube.get(k).sexo !== m.g || enNube.get(k).nombre !== m.name))
      .map(([k, m]) => ({club_id: clubId(), clave: k, nombre: m.name, sexo: m.g, updated_at: new Date().toISOString()}));
    if (subir.length) { const r = await cloud.sb.from("agenda").upsert(subir); if (r.error) throw r.error; }
    cloud.agendaOk = true;
  } catch(e) { cloud.agendaOk = false; }   // si la tabla aún no existe, la app sigue funcionando solo con el móvil
}
// Cada vez que se marca un sexo, se guarda también en la nube (agrupado, 1 s después)
const pendientesAgenda = new Map();
const _remember = remember;
remember = (name, g) => {
  _remember(name, g);
  if (!cloud.organizer || !cloud.agendaOk || !(g === "H" || g === "M")) return;
  const k = norm(name); pendientesAgenda.set(k, {club_id: clubId(), clave: k, nombre: state.memory[k].name, sexo: g, updated_at: new Date().toISOString()});
  clearTimeout(remember.t);
  remember.t = setTimeout(async () => {
    const filas = [...pendientesAgenda.values()]; pendientesAgenda.clear();
    try { const r = await cloud.sb.from("agenda").upsert(filas); if (r.error) throw r.error; } catch(e) { filas.forEach(f => pendientesAgenda.set(f.clave, f)); }
  }, 1000);
};
// «Reset» con «borrar también la agenda»: se borra también la copia de la nube
window.clearCloudAgenda = async () => {
  if (!cloud.organizer || !cloud.agendaOk) return;
  try { await cloud.sb.from("agenda").delete().eq("club_id", clubId()); } catch(e) {}
};

// «X/20 apuntados» de la lista de eventos: se recuentan cuando alguien se apunta o se borra en cualquiera de ellos
// (varios cambios seguidos = un solo recuento, en una sola llamada)
let tConteos = null;
function recontar(){
  clearTimeout(tConteos);
  tConteos = setTimeout(async () => {
    const ids = (cloud.pools || []).map(x => x.id); if (!ids.length || !cloud.sb) return;
    const c = await Promise.resolve(cloud.sb.rpc("conteos_eventos", {p_pools: ids})).catch(() => ({error: true}));
    if (c.error) return;
    const n = {}; (c.data || []).forEach(x => n[x.pool_id] = x.apuntados);
    cloud.cuentas = n;
    if (state.step === 0 && (cloud.vista === "lista" || cloud.vista === "mios")) renderCloud();
  }, 800);
}
function escucharConteos(){
  if (cloud.chConteos || !cloud.sb) return;
  cloud.chConteos = cloud.sb.channel("org-conteos")
    .on("postgres_changes", {event: "*", schema: "public", table: "inscripciones"}, recontar)
    .subscribe();
}
// Fijos de cada semana: se guardan en el evento (servidor) y se apuntan solos al repetirlo cada semana
async function guardarFijos(p, nombres){
  // los que de verdad han quedado apuntados, en su orden (y su hueco, con parejas fijas)
  await loadInscritos();
  const l = nombres.map(nm => cloud.inscritos.find(x => norm(x.nombre) === norm(nm))).filter(Boolean)
    .map(i => ({nombre: i.nombre, posicion: p.parejas_fijas && i.posicion != null ? i.posicion : null})).slice(0, 70);
  const r = await cloud.sb.from("pools").update({iniciales: l}).eq("id", p.id);
  if (!r.error) await reloadPool();
}
// Fijos de cada semana: nombre y, al lado, su teléfono (opcional). Con el teléfono, el fijo puede borrarse desde la web
// en el evento que se genera solo. Los teléfonos van aparte (tabla fijos_contacto, cambio 73): no se ven en la web.
async function editarFijos(p){
  let tels = {};
  try {
    const r = await cloud.sb.from("fijos_contacto").select("nombre,telefono").eq("pool_id", p.id);
    if (!r.error) (r.data || []).forEach(x => { tels[norm(x.nombre)] = x.telefono; });
  } catch(e) {}
  // si aún no tiene teléfono guardado como fijo, se propone el de su inscripción en este evento
  if (cloud.pool && cloud.pool.id === p.id) (cloud.inscritos || []).forEach(i => {
    const t = cloud.telefonos && cloud.telefonos[i.id];
    if (t && !tels[norm(i.nombre)]) tels[norm(i.nombre)] = t;
  });
  const filas = (p.iniciales || []).map(x => ({nombre: x.nombre, telefono: tels[norm(x.nombre)] || ""}));
  if (!filas.length) filas.push({nombre: "", telefono: ""});
  const m = document.createElement("div"); m.className = "modal";
  m.innerHTML = `<div class="box"><p style="margin:0 0 6px;font-weight:700">👥 Fijos cada semana</p>
    <p class="help" style="margin:0 0 10px">En orden. Cuando el evento se repite, se apuntan solos en la semana nueva. El teléfono es opcional: con él, el fijo puede borrarse desde la web.</p>
    <div id="fjFilas" style="display:grid;gap:8px;max-height:55vh;overflow:auto"></div>
    <button class="btn small ghost" id="fjMas" type="button" style="margin-top:8px;width:100%">＋ Añadir fijo</button>
    <div class="row" style="margin-top:10px;gap:8px"><button class="btn ghost" id="fjNo" style="flex:1">Cancelar</button><button class="btn primary" id="fjSi" style="flex:1">Guardar</button></div></div>`;
  document.body.appendChild(m);
  const caja = m.querySelector("#fjFilas");
  const leer = () => [...caja.querySelectorAll("[data-fila]")].map(f => ({nombre: f.querySelector(".fjN").value, telefono: f.querySelector(".fjT").value}));
  const pintar = l => {
    caja.innerHTML = l.map((f, k) => `<div data-fila style="display:flex;gap:6px;align-items:center">
      <span class="help" style="width:20px;text-align:right;flex:none">${k + 1}.</span>
      <input class="fjN" id="fjN${k}" type="text" maxlength="40" placeholder="Nombre" value="${esc(f.nombre)}" style="flex:1.3;min-width:0">
      <input class="fjT" id="fjT${k}" type="tel" inputmode="tel" maxlength="20" placeholder="Teléfono" value="${esc(f.telefono)}" style="flex:1;min-width:0">
      <button type="button" class="x" data-quitar="${k}" title="Quitar" style="font-size:20px;padding:0 4px;flex:none">×</button></div>`).join("");
    caja.querySelectorAll("[data-quitar]").forEach(b => b.onclick = () => { const l2 = leer(); l2.splice(+b.dataset.quitar, 1); pintar(l2.length ? l2 : [{nombre: "", telefono: ""}]); });
  };
  pintar(filas);
  m.querySelector("#fjMas").onclick = () => { const l = leer(); l.push({nombre: "", telefono: ""}); pintar(l); const u = caja.querySelector(`#fjN${l.length - 1}`); if (u) u.focus(); };
  m.querySelector("#fjNo").onclick = () => m.remove();
  m.querySelector("#fjSi").onclick = () => {
    const vistos = new Set(), l = [];
    let malTel = "";
    leer().forEach(x => {
      const n = String(x.nombre || "").replace(EMOJI, "").replace(/\s+/g, " ").trim();
      const t = String(x.telefono || "").replace(/[^0-9+]/g, "").slice(0, 20);
      if (!n || n.length > 40 || vistos.has(norm(n))) return;
      if (t && t.replace(/\D/g, "").length < 6) malTel = n;
      vistos.add(norm(n)); l.push({nombre: n, telefono: t.replace(/\D/g, "").length >= 6 ? t : ""});
    });
    if (malTel) { toast(`El teléfono de ${malTel} es demasiado corto`); return; }
    m.remove();
    guard(async () => {
      const pos = Object.fromEntries((p.iniciales || []).map(x => [norm(x.nombre), x.posicion]));
      const iniciales = l.slice(0, 70).map(x => pos[norm(x.nombre)] != null ? {nombre: x.nombre, posicion: pos[norm(x.nombre)]} : {nombre: x.nombre});
      const r = await cloud.sb.from("pools").update({iniciales}).eq("id", p.id);
      if (r.error) throw new Error(/iniciales/.test(r.error.message || "") ? "Falta ejecutar 09_semanal_mismo_codigo.sql del proyecto de clubs en Supabase" : cloudError(r.error));
      // teléfonos de los fijos (se sustituyen todos)
      const conTel = l.slice(0, 70).filter(x => x.telefono);
      const d = await cloud.sb.from("fijos_contacto").delete().eq("pool_id", p.id);
      if (d.error && !/fijos_contacto/.test(d.error.message || "")) throw new Error(cloudError(d.error));
      if (!d.error && conTel.length) {
        const ins = await cloud.sb.from("fijos_contacto").insert(conTel.map(x => ({pool_id: p.id, nombre: x.nombre, telefono: x.telefono})));
        if (ins.error) throw new Error(cloudError(ins.error));
      }
      if (d.error) toast("Falta ejecutar cambio_73_fijos_telefono.sql en Supabase: los teléfonos no se han guardado");
      // y en este evento, a los fijos ya apuntados se les pone ese teléfono (para que también puedan borrarse ya)
      for (const x of conTel) { try { await cloud.sb.rpc("poner_telefono_nombre", {p_pool: p.id, p_nombre: x.nombre, p_tel: x.telefono}); } catch(e) {} }
      await reloadPool();
      if (cloud.pool && cloud.pool.id === p.id) await loadInscritos();
      toast(l.length ? `👥 ${l.length} fijo(s)${conTel.length ? ` · ${conTel.length} con teléfono` : ""}: se apuntarán solos cada semana` : "Sin fijos: la semana nueva empezará con la lista vacía");
    });
  };
}
// Los avisos del móvil (en segundo plano) consultan como público: para ver los eventos ocultos propios llevan su código
function recordarOcultos(){ store.set("ocultos", (cloud.pools || []).filter(x => x.oculto && x.fecha >= hoyIso()).map(x => x.codigo).slice(0, 40)); }
async function loadPools(){
  const [{ data, error }, mis] = await Promise.all([
    cloud.sb.from("pools").select("*").order("fecha", {ascending: false}).order("created_at", {ascending: false}).limit(80),
    Promise.resolve(cloud.sb.rpc("mis_eventos")).catch(() => ({error: true})),
  ]);
  if (error) throw error;
  cloud.pools = data;
  // solo los eventos que ha creado o en los que figura como administrador (el modo creador los ve todos)
  if (!mis.error) { const mios = new Set((mis.data || []).map(x => typeof x === "string" ? x : x.mis_eventos)); cloud.pools = data.filter(p => mios.has(p.id)); }
  recordarOcultos();
  cloud.cuentas = {};
  if (data.length) {
    // rápido: los totales ya contados (cambio 40); si la base de datos aún no lo tiene, se cuentan como antes
    const c = await cloud.sb.rpc("conteos_eventos", {p_pools: data.map(x => x.id)});
    if (!c.error) (c.data || []).forEach(x => cloud.cuentas[x.pool_id] = x.apuntados);
    else {
      const r = await cloud.sb.from("inscripciones").select("pool_id").in("pool_id", data.map(x => x.id));
      if (!r.error) (r.data || []).forEach(x => cloud.cuentas[x.pool_id] = (cloud.cuentas[x.pool_id] || 0) + 1);
    }
  }
  escucharConteos();
  const linked = store.get("cloudPool", null);
  const p = data.find(x => x.id === linked) || data[0] || null;
  await selectPool(p);
}

/* ---------- contraseña de cada evento (la comprueba la base de datos) ---------- */
cloud.acceso = {};
// Qué puede hacer este usuario con el evento: {tiene_clave, puede, creador}
async function cargarAcceso(p){
  if (!p) return null;
  try {
    const r = await cloud.sb.rpc("mi_acceso", {p_pool: p.id});
    cloud.acceso[p.id] = r.error ? {puede: true, tiene_clave: false, sinSql: true} : r.data;
  } catch(e) { cloud.acceso[p.id] = {puede: true, tiene_clave: false, sinSql: true}; }
  return cloud.acceso[p.id];
}
const eventoBloqueado = p => !!(p && cloud.acceso[p.id] && !cloud.acceso[p.id].puede);
window.poolBloqueado = () => eventoBloqueado(cloud.pool);
// Ventana para escribir un texto (p. ej. la contraseña). Devuelve el texto o null si se cancela.
function pedirTexto(titulo, ayuda, {clave = false, si = "Aceptar", valor = "", tipo = ""} = {}){
  return new Promise(res => {
    const m = document.createElement("div"); m.className = "modal";
    m.innerHTML = `<div class="box"><p style="margin:0 0 6px;font-weight:700">${esc(titulo)}</p>${ayuda ? `<p class="help" style="margin:0 0 10px">${esc(ayuda)}</p>` : ""}
      <input id="ptTxt" type="${clave ? "password" : tipo || "text"}" autocomplete="off" value="${esc(valor)}" style="margin-bottom:12px">
      <div class="row"><button class="btn ghost" id="ptNo" type="button">Cancelar</button><button class="btn primary" id="ptSi" type="button">${esc(si)}</button></div></div>`;
    document.body.appendChild(m);
    const fin = v => { m.remove(); res(v); };
    m.querySelector("#ptNo").onclick = () => fin(null);
    m.querySelector("#ptSi").onclick = () => fin(m.querySelector("#ptTxt").value);
    m.querySelector("#ptTxt").onkeydown = e => { if (e.key === "Enter") fin(m.querySelector("#ptTxt").value); };
    setTimeout(() => m.querySelector("#ptTxt").focus(), 50);
  });
}
// (la contraseña por evento se quitó: ahora cada evento lo gestionan su creador y sus administradores)
async function asegurarAccesoSinUso(p){
  const a = await cargarAcceso(p);
  if (!a || a.puede) return true;
  for (;;) {
    const clave = await pedirTexto(`🔒 «${p.titulo}» tiene contraseña`, "Escribe la contraseña del evento para poder gestionarlo.", {clave: true, si: "Desbloquear"});
    if (clave === null) return false;
    const r = await cloud.sb.rpc("desbloquear_pool", {p_pool: p.id, p_clave: clave});
    if (r.error) { toast("No se pudo comprobar: " + cloudError(r.error)); return false; }
    if (r.data === "ok") { await cargarAcceso(p); toast("🔓 Evento desbloqueado"); return true; }
    toast(r.data === "bloqueado" ? "Demasiados intentos. Espera 15 minutos" : "Contraseña incorrecta");
    if (r.data === "bloqueado") return false;
  }
}
async function ponerClave(p, nueva){
  const clave = nueva != null ? nueva : await pedirTexto(`🔑 Contraseña de «${p.titulo}»`, "Mínimo 4 caracteres. Otros organizadores la necesitarán para cambiar este evento.", {clave: true, si: "Guardar"});
  if (clave === null) return false;
  if (clave.length < 4) { toast("La contraseña debe tener al menos 4 caracteres"); return false; }
  const r = await cloud.sb.rpc("poner_clave", {p_pool: p.id, p_clave: clave});
  if (r.error) { toast(r.error.code === "PGRST202" ? "Falta ejecutar cambio_18_claves_y_creador.sql en Supabase" : "No se pudo guardar la contraseña: " + cloudError(r.error)); return false; }
  await cargarAcceso(p); toast("🔑 Contraseña del evento guardada");
  return true;
}

async function selectPool(p){
  if (!cloud.pool || !p || cloud.pool.id !== p.id) cloud.borradorAdd = "";   // otro evento: cuadro de apuntar vacío
  cloud.pool = p;
  if (p) store.set("cloudPool", p.id);
  if (p) { state.header = poolToHeader(p); store.set("headerPool", p.id); save(); }   // la cabecera siempre sale de los datos del evento
  if (cloud.channel) { cloud.sb.removeChannel(cloud.channel); cloud.channel = null; }
  if (p && cloud.canales === null) cargarCanales().then(() => { if (state.step === 0 && cloud.vista === "evento") renderCloud(); });
  await Promise.all([p ? cargarAcceso(p) : null, loadInscritos()]);
  if (p) {
    let t = null;
    const refresh = () => { clearTimeout(t); t = setTimeout(async () => { if (!cloud.pool || cloud.pool.id !== p.id) return;   // ya se cambió de evento
      await reloadPool(); await loadInscritos(); (cloud.cuentas = cloud.cuentas || {})[p.id] = cloud.inscritos.length; if (state.step === 0) renderCloud(); }, 250); };
    cloud.refrescar = refresh;   // también al volver a la app
    cloud.channel = cloud.sb.channel("org-" + p.id)
      .on("postgres_changes", {event: "*", schema: "public", table: "inscripciones", filter: "pool_id=eq." + p.id}, refresh)
      .on("postgres_changes", {event: "*", schema: "public", table: "pools", filter: "id=eq." + p.id}, refresh)
      .on("postgres_changes", {event: "INSERT", schema: "public", table: "movimientos", filter: "pool_id=eq." + p.id}, refresh)   // bajas al momento
      .subscribe();
  }
}
async function reloadPool(){
  if (!cloud.pool) return;
  const { data } = await cloud.sb.from("pools").select("*").eq("id", cloud.pool.id).maybeSingle();
  if (data) { cloud.pool = data; cloud.pools = cloud.pools.map(x => x.id === data.id ? data : x); }
}
async function loadInscritos(){
  cloud.inscritos = [];
  if (!cloud.pool) return;
  // columnas nuevas primero; si la base de datos aún no las tiene, se piden sin ellas
  let data, error;
  // teléfonos (privados: solo los ve el organizador) y si tiene pistas asignadas: a la vez que los inscritos
  const id = cloud.pool.id;
  const extras = Promise.all([
    cloud.sb.from("inscripcion_contacto").select("inscripcion_id,telefono").eq("pool_id", id).then(t => t.error ? {} : Object.fromEntries(t.data.map(x => [x.inscripcion_id, x.telefono])), () => ({})),
    cloud.sb.from("resultados").select("pool_id", {count: "exact", head: true}).eq("pool_id", id).then(r => !r.error && (r.count || 0) > 0, () => false),
    cloud.sb.from("inscripcion_comentarios").select("inscripcion_id,texto,revisado").eq("pool_id", id)
      .then(t => t.error ? cloud.sb.from("inscripcion_comentarios").select("inscripcion_id,texto").eq("pool_id", id) : t)   // sin el cambio 61
      .then(t => t.error ? [] : t.data, () => []),
    cloud.pool.encuesta_activa ? Promise.resolve(cloud.sb.rpc("votos_evento", {p_pool: id})).then(r => r.error ? {} : r.data || {}, () => ({})) : {},
  ]).then(([tel, sort, com, vts]) => { cloud.telefonos = tel; cloud.sorteado = sort; cloud.votos = vts;
    cloud.comentarios = Object.fromEntries(com.map(x => [x.inscripcion_id, x.texto]));
    cloud.comentRevisado = Object.fromEntries(com.map(x => [x.inscripcion_id, x.revisado !== false])); });
  for (const cols of ["id,nombre,sexo,created_at,posicion,reserva,confirmado,subio", "id,nombre,sexo,created_at,posicion,reserva,confirmado", "id,nombre,sexo,created_at,posicion,reserva", "id,nombre,sexo,created_at,posicion", "id,nombre,sexo,created_at"]) {
    ({ data, error } = await cloud.sb.from("inscripciones").select(cols).eq("pool_id", cloud.pool.id).order("created_at"));
    if (!error || !/reserva|posicion|confirmado|subio/.test(error.message || "")) break;
  }
  if (error) throw error;
  // parejas fijas: se ordenan por hueco (pareja 1 = huecos 0 y 1, pareja 2 = 2 y 3…)
  cloud.inscritos = cloud.pool.parejas_fijas ? data.slice().sort((a, b) => (a.posicion ?? 1e6) - (b.posicion ?? 1e6)) : data;
  // (mientras se hace otra operación, no: al acabarla, guard() los coloca)
  if (!cloud.busy && await colocarSinPuesto()) return loadInscritos();
  await extras;
  syncPlayers();
}
// Mixing ✋ Manual: quien está en la lista sin puesto (se apuntó desde la web) pasa al primer hueco libre;
// los que han pasado a reservas dejan su puesto. Devuelve true si ha cambiado algo (hay que recargar).
async function colocarSinPuesto(){
  const p = cloud.pool;
  if (!p || p.parejas_fijas || asignacionDe(p) !== "manual" || !cloud.organizer || colocarSinPuesto.ocupado) return false;
  const {lista, reservas} = partir(p, cloud.inscritos);
  const sin = lista.filter(i => i.posicion == null || i.posicion >= p.max_jugadores);
  if (!sin.length && !reservas.some(i => i.posicion != null)) return false;
  const usados = new Set(lista.filter(i => !sin.includes(i)).map(i => i.posicion)), quedan = [];
  for (let k = 0; k < p.max_jugadores && quedan.length < sin.length; k++) if (!usados.has(k)) quedan.push(k);
  const mover = lista.filter(i => !sin.includes(i)).concat(sin);
  colocarSinPuesto.ocupado = true;
  try {
    const r = await cloud.sb.rpc("reordenar_parejas", {p_pool: p.id, p_ids: mover.map(i => i.id), p_pos: mover.map(i => sin.includes(i) ? quedan[sin.indexOf(i)] : i.posicion)});
    if (r.error) { console.warn("colocarSinPuesto", r.error.message); return false; }
    return true;
  } finally { colocarSinPuesto.ocupado = false; }
}
// Los jugadores del sorteo son los apuntados en la web (la lista, sin reservas), por orden de inscripción
function syncPlayers(){
  const p = cloud.pool; if (!p) return;
  state.parejasFijas = !!p.parejas_fijas;
  if (p.tipo_sorteo && MODOS[p.tipo_sorteo]) state.modo = p.tipo_sorteo;   // el tipo de sorteo del evento manda
  state.asignacion = asignacionDe(p); state.pistasAzar = state.asignacion === "azar";   // y su asignación de pistas
  const lista = partir(p, cloud.inscritos).lista;
  state.players = lista.map((i, k) => { const m = state.memory[norm(i.nombre)];
    return {id: i.id, num: porPuestos(p) && i.posicion != null ? i.posicion + 1 : k + 1, name: i.nombre, g: m ? m.g : "H", conf: !!i.confirmado}; });   // sin dato: hombre
  detectarSubidas(p);
  save();
  if (state.step === 2) renderPlayers();
  if (state.step === 4) renderPre();
  if (window.Android && Android.revisarAvisos) Android.revisarAvisos();
}
// Compara la lista con la última vista de este evento: quien estaba en reservas y ahora está en la lista, ha subido.
// Usa la misma «foto» que la revisión automática de Android (padel.subidas), así no se avisa dos veces.
function detectarSubidas(p){
  const {lista, reservas} = partir(p, cloud.inscritos);
  const fotos = store.get("subidas", {}) || {}, antes = fotos[p.id];
  fotos[p.id] = {l: lista.map(i => i.id), r: reservas.map(i => i.id)};
  store.set("subidas", fotos);
  if (!antes || !Array.isArray(antes.r)) return;   // primera vez que se ve este evento
  const eranReserva = new Set(antes.r), avisos = getAvisos(), ya = new Set(avisos.map(a => a.id)), sub = store.get("subidos", []) || [];
  const nuevos = lista.filter(i => eranReserva.has(i.id) && !ya.has(i.id));
  if (!nuevos.length) return;
  nuevos.forEach(i => {
    avisos.push({pool: p.id, titulo: p.titulo, id: i.id, nombre: i.nombre, t: Date.now()});
    sub.push(i.id);
    if (window.Android && Android.notificar) Android.notificar(i.nombre, p.titulo);
  });
  store.set("avisos", avisos); store.set("subidos", sub.slice(-300));
  toast(`⬆️ ${nuevos.map(i => i.nombre).join(", ")} ha pasado de reservas a la lista`);
  if (state.step === 0 && window.renderCloud) setTimeout(renderCloud, 0);
}
window.renderCloudPlayersInfo = () => {
  const box = $("cloudPlayersInfo"); if (!box) return;
  const p = cloud.pool;
  if (!cloud.organizer || !p) {
    if ($("cloudReservas")) $("cloudReservas").innerHTML = "";
    box.innerHTML = `<div class="note warn" style="margin-bottom:12px">Ve a <b>🏠 Inicio</b> y crea o elige un evento: los jugadores son los que se apuntan en la web.${state.players.length ? " Mientras, se muestra la última lista descargada." : ""}</div>`;
    return;
  }
  const res = partir(p, cloud.inscritos).reservas.length;
  const apuntar = p.sin_pistas ? fichaInscribirHtml(p) : `<div class="card" style="margin-bottom:12px">
      <button class="btn primary" id="cAdd" style="width:100%">➕ ${p.sin_pistas ? "Inscribir personas" : "Apuntar jugadores"}</button>
      <div id="cAddBox" class="${cloud.addAbierto ? "" : "hidden"}" style="margin-top:10px">
        <p class="help" style="margin:0 0 6px">Uno por línea. Con número delante (p. ej. «3 Jose») entra en ese puesto y te pregunta si eliminar a quien está ahora o intercalarlo. Sin número, se apunta detrás de los que ya están (si la lista está llena, a reservas). Puedes poner el teléfono al final: «Jose 600123456».</p>
        <textarea id="aLista" style="min-height:110px" placeholder="3 Jose&#10;Ana">${esc(cloud.borradorAdd || "")}</textarea>
        <button class="btn primary small" id="aSave" style="margin-top:6px">Apuntar</button>
      </div></div>`;
  // reservas: no entran en el sorteo, pero se pueden quitar desde aquí
  const reservas = partir(p, cloud.inscritos).reservas;
  $("cloudReservas").innerHTML = reservas.length ? `<div class="card"><div style="font-weight:700;margin-bottom:6px">${p.parejas_fijas ? "Parejas de reserva" : "Reservas"} <span class="help">(no entran en la asignación de pistas)</span></div>
    <ul class="plist">${reservas.map((i, k) => `<li><span class="num">R${p.parejas_fijas ? Math.floor((i.posicion - p.max_jugadores) / 2) + 1 : k + 1}.</span><span class="nm" style="cursor:default">${esc(i.nombre)}${comentarioDe(i.id) ? ` <button type="button" class="tagbtn" data-com="${esc(i.id)}" data-nombre="${esc(i.nombre)}" title="Comentario">💬${comentarioPendiente(i.id) ? `<b class="excl" title="Por revisar">!</b>` : ""}</button>` : ""}${(cloud.telefonos || {})[i.id] ? `<a class="tel" href="#" data-tel="${esc(cloud.telefonos[i.id])}" data-id="${esc(i.id)}" title="${esc(cloud.telefonos[i.id])}">📞</a>` : `<button type="button" class="tagbtn addtel" data-addtel="${esc(i.id)}" data-nombre="${esc(i.nombre)}">＋📞</button>`}</span>
      <button class="x" data-quitar="${esc(i.id)}" title="Quitar del evento">×</button></li>`).join("")}</ul></div>` : "";
  $("cloudReservas").querySelectorAll("[data-quitar]").forEach(b => b.onclick = () => quitarInscrito(b.dataset.quitar));
  $("cloudReservas").querySelectorAll("[data-addtel]").forEach(b => b.onclick = () => editarTelefono(b.dataset.addtel, b.dataset.nombre));
  $("cloudReservas").querySelectorAll("[data-com]").forEach(b => b.onclick = () => verComentario(b.dataset.com, b.dataset.nombre));
  box.innerHTML = avisosHtml(p.id) + `<div class="note ok" style="margin-bottom:12px">☁ <b>${esc(p.titulo)}</b>: ${state.players.length} de ${p.max_jugadores} plazas${res ? ` · ${res} en reservas (no entran)` : ""}. Se actualiza solo.${p.parejas_fijas ? "<br>👫 <b>Pool (parejas fijas)</b>: se respetan las parejas; solo se asignan los enfrentamientos y las pistas." : ""}</div>` + apuntar;
  wireApuntar(p); wireAvisos();
};

// Evento sin pistas: inscribir a una persona con los mismos datos que en la web
const opcionesEncuestaHtml = (p, nombre, actual) => p.encuesta_activa && p.encuesta ? `<div class="lbl" style="margin-top:8px">📊 ${esc(p.encuesta.pregunta)} <span class="help" style="font-weight:400">(opcional)</span>
  ${p.encuesta.opciones.map((o, k) => `<label class="encopt"><input type="radio" name="${nombre}" value="${k}"${actual === k ? " checked" : ""}><span>${esc(conEmojis(o))}</span></label>`).join("")}
  ${actual != null ? `<label class="encopt"><input type="radio" name="${nombre}" value=""><span>Sin voto</span></label>` : ""}</div>` : "";
function fichaInscribirHtml(p){
  return `<div class="card" style="margin-bottom:12px">
      <button class="btn primary" id="cAdd" style="width:100%">➕ Inscribir personas</button>
      <div id="cAddBox" class="${cloud.addAbierto ? "" : "hidden"}" style="margin-top:10px">
        <label class="lbl">Nombre<input type="text" id="iNom" maxlength="40" autocomplete="off" placeholder="Nombre y apellido"></label>
        <label class="lbl" style="margin-top:8px">Teléfono <span class="help" style="font-weight:400">(opcional; solo lo ven los administradores)</span><input type="tel" id="iTel" maxlength="20" inputmode="tel" placeholder="Ej.: 600 123 456"></label>
        <label class="lbl" style="margin-top:8px">Comentario <span class="help" style="font-weight:400">(opcional)</span><textarea id="iCom" maxlength="300" rows="2" style="min-height:56px"></textarea></label>
        ${opcionesEncuestaHtml(p, "iEnc", null)}
        <button class="btn primary" id="iSave" style="width:100%;margin-top:10px">Inscribir</button>
        <details style="margin-top:12px"><summary>📋 Pegar una lista de nombres</summary>
          <p class="help" style="margin:6px 0">Uno por línea. Se inscriben en ese orden (sin teléfono, comentario ni voto: se pueden añadir después con ✏️).</p>
          <textarea id="aLista" style="min-height:110px" placeholder="Ana&#10;Luis">${esc(cloud.borradorAdd || "")}</textarea>
          <button class="btn primary small" id="aSave" style="margin-top:6px">Inscribir la lista</button></details>
      </div></div>`;
}
function wireInscribir(p){
  if (!$("iSave")) return;
  $("iSave").onclick = () => guard(async () => {
    const nombre = $("iNom").value.replace(/\s+/g, " ").trim(); if (!nombre) { toast("Escribe el nombre"); $("iNom").focus(); return; }
    if (cloud.inscritos.some(i => norm(i.nombre) === norm(nombre))) { toast(`«${nombre}» ya está inscrito`); return; }
    const tel = $("iTel").value.replace(/[^0-9+]/g, ""), com = $("iCom").value.trim(), sel = document.querySelector('input[name="iEnc"]:checked');
    const n = await apuntarFijos(p, [nombre]);
    if (!n) { toast("No quedan plazas"); return; }
    await loadInscritos();
    const ins = cloud.inscritos.find(i => norm(i.nombre) === norm(nombre));
    if (ins) {
      if (tel.length >= 6) await cloud.sb.rpc("poner_telefono", {p_id: ins.id, p_tel: tel});
      if (com) await cloud.sb.rpc("admin_comentar", {p_id: ins.id, p_texto: com});
      if (sel && sel.value !== "") { const r = await cloud.sb.rpc("admin_votar", {p_id: ins.id, p_opcion: +sel.value}); if (r.error) throw new Error(cloudError(r.error)); }
      await loadInscritos();
    }
    toast(`✅ ${nombre} inscrito`);
    cloud.addAbierto = true;   // se queda abierta para inscribir a otra persona
  }).then(() => { if (state.step === 2) { renderPlayers(); setTimeout(() => $("iNom") && $("iNom").focus(), 50); } });
}
// «Apuntar jugadores» (pestaña Jugadores)
function wireApuntar(p){
  wireInscribir(p);
  $("aLista").oninput = () => { cloud.borradorAdd = $("aLista").value; };
  $("cAdd").onclick = () => { cloud.addAbierto = !cloud.addAbierto; $("cAddBox").classList.toggle("hidden", !cloud.addAbierto); if (cloud.addAbierto) $("aLista").focus(); };
  $("aSave").onclick = () => guard(async () => {
    const {nombres, numeros, telefonos} = parseNombres($("aLista").value);
    if (!nombres.length) { toast("Escribe al menos un nombre"); return; }
    let n = 0;
    if (!p.sin_pistas) await ofrecerMixto(p, nombres);   // una sola pregunta para toda la lista
    const sinNumero = nombres.filter((x, i) => numeros[i] == null);
    for (let i = 0; i < nombres.length; i++) if (numeros[i] != null) n += await apuntarEnPuesto(p, nombres[i], numeros[i]);
    if (sinNumero.length) n += await apuntarFijos(p, sinNumero);
    if (telefonos.some(Boolean)) { await ponerTelefonos(p, nombres, telefonos); await loadInscritos(); }
    cloud.borradorAdd = ""; cloud.addAbierto = false;
    toast(n ? `${n} ${p.sin_pistas ? "persona(s) inscritas" : "jugador(es) apuntados"}` : "Ya estaban todos apuntados (o no quedan plazas)");
  }).then(() => { if (state.step === 2) renderPlayers(); });
}

// «Sorteo visible en la web» (pestaña Sorteo)
window.renderCloudSorteo = () => {
  const box = $("cloudSorteo"); if (!box) return;
  const p = cloud.pool;
  if (!cloud.organizer || !p) { box.innerHTML = ""; return; }
  cargarSorteoNube(p);
  const oculto = p.mostrar_sorteo === false;
  box.innerHTML = `<div class="card">
      <div style="font-weight:700;margin-bottom:8px">Pistas en la web</div>
      <button class="btn ${oculto ? "danger" : ""}" id="cVis" style="width:100%">${oculto ? "🙈 Pistas ocultas en la web" : "👁 Pistas visibles en la web"}</button>
      <p class="help" style="margin:6px 0 0">${oculto ? "Los jugadores no ven el resultado. Pulsa para mostrarlo." : "Los jugadores ven el resultado en cuanto asignas las pistas. Pulsa para ocultarlo."}</p>
    </div>`;
  $("cVis").onclick = () => guard(async () => {
    const mostrar = p.mostrar_sorteo === false;
    const { error } = await cloud.sb.from("pools").update({mostrar_sorteo: mostrar}).eq("id", p.id);
    if (error) throw error;
    await reloadPool();
    // y en Telegram: el mensaje del evento se sustituye por uno con las pistas (o sin ellas, si se ocultan)
    let tg = "";
    if (p.telegram_canal && cloud.sorteado) {
      const r = await cloud.sb.rpc("telegram_republicar", {p_pool: p.id});
      tg = r.error ? (r.error.code === "PGRST202" ? " (para Telegram falta ejecutar 08_telegram.sql del proyecto de clubs)" : " (Telegram no se ha podido actualizar)") : " y en Telegram";
    }
    toast((mostrar ? "👁 Las pistas ya se ven en la web" : "🙈 Las pistas quedan ocultas en la web") + tg);
  }).then(() => window.renderCloudSorteo());
};

// Pistas publicadas con una × junto a cada nombre: el administrador quita a ese jugador y el primer reserva ocupa su sitio
function pintarPistasConX(pistas){
  const box = $("result"); if (!box || !cloud.organizer) return;
  const usados = new Set();
  const jug = n => {
    const i = (cloud.inscritos || []).find(x => !usados.has(x.id) && norm(x.nombre) === norm(n)); if (i) usados.add(i.id);
    return `<span class="jg">${esc(n)}${i ? `<button type="button" class="xj" data-xquitar="${i.id}" title="Quitar a ${esc(n)}" aria-label="Quitar a ${esc(n)}">×</button>` : ""}</span>`;
  };
  const head = state.header.trim();
  box.innerHTML = (head ? `<strong>${esc(head)}</strong>\n` : "") + pistas.filter(Boolean).map((c, ci) => `<span class="ct">🎾 PISTA ${ci + 1}</span>` +
    c.filter(pr => pr && pr.length).map((pr, k) => `👫 Pareja ${k + 1}: ${pr.map(jug).join(" + ")}`).join("\n")).join("\n");
  box.querySelectorAll("[data-xquitar]").forEach(b => b.onclick = () => quitarDePista(b.dataset.xquitar));
}
async function quitarDePista(id){
  const p = cloud.pool, i = (cloud.inscritos || []).find(x => x.id === id); if (!p || !i) return;
  const r = partir(p, cloud.inscritos);
  // quién entraría: el primero de la lista sin pista o, si no hay, el primer reserva
  const sig = r.lista.find(x => x.id !== i.id && !(cloud.resultadosNombres || []).includes(norm(x.nombre))) || r.reservas[0];
  if (!await ask(`¿Quitar a ${i.nombre} del evento?\n\n${sig ? `Su sitio en la pista lo ocupará ${sig.nombre}, que quedará pendiente de confirmar (se avisa a los administradores y en Telegram).` : "No hay reservas: su sitio en la pista quedará libre."}`, "Quitar")) return;
  guard(async () => {
    const { error } = await cloud.sb.from("inscripciones").delete().eq("id", i.id); if (error) throw error;
    await loadInscritos(); await cargarSorteoNube(p);
    toast(sig ? `${i.nombre} quitado · ${sig.nombre} ocupa su sitio` : `${i.nombre} quitado`);
  });
}
// «Asignar pistas»: el resultado que se ve es el publicado de ESTE evento (aunque lo asignara otro administrador
// u otro móvil), con «✏️ Modificar parejas» para cambiar nombres de última hora y volver a publicar
async function cargarSorteoNube(p){
  if (!cloud.sorteado) {   // sin pistas publicadas: no se enseña el resultado de otro evento
    if ($("resultWrap") && !$("resultWrap").classList.contains("hidden") && cloud.sorteoDe !== p.id) { $("resultWrap").classList.add("hidden"); store.set("lastResult", null); }
    return;
  }
  try {
    const { data, error } = await leerResultados(p.id);
    if (error || !data || !data.length || !cloud.pool || cloud.pool.id !== p.id) return;
    const pistas = [];
    data.forEach(r => { const c = pistas[r.pista - 1] ||= [[], []]; (c[r.pareja - 1] ||= []).push(r.nombre); });
    cloud.resultadosNombres = data.map(r => norm(r.nombre));
    const g = n => { const m = state.memory[norm(n)]; return m ? m.g : "H"; };
    const res = {courts: pistas.filter(Boolean).map(c => c.filter(pr => pr && pr.length).map(pr => pr.map(n => ({name: n, g: g(n)})))), fuera: []};
    showResult(res, {checks: [[true, "Pistas publicadas de este evento (para cambiar un nombre, edítalo en la lista de jugadores)"],
      [true, "Pulsa la × roja junto a un nombre para quitarlo: el primer reserva ocupa su sitio en la pista y queda pendiente de confirmar"]], exc: []});
    pintarPistasConX(pistas);
    cloud.sorteoDe = p.id;
  } catch(e) { /* sin conexión: lo guardado en el móvil */ }
}
/* ---------- pantalla ---------- */
/* ---------- navegación: login → menú → (eventos activos | crear evento) → evento ---------- */
const hoyIso = () => isoDate(new Date());
const fechaCorta = window.fechaCorta = iso => iso ? fromIso(iso).toLocaleDateString("es-ES", {day: "2-digit", month: "2-digit", year: "numeric"}) : "";
// Pestañas y barra inferior solo dentro de un evento (o sin conexión, para usar lo guardado)
window.poolSinPistas = () => !!(cloud.pool && cloud.pool.sin_pistas && cloud.vista === "evento");
window.actualizarMarco = () => {
  const dentro = (cloud.user && cloud.organizer && cloud.vista === "evento" && cloud.pool) || !cloud.sb || cloud.initError;
  const sp = poolSinPistas(), b4 = document.querySelector('#steps [data-s="4"]');
  if (b4) { b4.style.display = sp ? "none" : ""; if (b4.previousElementSibling) b4.previousElementSibling.style.display = sp ? "none" : ""; }
  if ($("next")) $("next").style.visibility = sp && state.step === 2 ? "hidden" : "";
  // en un evento sin pistas, «Jugadores» se llama «Inscritos» (en las competiciones se deja como estaba)
  const b2 = document.querySelector('#steps [data-s="2"]');
  if ($("s2")) $("s2").classList.toggle("sinpistas", sp);   // sin sexo, sin avisos de pistas, sin título ni ayuda
  [[b2 && b2.lastChild, "Inscritos"]].forEach(([el, txt]) => {
    if (!el) return;
    if (el.__orig === undefined) el.__orig = el.textContent;
    el.textContent = sp ? txt : el.__orig;
  });
  $("steps").style.display = dentro ? "" : "none";
  document.querySelector(".bar").style.display = dentro ? "" : "none";
  $("cloudTab").style.display = cloud.user && cloud.organizer ? "" : "none";
};
window.irAlMenu = () => { cloud.vista = "menu"; go(0); };
function irA(vista){ cloud.vista = vista; go(0); }
// botón «atrás» de Android en las pantallas online
window.cloudAtras = () => {
  if (state.step !== 0 || !cloud.user) return 0;
  if (cloud.vista === "lista" || cloud.vista === "mios" || cloud.vista === "crear" || cloud.vista === "crearEv" || cloud.vista === "panel" || cloud.vista === "papelera") { irA("menu"); return 1; }
  if (cloud.vista === "evento") { irA(cloud.volverA || "lista"); return 1; }
  return 0;
};
// Textos del registro de auditoría (Panel del creador)
const AUDIT_TXT = {"pool_admins.insert": "Administrador añadido a un evento", "pool_admins.delete": "Administrador quitado de un evento",
  "organizadores.insert": "Alta de administrador", "organizadores.delete": "Baja de administrador", "pools.delete": "Evento borrado",
  "superadmins.insert": "Alta de creador del sistema", "superadmins.delete": "Baja de creador del sistema",
  "telegram_canal_admins.insert": "Canal de Telegram asignado", "telegram_canal_admins.delete": "Canal de Telegram retirado",
  crear: "Alta de administrador (panel)", cambiar_password: "Cambio de contraseña", quitar: "Baja de administrador (panel)", acceso_denegado: "Intento de acceso sin permiso", sorteo_automatico: "Asignación automática de pistas", sorteo_rehecho: "Pistas asignadas de nuevo (pareja incompatible tras entrar un reserva)"};
/* ---------- Panel del creador: qué canales de Telegram ve cada administrador ---------- */
async function renderPanel(box){
  titulos("👑 Panel del creador", "Da de alta o quita administradores, cambia su contraseña y elige qué canales de Telegram ve cada uno.");
  box.innerHTML = `<button class="btn small ghost" id="pVolver" style="margin-bottom:10px">‹ Menú</button><div class="card help">Cargando…</div>`;
  $("pVolver").onclick = () => irA("menu");
  if (!cloud.creador) { box.innerHTML += `<div class="card">Solo para el creador.</div>`; return; }
  const [ra, rc, rm, rd, raud] = await Promise.all([cloud.sb.rpc("panel_admins"), cloud.sb.rpc("panel_canales"),
    Promise.resolve(cloud.sb.from("mensajes_contacto").select("id,nombre,contacto,mensaje,origen,enviado,leido,creado").order("creado", {ascending: false}).limit(60)).catch(() => ({error: true})),
    Promise.resolve(cloud.sb.rpc("dispositivos_admin")).catch(() => ({error: true})),
    Promise.resolve(cloud.sb.rpc("auditoria_reciente", {p_limite: 60})).catch(() => ({error: true}))]);
  const dispositivos = rd && !rd.error ? rd.data || [] : null;
  const auditoria = raud && !raud.error ? raud.data || [] : null;
  const mensajes = rm && !rm.error ? rm.data || [] : null;
  if (cloud.vista !== "panel") return;
  if (ra.error || rc.error) {
    const e = ra.error || rc.error;
    box.innerHTML = `<button class="btn small ghost" id="pVolver" style="margin-bottom:10px">‹ Menú</button><div class="card">${e.code === "PGRST202" ? "Falta ejecutar cambio_25_panel_creador.sql en Supabase" : esc("No se pudo cargar: " + cloudError(e))}</div>`;
    $("pVolver").onclick = () => irA("menu"); return;
  }
  const admins = ra.data || [], canales = rc.data || [];
  const fecha = t => t ? new Date(t).toLocaleDateString("es-ES", {day: "2-digit", month: "2-digit", year: "numeric"}) : "nunca";
  // canales de cada administrador: solo los que tiene (con ×) y un desplegable para añadir otro
  const suyos = a => canales.filter(c => (c.emails || []).includes(a.email));
  const tarjeta = a => {
    const tiene = suyos(a), resto = canales.filter(c => !tiene.includes(c));
    // plegado: solo el email, los eventos y el último acceso (× para quitarlo); al tocarlo, todo lo demás
    const abierto = (cloud.panelAbiertos || new Set()).has(a.email);
    return `<div class="card" data-admin="${esc(a.email)}" style="padding:10px 12px">
      <div style="display:flex;align-items:center;gap:8px">
        <div data-plegar="${esc(a.email)}" style="flex:1;min-width:0;cursor:pointer">
          <div style="font-weight:700;word-break:break-all">👤 ${esc(a.email)}</div>
          <div class="help" style="margin:2px 0 0">${a.eventos} evento(s) · última actividad: ${esc(fecha(a.ultimo_acceso))} <span style="opacity:.7">${abierto ? "▲" : "▼"}</span></div>
        </div>
        <button type="button" class="x" data-quitar="${esc(a.email)}" title="Quitar administrador" style="font-size:22px;flex:none">×</button>
      </div>
      <div ${abierto ? "" : "hidden"} style="margin-top:10px">
      <div class="row wrap" style="margin-bottom:8px"><button class="btn small ghost" data-pass="${esc(a.email)}">🔑 Cambiar contraseña</button></div>
      <div class="chips" style="margin-bottom:8px">${tiene.length ? tiene.map(c => `<span class="chip" style="display:inline-flex;align-items:center;gap:6px;border-style:solid">📣 ${esc(c.titulo)}<button type="button" class="x" data-quitarcanal="${esc(c.id)}" title="Quitar canal" style="font-size:18px;padding:0 2px">×</button></span>`).join("")
        : `<span class="help">Sin canales asignados.</span>`}</div>
      ${resto.length ? `<select data-anadircanal="1"><option value="">＋ Añadir canal…</option>${resto.map(c => `<option value="${esc(c.id)}">📣 ${esc(c.titulo)}</option>`).join("")}</select>`
        : canales.length ? "" : `<p class="help" style="margin:0">Todavía no hay canales vinculados.</p>`}
      </div>
    </div>`;
  };
  box.innerHTML = `<button class="btn small ghost" id="pVolver" style="margin-bottom:10px">‹ Menú</button>
    <button class="btn small primary" id="paAbrir" style="margin-bottom:10px">＋ Añadir administrador</button>
    <div class="card" id="paCaja" hidden><div style="font-weight:700;margin-bottom:6px">＋ Añadir administrador</div>
      <p class="help" style="margin:0 0 8px">Se crea su cuenta (ya confirmada) y entra en la Manager con este email y esta contraseña. Verá solo los eventos que cree o en los que lo pongas como administrador.</p>
      <input type="email" id="paEmail" placeholder="email@ejemplo.com" autocomplete="off" style="margin-bottom:8px">
      <input type="text" id="paPass" placeholder="Contraseña (mínimo 12 caracteres)" autocomplete="off" style="margin-bottom:8px">
      <button class="btn primary small" id="paCrear">＋ Crear administrador</button></div>
    <div style="font-weight:700;margin:4px 2px 8px">Administradores (${admins.length})</div>
    ${admins.length ? admins.map(tarjeta).join("") : `<div class="card help">No hay más administradores. Créalos aquí arriba.</div>`}
    ${dispositivos ? `<div style="font-weight:700;margin:16px 2px 8px">📱 Dispositivos con la app (${dispositivos.length})</div>
    <div class="card" style="padding:4px 12px">${dispositivos.length ? dispositivos.map((d, k) => `<div style="padding:8px 0;${k ? "border-top:1px solid var(--line)" : ""}">
        <div style="font-weight:700">📱 ${esc(d.modelo || "Móvil sin identificar")}${d.version ? ` <span class="pill" style="margin-left:4px">v${esc(d.version)}</span>` : ""}</div>
        <div class="help" style="margin:2px 0 0;word-break:break-all">👤 ${esc(d.email)}</div><div class="help" style="margin:0">🕘 Último uso: ${esc(d.ultimo ? new Date(d.ultimo).toLocaleString("es-ES", {day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit"}) : fecha(d.creado))}</div></div>`).join("")
      : `<p class="help">Todavía no hay ningún móvil con la app conectado.</p>`}
      <p class="help" style="margin:6px 0 8px">Se apunta cada móvil con la APK al entrar con un email de administrador. Los que no han abierto la app desde la versión 3.75 salen como «Móvil sin identificar» hasta que la abran.</p></div>` : ""}
    ${auditoria ? `<details class="card" style="padding:10px 12px;margin-top:16px"><summary style="font-weight:700;cursor:pointer">🛡️ Registro de auditoría (${auditoria.length})</summary>
      <p class="help" style="margin:6px 0">Quién ha dado o quitado acceso, cambiado contraseñas o borrado eventos. Se guarda 1 año.</p>
      ${auditoria.length ? auditoria.map((a, k) => `<div style="padding:6px 0;${k ? "border-top:1px solid var(--line)" : ""};font-size:13.5px">
        <div><b>${esc(AUDIT_TXT[a.accion] || a.accion)}</b>${a.objetivo ? ` · ${esc(a.objetivo)}` : ""}${a.ok === false ? ` <span class="pill" style="background:#fdecec;color:#b71c1c">denegado</span>` : ""}</div>
        <div class="help" style="margin:2px 0 0;word-break:break-all">👤 ${esc(a.quien || "—")} · ${esc(new Date(a.creado).toLocaleString("es-ES", {day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit"}))}</div></div>`).join("")
        : `<p class="help">Todavía no hay nada registrado.</p>`}</details>` : ""}
    ${mensajes ? `<div style="font-weight:700;margin:16px 2px 8px">📨 Mensajes (${mensajes.length})${mensajes.some(m => !m.leido) ? ` <span class="pill warnp">${mensajes.filter(m => !m.leido).length} sin leer</span>` : ""}</div>
    ${mensajes.length ? mensajes.map(m => { const ab = (cloud.panelAbiertos || new Set()).has("msg:" + m.id), cto = String(m.contacto || "");
      const enlace = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cto) ? `mailto:${cto}` : /^[+\d\s()-]{6,}$/.test(cto) ? `tel:${cto.replace(/[^\d+]/g, "")}` : "";
      return `<div class="card" style="padding:10px 12px${m.leido ? "" : ";border-color:#c9a227"}">
        <div style="display:flex;align-items:center;gap:8px">
          <div data-plegarmsg="${m.id}" style="flex:1;min-width:0;cursor:pointer">
            <div style="font-weight:700;word-break:break-word">${m.leido ? "" : "🆕 "}${esc(m.nombre)}</div>
            <div class="help" style="margin:2px 0 0">${esc(new Date(m.creado).toLocaleString("es-ES", {day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit"}))} <span style="opacity:.7">${ab ? "▲" : "▼"}</span></div>
          </div>
          <button type="button" class="x" data-borrarmsg="${m.id}" title="Borrar mensaje" style="font-size:22px;flex:none">×</button>
        </div>
        <div ${ab ? "" : "hidden"} style="margin-top:8px">
          <div class="help" style="margin:0 0 6px">📇 ${enlace ? `<a href="${esc(enlace)}">${esc(cto)}</a>` : esc(cto)}${m.enviado ? "" : " · ✉️ sin enviar por correo"}</div>
          <div style="white-space:pre-line;word-break:break-word">${esc(m.mensaje)}</div>
        </div></div>`; }).join("") : `<div class="card help">Todavía no hay mensajes. Llegan desde «🏆 ¿Organizas competiciones? Escríbenos», al pie de la web.</div>`}` : ""}
    <div style="font-weight:700;margin:16px 2px 8px">Canales de Telegram (${canales.length})</div>
    ${canales.length ? canales.map(c => { const ab = (cloud.panelAbiertos || new Set()).has("canal:" + c.id); return `<div class="card" style="padding:10px 12px">
        <div data-plegarcanal="${esc(c.id)}" style="font-weight:700;cursor:pointer;display:flex;justify-content:space-between;gap:8px"><span>📣 ${esc(c.titulo)}</span><span style="opacity:.6;font-weight:400">${ab ? "▲" : "▼"}</span></div>
        <div ${ab ? "" : "hidden"}>
        <div class="help" style="margin:6px 0 0">${(c.emails || []).length ? "Lo pueden usar: " + c.emails.map(esc).join(", ") : "Solo tú (y quien lo vinculó)"}</div>
        <div class="help" style="margin:4px 0 0;word-break:break-all">🔗 ${c.enlace ? esc(c.enlace) : "Sin enlace: no saldrá el botón «Seguir en Telegram» en la web"}</div>
        <button class="btn small ghost" data-enlace="${esc(c.id)}" style="margin-top:6px">🔗 ${c.enlace ? "Cambiar enlace" : "Poner enlace"}</button></div></div>`; }).join("")
      : `<div class="card help">Ninguno. Se vinculan desde un evento con «📣 Telegram».</div>`}`;
  $("pVolver").onclick = () => irA("menu");
  // plegar / desplegar cada administrador (se recuerda mientras la app está abierta)
  box.querySelectorAll("[data-plegar]").forEach(el => el.onclick = () => {
    const a = cloud.panelAbiertos ||= new Set(), e = el.dataset.plegar;
    a.has(e) ? a.delete(e) : a.add(e);
    const card = el.closest("[data-admin]"), cuerpo = card.lastElementChild;
    cuerpo.hidden = !a.has(e); el.querySelector("span").textContent = a.has(e) ? "▲" : "▼";
  });
  box.querySelectorAll("[data-plegarcanal]").forEach(el => el.onclick = () => {
    const a = cloud.panelAbiertos ||= new Set(), k = "canal:" + el.dataset.plegarcanal;
    a.has(k) ? a.delete(k) : a.add(k);
    el.nextElementSibling.hidden = !a.has(k); el.lastElementChild.textContent = a.has(k) ? "▲" : "▼";
  });
  // mensajes del formulario de la web: al abrirlos se marcan como leídos; la × los borra (con confirmación)
  box.querySelectorAll("[data-plegarmsg]").forEach(el => el.onclick = () => {
    const a = cloud.panelAbiertos ||= new Set(), id = el.dataset.plegarmsg, k = "msg:" + id;
    a.has(k) ? a.delete(k) : a.add(k);
    const card = el.closest(".card"); card.lastElementChild.hidden = !a.has(k); el.querySelector("span").textContent = a.has(k) ? "▲" : "▼";
    const m = (mensajes || []).find(x => String(x.id) === id);
    if (m && !m.leido && a.has(k)) { m.leido = true; card.style.borderColor = ""; el.firstElementChild.textContent = m.nombre;
      Promise.resolve(cloud.sb.from("mensajes_contacto").update({leido: true}).eq("id", m.id)).catch(() => {}); }
  });
  box.querySelectorAll("[data-borrarmsg]").forEach(b => b.onclick = async () => {
    const m = (mensajes || []).find(x => String(x.id) === b.dataset.borrarmsg);
    if (!m || !await ask(`¿Borrar el mensaje de ${m.nombre}?`, "Borrar")) return;
    guard(async () => { const r = await cloud.sb.from("mensajes_contacto").delete().eq("id", m.id); if (r.error) throw r.error; toast("Mensaje borrado"); renderPanel(box); });
  });
  $("paAbrir").onclick = () => { $("paCaja").hidden = false; $("paAbrir").hidden = true; $("paEmail").focus(); };
  // administradores: alta, contraseña y baja (función «admins» del servidor)
  $("paCrear").onclick = () => {
    const email = $("paEmail").value.trim().toLowerCase(), password = $("paPass").value;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast("Escribe un email válido"); $("paEmail").focus(); return; }
    if (password.length < 12) { toast("La contraseña debe tener al menos 12 caracteres"); $("paPass").focus(); return; }
    guard(async () => {
      const j = await llamarAdmins({accion: "crear", email, password});
      toast(j.cuenta_nueva ? `✅ ${email} creado: ya puede entrar con esa contraseña` : `✅ ${email} ya tenía cuenta: ahora es administrador (su contraseña no cambia)`);
      renderPanel(box);
    });
  };
  box.querySelectorAll("[data-pass]").forEach(b => b.onclick = async () => {
    const email = b.dataset.pass;
    const v = await pedirTexto(`🔑 Nueva contraseña para ${email}`, "Mínimo 12 caracteres. Díselo al administrador: la anterior deja de valer.", {si: "Cambiar"});
    if (v === null) return;
    if (v.length < 12) { toast("La contraseña debe tener al menos 12 caracteres"); return; }
    guard(async () => { await llamarAdmins({accion: "cambiar_password", email, password: v}); toast(`🔑 Contraseña de ${email} cambiada`); });
  });
  box.querySelectorAll("[data-quitar]").forEach(b => b.onclick = async () => {
    const email = b.dataset.quitar;
    if (!await ask(`¿Quitar a ${email} como administrador?\n\nDeja de poder entrar en la Manager al momento. Sus eventos no se borran: los sigues viendo tú.`, "Quitar")) return;
    guard(async () => { await llamarAdmins({accion: "quitar", email}); toast(`🗑 ${email} ya no es administrador`); renderPanel(box); });
  });
  // guardar al momento: quitar con × o añadir desde el desplegable
  const guardar = (email, ids) => guard(async () => {
    const r = await cloud.sb.rpc("asignar_canales", {p_email: email, p_canales: ids});
    if (r.error) throw r.error;
    toast(`💾 ${email}: ${ids.length ? ids.length + " canal(es)" : "sin canales"}`);
    renderPanel(box);
  });
  box.querySelectorAll("[data-enlace]").forEach(b => b.onclick = async () => {
    const c = canales.find(x => x.id === b.dataset.enlace);
    const v = await pedirTexto(`🔗 Enlace de «${c.titulo}»`, "Pega el enlace de invitación del canal (Telegram → canal → Administrar canal → Enlaces de invitación). Déjalo vacío para quitarlo.", {si: "Guardar", valor: c.enlace || ""});
    if (v === null) return;
    guard(async () => {
      const r = await cloud.sb.rpc("poner_enlace_canal", {p_canal: c.id, p_enlace: v});
      if (r.error) { toast(/ENLACE_NO_VALIDO/.test(r.error.message || "") ? "Ese enlace no es de Telegram (debe empezar por https://t.me/)" : r.error.code === "PGRST202" ? "Falta ejecutar 08_telegram.sql del proyecto de clubs en Supabase" : "No se pudo guardar: " + cloudError(r.error)); return; }
      toast("🔗 Enlace guardado"); renderPanel(box);
    });
  });
  box.querySelectorAll("[data-admin]").forEach(card => {
    const email = card.dataset.admin, actuales = () => canales.filter(c => (c.emails || []).includes(email)).map(c => c.id);
    card.querySelectorAll("[data-quitarcanal]").forEach(b => b.onclick = () => guardar(email, actuales().filter(id => id !== b.dataset.quitarcanal)));
    const sel = card.querySelector("[data-anadircanal]");
    if (sel) sel.onchange = () => { if (sel.value) guardar(email, [...actuales(), sel.value]); };
  });
}

function titulos(t, ayuda){ $("cloudTitle").textContent = t; $("cloudHelp").textContent = ayuda || ""; $("cloudHelp").style.display = ayuda ? "" : "none"; }

function renderMenu(box){
  titulos("🏠 Inicio", "");
  const activos = cloud.pools.filter(x => x.fecha >= hoyIso());
  const p = cloud.pool, seguir = p && p.fecha >= hoyIso();
  setTimeout(window.limpiarAvisosResueltos, 0);
  box.innerHTML = avisosHtml(null) + `
    <div class="menugrid">
    <button class="btn primary bigbtn ancho" id="mEventos">📋 Gestionar un evento activo<small>${activos.length ? `${activos.length} evento${activos.length === 1 ? "" : "s"} activo${activos.length === 1 ? "" : "s"}` : "No hay eventos activos"}</small></button>
    <button class="btn bigbtn" id="mCrear">＋ Crear una nueva competición<small>Pistas, parejas, nivel y asignación</small></button>
    <button class="btn bigbtn" id="mCrearEv">＋ Crear un evento<small>Sin pistas: solo un listado de inscritos</small></button>
    <button class="btn bigbtn" id="mMios">👤 Mis eventos<small>Los que has creado o administras</small></button>
    ${cloud.creador ? `<button class="btn bigbtn" id="mPanel" style="border-color:#c9a227">👑 Panel del creador<small>Administradores, mensajes y canales de Telegram</small></button>` : ""}
    <button class="btn ghost bigbtn" id="mPapelera">🗑 Papelera<small>Eventos borrados: restaurarlos si fue un error</small></button>
    <a class="btn ghost bigbtn" id="mWeb" href="${esc(window.clubWebUrl ? clubWebUrl() : WEB_URL)}" target="_blank" rel="noopener" style="text-decoration:none">🌐 Ver la web<small>Los eventos tal como los ven los jugadores</small></a>
    ${apkLinkHtml("btn ghost bigbtn")}
    ${seguir ? `<button class="btn ghost bigbtn ancho" id="mSeguir">↪ Continuar con «${esc(p.titulo)}»<small>🗓️ ${fechaCorta(p.fecha)}</small></button>` : ""}
    </div>
    <p class="help" style="text-align:center;margin-top:18px">Conectado como ${esc(cloud.user.email || "")} · <a href="#" id="cLogout">Salir</a></p>
    ${cloud.creador ? `<p class="help" style="text-align:center;margin-top:4px">👑 Modo creador: puedes gestionar todos los eventos</p>` : ""}
    ${estadoAvisosHtml()}`;
  wireAvisos();
  $("mEventos").onclick = () => irA("lista");
  $("mMios").onclick = () => irA("mios");
  $("mCrear").onclick = () => irA("crear");
  $("mCrearEv").onclick = () => irA("crearEv");
  $("mPapelera").onclick = () => irA("papelera");
  if ($("mPanel")) $("mPanel").onclick = () => irA("panel");
  if ($("mSeguir")) $("mSeguir").onclick = () => irA("evento");
  wireApk();
  $("cLogout").onclick = logout;
}

/* ---------- 🗑 Papelera: eventos borrados (los 30 últimos, 60 días) ---------- */
async function renderPapelera(box){
  titulos("🗑 Papelera", "Eventos borrados en los últimos 60 días. Al restaurar vuelven con sus apuntados, teléfonos, pistas y el mismo enlace.");
  box.innerHTML = `<button class="btn small ghost" id="ppVolver" style="margin-bottom:10px">‹ Menú</button><div class="card help">Cargando…</div>`;
  $("ppVolver").onclick = () => irA("menu");
  const r = await cloud.sb.rpc("papelera_lista");
  if (cloud.vista !== "papelera") return;
  if (r.error) { box.innerHTML += `<div class="card">${esc(r.error.code === "PGRST202" ? "La papelera aún no está activada: falta ejecutar 06_puesta_al_dia_3_27.sql del proyecto de clubs en Supabase." : "No se pudo cargar: " + cloudError(r.error))}</div>`; return; }
  // la versión CLUB filtra por el club con el que se trabaja (y pone el nombre del club si hay varios)
  const l = window.filtrarPapelera ? filtrarPapelera(r.data || []) : (r.data || []), fh = t => new Date(t).toLocaleString("es-ES", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"});
  box.innerHTML = `<button class="btn small ghost" id="ppVolver" style="margin-bottom:10px">‹ Menú</button>
    ${l.length ? l.map(e => `<div class="card">
      <div style="font-weight:700">${esc(e.titulo || "Evento")}</div>
      <div class="help" style="margin:2px 0 8px">${e.club_nombre ? `🏢 ${esc(e.club_nombre)} · ` : ""}🗓️ ${esc(fechaCorta(e.fecha))} · ${e.apuntados} apuntado(s) · borrado el ${esc(fh(e.borrado_at))}</div>
      <div class="row wrap"><button class="btn small primary" data-restaurar="${e.id}">↩ Restaurar</button><button class="btn small danger" data-vaciar="${e.id}">Borrar para siempre</button></div>
    </div>`).join("") : `<div class="card help">La papelera está vacía.</div>`}`;
  $("ppVolver").onclick = () => irA("menu");
  box.querySelectorAll("[data-restaurar]").forEach(b => b.onclick = () => guard(async () => {
    const e = l.find(x => String(x.id) === b.dataset.restaurar);
    const rr = await cloud.sb.rpc("papelera_restaurar", {p_id: e.id});
    if (rr.error) {
      const m = rr.error.message || "";
      toast(/EVENTO_DUPLICADO/.test(m) ? "Ya hay otro evento con ese nombre, ese día y a esa hora. Cámbiale la hora o el nombre a ese y vuelve a restaurar."
        : /CODIGO_EN_USO|YA_EXISTE/.test(m) ? "Ese evento ya existe (o su enlace está en uso)" : "No se pudo restaurar: " + cloudError(rr.error));
      return;
    }
    if (window.antesDeRecargarRestaurado) await antesDeRecargarRestaurado(rr.data);   // CLUB: si es de otro club, se cambia a ese
    await loadPools();
    const p = cloud.pools.find(x => x.id === rr.data);
    if (p) { await selectPool(p); cloud.vista = "evento"; }
    toast(`↩ «${e.titulo}» restaurado`);
  }));
  box.querySelectorAll("[data-vaciar]").forEach(b => b.onclick = async () => {
    const e = l.find(x => String(x.id) === b.dataset.vaciar);
    if (!await ask(`¿Borrar «${e.titulo}» para siempre?\n\nYa no se podrá restaurar.`, "Borrar para siempre")) return;
    guard(async () => { const rr = await cloud.sb.rpc("papelera_vaciar", {p_id: e.id}); if (rr.error) throw rr.error; toast("Borrado definitivamente"); });
  });
}

// «Mis eventos»: los que ha creado o administra (aunque sea el creador del sistema, que ve todos)
async function cargarPropios(){
  try { const r = await cloud.sb.rpc("mis_eventos_propios"); cloud.propios = r.error ? null : new Set((r.data || []).map(x => typeof x === "string" ? x : x.mis_eventos_propios)); }
  catch(e) { cloud.propios = null; }
}
function renderLista(box, soloMios){
  if (soloMios && cloud.propios === undefined) { box.innerHTML = `<div class="card help">Cargando…</div>`; cargarPropios().then(() => { if (cloud.vista === "mios") renderCloud(); }); return; }
  if (soloMios && cloud.propios === null) { box.innerHTML = `<button class="btn small ghost" id="lVolver" style="margin-bottom:10px">‹ Menú</button><div class="card">«Mis eventos» aún no está activado: falta ejecutar 12_comentarios_y_mis_eventos.sql del proyecto de clubs en Supabase.</div>`; $("lVolver").onclick = () => irA("menu"); return; }
  titulos(soloMios ? "👤 Mis eventos" : "📋 Eventos activos", soloMios ? "Los eventos que has creado o en los que eres administrador." : "Toca un evento para gestionarlo.");
  cloud.volverA = soloMios ? "mios" : "lista";
  const hoy = hoyIso(), base = soloMios ? cloud.pools.filter(x => cloud.propios.has(x.id)) : cloud.pools;
  const activos = base.filter(x => x.fecha >= hoy).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const pasados = base.filter(x => x.fecha < hoy);
  const fila = x => {
    const est = ESTADOS[x.estado] || ["", ""], n = (cloud.cuentas || {})[x.id] || 0;
    return `<div class="card evrow">
      <div class="info" data-open="${x.id}">
        <div class="tt">${esc(x.titulo)}</div>
        <div class="help" style="margin:2px 0 0">🗓️ ${fechaCorta(x.fecha)}${x.horario ? " · " + esc(x.horario) : ""} · ${n}/${x.max_jugadores} apuntados${x.repetir_semanal ? " · 🔁" : ""}</div>
        ${x.oculto ? `<div style="color:#d32f2f;font-weight:800;font-size:12.5px;margin-top:2px">🔒 OCULTO · no sale en la web</div>` : ""}
        ${x.aviso ? `<div style="color:${x.aviso === "standby" ? "#b45309" : "#d32f2f"};font-weight:800;font-size:12.5px;margin-top:2px">${AVISOS_EV[x.aviso]}</div>` : ""}
        <div style="margin-top:6px"><span class="pill ${est[1]}">${est[0]}</span>${x.sin_pistas ? "" : x.parejas_fijas ? ` <span class="pill">👫 Parejas fijas</span>` : x.tipo_sorteo && MODOS[x.tipo_sorteo] ? ` <span class="pill">${modoHtml(x.tipo_sorteo)}</span>` : ""}</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;flex:none">
        <button class="btn small" data-compartir="${x.id}" title="Compartir enlace" style="font-size:18px;padding:10px 12px">📤</button>
        <button class="btn danger small" data-borrar="${x.id}" title="Eliminar evento" style="font-size:18px;padding:10px 12px">🗑</button>
      </div>
    </div>`;
  };
  box.innerHTML = `<button class="btn small ghost" id="lVolver" style="margin-bottom:10px">‹ Menú</button>
    <div class="card"><div style="font-weight:700">🌐 Web de inscripción</div>
      <p class="help" style="margin:2px 0 8px;word-break:break-all">${esc(clubWebUrl())}</p>
      <div class="row wrap"><button class="btn small primary" id="lWebShare">📤 Compartir enlace</button><button class="btn small" id="lWebCopy">📋 Copiar enlace</button></div></div>
    ${activos.length ? (() => {   // competiciones y eventos (sin pistas) por separado, para no mezclarlos
      const comp = activos.filter(x => !x.sin_pistas), ev = activos.filter(x => x.sin_pistas);
      return `<div class="grupo">🏆 Competiciones (${comp.length})</div>${comp.length ? comp.map(fila).join("") : `<div class="card help">No hay competiciones activas.</div>`}
        <div class="grupo">🎉 Eventos (${ev.length})</div>${ev.length ? ev.map(fila).join("") : `<div class="card help">No hay eventos activos.</div>`}`;
    })() : `<div class="card">No hay eventos activos. <a href="#" id="lCrear">Crear uno</a></div>`}
    ${pasados.length ? `<details class="card" ${cloud.verPasados ? "open" : ""} id="lPas"><summary>Eventos pasados (${pasados.length})</summary><div style="margin-top:10px">${pasados.map(fila).join("")}</div></details>` : ""}`;
  $("lVolver").onclick = () => irA("menu");
  // enlace general: la web con todos los eventos, donde la gente se apunta
  const textoWeb = `🎾 Próximas competiciones: elige la tuya y apúntate 👉 ${clubWebUrl()}`;
  $("lWebShare").onclick = () => { if (window.Android && Android.share) Android.share(textoWeb); else if (navigator.share) navigator.share({text: textoWeb}).catch(() => {}); else copyText(textoWeb).then(ok => toast(ok ? "Enlace copiado" : WEB_URL)); };
  $("lWebCopy").onclick = () => copyText(clubWebUrl()).then(ok => toast(ok ? "Enlace copiado" : clubWebUrl()));
  if ($("lCrear")) $("lCrear").onclick = e => { e.preventDefault(); irA("crear"); };
  if ($("lPas")) $("lPas").ontoggle = () => cloud.verPasados = $("lPas").open;
  box.querySelectorAll("[data-open]").forEach(el => el.onclick = async () => {
    const x = cloud.pools.find(y => y.id === el.dataset.open);
    await guard(async () => { await selectPool(x); cloud.vista = "evento"; });
    go(0);
  });
  box.querySelectorAll("[data-compartir]").forEach(b => b.onclick = () => compartirEvento(cloud.pools.find(y => y.id === b.dataset.compartir)));
  box.querySelectorAll("[data-borrar]").forEach(b => b.onclick = async () => {
    const x = cloud.pools.find(y => y.id === b.dataset.borrar);
    if (!await ask(`¿Quieres eliminar el evento «${x.titulo}» (${fechaCorta(x.fecha)})?\n\nSe borrarán también sus apuntados y sus pistas asignadas, y desaparecerá de la web.\n\nQuedará en la 🗑 Papelera (inicio) durante 60 días, por si hay que restaurarlo.`, "Eliminar")) return;
    guard(async () => {
      const { error } = await cloud.sb.from("pools").delete().eq("id", x.id); if (error) throw error;
      if (cloud.pool && cloud.pool.id === x.id) { cloud.pool = null; store.set("cloudPool", null); }
      await loadPools(); toast("Evento eliminado");
    });
  });
}

function renderCrear(box, sinPistas){
  titulos(sinPistas ? "＋ Nuevo evento" : "＋ Nueva competición", sinPistas ? "Sin pistas: solo un listado de inscritos. Al crearlo se abre la inscripción y se publica en la web." : "Al crearlo se abre la inscripción y se publica en la web.");
  const d = isoDate(upcomingTuesday()), hf = headerToFields(state.header);
  box.innerHTML = `<button class="btn small ghost" id="crVolver" style="margin-bottom:10px">‹ Menú</button>
    <div class="card">
      <button class="btn" type="button" id="crIni" style="width:100%;text-align:left">👥 ${sinPistas ? "Inscritos iniciales" : "Jugadores iniciales"} <span id="crIniN">${cuantosIniciales(sinPistas) ? `(${cuantosIniciales(sinPistas)})` : "(vacía)"}</span></button>
      <div id="crIniBox" class="hidden" style="margin-top:8px">
      <p class="help" style="margin:4px 0 6px">Uno por línea, con o sin número delante (sin número van al siguiente hueco libre). Al crear el evento quedan apuntados en este orden; los demás se apuntan después en la web. Se guarda para el próximo evento.</p>
      <textarea id="nLista" style="min-height:140px" placeholder="1. Juan&#10;2. Ana&#10;3. Luis">${esc(getLista(sinPistas))}</textarea>
      </div>
      <div class="lbl" id="nCanalBox" style="margin-top:10px">📣 Canal de Telegram <span class="help" style="font-weight:400">(se publicarán las novedades del evento)</span>
        <div class="row" style="margin-top:4px"><select id="nCanal" style="flex:1">${canalSelectHtml()}</select><button type="button" class="btn small" id="nCanalNuevo">＋ Vincular</button></div></div>
      ${sinPistas ? poolFormHtml("n", {fecha: d, titulo: "", horario: hf.horario || "21:30-23:00", importe: "", sin_pistas: true, deporte: "custom", deporte_nombre: "Evento", icono: "🎉", max_jugadores: 30, max_reservas: 0}, "Crear evento y abrir inscripción")
        : poolFormHtml("n", {fecha: d, titulo: poolTitle(d), horario: (cloud.pool && cloud.pool.sin_pistas ? "" : hf.horario) || "21:30-23:00", importe: "6€", notas: "", max_jugadores: 20, max_reservas: 10}, "Crear y abrir inscripción")}
    </div>`;
  $("crVolver").onclick = () => irA("menu");
  prepararCanalCrear();
  $("nCanalNuevo").onclick = async () => { const id = await vincularCanal(null); if (id) { store.set("canalRecordado", id); $("nCanal").innerHTML = canalSelectHtml(id); } };
  wireCloud();
}

function renderCloud(){
  const box = $("cloudBox");
  actualizarMarco();
  if (!cloud.user || !cloud.organizer || cloud.initError || !cloud.sb) titulos("☁ Evento online", "Entra con tu usuario de organizador para gestionar los eventos.");
  if (cloud.initError) {
    box.innerHTML = `<div class="card"><b>No se ha podido conectar.</b><p class="help" style="margin:6px 0 0">${esc(cloud.initError)}</p>
      <button class="btn small" id="cRetry" style="margin-top:8px">Reintentar</button></div>`;
    $("cRetry").onclick = cloudStart; return;
  }
  if (!cloud.sb) { box.innerHTML = `<div class="card">No se ha podido cargar la conexión online.</div>`; return; }
  if (!cloud.user) { renderLogin(box); return; }
  if (!cloud.organizer) {
    box.innerHTML = `<div class="card"><p>El usuario <b>${esc(cloud.user.email || "")}</b> no está autorizado como organizador.</p>
      <p class="help">En Supabase, ejecuta la línea de <i>organizadores</i> con este email.</p>
      <button class="btn ghost" id="cLogout">Salir</button></div>`;
    $("cLogout").onclick = logout; return;
  }
  if (cloud.vista === "menu") { renderMenu(box); return; }
  if (cloud.vista === "lista") { renderLista(box); return; }
  if (cloud.vista === "mios") { renderLista(box, true); return; }
  if (cloud.vista === "crear") { renderCrear(box); return; }
  if (cloud.vista === "crearEv") { renderCrear(box, true); return; }
  if (cloud.vista === "panel") { renderPanel(box); return; }
  if (cloud.vista === "papelera") { renderPapelera(box); return; }
  if (!cloud.pool) { cloud.vista = "menu"; renderMenu(box); return; }
  titulos("📍 Evento", "");
  if (eventoBloqueado(cloud.pool)) {
    const p = cloud.pool;
    box.innerHTML = `<button class="btn small ghost" id="cVolver" style="margin-bottom:10px">‹ ${cloud.volverA === "mios" ? "Mis eventos" : "Eventos activos"}</button>
      <div class="card"><div style="font-weight:700;font-size:17px">🔒 ${esc(p.titulo)}</div>
      <p class="help" style="margin:6px 0 0">Este evento es de otro organizador y no figuras como administrador. Pídele que añada tu email en el evento.</p></div>`;
    $("cVolver").onclick = () => irA(cloud.volverA || "lista");
    return;
  }
  const p = cloud.pool, html = [`<button class="btn small ghost" id="cVolver" style="margin-bottom:10px">‹ ${cloud.volverA === "mios" ? "Mis eventos" : "Eventos activos"}</button>`, avisosHtml(p.id)];
  const ordenInscripcion = new Map(cloud.inscritos.slice().sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || ""))).map((i, k) => [i.id, k + 1]));
  if (p) {
    const max = p.max_jugadores, {lista, reservas} = partir(p, cloud.inscritos);
    // el sexo lo marca el organizador y lo guarda la agenda de la app
    const sx = i => recall(i.nombre) || "H";   // por defecto, hombre: solo hay que marcar a las chicas
    const H = lista.filter(i => sx(i) === "H").length, M = lista.filter(i => sx(i) === "M").length;
    const est = p.estado === "abierta" && lista.length >= max ? ["Inscripción solo reservas", ""] : ESTADOS[p.estado] || ["", ""];
    const sinMarcar = lista.filter(i => !sx(i));
    html.push(`<div class="card">
      <div><div style="font-weight:700;font-size:17px">${esc(p.titulo)}</div>
      ${p.fecha ? `<div style="font-weight:600;font-size:14px;margin-top:2px">🗓️ ${esc(fromIso(p.fecha).toLocaleDateString("es-ES", {day: "2-digit", month: "2-digit", year: "numeric"}))}</div>` : ""}
      <div class="help" style="margin:2px 0 0">${esc([icoEv(p) + " " + tipoEvTxt(p), p.horario, importeTxt(p.importe)].filter(Boolean).join(" · "))} · código ${esc(p.codigo)}</div>
      ${p.club || p.ubicacion ? `<div class="help" style="margin:2px 0 0">📍 ${esc(p.club || "Ubicación")}${mapsUrl(p) ? ` · <a href="${esc(mapsUrl(p))}" target="_blank" rel="noopener">🗺 Ver en el mapa</a>` : ""}</div>` : ""}
      ${p.sin_pistas ? "" : `<div class="help" style="margin:2px 0 0">${esc(formatoTxt(p))}</div>`}</div>
      ${p.aviso ? `<div class="avisoev ${p.aviso}">${AVISOS_EV[p.aviso]}<small>En la web solo se ven el nombre, la fecha, el club y este aviso</small></div>` : ""}
      ${p.encuesta_activa && p.encuesta ? `<div class="encres" id="cEncRes"><b>📊 ${esc(p.encuesta.pregunta)}</b><div class="help">Cargando resultados…</div></div>` : ""}
      <div class="stats" style="margin-top:8px">${p.repetir_semanal ? `<span class="pill">🔁 ${esc(reglaTxt(p))}</span>` : ""}${lista.length >= max ? `<span class="pill okp">🟢 Completa</span>` : ""}<span class="pill ${est[1]}">${est[0]}</span>${cloud.sorteado && p.estado !== "sorteada" ? `<span class="pill okp">🎾 Pistas asignadas</span>` : ""}
        ${p.sin_pistas ? `<span class="pill">👥 ${lista.length} inscrito${lista.length === 1 ? "" : "s"} · ${max} plazas</span>` : `<span class="pill">${lista.length} / ${max} jugadores</span>${reservas.length ? `<span class="pill">${reservas.length} en reservas</span>` : ""}
        <span class="pill h">♂ ${H}</span><span class="pill m">♀ ${M}</span>${sinMarcar.length ? `<span class="pill warnp">${sinMarcar.length} sin marcar</span>` : ""}`}</div>
      <div class="grupo">📝 Inscripción</div>
      <div class="botonera">
        ${p.estado === "abierta" ? `<button class="btn small ancho" id="cClose">🔒 Cerrar inscripción</button>`
          : p.estado === "sorteada" ? `<button class="btn small" id="cOpen">🔓 Reabrir inscripción</button><button class="btn small" id="cClose">🔒 Cerrar reservas</button>`
          : `<button class="btn small ancho" id="cOpen">🔓 Abrir inscripción</button>`}
        <button class="btn primary small ancho" id="cShare">📤 Compartir enlace</button>
      </div>
      <div class="grupo">⚙️ Evento</div>
      <div class="botonera">
        <button class="btn small ghost ancho" id="cEdit">✏️ Editar datos evento</button>
        <button class="btn small ${p.oculto ? "danger" : "ghost"}" id="cOculto" title="Oculto: no sale en la lista de la web; solo entra quien tenga el enlace">🔒 Oculto: ${p.oculto ? "ON" : "OFF"}</button>
        <button class="btn small ghost" id="cAvisoPista"${p.sin_pistas ? " hidden" : ""} title="En la web, avisa de cuántos jugadores faltan para completar la siguiente pista">⏳ Aviso pista incompleta: ${p.aviso_pista ? "ON" : "OFF"}</button>
        <button class="btn small ${p.encuesta_activa ? "encon" : "ghost"} ancho" id="cEncuesta" title="Al apuntarse en la web, cada persona elige una opción (se ve junto a su nombre)">📊 Encuesta: ${p.encuesta_activa ? "ON" : "OFF"}</button>
        <button class="btn small ${p.aviso ? "danger" : "ghost"} ancho" id="cAvisoEv" title="En la web solo se verán el nombre, la fecha, el club y el cartel">${p.aviso ? `${AVISOS_EV[p.aviso]} · cambiar` : "⚠️ Suspender / poner en stand by"}</button>
      </div>
      <div class="grupo">🔁 Repetición</div>
      <div class="botonera">
        <button class="btn small ${p.repetir_semanal ? "" : "ghost"}" id="cRepetir" title="Se cambia la regla (cada cuánto y a qué hora) en «✏️ Editar datos evento»">🔁 Repetir: ${p.repetir_semanal ? "ON" : "OFF"}</button>
        <button class="btn small ghost" id="cSemana">➕ Nueva semana</button>
        <button class="btn small ghost ancho" id="cFijos" title="Se apuntan solos cada semana cuando el evento se repite">👥 Fijos cada semana: ${(p.iniciales || []).length}</button>
      </div>
      <div class="grupo">📣 Telegram</div>
      <div class="botonera">
        <button class="btn small ghost${p.telegram_canal ? "" : " ancho"}" id="cTelegram">📣 ${p.telegram_canal ? esc(nombreCanal(p.telegram_canal) || "Canal vinculado") : "Vincular canal"}</button>
        ${p.telegram_canal ? `<button class="btn small ghost" id="cTgRepublicar">🔄 Republicar</button>` : ""}
      </div>
      <div class="botonera" style="margin-top:14px"><button class="btn small danger ancho" id="cDelPool">🗑 Borrar evento</button></div>
      ${p.notas ? `<div class="help" style="margin:8px 0 0;white-space:pre-line">${esc(p.notas)}</div>` : ""}
      <div id="cEditBox" class="hidden">${poolFormHtml("e", p, "💾 Guardar y publicar en la web")}</div>
      ${sinMarcar.length ? `<div class="help" style="margin:6px 0 0">Marca H o M de cada jugador en la pestaña «Jugadores» para poder asignar pistas. La app lo recordará para las siguientes pools.</div>` : ""}
    </div>`);
  } else {
    html.push(`<div class="card"><b>No hay ningún evento creado.</b><p class="help" style="margin:4px 0 0">Crea el primero aquí abajo.</p></div>`);
  }
  html.push(`<p class="help" style="text-align:center">Conectado como ${esc(cloud.user.email || "")} · <a href="#" id="cLogout">Salir</a></p>`);
  box.innerHTML = html.join("");
  wireCloud();
}

// Manager web (en el navegador): enlace para descargar la app de Android (solo en el menú, tras entrar), siempre la última APK publicada.
// Dentro de la propia app no sale. Si no se puede leer la versión publicada, no se muestra.
const enApk = () => !!(window.Android && Android.setItem);
const apkLinkHtml = (cls, extra = "") => enApk() ? "" : `<a class="${cls}" data-apk href="#" target="_blank" rel="noopener" style="text-decoration:none;display:none;${extra}">📲 Descargar la app<small data-apkver>Manager para Android</small></a>`;
async function wireApk(){
  const els = document.querySelectorAll("[data-apk]"); if (!els.length) return;
  try {
    const v = await (await fetch("../apk/version.json?t=" + Date.now(), {cache: "no-store"})).json();
    if (!v || !v.url) return;
    els.forEach(a => { a.href = v.url; a.style.display = ""; const s = a.querySelector("[data-apkver]"); if (s) s.textContent = `Manager para Android · v${v.versionName || ""}`; });
  } catch(e) { /* sin conexión o sin APK publicada: no se muestra */ }
}
function renderLogin(box){
  box.innerHTML = `<div class="card">
    ${cloud.expulsado ? `<div class="note warn" style="margin-bottom:10px">Tu usuario se ha abierto en otro móvil y este se ha desconectado. Si eras tú, vuelve a entrar: el otro móvil quedará desconectado.</div>` : ""}
    <div style="font-weight:700;margin-bottom:4px">Entrar como organizador</div>
    <p class="help">Usa el email y la contraseña del usuario que creaste en Supabase. Solo hay que hacerlo una vez: la sesión queda guardada en el móvil.</p>
    <div style="display:grid;gap:8px">
      <input type="email" id="cEmail" placeholder="Email" autocomplete="username">
      <div style="position:relative">
        <input type="password" id="cPass" placeholder="Contraseña" autocomplete="current-password" style="padding-right:48px">
        <button type="button" id="cVer" title="Mostrar contraseña" aria-label="Mostrar contraseña"
          style="position:absolute;right:4px;top:50%;transform:translateY(-50%);border:0;background:transparent;font-size:20px;padding:6px 10px;cursor:pointer;color:var(--muted)">👁</button>
      </div>
      <button class="btn primary" id="cLogin">Entrar</button>
    </div></div>`;
  const go_ = async () => {
    const email = $("cEmail").value.trim(), password = $("cPass").value;
    if (!email || !password) { toast("Escribe email y contraseña"); return; }
    $("cLogin").disabled = true; $("cLogin").textContent = "Entrando…";
    try {
      const { data, error } = await cloud.sb.auth.signInWithPassword({email, password});
      if (error) throw error;
      await reclamarSesion();                                   // este móvil pasa a ser el único activo
      // y se cierran las sesiones de otros móviles (salvo al creador del sistema, que no tiene límite de dispositivos)
      if (String(email).toLowerCase() !== "vgonzalom@gmail.com") { try { await cloud.sb.auth.signOut({scope: "others"}); } catch(e) {} }
      cloud.expulsado = false; cloud.vista = "menu";
      await setUser(data.user); renderCloud();
    } catch(e) { toast(cloudError(e)); $("cLogin").disabled = false; $("cLogin").textContent = "Entrar"; }
  };
  $("cLogin").onclick = go_;
  // ojo: ver u ocultar la contraseña mientras se escribe
  $("cVer").onclick = () => {
    const i = $("cPass"), ver = i.type === "password";
    i.type = ver ? "text" : "password"; $("cVer").textContent = ver ? "🙈" : "👁";
    $("cVer").title = ver ? "Ocultar contraseña" : "Mostrar contraseña"; i.focus();
  };
  $("cPass").onkeydown = e => { if (e.key === "Enter") go_(); };
}

async function logout(e){
  if (e) e.preventDefault();
  if (cloud.channel) { cloud.sb.removeChannel(cloud.channel); cloud.channel = null; }
  if (cloud.chConteos) { cloud.sb.removeChannel(cloud.chConteos); cloud.chConteos = null; }
  await olvidarDispositivo();
  await cloud.sb.auth.signOut();
  cloud.user = null; cloud.organizer = false; cloud.pool = null; cloud.pools = []; cloud.inscritos = []; cloud.vista = "menu";
  renderCloud();
}

async function guard(fn){
  if (cloud.busy) return; cloud.busy = true;
  try { if (await sigoActivo()) { await fn(); marcarActividad(); } } catch(e) { toast(cloudError(e)); }
  cloud.busy = false;
  try { if (await colocarSinPuesto()) await loadInscritos(); } catch(e) {}   // Mixing manual: los que hayan entrado sin puesto
  if (state.step === 0) renderCloud();
}

function compartirEvento(p){
  if (!p) return;
  const t = shareText(p);
  if (window.Android && Android.share) Android.share(t); else copyText(t).then(ok => toast(ok ? "Enlace copiado" : t));
}
function shareText(p){
  const h = poolToHeader(p).split(String.fromCharCode(10));
  const L = [h[0], p.fecha ? `🗓️ ${fechaCorta(p.fecha)}` : null, ...h.slice(1)].filter(Boolean);
  L.push("", `🎾 Apúntate aquí 👉 ${poolUrl(p)}`, "👆 Pulsa el enlace para apuntarte o borrarte");
  return L.join("\n");
}

function wireCloud(){
  const p = cloud.pool;
  const on = (id, f) => { const el = $(id); if (el) el.onclick = f; };
  wireAvisos();
  on("cLogout", logout);
  on("cVolver", () => irA(cloud.volverA || "lista"));
  on("cShare", () => compartirEvento(p));
  on("cClose", () => guard(async () => { const { error } = await cloud.sb.from("pools").update({estado: "cerrada"}).eq("id", p.id); if (error) throw error; await reloadPool(); toast("Inscripción cerrada"); }));
  on("cOpen", async () => {
    // con el sorteo hecho, reabrir permite que alguien se borre (o se apunte); el sorteo publicado se queda como está
    if (p.estado === "sorteada" && !await ask("Se reabre la inscripción: los jugadores podrán borrarse y apuntarse otra vez (también como reservas) desde la web.\n\nLas pistas publicadas se mantienen tal cual. Si hay cambios, vuelve a asignar pistas o usa «Modificar parejas» y se publicará de nuevo.", "Reabrir")) return;
    guard(async () => { const { error } = await cloud.sb.from("pools").update({estado: "abierta"}).eq("id", p.id); if (error) throw error; await reloadPool(); toast("Inscripción abierta"); });
  });
  on("cDelPool", async () => {
    if (!await ask(`¿Quieres eliminar el evento «${p.titulo}»?\n\nSe borrarán también sus apuntados y sus pistas asignadas, y desaparecerá de la web.\n\nQuedará en la 🗑 Papelera (inicio) durante 60 días, por si hay que restaurarlo.`, "Eliminar")) return;
    guard(async () => { const { error } = await cloud.sb.from("pools").delete().eq("id", p.id); if (error) throw error; store.set("cloudPool", null); cloud.pool = null; await loadPools(); cloud.vista = "lista"; toast("Evento eliminado"); });
  });
  document.querySelectorAll("#cloudBox [data-sx]").forEach(g => g.querySelectorAll("input").forEach(inp => inp.onchange = () => {
    remember(g.dataset.sx, inp.value); save(); renderCloud();
  }));
  document.querySelectorAll("#cloudBox [data-pick]").forEach(el => el.onclick = () => guard(async () => { await selectPool(cloud.pools.find(x => x.id === el.dataset.pick)); }));
  wirePoolForm("n"); wirePoolForm("e"); wireAdmins("n"); wireAdmins("e");
  on("cTelegram", () => elegirCanal(p));
  // Borra del canal los mensajes de este evento y publica uno nuevo: las pistas asignadas si ya están, o la lista
  on("cTgRepublicar", async () => {
    const que = cloud.sorteado && p.mostrar_sorteo !== false ? "las pistas asignadas" : "la lista actual de jugadores";
    if (!await ask(`🔄 ¿Republicar «${p.titulo}» en Telegram?\n\nSe borran del canal los mensajes de este evento y se publica uno nuevo con ${que}.`, "Republicar")) return;
    guard(async () => {
      const r = await cloud.sb.rpc("telegram_republicar", {p_pool: p.id});
      if (r.error) throw new Error(r.error.code === "PGRST202" ? "Falta ejecutar 08_telegram.sql del proyecto de clubs en Supabase" : /SIN_CANAL/.test(r.error.message || "") ? "Este evento no tiene canal de Telegram" : /EVENTO_OCULTO/.test(r.error.message || "") ? "El evento está oculto: no se publica en Telegram. Quítale el modo oculto para publicarlo" : cloudError(r.error));
      toast("🔄 Enviado: en unos segundos se actualiza el canal");
    });
  });
  on("cSemana", () => nuevaSemana(p));
  on("cEncuesta", () => editarEncuesta(p));
  if ($("cEncRes")) pintarResultadosEncuesta(p);
  on("cAvisoEv", async () => {
    const v = await elegirAvisoEv(p.aviso || null); if (v === undefined || v === (p.aviso || null)) return;
    guard(async () => {
      const r = await cloud.sb.from("pools").update({aviso: v}).eq("id", p.id);
      if (r.error) throw new Error(/aviso/.test(r.error.message || "") ? "Falta ejecutar cambio_54_aviso_suspendido.sql en Supabase" : cloudError(r.error));
      await reloadPool(); cloud.pools = cloud.pools.map(x => x.id === p.id ? cloud.pool : x);
      toast(v ? `${AVISOS_EV[v]}: en la web ya sale el aviso` : "Aviso quitado: el evento vuelve a verse con normalidad");
    });
  });
  on("cAvisoPista", () => guard(async () => {
    const v = !p.aviso_pista;
    const r = await cloud.sb.from("pools").update({aviso_pista: v}).eq("id", p.id);
    if (r.error) throw new Error(/aviso_pista/.test(r.error.message || "") ? "Falta ejecutar 06_puesta_al_dia_3_27.sql del proyecto de clubs en Supabase" : cloudError(r.error));
    await reloadPool();
    toast(v ? "⏳ La web avisará de los jugadores que faltan para completar pista" : "La web ya no muestra el aviso de pista incompleta");
  }));
  // interruptores del evento que se guardan al momento
  const interruptor = (id, col, si, no) => on(id, () => guard(async () => {
    const v = !p[col];
    const r = await cloud.sb.from("pools").update({[col]: v}).eq("id", p.id);
    if (r.error) throw new Error(new RegExp(col).test(r.error.message || "") ? "Falta ejecutar 07_puesta_al_dia_3_28.sql del proyecto de clubs en Supabase" : cloudError(r.error));
    await reloadPool(); cloud.pools = cloud.pools.map(x => x.id === p.id ? cloud.pool : x); recordarOcultos();
    toast(v ? si : no);
  }));
  interruptor("cOculto", "oculto", "🔒 Evento oculto: ya no sale en la lista de la web ni en Telegram. Solo entra quien tenga el enlace", "El evento vuelve a salir en la lista de la web (y en Telegram, si tiene canal)");
  interruptor("cRepetir", "repetir_semanal", "🔁 Se repetirá: el día siguiente al evento se crea solo el próximo (la regla, en «✏️ Editar datos evento»)", "Ya no se repetirá");
  on("cFijos", () => editarFijos(p));
  on("cEdit", () => { $("cEditBox").classList.toggle("hidden"); if (!$("cEditBox").classList.contains("hidden")) cargarAdminsForm("e", p); });
  on("nSave", () => ubicacionValida("n") && plazasValidas("n") && tipoValido("n") && encuestaValida("n") && guard(async () => {
    const row = readPoolForm("n");
    if (!row.fecha || !row.titulo) { toast("Pon fecha y título"); return; }
    const {nombres, numeros, telefonos} = parseNombres($("nLista").value);
    store.set(claveIniciales($("nSinPistas") && $("nSinPistas").value === "1"), $("nLista").value);   // se recuerda para los siguientes (de su mismo tipo)
    const data = await savePool(row);
    await guardarAdmins(data, "n", true);
    const canal = $("nCanal") ? $("nCanal").value : "";
    cloud.pools.unshift(data); recordarOcultos(); await selectPool(data); cloud.vista = "evento";
    state.header = poolToHeader(data); save();
    const n = nombres.length ? await apuntarFijos(data, nombres, numeros) : 0;
    if (n) await guardarFijos(data, nombres);   // los fijos de cada semana (si se repite el evento)
    if (n && telefonos.some(Boolean)) await ponerTelefonos(data, nombres, telefonos);
    if (canal) { const rc = await cloud.sb.rpc("poner_canal", {p_pool: data.id, p_canal: canal}); if (!rc.error) { store.set("canalRecordado", canal); await reloadPool(); } }
    avisoGuardado(data, n ? `Evento creado con ${n} jugador(es) ya inscritos. Comparte el enlace en el grupo` : "Evento creado. Comparte el enlace en el grupo");
  }));
  // lo escrito en los cuadros se guarda al momento (no se pierde si la pantalla se refresca)
  if ($("nLista")) $("nLista").oninput = () => {
    const sp = !!($("nSinPistas") && $("nSinPistas").value === "1");
    store.set(claveIniciales(sp), $("nLista").value);
    const n = cuantosIniciales(sp); if ($("crIniN")) $("crIniN").textContent = n ? `(${n})` : "(vacía)";
  };
  on("crIni", () => $("crIniBox").classList.toggle("hidden"));
  on("eSave", async () => {
    if (!ubicacionValida("e") || !plazasValidas("e") || !tipoValido("e") || !encuestaValida("e")) return;
    const en = encuestaDeForm("e");
    if (en && p.encuesta && en.encuesta && encuestaPierdeVotos(p.encuesta, en.encuesta)
        && !await ask("Has cambiado la pregunta o una opción que ya había en la encuesta.\n\nLos votos que ya había se pondrán a cero. (Añadir opciones nuevas no borra los votos.)", "Guardar")) return;
    const convierte = !!p.sin_pistas && $("eSinPistas") && $("eSinPistas").value === "0";
    if (convierte) {
      const r0 = readPoolForm("e"), n = (cloud.inscritos || []).length, sobran = Math.max(0, n - r0.max_jugadores);
      if (!await ask(`🎾 ¿Convertir «${p.titulo}» en competición?\n\n${r0.max_jugadores / 4} pistas (${r0.max_jugadores} plazas) y ${r0.max_reservas} ${r0.parejas_fijas ? "plazas de reserva" : "reservas"}. Los ${n} inscritos se mantienen${sobran ? `: los ${sobran} últimos pasan a reservas` : ""}.\n\nEl título, la fecha y el horario no cambian.`, "Convertir")) return;
    }
    guard(async () => {
    const row = readPoolForm("e");
    if (!row.fecha || !row.titulo) { toast("Pon fecha y título"); return; }
    if (convierte) row.sorteo_auto_hecho = null;
    const data = await savePool(row, p.id);
    if (convierte) {
      await guardarAdmins(data, "e", false);
      cloud.pool = data; cloud.pools = cloud.pools.map(x => x.id === data.id ? data : x);
      state.header = poolToHeader(data); save();
      await selectPool(data); cloud.vista = "evento"; if (window.renderCloud) renderCloud();
      toast("🎾 Convertido en competición");
      return;
    }
    await guardarAdmins(data, "e", false);
    cloud.pool = data; cloud.pools = cloud.pools.map(x => x.id === data.id ? data : x); recordarOcultos();
    state.header = poolToHeader(data); save();
    avisoGuardado(data, "☁ Evento actualizado en la web");
    });
  });
}

window.telefonoDe = id => (cloud.telefonos || {})[id] || "";
// comentario que dejó el jugador al apuntarse (solo lo ven los administradores del evento)
window.comentarioDe = id => (cloud.comentarios || {})[id] || "";
// lo que ha votado cada inscrito en la encuesta (se ve junto a su nombre)
window.votoDe = id => { const p = cloud.pool, k = (cloud.votos || {})[id]; return p && p.encuesta_activa && p.encuesta && k != null ? p.encuesta.opciones[k] || "" : ""; };
window.comentarioPendiente = id => !!comentarioDe(id) && (cloud.comentRevisado || {})[id] === false;
window.verComentario = async (id, nombre) => {
  if (!comentarioPendiente(id)) { avisar(`💬 ${nombre}:\n\n${comentarioDe(id)}`); return; }
  if (!await ask(`💬 ${nombre}:\n\n${comentarioDe(id)}`, "✅ Marcar como revisado", null, "Cerrar")) return;
  guard(async () => {
    const r = await cloud.sb.rpc("marcar_comentario_revisado", {p_id: id});
    if (r.error) throw new Error(r.error.code === "PGRST202" ? "Falta ejecutar cambio_61_comentario_revisado.sql en Supabase" : cloudError(r.error));
    (cloud.comentRevisado ||= {})[id] = true;
    toast("✅ Mensaje revisado");
    if (state.step === 2) renderPlayers(); else if (state.step === 0) renderCloud();
  });
};
// Editar nombre y teléfono de un apuntado (el teléfono va con la inscripción; el sexo recordado pasa al nombre nuevo)
window.editarJugador = (id, nombre) => new Promise(res => {
  const tel = telefonoDe(id), m = document.createElement("div"); m.className = "modal";
  const ev = !!(cloud.pool && cloud.pool.sin_pistas), com0 = comentarioDe(id), voto0 = (cloud.votos || {})[id] ?? null;
  m.innerHTML = `<div class="box" style="max-height:88vh;overflow:auto"><p style="margin:0 0 10px;font-weight:700">✏️ ${ev ? "Editar inscrito" : "Editar jugador"}</p>
    <label class="lbl">Nombre<input type="text" id="ejNombre" maxlength="40" value="${esc(nombre)}"></label>
    <label class="lbl" style="margin-top:8px">Teléfono <span class="help" style="font-weight:400">(solo lo ven los administradores; vacío para quitarlo)</span><input type="tel" id="ejTel" maxlength="20" value="${esc(tel)}" inputmode="tel"></label>
    ${ev ? `<label class="lbl" style="margin-top:8px">Comentario <span class="help" style="font-weight:400">(vacío para quitarlo)</span><textarea id="ejCom" maxlength="300" rows="2" style="min-height:56px">${esc(com0)}</textarea></label>
      ${opcionesEncuestaHtml(cloud.pool, "ejEnc", voto0)}` : ""}
    <div class="row" style="margin-top:14px;gap:8px"><button class="btn ghost" id="ejNo" style="flex:1">Cancelar</button><button class="btn primary" id="ejSi" style="flex:1">Guardar</button></div></div>`;
  document.body.appendChild(m);
  const cerrar = v => { m.remove(); res(v); };
  m.querySelector("#ejNo").onclick = () => cerrar(false);
  m.querySelector("#ejSi").onclick = () => guard(async () => {
    const nuevo = m.querySelector("#ejNombre").value.replace(/\s+/g, " ").trim(), t = m.querySelector("#ejTel").value.trim(), p = cloud.pool;
    if (!nuevo) { toast("Escribe el nombre"); return; }
    if (nuevo !== nombre) {
      if (cloud.inscritos.some(i => i.id !== id && norm(i.nombre) === norm(nuevo))) { toast(`«${nuevo}» ya está apuntado en este evento`); return; }
      const r = await cloud.sb.from("inscripciones").update({nombre: nuevo}).eq("id", id);
      if (r.error) throw r.error;
      if (cloud.sorteado) await cloud.sb.from("resultados").update({nombre: nuevo}).eq("pool_id", p.id).eq("nombre", nombre);   // también en las pistas publicadas
      const g = recall(nombre); if (g && !recall(nuevo)) remember(nuevo, g);   // el sexo recordado pasa al nombre nuevo
    }
    if (t !== tel) {
      const r = await cloud.sb.rpc("poner_telefono", {p_id: id, p_tel: t});
      if (r.error) throw new Error(r.error.code === "PGRST202" ? "Falta ejecutar cambio_27_telefono_desde_manager.sql en Supabase" : cloudError(r.error));
    }
    if (ev) {   // evento: comentario y voto
      const com = m.querySelector("#ejCom").value.trim();
      if (com !== com0) { const r = await cloud.sb.rpc("admin_comentar", {p_id: id, p_texto: com}); if (r.error) throw new Error(cloudError(r.error)); }
      const sel = m.querySelector('input[name="ejEnc"]:checked'), voto = sel ? (sel.value === "" ? null : +sel.value) : voto0;
      if (voto !== voto0) { const r = await cloud.sb.rpc("admin_votar", {p_id: id, p_opcion: voto}); if (r.error) throw new Error(cloudError(r.error)); }
    }
    await loadInscritos();
    if (nuevo !== nombre && cloud.sorteado) await cargarSorteoNube(p);   // las pistas asignadas muestran ya el nombre nuevo
    toast(nuevo !== nombre ? `✏️ ${nombre} → ${nuevo}` : "✏️ Guardado");
    cerrar(true);
    if (state.step === 2) renderPlayers();
  });
  setTimeout(() => m.querySelector("#ejNombre").focus(), 50);
});
window.editarTelefono = async (id, nombre) => {
  const actual = telefonoDe(id);
  const t = await pedirTexto(`📞 Teléfono de ${nombre}`, "Solo lo verán los administradores del evento. Déjalo vacío para quitarlo.", {si: "Guardar", valor: actual, tipo: "tel"});
  if (t === null) return;
  const r = await cloud.sb.rpc("poner_telefono", {p_id: id, p_tel: t});
  if (r.error) { toast(r.error.code === "PGRST202" ? "Falta ejecutar cambio_27_telefono_desde_manager.sql en Supabase" : "No se pudo guardar: " + cloudError(r.error)); return; }
  await loadInscritos(); toast(t.replace(/[^\d+]/g, "").length >= 6 ? `📞 Teléfono de ${nombre} guardado` : `Teléfono de ${nombre} quitado`);
};

/* ---------- avisos: reservas que han subido a la lista (los detecta la app Android, también con la app cerrada) ---------- */
function estadoAvisosHtml(){
  let e = null; try { e = window.Android && Android.estadoAvisos ? JSON.parse(Android.estadoAvisos() || "null") : null; } catch(x) { }
  if (!e) return "";
  const h = new Date(e.t).toLocaleString("es-ES", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"});
  return `<p class="help" style="text-align:center;font-size:11px;margin-top:4px">🔔 Avisos de reservas · última revisión ${esc(h)} · ${/^ok/.test(e.r) ? "✓" : "⚠ " + esc(e.r)}</p>`;
}
const getAvisos = () => { const a = store.get("avisos", []); return Array.isArray(a) ? a : []; };
const getAvisados = () => { const l = store.get("avisados", []); return new Set(Array.isArray(l) ? l : []); };
function avisosVigentes(poolId){
  const p = cloud.pool, l = getAvisos().filter(a => !poolId || a.pool === poolId);
  if (p && (!poolId || poolId === p.id)) {
    // los confirmados ya no necesitan aviso; los que la base de datos marca como «subió» y no están, se añaden
    const conf = new Set(cloud.inscritos.filter(i => i.confirmado).map(i => i.id)), ya = new Set(l.map(a => a.id));
    const sigue = new Set(cloud.inscritos.map(i => i.id));
    for (let k = l.length - 1; k >= 0; k--) if (l[k].pool === p.id && (conf.has(l[k].id) || !sigue.has(l[k].id))) l.splice(k, 1);
    cloud.inscritos.filter(i => i.subio && !i.confirmado && !ya.has(i.id)).forEach(i => l.push({pool: p.id, titulo: p.titulo, id: i.id, nombre: i.nombre, t: Date.now()}));
    // se quitan de la memoria los avisos ya resueltos de este evento
    const guardados = getAvisos(), limpios = guardados.filter(a => !(a.pool === p.id && (conf.has(a.id) || !sigue.has(a.id))));
    if (limpios.length !== guardados.length) store.set("avisos", limpios);
  }
  return l;
}
// Telegram: ventana de compartir con el mensaje ya escrito (se elige al jugador como destinatario)
function tgCompartir(msg, pool){
  const url = pool && pool.codigo ? poolUrl(pool) : WEB_URL;
  const texto = msg.split("\n").filter(l => !l.includes(url)).join("\n").trim();   // el enlace ya va aparte
  return "https://t.me/share/url?url=" + encodeURIComponent(url) + "&text=" + encodeURIComponent(texto);
}
// Avisos descartados con la × (no vuelven a salir aunque la base de datos siga marcando «subió»)
const getDescartados = () => { const l = store.get("avisosDescartados", []); return new Set(Array.isArray(l) ? l : []); };
function avisosHtml(poolId){
  const desc = getDescartados(), l = avisosVigentes(poolId).filter(a => !desc.has(a.id)), avisados = getAvisados();
  if (!l.length) return "";
  return `<div class="card avisos">${l.map(a => {
    const delEvento = a.pool === (cloud.pool && cloud.pool.id), tel = delEvento ? telefonoDe(a.id) : "";
    const pool = (cloud.pools || []).find(x => x.id === a.pool) || cloud.pool || null;
    const msg = typeof rellenar === "function" && typeof plantilla === "function" ? rellenar(plantilla("subida"), a.nombre, pool) : "";
    const n = tel && typeof numeroInternacional === "function" ? numeroInternacional(tel) : "";
    const contacto = tel
      ? `<div class="avbtns">
           <a class="btn small" href="tel:+${esc(n)}">📞 ${esc(tel)}</a>
           <a class="btn small" href="https://wa.me/${esc(n)}?text=${encodeURIComponent(msg)}" data-wa="1">💬 WhatsApp</a>
           <a class="btn small" href="${esc(tgCompartir(msg, pool))}" data-wa="1">✈️ Telegram</a>
           <a class="tel" href="#" data-tel="${esc(tel)}" data-nombre="${esc(a.nombre)}" data-tipo="subida" data-pool="${esc(a.pool)}" data-id="${esc(a.id)}" style="align-self:center;font-size:12px">✏️ mensaje / más</a>
         </div>`
      : delEvento ? `<p class="avsin">⚠️ No hay teléfono de contacto para avisarle.</p>`
      : `<p class="avsin">Abre el evento para ver si dejó teléfono.</p>`;
    return `<div class="aviso">
      <div class="txt">⬆️ <b>${esc(a.nombre)}</b> ha pasado de reservas a la lista${poolId ? "" : ` de «${esc(a.titulo)}»`}. Avísale para confirmar que sabe que juega.</div>
      ${contacto}
      <div class="avbtns">
        ${avisados.has(a.id) ? `<span class="avok">📣 Avisado · esperando confirmación</span>` : `<button class="btn small" data-avisar="${esc(a.id)}">📣 Avisado</button>`}
        <button class="btn small primary" data-confirmar="${esc(a.id)}" data-pool="${esc(a.pool)}">✓ Confirmado</button>
        <button class="btn small ghost" data-avisado="${esc(a.id)}" title="Quitar aviso">✕ Quitar</button>
      </div></div>`; }).join("")}</div>`;
}
// Reserva que ha subido: etiqueta «Subió de reservas» y botón para marcarlo como confirmado (se guarda en la base de datos)
const subidos = () => { const l = store.get("subidos", []); return new Set(Array.isArray(l) ? l : []); };
window.estadoSubida = id => { const i = cloud.inscritos.find(x => x.id === id) || {}; return {subio: !!i.subio || subidos().has(id), conf: !!i.confirmado, avisado: getAvisados().has(id)}; };
window.confirmarReserva = (id, valor, poolId) => guard(async () => {
  const { error } = await cloud.sb.from("inscripciones").update({confirmado: valor}).eq("id", id);
  if (error) { toast(/confirmado/i.test(error.message || "") ? "Falta ejecutar cambio_16_confirmado.sql en Supabase" : "No se pudo guardar: " + cloudError(error)); return; }
  if (valor) store.set("avisos", getAvisos().filter(a => a.id !== id));
  if (!poolId || (cloud.pool && poolId === cloud.pool.id)) await loadInscritos();
  toast(valor ? "✓ Marcado como confirmado" : "Confirmación quitada");
  window.avisosActualizados();
});
// Avisos de otros eventos (pantalla de Inicio): se pregunta a la base de datos si el reserva ya ha confirmado
// en la web (o se ha borrado); si es así, el aviso desaparece. Como mucho una vez cada 30 s.
let ultimaLimpiezaAvisos = 0;
window.limpiarAvisosResueltos = async () => {
  if (!cloud.sb || Date.now() - ultimaLimpiezaAvisos < 30000) return;
  const ids = [...new Set(getAvisos().map(a => a.id).filter(Boolean))];
  if (!ids.length) return;
  ultimaLimpiezaAvisos = Date.now();
  try {
    const { data, error } = await cloud.sb.from("inscripciones").select("id,confirmado").in("id", ids.slice(-100));
    if (error || !Array.isArray(data)) return;
    const pendientes = new Set(data.filter(i => !i.confirmado).map(i => i.id)), mirados = new Set(ids.slice(-100));
    const antes = getAvisos(), quedan = antes.filter(a => !mirados.has(a.id) || pendientes.has(a.id));
    if (quedan.length === antes.length) return;
    store.set("avisos", quedan);
    if (window.Android && Android.revisarAvisos) Android.revisarAvisos();   // quita también las notificaciones
    else window.avisosActualizados();
  } catch(e) { }
};
function wireAvisos(){
  document.querySelectorAll("[data-confirmar]").forEach(b => b.onclick = () => confirmarReserva(b.dataset.confirmar, true, b.dataset.pool));
  document.querySelectorAll("[data-avisar]").forEach(b => b.onclick = () => {
    const s = getAvisados(); s.add(b.dataset.avisar); store.set("avisados", [...s].slice(-300));
    toast("📣 Marcado como avisado: el aviso se quitará cuando confirme en la web"); window.avisosActualizados();
  });
  document.querySelectorAll("[data-avisado]").forEach(b => b.onclick = () => {
    const d = getDescartados(); d.add(b.dataset.avisado); store.set("avisosDescartados", [...d].slice(-300));
    store.set("avisos", getAvisos().filter(a => a.id !== b.dataset.avisado));
    window.avisosActualizados();
  });
  // en la Manager web, WhatsApp se abre en otra pestaña
  document.querySelectorAll(".avisos [data-wa]").forEach(b => b.onclick = e => { if (!window.Android) { e.preventDefault(); window.open(b.href, "_blank", "noopener"); } });
}
window.avisosActualizados = () => {
  if (state.step === 0 && window.renderCloud) renderCloud();
  if (state.step === 2) renderPlayers();
};
// Quitar a un apuntado del evento (botón × de la pestaña Jugadores)
window.quitarInscrito = async id => {
  const i = cloud.inscritos.find(x => x.id === id); if (!i || !cloud.organizer) return;
  if (!await ask(`¿Quitar a ${i.nombre} del evento?`, "Quitar")) return;
  guard(async () => {
    const { error } = await cloud.sb.from("inscripciones").delete().eq("id", i.id); if (error) throw error;
    await loadInscritos(); if (cloud.sorteado) await cargarSorteoNube(cloud.pool); toast(`${i.nombre} quitado`);
    // parejas fijas: si su pareja se ha quedado vacía, las de debajo suben un puesto
    if (porPuestos(cloud.pool) && !cloud.sorteado && i.posicion != null && i.posicion < cloud.pool.max_jugadores) await cerrarParejaVacia((i.posicion >> 1) + 1);
  });
};
// Parejas fijas: cierra el hueco de «n» puestos que empieza en «desde» (si está vacío): los de debajo suben n puestos
async function cerrarHuecoVacio(desde, n){
  const p = cloud.pool; if (!porPuestos(p)) return false;
  if (cloud.inscritos.some(i => i.posicion != null && i.posicion >= desde && i.posicion < desde + n)) return false;
  const mover = cloud.inscritos.filter(i => i.posicion != null && i.posicion >= desde + n && i.posicion < p.max_jugadores).sort((a, b) => a.posicion - b.posicion);
  if (!mover.length) return false;
  // Mixing manual: se mandan también los de arriba (quietos); a los que no se mandan (reservas) se les quita el puesto
  const quietos = p.parejas_fijas ? [] : cloud.inscritos.filter(i => i.posicion != null && i.posicion < desde);
  const r = await cloud.sb.rpc("reordenar_parejas", {p_pool: p.id, p_ids: quietos.concat(mover).map(i => i.id), p_pos: quietos.map(i => i.posicion).concat(mover.map(i => i.posicion - n))});
  if (r.error) throw new Error(r.error.code === "PGRST202" ? "Falta ejecutar cambio_37_reordenar_parejas.sql en Supabase" : cloudError(r.error));
  await loadInscritos();
  return true;
}
// la pareja k se ha quedado vacía: las de debajo suben (P6 pasa a ser P5…)
async function cerrarParejaVacia(k){
  const ok = await cerrarHuecoVacio(2 * (k - 1), 2);
  if (ok) toast(`P${k} quitada: las parejas de debajo suben un puesto`);
  return ok;
}
// Eliminar la pareja k entera (los dos jugadores); las de debajo suben un puesto
window.quitarPareja = async k => {
  const p = cloud.pool; if (!p || !cloud.organizer) return;
  const base = 2 * (k - 1), l = cloud.inscritos.filter(i => i.posicion === base || i.posicion === base + 1);
  if (!l.length) {   // pareja vacía: suben las de debajo; si debajo no hay nadie, se quita la última pista
    if (cloud.inscritos.some(i => i.posicion != null && i.posicion >= base + 2 && i.posicion < p.max_jugadores)) cerrarHueco(base, 2); else quitarPistaVacia(k);
    return; }
  if (!await ask(`🗑 ¿Eliminar la pareja P${k} (${l.map(i => i.nombre).join(" y ")})?\n\nSe quitan del evento y las parejas de debajo suben un puesto.`, "Eliminar")) return;
  guard(async () => {
    const { error } = await cloud.sb.from("inscripciones").delete().in("id", l.map(i => i.id)); if (error) throw error;
    await loadInscritos(); await cerrarParejaVacia(k);
    toast(`🗑 Pareja P${k} eliminada (${l.map(i => i.nombre).join(" y ")})`);
  });
};
// Parejas vacías del final = plazas libres del evento. Se quita la última pista entera (4 plazas) si está vacía;
// con parejas fijas, las reservas bajan 4 puestos para seguir justo detrás de la lista.
window.quitarPistaVacia = async k => {
  const p = cloud.pool; if (!p || !cloud.organizer) return;
  const max = p.max_jugadores, pistas = Math.floor(max / 4);
  const enLista = cloud.inscritos.filter(i => i.posicion != null && i.posicion < max);
  const ultimo = Math.max(enLista.length ? Math.max(...enLista.map(i => i.posicion)) + 1 : 0, partir(p, cloud.inscritos).lista.length);
  const necesarias = Math.max(1, Math.ceil(ultimo / 4));
  if (pistas <= necesarias || Math.ceil(k / 2) <= necesarias) {
    await avisar(pistas <= 1 ? "El evento tiene una sola pista: no se puede quitar."
      : `P${k} es una plaza libre de la pista ${Math.ceil(k / 2)}, y esa pista ya tiene jugadores: no se puede quitar media pista.\n\nPara quitar una pista, sus dos parejas tienen que estar vacías.`);
    return;
  }
  if (!await ask(`¿Quitar la pista ${pistas}? Sus dos parejas (P${2 * pistas - 1} y P${2 * pistas}) están vacías.\n\nEl evento pasa de ${pistas} a ${pistas - 1} pistas (${max - 4} plazas).`, "Quitar pista")) return;
  guard(async () => {
    const r = await cloud.sb.from("pools").update({max_jugadores: max - 4}).eq("id", p.id).select().single();
    if (r.error) throw r.error;
    if (p.parejas_fijas) for (const i of cloud.inscritos.filter(i => i.posicion != null && i.posicion >= max).sort((a, b) => a.posicion - b.posicion)) {
      const u = await cloud.sb.from("inscripciones").update({posicion: i.posicion - 4}).eq("id", i.id);
      if (u.error) throw u.error;
    }
    [cloud.pool, ...(cloud.pools || [])].forEach(x => { if (x && x.id === p.id) x.max_jugadores = max - 4; });
    await loadInscritos();
    toast(`Pista ${pistas} quitada: ahora hay ${pistas - 1} pistas (${max - 4} plazas)`);
  });
};
window.cerrarHueco = (desde, n) => guard(async () => {
  if (await cerrarHuecoVacio(desde, n)) toast(n === 2 ? `P${(desde >> 1) + 1} quitada: las parejas de debajo suben` : `Hueco ${desde + 1} quitado: los de debajo suben una fila`);
});

// Al cambiar el tipo en la pestaña Sorteo se guarda también en el evento, para que la web lo muestre
window.guardarTipoCloud = async k => {
  const p = cloud.pool; if (!cloud.organizer || !p || p.tipo_sorteo === k) return;
  const r = await cloud.sb.from("pools").update({tipo_sorteo: k}).eq("id", p.id).select().single();
  if (r.error) { toast(/tipo_sorteo/i.test(r.error.message || "") ? "Falta ejecutar cambio_12_tipo_sorteo.sql en Supabase" : "No se pudo guardar el tipo en la web"); return; }
  cloud.pool = r.data; cloud.pools = cloud.pools.map(x => x.id === r.data.id ? r.data : x);
  toast("☁ Asignación de pistas actualizada en la web");
};

/* ---------- paso 3: publicar la cabecera en la pool online ---------- */
window.renderCloudHeader = () => {
  const box = $("cloudHeader"); if (!box) return;
  const p = cloud.pool;
  if (!cloud.organizer || !p) { box.innerHTML = ""; return; }
  box.innerHTML = `<button class="btn primary" id="hPublish" style="width:100%">☁ Publicar esta cabecera en la web</button>
    <p class="help" style="margin-top:6px">Se actualiza «${esc(p.titulo)}». La 1.ª línea es el título; «HORARIO:» e «IMPORTE:» van a sus campos y el resto de líneas, a las notas.</p>`;
  $("hPublish").onclick = () => guard(async () => {
    const f = headerToFields(state.header);
    if (!f.titulo) { toast("La primera línea (título) está vacía"); return; }
    const data = await savePool({titulo: f.titulo, horario: f.horario, importe: f.importe, notas: f.notas || null}, p.id);
    cloud.pool = data; cloud.pools = cloud.pools.map(x => x.id === data.id ? data : x);
    window.renderCloudHeader(); avisoGuardado(data, "☁ Cabecera actualizada en la web");
  });
};

// Eventos online: solo los que se generan solos cada semana, con «Intentar no repetir…» marcado, tienen en cuenta
// la asignación anterior: la copia que se guardó al generarse el evento (pools.anterior, cambio 66) o, si no la tiene,
// la del mismo evento (mismo título y horario) de la fecha anterior más reciente
window.prepareCloudDraw = async () => {
  const p = cloud.pool; if (!p) return;
  state.last = []; window.semanasUltima = new Map();
  const manual = state.asignacion === "manual" || (state.parejasFijas && state.asignacion === "orden");
  const agrupar = rs => { const courts = [];
    rs.forEach(r => { const c = courts[r.pista - 1] ||= {pairs: [[], []]}; (c.pairs[r.pareja - 1] ||= []).push(r.nombre); });
    return courts.filter(Boolean).map(c => ({pairs: c.pairs.map(pr => [pr[0] || "", pr[1] || ""])})); };
  if (p.repetir_semanal && !p.sin_pistas && state.evitarRepetir && !manual && (state.parejasFijas ? state.pistasAzar : state.asignacion !== "orden")) {
    if (Array.isArray(p.anterior) && p.anterior.length) {
      // semana 1 = la pasada (se evita repetir pista y pareja); semanas 1 a 4: quién empezó en la última pista
      const semanas = new Map();
      p.anterior.forEach(r => { const s = +r.semana || 1; if (!semanas.has(s)) semanas.set(s, []); semanas.get(s).push(r); });
      state.last = agrupar(semanas.get(1) || []);
      semanas.forEach(rs => { const ult = Math.max(...rs.map(r => r.pista));
        rs.forEach(r => { if (r.pista === ult) { const k = norm(r.nombre); window.semanasUltima.set(k, [...(window.semanasUltima.get(k) || []), +r.semana || 1]); } }); });
      save(); return;
    }
    try {
      const norm2 = t => String(t || "").trim().replace(/\s+/g, " ").toLowerCase(), hor = t => String(t || "").replace(/\s/g, "").toLowerCase();
      const { data } = await cloud.sb.from("pools").select("id,titulo,horario,fecha,sin_pistas").lt("fecha", p.fecha).order("fecha", {ascending: false}).limit(40);
      const previos = (data || []).filter(x => x.id !== p.id && !x.sin_pistas && norm2(x.titulo) === norm2(p.titulo) && hor(x.horario) === hor(p.horario));
      for (const prev of previos.slice(0, 3)) {
        const { data: rs, error } = await leerResultados(prev.id);
        if (error || !rs || !rs.length) continue;
        state.last = agrupar(rs);
        const ult = Math.max(...rs.map(r => r.pista));
        rs.forEach(r => { if (r.pista === ult) window.semanasUltima.set(norm(r.nombre), [1]); });
        break;
      }
    } catch(e) { /* sin conexión: se asigna sin tener en cuenta la semana pasada */ }
  }
  save();
};

// Pistas asignadas de un evento, con cada pareja en su orden (sin el cambio 36, como antes)
async function leerResultados(id){
  const r = await cloud.sb.from("resultados").select("pista,pareja,nombre,orden").eq("pool_id", id).order("pista").order("pareja").order("orden");
  return r.error && /orden/.test(r.error.message || "") ? cloud.sb.from("resultados").select("pista,pareja,nombre").eq("pool_id", id).order("pista").order("pareja") : r;
}
/* ---------- publicar el sorteo en la web ---------- */
window.onDrawn = async res => {
  if (cloud.pool) cloud.sorteoDe = cloud.pool.id;   // el resultado que se ve es el de este evento
  const p = cloud.pool;
  if (!cloud.organizer || !p) return;
  if (!await sigoActivo()) { toast("No se ha publicado: tu usuario está abierto en otro móvil"); return; }
  const rows = [];
  res.courts.forEach((c, ci) => c.forEach((pr, pi) => pr.forEach((pl, oi) => { if (pl && pl.name) rows.push({pool_id: p.id, pista: ci + 1, pareja: pi + 1, nombre: pl.name, sexo: pl.g || null, orden: oi}); })));
  try {
    let r = await cloud.sb.from("resultados").delete().eq("pool_id", p.id); if (r.error) throw r.error;
    r = await cloud.sb.from("resultados").insert(rows);
    if (r.error && /orden/.test(r.error.message || "")) r = await cloud.sb.from("resultados").insert(rows.map(({orden, ...x}) => x));   // sin el cambio 36
    if (r.error) throw r.error;
    cloud.sorteado = true;
    // con el sorteo hecho la inscripción se cierra: solo se pueden apuntar reservas (si estaba cerrada, sigue cerrada)
    if (p.estado === "abierta") { r = await cloud.sb.from("pools").update({estado: "sorteada"}).eq("id", p.id); if (r.error) throw r.error; }
    await reloadPool();
    // el texto para WhatsApp («Compartir») lleva también el enlace a la web
    lastText += `\n\n🌐 Ver en la web 👉 ${poolUrl(p)}\n👆 Pulsa el enlace para ver las pistas`;
    const lr = store.get("lastResult", null); if (lr) { lr.text = lastText; store.set("lastResult", lr); }
    toast(`☁ Pistas publicadas en la web. Pulsa «Compartir» para enviarlo por WhatsApp`);
  } catch(e) { toast("No se pudieron publicar las pistas: " + cloudError(e)); }
};

/* ---------- deshacer el sorteo: se borra de la web y la inscripción vuelve a como estaba ---------- */
window.undoCloudDraw = async () => {
  const p = cloud.pool;
  if (!cloud.organizer || !p) return true;   // sin evento online: solo se borra en el móvil
  if (!await sigoActivo()) { toast("No se ha deshecho: tu usuario está abierto en otro móvil"); return false; }
  try {
    let r = await cloud.sb.from("resultados").delete().eq("pool_id", p.id); if (r.error) throw r.error;
    if (p.estado === "sorteada") { r = await cloud.sb.from("pools").update({estado: "abierta"}).eq("id", p.id); if (r.error) throw r.error; }
    // los que se apuntaron como reserva después del sorteo vuelven a la cola normal, por orden de inscripción
    r = await cloud.sb.from("inscripciones").update({reserva: false}).eq("pool_id", p.id).eq("reserva", true);
    if (r.error && !/reserva/.test(r.error.message || "")) throw r.error;
    cloud.sorteado = false;
    await reloadPool();
    return true;
  } catch(e) { toast("No se pudo deshacer la asignación de pistas: " + cloudError(e)); return false; }
};

/* ---------- semana pasada desde la nube (paso 1) ---------- */
window.renderCloudLast = async () => {
  const box = $("cloudLast"); if (!box) return;
  box.innerHTML = "";
  if (!cloud.organizer) return;
  // el último sorteo publicado que no sea el de la pool actual
  const { data } = await cloud.sb.from("pools").select("id,titulo,fecha").eq("estado", "sorteada").order("fecha", {ascending: false}).limit(2);
  const prev = (data || []).find(x => !cloud.pool || x.id !== cloud.pool.id) || null;
  if (!prev) return;
  const b = document.createElement("button");
  b.className = "btn saved"; b.innerHTML = `☁ Usar las pistas publicadas de ${esc(prev.titulo)}<small>Descarga las pistas y parejas desde la base de datos</small>`;
  b.onclick = async () => {
    const { data: rs, error } = await leerResultados(prev.id);
    if (error) { toast(cloudError(error)); return; }
    const courts = [];
    rs.forEach(r => { const c = courts[r.pista - 1] ||= {pairs: [[], []]}; (c.pairs[r.pareja - 1] ||= []).push(r.nombre); });
    state.last = courts.filter(Boolean).map(c => ({pairs: c.pairs.map(pr => [pr[0] || "", pr[1] || ""])}));
    save(); renderCourts(); toast(`Cargadas las pistas de ${prev.titulo}`);
  };
  box.appendChild(b);
};

window.renderCloud = renderCloud;
// al volver a la app, comprobar que este móvil sigue siendo el activo
// y poner al día la lista: con la app en segundo plano el móvil corta la conexión y los cambios de ese rato no llegan
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !cloud.organizer) return;
  sigoActivo().catch(() => {});
  if (cloud.pool && cloud.refrescar) cloud.refrescar();
  recontar();
});
// Arranque con tiempo máximo: si no conecta en 15 s se muestra el motivo y un botón para reintentar
function cloudStart(){
  cloud.initError = null; cloud.ready = false;
  if (state.step === 0) $("cloudBox").innerHTML = `<div class="card">Conectando…</div>`;
  const limite = new Promise((_, rej) => setTimeout(() => rej(new Error("La conexión tarda demasiado (más de 15 s)")), 15000));
  Promise.race([cloudInit(), limite])
    .then(() => { cloud.ready = true; if (state.step === 0) renderCloud(); if (state.step === 1) window.renderCloudLast(); })
    .catch(e => { cloud.initError = cloudError(e); if (state.step === 0) renderCloud(); });
}
