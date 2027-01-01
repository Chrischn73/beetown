/* ============================================================
   BeeTown – PWA-Client
   ============================================================ */
'use strict';

const APP_VERSION = 'v3.0.05';
const BACKUP_GRACE_DAYS_FRONTEND = 3; // muss zu BACKUP_GRACE_DAYS in server.py passen

/* Baut eine URL zum Setup-Portal (Backup-/Update-Seite). Laeuft das Portal
   wegen eines belegten Port 80 auf einem Ausweich-Port (landingPort aus
   /api/platform), muss dieser mit angegeben werden - sonst landet der Link
   auf Port 80, wo nichts (Passendes) antwortet.
   Ueber https laeuft BeeTown hinter einem Proxy (nginx), der nur die App
   kennt. Das Portal spricht http und bleibt im Heimnetz: Adresse des Servers.
   ziel = Antwort von /api/platform */
function setupPortalUrl(ziel, path){
  const port=ziel.landingPort||80;
  const https=location.protocol==='https:' && ziel.lanIp;
  return (https ? 'http://'+ziel.lanIp : location.protocol+'//'+location.hostname)+(port!==80?':'+port:'')+path;
}

const KAEFIG_SVG = `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg" style="vertical-align:middle;display:inline-block"><line x1="3" y1="0" x2="3" y2="14" stroke="currentColor" stroke-width="1.6"/><line x1="7" y1="0" x2="7" y2="14" stroke="currentColor" stroke-width="1.6"/><line x1="11" y1="0" x2="11" y2="14" stroke="currentColor" stroke-width="1.6"/><line x1="0" y1="4" x2="14" y2="4" stroke="currentColor" stroke-width="1.6"/><line x1="0" y1="10" x2="14" y2="10" stroke="currentColor" stroke-width="1.6"/></svg>`;
const OXAL_BLOCK_ICON = `<img class="oxblock-icon" src="./icons/varroa_block.png" alt="Blockbehandlung">`;
function varroaCountBadgeHTML(e){
  if(e.varroaCount===undefined || e.varroaCount===null || e.varroaCount==='') return '';
  return `<div class="entry-badge entry-badge-varroacount"><img class="status-varroa-icon-sm" src="./icons/varroa.png" alt=""> ${esc(e.varroaCount)} Milben${e.varroaAnts?' · 🐜 Ameisen gesehen':''}</div>`;
}

/* ---------- Globale Settings ---------- */
window._showHrNrs = true; // Default: anzeigen
window._showSearch = true; // Default: anzeigen
window._autoKomma = true; // Default: an (Gewichtseingabe ohne Komma, siehe autoKommaWeight())
window._actionBtnVis = {}; // key -> bool, Default: alle an (siehe actionBtnHidden())
window._obsBtnVis = {};    // key -> bool, Default: alle an (siehe obsBtnHidden())
window._homeBtnVis = {};   // key -> bool, Default: alle an (siehe homeBtnHidden())
/* Von der aktuellen (Nicht-Modal-)Ansicht gesetzte Funktion, die true liefert, wenn
   ungespeicherte Eingaben vorliegen - go() fragt dann vor dem Verlassen nach. */
window._leaveGuard = null;
/* Laufendes Speichern aus den Einstellungen: render() wartet darauf, damit die naechste Seite
   schon die neuen Werte zeigt. Schlaegt nie fehl (Fehler werden dort gemeldet). */
let _einstellungenSpeichern = Promise.resolve();
let _einstellungenNr = 0, _einstellungenDa = false;
async function loadSettings() {
  const nr = ++_einstellungenNr;
  try {
    const s = await apiGet('./api/settings');
    if (nr !== _einstellungenNr) return; // inzwischen neuer angefragt - der aeltere Stand zaehlt nicht mehr
    window._showHrNrs = (s.showHrNrs !== 'false');
    window._showSearch = (s.showSearch !== 'false');
    window._autoKomma = (s.autoKomma !== 'false');
    const actionVis = {};
    ACTION_BTN_CONFIG.forEach(c => {
      const stored = s['actionBtn_'+c.key];
      actionVis[c.key] = ACTION_BTN_DEFAULT_OFF.has(c.key) ? (stored === 'true') : (stored !== 'false');
    });
    window._actionBtnVis = actionVis;
    const obsVis = {};
    OBS_OPTIONS.forEach(([k]) => { obsVis[k] = (s['obsBtn_'+k] !== 'false'); });
    OBS_SELECT_CONFIG.forEach((c) => { obsVis[c.key] = (s['obsBtn_'+c.key] !== 'false'); });
    ENTRY_RATING_CONFIG.forEach((c) => { obsVis[c.key] = (s['obsBtn_'+c.key] !== 'false'); });
    window._obsBtnVis = obsVis;
    const homeVis = {};
    HOME_BTN_CONFIG.forEach(c => { homeVis[c.key] = (s['homeBtn_'+c.key] !== 'false'); });
    window._homeBtnVis = homeVis;
    const homeSize = {}, homeHeight = {}, homeShowText = {}, homeColor = {}, homePlace = {};
    HOME_BTN_SIZE_CONFIG.forEach(c => {
      homePlace[c.key] = s['homeBtnPlace_'+c.key] || '';
      homeSize[c.key] = s['homeBtnSize_'+c.key] || c.defaultSize;
      homeHeight[c.key] = parseInt(s['homeBtnHeight_'+c.key]) || c.defaultHeight;
      homeShowText[c.key] = (s['homeBtnShowText_'+c.key] !== 'false');
      homeColor[c.key] = s['homeBtnColor_'+c.key] || '';
    });
    window._homeBtnSize = homeSize;
    window._homeBtnHeight = homeHeight;
    window._homeBtnShowText = homeShowText;
    window._homeBtnColor = homeColor;
    window._homeBtnPlace = homePlace;
    window._bkPrefix = s.bkPrefix !== undefined ? s.bkPrefix : 'BK';
    window._vkTilesPerRow = s.vkTilesPerRow || 'auto';
    window._lastEntriesLimit = parseInt(s.lastEntriesLimit) || 90;
    window._demareeShowDays = parseInt(s.demareeShowDays) || 40;
    window._kaefigungFreiShowDays = parseInt(s.kaefigungFreiShowDays) || 60;
    window._oxalBlockShowDays = parseInt(s.oxalBlockShowDays) || 40;
    window._btnPrimaryColor = s.btnPrimaryColor || '';
    window._betriebsname = s.betriebsname;
    window._btnGhostColor = s.btnGhostColor || '';
    applyButtonTheme();
    _einstellungenDa = true;
  } catch(err) {
    /* Beim allerersten Laden melden (statt nach 30 s Wartezeit nochmal 30 s auf die Daten zu
       warten und mit Standardwerten weiterzuarbeiten); danach gelten die bisherigen Werte weiter. */
    if (!_einstellungenDa) throw err;
  }
}
/* Buttons auf der Startseite - einzeln in den Einstellungen ausblendbar.
   "Einstellungen" selbst bleibt bewusst immer sichtbar (sonst kein Weg
   zurück, um Buttons wieder einzublenden). */
const HOME_BTN_CONFIG = [
  {key:'all',         label:'Völker'},
  {key:'honey',       label:'Ernte'},
  {key:'honeystir',   label:'Rühren'},
  {key:'abfuellung',  label:'Abfüllung'},
  {key:'verkauf',     label:'Finanzen'},
  {key:'fuetterung',  label:'Fütterung'},
  {key:'lastentries', label:'Verlauf'},
  {key:'varroacount', label:'Varroazählung'},
  {key:'waagen',      label:'Waagen'},
  {key:'archive',     label:'Archiv'},
  {key:'requeue',     label:'Umweiselung'},
];
function homeBtnHidden(key) {
  return ((window._homeBtnVis && window._homeBtnVis[key]===false) || homeBtnPlace(key)!=='top') ? 'hidden' : '';
}
/* Breite (klein/mittel/groß) und Höhe (freie Pixelzahl) sind bewusst unabhängig
   voneinander einstellbar: die Breite bestimmt nur, wie viele Kacheln pro Reihe
   passen (ueber grid-column auf einem 12-Spalten-Grid: klein=4, mittel=3, groß=2
   pro Reihe), die Höhe steuert unabhängig davon die Kachel-Höhe UND (ueber densel­ben
   Skalierungsfaktor gegenueber der Standardhöhe) automatisch mit, wie groß Icon und
   Text ausfallen - eine höhere Kachel bekommt automatisch ein größeres Icon. */
const HOME_BTN_WIDTH_SPANS = { klein: 3, mittel: 4, gross: 6 };
const HOME_BTN_HEIGHT_BASE = 50;
/* Alle Startseiten-Buttons, fuer die Breite/Höhe + Text-Anzeige einzeln einstellbar sind -
   HOME_BTN_CONFIG (ausblendbar) plus die immer sichtbaren Einstellungen/Hilfe.
   Deren Standardgröße ist bewusst "klein" (Utility-Buttons, keine Hauptkategorie). */
const HOME_BTN_SIZE_CONFIG = [
  ...HOME_BTN_CONFIG.map(c => ({...c, defaultSize:'mittel', defaultHeight:HOME_BTN_HEIGHT_BASE})),
  {key:'settings', label:'Einstellungen', defaultSize:'klein', defaultHeight:38, noHide:true},
  {key:'hilfe',    label:'Hilfe',         defaultSize:'klein', defaultHeight:38, noHide:true},
];
/* Position je Startseiten-Button: 'top' = oben im Kachel-Raster, 'bar' = untere
   Navigationsleiste, 'more' = im "Mehr"-Menue der Leiste. Ein Button erscheint
   immer nur an EINER Stelle. "Start" und "Mehr" sind fest in der Leiste, "Mehr"
   aber nur, wenn dort mindestens ein Button einsortiert ist. */
const HOME_BTN_PLACE_DEFAULT = { all:'bar', lastentries:'bar', settings:'bar', archive:'more', hilfe:'more' };
function homeBtnPlace(key) {
  return (window._homeBtnPlace && window._homeBtnPlace[key]) || HOME_BTN_PLACE_DEFAULT[key] || 'top';
}
/* Kurze Beschriftung in der Leiste (dort ist pro Button nur ~1/5 der Breite Platz) */
const HOME_BTN_BAR_LABEL = { varroacount:'Varroa', requeue:'Umweiseln' };
/* Emoji/Bild-Icons der Kacheln (oben und im "Mehr"-Menue) */
const HOME_BTN_ICON = {
  all:'🐝', honey:'🍯', honeystir:'<img src="./icons/ruehren.svg" alt="" style="width:22px;height:22px;object-fit:contain">',
  abfuellung:'🫙', verkauf:'💰', fuetterung:'🍬', lastentries:'🕒',
  varroacount:'<img src="./icons/varroa.png" alt="" style="width:22px;height:22px;object-fit:contain">',
  waagen:'⚖️', archive:'📦', requeue:'⚠', settings:'⚙︎', hilfe:'❓'
};
/* Linien-Icons fuer die untere Leiste (stroke=currentColor, damit die aktive Farbe greift) */
const BAR_ICONS = {
  home:'<path d="M4 11.2L12 4l8 7.2"/><path d="M6.2 9.4V20h11.6V9.4"/><path d="M10 20v-5h4v5"/>',
  all:'<ellipse cx="12" cy="13.5" rx="3.2" ry="4.5"/><path d="M8.9 12.5h6.2M8.9 15h6.2"/><path d="M10.2 9.4C8.6 7 5.6 6.8 5 8.4s1.6 3.2 4.3 2.7M13.8 9.4c1.6-2.4 4.6-2.6 5.2-1s-1.6 3.2-4.3 2.7"/><path d="M11 5.5l-.8-1.8M13 5.5l.8-1.8"/>',
  honey:'<path d="M7 3.5h10M8.2 3.5v2.3C6 6.8 5 8.4 5 11v7a2.5 2.5 0 002.5 2.5h9A2.5 2.5 0 0019 18v-7c0-2.6-1-4.2-3.2-5.2V3.5"/><path d="M5 12h14"/><path d="M10 15.5c.8.8 3.2.8 4 0"/>',
  honeystir:'<path d="M3.5 20.5l7-7"/><path d="M11.6 7.4a4.2 4.2 0 015.9 0 4.2 4.2 0 010 5.9l-1.8 1.8a4.2 4.2 0 01-5.9 0 4.2 4.2 0 010-5.9z"/><path d="M11 10.3l3.7 3.7M13 8.4l3.6 3.6"/>',
  abfuellung:'<path d="M9 3h6v3.5H9z"/><path d="M12 6.5v3.2"/><path d="M7 12.5h10M8 12.5v1.3c-1 .7-1.5 1.5-1.5 2.7v2A2 2 0 008.5 20.5h7a2 2 0 002-2v-2c0-1.2-.5-2-1.5-2.7v-1.3"/>',
  verkauf:'<ellipse cx="9" cy="6.5" rx="5" ry="2.5"/><path d="M4 6.5v4c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5v-4"/><path d="M4 10.5v4c0 1.4 2.2 2.5 5 2.5"/><ellipse cx="15" cy="13.5" rx="5" ry="2.5"/><path d="M10 13.5v4c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5v-4"/>',
  fuetterung:'<path d="M12 3.2c3.2 4.1 6 7.3 6 11a6 6 0 01-12 0c0-3.7 2.8-6.9 6-11z"/><path d="M9.3 14.6a2.8 2.8 0 002.7 2.6"/>',
  lastentries:'<path d="M4.5 12a7.5 7.5 0 107.5-7.5 7.6 7.6 0 00-6 3"/><path d="M5.5 3.8v3.9h3.9"/><path d="M12 8v4.3l2.8 1.7"/>',
  varroacount:'<ellipse cx="12" cy="13" rx="5.5" ry="4.6"/><path d="M6.6 11.2L3.2 9.2M6.5 13.8L3 14.9M7.6 16.3l-2.3 2.9M17.4 11.2l3.4-2M17.5 13.8l3.5 1.1M16.4 16.3l2.3 2.9"/><path d="M10 8.7l-.8-2M14 8.7l.8-2"/>',
  waagen:'<path d="M12 4v16M7.5 20h9M5 7h14"/><path d="M5 7l-2.5 6.5h5zM19 7l-2.5 6.5h5z"/>',
  archive:'<rect x="3.5" y="4" width="17" height="4.5" rx="1.2"/><path d="M5 8.5v9.8A1.7 1.7 0 006.7 20h10.6a1.7 1.7 0 001.7-1.7V8.5"/><path d="M10 12.5h4"/>',
  requeue:'<path d="M4 18.5h16"/><path d="M5.2 15.5L4 7.5l4.8 3.6L12 5l3.2 6.1L20 7.5l-1.2 8z"/>',
  settings:'<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.1"/><circle cx="9" cy="17" r="2.1"/>',
  hilfe:'<circle cx="12" cy="12" r="8.5"/><path d="M9.7 9.6a2.4 2.4 0 114.2 1.5c-.8.8-1.9 1.3-1.9 2.7"/><path d="M12 16.8v.01"/>',
  more:'<circle cx="5.5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18.5" cy="12" r="1.4"/>',
  pin:'<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0113 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  chevron:'<path d="M9.5 6l6 6-6 6"/>'
};
function barIcon(key, cls) {
  return `<svg class="ui-icon ${cls||''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${BAR_ICONS[key]||''}</svg>`;
}
function homeBtnSizeVars(key) {
  const widthKey = (window._homeBtnSize && window._homeBtnSize[key]) || 'mittel';
  const span = HOME_BTN_WIDTH_SPANS[widthKey] || HOME_BTN_WIDTH_SPANS.mittel;
  const h = (window._homeBtnHeight && parseInt(window._homeBtnHeight[key])) || HOME_BTN_HEIGHT_BASE;
  const scale = h / HOME_BTN_HEIGHT_BASE;
  const iconRem = Math.min(2.6, Math.max(0.75, 1.3 * scale)).toFixed(2);
  const labelRem = Math.min(1.1, Math.max(0.55, 0.8 * scale)).toFixed(2);
  return `--home-btn-h:${h}px;--home-btn-icon:${iconRem}rem;--home-btn-label:${labelRem}rem;grid-column:span ${span};`;
}
/* Nur #rrggbb - der Wert landet in einem style-Attribut (Backup-Dateien koennen beliebigen Text enthalten) */
const nurFarbe = (c) => /^#[0-9a-f]{6}$/i.test(c||'') ? c : '';
function homeBtnColorStyle(key) {
  const c = nurFarbe(window._homeBtnColor && window._homeBtnColor[key]);
  return c ? `background:${c};color:${readableTextColor(c)};border-color:${c};` : '';
}
/* Globale Farbe fuer alle .btn-primary/.btn-ghost ausserhalb der Startseite (dort gilt
   stattdessen die individuelle Farbe je Button, siehe homeBtnColorStyle - Inline-Styles
   dort haben ohnehin Vorrang vor diesen CSS-Variablen). Leer = zurueck auf Standard-Look
   (CSS-Fallback auf var(--honey)/var(--surface) greift automatisch). */
function applyButtonTheme() {
  const root = document.documentElement.style;
  const primary = window._btnPrimaryColor;
  const ghost = window._btnGhostColor;
  if(primary){ root.setProperty('--btn-primary-bg', primary); root.setProperty('--btn-primary-fg', readableTextColor(primary)); }
  else { root.removeProperty('--btn-primary-bg'); root.removeProperty('--btn-primary-fg'); }
  if(ghost){ root.setProperty('--btn-ghost-bg', ghost); root.setProperty('--btn-ghost-fg', readableTextColor(ghost)); }
  else { root.removeProperty('--btn-ghost-bg'); root.removeProperty('--btn-ghost-fg'); }
}
function homeBtnTextHidden(key) {
  return (window._homeBtnShowText && window._homeBtnShowText[key]===false);
}
function homeBtnLabelHTML(key, text) {
  return `<span class="home-btn-label"${homeBtnTextHidden(key)?' style="display:none"':''}>${esc(text)}</span>`;
}
/* Sonderbehandlung von Völkern/Standorten, deren Name mit dem konfigurierbaren
   Präfix beginnt (Standard „BK“); leerer Präfix deaktiviert die Sonderbehandlung. */
function isBkName(name) {
  const p = (window._bkPrefix !== undefined ? window._bkPrefix : 'BK').trim();
  if(!p) return false;
  return (name||'').toUpperCase().startsWith(p.toUpperCase());
}

/* ---------- Lade-Biene ---------- */
let _pendingReqs = 0;
function _beeBusy(on) {
  _pendingReqs = Math.max(0, _pendingReqs + (on ? 1 : -1));
  const bee = document.getElementById('loading-bee');
  if (bee) bee.classList.toggle('bee-active', _pendingReqs > 0);
}

/* ---------- API-Schicht ---------- */
/* Zeitlimits: Haengt die Verbindung (Funkloch am Stand, VPN weg), soll die App das
   melden statt ewig zu warten. Fotos und Backups duerfen laenger dauern. */
const API_LIMIT_MS = 30000, API_LIMIT_UPLOAD_MS = 180000, API_LIMIT_BACKUP_MS = 1800000;
let _seiteWirdVerlassen = false;
window.addEventListener('pagehide', () => { _seiteWirdVerlassen = true; });
window.addEventListener('pageshow', () => { _seiteWirdVerlassen = false; });
function apiFehler(msg) { const e = new Error(msg); e.api = true; return e; }
async function api(method, path, body, isRaw) {
  const opts = { method };
  const limit = path.startsWith('./api/restore') ? API_LIMIT_BACKUP_MS : (isRaw ? API_LIMIT_UPLOAD_MS : API_LIMIT_MS);
  const abbruch = new AbortController();
  const timer = setTimeout(() => abbruch.abort(), limit);
  opts.signal = abbruch.signal;
  if (body !== undefined) {
    if (isRaw) { opts.body = body; opts.headers = { 'Content-Type': typeof isRaw === 'string' ? isRaw : 'image/jpeg' }; }
    else { opts.body = JSON.stringify(body); opts.headers = { 'Content-Type': 'application/json' }; opts.keepalive = path==='./api/settings' && opts.body.length<20000; }
  }
  _beeBusy(true);
  try {
    const res = await fetch(path, opts);
    return await apiAntwort(res);
  } catch (e) {
    if (e.api) throw e;
    throw apiFehler(abbruch.signal.aborted
      ? 'Server antwortet nicht – bitte Verbindung prüfen und nochmal versuchen.'
      : 'Server nicht erreichbar – ist das VPN aktiv?');
  } finally { clearTimeout(timer); _beeBusy(false); }
}
async function apiAntwort(res) {
  /* Nicht (mehr) angemeldet: Cookie abgelaufen oder Passwort geaendert. Statt mit
     der Login-Seite als "Daten" weiterzurechnen, zur Anmeldung wechseln. */
  const zielPfad = res.redirected ? new URL(res.url).pathname : '';
  if (res.status === 401 || zielPfad === '/login' || zielPfad === '/einrichten') {
    location.href = zielPfad === '/einrichten' ? '/einrichten' : '/login';
    throw apiFehler('Nicht angemeldet – Weiterleitung zur Anmeldung …');
  }
  if (!res.ok) {
    let msg = 'Fehler ' + res.status;
    try { msg = (await res.json()).error || msg; } catch (_) {}
    throw Object.assign(apiFehler(msg), {status:res.status});
  }
  const ct = res.headers.get('Content-Type') || '';
  return ct.includes('application/json') ? res.json() : res;
}
const apiGet = (p) => api('GET', p);
/* Selbst erzeugte ID fuer einen neuen Datensatz. Jedes Formular nimmt fuer alle
   Speicherversuche dieselbe: Kam nur die Antwort nicht an, aendert der zweite Versuch
   den schon angelegten Datensatz, statt ihn doppelt anzulegen.
   (crypto.randomUUID gibt es nur ueber https, im Heimnetz laeuft die App ueber http.) */
function neueId() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/* Auffangnetz fuer Knoepfe ohne eigene Fehlerbehandlung (Loeschen, Erledigt ...):
   Frueher passierte bei Verbindungsfehlern sichtbar gar nichts. */
let _letzteFehlermeldung = { text: '', zeit: 0 };
window.addEventListener('unhandledrejection', (ev) => {
  const err = ev.reason;
  if (!err || !err.api || _seiteWirdVerlassen) return;
  ev.preventDefault();
  if (_letzteFehlermeldung.text === err.message && Date.now() - _letzteFehlermeldung.zeit < 3000) return;
  alert('Fehler: ' + err.message);
  _letzteFehlermeldung = { text: err.message, zeit: Date.now() };
});
/* Stockkarten-Eintrag speichern: nur geaenderte Felder schicken (tabelle 'entries' oder 'honey_stir_entries'): Notiz und Fotos,
   die inzwischen am zweiten Geraet dazukamen, blieben sonst nicht erhalten.
   vorher = eigene Kopie (kopie()), sie fuehrt mit, was am Server steht: Beim zweiten Versuch wird
   sonst nicht mehr geschickt, was man inzwischen zurueckgestellt hat.
   ?teil=1: Ein Server vor v2.9.66 (Update laeuft gerade) wuerde alle nicht mitgeschickten Felder
   leeren und die Fotos loeschen - er lehnt diese Adresse ab, es geht nichts verloren. */
async function putEintrag(vorher, neu, tabelle='entries') {
  const diff = geaendert(vorher, neu);
  for (const k of Object.keys(diff)) delete vorher[k]; // unklar, bis die Antwort da ist
  if (!Object.keys(diff).length) return { ok: true, unchanged: true };
  const res = await api('PUT', `./api/${tabelle}/${vorher.id}?teil=1`, diff);
  Object.assign(vorher, kopie(diff));
  return res;
}
const kopie = (o) => o && JSON.parse(JSON.stringify(o));
function geaendert(orig, neu) {
  const diff = {};
  for (const [k, v] of Object.entries(neu)) {
    if (JSON.stringify(orig ? orig[k] : undefined) !== JSON.stringify(v)) diff[k] = v;
  }
  return diff;
}
/* Volk speichern: nur die gegenüber `orig` geänderten Felder schicken (der Server
   ändert seit v2.9.58 nur mitgeschickte Felder). So überschreibt ein länger offener
   Tab oder ein zweites Gerät keine Felder, die hier gar nicht geändert wurden. */
async function putColony(orig, neu) {
  const diff = geaendert(orig, neu);
  if (!Object.keys(diff).length) return { ok: true, unchanged: true };
  return api('PUT', './api/colonies/' + (orig && orig.id ? orig.id : neu.id), diff);
}

/* ---------- Hilfsfunktionen ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
/* Nur http(s)-Adressen als Link zulassen - kein javascript:/data: aus z. B. einem Backup.
   Adressen ohne Schema (z. B. "192.168.1.5/waage") bekommen http:// davor. */
const safeHttpUrl = (u) => {
  const t = typeof u === 'string' ? u.trim() : '';
  if (!t) return '';
  if (/^https?:\/\//i.test(t)) return t;
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t)) return '';
  return 'http://' + t;
};
const esc = (s) => (s == null ? '' : String(s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function fmtDateShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
}
function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
    + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}
function todayInput() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function nowDateTimeInput() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const photoURL = (id) => `./api/photos/${id}`;
/* Zahl parsen, egal ob mit Punkt oder Komma als Dezimaltrennzeichen eingegeben */
function parseDecimal(str) {
  if(str==null) return NaN;
  let s = String(str).replace(/[\s€]/g,'');
  const punkt = s.lastIndexOf('.'), komma = s.lastIndexOf(',');
  if(punkt>=0 && komma>=0){
    /* Beides vorhanden: das hintere trennt die Nachkommastellen, das andere die Tausender (1.250,00) */
    s = komma>punkt ? s.replace(/\./g,'').replace(',','.') : s.replace(/,/g,'');
  } else if(/^-?\d{1,3}([.,])\d{3}(\1\d{3})+$/.test(s)){
    s = s.replace(/[.,]/g,''); // 1.250.000
  }
  return parseFloat(s.replace(',','.'));
}
/* Geldbetrag parsen: "1.250" sind hier 1250 Euro, nicht 1,25 (bei kg und Liter bleibt es 1,25). */
function parseGeld(str) {
  const s = String(str==null?'':str).replace(/[\s€]/g,'');
  return /^-?[1-9]\d{0,2}\.\d{3}$/.test(s) ? parseFloat(s.replace('.','')) : parseDecimal(s);
}
/* Automatische Kommasetzung bei Gewichtseingaben: wer am Handy tippt, spart sich das
   Komma - die Trennung sitzt immer nach der zweiten Stelle (1234 -> 12,34, 123 -> 12,3,
   12 -> 12,0, 8 -> 8,0). Greift nur bei reinen Ziffernfolgen; sobald ein Komma oder Punkt
   getippt wurde, bleibt die Eingabe unangetastet. Ab 5 Ziffern ebenfalls unverändert -
   das ist eher ein Tippfehler als ein Gewicht. */
function autoKommaWeight(str) {
  const s = String(str==null?'':str).trim();
  if(!/^\d+$/.test(s)) return s;
  if(s.length === 1 || s.length === 2) return s + ',0';
  if(s.length === 3 || s.length === 4) return s.slice(0,2) + ',' + s.slice(2);
  return s;
}
/* Dezimalpunkt gespeicherter Werte fuer die Anzeige - ohne zu runden */
const mitKomma = (v) => String(v==null?'':v).replace('.',',');
/* Eingabe eines Zahlenfelds auf min/max begrenzen; ohne Nachkommaschritt auf ganze Zahlen */
function zahlInGrenzen(wert, min, max, schritt) {
  let n = parseFloat(wert);
  if(isNaN(n)) return '';
  if(!(parseFloat(schritt)%1)) n = Math.round(n);
  if(min!=='' && n < parseFloat(min)) n = parseFloat(min);
  if(max!=='' && n > parseFloat(max)) n = parseFloat(max);
  return n===parseFloat(wert) ? String(wert) : String(n);
}
function fmtNum(n) {
  return (Math.round(n*10)/10).toString().replace('.',',');
}
/* Geldbetrag fuer ein Eingabefeld - immer mit zwei Nachkommastellen (fmtNum rundet auf
   eine: aus 12,99 wuerde beim Bearbeiten 13). */
function fmtGeld(n) {
  return (Math.round(((parseFloat(n)||0)+Number.EPSILON)*100)/100).toFixed(2).replace('.',',');
}
/* kg-Summen aus 250g/500g-Glaesern sind immer ein Vielfaches von 0,25 - eine
   Nachkommastelle rundet z.B. 7,75 auf 7,8 und sieht dann wie ein Rechenfehler
   aus, obwohl der Wert stimmt. Deshalb hier zwei Nachkommastellen. */
function fmtKg(n) {
  return (Math.round(n*100)/100).toFixed(2).replace('.',',');
}

/* ---------- Zuckersirup-Rechner ---------- */
/* Kalibrierungswerte aus der Praxis (nicht die reine Physik-Formel, sondern die vom Nutzer
   bestätigten, gewohnten Werte): pro kg Zucker wie viel Wasser nötig ist und wie viel Liter
   Sirup dabei am Ende herauskommen. */
const SIRUP_RATIOS = {
  '1:1.2': {label:'1 : 1,2', waterPerKg: 1.2,  yieldPerKg: 9.3/5},
  '1:1':   {label:'1 : 1',   waterPerKg: 1,    yieldPerKg: 1.6/1},
  '3:2':   {label:'3 : 2',   waterPerKg: 2/3,  yieldPerKg: 3.8/3},
};
function sirupFromTarget(ratioKey, targetLiters) {
  const r = SIRUP_RATIOS[ratioKey];
  const sugar = targetLiters / r.yieldPerKg;
  const water = sugar * r.waterPerKg;
  return { sugar, water, result: targetLiters };
}
function sirupFromSugar(ratioKey, sugarKg) {
  const r = SIRUP_RATIOS[ratioKey];
  const water = sugarKg * r.waterPerKg;
  const result = sugarKg * r.yieldPerKg;
  return { sugar: sugarKg, water, result };
}

/* ---------- Umlarv-Berechnung ---------- */
function addDays(dateStr, days) {
  if (!dateStr) return '';
  /* Lokal rechnen und formatieren: ueber UTC (new Date('JJJJ-MM-TT') +
     toISOString) kam bei der Sommerzeit-Umstellung ein Tag zu frueh heraus. */
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!m) return '';
  const d = new Date(+m[1], +m[2] - 1, +m[3] + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function umlarvInfo(colony, settings) {
  if (!colony.umlarvDate) return '';
  const schlupfDays = parseInt(settings.schlupfDays || '11');
  const eilageDays  = parseInt(settings.eilageDays  || '28');
  const schlupf = addDays(colony.umlarvDate, schlupfDays);
  const eilage  = addDays(colony.umlarvDate, schlupfDays + eilageDays);
  const today   = todayInput();
  const schlupfPast = schlupf < today;
  const eilagePast  = eilage  < today;
  return `<div class="umlarv-info">
    <div class="umlarv-row">
      <span class="umlarv-label">🐛 Umgelarvt:</span>
      <span class="umlarv-date">${fmtDate(colony.umlarvDate)}</span>
    </div>
    <div class="umlarv-row">
      <span class="umlarv-label">👑 Schlupf:</span>
      <span class="umlarv-date ${schlupfPast?'umlarv-past':'umlarv-future'}">${fmtDate(schlupf)}</span>
    </div>
    <div class="umlarv-row">
      <span class="umlarv-label">🥚 Erste Eilage:</span>
      <span class="umlarv-date ${eilagePast?'umlarv-past':'umlarv-future'}">${fmtDate(eilage)}</span>
    </div>
  </div>`;
}

/* ---------- Auto-Refresh (Punkt 1) ---------- */
let _refreshTimer = null;
let _lastEntryHash = '';
function startAutoRefresh() {
  stopAutoRefresh();
  _refreshTimer = setInterval(async () => {
    if (nav.view !== 'colony') return;
    try {
      const colonyId = nav.colonyId;
      const entries = await apiGet('./api/entries?colonyId=' + colonyId);
      /* inzwischen woanders hingewechselt - nicht zurueckspringen */
      if (nav.view !== 'colony' || nav.colonyId !== colonyId) return;
      const hash = JSON.stringify(entries);
      if (_lastEntryHash && hash !== _lastEntryHash) {
        _lastEntryHash = hash;
        renderColony();
      } else {
        _lastEntryHash = hash;
      }
    } catch(_) {}
  }, 30000);
}
function stopAutoRefresh() {
  if (_refreshTimer) { clearInterval(_refreshTimer); _refreshTimer = null; }
}

/* ---------- Cooldown-Anzeige für "Fütterungsvorschlag übernehmen" ---------- */
let _fvCooldownTimer = null;
function stopFvCooldownTimer() {
  if (_fvCooldownTimer) { clearInterval(_fvCooldownTimer); _fvCooldownTimer = null; }
}

/* Volle Kalendertage seit einem Datum (JJJJ-MM-TT). Beide Seiten als Ortsdatum: new Date('JJJJ-MM-TT')
   ist Mitternacht UTC, kurz nach Mitternacht kam deshalb "-1 Tage" heraus. */
const tageSeit = (datum) => Math.round((Date.parse(todayInput()) - Date.parse(String(datum).slice(0,10))) / 86400000);

/* ---------- Demaree ---------- */
function demareeLabel(c) {
  const stufe = c.demareeStage ? ` Stufe ${esc(c.demareeStage)}` : '';
  let label = c.demareeEndedAt ? `Demaree${stufe} beendet` : `Demaree${stufe}`;
  const refDate = c.demareeEndedAt || c.demareedAt;
  if (refDate) {
    const days = tageSeit(refDate);
    label += c.demareeEndedAt ? ` · vor ${days} Tagen` : ` · seit ${days} Tagen`;
  }
  return label;
}
/* Blendet das Demaree-Badge aus, wenn seit Start/Ende mehr Tage vergangen sind als eingestellt -
   Auffangnetz für vergessene "beendet"-Markierungen, die sonst ewig "seit N Tagen" anzeigen würden. */
function demareeVisible(c) {
  const refDate = c.demareeEndedAt || c.demareedAt;
  if (!refDate) return true;
  const days = tageSeit(refDate);
  return days <= (window._demareeShowDays || 40);
}

/* Laeuft das Verfahren noch? Ein nie als beendet markiertes vom Vorjahr zaehlt nicht mehr. Unabhaengig
   von einer kurz eingestellten Anzeigedauer mindestens 60 Tage. */
function demareeLaeuftNoch(c) {
  if (!c?.demareeStage || c.demareeEndedAt) return false;
  return !c.demareedAt || tageSeit(c.demareedAt) <= Math.max(60, window._demareeShowDays || 40);
}

/* Blendet den "freigelassen"-Hinweis nach konfigurierbarer Anzahl Tage seit der
   Freilassung aus (Käfigung-Hinweis selbst hat kein Zeitlimit, solange nicht freigelassen). */
function kaefigungFreiVisible(c) {
  if (!c.koeniginFreiDate) return false;
  const days = tageSeit(c.koeniginFreiDate);
  return days <= (window._kaefigungFreiShowDays || 60);
}

/* ---------- Oxalsäure-Blockbehandlung ---------- */
const OXAL_BLOCK_DAYS = 22;
const OXAL_BLOCK_MAX_STAGE = 6;
function oxalBlockInfo(c) {
  const stage = parseInt(c.oxalBlockStage) || 0;
  const startAt = c.oxalBlockStartAt || '';
  if (!stage || !startAt) return null;
  const lastAt = c.oxalBlockLastAt || startAt;
  const daysSinceStart = tageSeit(startAt);
  const daysSinceLast  = tageSeit(lastAt);
  const done = daysSinceStart >= OXAL_BLOCK_DAYS;
  return { stage, startAt, lastAt, daysSinceStart, daysSinceLast, done };
}
/* Blendet das Oxal-Block-Badge nach konfigurierbarer Anzahl Tage seit Bedampfungsbeginn aus,
   sobald der Block abgeschlossen ist - läuft er noch, bleibt es unbegrenzt sichtbar. */
function oxalBlockVisible(c) {
  const info = oxalBlockInfo(c);
  if (!info || !info.done) return true;
  return info.daysSinceStart <= (window._oxalBlockShowDays || 40);
}
function oxalBlockLabel(c) {
  const info = oxalBlockInfo(c);
  if (!info) return '';
  let label = info.done ? `Block Stufe ${info.stage} abgeschlossen` : `Block Stufe ${info.stage}`;
  label += ` · Bedampfung vor ${info.daysSinceStart} Tagen`;
  if (info.daysSinceLast !== info.daysSinceStart) {
    label += ` · letzte Stufe vor ${info.daysSinceLast} Tagen`;
  }
  if (!info.done) label += ` (Tag ${info.daysSinceStart}/${OXAL_BLOCK_DAYS})`;
  return label;
}
/* Legt/erneuert automatisch eine Erinnerung für die nächste fällige Blockstufe an.
   Völker desselben Standorts mit demselben Fälligkeitsdatum landen dabei in
   EINER gemeinsamen Erinnerung (je Volk eine Zeile) statt in Dubletten. */
const OXAL_BLOCK_REMINDER_MARKER = '🧪 Blockbehandlung fällig';
const istBlockErinnerung = (r) => !!r.text && r.text.startsWith(OXAL_BLOCK_REMINDER_MARKER);
const blockZeile = (name, stage) => `• ${name}: Stufe ${stage}`;
/* Nummer der Zeile eines Volks. Von Hand Ergaenztes dahinter ("... (erst abends)") stoert nicht. */
function blockZeilenNr(zeilen, name, stage) {
  const anfang = blockZeile(name, stage);
  const passt = (z) => z.trim().startsWith(anfang) && !/^\d/.test(z.trim().slice(anfang.length));
  const genau = zeilen.findIndex((z)=>z.trim()===anfang);
  return genau>=0 ? genau : zeilen.findIndex(passt);
}
/* Nimmt ein Volk aus einer Sammel-Erinnerung (je Volk eine Zeile, Zuordnung ueber autoRefs seit
   v2.9.58, davor ueber Name und Standort). Alle anderen Zeilen bleiben, wie sie sind.
   Liefert null, wenn das Volk nicht vorkommt; leer = kein Volk mehr uebrig. */
function blockErinnerungOhne(r, colony) {
  const zeilen = r.text.split('\n');
  const refs = Array.isArray(r.autoRefs) ? r.autoRefs.filter(Boolean) : [];
  const eigene = refs.filter((x)=>x.colonyId===colony.id), bleiben = refs.filter((x)=>x.colonyId!==colony.id);
  let weg = eigene.length>0;
  eigene.forEach((x)=>{ const i=blockZeilenNr(zeilen, x.name, x.stage); if(i>0) zeilen.splice(i,1); });
  if(!weg && (r.apiaryId||'')===(colony.apiaryId||'')){
    const vergeben = new Set(bleiben.map((x)=>blockZeilenNr(zeilen, x.name, x.stage)));
    const i = zeilen.findIndex((z,nr)=>z.trim().startsWith(`• ${colony.name}: Stufe `) && !vergeben.has(nr));
    if(i>0){ zeilen.splice(i,1); weg = true; }
  }
  if(!weg) return null;
  return {...r, text:zeilen.join('\n'), autoRefs:bleiben, leer:!zeilen.some((z)=>z.trim().startsWith('•'))};
}
function blockErinnerungMit(r, colony, stage) {
  const zeilen = r.text.split('\n');
  const letzte = zeilen.reduce((nr,z,i)=>z.trim().startsWith('•')?i:nr, 0);
  zeilen.splice(letzte+1, 0, blockZeile(colony.name, stage));
  return {...r, text:zeilen.join('\n'),
    autoRefs:[...(Array.isArray(r.autoRefs)?r.autoRefs:[]), {colonyId:colony.id, name:colony.name, stage}]};
}
async function scheduleOxalBlockReminder(colony, fromDate, stage) {
  try {
    const reminders = await apiGet('./api/reminders');
    /* Volk aus allen bestehenden Auto-Erinnerungen entfernen (alter Stand) */
    for(const r of reminders){
      const ohne = istBlockErinnerung(r) && blockErinnerungOhne(r, colony);
      if(!ohne) continue;
      const {leer, ...neu} = ohne;
      if(leer) await api('DELETE','./api/reminders/'+r.id);
      else await api('PUT','./api/reminders/'+r.id,neu);
    }
    if(!stage || stage >= OXAL_BLOCK_MAX_STAGE) return; // 0 = Block zurueckgenommen, nur aufraeumen

    const settings = await apiGet('./api/settings').catch(()=>({}));
    const gapDays = parseInt(settings.oxalBlockGapDays || '4') || 4;
    const dueDate = addDays(fromDate, gapDays);

    /* Nach dem Aufräumen erneut laden: passende Sammel-Erinnerung (selber Standort,
       selbes Datum) suchen und das Volk dort ergänzen, statt eine neue anzulegen */
    const fresh = await apiGet('./api/reminders');
    const target = fresh.find((r)=>r.apiaryId===(colony.apiaryId||'') && r.dueDate===dueDate && istBlockErinnerung(r));
    if(target){
      await api('PUT','./api/reminders/'+target.id,blockErinnerungMit(target, colony, stage+1));
    } else {
      const apiaries = await apiGet('./api/apiaries').catch(()=>[]);
      const apiary = apiaries.find((a)=>a.id===colony.apiaryId);
      await api('POST','./api/reminders',{
        text: OXAL_BLOCK_REMINDER_MARKER+'\n'+blockZeile(colony.name, stage+1),
        autoRefs: [{colonyId:colony.id, name:colony.name, stage:stage+1}],
        apiaryId: colony.apiaryId||'',
        apiaryName: apiary?apiary.name:'',
        dueDate,
        remindDaysBefore: 0,
        createdAt: new Date().toISOString(),
      });
    }
  } catch(err) {
    showToast('⚠ Erinnerung für die nächste Blockstufe konnte nicht angelegt werden: '+err.message, 0);
  }
}

const ENTRY_TYPES = [
  'Durchsicht / Kontrolle', 'Varroabehandlung', 'Varroa-Zählung', 'Fütterung',
  'Schwarmkontrolle', 'Wanderung', 'Umweiselung', 'Sonstiges',
];

const OBS_OPTIONS = [
  ['queen_seen',    'Königin'],
  ['eggs_seen',     'Stifte'],
  ['larvae_seen',   'Larven / Maden'],
  ['swarm_open',    'Offene Schwarmzelle'],
  ['swarm_capped',  'Verdeckelte Schwarmzelle'],
  ['loech_brutnest','Löchriges Brutnest'],
];
/* Nur noch für die Anzeige alter, nicht mehr bearbeiteter Einträge (Schwarmstimmung/Wildbau
   liefen früher als einzelne Beobachtungs-Toggles, sind jetzt Auswahl-Buttons – siehe unten) */
const LEGACY_OBS_LABEL = {
  no_ss:'Keine SS', wildbau:'Wildbau',
  ss_stark:'Starke SS', ss_normal:'Normale SS', ss_gering:'Geringe SS',
};
const OBS_LABEL = {
  ...Object.fromEntries(OBS_OPTIONS),
  'oxal':        'Oxalsäure Bedampfung',
  'weiselprobe': 'Weiselprobe eingehängt',
  'kaefigung':   'Käfigung',
  'koeniginFrei':'Königin freigelassen',
  'futterkranzprobe':    'Futterkranzprobe',
  'koeniginabgedrueckt': 'Königin abgedrückt',
};
const SWARM_COUNT_KEYS = { swarm_open: 'swarm_open_count', swarm_capped: 'swarm_capped_count' };

/* ---------- Aktions-Buttons im Eintrag: einzeln ein-/ausschaltbar ---------- */
const ACTION_BTN_CONFIG = [
  {key:'demaree',      label:'Demaree'},
  {key:'hr',           label:'Honigraum (+ HR)'},
  {key:'weiselprobe',  label:'Weiselprobe'},
  {key:'oxal',         label:'Oxalsäure Bedampfung'},
  {key:'oxalblock',    label:'Oxalsäure-Block starten'},
  {key:'kaefigung',    label:'Käfigung'},
  {key:'koeniginfrei', label:'Königin freigelassen'},
  {key:'fuettern',     label:'Fütterung'},
  {key:'wabentyp',     label:'+Wabe (Typ + Position)'},
  {key:'futterkranzprobe',    label:'Futterkranzprobe'},
  {key:'koeniginabgedrueckt', label:'Königin abgedrückt'},
];
/* Neue Aktions-Buttons, die standardmäßig AUS sind (erst in den Einstellungen aktivierbar) -
   Umkehrung der sonst üblichen "an, außer explizit auf false gesetzt"-Logik, siehe loadSettings(). */
const ACTION_BTN_DEFAULT_OFF = new Set(['futterkranzprobe','koeniginabgedrueckt']);
const POS_1_TO_12 = Array.from({length:12},(_,i)=>i+1);
/* Beobachtungen mit fester Werte-Auswahl statt einfachem Ein/Aus-Toggle:
   ein Button öffnet ein Auswahlfenster, der Button-Text zeigt die gewählte Stufe. */
const OBS_SELECT_CONFIG = [
  { key:'swarmmood', field:'swarmMood',   label:'Schwarmstimmung', idleLabel:'Schwarmstimmung', chipPrefix:'',
    optionsCore:[['stark','Starke SS'],['normal','Normale SS'],['gering','Geringe SS'],['keine','Keine SS']] },
  { key:'wildbau',   field:'wildbauLevel', label:'Wildbau', idleLabel:'Wildbau', chipPrefix:'Wildbau: ',
    optionsCore:[['gering','Gering'],['mittel','Mittel'],['stark','Stark']] },
  { key:'waben',     field:'wabenAnzahl',  label:'Anzahl Waben', idleLabel:'Anzahl Waben', chipPrefix:'Anzahl Waben: ',
    optionsCore: Array.from({length:12},(_,i)=>[String(i+1),String(i+1)]) },
];
/* Bewertungen Sanftmut/Volksstaerke/Futter: liegen in eigenen Spalten des Eintrags
   (temper/strength/food, '---' = nicht bewertet), erscheinen im Formular aber als
   Auswahl-Buttons bei den Beobachtungen. Ein verstecktes Feld gleichen Namens traegt
   den Wert, damit das Speichern unveraendert ueber die Formulardaten laeuft. */
const TEMPER_OPTIONS   = ['---','5 – sehr sanft','4 – sanft','3 – mittel','2 – lebhaft','1 – stechlustig'];
const STRENGTH_OPTIONS = ['---','5 – sehr stark','4 – stark','3 – mittel','2 – schwach','1 – sehr schwach'];
const FOOD_OPTIONS     = ['---','5 – Zu viel','4 – Gut','3 – Mittel','2 – Gering','1 – Nichts'];
const ENTRY_RATING_CONFIG = [
  { key:'temper',   field:'temper',   label:'Sanftmut',    options:TEMPER_OPTIONS },
  { key:'strength', field:'strength', label:'Volksstärke', options:STRENGTH_OPTIONS },
  { key:'food',     field:'food',     label:'Futter',      options:FOOD_OPTIONS },
];
function ratingBtnLabel(cfg, value) {
  return (value && value!=='---') ? `${cfg.label}: ${value}` : cfg.label;
}
function obsSelectLabel(cfg, value) {
  if(!value) return '';
  const found = cfg.optionsCore.find(([v])=>v===value);
  return cfg.chipPrefix + (found?found[1]:value);
}
/* Grobe Zuordnung alter Werte (vor dieser Umstellung) auf die neuen festen Stufen,
   nur für die Vorbelegung beim Bearbeiten bereits bestehender Einträge. */
function legacySwarmMoodFromObs(obsArr) {
  if(!obsArr) return '';
  if(obsArr.includes('no_ss')) return 'keine';
  if(obsArr.includes('ss_stark')) return 'stark';
  if(obsArr.includes('ss_normal')) return 'normal';
  if(obsArr.includes('ss_gering')) return 'gering';
  return '';
}
function legacyWildbauLevelFromStufe(stufe) {
  const n = parseInt(stufe)||0;
  if(!n) return '';
  if(n<=2) return 'gering';
  if(n===3) return 'mittel';
  return 'stark';
}
const WABE_TYPES = [
  ['MW','MW (Mittelwand)'],
  ['AW','AW (Ausgebaute Wabe)'],
  ['FW','FW (Futterwabe)'],
  ['BW','BW (Brutwabe)'],
  ['DW','DW (Drohnenwabe)'],
  ['PW','PW (Pollenwabe)'],
];
function wabeLabelParts(entries) {
  const anySwap = entries.some((e)=>e.action==='swap');
  const byType = {};
  entries.forEach((e)=>{ (byType[e.type]=byType[e.type]||[]).push(e); });
  const parts = Object.keys(byType).map((t)=>{
    const list = byType[t].slice().sort((a,b)=>a.pos-b.pos).map((e)=>String(e.pos));
    return t+' Pos'+list.join(',');
  });
  return {anySwap, text: parts.join(', ')};
}
/* Reine Textvariante (Suche, textContent) – ohne Farbe/Markup */
function wabeBtnLabel(entries) {
  if(!entries || !entries.length) return '+Wabe';
  const {anySwap, text} = wabeLabelParts(entries);
  return (anySwap?'⇄':'+')+'Wabe: '+text;
}
/* HTML-Variante für Button-/Chip-Anzeige: Tausch-Zeichen vorne statt „+“, farblich hervorgehoben */
function wabeBtnLabelHtml(entries) {
  if(!entries || !entries.length) return '+Wabe';
  const {anySwap, text} = wabeLabelParts(entries);
  const prefix = anySwap ? '<span class="wabe-swap-mark" title="Enthält mind. einen Wabentausch">⇄</span>' : '+';
  return prefix+'Wabe: '+esc(text);
}
function wabePosTypeGridHTML(entries) {
  return POS_1_TO_12.map((n)=>{
    const cur = entries.find((e)=>e.pos===n);
    return `<div class="wabe-pos-row">
      <span class="wabe-pos-label">Position ${n}</span>
      <select class="inp wabe-type-select" data-pos="${n}">
        <option value="">— keine —</option>
        ${WABE_TYPES.map(([v,l])=>`<option value="${v}" ${cur?.type===v?'selected':''}>${esc(l)}</option>`).join('')}
      </select>
      <label class="wabe-swap-lbl" title="Vorhandene Wabe an dieser Position austauschen, statt eine neue hinzuzufügen">
        <input type="checkbox" class="wabe-swap-check" data-pos="${n}" ${cur?.action==='swap'?'checked':''}> Tausch
      </label>
    </div>`;
  }).join('');
}
function readWabePosTypeGrid() {
  return [...document.querySelectorAll('.wabe-type-select')]
    .map((sel)=>{
      const pos=parseInt(sel.dataset.pos);
      const swapChk=document.querySelector(`.wabe-swap-check[data-pos="${pos}"]`);
      return {pos, type:sel.value, action: swapChk?.checked ? 'swap' : 'add'};
    })
    .filter((e)=>e.type)
    .sort((a,b)=>a.pos-b.pos);
}
function actionBtnHidden(key) {
  return (window._actionBtnVis && window._actionBtnVis[key]===false) ? 'hidden' : '';
}
function obsBtnHidden(key) {
  return (window._obsBtnVis && window._obsBtnVis[key]===false) ? 'hidden' : '';
}
/* Zuordnung Aktions-Button-Key -> DOM-id-Suffix (für Live-Umschalten, gilt für Einzel- "btn-" UND Sammeleintrag "mass-btn-") */
const ACTION_BTN_ID_SUFFIX = {
  demaree:'demaree', hr:'hr', weiselprobe:'weiselprobe', oxal:'oxal',
  oxalblock:'oxal-block', kaefigung:'kaefigung', koeniginfrei:'koenigin-frei',
  fuettern:'fuettern', wabentyp:'wabentyp',
  futterkranzprobe:'futterkranzprobe', koeniginabgedrueckt:'koenigin-abgedrueckt',
};
function applyButtonVisibilityLive() {
  ACTION_BTN_CONFIG.forEach((c)=>{
    const suffix=ACTION_BTN_ID_SUFFIX[c.key];
    ['btn-'+suffix,'mass-btn-'+suffix].forEach((id)=>{
      const el=document.getElementById(id);
      if(el) el.classList.toggle('hidden', window._actionBtnVis?.[c.key]===false);
    });
  });
  document.querySelectorAll('[data-obs]').forEach((btn)=>{
    const k=btn.dataset.obs;
    const hide = window._obsBtnVis?.[k]===false;
    const wrapper=btn.closest('.obs-swarm-row');
    if(wrapper) wrapper.classList.toggle('hidden', hide);
    else btn.classList.toggle('hidden', hide);
  });
  document.querySelectorAll('[data-obssel],[data-rating]').forEach((btn)=>{
    const k=btn.dataset.obssel||btn.dataset.rating;
    btn.classList.toggle('hidden', window._obsBtnVis?.[k]===false);
  });
  OBS_SELECT_CONFIG.forEach((c)=>{
    ['btn-'+c.key,'mass-btn-'+c.key].forEach((id)=>{
      const el=document.getElementById(id);
      if(el) el.classList.toggle('hidden', window._obsBtnVis?.[c.key]===false);
    });
  });
}
/* Popup: alle Aktions-/Beobachtungs-Buttons schnell ein-/ausschalten */
function openButtonManager() {
  openModal('Buttons ein-/ausblenden',`
    <label class="lbl form-section-label">Aktionen</label>
    <div class="check-list">
      ${ACTION_BTN_CONFIG.map((c)=>`<label class="check-item">
        <input type="checkbox" class="mgr-action-chk" data-key="${c.key}" ${window._actionBtnVis?.[c.key]!==false?'checked':''}><span>${esc(c.label)}</span>
      </label>`).join('')}
    </div>
    <label class="lbl form-section-label" style="margin-top:1rem">Beobachtungen</label>
    <div class="check-list">
      ${[...OBS_OPTIONS,...OBS_SELECT_CONFIG.map((c)=>[c.key,c.label]),...ENTRY_RATING_CONFIG.map((c)=>[c.key,c.label])].map(([k,l])=>`<label class="check-item">
        <input type="checkbox" class="mgr-obs-chk" data-key="${k}" ${window._obsBtnVis?.[k]!==false?'checked':''}><span>${esc(l)}</span>
      </label>`).join('')}
    </div>`,
    async(data,close)=>{
      const payload={};
      document.querySelectorAll('.mgr-action-chk').forEach((chk)=>{ payload['actionBtn_'+chk.dataset.key]=chk.checked?'true':'false'; });
      document.querySelectorAll('.mgr-obs-chk').forEach((chk)=>{ payload['obsBtn_'+chk.dataset.key]=chk.checked?'true':'false'; });
      await api('POST','./api/settings',payload);
      await loadSettings();
      applyButtonVisibilityLive();
      close();
    },null);
}


/* ---------- Alle-Völker Spaltenkonfiguration ---------- */
const ALL_COLS = [
  {key:'showStatus',   label:'Zustand (Farb-Dot)',         def:true},
  {key:'showFlags',    label:'⚠ Umweiselung / ⭐ Nachzucht', def:true},
  {key:'showApiary',   label:'Standort',                   def:true},
  {key:'showQueenYear',label:'Königin Jahr (Farb-Badge)',   def:true},
  {key:'showQueenNr',  label:'Königin Nummer',              def:true},
  {key:'showQueenGen', label:'Königin Generation',          def:true},
  {key:'showSource',   label:'Herkunft',                   def:false},
  {key:'showHr',       label:'Honigräume',         def:true},
  {key:'showDemaree',  label:'Demaree-Status',              def:true},
  {key:'showOxalBlock',label:'Oxalsäure-Blockbehandlung',   def:true},
  {key:'showUmlarv',   label:'Königinnenzucht (Schlupf/Eilage)', def:true},
  {key:'showWeisel',   label:'Weiselprobe',                def:true},
  {key:'showKaef',     label:'Käfigung',                   def:true},
  {key:'showLastEntry',label:'Letzter Eintrag (Datum)',    def:false},
  {key:'showNotes',    label:'Notizen (Kurzvorschau)',      def:false},
];
function getAllCols(settings) {
  const cfg = {};
  ALL_COLS.forEach(c => {
    /* Königin Jahr/Nr/Gen waren früher eine gemeinsame Spalte (showQueen) - deren alter
       Wert gilt, bis die neuen Einzelschalter einmal gespeichert wurden. */
    const stored = settings['allCol_'+c.key] ?? (c.key.startsWith('showQueen') ? settings.allCol_showQueen : undefined);
    cfg[c.key] = stored !== undefined ? stored === 'true' : c.def;
  });
  return cfg;
}

/* ---------- Honigräume ---------- */
const HR_MAX = 8; // hoechstens so viele Honigraeume pro Volk
function parseHR(colony) {
  try { return JSON.parse(colony.honigRaeume || '[]'); } catch(_) { return []; }
}
/* Honigraeume am Volk nach dem Speichern/Loeschen eines Eintrags. alt: was der Eintrag bisher
   angelegt hatte, neu: was er jetzt angibt. Neue kommen nach oben (Listenanfang).
   Nummer '--' = ohne Nummer: Davon darf ein Volk mehrere haben, zugeordnet wird uebers Datum.
   Doppelte Nummern werden mitgezaehlt: Gefragt wurde schon im Honigraum-Fenster (hrTreffer). */
function hrNachEintrag(hrs, alt, neu) {
  const nrVon = h=>h.nr||'--';
  const gleich = !!alt && !!neu && alt.nr===neu.nr;
  if(gleich && alt.date===neu.date) return {hrs, geaendert:false};
  const i = alt ? hrs.findIndex(h=>nrVon(h)===alt.nr && h.date===alt.date) : -1;
  const liste = hrs.slice();
  if(gleich){ if(i>=0) liste[i] = {...liste[i], date:neu.date}; return {hrs:liste, geaendert:i>=0}; }
  if(i>=0) liste.splice(i, 1, ...(neu ? [neu] : []));
  else if(neu){
    if(liste.length>=HR_MAX) return {hrs, geaendert:false, voll:true};
    liste.unshift(neu);
  } else return {hrs, geaendert:false};
  return {hrs:liste, geaendert:true};
}
/* Wo steht diese Nummer schon? "7" und "07" sind dieselbe, ohne Nummer gibt es keine Treffer.
   ohne: {id, nr, date} - dieser eine Honigraum zaehlt nicht mit (der, der gerade geaendert wird). */
function hrTreffer(voelker, nr, ohne) {
  const norm = n=>String(n||'').trim().toUpperCase().replace(/^0+(?=\d)/,'').replace(/^-*$/,'');
  const gesucht = norm(nr), treffer = [];
  if(!gesucht) return treffer;
  voelker.forEach(v=>{
    const hrs = parseHR(v);
    if(ohne && v.id===ohne.id){
      const i = hrs.findIndex(h=>(h.nr||'--')===ohne.nr && h.date===ohne.date);
      if(i>=0) hrs.splice(i,1);
    }
    hrs.filter(h=>norm(h.nr)===gesucht).forEach(h=>treffer.push({id:v.id, name:v.name, ort:v.apiaryName, date:h.date}));
  });
  return treffer;
}
/* hierId: Volk, das gerade offen ist */
const hrTrefferHTML = (nr, treffer, hierId) => `⚠ HR ${esc(nr)} ist schon vorhanden:<ul>${treffer.map(t=>
  `<li>${t.id===hierId ? 'an diesem Volk' : `<b>${esc(t.name)}</b>${t.ort?` (${esc(t.ort)})`:''}`}${t.date?`, seit ${fmtDate(t.date)}`:''}</li>`).join('')}</ul>`;
/* Hinweis im Honigraum-Fenster mit Knopf, um die Nummer trotzdem anzulegen */
function hrDoppeltHinweis(back, nr, treffer, hierId, trotzdem) {
  back.querySelector('.hr-doppelt')?.remove();
  const box = document.createElement('div');
  box.className = 'hr-doppelt'; box.setAttribute('role','alert');
  box.innerHTML = hrTrefferHTML(nr, treffer, hierId)+'<button type="button" class="btn btn-ghost btn-sm">Trotzdem anlegen</button>';
  box.querySelector('button').onclick = trotzdem;
  const inp = back.querySelector('[name=hrNr]');
  inp.after(box);
  inp.addEventListener('input', ()=>box.remove(), {once:true});
}
const hrNummern = (hrs) => hrs.slice().reverse().map(h => h.nr || '--').join(', ');
/* " (03, 07)" - leer, wenn die Nummern in den Einstellungen abgeschaltet sind */
const hrNummernText = (hrs) => hrs.length && window._showHrNrs !== false ? ` (${hrNummern(hrs)})` : '';
/* klasse: 'hr-badge' in der Voelkerliste, 'all-badge all-hr' in "Alle Voelker" */
function hrCountBadge(colony, klasse='hr-badge') {
  const hrs = parseHR(colony);
  if (!hrs.length) return '';
  const nrs = hrNummernText(hrs);
  return `<span class="${klasse}" title="Honigräume: ${esc(hrNummern(hrs))}">🍯 ${hrs.length}${nrs?`<span class="hr-nrs">${esc(nrs)}</span>`:''}</span>`;
}

/* ---------- Königin-Farben ---------- */
const QUEEN_COLOR_NAME  = { '1':'Weiß','6':'Weiß','2':'Gelb','7':'Gelb','3':'Rot','8':'Rot','4':'Grün','9':'Grün','5':'Blau','0':'Blau' };
const QUEEN_COLOR_CLASS = { '1':'white','6':'white','2':'yellow','7':'yellow','3':'red','8':'red','4':'green','9':'green','5':'blue','0':'blue' };
const QUEEN_HEX  = { white:'#ffffff', yellow:'#f5c518', red:'#e03131', green:'#2f9e44', blue:'#1971c2' };
const QUEEN_TEXT = { white:'#241f17', yellow:'#241f17', red:'#ffffff', green:'#ffffff', blue:'#ffffff' };
const queenColorForYear = (y) => (y ? (QUEEN_COLOR_NAME[String(y).slice(-1)] || '') : '');
const queenClass        = (y) => (y ? (QUEEN_COLOR_CLASS[String(y).slice(-1)] || '') : '');

function queenYearBadge(year) {
  if (!year || year === 'unbekannt') return year === 'unbekannt' ? '<span class="qbadge q-unknown">?</span>' : '';
  const c = queenClass(year);
  const yy = String(year).slice(-2);
  return c ? `<span class="qbadge q-${c}" title="${esc(queenColorForYear(year))}">${yy}</span>` : yy;
}

function queenInfoLine(c) {
  if (!c.queenYear && !c.queenNr) return 'Keine Königin-Angabe';
  const nr    = c.queenNr  ? `(${esc(c.queenNr)}) ` : '';
  const f0    = c.queenGen === 'F0' ? ' 👑' : '';
  const badge = queenYearBadge(c.queenYear);
  const gen   = c.queenGen ? ` <span class="queen-gen">${esc(c.queenGen)}</span>` : '';
  const src   = '';
  return `Königin ${nr}${badge}${gen}${f0}${src}`;
}

/* istNeu: nur bei einem neuen Volk das laufende Jahr vorschlagen - bei einem bestehenden
   ohne Jahresangabe wuerde es sonst beim naechsten Speichern still eingetragen. */
function queenYearField(selectedYear, selectedNr, istNeu) {
  const cur = new Date().getFullYear();
  const years = [cur, cur-1, cur-2, cur-3];
  let sel = selectedYear ? String(selectedYear) : (istNeu ? String(cur) : '');
  if (sel && sel !== 'unbekannt' && !years.map(String).includes(sel)) years.unshift(Number(sel));
  return `<label class="lbl">Königin Jahr</label>
    <select class="inp qyear-select" name="queenYear">
      ${sel===''?'<option value="" selected>— keine Angabe —</option>':''}
      <option value="unbekannt" ${sel==='unbekannt'?'selected':''}>— Unbekannt —</option>
      ${years.map((y) => {
        const c = queenClass(y);
        const bg = QUEEN_HEX[c]||'#fff', tx = QUEEN_TEXT[c]||'#241f17';
        return `<option value="${y}" data-q="${c}" style="background:${bg};color:${tx}" ${String(y)===sel?'selected':''}>${y} – ${esc(queenColorForYear(y))}</option>`;
      }).join('')}
    </select>
    <label class="lbl">Königin Nummer (2-stellig)</label>
    <input class="inp" name="queenNr" type="text" maxlength="2" pattern="[0-9]{0,2}" placeholder="z. B. 07" value="${esc(selectedNr??'')}">`;
}
function wireQueenYearColor() {
  const sel = $('.qyear-select');
  if (!sel) return;
  const paint = () => {
    const opt = sel.options[sel.selectedIndex];
    const c = opt?.dataset.q;
    if (c) { sel.style.background = QUEEN_HEX[c]; sel.style.color = QUEEN_TEXT[c]; sel.style.fontWeight='700'; }
    else { sel.style.background=''; sel.style.color=''; sel.style.fontWeight=''; }
  };
  sel.onchange = paint; paint();
}

/* ---------- Umweiselung ---------- */
const REQUEUE_REASONS = ['Sanftmut','Schwarmlust','Wildbau','Volksstärke','Legeleistung','Alter der Königin','Krankheit','Sonstiges'];

function requeueBadge(colony) {
  if (!colony.requeueFlag) return '';
  const reasons = requeueParseReasons(colony);
  const tip = reasons.length ? reasons.join(', ') : '';
  return `<span class="requeue-badge" title="${esc(tip)}">⚠ Umweiselung${tip ? ': '+esc(tip) : ''}</span>`;
}
function breedBadge(colony) {
  if (!colony.breedFlag) return '';
  return `<span class="breed-badge">⭐ Nachzucht</span>`;
}

/* ---------- Umweiselungsliste (Startseiten-Button "Umweiselung") ----------
   Automatisch erkannte Kandidaten werden pro Kalenderjahr aus den Einträgen berechnet
   (nie gespeichert), gespeichert wird nur der Benutzer-Zustand je Jahr/Volk als JSON in
   settings.umweiselListe:
     { "2026": { "<colonyId>": { done, doneAt, removedCriteria:[...], manual:{reason,addedAt}|null, autoFlag } } }
   "Entfernen" merkt sich die zu dem Zeitpunkt erfüllten Kriterien - kommt später ein
   weiteres Kriterium dazu, taucht das Volk wieder auf. autoFlag = das requeueFlag am Volk
   wurde von der Liste gesetzt (und darf wieder entfernt werden, wenn die Kriterien wegfallen,
   z. B. weil ein Eintrag gelöscht wurde). */
const REQUEUE_CRITERIA = [
  { key:'swarm',    label:'Schwarmtrieb', min:3, reason:'Schwarmlust',
    test:(e,x)=> (e.obs||[]).some(o=>o==='swarm_open'||o==='swarm_capped'||o==='ss_stark'||o==='ss_normal'||o==='ss_gering')
                 || ['stark','normal','gering'].includes(x.swarmMood) },
  { key:'wildbau',  label:'Wildbau (mittel/stark)', min:2, reason:'Wildbau',
    test:(e,x)=> ['mittel','stark'].includes(x.wildbauLevel || legacyWildbauLevelFromStufe(x.wildbau_stufe)) },
  { key:'temper',   label:'Sanftmut ≤ mittel', min:3, reason:'Sanftmut',
    test:(e)=> /^[123]\b/.test(e.temper||'') },
  { key:'strength', label:'Volksstärke ≤ mittel', min:3, reason:'Volksstärke',
    test:(e)=> /^[123]\b/.test(e.strength||'') },
];
function requeueEntryExtra(e) {
  if(!e.obs_extra) return {};
  if(typeof e.obs_extra==='string'){ try{ return JSON.parse(e.obs_extra)||{}; }catch(_){ return {}; } }
  return e.obs_extra;
}
/* -> { year: { colonyId: { critKey: [datum, ...] } } } - nur erfüllte Kriterien (Schwelle erreicht) */
function requeueComputeAuto(entries, activeIds) {
  const hits = {};
  entries.forEach(e=>{
    if(!activeIds.has(e.colonyId) || !e.date) return;
    const y = String(e.date).slice(0,4);
    const x = requeueEntryExtra(e);
    REQUEUE_CRITERIA.forEach(c=>{
      if(!c.test(e,x)) return;
      ((hits[y] ||= {})[e.colonyId] ||= {})[c.key] ||= [];
      hits[y][e.colonyId][c.key].push(e.date);
    });
  });
  Object.values(hits).forEach(byCol=>Object.entries(byCol).forEach(([cid,byCrit])=>{
    REQUEUE_CRITERIA.forEach(c=>{
      if(byCrit[c.key] && byCrit[c.key].length<c.min) delete byCrit[c.key];
      else if(byCrit[c.key]) byCrit[c.key].sort();
    });
    if(!Object.keys(byCrit).length) delete byCol[cid];
  }));
  return hits;
}
function requeueLoadList(settings) {
  try { const l = JSON.parse(settings.umweiselListe || '{}'); return (l && typeof l==='object') ? l : {}; }
  catch(_) { return {}; }
}
/* Die Liste wird immer ganz gelesen, geaendert und ganz zurueckgeschrieben. Deshalb laufen alle
   Aenderungen nacheinander - bei zwei schnellen Tipps ging sonst einer verloren. */
let _rqKette = Promise.resolve();
function rqNacheinander(fn) {
  const lauf = _rqKette.then(fn);
  _rqKette = lauf.catch(()=>{});
  return lauf.then((v)=>v); // eigene Promise, sonst gilt ein Fehler als behandelt und niemand meldet ihn
}
const requeueSaveList = (list) => api('POST','./api/settings',{umweiselListe: JSON.stringify(list)});
/* Alle aktiven Voelker aller Standorte in EINEM Abruf */
async function ladeAlleVoelker() {
  const all = await apiGet('./api/colonies?alle=1');
  all.forEach(c=>{ c._apiaryName = c.apiaryName || ''; });
  return all;
}
/* Sichtbar = manuell hinzugefügt ODER mindestens ein erfülltes Kriterium, das beim
   letzten "Entfernen" noch nicht erfüllt war. */
function requeueItemVisible(item, met) {
  if(item?.manual) return true;
  const removed = item?.removedCriteria || [];
  return met.some(k=>!removed.includes(k));
}
/* "Erledigt" schließt alle offenen Jahre des Volks: Was über den Jahreswechsel offen blieb, steht
   in beiden Jahren, umgeweiselt wird aber nur einmal. */
function requeueErledigt(list, auto, id, datum) {
  new Set([...Object.keys(auto), ...Object.keys(list)]).forEach(y=>{
    const item = list[y]?.[id];
    if(item?.done || !requeueItemVisible(item, Object.keys(auto[y]?.[id]||{}))) return;
    (list[y] ||= {})[id] = {...(item||{}), done:true, doneAt:datum};
  });
}
/* "Wieder offen" nimmt genau das zurück: alle Jahre, die am selben Tag erledigt wurden */
function requeueWiederOffen(list, y, id) {
  const datum = list[y]?.[id]?.doneAt;
  Object.entries(list).forEach(([jahr,yl])=>{
    const item = yl[id];
    if(item?.done && (jahr===y || (datum && item.doneAt===datum))){ item.done = false; item.doneAt = ''; }
  });
}
/* Robust gegen kaputte/fremde Werte: Ein einzelnes Volk mit ungültigem requeueReasons
   darf nicht die ganze Völkerliste beim Rendern abbrechen lassen. */
function requeueParseReasons(c) { try { const r = JSON.parse((c && c.requeueReasons) || '[]'); return Array.isArray(r) ? r : []; } catch(_) { return []; } }

/* Wichtig: Einstellungen und Eintraege hier NIE mit "bei Fehler leer" laden - sonst wird
   bei einem Verbindungsaussetzer die ganze Liste durch eine leere ersetzt.
   Gleicht Liste (aktuelles Jahr) und requeueFlag an den Völkern ab. Läuft nach dem
   Speichern/Löschen von Einträgen und beim Öffnen der Liste - nur wenn der Button aktiv ist. */
async function syncRequeue(pre) {
  if(window._homeBtnVis && window._homeBtnVis.requeue===false) return null;
  const [settings, entries, colonies] = pre ? [pre.settings, pre.entries, pre.colonies] : await Promise.all([
    apiGet('./api/settings'),
    apiGet('./api/entries/all'),
    ladeAlleVoelker(),
  ]);
  const year = String(new Date().getFullYear());
  const auto = requeueComputeAuto(entries, new Set(colonies.map(c=>c.id)));
  const list = requeueLoadList(settings);
  const yl = list[year] ||= {};
  let listChanged = false;
  for(const c of colonies){
    const met = Object.keys(auto[year]?.[c.id] || {});
    let item = yl[c.id];
    const visible = requeueItemVisible(item, met);
    const active = visible && !item?.done;
    const visibleAuto = met.filter(k=>!(item?.removedCriteria||[]).includes(k));
    if(c.requeueFlag && !active){
      if(item && (item.done || item.manual || item.removedCriteria?.length)){
        /* Liste gewinnt: erledigt/entfernt -> Markierung am Volk aufheben */
        await putColony(c,{...c,requeueFlag:0,requeueReasons:'[]',requeueNote:''});
      } else if(item?.autoFlag){
        /* Kriterien weggefallen (Eintrag gelöscht/geändert) */
        delete yl[c.id]; listChanged = true;
        await putColony(c,{...c,requeueFlag:0,requeueReasons:'[]',requeueNote:''});
      } else {
        /* Markierung von Hand am Volk (oder aus dem Vorjahr) -> als manueller Eintrag übernehmen */
        const rs = requeueParseReasons(c);
        const reason = [rs.join(', '), c.requeueNote||''].filter(Boolean).join(' – ') || 'Am Volk markiert';
        yl[c.id] = {...(item||{}), manual:{reason, addedAt:todayInput()}, done:false};
        listChanged = true;
      }
    } else if(active){
      const rs = requeueParseReasons(c);
      const want = [...new Set([...rs, ...visibleAuto.map(k=>REQUEUE_CRITERIA.find(x=>x.key===k).reason)])];
      if(visibleAuto.length && !item?.autoFlag && !c.requeueFlag){
        item = yl[c.id] = {...(item||{}), autoFlag:true}; listChanged = true;
      }
      if(!c.requeueFlag || want.length!==rs.length){
        await putColony(c,{...c,requeueFlag:1,requeueReasons:JSON.stringify(want)});
      }
    }
  }
  if(listChanged) await requeueSaveList(list);
  return list;
}
/* Nach dem Speichern/Löschen eines Eintrags: Fehler im Abgleich dürfen das Speichern nicht
   stören. Mit colonyId nur dieses eine Volk abgleichen (spart das Laden aller Einträge). */
function syncRequeueSafe(colonyId) { return rqNacheinander(()=>syncRequeueLauf(colonyId)); }
async function syncRequeueLauf(colonyId) {
  try {
    if(!colonyId) return void await syncRequeue();
    if(window._homeBtnVis && window._homeBtnVis.requeue===false) return;
    const [settings, entries, colony] = await Promise.all([
      apiGet('./api/settings'),
      apiGet('./api/entries?colonyId='+colonyId),
      apiGet('./api/colonies/'+colonyId),
    ]);
    if(colony && !colony.archived) await syncRequeue({settings, entries, colonies:[colony]});
  } catch(_) {}
}

async function renderRequeue() {
  const veraltet = ansichtBeginnt();
  setHeader('Umweiselung', true);
  let settings, entries, colonies;
  const synced = await rqNacheinander(async()=>{
    if(veraltet()) return null;
    [settings, entries, colonies] = await Promise.all([
      apiGet('./api/settings'),
      apiGet('./api/entries/all'),
      ladeAlleVoelker(),
    ]);
    return veraltet() ? null : syncRequeue({settings, entries, colonies}).catch(()=>null);
  });
  if(veraltet()) return;
  const list = synced || requeueLoadList(settings);
  const colById = Object.fromEntries(colonies.map(c=>[c.id,c]));
  const auto = requeueComputeAuto(entries, new Set(colonies.map(c=>c.id)));
  const curYear = String(new Date().getFullYear());
  const years = [...new Set([curYear, ...Object.keys(auto), ...Object.keys(list)])].sort().reverse();

  const sections = years.map(y=>{
    const ids = new Set([...Object.keys(auto[y]||{}), ...Object.keys(list[y]||{})]);
    const rows = [...ids].filter(id=>colById[id]).map(id=>{
      const item = list[y]?.[id];
      const crit = auto[y]?.[id] || {};
      if(!requeueItemVisible(item, Object.keys(crit))) return null;
      return {id, c:colById[id], item, crit};
    }).filter(Boolean).sort((a,b)=>(!!a.item?.done - !!b.item?.done) || a.c.name.localeCompare(b.c.name,'de',{numeric:true}));
    if(!rows.length && y!==curYear) return '';
    const openCount = rows.filter(r=>!r.item?.done).length;
    return `<details class="rq-year" ${y===curYear?'open':''}>
      <summary class="section-h rq-year-h">${y} <span class="muted">(${openCount} offen${rows.length-openCount?`, ${rows.length-openCount} erl.`:''})</span></summary>
      ${rows.length ? `<ul class="rq-list">${rows.map(r=>`
        <li class="card rq-row ${r.item?.done?'rq-done':''}">
          <div class="rq-main" data-rq-open="${r.id}">
            <div class="card-title">${esc(r.c.name)} <span class="card-sub rq-apiary">· ${esc(r.c._apiaryName||'')}</span></div>
            <div class="rq-reasons">
              ${REQUEUE_CRITERIA.filter(k=>r.crit[k.key]).map(k=>`<span class="obs-chip rq-chip">${esc(k.label)} ${r.crit[k.key].length}×: ${r.crit[k.key].map(fmtDateShort).join(', ')}</span>`).join('')}
              ${r.item?.manual?`<span class="obs-chip rq-chip rq-chip-manual">✎ ${esc(r.item.manual.reason)}</span>`:''}
            </div>
            ${r.item?.done?`<div class="muted" style="font-size:.78rem">erledigt${r.item.doneAt?' am '+fmtDate(r.item.doneAt):''}</div>`:''}
          </div>
          <div class="rq-actions">
            ${r.item?.done
              ? `<button type="button" class="btn btn-ghost btn-sm" data-rq-undo="${y}|${r.id}" title="Wieder offen">↺</button>`
              : `<button type="button" class="btn btn-ghost btn-sm" data-rq-done="${y}|${r.id}" title="Erledigt">✓ erl.</button>`}
            <button type="button" class="btn btn-ghost btn-sm" data-rq-del="${y}|${r.id}" title="Aus der Liste entfernen">🗑</button>
          </div>
        </li>`).join('')}</ul>` : `<p class="muted">Keine Völker für ${y}.</p>`}
    </details>`;
  }).join('');

  app.innerHTML = `
    <div class="toolbar" style="justify-content:space-between;align-items:center">
      <span class="muted" style="font-size:.8rem">Automatisch: 3× Schwarmzellen/-stimmung · 2× Wildbau mittel/stark · 3× Sanftmut ≤ mittel · 3× Volksstärke ≤ mittel (je Jahr)</span>
    </div>
    <button type="button" class="btn btn-primary block" id="rq-add">+ Volk hinzufügen</button>
    ${sections}`;

  const mutate = (y, id, fn) => rqNacheinander(async() => {
    const l = requeueLoadList(await apiGet('./api/settings'));
    const vorher = JSON.stringify(l[curYear]?.[id]);
    fn(l);
    await requeueSaveList(l);
    /* erledigt/entfernt im laufenden Jahr -> Markierung am Volk aufheben */
    if(y===curYear || JSON.stringify(l[curYear]?.[id])!==vorher){
      const it = l[curYear]?.[id];
      const c = await apiGet('./api/colonies/'+id);
      const off = it?.done || !requeueItemVisible(it, Object.keys(auto[curYear]?.[id]||{}));
      if(c && off && c.requeueFlag) await putColony(c,{...c,requeueFlag:0,requeueReasons:'[]',requeueNote:''});
    }
    if(nav.view==='requeue') renderRequeue();
  });
  const split = (v)=>v.split('|');
  app.querySelectorAll('[data-rq-open]').forEach(el=>el.onclick=()=>{
    const c = colById[el.dataset.rqOpen];
    go('colony',{colonyId:c.id, apiaryId:c.apiaryId, from:'requeue', fromParams:{restoreScrollY:window.scrollY}});
  });
  app.querySelectorAll('[data-rq-done]').forEach(b=>b.onclick=()=>{ const [y,id]=split(b.dataset.rqDone);
    mutate(y,id,(l)=>requeueErledigt(l, auto, id, todayInput())); });
  app.querySelectorAll('[data-rq-undo]').forEach(b=>b.onclick=()=>{ const [y,id]=split(b.dataset.rqUndo);
    mutate(y,id,(l)=>requeueWiederOffen(l, y, id)); });
  app.querySelectorAll('[data-rq-del]').forEach(b=>b.onclick=()=>{ const [y,id]=split(b.dataset.rqDel);
    if(!confirm(`${colById[id]?.name||'Volk'} aus der Umweiselungsliste ${y} entfernen?`)) return;
    mutate(y,id,(l)=>{ const it=(l[y] ||= {})[id] ||= {}; it.removedCriteria=Object.keys(auto[y]?.[id]||{}); it.manual=null; it.done=false; it.doneAt=''; }); });
  $('#rq-add').onclick=()=>{
    const opts = colonies.slice().sort((a,b)=>a.name.localeCompare(b.name,'de',{numeric:true}))
      .map(c=>[c.id, `${c.name} (${c._apiaryName||''})`]);
    openModal('Volk zur Umweiselung hinzufügen', `
      ${selectField('Volk','colonyId','',[['','— bitte wählen —'],...opts])}
      ${textareaField('Begründung','reason','')}`,
      async(data,close)=>{
        if(!data.colonyId) return alert('Bitte ein Volk auswählen.');
        if(!data.reason.trim()) return alert('Bitte eine Begründung eingeben.');
        await rqNacheinander(async()=>{
          const l = requeueLoadList(await apiGet('./api/settings'));
          const yl = l[curYear] ||= {};
          yl[data.colonyId] = {...(yl[data.colonyId]||{}), manual:{reason:data.reason.trim(), addedAt:todayInput()}, done:false, doneAt:''};
          await requeueSaveList(l);
        });
        const c = await apiGet('./api/colonies/'+data.colonyId);
        const rs = requeueParseReasons(c);
        await putColony(c,{...c, requeueFlag:1,
          requeueReasons:JSON.stringify([...new Set([...rs,'Sonstiges'])]),
          requeueNote: c.requeueNote || data.reason.trim()});
        close(); if(nav.view==='requeue') renderRequeue();
      }, null);
  };
}

/* ---------- Theme ---------- */
const currentTheme = () => { try { return localStorage.getItem('imkerei-theme')||'system'; } catch(_){return'system';} };
function applyTheme(t) {
  try {
    if (t==='system') { localStorage.removeItem('imkerei-theme'); document.documentElement.removeAttribute('data-theme'); }
    else { localStorage.setItem('imkerei-theme',t); document.documentElement.setAttribute('data-theme',t); }
  } catch(_){}
}

/* ---------- Fotos ---------- */
function resizeImage(file, maxSize=1280, quality=0.82) {
  return new Promise((resolve,reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      let {width,height} = img;
      if (width>maxSize||height>maxSize) {
        if (width>=height){height=Math.round(height*maxSize/width);width=maxSize;}
        else{width=Math.round(width*maxSize/height);height=maxSize;}
      }
      const c = document.createElement('canvas');
      c.width=width; c.height=height;
      const ctx = c.getContext('2d');
      ctx.fillStyle='#fff'; ctx.fillRect(0,0,width,height); // JPEG kennt keine Transparenz, sie wuerde schwarz
      ctx.drawImage(img,0,0,width,height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => b?resolve(b):reject(new Error('Bild fehlerhaft')),'image/jpeg',quality);
    };
    img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('Bild nicht lesbar'));};
    img.src=url;
  });
}
/* Laufende Foto-Arbeit (Verkleinern, Hochladen, Milben zaehlen) am Formular vermerken:
   "Speichern" wartet darauf, sonst fehlt das Foto am Eintrag (siehe openModal).
   pruefen: danach nicht von selbst speichern, das Ergebnis soll erst angesehen werden. */
async function fotoArbeit(el, fn, pruefen=false) {
  const stand = el?.closest('.modal-back')?._fotos;
  if (!stand) return fn();
  stand.laufend++;
  if (pruefen) stand.zaehlt++;
  try { return await fn(); } finally { stand.laufend--; if (pruefen) stand.zaehlt--; }
}
async function uploadPhoto(file, highRes=false) {
  const blob = highRes ? await resizeImage(file, 3000, 0.92) : await resizeImage(file);
  const {id} = await api('POST','./api/photos',blob,true);
  return id;
}
/* ---------- Automatische Varroa-Zaehlung (static/varroa.js) ----------
   Gemeinsam fuer den Varroa-Dialog und "🔍 Varroa" im Eintragsformular.
   Zaehlt, zeigt das markierte Bild in autoEl und traegt die Zahl in countInp
   ein. Hochgeladen wird erst beim Speichern (varroaAutoUpload), sonst bliebe
   bei "Abbrechen" ein verwaistes Foto auf dem Server. Welche Bilder gespeichert
   werden, waehlt man per Haken am Ergebnis: Original immer abgewaehlt, markiertes
   Bild vorgewaehlt, wenn die Einstellung varroaFotoSpeichern an ist (saveFotos).
   "Zaehlung verwerfen" stellt das Zahlfeld wieder her und ruft onDiscard.
   fromSaved: Foto haengt schon am Eintrag (nachtraeglich zaehlen) - dann kein
   Haken "Original speichern".
   Liefert undefined, wenn inzwischen ein neueres Foto gezaehlt wird (Ergebnis nicht uebernehmen). */
function varroaAutoCount(file, autoEl, ...rest) {
  return fotoArbeit(autoEl, () => varroaAutoCountLauf(file, autoEl, ...rest), true);
}
async function varroaAutoCountLauf(file, autoEl, countInp, saveFotos, prev, onDiscard, fromSaved) {
  /* Neueres Foto waehrend der Zaehlung gewaehlt: Das Ergebnis dieses Laufs verfaellt */
  const lauf = autoEl._zaehlLauf = (autoEl._zaehlLauf||0)+1;
  const ueberholt = () => autoEl._zaehlLauf !== lauf;
  if(prev?.markUrl) URL.revokeObjectURL(prev.markUrl);
  if(countInp && countInp.dataset.vorZaehlung === undefined) countInp.dataset.vorZaehlung = countInp.value;
  /* Steht noch die Zahl der vorigen Zaehlung im Feld, gehoert sie nicht zu diesem Foto */
  if(countInp && prev && prev.total !== null && countInp.value === String(prev.total)) countInp.value = countInp.dataset.vorZaehlung || '';
  autoEl.hidden = false;
  autoEl.innerHTML = '<p class="muted">🔍 Milben werden gezählt …</p>';
  try {
    // Immer HD - bei 1280 px sind Milben nur 3-5 px gross
    const blob = await resizeImage(file, 3000, 0.92);
    await new Promise(r => setTimeout(r, 30)); // Hinweis erst anzeigen, Zaehlen blockiert kurz
    const {result, canvas} = await Varroa.analyze(blob);
    if(ueberholt()) return undefined;
    if(result.noBoard){
      // Kein Varroa-Schieber im Bild (Tisch, Prospekt, Wabe ...) - keine Zahl vorschlagen,
      // das Foto laesst sich aber weiter (ohne Zaehlung) speichern
      autoEl.innerHTML = `<p class="varroa-auto-warn">⚠ Kein Varroa-Schieber erkannt – bitte selbst zählen.</p>
        <p class="varroa-auto-hint">Tipp: Windel möglichst ganz und von oben fotografieren.</p>
        ${fromSaved ? '' : `<div class="varroa-auto-opts">
          <label class="check-item cfg-check"><input type="checkbox" class="va-save-orig"> <span>Foto trotzdem speichern</span></label>
        </div>`}
        <button type="button" class="btn btn-ghost btn-sm va-discard">🗑 Verwerfen</button>`;
      const auto = {blob, marked: null, markUrl: null, total: null, el: autoEl};
      autoEl.querySelector('.va-discard').onclick = () => {
        autoEl.innerHTML = ''; autoEl.hidden = true;
        if(countInp) delete countInp.dataset.vorZaehlung;
        if(onDiscard) onDiscard();
      };
      return auto;
    }
    const marked = await Varroa.markedBlob(canvas, result);
    if(ueberholt()) return undefined;
    const markUrl = URL.createObjectURL(marked);
    if(countInp) countInp.value = result.total;
    autoEl.innerHTML = `
      <img src="${markUrl}" class="varroa-auto-img" alt="Markiertes Windelfoto">
      <p class="varroa-auto-hint"><b>${result.total}</b> Milben automatisch gezählt – bitte prüfen.
      Bild antippen zum Vergrößern · <span style="color:#00a8d8">blau</span> = Milbe,
      <span style="color:#d000d0">lila</span> = mehrere zusammen, abgedunkelt = nicht gezählt.</p>
      ${result.lowRes ? '<p class="varroa-auto-warn">⚠ Foto hat wenig Auflösung – die Zählung ist ungenau.</p>' : ''}
      <div class="varroa-auto-opts">
        <label class="check-item cfg-check"><input type="checkbox" class="va-save-mark" ${saveFotos?'checked':''}> <span>Markiertes Bild speichern</span></label>
        ${fromSaved ? '' : '<label class="check-item cfg-check"><input type="checkbox" class="va-save-orig"> <span>Original speichern</span></label>'}
      </div>
      <button type="button" class="btn btn-ghost btn-sm va-discard">🗑 Zählung verwerfen</button>`;
    autoEl.querySelector('img').onclick = () => openLightbox(markUrl, `${result.total} Milben automatisch gezählt`);
    const auto = {blob, marked, markUrl, total: result.total, el: autoEl};
    autoEl.querySelector('.va-discard').onclick = () => {
      URL.revokeObjectURL(markUrl);
      autoEl.innerHTML = ''; autoEl.hidden = true;
      if(countInp){ countInp.value = countInp.dataset.vorZaehlung || ''; delete countInp.dataset.vorZaehlung; }
      if(onDiscard) onDiscard();
    };
    return auto;
  } catch(err) {
    if(ueberholt()) return undefined;
    autoEl.innerHTML = `<p class="varroa-auto-warn">Automatische Zählung nicht möglich: ${esc(err.message)}</p>`;
    return null;
  }
}
/* Merkt sich je Bild die Foto-ID: Nach einem Fehler beim Speichern wird nichts doppelt hochgeladen,
   ein erst danach gesetzter Haken aber noch beruecksichtigt. */
async function varroaAutoUpload(auto) {
  const fotos = [], ids = auto.ids ||= {};
  const dazu = async(art, blob, caption) => {
    if(!auto.el.querySelector(`.va-save-${art}`)?.checked) return;
    ids[art] ||= (await api('POST','./api/photos',blob,true)).id;
    fotos.push({id:ids[art], caption});
  };
  await dazu('orig', auto.blob, auto.total === null ? 'Foto (HD)' : `Windelfoto – automatisch gezählt: ${auto.total}`);
  await dazu('mark', auto.marked, `Windelfoto markiert – ${auto.total} Milben`);
  return fotos;
}
function photoButtonsHTML(thumbsId='form-thumbs', allEntries, colonyId) {
  return `<label class="lbl">Fotos</label>
    <div class="photo-grid" id="${thumbsId}"></div>
    <div class="photo-row">
      <label class="btn btn-photo">📷 Kamera<input type="file" accept="image/*" capture="environment" class="photo-input" hidden></label>
      <label class="btn btn-photo">🖼 Galerie<input type="file" accept="image/*" multiple class="photo-input" hidden></label>
      <label class="btn btn-photo btn-sm photo-btn-hd" title="Foto in höherer Auflösung speichern - z. B. damit Varroamilben besser erkennbar sind">🔍 Varroa<input type="file" accept="image/*" capture="environment" class="photo-input photo-input-hd" hidden></label>
    </div>`;
}

/* Punkt 2: Foto verschieben */
/* onVarroa: wenn gesetzt, geht ein "🔍 Varroa"-Foto an die automatische Zaehlung
   statt direkt hochgeladen zu werden (nur im Eintragsformular am Volk). */
function wirePhotos(photos, thumbsId='form-thumbs', allEntries, currentEntryId, onVarroa) {
  const container = $('#'+thumbsId);
  const draw = () => {
    container.innerHTML = photos.map((p,i)=>`
      <div class="photo-card">
        <div class="thumb-wrap"><img class="thumb" src="${photoURL(p.id)}">
          <button class="thumb-del" type="button" data-i="${i}">✕</button>
          ${allEntries && allEntries.length > 1 ? `<button class="thumb-move" type="button" data-i="${i}" title="Zu anderem Eintrag verschieben">↗</button>` : ''}
          ${onVarroa && !/^Windelfoto markiert/.test(p.caption||'') ? `<button class="thumb-count" type="button" data-i="${i}" title="Milben auf diesem Foto automatisch zählen">🔍 zählen</button>` : ''}
        </div>
        <input class="cap-inp" data-i="${i}" placeholder="Beschreibung (optional)" value="${esc(p.caption||'')}">
      </div>`).join('');
    container.querySelectorAll('.thumb-del').forEach((b)=>b.onclick=()=>{photos.splice(+b.dataset.i,1);draw();});
    container.querySelectorAll('.cap-inp').forEach((inp)=>inp.oninput=()=>{photos[+inp.dataset.i].caption=inp.value;});
    // Schon gespeichertes Foto nachtraeglich zaehlen (gleiche Zaehlung wie "🔍 Varroa")
    container.querySelectorAll('.thumb-count').forEach((b)=>b.onclick=async()=>{
      const labels=[...document.querySelectorAll('.btn-photo'), ...container.querySelectorAll('.thumb-count')];
      labels.forEach((l)=>l.classList.add('busy'));
      try{
        /* Schon das Laden als Foto-Arbeit anmelden: "Speichern" wartet dann, und wer das Formular
           vorher schliesst, bekommt die Zahl nicht in den naechsten Eintrag. */
        await fotoArbeit(container, async()=>{
          const blob = await (await apiGet(photoURL(photos[+b.dataset.i].id))).blob();
          if(container.isConnected) await onVarroa(new File([blob], 'foto.jpg', {type: blob.type || 'image/jpeg'}), true);
        }, true);
      } catch(err){ alert('Zählung nicht möglich: '+err.message); }
      finally { labels.forEach((l)=>l.classList.remove('busy')); }
    });
    container.querySelectorAll('.thumb-move').forEach((b)=>b.onclick=()=>{
      const photo = photos[+b.dataset.i];
      const others = (allEntries||[]).filter(e => e.id !== currentEntryId);
      openModal('Foto verschieben',`
        <p class="muted">Zu welchem Eintrag soll das Foto verschoben werden?</p>
        ${selectField('Eintrag','targetEntryId',others[0]?.id||'',others.map(e=>[e.id,`${fmtDate(e.date)} – ${e.type||'Eintrag'}`]))}`,
        async(data,close)=>{
          const target = others.find(e=>e.id===data.targetEntryId);
          if(!target) return;
          const newPhotos = [...(target.photos||[]), photo];
          await putEintrag(kopie(target), {...target, photos: newPhotos});
          target.photos = newPhotos; // sonst ueberschreibt das naechste Verschieben dieses Foto
          const i = photos.indexOf(photo);
          if(i>=0) photos.splice(i, 1);
          draw();
          close();
        },null);
    });
  };
  const formular = container.closest('.modal-back') || document;
  formular.querySelectorAll('.photo-input').forEach((inp)=>inp.onchange=async(ev)=>{
    const labels=[...formular.querySelectorAll('.btn-photo')];
    labels.forEach((l)=>l.classList.add('busy'));
    const highRes = inp.classList.contains('photo-input-hd');
    if(highRes && onVarroa && ev.target.files[0]){
      const f = ev.target.files[0];
      ev.target.value='';
      try{ await onVarroa(f); } finally { labels.forEach((l)=>l.classList.remove('busy')); }
      return;
    }
    await fotoArbeit(container, async()=>{
      for(const f of [...ev.target.files]){
        try{const id=await uploadPhoto(f, highRes);photos.push({id,caption:''});}
        catch(err){ if(formular._fotos) formular._fotos.fehler++; alert('Foto-Fehler: '+err.message); }
      }
      ev.target.value=''; draw();
    });
    labels.forEach((l)=>l.classList.remove('busy'));
  });
  draw();
}

/* ---------- Beobachtungs-Toggles ---------- */
function obsTogglesHTML(selected, swarmCounts, selectValues, ratingValues) {
  return `<label class="lbl">Beobachtungen</label>
    <div class="obs-toggles">${OBS_OPTIONS.map(([k,l])=>{
      const isSwarm = k in SWARM_COUNT_KEYS;
      const count = swarmCounts?(swarmCounts[SWARM_COUNT_KEYS[k]]||0):0;
      if (isSwarm) return `<div class="obs-swarm-row ${obsBtnHidden(k)}">
          <button type="button" class="obs-btn ${selected.has(k)?'on':''}" data-obs="${k}">${esc(l)}</button>
          <div class="swarm-counter ${selected.has(k)?'':'hidden'}" data-counter="${k}">
            <button type="button" class="cnt-btn" data-cnt-dec="${k}">−</button>
            <span class="cnt-val" data-cnt-val="${k}">${count}</span>
            <button type="button" class="cnt-btn" data-cnt-inc="${k}">+</button>
          </div></div>`;
      return `<button type="button" class="obs-btn ${obsBtnHidden(k)} ${selected.has(k)?'on':''}" data-obs="${k}">${esc(l)}</button>`;
    }).join('')}${OBS_SELECT_CONFIG.map((cfg)=>{
      const val=selectValues?.[cfg.field]||'';
      const label=val ? obsSelectLabel(cfg,val) : cfg.idleLabel;
      return `<button type="button" class="obs-btn ${obsBtnHidden(cfg.key)} ${val?'on':''}" data-obssel="${cfg.key}">${esc(label)}</button>`;
    }).join('')}${ratingValues ? ENTRY_RATING_CONFIG.filter((cfg)=>cfg.field in ratingValues).map((cfg)=>{
      const val=ratingValues[cfg.field]||'---';
      return `<button type="button" class="obs-btn ${obsBtnHidden(cfg.key)} ${val!=='---'?'on':''}" data-rating="${cfg.key}">${esc(ratingBtnLabel(cfg,val))}</button>`+
        `<input type="hidden" name="${cfg.field}" value="${esc(val)}">`;
    }).join('') : ''}</div>`;
}
function wireObs(selected, swarmCounts, selectValues) {
  document.querySelectorAll('[data-obs]').forEach((b)=>b.onclick=()=>{
    const k=b.dataset.obs;
    if(selected.has(k)){selected.delete(k);b.classList.remove('on');}
    else{
      selected.add(k);b.classList.add('on');
      if(k in SWARM_COUNT_KEYS&&swarmCounts){
        const ck=SWARM_COUNT_KEYS[k];
        if(!swarmCounts[ck])swarmCounts[ck]=1;
        const v=document.querySelector(`[data-cnt-val="${k}"]`);
        if(v)v.textContent=swarmCounts[ck];
      }
    }
    const counter=document.querySelector(`[data-counter="${k}"]`);
    if(counter)counter.classList.toggle('hidden',!selected.has(k));
  });
  if(swarmCounts){
    document.querySelectorAll('[data-cnt-inc]').forEach((b)=>b.onclick=()=>{
      const k=b.dataset.cntInc,ck=SWARM_COUNT_KEYS[k];
      swarmCounts[ck]=(swarmCounts[ck]||0)+1;
      document.querySelector(`[data-cnt-val="${k}"]`).textContent=swarmCounts[ck];
    });
    document.querySelectorAll('[data-cnt-dec]').forEach((b)=>b.onclick=()=>{
      const k=b.dataset.cntDec,ck=SWARM_COUNT_KEYS[k];
      swarmCounts[ck]=Math.max(0,(swarmCounts[ck]||0)-1);
      document.querySelector(`[data-cnt-val="${k}"]`).textContent=swarmCounts[ck];
    });
  }
  document.querySelectorAll('[data-rating]').forEach((btn)=>{
    const cfg=ENTRY_RATING_CONFIG.find((c)=>c.key===btn.dataset.rating);
    const inp=btn.closest('form')?.querySelector(`input[type="hidden"][name="${cfg?.field}"]`);
    if(!cfg || !inp) return;
    btn.onclick=()=>{
      openModal(cfg.label,
        selectField(cfg.label,'ratingPick',inp.value||'---',cfg.options.map((t)=>[t,t])),
        (data,close)=>{
          inp.value=data.ratingPick||'---';
          btn.textContent=ratingBtnLabel(cfg,inp.value);
          btn.classList.toggle('on', inp.value!=='---');
          close(); return Promise.resolve();
        },null);
    };
  });
  if(selectValues){
    document.querySelectorAll('[data-obssel]').forEach((btn)=>{
      const cfg=OBS_SELECT_CONFIG.find((c)=>c.key===btn.dataset.obssel);
      if(!cfg) return;
      btn.onclick=()=>{
        openModal(cfg.label,
          selectField(cfg.label,cfg.field,selectValues[cfg.field]||'',[['','-'],...cfg.optionsCore]),
          (data,close)=>{
            selectValues[cfg.field]=data[cfg.field]||'';
            const val=selectValues[cfg.field];
            btn.textContent = val ? obsSelectLabel(cfg,val) : cfg.idleLabel;
            btn.classList.toggle('on', !!val);
            close(); return Promise.resolve();
          },null);
      };
    });
  }
}
function obsChipsHTML(obs, extraData) {
  const chips = (obs||[]).map((k)=>{
    const warn=(k==='swarm_open'||k==='swarm_capped')?' obs-chip-warn':'';
    const action=(k==='oxal'||k==='weiselprobe'||k==='kaefigung'||k==='futterkranzprobe'||k==='koeniginabgedrueckt')?' obs-chip-action':'';
    let label=OBS_LABEL[k]||LEGACY_OBS_LABEL[k]||k;
    if(extraData&&k in SWARM_COUNT_KEYS){const cnt=extraData[SWARM_COUNT_KEYS[k]];if(cnt&&cnt>0)label+=` (${cnt})`;}
    if(k==='wildbau'&&extraData?.wildbau_stufe){label+=` (Stufe ${extraData.wildbau_stufe})`;}
    return `<span class="obs-chip${warn}${action}">${esc(label)}</span>`;
  });
  OBS_SELECT_CONFIG.forEach((cfg)=>{
    const val=extraData?.[cfg.field];
    if(val) chips.push(`<span class="obs-chip obs-chip-action">${esc(obsSelectLabel(cfg,val))}</span>`);
  });
  if(extraData?.fuetterType){
    let fl = `🍯 ${extraData.fuetterType}`;
    if(extraData.fuetterMenge) fl += ` · ${mitKomma(extraData.fuetterMenge)} L`;
    chips.push(`<span class="obs-chip obs-chip-action">${esc(fl)}</span>`);
  }
  if(extraData?.gewicht){
    chips.push(`<span class="obs-chip obs-chip-action">⚖️ ${esc(String(extraData.gewicht).replace('.',','))} kg</span>`);
  }
  if(extraData?.wabenPositions && extraData.wabenPositions.length){
    chips.push(`<span class="obs-chip obs-chip-action">${wabeBtnLabelHtml(extraData.wabenPositions)}</span>`);
  }
  if(!chips.length) return '';
  return `<div class="obs-chips">${chips.join('')}</div>`;
}

/* ============================================================
   Router
   ============================================================ */
const app = $('#app');
const titleEl = $('#screen-title');
const backBtn = $('#back-btn');
let nav = { view:'apiaries', apiaryId:null, colonyId:null };

/* Neue App-Version ist da: neu laden, aber nicht mitten in einer Eingabe - dann erst,
   wenn das Formular zu ist bzw. bei der Rueckkehr auf die Startseite. */
let _neuLadenFaellig = false;
function ladeNeuWennFaellig() {
  if(!_neuLadenFaellig || document.querySelector('.modal-back')) return;
  if(nav.view!=='apiaries' && !(nav.view==='colony' || nav.view==='colonies' || nav.view==='all')) return;
  /* kurz warten: nach dem Schliessen eines Formulars laufen oft noch Folgeschritte */
  setTimeout(()=>{ if(!document.querySelector('.modal-back') && !_pendingReqs) window.location.reload(); else setTimeout(ladeNeuWennFaellig,1000); }, 300);
}

/* Schutz gegen Ueberholer: Wer schnell die Seite wechselt, darf nicht von der langsamer
   ladenden vorherigen Ansicht ueberschrieben werden. Jede Ansicht holt sich beim Start
   eine Nummer; veraltet() ist wahr, sobald danach eine andere Ansicht begonnen hat. */
let _ansichtNr = 0, _renderNr = 0;
function ansichtBeginnt() {
  const nr = ++_ansichtNr;
  return () => nr !== _ansichtNr;
}

function go(view, params={}) {
  if(window._leaveGuard && window._leaveGuard() && !confirm('Ohne zu speichern verlassen?')) return;
  window._leaveGuard = null;
  stopAutoRefresh();
  stopFvCooldownTimer();
  const restoreScrollY = params.restoreScrollY;
  const cleanParams = {...params};
  delete cleanParams.restoreScrollY;
  /* Scroll-/Such-Erinnerung nur gültig, wenn im selben go()-Aufruf explizit mitgegeben – sonst nicht versehentlich eine alte Position/Suche aus einer anderen Navigation übernehmen */
  if(view==='colony' && !('backScrollY' in cleanParams)) cleanParams.backScrollY = undefined;
  if(view==='apiaries' && !('searchQuery' in cleanParams)) cleanParams.searchQuery = undefined;
  if(view==='sirupcalc' && !('prefillTarget' in cleanParams)) cleanParams.prefillTarget = undefined;
  if(view==='sirupcalc' && !('prefillRatio' in cleanParams)) cleanParams.prefillRatio = undefined;
  if(!('from' in cleanParams)) cleanParams.from = undefined;
  if(!('fromParams' in cleanParams)) cleanParams.fromParams = undefined;
  nav={...nav,...cleanParams,view};
  if(view==='apiaries') ladeNeuWennFaellig();
  const fertig=render(), renderNr=_renderNr;
  fertig.then(()=>{
    if(renderNr!==_renderNr) return;
    if(typeof restoreScrollY === 'number'){
      /* doppelt verzögert: nach dem Setzen von innerHTML braucht der Browser einen Layout-Tick, bis die neue Höhe wirklich verfügbar ist */
      requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo(0,restoreScrollY)));
    } else window.scrollTo(0,0);
  });
}

/* ---------- Untere Navigationsleiste ---------- */
/* Zusaetzliche Ansichten, in denen ein Leisten-Button als "aktiv" gilt */
const BAR_ACTIVE_EXTRA = {
  varroacount:['varroahistory'], honeystir:['honeystirbatch'], abfuellung:['abfuelllos'],
  fuetterung:['sirupcalc','fuetterungsvorschlag'], waagen:['waage','waagenarchiv','waagenblatt'], settings:['beuten']
};
function homeBtnLabel(key) {
  const c = HOME_BTN_SIZE_CONFIG.find(x => x.key===key);
  return c ? c.label : key;
}
/* Sichtbare Buttons an einer Position, in der Reihenfolge der Einstellungen.
   Ausgeblendete Buttons erscheinen nirgends, Hilfe nur mit Setup-Portal. */
function homeBtnKeysAt(place) {
  return HOME_BTN_SIZE_CONFIG.map(c => c.key).filter(k =>
    homeBtnPlace(k)===place &&
    !(window._homeBtnVis && window._homeBtnVis[k]===false) &&
    (k!=='hilfe' || window._setupPortal));
}
function homeBtnGo(key) {
  if(key==='hilfe'){ window.location.href=setupPortalUrl(setupZiel,'/hilfe'); return; }
  go(key);
}
function barViewActive(key) {
  return nav.view===key || (BAR_ACTIVE_EXTRA[key]||[]).includes(nav.view);
}
function updateBottomNav() {
  const barKeys = homeBtnKeysAt('bar');
  const moreKeys = homeBtnKeysAt('more');
  let el = document.getElementById('bottom-nav');
  if(!barKeys.length && !moreKeys.length){
    if(el) el.remove();
    document.body.classList.remove('has-bottom-nav');
    return;
  }
  if(!el){
    el = document.createElement('nav');
    el.id = 'bottom-nav';
    el.className = 'bottom-nav';
    document.body.appendChild(el);
  }
  document.body.classList.add('has-bottom-nav');
  const startActive = ['apiaries','colonies','colony'].includes(nav.view);
  const moreActive = moreKeys.some(barViewActive);
  el.innerHTML =
    `<button type="button" class="bn-item${startActive?' active':''}" data-bar="start">${barIcon('home')}<span>Start</span></button>` +
    barKeys.map(k => `<button type="button" class="bn-item${barViewActive(k)?' active':''}" data-bar="${k}">${barIcon(k)}<span>${esc(HOME_BTN_BAR_LABEL[k]||homeBtnLabel(k))}</span></button>`).join('') +
    (moreKeys.length ? `<button type="button" class="bn-item${moreActive?' active':''}" data-bar="more">${barIcon('more')}<span>Mehr</span></button>` : '');
  el.querySelectorAll('.bn-item').forEach(b => b.onclick = () => {
    const k = b.dataset.bar;
    if(k==='start') go('apiaries');
    else if(k==='more') openMoreSheet();
    else homeBtnGo(k);
  });
}
/* "Mehr"-Menue: dieselben Kacheln wie oben auf der Startseite (gleiche Groesse/Farbe) */
function openMoreSheet() {
  const keys = homeBtnKeysAt('more');
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
    <div class="modal-head"><h2>Mehr</h2><button class="btn btn-ghost modal-close" aria-label="Schließen">✕</button></div>
    <div class="modal-body"><div class="toolbar home-toolbar more-sheet-grid">
      ${keys.map(k => `<button type="button" class="btn btn-ghost home-btn" data-home-key="${k}" style="${homeBtnSizeVars(k)}${homeBtnColorStyle(k)}"><span class="home-btn-icon">${HOME_BTN_ICON[k]||''}</span>${homeBtnLabelHTML(k, homeBtnLabel(k))}</button>`).join('')}
    </div></div></div>`;
  document.body.appendChild(back);
  const close = () => back.remove();
  back.querySelector('.modal-close').onclick = close;
  back.onclick = (e) => { if(e.target===back) close(); };
  back.querySelectorAll('[data-home-key]').forEach(b => b.onclick = () => { close(); homeBtnGo(b.dataset.homeKey); });
}
/* Statusbalken unter einer Standortkarte: Anteile ok/beobachten/Varroa?/schwach */
function apiaryStatusBarHTML(st) {
  if(!st) return '';
  const tot = (st.ok||0)+(st.watch||0)+(st.varroa||0)+(st.weak||0);
  if(!tot) return '';
  const seg = (k) => st[k] ? `<span class="sb-seg sb-${k}" style="flex:${st[k]}"></span>` : '';
  const lg = (k,t) => st[k] ? `<span class="sb-lg"><i class="sb-dot sb-${k}"></i>${st[k]} ${t}</span>` : '';
  return `<div class="status-bar">${seg('ok')}${seg('watch')}${seg('varroa')}${seg('weak')}</div>
    <div class="status-legend">${lg('ok','ok')}${lg('watch','beobachten')}${lg('varroa','Varroa?')}${lg('weak','schwach')}</div>`;
}

async function render() {
  const renderNr=++_renderNr;
  app.inert=false;
  const veraltet=ansichtBeginnt();
  try {
    await Promise.race([_einstellungenSpeichern, new Promise((r)=>setTimeout(r,3000))]);
    /* Nur beim ersten Mal auf die Einstellungen warten, danach im Hintergrund auffrischen -
       sonst kostet jeder Seitenwechsel einen Umlauf zusaetzlich. */
    if(_einstellungenDa) loadSettings().then(updateBottomNav);
    else await loadSettings();
    if(veraltet()) return;
    updateBottomNav();
    if(nav.view==='apiaries') return await renderApiaries();
    if(nav.view==='colonies') return await renderColonies();
    if(nav.view==='colony')   return await renderColony();
    if(nav.view==='all')      return await renderAll();
    if(nav.view==='archive')  return await renderArchive();
    if(nav.view==='settings') return await renderSettings();
    if(nav.view==='honey')       return await renderHoney();
    if(nav.view==='fuetterung')  return await renderFuetterung();
    if(nav.view==='gewicht')     return await renderGewicht();
    if(nav.view==='lastentries') return await renderLastEntries();
    if(nav.view==='varroacount') return await renderVarroaCount();
    if(nav.view==='varroahistory') return await renderVarroaHistory();
    if(nav.view==='sirupcalc') return await renderSirupCalc();
    if(nav.view==='fuetterungsvorschlag') return await renderFuetterungsvorschlag();
    if(nav.view==='honeystir') return await renderHoneyStir();
    if(nav.view==='honeystirbatch') return await renderHoneyStirBatch();
    if(nav.view==='abfuellung') return await renderAbfuellung();
    if(nav.view==='abfuelllos') return await renderAbfuellLos();
    if(nav.view==='verkauf') return await renderVerkauf();
    if(nav.view==='requeue') return await renderRequeue();
    if(nav.view==='waagen') return await renderWaagen();
    if(nav.view==='waage') return await renderWaage();
    if(nav.view==='waagenarchiv') return await renderWaagenArchiv();
    if(nav.view==='waagenblatt') return await renderWaagenblatt();
    if(nav.view==='beuten') return await renderBeuten();
  } catch(e) {
    if(renderNr!==_renderNr) return; // Fehler einer schon verlassenen Ansicht
    app.innerHTML=`<div class="banner-error">${esc(e.message)}
      <button class="btn btn-ghost btn-sm" onclick="location.reload()">Neu laden</button></div>`;
  }
}

backBtn.addEventListener('click',()=>{
  if(nav.from){ go(nav.from, nav.fromParams||{}); return; }
  if(nav.view==='colony'){ go('colonies',{apiaryId:nav.apiaryId,restoreScrollY:nav.backScrollY}); return; }
  if(nav.view==='honeystirbatch'){ go('honeystir'); return; }
  if(nav.view==='abfuelllos'){ go('abfuellung'); return; }
  if(['waage','waagenarchiv','waagenblatt'].includes(nav.view)){ go('waagen'); return; }
  if(nav.view==='beuten'){ go('settings'); return; }
  if(['waagen','colonies','settings','archive','all','honey','honeystir','abfuellung','verkauf','fuetterung','gewicht','lastentries','varroacount','varroahistory','sirupcalc','fuetterungsvorschlag','requeue'].includes(nav.view)) go('apiaries');
});

/* Update-Hinweis im Header (Setup-Portal installiert - Pi ODER
   Linux-Server - + wenn eine neuere Version vorliegt) - klein gehalten,
   damit normale Nutzer die Update-Seite nicht extra ansteuern muessen,
   um von einem verfuegbaren Update zu erfahren. */
let piUpdateAvailable=false;
let setupZiel={};
function updatePiUpdateBadge(){
  const el=document.getElementById('update-badge-tag');
  if(el) el.style.display=piUpdateAvailable?'':'none';
}
(async()=>{
  try{
    const r=await fetch('./api/platform');
    const d=await r.json();
    piUpdateAvailable=!!(d && d.setupPortal && d.updateAvailable);
    setupZiel=d||{};
    window._setupPortal=!!(d && d.setupPortal);
    updatePiUpdateBadge();
    updateBottomNav();
  }catch(_){}
})();

/* Header mit Version */
function setHeader(title,showBack){
  titleEl.textContent=title;
  backBtn.hidden=!showBack;
  let vEl=document.getElementById('app-version-tag');
  if(!vEl){
    vEl=document.createElement('span');
    vEl.id='app-version-tag';
    vEl.className='app-version-tag';
    titleEl.parentNode.insertBefore(vEl,titleEl.nextSibling);
  }
  vEl.textContent=APP_VERSION;
  let updEl=document.getElementById('update-badge-tag');
  if(!updEl){
    updEl=document.createElement('span');
    updEl.id='update-badge-tag';
    updEl.className='update-badge-tag';
    updEl.textContent='🔄 Update';
    updEl.title='Update verfügbar – antippen für Details';
    updEl.style.display='none';
    updEl.onclick=()=>{ window.location.href=setupPortalUrl(setupZiel,'/update'); };
    vEl.parentNode.insertBefore(updEl,vEl.nextSibling);
  }
  updatePiUpdateBadge();
  /* Datum oben rechts – nur auf Startseite */
  let dateEl=document.getElementById('header-date');
  if(!dateEl){
    dateEl=document.createElement('span');
    dateEl.id='header-date';
    dateEl.className='header-date';
    titleEl.parentNode.appendChild(dateEl);
  }
  const now=new Date();
  dateEl.textContent=now.toLocaleDateString('de-DE',{weekday:'short',day:'2-digit',month:'2-digit',year:'numeric'});
  dateEl.style.display='';
}

const BEETOWN_LOGO = `<svg class="brand-bee" viewBox="0 0 120 120" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
  <polygon points="60,6 108,33 108,87 60,114 12,87 12,33" fill="var(--honey,#f5a623)" opacity="0.18"/>
  <polygon points="60,6 108,33 108,87 60,114 12,87 12,33" fill="none" stroke="var(--honey,#f5a623)" stroke-width="4"/>
  <ellipse cx="60" cy="62" rx="16" ry="22" fill="#f5c518"/>
  <rect x="44" y="56" width="32" height="5" rx="2" fill="#333" opacity="0.7"/>
  <rect x="44" y="65" width="32" height="5" rx="2" fill="#333" opacity="0.7"/>
  <rect x="44" y="74" width="32" height="5" rx="2" fill="#333" opacity="0.7"/>
  <ellipse cx="42" cy="50" rx="13" ry="7" fill="rgba(150,210,255,0.75)" transform="rotate(-30 42 50)"/>
  <ellipse cx="78" cy="50" rx="13" ry="7" fill="rgba(150,210,255,0.75)" transform="rotate(30 78 50)"/>
  <circle cx="60" cy="40" r="10" fill="#f5c518"/>
  <circle cx="56" cy="38" r="2" fill="#333"/>
  <circle cx="64" cy="38" r="2" fill="#333"/>
  <line x1="56" y1="30" x2="50" y2="22" stroke="#333" stroke-width="2" stroke-linecap="round"/>
  <circle cx="50" cy="21" r="2.5" fill="#333"/>
  <line x1="64" y1="30" x2="70" y2="22" stroke="#333" stroke-width="2" stroke-linecap="round"/>
  <circle cx="70" cy="21" r="2.5" fill="#333"/>
</svg>`;

/* ---------- Betriebsname ---------- */
/* Liegt seit v2.9.63 in den Server-Einstellungen (gilt fuer alle Geraete). Frueher nur im
   Browser gespeichert - dieser Wert gilt weiter, bis in den Einstellungen gespeichert wird. */
function getApiaryName() {
  if (window._betriebsname != null) return window._betriebsname;
  try { return localStorage.getItem('beecheck-apiary-name') || ''; } catch(_){ return ''; }
}

const BETRIEB_FELDER = [['betrieb-inhaber','betriebInhaber'], ['betrieb-adresse','betriebAdresse'], ['betrieb-registernummer','betriebRegisternummer']];
/* Kopf für Ausdrucke: BeeTown-Logo, darunter die Angaben zum Betrieb. Leere Felder fallen weg. */
const IMKEREI_CSS = `
      .imkerei{margin-bottom:.35cm;line-height:1.35;overflow-wrap:break-word}
      .imkerei .marke{display:flex;align-items:center;gap:.2cm;font-size:15px;font-weight:700;margin-bottom:.15cm}
      .imkerei .marke small{font-size:10px} .imkerei svg{width:1.1cm;height:1.1cm;flex:none}`;
function imkereiKopf(settings) {
  const s = (key) => (settings[key] || '').trim();
  return `<div class="imkerei"><div class="marke">${BEETOWN_LOGO}<span>BeeTown <small>Imker-App</small></span></div>${[
    getApiaryName() && `<strong>${esc(getApiaryName())}</strong>`, esc(s('betriebInhaber')), esc(s('betriebAdresse')).replace(/\n/g, '<br>'),
    s('betriebRegisternummer') && 'Registernummer: ' + esc(s('betriebRegisternummer'))].filter(Boolean).join('<br>')}</div>`;
}

/* Logo und Server-Hinweise der Startseite. Nebensache: Haengt eine der Abfragen, erscheint die
   Startseite trotzdem - beim ersten Mal nach hoechstens 3 s, danach mit dem letzten Stand. */
let _startExtras = null, _logoStand = Date.now();
function startExtras() {
  const holen = async (url, opts, lesen) => {
    const abbruch = new AbortController(), timer = setTimeout(()=>abbruch.abort(), 10000);
    try { return await lesen(await fetch(url, {...opts, signal:abbruch.signal})); }
    catch(_) { return undefined; }
    finally { clearTimeout(timer); }
  };
  const laden = Promise.all([
    holen('./api/logo', {method:'HEAD'}, (r)=>r.ok),
    holen('./api/platform', {}, (r)=>r.ok ? r.json() : undefined),
  ]).then(([logoDa, pd])=>{
    _startExtras = {logoDa: logoDa ?? _startExtras?.logoDa ?? false, pd: pd ?? _startExtras?.pd ?? null};
  });
  const warten = new Promise((r)=>setTimeout(r, _startExtras ? 300 : 3000));
  return Promise.race([laden, warten]).then(()=>_startExtras || {logoDa:false, pd:null});
}

/* ---------- Standorte ---------- */
async function renderApiaries() {
  const veraltet = ansichtBeginnt();
  setHeader('BeeTown',false);
  const [apiaries, reminders, alleVoelker, {logoDa, pd}, waagenHinweise] = await Promise.all([
    apiGet('./api/apiaries'),
    apiGet('./api/reminders'),
    ladeAlleVoelker(),
    startExtras(),
    apiGet('./api/waagen_hinweise').catch(()=>[]),
  ]);
  if(veraltet()) return;
  const counts={};
  const bkCounts={};
  const statusCounts={};
  apiaries.forEach((a)=>{
    const cols = alleVoelker.filter(c=>c.apiaryId===a.id);
    counts[a.id] = cols.length;
    bkCounts[a.id] = cols.filter(c => isBkName(c.name)).length;
    /* Zustand je Standort fuer den Statusbalken (Tot/Aufgeloest zaehlen nicht mit) */
    const st={ok:0,watch:0,varroa:0,weak:0};
    cols.forEach(c=>{ const s=c.status||'ok'; if(s in st) st[s]++; });
    statusCounts[a.id]=st;
  });

  /* Der Zusatz an der Logo-URL aendert sich nur mit einem neuen Logo, sonst wuerde es jedes Mal neu geladen */
  const logoHTML = logoDa ? `<img class="brand-logo-custom" src="./api/logo?t=${_logoStand}" alt="Logo">` : '';

  const apiaryName = getApiaryName();

  /* USB-Backup-Warnung: nur Pi-Betrieb, wenn kein Stick als Backup-Ziel
     eingerichtet ist - ohne ihn liegen Backups nur auf der SD-Karte. */
  let usbWarningHTML='';
  let updateNoticeHTML='';
  let hilfeLinkHTML='';
  try{
    if(pd && pd.setupPortal){
      hilfeLinkHTML=`<button class="btn btn-ghost home-btn ${homeBtnHidden('hilfe')}" id="open-hilfe" title="Hilfe" style="${homeBtnSizeVars('hilfe')}${homeBtnColorStyle('hilfe')}"><span class="home-btn-icon">❓</span>${homeBtnLabelHTML('hilfe','Hilfe')}</button>`;
    }
    if(pd && pd.pi && pd.usbBackupMissing){
      usbWarningHTML=`<div class="banner-error" style="margin-bottom:1rem">
        <p style="margin:0">⚠️ Kein USB-Stick als Backup-Ziel eingerichtet – Backups liegen nur auf der SD-Karte.
        Bei einem Ausfall der SD-Karte sind dann <strong>alle</strong> Daten unwiderruflich verloren.</p>
        <a class="btn btn-ghost block" href="${setupPortalUrl(pd,'/backup')}">Jetzt einrichten</a>
      </div>`;
    }
    /* Hinweis NUR nach einem naechtlichen Auto-Update, nicht nach einem
       manuellen Update (dort stehen die Versionshinweise ja schon auf der
       Update-Seite selbst). pd.autoUpdatedVersion wird serverseitig
       ausschliesslich vom automatischen Update-Zweig gesetzt (siehe
       run_update_check_once() in imkerei_wifi_portal.py) - der Vergleich
       mit APP_VERSION stellt sicher, dass wirklich die gerade laufende
       Version gemeint ist (nicht ein alter Stand, falls zwischenzeitlich
       manuell auf eine andere Version gewechselt wurde). Einmalig
       anzeigen, "gesehen" wird direkt danach vermerkt. */
    let seenAutoUpdate=null;
    try{ seenAutoUpdate=localStorage.getItem('beetown-seen-auto-update'); }catch(_){}
    if(pd && pd.setupPortal && pd.autoUpdatedVersion && pd.autoUpdatedVersion===APP_VERSION
       && seenAutoUpdate!==pd.autoUpdatedVersion){
      const notes=(pd.latestVersionNotes||'').trim();
      updateNoticeHTML=`<div class="msg ok" style="margin-bottom:1rem">
        <p style="margin:0">🎉 <strong>BeeTown wurde über Nacht automatisch auf ${esc(APP_VERSION)} aktualisiert.</strong></p>
        ${notes?`<p style="margin:.5rem 0 0; white-space:pre-wrap; font-size:.9rem">${esc(notes)}</p>`:''}
      </div>`;
      try{ localStorage.setItem('beetown-seen-auto-update', pd.autoUpdatedVersion); }catch(_){}
    }
  }catch(_){}

  app.innerHTML=`
    ${updateNoticeHTML}
    ${usbWarningHTML}
    ${waagenHinweise.length?`<button type="button" class="wa-start-hinweis" id="start-waagen-hinweis">${waagenHinweise.map(h=>`<span>⚖️ <strong>${esc(h.voelker.join(' / '))}</strong> (${esc(h.waage)}): ${esc(h.texte.join(' '))}</span>`).join('')}</button>`:''}
    <div class="brand">
      ${BEETOWN_LOGO}
      <div class="brand-text-col">
        <span class="name">BeeTown <span class="name-sub">Imker-App</span></span>
        ${apiaryName ? `<span class="apiary-name-tag">${esc(apiaryName)}</span>` : ''}
      </div>
      ${logoHTML ? `<div class="brand-logo-wrap">${logoHTML}</div>` : ''}
    </div>
    <div class="toolbar home-toolbar">
      <button class="btn btn-ghost home-btn ${homeBtnHidden('all')}" id="open-all" style="${homeBtnSizeVars('all')}${homeBtnColorStyle('all')}"><span class="home-btn-icon">🐝</span>${homeBtnLabelHTML('all','Völker')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('honey')}" id="open-honey" style="${homeBtnSizeVars('honey')}${homeBtnColorStyle('honey')}"><span class="home-btn-icon">🍯</span>${homeBtnLabelHTML('honey','Ernte')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('honeystir')}" id="open-honeystir" style="${homeBtnSizeVars('honeystir')}${homeBtnColorStyle('honeystir')}"><span class="home-btn-icon"><img src="./icons/ruehren.svg" alt="" style="width:22px;height:22px;object-fit:contain"></span>${homeBtnLabelHTML('honeystir','Rühren')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('abfuellung')}" id="open-abfuellung" style="${homeBtnSizeVars('abfuellung')}${homeBtnColorStyle('abfuellung')}"><span class="home-btn-icon">🫙</span>${homeBtnLabelHTML('abfuellung','Abfüllung')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('verkauf')}" id="open-verkauf" style="${homeBtnSizeVars('verkauf')}${homeBtnColorStyle('verkauf')}"><span class="home-btn-icon">💰</span>${homeBtnLabelHTML('verkauf','Finanzen')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('fuetterung')}" id="open-fuetterung" style="${homeBtnSizeVars('fuetterung')}${homeBtnColorStyle('fuetterung')}"><span class="home-btn-icon">🍬</span>${homeBtnLabelHTML('fuetterung','Fütterung')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('lastentries')}" id="open-lastentries" title="Verlauf" style="${homeBtnSizeVars('lastentries')}${homeBtnColorStyle('lastentries')}"><span class="home-btn-icon">🕒</span>${homeBtnLabelHTML('lastentries','Verlauf')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('varroacount')}" id="open-varroacount" title="Varroa Zählung" style="${homeBtnSizeVars('varroacount')}${homeBtnColorStyle('varroacount')}"><span class="home-btn-icon"><img src="./icons/varroa.png" alt="" style="width:22px;height:22px;object-fit:contain"></span>${homeBtnLabelHTML('varroacount','Varroazählung')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('waagen')}" id="open-waagen" title="Stockwaagen" style="${homeBtnSizeVars('waagen')}${homeBtnColorStyle('waagen')}"><span class="home-btn-icon">⚖️</span>${homeBtnLabelHTML('waagen','Waagen')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('archive')}" id="open-archive" style="${homeBtnSizeVars('archive')}${homeBtnColorStyle('archive')}"><span class="home-btn-icon">📦</span>${homeBtnLabelHTML('archive','Archiv')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('requeue')}" id="open-requeue" title="Umweiselung" style="${homeBtnSizeVars('requeue')}${homeBtnColorStyle('requeue')}"><span class="home-btn-icon">⚠</span>${homeBtnLabelHTML('requeue','Umweiselung')}</button>
      <button class="btn btn-ghost home-btn ${homeBtnHidden('settings')}" id="open-settings" title="Einstellungen" style="${homeBtnSizeVars('settings')}${homeBtnColorStyle('settings')}"><span class="home-btn-icon">⚙︎</span>${homeBtnLabelHTML('settings','Einstellungen')}</button>
      ${hilfeLinkHTML}
    </div>
    ${window._showSearch!==false?`
    <div class="search-box">
      <div class="search-box-wrap">
        <input type="search" id="global-search" class="inp" placeholder="🔍 Alles durchsuchen … z. B. „Futter: Mittel“" autocomplete="off">
        <button type="button" id="global-search-clear" class="search-clear-btn" aria-label="Suche zurücksetzen" style="display:none">✕</button>
      </div>
    </div>
    <div id="search-results"></div>`:''}
    <div id="apiaries-main-content">
    ${apiaries.length===0?`
      ${emptyState('Noch keine Standorte','Lege deinen ersten Bienenstand an.')}
      <button class="btn btn-primary block" id="add-apiary-empty">+ Standort anlegen</button>`:`
    <ul class="card-list">
      ${apiaries.map((a)=>`
        <li class="card apiary-card" data-open="${a.id}">
          <div class="apiary-row">
            <div class="card-main">
              <div class="card-title">${esc(a.name)}</div>
              <div class="card-sub">${barIcon('pin','card-sub-icon')} ${esc(a.location||'–')}</div>
            </div>
            <div class="apiary-count">
              <span class="apiary-num">${isBkName(a.name) ? bkCounts[a.id] : counts[a.id]}</span>
              <span class="apiary-unit">${isBkName(a.name) ? esc(window._bkPrefix||'BK')+'s' : (counts[a.id]===1?'Volk':'Völker')}</span>
            </div>
            ${barIcon('chevron','apiary-chev')}
          </div>
          ${apiaryStatusBarHTML(isBkName(a.name) ? null : statusCounts[a.id])}
        </li>`).join('')}
    </ul>`}
    <div class="reminders-section">
      <div class="reminder-head">
        <h2 class="section-h" style="margin:0">Erinnerungen</h2>
        <button class="btn btn-primary btn-sm" id="add-reminder">+ Erinnerung</button>
      </div>
      ${reminders.length===0
        ? '<p class="muted" style="padding:.5rem 0">Keine Erinnerungen</p>'
        : (() => {
            // Gruppieren nach Standort
            const groups = {};
            reminders.forEach(r => {
              const key = r.apiaryName || '';
              if(!groups[key]) groups[key] = [];
              groups[key].push(r);
            });
            const keys = Object.keys(groups).sort((a,b)=> a===''?1:b===''?-1:a.localeCompare(b,'de'));
            return keys.map(k => `
              ${k ? `<div class="reminder-group-head">📍 ${esc(k)}</div>` : '<div class="reminder-group-head reminder-no-apiary">Ohne Standort</div>'}
              <ul class="reminder-list">
                ${groups[k].map(r=>{
                  const due=isReminderDue(r) && !isReminderSnoozed(r);
                  const rs=repeatSummary(r);
                  const dateInfo = r.dueDate
                    ? `Fällig: ${fmtDate(r.dueDate)}${parseInt(r.remindDaysBefore)>0?' · ab '+parseInt(r.remindDaysBefore)+' Tagen vorher':''}${rs?' · '+rs:''}`
                    : `Angelegt: ${fmtDateTime(r.createdAt)}`;
                  return `
                  <li class="reminder-item${due?' reminder-item-due':''}">
                    <div class="reminder-body">
                      <div class="reminder-text">${due?'🔔 ':''}${esc(r.text)}</div>
                      <div class="reminder-date">${dateInfo}</div>
                      ${due?`<div style="display:flex;gap:.4rem;margin-top:.35rem;flex-wrap:wrap">
                        <button type="button" class="btn btn-primary btn-sm reminder-done-btn" data-id="${r.id}">✅ Erledigt</button>
                        <button type="button" class="btn btn-ghost btn-sm reminder-mute-btn" data-id="${r.id}" data-hours="24">Stumm 24h</button>
                        <button type="button" class="btn btn-ghost btn-sm reminder-mute-btn" data-id="${r.id}" data-hours="3">Stumm 3h</button>
                      </div>`:''}
                    </div>
                    <div style="display:flex;flex-direction:column;gap:.2rem;flex-shrink:0">
                      <button class="btn btn-ghost btn-sm reminder-edit" data-id="${r.id}">✏</button>
                      <button class="btn btn-ghost btn-sm reminder-del" data-id="${r.id}">✕</button>
                    </div>
                  </li>`;}).join('')}
              </ul>`).join('');
          })()}
    </div>
    </div>
    <hr class="reminders-divider">
    <div class="donate-box">
      <p>BeeTown ist kostenlos, werbefrei und ganz ohne Tracking. Wenn dir die
      App im Imker-Alltag hilft, freue ich mich über eine kleine Spende für
      Kaffee &amp; Weiterentwicklung. 🐝☕</p>
      <a class="btn btn-ghost" href="https://www.paypal.com/donate/?hosted_button_id=F7WE7N68TBAKE" target="_blank" rel="noopener">☕ BeeTown unterstützen</a>
    </div>
    <div class="donate-box">
      <p>Idee, Wunsch oder einen Fehler gefunden? Ich freue mich über Feedback.</p>
      <a class="btn btn-ghost" href="mailto:beetown@cfrerichs.de?subject=BeeTown%20Verbesserungsvorschlag">✉️ Verbesserungsvorschlag senden</a>
    </div>`;

  /* Globale Suche (nur verdrahten, wenn das Suchfeld überhaupt angezeigt wird) */
  const searchInput = document.getElementById('global-search');
  const searchResultsEl = document.getElementById('search-results');
  const mainContentEl = document.getElementById('apiaries-main-content');
  const searchClearBtn = document.getElementById('global-search-clear');
  let sucheWiederherstellen = null;
  if(searchInput && searchResultsEl){
    const updateClearBtn = () => { if(searchClearBtn) searchClearBtn.style.display = searchInput.value ? '' : 'none'; };
    let searchGen = 0, searchDebounce, suchDaten = null; // einmal je Aufruf der Startseite laden
    const suche = async (q) => {
      const myGen = ++searchGen;
      nav.searchQuery = q;
      mainContentEl.style.display='none';
      searchResultsEl.innerHTML = '<p class="muted" style="padding:.5rem 0">Suche läuft …</p>';
      let results;
      try { results = await performSearch(q, await (suchDaten ||= ladeSuchDaten())); }
      catch(err){
        suchDaten = null;
        if(myGen===searchGen) searchResultsEl.innerHTML = `<p class="banner-error">Suche nicht möglich: ${esc(err.message)}</p>`;
        return;
      }
      if(myGen !== searchGen) return; // veraltete Suche, Ergebnis ignorieren
      renderSearchResults(searchResultsEl, results, q);
    };
    sucheWiederherstellen = suche;
    searchInput.addEventListener('input', () => {
      updateClearBtn();
      clearTimeout(searchDebounce);
      searchGen++;
      const q = searchInput.value.trim();
      nav.searchQuery = q || undefined;
      if(!q){ searchResultsEl.innerHTML=''; mainContentEl.style.display=''; return; }
      searchDebounce = setTimeout(() => suche(q), 300);
    });
    searchClearBtn?.addEventListener('click', () => {
      clearTimeout(searchDebounce);
      searchGen++;
      nav.searchQuery = undefined; // sonst kommt die Suche beim naechsten Neuzeichnen zurueck
      searchInput.value = '';
      updateClearBtn();
      searchResultsEl.innerHTML = '';
      mainContentEl.style.display = '';
      searchInput.focus();
    });
    if(nav.searchQuery){ searchInput.value = nav.searchQuery; updateClearBtn(); }
  }

  $('#open-all').onclick=()=>go('all');
  $('#open-honey').onclick=()=>go('honey');
  $('#open-honeystir').onclick=()=>go('honeystir');
  $('#open-abfuellung').onclick=()=>go('abfuellung');
  $('#open-verkauf').onclick=()=>go('verkauf');
  $('#open-fuetterung').onclick=()=>go('fuetterung');
  $('#open-lastentries').onclick=()=>go('lastentries');
  $('#open-varroacount').onclick=()=>go('varroacount');
  $('#open-waagen').onclick=()=>go('waagen');
  const waHinweis=$('#start-waagen-hinweis'); if(waHinweis) waHinweis.onclick=()=>go('waagen');
  $('#open-archive').onclick=()=>go('archive');
  $('#open-requeue').onclick=()=>go('requeue');
  $('#open-settings').onclick=()=>go('settings');
  const hilfeBtn=$('#open-hilfe');
  if(hilfeBtn) hilfeBtn.onclick=()=>{ window.location.href=setupPortalUrl(setupZiel,'/hilfe'); };
  const ae=$('#add-apiary-empty');
  if(ae) ae.onclick=()=>apiaryForm();
  app.querySelectorAll('[data-open]').forEach((el)=>el.onclick=()=>go('colonies',{apiaryId:el.dataset.open}));

  /* Erinnerungen verdrahten */
  document.getElementById('add-reminder').onclick = () => reminderForm(null, apiaries);
  document.querySelectorAll('.reminder-edit').forEach(b=>b.onclick=()=>{
    const r = reminders.find(x=>x.id===b.dataset.id);
    reminderForm(r, apiaries);
  });
  document.querySelectorAll('.reminder-del').forEach(b=>b.onclick=async()=>{
    if(!confirm('Erinnerung löschen?')) return;
    await api('DELETE','./api/reminders/'+b.dataset.id);
    if(nav.view==='apiaries') renderApiaries();
  });
  document.querySelectorAll('.reminder-mute-btn').forEach(b=>b.onclick=()=>{
    snoozeReminder(b.dataset.id, parseInt(b.dataset.hours));
    renderApiaries();
  });
  document.querySelectorAll('.reminder-done-btn').forEach(b=>b.onclick=async()=>{
    const r = reminders.find(x=>x.id===b.dataset.id);
    if(r) await markReminderDone(r);
    if(nav.view==='apiaries') renderApiaries();
  });
  /* Beim Zurückspringen aus einem Suchergebnis: Suche + Position wiederherstellen. Bewusst
     ganz am Ende - die Suche dauert, bis dahin sollen alle Knoepfe schon funktionieren. */
  if(nav.searchQuery && sucheWiederherstellen) await sucheWiederherstellen(nav.searchQuery);
}

/* ---------- Globale Suche ---------- */
const SEARCH_KIND_LABEL = {apiary:'📍 Standort', colony:'🐝 Volk', entry:'📋 Eintrag', reminder:'🔔 Erinnerung', honey:'🍯 Ernte'};
function makeSnippet(blob, q, radius) {
  radius = radius || 40;
  const idx = blob.toLowerCase().indexOf(q);
  if(idx===-1) return blob.length>90 ? blob.slice(0,90)+'…' : blob;
  const start = Math.max(0, idx-radius);
  const end = Math.min(blob.length, idx+q.length+radius);
  return (start>0?'…':'') + blob.slice(start,end) + (end<blob.length?'…':'');
}
function ladeSuchDaten() {
  return Promise.all([
    apiGet('./api/apiaries'),
    ladeAlleVoelker(),
    apiGet('./api/archive'),
    apiGet('./api/entries/all'),
    apiGet('./api/honey_harvests'),
    apiGet('./api/reminders'),
  ]);
}
/* Passt der Suchtext zu den Abschnitten (teile)? Bei "Futter: Mittel" muss das Wort hinter dem
   Doppelpunkt im Abschnitt "Futter: ..." stehen, alle uebrigen Woerter irgendwo. */
function sucheTrifft(teile, query) {
  const klein = teile.map((t)=>t.toLowerCase()), felder = [];
  const frei = query.toLowerCase().replace(/(^|\s)([a-zäöüß][a-zäöüß-]*:)\s*(\S*)/g, (_,v,feld,wert)=>{ felder.push([feld,wert]); return ' '; });
  /* "2.5" findet auch "2,5" */
  const drin = (t,w)=>t.includes(w) || (/^\d+\.\d+$/.test(w) && t.includes(w.replace('.',',')));
  return frei.split(/\s+/).filter(Boolean).every((w)=>klein.some((t)=>drin(t,w)))
    && felder.every(([feld,wert])=>klein.some((t)=>{ const pos=t.indexOf(feld); return pos>=0 && drin(t.slice(pos+feld.length),wert); }));
}
function performSearch(query, daten) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if(!terms.length) return [];
  const results = [];
  const STATUS_TEXT_ALL = { ok:'In Ordnung', watch:'Beobachten', varroa:'Varroa?', weak:'Schwach', dead:'Tot', dissolved:'Aufgelöst' };

  const [apiaries, activeColonies, archivedColonies, allEntries, honeyList, reminders] = daten;

  const allColonies = activeColonies.concat(archivedColonies);

  const addIfMatch = (teile, entry) => {
    if(sucheTrifft(teile, query)){
      entry.snippet = makeSnippet(teile.join(' · '), terms[0]);
      results.push(entry);
    }
  };

  apiaries.forEach((a)=>{
    addIfMatch([a.name, a.location, a.notes].filter(Boolean), {kind:'apiary', title:a.name, sub:'Standort', ref:a});
  });

  allColonies.forEach((c)=>{
    const parts = [
      c.name,
      c.apiaryName ? 'Standort: '+c.apiaryName : '',
      c.status ? 'Zustand: '+(STATUS_TEXT_ALL[c.status]||c.status) : '',
      c.queenYear ? 'Königin: '+c.queenYear : '',
      c.queenNr ? 'Königinnen-Nr: '+c.queenNr : '',
      c.queenGen ? 'Generation: '+c.queenGen : '',
      c.source ? 'Herkunft: '+c.source : '',
      c.notes ? 'Notizen: '+c.notes : '',
      c.archived ? 'Archiviert' : '',
    ].filter(Boolean);
    addIfMatch(parts, {
      kind:'colony', title:c.name,
      sub:'Volk'+(c.apiaryName?' · '+c.apiaryName:'')+(c.archived?' · archiviert':''),
      ref:c,
    });
  });

  allEntries.forEach((e)=>{
    const extra = e.obs_extra || {};
    const obsLabels = (e.obs||[]).map((k)=>OBS_LABEL[k]||LEGACY_OBS_LABEL[k]||k);
    const parts = [
      e.type ? 'Art: '+e.type : '',
      e.date ? 'Datum: '+fmtDate(e.date) : '',
      e.notes ? 'Notizen: '+e.notes : '',
      e.temper && e.temper!=='---' ? 'Sanftmut: '+e.temper : '',
      e.strength && e.strength!=='---' ? 'Volksstärke: '+e.strength : '',
      e.food && e.food!=='---' ? 'Futter: '+e.food : '',
      obsLabels.join(', '),
      extra.gewicht ? 'Gewicht: '+mitKomma(extra.gewicht)+' kg' : '',
      extra.fuetterType ? 'Fütterung: '+extra.fuetterType+(extra.fuetterMenge?' '+mitKomma(extra.fuetterMenge)+' L':'') : '',
      extra.wabenPositions && extra.wabenPositions.length ? wabeBtnLabel(extra.wabenPositions) : '',
      ...OBS_SELECT_CONFIG.map((cfg)=> extra[cfg.field] ? obsSelectLabel(cfg,extra[cfg.field]) : ''),
      e.demareeAction ? 'Demaree Stufe '+e.demareeAction : '',
      e.entryHrNr ? 'HR '+e.entryHrNr : '',
      e.oxalBlockAction ? 'Oxalsäure-Block Stufe '+e.oxalBlockAction : '',
      e.varroaCount ? e.varroaCount+' Milben'+(e.varroaAnts?' · Ameisen gesehen':'') : '',
      e.colonyName ? 'Volk: '+e.colonyName : '',
      e.apiaryName ? 'Standort: '+e.apiaryName : '',
    ].filter(Boolean);
    addIfMatch(parts, {
      kind:'entry', title:(e.colonyName||'?')+' · '+(e.type||'Eintrag')+' · '+fmtDate(e.date),
      sub:'Eintrag'+(e.apiaryName?' · '+e.apiaryName:''),
      ref:e,
    });
  });

  reminders.forEach((r)=>{
    const parts=[r.text, r.apiaryName?'Standort: '+r.apiaryName:'', r.dueDate?'Fällig: '+fmtDate(r.dueDate):''].filter(Boolean);
    addIfMatch(parts, {kind:'reminder', title:r.text, sub:'Erinnerung'+(r.apiaryName?' · '+r.apiaryName:''), ref:r});
  });

  honeyList.forEach((h)=>{
    const parts=[h.tracht, h.apiaryName?'Standort: '+h.apiaryName:'', h.notizen, h.year?'Jahr: '+h.year:'', h.menge?'Menge: '+String(h.menge).replace('.',',')+' kg':''].filter(Boolean);
    addIfMatch(parts, {kind:'honey', title:(h.tracht||'Ernte')+' '+h.year, sub:'Honigernte'+(h.apiaryName?' · '+h.apiaryName:''), ref:h});
  });

  return results;
}
function renderSearchResults(container, results, query) {
  if(!results.length){
    container.innerHTML = `<p class="muted" style="padding:.6rem 0">Keine Treffer für „${esc(query)}“.</p>`;
    return;
  }
  container.innerHTML = `
    <p class="muted" style="padding:.3rem 0">${results.length} Treffer für „${esc(query)}“</p>
    <ul class="card-list search-results-list">
      ${results.map((r,i)=>`<li class="card search-result-item" data-i="${i}">
        <div class="card-main">
          <div class="card-title">${esc(r.title)}</div>
          <div class="card-sub">${esc(r.sub)}</div>
          <div class="card-sub search-snippet">${esc(r.snippet)}</div>
        </div>
        <div class="badge">${SEARCH_KIND_LABEL[r.kind]||r.kind}</div>
      </li>`).join('')}
    </ul>`;
  container.querySelectorAll('.search-result-item').forEach((li)=>{
    li.onclick=()=>openSearchResult(results[+li.dataset.i], query);
  });
}
async function openSearchResult(r, query) {
  if(r.kind==='apiary'){
    go('colonies', {apiaryId:r.ref.id});
  } else if(r.kind==='colony'){
    go('colony', {colonyId:r.ref.id, apiaryId:r.ref.apiaryId});
  } else if(r.kind==='entry'){
    nav.view='colony'; nav.colonyId=r.ref.colonyId; nav.apiaryId=r.ref.apiaryId;
    nav.from='apiaries'; nav.fromParams={searchQuery:query, restoreScrollY:window.scrollY};
    await renderColony();
    const target = document.getElementById('entry-'+r.ref.id);
    if(target){
      target.scrollIntoView({block:'center'});
      target.classList.add('entry-highlight');
      setTimeout(()=>target.classList.remove('entry-highlight'), 2000);
    }
  } else if(r.kind==='reminder'){
    nav.view='apiaries';
    await renderApiaries();
    const apiaries = await apiGet('./api/apiaries').catch(()=>[]);
    reminderForm(r.ref, apiaries);
  } else if(r.kind==='honey'){
    nav.view='honey';
    await renderHoney();
    setTimeout(()=>{ document.querySelector(`.harvest-item[data-id="${r.ref.id}"]`)?.click(); }, 30);
  }
}

/* ---------- Erinnerungen: Fälligkeit & Formular ---------- */
function isReminderDue(r) {
  if(!r.dueDate) return false;
  const days = parseInt(r.remindDaysBefore)||0;
  return todayInput() >= addDays(r.dueDate, -days);
}
/* Wochentag-Index 0=Montag..6=Sonntag (deutsche Konvention), JS Date.getDay() liefert
   0=Sonntag..6=Samstag - daher die (+6)%7-Umrechnung. */
const WEEKDAY_LABELS = ['Mo','Di','Mi','Do','Fr','Sa','So'];
function repeatSummary(r) {
  if(r.repeatMode==='weekday' && (r.repeatWeekdays||[]).length)
    return '🔁 '+[...r.repeatWeekdays].sort((a,b)=>a-b).map(i=>WEEKDAY_LABELS[i]).join(', ');
  if(r.repeatMode==='interval' && r.repeatIntervalWeeks>0)
    return `🔁 alle ${r.repeatIntervalWeeks} Woche${r.repeatIntervalWeeks===1?'':'n'}`;
  if(r.repeatMode==='monthday' && r.repeatMonthDay>0)
    return `🔁 am ${r.repeatMonthDay}. des Monats`;
  return '';
}
/* Naechstes Faelligkeitsdatum ausgehend vom aktuellen dueDate (bzw. heute, falls keins
   gesetzt ist) berechnen. Gibt null zurueck, wenn keine Wiederholung eingestellt ist -
   dann wird die Erinnerung beim Erledigen geloescht statt neu terminiert. */
function computeNextDueDate(r) {
  const base = r.dueDate || todayInput();
  if(r.repeatMode==='weekday' && (r.repeatWeekdays||[]).length){
    const wanted = new Set(r.repeatWeekdays.map(Number));
    for(let i=1; i<=14; i++){
      const candidate = addDays(base, i);
      const wd = (new Date(candidate).getDay()+6)%7;
      if(wanted.has(wd)) return candidate;
    }
    return null;
  }
  if(r.repeatMode==='interval' && r.repeatIntervalWeeks>0){
    return addDays(base, r.repeatIntervalWeeks*7);
  }
  if(r.repeatMode==='monthday' && r.repeatMonthDay>0){
    const [y,m,d] = base.split('-').map(Number); // m: 1-12
    /* Kommt der Tag im selben Monat noch (eigenes Startdatum, Tag spaeter geaendert)? */
    const diesenMonat = Math.min(r.repeatMonthDay, new Date(y, m, 0).getDate());
    if(diesenMonat > d) return `${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}-${String(diesenMonat).padStart(2,'0')}`;
    let ny=y, nm=m+1;
    if(nm>12){ nm=1; ny+=1; }
    const daysInNextMonth = new Date(ny, nm, 0).getDate(); // letzter Tag von Monat nm
    const day = Math.min(r.repeatMonthDay, daysInNextMonth); // z.B. "31." im Februar -> letzter Tag statt Ueberlauf in den Folgemonat
    return `${String(ny).padStart(4,'0')}-${String(nm).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
  }
  return null;
}
/* Erstes Faelligkeitsdatum, wenn beim Anlegen/Bearbeiten einer wiederkehrenden Erinnerung
   kein Datum eingegeben wurde - ohne das faende isReminderDue() nie ein dueDate und die
   Erinnerung wuerde trotz Wiederholung nie ausgeloest. Im Unterschied zu computeNextDueDate()
   (naechster Termin NACH einem bestehenden dueDate) schliesst diese Funktion den heutigen Tag
   als moeglichen ersten Termin mit ein. */
function computeInitialDueDate(r) {
  const today = todayInput();
  if(r.repeatMode==='weekday' && (r.repeatWeekdays||[]).length){
    const wanted = new Set(r.repeatWeekdays.map(Number));
    for(let i=0; i<=13; i++){
      const candidate = addDays(today, i);
      const wd = (new Date(candidate).getDay()+6)%7;
      if(wanted.has(wd)) return candidate;
    }
    return today;
  }
  if(r.repeatMode==='interval' && r.repeatIntervalWeeks>0){
    return today;
  }
  if(r.repeatMode==='monthday' && r.repeatMonthDay>0){
    const [y,m,d] = today.split('-').map(Number);
    const daysInThisMonth = new Date(y, m, 0).getDate();
    const dayThisMonth = Math.min(r.repeatMonthDay, daysInThisMonth);
    if(dayThisMonth >= d) return `${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}-${String(dayThisMonth).padStart(2,'0')}`;
    let ny=y, nm=m+1;
    if(nm>12){ nm=1; ny+=1; }
    const daysInNextMonth = new Date(ny, nm, 0).getDate();
    const dayNextMonth = Math.min(r.repeatMonthDay, daysInNextMonth);
    return `${String(ny).padStart(4,'0')}-${String(nm).padStart(2,'0')}-${String(dayNextMonth).padStart(2,'0')}`;
  }
  return today;
}
async function markReminderDone(r) {
  /* Ueberfaellige Wiederholung: verpasste Termine ueberspringen, der naechste liegt nach heute */
  let next = computeNextDueDate(r);
  while(next && next <= todayInput()) next = computeNextDueDate({...r, dueDate: next});
  if(!next && r.repeatMode && r.repeatMode!=='none')
    throw apiFehler('Bei dieser Erinnerung fehlt die Angabe zur Wiederholung – bitte erst bearbeiten.');
  if(next) await api('PUT','./api/reminders/'+r.id, {...r, dueDate: next});
  else await api('DELETE','./api/reminders/'+r.id);
}
function reminderForm(existing, apiaries) {
  const done = ()=>{ if(nav.view==='apiaries') renderApiaries(); };
  const repeatMode = existing?.repeatMode || 'none';
  const repeatWeekdays = new Set((existing?.repeatWeekdays||[]).map(Number));
  openModal(existing?'Erinnerung bearbeiten':'Erinnerung',`
    ${selectField('Standort','apiaryId',apiaries.some(a=>a.id===existing?.apiaryId)?existing.apiaryId:'',
      [['','— kein Standort —'], ...apiaries.map(a=>[a.id, a.name])])}
    ${textareaField('Text','text',existing?.text||'')}
    ${field('Datum','dueDate',existing?.dueDate||'','','date')}
    ${field('Erinnere Tage vorher','remindDaysBefore',existing?.remindDaysBefore||0,'','number')}
    <label class="lbl" style="margin-top:.8rem">Wiederholung</label>
    <select class="inp" name="repeatMode" id="reminder-repeat-mode">
      <option value="none" ${repeatMode==='none'?'selected':''}>Keine</option>
      <option value="weekday" ${repeatMode==='weekday'?'selected':''}>Bestimmte Wochentage</option>
      <option value="interval" ${repeatMode==='interval'?'selected':''}>Alle X Wochen</option>
      <option value="monthday" ${repeatMode==='monthday'?'selected':''}>Am X. Tag des Monats</option>
    </select>
    <div id="reminder-repeat-weekday" class="check-list" style="margin-top:.4rem${repeatMode==='weekday'?'':';display:none'}">
      ${WEEKDAY_LABELS.map((label,i)=>`<label class="check-item"><input type="checkbox" class="reminder-weekday-chk" value="${i}" ${repeatWeekdays.has(i)?'checked':''}><span>${label}</span></label>`).join('')}
    </div>
    <input class="inp" name="repeatIntervalWeeks" id="reminder-repeat-interval" type="number" min="1" placeholder="Alle wie viele Wochen?" value="${existing?.repeatIntervalWeeks||''}" style="margin-top:.4rem${repeatMode==='interval'?'':';display:none'}">
    <input class="inp" name="repeatMonthDay" id="reminder-repeat-monthday" type="number" min="1" max="31" placeholder="Tag im Monat (1-31)" value="${existing?.repeatMonthDay||''}" style="margin-top:.4rem${repeatMode==='monthday'?'':';display:none'}">`,
    async(data,close,neu)=>{
      if(!data.text.trim()) return alert('Bitte einen Text eingeben.');
      const apiary = apiaries.find(a=>a.id===data.apiaryId);
      const chosenWeekdays = [...document.querySelectorAll('.reminder-weekday-chk:checked')].map(el=>parseInt(el.value));
      if(data.repeatMode==='weekday' && chosenWeekdays.length===0) return alert('Bitte mindestens einen Wochentag auswählen.');
      const repeatMode = data.repeatMode||'none';
      const repeatWeekdays = chosenWeekdays;
      const repeatIntervalWeeks = parseInt(data.repeatIntervalWeeks)||0;
      const repeatMonthDay = parseInt(data.repeatMonthDay)||0;
      if(repeatMode==='interval' && repeatIntervalWeeks<1) return alert('Bitte angeben, alle wie viele Wochen erinnert werden soll.');
      if(repeatMode==='monthday' && (repeatMonthDay<1 || repeatMonthDay>31)) return alert('Bitte einen Tag im Monat zwischen 1 und 31 angeben.');
      /* Ohne Datum wuerde eine wiederkehrende Erinnerung nie ausgeloest (isReminderDue()
         braucht ein dueDate) - deshalb bei leerem Feld ein erstes Faelligkeitsdatum berechnen. */
      const dueDate = data.dueDate || (repeatMode!=='none' ? computeInitialDueDate({repeatMode,repeatWeekdays,repeatIntervalWeeks,repeatMonthDay}) : '');
      const payload = {
        text: data.text.trim(),
        apiaryId: data.apiaryId||'',
        apiaryName: apiary ? apiary.name : '',
        dueDate,
        remindDaysBefore: parseInt(data.remindDaysBefore)||0,
        repeatMode,
        repeatWeekdays,
        repeatIntervalWeeks,
        repeatMonthDay,
      };
      if(existing) await api('PUT','./api/reminders/'+existing.id, payload);
      else await api('POST','./api/reminders',{...payload, neueId:neu, createdAt:new Date().toISOString()});
      close(); done();
    },
    existing ? async(close)=>{
      if(!confirm('Erinnerung löschen?')) return;
      await api('DELETE','./api/reminders/'+existing.id);
      close(); done();
    } : null);
  document.getElementById('reminder-repeat-mode').onchange = (e)=>{
    const mode = e.target.value;
    document.getElementById('reminder-repeat-weekday').style.display = mode==='weekday' ? '' : 'none';
    document.getElementById('reminder-repeat-interval').style.display = mode==='interval' ? '' : 'none';
    document.getElementById('reminder-repeat-monthday').style.display = mode==='monthday' ? '' : 'none';
  };
}
/* Snooze: pro Gerät (localStorage), damit ein Handy das andere nicht stummschaltet.
   Speichert einen Unix-Zeitstempel (ms), damit auch stundenweises Stummschalten (3h) geht -
   ein reines Datum (siehe fruehere Version) kann keine Uhrzeit abbilden. */
function reminderSnoozeKey(id) { return 'snoozeReminder_'+id; }
function isReminderSnoozed(r) {
  try { const until = parseInt(localStorage.getItem(reminderSnoozeKey(r.id))); return !!until && Date.now() < until; }
  catch(_) { return false; }
}
function snoozeReminder(id, hours) {
  try { localStorage.setItem(reminderSnoozeKey(id), String(Date.now() + hours*3600*1000)); } catch(_) {}
}

/* Popup beim App-Start: fällige Erinnerungen anzeigen und direkt aufrufbar machen */
async function checkDueReminders() {
  let reminders;
  /* Ist schon ein Formular offen (langsames Netz), erst danach anzeigen - nicht mitten in die Eingabe */
  do {
    while(document.querySelector('.modal-back')) await new Promise((r)=>setTimeout(r,1000));
    try { reminders = await apiGet('./api/reminders'); } catch(_) { return; }
  } while(document.querySelector('.modal-back'));
  const due = reminders.filter((r)=>isReminderDue(r) && !isReminderSnoozed(r));
  if(!due.length) return;
  const popup = openModal('🔔 Erinnerungen fällig',`
    <ul class="reminder-list">
      ${due.map(r=>`<li class="reminder-item reminder-item-due" data-id="${r.id}">
        <div class="reminder-body reminder-due-popup-item" data-id="${r.id}" style="cursor:pointer">
          <div class="reminder-text">🔔 ${esc(r.text)}</div>
          <div class="reminder-date">${r.apiaryName?'📍 '+esc(r.apiaryName)+' · ':''}Fällig: ${fmtDate(r.dueDate)}</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:.2rem;flex-shrink:0">
          <button type="button" class="btn btn-primary btn-sm reminder-done-popup-btn" data-id="${r.id}">✅ Erledigt</button>
          <button type="button" class="btn btn-ghost btn-sm reminder-snooze-btn" data-id="${r.id}" data-hours="24" title="24 Stunden stummschalten">Stumm 24h</button>
          <button type="button" class="btn btn-ghost btn-sm reminder-snooze-btn" data-id="${r.id}" data-hours="3" title="3 Stunden stummschalten">Stumm 3h</button>
        </div>
      </li>`).join('')}
    </ul>
    <p class="muted">Antippen, um die Erinnerung zu öffnen. Mit "Erledigt" abschließen (wiederkehrende springen zum nächsten Termin) oder "Stumm" vorübergehend stummschalten.</p>`,
    async(data,close)=>{ close(); },
    null);
  /* Nur an diesem Popup arbeiten, nicht am erstbesten Fenster auf der Seite */
  popup.querySelector('.modal-foot').style.display='none';
  popup.classList.add('modal-back-opaque');
  const erledigt=(btn)=>{
    btn.closest('li')?.remove();
    if(!popup.querySelector('.reminder-due-popup-item')) popup.remove();
    if(nav.view==='apiaries') renderApiaries(); // dahinter stand sie sonst weiter als faellig
  };
  popup.querySelectorAll('.reminder-due-popup-item').forEach(el=>{
    el.onclick=async()=>{
      const r = due.find(x=>x.id===el.dataset.id);
      const apiaries = await apiGet('./api/apiaries');
      if(!popup.isConnected) return;
      popup.remove();
      reminderForm(r, apiaries);
    };
  });
  popup.querySelectorAll('.reminder-snooze-btn').forEach(btn=>{
    btn.onclick=(e)=>{
      e.stopPropagation();
      snoozeReminder(btn.dataset.id, parseInt(btn.dataset.hours));
      erledigt(btn);
    };
  });
  popup.querySelectorAll('.reminder-done-popup-btn').forEach(btn=>{
    btn.onclick=async(e)=>{
      e.stopPropagation();
      const r = due.find(x=>x.id===btn.dataset.id);
      btn.disabled=true;
      try { if(r) await markReminderDone(r); } finally { btn.disabled=false; }
      erledigt(btn);
    };
  });
}

function apiaryForm(existing,after) {
  const done=after||(()=>go('apiaries'));
  openModal(existing?'Standort bearbeiten':'Neuer Standort',`
    ${field('Name','name',existing?.name,true)}
    ${field('Lage / Ort','location',existing?.location)}
    ${textareaField('Notizen','notes',existing?.notes)}`,
    async(data,close,neu)=>{
      if(!data.name.trim()) return alert('Bitte einen Namen eingeben.');
      if(existing) await api('PUT','./api/apiaries/'+existing.id,data);
      else await api('POST','./api/apiaries',{...data,neueId:neu,createdAt:new Date().toISOString()});
      close(); done();
    },
    existing?async(close)=>{
      if(!confirm('Standort löschen? Aktive Völker/Einträge werden gelöscht. Die gefütterten Mengen bleiben in der Jahresübersicht.')) return;
      await api('DELETE','./api/apiaries/'+existing.id);
      close(); go('apiaries');
    }:null);
}

/* ---------- Völker ---------- */
async function renderColonies() {
  const veraltet = ansichtBeginnt();
  const [apiaries,colonies,uebersicht]=await Promise.all([
    apiGet('./api/apiaries'),
    apiGet('./api/colonies?apiaryId='+nav.apiaryId),
    apiGet('./api/entries/uebersicht'), // je Volk: Anzahl + neuester Eintrag
  ]);
  if(veraltet()) return;
  const apiary=apiaries.find((a)=>a.id===nav.apiaryId);
  if(!apiary) return go('apiaries');
  setHeader(apiary.name,true);
  const entryCounts={}; const swarmFlags={};
  colonies.forEach(c=>{
    const u=uebersicht[c.id];
    entryCounts[c.id]=u?.anzahl||0;
    swarmFlags[c.id]=!!u && ((u.obs||[]).some(o=>['swarm_open','swarm_capped','ss_stark'].includes(o)) || u.swarmMood==='stark');
  });
  app.innerHTML=`
    <div class="toolbar">
      <button class="btn btn-primary" id="add-colony">+ Volk</button>
      ${colonies.length?'<button class="btn btn-ghost" id="mass-entry">≣ Sammeleintrag</button>':''}
      ${colonies.length?'<button class="btn btn-ghost" id="bulk-edit">≣ Völker bearbeiten</button>':''}
      ${colonies.length?'<button class="btn btn-ghost" id="bulk-move">↗ Standort wechseln</button>':''}
      ${colonies.length>1?'<button class="btn btn-ghost" id="sort-colonies">↕ Sortieren</button>':''}
      <button class="btn btn-ghost" id="edit-apiary" title="Standort" style="font-size:1.4rem;line-height:1">⚙︎</button>
    </div>
    ${colonies.length===0?emptyState('Noch keine Völker','Füge das erste Volk hinzu.'):`
    <ul class="card-list" id="colony-list">
      ${colonies.map((c)=>`
        <li class="card" data-id="${c.id}" data-open="${c.id}">
          <div class="status-col">
            ${(c.status==='dead')?'<span class="status-skull">💀</span>':(c.status==='dissolved')?'<span class="status-skull" title="Aufgelöst">✕</span>':(c.status==='varroa')?'<img class="status-varroa-icon" src="./icons/varroa.png" title="Varroa?" alt="Varroa?">':'<div class="dot dot-'+esc(c.status||'ok')+'" title="Zustand"></div>'}
${c.requeueFlag?(()=>{const _r=requeueParseReasons(c);const _cls=_r.includes('Sanftmut')?'requeue-dot-red':'';return `<span class="requeue-dot ${_cls}" title="Umweiselung">⚠</span>`;})():''}
            ${c.breedFlag?'<span class="breed-dot" title="Nachzucht">⭐</span>':''}
          </div>
          <div class="card-main">
            <div class="card-title">${esc(c.name)} <span class="entry-count-badge">(${entryCounts[c.id]||0})</span>${swarmFlags[c.id]?'<span title="Schwarmstimmung" style="margin-left:.3rem;font-size:1rem">🪽</span>':''}</div>
            <div class="card-sub card-sub-wrap">${queenInfoLine(c)} ${hrCountBadge(c)}</div>
            ${c.source?`<div class="card-source">${esc(c.source)}</div>`:''}
            ${c.weiselprobeDate ? `<div class="demaree-badge">🐝 Weiselprobe: ${fmtDate(c.weiselprobeDate)}</div>` : ''}
            ${c.kaefigungDate && (!c.koeniginFreiDate || c.koeniginFreiDate < c.kaefigungDate) ? (() => {
              const days = tageSeit(c.kaefigungDate);
              return `<div class="kaef-badge-active">${KAEFIG_SVG} Käfigung: ${days} Tage</div>`;
            })() : ''}
            ${c.koeniginFreiDate && (!c.kaefigungDate || c.koeniginFreiDate >= c.kaefigungDate) && kaefigungFreiVisible(c) ? `<div class="kaef-badge">👑 freigelassen: ${fmtDate(c.koeniginFreiDate)}</div>` : ''}
            ${c.demareeStage&&demareeVisible(c)?`<div class="demaree-badge ${c.demareeEndedAt?'demaree-done':''}">${demareeLabel(c)}</div>`:''}
            ${c.oxalBlockStage&&oxalBlockVisible(c)?`<div class="demaree-badge ${oxalBlockInfo(c)?.done?'demaree-done':''}">${OXAL_BLOCK_ICON} ${oxalBlockLabel(c)}</div>`:''}
          </div>
        </li>`).join('')}
    </ul>`}`;

  $('#add-colony').onclick=()=>colonyForm(apiary.id);
  $('#edit-apiary').onclick=()=>apiaryForm(apiary,()=>renderColonies());
  const me=$('#mass-entry'); if(me) me.onclick=()=>massEntryForm(apiary.id,colonies);
  const be=$('#bulk-edit'); if(be) be.onclick=()=>bulkColonyForm(colonies);
  const bm=$('#bulk-move'); if(bm) bm.onclick=()=>bulkMoveForm(apiary.id,colonies);
  const sc=$('#sort-colonies'); if(sc) sc.onclick=()=>enableSortMode();
  app.querySelectorAll('[data-open]').forEach((el)=>el.onclick=()=>go('colony',{colonyId:el.dataset.open,from:null,fromParams:null,backScrollY:window.scrollY}));
}

/* Nach dem Speichern am Volk zurueck zur Voelkerliste. Aus der Volk-Ansicht heraus ueber
   go(), damit Zurueck-Pfeil und Auto-Aktualisierung zur angezeigten Seite passen. */
function zurVoelkerliste() {
  if(nav.view==='colony') go('colonies',{apiaryId:nav.apiaryId,restoreScrollY:nav.backScrollY});
  else if(nav.view==='colonies') renderColonies();
}
function enableSortMode() {
  const list=document.getElementById('colony-list');
  if(!list) return;
  /* Klick-Handler wirklich entfernen (nicht nur das Attribut), sonst
     navigiert ein Klick neben den Pfeilen weiterhin zum Volk und die
     Sortier-Ansicht "schließt sich". */
  list.querySelectorAll('[data-open]').forEach((el)=>{ el.removeAttribute('data-open'); el.onclick=null; });
  const redraw=()=>{
    const items=[...list.querySelectorAll('li.card')];
    items.forEach((card,i)=>{
      let ctrl=card.querySelector('.sort-ctrl');
      if(!ctrl){ctrl=document.createElement('div');ctrl.className='sort-ctrl';card.appendChild(ctrl);}
      ctrl.innerHTML=
`<button class="sort-btn" data-up="1">▲</button><button class="sort-btn" data-down="1">▼</button>`;
      ctrl.querySelector('[data-up]')?.addEventListener('click',(e)=>{
        e.stopPropagation();
        if(card.previousElementSibling){ list.insertBefore(card,card.previousElementSibling); }
        else { list.appendChild(card); } /* oben -> ganz nach unten */
        redraw();
      });
      ctrl.querySelector('[data-down]')?.addEventListener('click',(e)=>{
        e.stopPropagation();
        if(card.nextElementSibling){ list.insertBefore(card.nextElementSibling,card); }
        else { list.insertBefore(card,list.firstElementChild); } /* unten -> ganz nach oben */
        redraw();
      });
    });
  };
  redraw();
  const sortBtn=document.getElementById('sort-colonies');
  if(sortBtn){
    sortBtn.textContent='✓ Fertig';
    sortBtn.classList.replace('btn-ghost','btn-primary');
    sortBtn.onclick=async()=>{
      const order=[...list.querySelectorAll('li[data-id]')].map((li)=>li.dataset.id);
      try{ await api('POST','./api/colonies/reorder',{order}); } catch(err){ alert('Fehler: '+err.message); }
      if(nav.view==='colonies') renderColonies();
    };
    if(!document.getElementById('sort-az')){
      const azBtn=document.createElement('button');
      azBtn.className='btn btn-ghost';
      azBtn.id='sort-az';
      azBtn.textContent='A–Z';
      sortBtn.insertAdjacentElement('beforebegin',azBtn);
      azBtn.onclick=(e)=>{
        e.stopPropagation();
        const items=[...list.querySelectorAll('li.card')];
        items.sort((a,b)=>{
          const ta=(a.querySelector('.card-title')?.childNodes[0]?.nodeValue||'').trim().toLowerCase();
          const tb=(b.querySelector('.card-title')?.childNodes[0]?.nodeValue||'').trim().toLowerCase();
          return ta.localeCompare(tb,'de',{numeric:true});
        });
        items.forEach((item)=>list.appendChild(item));
        redraw();
      };
    }
  }
}

async function bulkMoveForm(currentApiaryId, colonies) {
  if(colonies.length===0) return;
  const alle=await formularDaten(()=>apiGet('./api/apiaries'));
  if(!alle) return;
  const apiaries=alle.filter((a)=>a.id!==currentApiaryId);
  if(apiaries.length===0){ alert('Kein anderer Standort vorhanden.'); return; }
  openModal('Völker verschieben',`
    <label class="lbl">Ziel-Standort</label>
    <select class="inp" name="targetApiaryId">
      <option value="" selected disabled>— bitte wählen —</option>
      ${apiaries.map((a)=>`<option value="${a.id}">${esc(a.name)}</option>`).join('')}
    </select>
    <label class="lbl" style="margin-top:.8rem">Völker auswählen *</label>
    <label class="check-item"><input type="checkbox" id="move-select-all"><span><strong>Alle auswählen</strong></span></label>
    <div class="check-list">${colonies.map((c)=>`<label class="check-item"><input type="checkbox" class="move-col-check" value="${c.id}"><span>${esc(c.name)}</span></label>`).join('')}</div>`,
    async(data,close)=>{
      if(!data.targetApiaryId) return alert('Bitte einen Ziel-Standort auswählen.');
      const ids=[...document.querySelectorAll('.move-col-check:checked')].map((x)=>x.value);
      if(ids.length===0) return alert('Bitte mindestens ein Volk auswählen.');
      const weg=[];
      for(const cid of ids){
        const col=colonies.find((c)=>c.id===cid);
        try{ if(col) await putColony(col,{...col,apiaryId:data.targetApiaryId}); }
        catch(err){
          if(err.status!==404 || !err.message.includes('Der Datensatz')) throw err; // Ziel-Standort weg: abbrechen
          weg.push(col.name);
        }
      }
      if(weg.length) alert(`${ids.length-weg.length} Völker verschoben.`+volkWegText(weg));
      close(); if(nav.view==='colonies') renderColonies();
    },null);
  document.getElementById('move-select-all')?.addEventListener('change',(e)=>{
    document.querySelectorAll('.move-col-check').forEach((chk)=>chk.checked=e.target.checked);
  });
}

async function bulkColonyForm(colonies) {
  const beuten = await formularDaten(()=>apiGet('./api/beuten'));
  if(!beuten) return;
  const back = openModal('Völker bearbeiten',`
    <p class="muted">Wähle Völker aus. Nur ausgefüllte Felder werden überschrieben.</p>
    <label class="lbl">Völker auswählen *</label>
    <label class="check-item"><input type="checkbox" id="col-alle"><span><strong>Alle auswählen</strong></span></label>
    <div class="check-list">
      ${colonies.map((c)=>`<label class="check-item">
        <input type="checkbox" class="col-check" value="${c.id}"><span>${esc(c.name)}</span></label>`).join('')}
    </div>
    ${field('Herkunft','source','')}
    ${selectField('Zustand','status','',[['','— nicht ändern —'],['ok','In Ordnung'],['watch','Beobachten'],['varroa','Varroa?'],['weak','Schwach'],['dead','Tot'],['dissolved','Aufgelöst']])}
    ${beuten.setups.length ? selectField('Standardsetup der Beute','setup','',[['','— nicht ändern —'],...beuten.setups.map(s=>[s.id,s.name]),['kein','Setup entfernen']]) : ''}
    ${textareaField('Notiz (wird überschrieben)','notes','')}
    <label class="lbl" style="margin-top:.5rem">Umlarvdatum (leer = nicht ändern)</label>
    <input class="inp" name="umlarvDate" type="date" value="">`,
    async(data,close)=>{
      const ids=[...document.querySelectorAll('.col-check:checked')].map((x)=>x.value);
      if(ids.length===0) return alert('Bitte mindestens ein Volk auswählen.');
      const fields={};
      if(data.source.trim())   fields.source     = data.source.trim();
      if(data.status)          fields.status      = data.status;
      if(data.notes.trim())    fields.notes       = data.notes.trim();
      if(data.umlarvDate)      fields.umlarvDate  = data.umlarvDate;
      if(data.setup)           fields.setupId     = data.setup==='kein' ? '' : data.setup;
      if(Object.keys(fields).length===0) return alert('Kein Feld ausgewählt.');
      if('setupId' in fields && !setupWechselOk(beuten.voelker, ids, fields.setupId)) return;
      await api('POST','./api/colonies/bulk-update',{ids,fields});
      close(); if(nav.view==='colonies') renderColonies();
    },null);
  back.querySelector('#col-alle').onchange = (e) => back.querySelectorAll('.col-check').forEach(c=>c.checked=e.target.checked);
}

/* Daten fuer ein Formular laden, bevor es sich oeffnet. null = nicht oeffnen: Es laedt schon eines
   (zweiter Tipp, weil sichtbar nichts passierte) oder die Seite wurde inzwischen gewechselt. */
let _formularLaedt = null; // Seite (nav), auf der gerade geladen wird
async function formularDaten(laden) {
  if(_formularLaedt===nav) return null;
  const navVorher = _formularLaedt = nav;
  try { const daten = await laden(); return nav===navVorher ? daten : null; }
  finally { if(_formularLaedt===navVorher) _formularLaedt = null; }
}

/* ---------- Volk-Formular ---------- */
async function colonyForm(apiaryId, existing) {
  const geladen = await formularDaten(() => Promise.all([
    apiGet('./api/scales'),
    existing ? null : apiGet('./api/settings').catch(()=>({})),
    apiGet('./api/beuten'),
    existing ? null : apiGet('./api/apiaries'),
  ]));
  if(!geladen) return;
  const [scales, einst, beuten, orte] = geladen;
  /* Neues Volk: das Setup aus der Vorgabe. Begattungskaesten nicht, die stehen in keiner normalen Beute */
  const setupVal = !existing ? (isBkName(orte.find((a)=>a.id===apiaryId)?.name) ? '' : beuten.vorgabe)
    : beuten.setups.some((s)=>s.id===existing.setupId) ? existing.setupId : '';
  const scaleOpts = [['','— keine —'], ...scales.map((s)=>[s.id, s.name])];
  const scaleVal = scales.some((s)=>s.id===existing?.scaleId) ? existing.scaleId : ''; // Waage geloescht -> keine
  let defaultZiel = existing?.zielGewicht || '';
  if(!existing) defaultZiel = einst.zielGewicht || '40';
  openModal(existing?'Volk bearbeiten':'Neues Volk',`
    ${field('Name / Nummer','name',existing?.name,true)}
    ${queenYearField(existing?.queenYear, existing?.queenNr, !existing)}
    ${selectField('Königin Generation','queenGen',existing?.queenGen||'',[['','— unbekannt —'],['F0','F0'],['F1','F1'],['F2','F2'],['Fx','Fx']])}
    ${selectField('Zustand','status',existing?.status||'ok',[['ok','In Ordnung'],['watch','Beobachten'],['varroa','Varroa?'],['weak','Schwach'],['dead','Tot'],['dissolved','Aufgelöst']])}
    ${field('Herkunft','source',existing?.source)}
    ${selectField('Waage','scaleId',scaleVal,scaleOpts)}
    ${textareaField('Notizen','notes',existing?.notes)}
    <hr class="form-divider">
    <div class="form-block">
    <div class="form-section-label">Gewicht</div>
    ${field('Aktuelles Gewicht (kg)','currentWeight',existing?.currentWeight||'','','number')}
    ${existing?.currentWeightDate ? `<p class="muted" style="margin:.1rem 0 .5rem">Stand: ${fmtDate(existing.currentWeightDate)}</p>` : ''}
    ${field('Ziel-Gewicht (kg)','zielGewicht',defaultZiel,'','number')}
    ${selectField('Standardsetup der Beute','setupId',setupVal,[['','— keins —'],...beuten.setups.map((s)=>[s.id,s.name])])}
    ${existing?'<button type="button" class="btn btn-ghost block" id="m-beute" style="margin-top:.6rem">Leergewicht, Teile und Korrekturen</button>':''}
    </div>
    <hr class="form-divider">
    <div class="form-block">
    <div class="form-section-label">Honigräume</div>
    <div id="hr-list"></div>
    <button type="button" class="btn btn-ghost" id="btn-add-hr" style="${parseHR(existing||{}).length>=HR_MAX?'display:none':''}">+ Honigraum hinzufügen</button>
    </div>
    <hr class="form-divider">
    <div class="form-block">
    <div class="form-section-label">Demaree-Verfahren</div>
    ${selectField('Stufe','demareeStage',existing?.demareeStage||'',[['','—'],['1','Stufe 1'],['2','Stufe 2'],['3','Stufe 3'],['4','Stufe 4'],['5','Stufe 5']])}
    ${field('Gesetzt am','demareedAt',existing?.demareedAt||'','','date')}
    ${field('Abgeschlossen am','demareeEndedAt',existing?.demareeEndedAt||'','','date')}
    </div>
    <hr class="form-divider">
    <div class="form-block">
    <div class="form-section-label">Käfigung</div>
    ${field('Gekäfigt am','kaefigungDate',existing?.kaefigungDate||'','','date')}
    ${field('👑 Königin freigelassen am','koeniginFreiDate',existing?.koeniginFreiDate||'','','date')}
    </div>
    <hr class="form-divider">
    <div class="form-block">
    <div class="form-section-label">${OXAL_BLOCK_ICON} Oxalsäure-Blockbehandlung</div>
    ${selectField('Stufe','oxalBlockStage',existing?.oxalBlockStage||'',[['','—'],['1','Stufe 1'],['2','Stufe 2'],['3','Stufe 3'],['4','Stufe 4'],['5','Stufe 5'],['6','Stufe 6']])}
    ${field('Erste Stufe (Bedampfung) am','oxalBlockStartAt',existing?.oxalBlockStartAt||'','','date')}
    ${field('Letzte Stufe am','oxalBlockLastAt',existing?.oxalBlockLastAt||'','','date')}
    <p class="muted" style="margin:.1rem 0 .5rem">Gilt nach 22 Tagen ab der ersten Stufe automatisch als abgeschlossen.</p>
    </div>
    <hr class="form-divider">
    <div class="form-block">
    <div class="form-section-label">Begattungskasten / Königinnenzucht</div>
    ${field('Umlarvdatum','umlarvDate',existing?.umlarvDate||'','','date')}
    ${field('Weiselprobe eingehängt','weiselprobeDate',existing?.weiselprobeDate||'','','date')}
    </div>
    <hr class="form-divider">
    ${existing?`
    <button type="button" class="btn btn-ghost block" id="m-requeue">⚠ Umweiselung markieren</button>
    <button type="button" class="btn btn-ghost block ${existing.breedFlag?'btn-active':''}" id="m-breed">${existing.breedFlag?'⭐ Nachzucht aufheben':'⭐ Als Nachzucht markieren'}</button>
    <button type="button" class="btn btn-ghost block" id="m-archive">📦 Ins Archiv verschieben</button>`:''}`,
    async(data,close,neu)=>{
      if(!data.name.trim()) return alert('Bitte einen Namen eingeben.');
      // honigRaeume aus hidden input holen (liegt außerhalb der form)
      const hrInp = document.getElementById('hr-data-input');
      if(hrInp) data.honigRaeume = hrInp.value;
      /* Ohne Startdatum waere der Block unsichtbar und liefe nie ab */
      if(data.oxalBlockStage && !data.oxalBlockStartAt){
        data.oxalBlockStartAt = data.oxalBlockLastAt || todayInput();
        showToast('Oxalsäure-Block: Startdatum fehlte, '+fmtDate(data.oxalBlockStartAt)+' eingetragen', 5000);
      }
      if(data.oxalBlockStage && !data.oxalBlockLastAt) data.oxalBlockLastAt = data.oxalBlockStartAt;
      /* Stufe geleert: Der Block ist zurueckgenommen, seine Daten gehoeren dazu */
      if(!data.oxalBlockStage && existing?.oxalBlockStage) data.oxalBlockStartAt = data.oxalBlockLastAt = '';
      if(data.scaleId && data.scaleId!==existing?.scaleId) await waageUmhaengen(data.scaleId, existing?.id, scales);
      if(existing){
        // existing als Basis – verhindert dass Felder wie requeueFlag etc. verloren gehen
        const payload = {...existing, ...data};
        /* Gewicht von Hand geaendert -> das "Stand"-Datum gehoert dazu */
        if(String(data.currentWeight||'')!==String(existing.currentWeight||''))
          payload.currentWeightDate = data.currentWeight ? todayInput() : '';
        await putColony(existing, payload);
        /* Block von Hand geaendert: Die Erinnerung an die naechste Stufe zieht mit */
        if(['oxalBlockStage','oxalBlockStartAt','oxalBlockLastAt'].some(f=>(payload[f]||'')!==(existing[f]||'')))
          await scheduleOxalBlockReminder(payload, payload.oxalBlockLastAt,
            oxalBlockInfo(payload)?.done ? 0 : parseInt(payload.oxalBlockStage)||0);
      } else {
        await api('POST','./api/colonies',{...data,neueId:neu,apiaryId,
          currentWeightDate:data.currentWeight?todayInput():'',createdAt:new Date().toISOString()});
      }
      close(); zurVoelkerliste();
    },
    existing?async(close)=>{
      if(!confirm('Volk inkl. aller Einträge endgültig löschen? Die gefütterten Mengen bleiben in der Jahresübersicht.')) return;
      await api('DELETE','./api/colonies/'+existing.id);
      close(); go('colonies',{apiaryId});
    }:null, true);

  wireQueenYearColor();
  wireHR(existing);

  if(existing){
    /* Speichert fuer sich; das Volk-Formular bleibt offen und kennt danach den neuen Stand */
    document.getElementById('m-beute').onclick=()=>beuteForm(existing.id, (neu)=>{
      Object.assign(existing, neu);
      const wahl=document.querySelector('.modal-body [name="setupId"]'); if(wahl) wahl.value=neu.setupId;
      showToast('Leergewicht gespeichert'); beuteInfo(existing.id);
    });
    const ab=document.getElementById('m-archive');
    /* Diese Knoepfe schliessen das Formular, ohne es zu speichern */
    const eingabenVerwerfen=()=>!ab?.closest('.modal-back')?._geaendert?.()
      || confirm('Die Änderungen im Formular sind noch nicht gespeichert und gehen verloren. Trotzdem fortfahren?');
    if(ab) ab.onclick=async()=>{
      if(!eingabenVerwerfen()) return;
      if(!confirm('Volk ins Archiv verschieben?')) return;
      ab.disabled=true;
      try{ await api('POST','./api/colonies/'+existing.id+'/archive'); document.querySelector('.modal-back')?.remove(); go('colonies',{apiaryId}); }
      catch(err){alert('Fehler: '+err.message);ab.disabled=false;}
    };
    const rq=document.getElementById('m-requeue');
    if(rq) rq.onclick=()=>{ if(!eingabenVerwerfen()) return; document.querySelector('.modal-back')?.remove(); requeueForm(existing,apiaryId); };
    const br=document.getElementById('m-breed');
    if(br) br.onclick=async()=>{
      if(!eingabenVerwerfen()) return;
      await putColony(existing,{...existing,breedFlag:existing.breedFlag?0:1});
      document.querySelector('.modal-back')?.remove(); zurVoelkerliste();
    };
  }
}

function requeueForm(colony, apiaryId) {
  const current = requeueParseReasons(colony);
  openModal('Umweiselung markieren',`
    <p class="muted">Gründe (mehrere möglich):</p>
    <div class="check-list">
      ${REQUEUE_REASONS.map((r)=>`<label class="check-item">
        <input type="checkbox" class="rq-check" value="${r}" ${current.includes(r)?'checked':''}><span>${esc(r)}</span></label>`).join('')}
    </div>
    ${textareaField('Sonstige Begründung','requeueNote',colony.requeueNote||'')}
    <label class="check-item" style="margin-top:.5rem">
      <input type="checkbox" id="rq-clear"> <span>Markierung aufheben</span></label>`,
    async(data,close)=>{
      const clear=document.getElementById('rq-clear')?.checked;
      const reasons=[...document.querySelectorAll('.rq-check:checked')].map((x)=>x.value);
      await putColony(colony,{...colony,requeueFlag:clear?0:1,requeueReasons:clear?'[]':JSON.stringify(reasons),requeueNote:clear?'':data.requeueNote});
      /* Umweiselungsliste (laufendes Jahr) mitziehen: aufheben = entfernen, markieren = manueller Eintrag */
      const year = String(new Date().getFullYear());
      await rqNacheinander(async()=>{
      const l = requeueLoadList(await apiGet('./api/settings'));
      const yl = l[year] ||= {};
      if(clear){
        const ents = await apiGet('./api/entries?colonyId='+colony.id);
        const met = Object.keys(requeueComputeAuto(ents, new Set([colony.id]))[year]?.[colony.id] || {});
        yl[colony.id] = {...(yl[colony.id]||{}), removedCriteria:met, manual:null, done:false, doneAt:''};
      } else {
        const reason = [reasons.join(', '), (data.requeueNote||'').trim()].filter(Boolean).join(' – ') || 'Am Volk markiert';
        yl[colony.id] = {...(yl[colony.id]||{}), manual:{reason, addedAt:todayInput()}, done:false, doneAt:''};
      }
      await requeueSaveList(l);
      });
      close(); zurVoelkerliste();
    },null);
}

/* ---------- Stockkarte ---------- */
/* Nach dem Speichern/Loeschen neu laden. Bis dahin ist die alte Liste gesperrt: Ein zweites
   Loeschen wuerde sonst noch mit dem alten Stand des Volks rechnen. */
function stockkarteNeu() {
  app.inert = true;
  return renderColony().finally(()=>{ app.inert = false; });
}
async function renderColony() {
  const veraltet = ansichtBeginnt();
  const [colony, entries, scales] = await Promise.all([
    apiGet('./api/colonies/'+nav.colonyId),
    apiGet('./api/entries?colonyId='+nav.colonyId),
    apiGet('./api/scales').catch(()=>[]), // nur fuer den Waagen-Link
  ]);
  if(veraltet()) return;
  if(!colony) return go('colonies',{apiaryId:nav.apiaryId});
  const isArchived=!!colony.archived;
  nav.apiaryId=colony.apiaryId;
  setHeader(colony.name,true);
  _lastEntryHash = JSON.stringify(entries);
  startAutoRefresh();

  let scaleLink='';
  if(colony.scaleId){
    const scale=scales.find((s)=>s.id===colony.scaleId);
    if(scale) scaleLink=`<button type="button" class="btn btn-ghost btn-sm scale-link" id="open-waage">⚖️ ${esc(scale.name)}</button>`;
  }

  app.innerHTML=`
    <div class="colony-head">
      ${(colony.status==='dead')?'<span class="status-skull status-skull-lg">💀</span>':(colony.status==='dissolved')?'<span class="status-skull status-skull-lg" title="Aufgelöst">✕</span>':(colony.status==='varroa')?'<img class="status-varroa-icon status-varroa-icon-lg" src="./icons/varroa.png" title="Varroa?" alt="Varroa?">':'<div class="dot dot-'+esc(colony.status||'ok')+' dot-lg" title="Zustand"></div>'}
      <div class="colony-meta">
        ${isArchived?'<span class="badge">📦 Archiviert · nur lesbar</span>':''}
        <div class="card-sub">${queenInfoLine(colony)}</div>
        ${colony.notes?`<div class="note-block">${esc(colony.notes)}</div>`:''}
        <div id="umlarv-info-block"></div>
        <div id="beute-info" class="card-sub card-sub-wrap"></div>
        ${(colony.weiselprobeDate || colony.kaefigungDate || colony.koeniginFreiDate) ? `
        <div class="umlarv-info">
          ${colony.weiselprobeDate ? `
          <div class="umlarv-row">
            <span class="umlarv-label">🐝 Weiselprobe:</span>
            <span class="umlarv-date">${fmtDate(colony.weiselprobeDate)}</span>
          </div>` : ''}
          ${colony.kaefigungDate && (!colony.koeniginFreiDate || colony.koeniginFreiDate < colony.kaefigungDate) ? (() => {
            const days = tageSeit(colony.kaefigungDate);
            return `<div class="umlarv-row">
              <span class="umlarv-label">${KAEFIG_SVG} Käfigung:</span>
              <span class="umlarv-date umlarv-warn">${fmtDate(colony.kaefigungDate)} (${days} Tage)</span>
            </div>`;
          })() : ''}
          ${colony.koeniginFreiDate && (!colony.kaefigungDate || colony.koeniginFreiDate >= colony.kaefigungDate) && kaefigungFreiVisible(colony) ? `
          <div class="umlarv-row">
            <span class="umlarv-label">👑 freigelassen:</span>
            <span class="umlarv-date umlarv-muted">${fmtDate(colony.koeniginFreiDate)}</span>
          </div>` : ''}
        </div>` : ''}
        ${colony.demareeStage&&demareeVisible(colony)?`<div class="demaree-badge ${colony.demareeEndedAt?'demaree-done':''}">${demareeLabel(colony)}</div>`:''}
        ${colony.oxalBlockStage&&oxalBlockVisible(colony)?`<div class="demaree-badge ${oxalBlockInfo(colony)?.done?'demaree-done':''}">${OXAL_BLOCK_ICON} ${oxalBlockLabel(colony)}</div>`:''}
        ${requeueBadge(colony)}${breedBadge(colony)}${scaleLink}
      </div>
      ${isArchived?'':'<button class="btn btn-ghost btn-sm" id="edit-colony">Bearbeiten</button>'}
    </div>
    ${isArchived?'':'<div class="toolbar"><button class="btn btn-primary" id="add-entry">+ Eintrag</button></div>'}
    <h2 class="section-h">Stockkarte</h2>
    ${entries.length===0?emptyState('Noch keine Einträge','Dokumentiere die erste Durchsicht.'):`
    <ul class="timeline">
      ${entries.map((e)=>{
        const extra=e.obs_extra?(typeof e.obs_extra==='string'?JSON.parse(e.obs_extra):e.obs_extra):{};
        return `<li class="entry" id="entry-${esc(e.id)}">
          <div class="entry-date">${fmtDate(e.date)}</div>
          <div class="entry-body">
            <div class="entry-type">${esc(e.type)}</div>
            ${obsChipsHTML(e.obs,extra)}
            ${e.temper&&e.temper!=='---'?`<span class="obs-chip">Sanftmut: ${esc(e.temper)}</span>`:''}
            ${e.strength&&e.strength!=='---'?`<span class="obs-chip">Volksstärke: ${esc(e.strength)}</span>`:''}
            ${e.food&&e.food!=='---'?`<span class="obs-chip">Futter: ${esc(e.food)}</span>`:''}
            ${e.demareeAction?`<div class="entry-badge entry-badge-demaree">Demaree Stufe ${esc(e.demareeAction)}</div>`:''}
            ${e.oxalBlockAction?`<div class="entry-badge entry-badge-oxblock">${OXAL_BLOCK_ICON} Block Stufe ${esc(e.oxalBlockAction)}</div>`:''}
            ${varroaCountBadgeHTML(e)}
            ${e.entryHrNr?`<div class="entry-badge entry-badge-hr">🍯 HR ${esc(e.entryHrNr)}</div>`:''}
            ${e.notes?`<div class="entry-notes">${esc(e.notes)}</div>`:''}
            <div class="photos">${(e.photos||[]).map((p)=>`
              <figure class="photo-fig">
                <img class="thumb" loading="lazy" src="${photoURL(p.id)}" data-full="${photoURL(p.id)}" data-cap="${esc(p.caption||'')}">
                ${p.caption?`<figcaption>${esc(p.caption)}</figcaption>`:''}
              </figure>`).join('')}</div>
          </div>
          ${isArchived?'':`<button class="btn btn-ghost btn-sm" data-edit="${e.id}">⋯</button>`}
        </li>`;
      }).join('')}
    </ul>`}`;

  // Umlarv-Info asynchron laden
  apiGet('./api/settings').then(settings => {
    const block = document.getElementById('umlarv-info-block');
    if (block) block.innerHTML = umlarvInfo(colony, settings);
  }).catch(()=>{});
  if(!isArchived) beuteInfo(colony.id);
  const waageBtn=$('#open-waage');
  if(waageBtn) waageBtn.onclick=()=>waageOeffnen({volkId:colony.id}, 'colony', {backScrollY:nav.backScrollY, from:nav.from, fromParams:nav.fromParams, restoreScrollY:window.scrollY});
  if(!isArchived){
    $('#edit-colony').onclick=()=>colonyForm(colony.apiaryId,colony);
    $('#add-entry').onclick=()=>entryForm(colony.id,null,colony,entries);
    app.querySelectorAll('[data-edit]').forEach((el)=>{
      const e=entries.find((x)=>x.id===el.dataset.edit);
      el.onclick=()=>entryForm(colony.id,e,colony,entries);
    });
  }
  app.querySelectorAll('.thumb').forEach((im)=>im.onclick=()=>openLightbox(im.dataset.full,im.dataset.cap));
}

/* ---------- Eintrag ---------- */
/* Neue Stufe aus einem Eintrag -> Felder am Volk. Ein nachgetragener aelterer Eintrag darf kein
   neueres Datum ueberschreiben; gehoert er zu einem frueheren Verfahren, bleibt das Volk, wie es ist. */
function demareeNeueStufe(c, laeuft, stufe, datum) {
  const stand = c.demareeStage ? (c.demareeEndedAt || c.demareedAt || '') : '';
  if(stand > datum && (!laeuft || datum < addDays(stand,-60))) return {};
  return {demareeStage:String(stufe), demareedAt: laeuft && stand > datum ? stand : datum, demareeEndedAt:''};
}
/* Neuestes Verfahren aus den Eintraegen mit einer Stufe (feld): hoechste Stufe, erstes und letztes Datum.
   Ein neues beginnt, sobald `tage` vergangen sind - seit Beginn (abStart) oder seit der letzten Stufe. */
function stufenStand(eintraege, feld, tage, abStart) {
  let g = [];
  eintraege.filter(e=>e.date && e[feld]).sort((a,b)=>a.date.localeCompare(b.date)).forEach(e=>{
    if(g.length && e.date >= addDays(g[abStart ? 0 : g.length-1].date, tage)) g = [];
    g.push(e);
  });
  return g.length ? {stufe:Math.max(...g.map(e=>parseInt(e[feld])||1)), start:g[0].date, letzte:g[g.length-1].date, ids:g.map(e=>e.id)} : null;
}
/* Eintrag mit Stufe umdatiert (datum) oder entfernt (datum leer): neuer Stand am Volk. Nur wenn das Volk
   bisher genau das zeigt, was die Eintraege ergeben - von Hand Gesetztes liefert null, ebenso, wenn vom
   Verfahren kein Eintrag uebrig ist. stand: {stufe, start, letzte} am Volk. */
function stufenNachziehen(stand, andere, eintrag, datum, feld, tage, abStart) {
  const davor = stufenStand([...andere, eintrag], feld, tage, abStart);
  const danach = stufenStand(datum ? [...andere, {...eintrag, date:datum}] : andere, feld, tage, abStart);
  if(!davor || !danach || davor.stufe!==(parseInt(stand.stufe)||0) || davor.letzte!==stand.letzte) return null;
  const gemeinsam = danach.ids.some(id=>id!==eintrag.id && davor.ids.includes(id));
  if(!gemeinsam && !danach.ids.includes(eintrag.id)) return null;
  /* Beginn von Hand am Volk gesetzt: bleibt, solange es dasselbe Verfahren ist */
  const start = gemeinsam && stand.start && stand.start!==davor.start ? stand.start : danach.start;
  return {stufe:String(danach.stufe), start, letzte:danach.letzte};
}
function blockNeueStufe(c, stufe, datum) {
  const start = c.oxalBlockStage ? (c.oxalBlockStartAt || c.oxalBlockLastAt || '') : '';
  const letzte = c.oxalBlockStage ? (c.oxalBlockLastAt || start) : '';
  if(stufe===1) return letzte > datum ? {} : {oxalBlockStage:'1', oxalBlockStartAt:datum, oxalBlockLastAt:datum};
  if(start && datum <= addDays(start,-OXAL_BLOCK_DAYS)) return {};
  return {oxalBlockStage:String(stufe), oxalBlockStartAt: start && start < datum ? start : datum,
    oxalBlockLastAt: letzte > datum ? letzte : datum};
}
function entryForm(colonyId, existing, colony, allEntries) {
  const photos=existing?(existing.photos||[]).map((p)=>({...p})):[];
  const settingsP=apiGet('./api/settings').catch(()=>({}));
  let varroaAuto=null;  // Ergebnis der automatischen Zaehlung ("🔍 Varroa")
  const hasVarroaCount = existing?.varroaCount !== undefined && existing?.varroaCount !== null && existing?.varroaCount !== '';
  const obs=new Set(existing?.obs||[]);
  const existingExtra=existing?.obs_extra?(typeof existing.obs_extra==='string'?JSON.parse(existing.obs_extra):existing.obs_extra):{};
  const swarmCounts={swarm_open_count:existingExtra.swarm_open_count||0,swarm_capped_count:existingExtra.swarm_capped_count||0};
  /* Altdaten (frühere Einzel-Toggles) migrieren, dann aus dem obs-Set entfernen */
  const selectValues={
    swarmMood: existingExtra.swarmMood || legacySwarmMoodFromObs(existing?.obs),
    wildbauLevel: existingExtra.wildbauLevel || legacyWildbauLevelFromStufe(existingExtra.wildbau_stufe),
    wabenAnzahl: existingExtra.wabenAnzahl || '',
  };
  ['no_ss','ss_stark','ss_normal','ss_gering','wildbau'].forEach((k)=>obs.delete(k));

  const FUETTER_TYPES    = ['Zuckerwasser (1 : 1,2)','Zuckerwasser (1 : 1)','Zuckerwasser (3 : 2)','Sirup'];

  /* abgeschlossenes Verfahren (z. B. Vorjahr) -> wieder bei Stufe 1 anfangen */
  const demareeLaeuft = demareeLaeuftNoch(colony);
  const curStage = demareeLaeuft ? (parseInt(colony.demareeStage)||0) : 0;
  const nextStage = Math.min(curStage+1, 5);
  const demareeButtonLabel = existing?.demareeAction ? `🔄 Demaree Stufe ${esc(existing.demareeAction)}` : demareeLaeuft ? `🔄 Demaree → Stufe ${nextStage}` : `🔄 Demaree starten (Stufe 1)`;
  let demareeActionVal = existing?.demareeAction || '';
  const vorher = kopie(existing); // Bildtexte werden direkt an den Foto-Objekten geaendert
  const oxBlockInfoCur = colony ? oxalBlockInfo(colony) : null;
  const oxNextStage = (!colony?.oxalBlockStage || oxBlockInfoCur?.done) ? 1 : Math.min((parseInt(colony.oxalBlockStage)||0)+1, OXAL_BLOCK_MAX_STAGE);
  const oxalBlockButtonLabel = existing?.oxalBlockAction ? `${OXAL_BLOCK_ICON} Block Stufe ${esc(existing.oxalBlockAction)}` : (colony?.oxalBlockStage && !oxBlockInfoCur?.done) ? `${OXAL_BLOCK_ICON} Block → Stufe ${oxNextStage}` : `${OXAL_BLOCK_ICON} Block starten (Stufe 1)`;
  let oxalBlockActionVal = existing?.oxalBlockAction || '';
  let entryHrNr = existing?.entryHrNr || '';
  let entryWeiselprobe = existing?.obs?.includes('weiselprobe') || false;
  let entryKaefigung      = existing?.obs?.includes('kaefigung')      || false;
  let entryOxal           = existing?.obs?.includes('oxal')           || false;
  let entryKoeniginFrei   = existing?.obs?.includes('koeniginFrei')   || false;
  let entryFutterkranzprobe    = existing?.obs?.includes('futterkranzprobe')    || false;
  let entryKoeniginAbgedrueckt = existing?.obs?.includes('koeniginabgedrueckt') || false;
  let entryWabenPositions = (existingExtra.wabenPositions||[]).slice();
  /* neuester ANDERER Eintrag des Volks, auf den die Pruefung zutrifft */
  const neuesterMit = (pruef)=>(allEntries||[]).filter(e=>e.id!==existing?.id && e.date && pruef(e))
    .sort((a,b)=>b.date.localeCompare(a.date) || (b.createdAt||'').localeCompare(a.createdAt||''))[0];
  /* Am selben Tag gilt der spaeter angelegte Eintrag; ein neuer ist immer der spaetere */
  const spaeterAls = (anderer, datum)=>!!anderer && (anderer.date>datum
    || (anderer.date===datum && !!existing && (anderer.createdAt||'')>(existing.createdAt||'')));
  /* Stammt das am Volk stehende Gewicht von diesem Eintrag? */
  const gewichtVonHier = !!existing && !!colony && !!existingExtra.gewicht && colony.currentWeightDate===existing.date
    && parseFloat(colony.currentWeight)===parseFloat(existingExtra.gewicht);
  /* Honigraum, den dieser Eintrag am Volk angelegt hat (nicht, wenn ihn im selben Jahr ein zweiter nennt;
     ohne Nummer und bei doppelt angelegter Nummer hat jeder Eintrag seinen eigenen) */
  const hrAlt = existing?.entryHrNr && !(existing.entryHrNr!=='--'
      && parseHR(colony||{}).filter(h=>h.nr===existing.entryHrNr).length<2 && (allEntries||[]).some(e=>e.id!==existing.id && e.entryHrNr===existing.entryHrNr
      && (e.date||'').slice(0,4)===(existing.date||'').slice(0,4)))
    ? {nr:existing.entryHrNr, date:existing.date} : null;
  /* Ebenso Demaree- und Block-Stufe. Wird die Aktion entfernt, gilt wieder die Stufe davor
     (bei Stufe 1 oder ohne aelteren Eintrag: kein Verfahren). Ein beendetes Demaree bleibt, wie es ist. */
  const demareeVonHier = !!existing?.demareeAction && !!colony?.demareeStage && !colony.demareeEndedAt
    && String(colony.demareeStage)===String(existing.demareeAction) && colony.demareedAt===existing.date;
  const blockVonHier = !!existing?.oxalBlockAction && !!colony?.oxalBlockStage
    && String(colony.oxalBlockStage)===String(existing.oxalBlockAction) && colony.oxalBlockLastAt===existing.date;
  const stufeDavor = (feld, ab) => {
    const stufe = parseInt(existing[feld])||1;
    const vorher = neuesterMit(e=>e[feld] && parseInt(e[feld])<=stufe && e.date<=existing.date && e.date>=(ab||''));
    return {stufe: stufe>1 && vorher ? String(vorher[feld]) : '', datum: vorher?.date || ''};
  };
  const demareeZurueck = (upd) => {
    const {stufe, datum} = stufeDavor('demareeAction', existing.date && addDays(existing.date,-60)); // nicht das Verfahren vom Vorjahr
    upd.demareeStage = stufe; upd.demareedAt = datum;
    if(!stufe && parseInt(existing.demareeAction)>1) showToast('Demaree am Volk entfernt: Für eine frühere Stufe gibt es keinen Eintrag.', 6000);
  };
  /* Erinnerung an die naechste Stufe neu setzen; ist der Block (auch mit dem neuen Stand) vorbei, nur aufraeumen */
  const blockErinnerung = (upd) => scheduleOxalBlockReminder(colony, upd.oxalBlockLastAt,
    oxalBlockInfo(upd)?.done ? 0 : parseInt(upd.oxalBlockStage)||0);
  const blockZurueck = (upd) => {
    let {stufe, datum} = stufeDavor('oxalBlockAction', colony.oxalBlockStartAt);
    /* Beginn am Volk liegt vor diesem Eintrag: Die Stufen davor sind von Hand gesetzt und bleiben */
    const nr = parseInt(existing.oxalBlockAction)||1;
    if(!stufe && nr>1 && colony.oxalBlockStartAt && colony.oxalBlockStartAt < existing.date) stufe = String(nr-1);
    upd.oxalBlockStage = stufe;
    upd.oxalBlockLastAt = stufe ? (datum || colony.oxalBlockStartAt) : '';
    if(!stufe) upd.oxalBlockStartAt = '';
  };
  /* Dieser Eintrag traegt eine Stufe und wurde umdatiert (datum) oder die Stufe entfernt (datum leer) */
  const andereEintraege = (allEntries||[]).filter(e=>e.id!==existing?.id);
  const demareeNachziehen = (upd, datum) => {
    if(colony.demareeEndedAt){
      /* falsches Jahr korrigiert: Der Eintrag startet erst jetzt ein neues Verfahren */
      if(datum > colony.demareeEndedAt && existing.date < addDays(colony.demareeEndedAt,-60))
        Object.assign(upd, demareeNeueStufe(colony, false, existing.demareeAction, datum));
      return;
    }
    const neu = stufenNachziehen({stufe:colony.demareeStage, letzte:colony.demareedAt}, andereEintraege, existing, datum, 'demareeAction', 61, false);
    if(neu){ upd.demareeStage = neu.stufe; upd.demareedAt = neu.letzte; }
    else if(demareeVonHier){ if(datum) upd.demareedAt = datum; else demareeZurueck(upd); }
  };
  const blockNachziehen = async(upd, datum) => {
    const neu = stufenNachziehen({stufe:colony.oxalBlockStage, start:colony.oxalBlockStartAt, letzte:colony.oxalBlockLastAt},
      andereEintraege, existing, datum, 'oxalBlockAction', OXAL_BLOCK_DAYS, true);
    if(neu) Object.assign(upd, {oxalBlockStage:neu.stufe, oxalBlockStartAt:neu.start, oxalBlockLastAt:neu.letzte});
    else {
      if(datum && String(existing.oxalBlockAction)==='1' && colony.oxalBlockStartAt===existing.date) upd.oxalBlockStartAt = datum;
      if(blockVonHier){ if(datum) upd.oxalBlockLastAt = datum; else blockZurueck(upd); }
    }
    if(['oxalBlockStage','oxalBlockStartAt','oxalBlockLastAt'].some(f=>upd[f]!==colony[f])) await blockErinnerung(upd);
  };

  openModal(existing?'Eintrag bearbeiten':'Neuer Eintrag',`
    ${obsTogglesHTML(obs,swarmCounts,selectValues,{temper:existing?.temper||'---', strength:existing?.strength||'---', food:existing?.food||'---'})}
    <label class="lbl">Aktionen</label>
    <div class="action-btns">
      <button type="button" class="obs-btn ${actionBtnHidden('demaree')} ${demareeActionVal?'on':''}" id="btn-demaree">${demareeButtonLabel}</button>
      <button type="button" class="obs-btn ${actionBtnHidden('hr')} ${entryHrNr?'on':''}" id="btn-hr">🍯 ${entryHrNr ? 'HR '+esc(entryHrNr) : '+ HR'}</button>
      <button type="button" class="obs-btn ${actionBtnHidden('weiselprobe')} ${entryWeiselprobe?'on':''}" id="btn-weiselprobe">🐝 + Weiselprobe</button>
      <button type="button" class="obs-btn ${actionBtnHidden('oxal')} ${entryOxal?'on':''}" id="btn-oxal">🧪 Oxalsäure Bedampfung</button>
      <button type="button" class="obs-btn ${actionBtnHidden('oxalblock')} ${oxalBlockActionVal?'on':''}" id="btn-oxal-block">${oxalBlockButtonLabel}</button>
      <button type="button" class="obs-btn ${actionBtnHidden('kaefigung')} ${entryKaefigung?'on':''}" id="btn-kaefigung">${KAEFIG_SVG} Käfigung</button>
      <button type="button" class="obs-btn ${actionBtnHidden('koeniginfrei')} ${entryKoeniginFrei?'on':''}" id="btn-koenigin-frei">👑 freigelassen</button>
      <button type="button" class="obs-btn ${actionBtnHidden('fuettern')} ${existingExtra.fuetterType?'on':''}" id="btn-fuettern">🍯 Fütterung</button>
      <button type="button" class="obs-btn ${actionBtnHidden('wabentyp')} ${entryWabenPositions.length?'on':''}" id="btn-wabentyp">${wabeBtnLabelHtml(entryWabenPositions)}</button>
      <button type="button" class="obs-btn ${actionBtnHidden('futterkranzprobe')} ${entryFutterkranzprobe?'on':''}" id="btn-futterkranzprobe">🍯 Futterkranzprobe</button>
      <button type="button" class="obs-btn ${actionBtnHidden('koeniginabgedrueckt')} ${entryKoeniginAbgedrueckt?'on':''}" id="btn-koenigin-abgedrueckt">👑 abgedrückt</button>
    </div>
    <div id="fuetter-block" style="${existingExtra.fuetterType?'':'display:none'}">
      ${selectField('Fütterungsart','fuetterType',existingExtra.fuetterType||FUETTER_TYPES[0],FUETTER_TYPES.map(t=>[t,t]))}
      ${field('Menge (Liter)','fuetterMenge',existingExtra.fuetterMenge||'','','number')}
    </div>
    ${selectField('Art','type',existing?.type||'',(existing?.type && !ENTRY_TYPES.includes(existing.type) ? [...ENTRY_TYPES, existing.type] : ENTRY_TYPES).map((t)=>[t,t]))}
    ${field('Datum','date',existing?.date||todayInput(),true,'date')}
    ${photoButtonsHTML()}
    <div id="entry-varroa-auto" class="varroa-auto" hidden></div>
    <div id="entry-varroa-wrap" ${hasVarroaCount?'':'hidden'}>
      <label class="lbl">Varroa (Anzahl Milben)</label>
      <input class="inp" name="varroaCount" type="number" min="0" inputmode="numeric" value="${hasVarroaCount?esc(existing.varroaCount):''}">
    </div>
    ${field('Gewicht (kg)','gewicht',existingExtra.gewicht||'','','number')}
    ${textareaField('Notizen','notes',existing?.notes)}`,
    async(data,close,neu)=>{
      /* existingExtra zuerst: Felder, die dieses Formular nicht kennt (z. B. die Teilgewichte
         aus der Gewichtserfassung), bleiben beim Bearbeiten erhalten. */
      const obs_extra={...existingExtra, ...swarmCounts, ...selectValues,
        gewicht: data.gewicht||'',
        fuetterType: document.getElementById('btn-fuettern')?.classList.contains('on') ? (data.fuetterType||'') : '',
        fuetterMenge: document.getElementById('btn-fuettern')?.classList.contains('on') ? (data.fuetterMenge||'') : '',
        wabenPositions: entryWabenPositions};
      delete obs_extra.wildbau_stufe; // Altfeld, steckt jetzt in wildbauLevel
      if(String(existingExtra.gewicht||'')!==String(data.gewicht||'')){ delete obs_extra.teilgewicht1; delete obs_extra.teilgewicht2; }
      const oxalBtn=document.getElementById('btn-oxal');
      if(oxalBtn?.classList.contains('on')) obs.add('oxal');
      else obs.delete('oxal');
      if(entryWeiselprobe) obs.add('weiselprobe');
      else obs.delete('weiselprobe');
      if(entryKaefigung) obs.add('kaefigung');
      else obs.delete('kaefigung');
      if(entryKoeniginFrei) obs.add('koeniginFrei');
      else obs.delete('koeniginFrei');
      const futterkranzprobeBtn=document.getElementById('btn-futterkranzprobe');
      if(futterkranzprobeBtn?.classList.contains('on')) obs.add('futterkranzprobe');
      else obs.delete('futterkranzprobe');
      const koeniginAbgedruecktBtn=document.getElementById('btn-koenigin-abgedrueckt');
      if(koeniginAbgedruecktBtn?.classList.contains('on')) obs.add('koeniginabgedrueckt');
      else obs.delete('koeniginabgedrueckt');
      /* nicht in photos: Nach einem Speicherfehler kann noch ein anderes Windelfoto gezaehlt werden */
      const windelfotos = varroaAuto ? await varroaAutoUpload(varroaAuto) : [];
      /* varroaCount kommt aus dem Formularfeld; varroaAnts mitschicken, sonst
         setzt der Server beides beim Bearbeiten einer Zaehlung auf leer. */
      const entryDate = data.date || todayInput();
      const payload={...data,date:entryDate,photos:[...photos,...windelfotos],obs:[...obs],obs_extra,demareeAction:demareeActionVal,entryHrNr,oxalBlockAction:oxalBlockActionVal,
        varroaAnts:existing?.varroaAnts||0};
      if(existing) await putEintrag(vorher,payload);
      else await api('POST','./api/entries',{...payload,neueId:neu,colonyId,createdAt:new Date().toISOString()});
      if(varroaAuto?.markUrl) URL.revokeObjectURL(varroaAuto.markUrl);
      /* Alle colony-Updates in einem einzigen PUT zusammenfassen */
      if(colony){
        let colonyUpdate = {...colony};
        let needsUpdate = false;
        /* Beim Bearbeiten eines alten Eintrags nur das ans Volk weitergeben, was sich an
           diesem Eintrag tatsaechlich geaendert hat – sonst wuerde z. B. eine Notiz-Korrektur
           die Demaree-Stufe erneut erhoehen oder ein altes Gewicht zurueckschreiben. */
        const dateChanged = !!existing && (existing.date||'') !== entryDate;
        if(demareeActionVal && !existing?.demareeAction){
          Object.assign(colonyUpdate, demareeNeueStufe(colony, demareeLaeuft, nextStage, entryDate));
          needsUpdate = true;
        }
        if(oxalBlockActionVal && !existing?.oxalBlockAction){
          const neu = blockNeueStufe(colony, oxNextStage, entryDate);
          Object.assign(colonyUpdate, neu);
          if(neu.oxalBlockStage){ needsUpdate = true; await blockErinnerung(colonyUpdate); }
        }
        /* Aktion abgewaehlt oder Datum des Eintrags korrigiert: am Volk nachziehen, wenn die
           Stufe dort von DIESEM Eintrag stammt. */
        if(existing?.demareeAction && (dateChanged || !demareeActionVal)){
          demareeNachziehen(colonyUpdate, demareeActionVal ? entryDate : ''); needsUpdate = true;
        }
        if(existing?.oxalBlockAction && (dateChanged || !oxalBlockActionVal)){
          await blockNachziehen(colonyUpdate, oxalBlockActionVal ? entryDate : ''); needsUpdate = true;
        }
        /* Datumsfelder am Volk: neu gesetzt -> eintragen; Datum des Eintrags geaendert oder
           Haken entfernt -> nur anpassen, wenn das Volk-Datum noch von DIESEM Eintrag stammt. */
        const syncDateField = (isOn, obsKey, fieldName) => {
          const wasOn = !!existing?.obs?.includes(obsKey);
          const fromThisEntry = wasOn && (colony[fieldName]||'') === (existing.date||'');
          const anderes = neuesterMit(e=>(e.obs||[]).includes(obsKey))?.date || '';
          /* nachgetragener aelterer Eintrag: das neuere Datum am Volk bleibt */
          if(isOn && !wasOn){ if(!(colony[fieldName]>entryDate)){ colonyUpdate[fieldName] = entryDate; needsUpdate = true; } }
          /* von hier, oder durch die Korrektur (z. B. falsches Jahr) jetzt der neueste */
          else if(isOn && dateChanged && (fromThisEntry || (colony[fieldName] && entryDate>colony[fieldName]))){ colonyUpdate[fieldName] = anderes>entryDate ? anderes : entryDate; needsUpdate = true; }
          else if(!isOn && fromThisEntry){ colonyUpdate[fieldName] = anderes; needsUpdate = true; }
        };
        syncDateField(entryWeiselprobe,  'weiselprobe',  'weiselprobeDate');
        syncDateField(entryKaefigung,    'kaefigung',    'kaefigungDate');
        syncDateField(entryKoeniginFrei, 'koeniginFrei', 'koeniginFreiDate');
        const gewichtUnveraendert = !!existing && String(existingExtra.gewicht||'') === String(data.gewicht||'') && !dateChanged;
        if(gewichtVonHier && !gewichtUnveraendert){
          /* Das Gewicht am Volk stammt von DIESEM Eintrag: Datum korrigiert oder Gewicht geaendert/
             geleert -> neuesten Stand neu bestimmen, sonst sperrt z. B. ein vertipptes
             Zukunftsdatum alle spaeteren Wiegungen. */
          const anderer = neuesterMit(e=>requeueEntryExtra(e).gewicht);
          const dieserGilt = data.gewicht && !spaeterAls(anderer, entryDate);
          colonyUpdate.currentWeight = dieserGilt ? data.gewicht : (anderer ? String(requeueEntryExtra(anderer).gewicht) : '');
          colonyUpdate.currentWeightDate = dieserGilt ? entryDate : (anderer ? anderer.date : '');
          needsUpdate = true;
        } else if(data.gewicht){
          const nichtAelter = (!colony.currentWeightDate || entryDate >= colony.currentWeightDate)
            && !spaeterAls(neuesterMit(e=>e.date===entryDate && requeueEntryExtra(e).gewicht), entryDate);
          if(!gewichtUnveraendert && nichtAelter){
            colonyUpdate.currentWeight = data.gewicht;
            colonyUpdate.currentWeightDate = entryDate;
            needsUpdate = true;
          }
        }
        /* Nummer unveraendert und nicht (allein) von hier: nichts anlegen, der Honigraum kann laengst geerntet sein */
        const hrGleich = !!existing && !hrAlt && entryHrNr===(existing.entryHrNr||'');
        const hrStand = hrNachEintrag(parseHR(colony), hrAlt, entryHrNr && !hrGleich ? {nr:entryHrNr, date:entryDate} : null);
        if(hrStand.voll) showToast(`⚠ Honigraum ${entryHrNr==='--'?'ohne Nummer':entryHrNr} nicht am Volk eingetragen: Es hat schon ${HR_MAX} Honigräume.`, 0);
        if(hrStand.geaendert){ colonyUpdate.honigRaeume = JSON.stringify(hrStand.hrs); needsUpdate = true; }
        if(needsUpdate) await putColony(colony, colonyUpdate);
      }
      await syncRequeueSafe(colonyId);
      close(); if(nav.view==='colony' && nav.colonyId===colonyId) stockkarteNeu();
    },
    existing?async(close)=>{
      if(!confirm('Diesen Eintrag löschen?')) return;
      await api('DELETE','./api/entries/'+existing.id);
      /* Am Volk stehende Angaben, die von DIESEM Eintrag stammen, auf den naechstaelteren
         Eintrag zuruecksetzen (oder leeren) - sonst zeigt das Volk z. B. eine geloeschte Kaefigung. */
      if(colony){
        const upd={...colony};
        [['weiselprobe','weiselprobeDate'],['kaefigung','kaefigungDate'],['koeniginFrei','koeniginFreiDate']].forEach(([key,feld])=>{
          if(!(existing.obs||[]).includes(key) || !colony[feld] || colony[feld]!==existing.date) return;
          upd[feld]=neuesterMit(e=>(e.obs||[]).includes(key))?.date||'';
        });
        if(gewichtVonHier){
          const vorher=neuesterMit(e=>requeueEntryExtra(e).gewicht);
          upd.currentWeight=vorher?String(requeueEntryExtra(vorher).gewicht):'';
          upd.currentWeightDate=vorher?vorher.date:'';
        }
        if(existing.demareeAction) demareeNachziehen(upd, '');
        if(existing.oxalBlockAction) await blockNachziehen(upd, '');
        const hrStand = hrNachEintrag(parseHR(colony), hrAlt, null);
        if(hrStand.geaendert) upd.honigRaeume = JSON.stringify(hrStand.hrs);
        await putColony(colony, upd);
      }
      await syncRequeueSafe(colonyId);
      close(); if(nav.view==='colony' && nav.colonyId===colonyId) stockkarteNeu();
    }:null);

  const typeSelect = document.querySelector('.modal-body select[name="type"]');

  /* "Buttons"-Button: Aktions-/Beobachtungs-Buttons per Popup ein-/ausblenden (direkt links neben Speichern) */
  const saveBtn = document.getElementById('m-save');
  if(saveBtn){
    const btnsBtn=document.createElement('button');
    btnsBtn.type='button';
    btnsBtn.className='btn btn-ghost btn-sm';
    btnsBtn.textContent='Buttons';
    btnsBtn.onclick=()=>openButtonManager();
    const saveWrap=document.createElement('div');
    saveWrap.style.cssText='display:flex;gap:.5rem;align-items:center';
    saveBtn.parentNode.insertBefore(saveWrap, saveBtn);
    saveWrap.appendChild(btnsBtn);
    saveWrap.appendChild(saveBtn);
  }

  /* Weiselprobe */
  const weiselBtn = document.getElementById('btn-weiselprobe');
  if(weiselBtn){
    weiselBtn.classList.toggle('on', entryWeiselprobe);
    weiselBtn.onclick = () => {
      entryWeiselprobe = !entryWeiselprobe;
      weiselBtn.classList.toggle('on', entryWeiselprobe);
    };
  }

  /* Oxalsäure */
  const oxalBtnEl = document.getElementById('btn-oxal');
  if(oxalBtnEl){
    if(existing?.obs?.includes('oxal')) oxalBtnEl.classList.add('on');
    oxalBtnEl.addEventListener('click', function(){ this.classList.toggle('on'); });
  }

  /* Futterkranzprobe – reiner Eintrags-Chip, kein Datum am Volk */
  const futterkranzprobeBtnEl = document.getElementById('btn-futterkranzprobe');
  if(futterkranzprobeBtnEl){
    if(existing?.obs?.includes('futterkranzprobe')) futterkranzprobeBtnEl.classList.add('on');
    futterkranzprobeBtnEl.addEventListener('click', function(){ this.classList.toggle('on'); });
  }

  /* Königin abgedrückt – reiner Eintrags-Chip, kein Datum am Volk */
  const koeniginAbgedruecktBtnEl = document.getElementById('btn-koenigin-abgedrueckt');
  if(koeniginAbgedruecktBtnEl){
    if(existing?.obs?.includes('koeniginabgedrueckt')) koeniginAbgedruecktBtnEl.classList.add('on');
    koeniginAbgedruecktBtnEl.addEventListener('click', function(){ this.classList.toggle('on'); });
  }

  /* Käfigung – setzt Datum am Volk */
  const kaefBtn = document.getElementById('btn-kaefigung');
  if(kaefBtn){
    kaefBtn.classList.toggle('on', entryKaefigung);
    kaefBtn.onclick = () => {
      entryKaefigung = !entryKaefigung;
      kaefBtn.classList.toggle('on', entryKaefigung);
    };
  }

  const koeFreibtn = document.getElementById('btn-koenigin-frei');
  if(koeFreibtn){
    koeFreibtn.classList.toggle('on', entryKoeniginFrei);
    koeFreibtn.onclick = () => {
      entryKoeniginFrei = !entryKoeniginFrei;
      koeFreibtn.classList.toggle('on', entryKoeniginFrei);
    };
  }

  const fuetternBtn = document.getElementById('btn-fuettern');
  if(fuetternBtn){
    fuetternBtn.onclick = () => {
      fuetternBtn.classList.toggle('on');
      const fb = document.getElementById('fuetter-block');
      if(fb) fb.style.display = fuetternBtn.classList.contains('on') ? '' : 'none';
      if(fuetternBtn.classList.contains('on') && typeSelect){
        typeSelect.value = 'Fütterung';
      }
    };
  }

  const hrBtn=document.getElementById('btn-hr');
  if(hrBtn) hrBtn.onclick=()=>{
    const setzeHr=(nr,close)=>{ entryHrNr=nr; hrBtn.textContent = nr ? '🍯 HR '+nr : '🍯 + HR'; hrBtn.classList.toggle('on',!!nr); close(); return Promise.resolve(); };
    const hrModal=openModal('Honigraum',`
      <label class="lbl">HR-Nummer</label>
      <input class="inp" name="hrNr" type="text" maxlength="2" placeholder="--" value="${entryHrNr==='--'?'':esc(entryHrNr)}">
      <p class="muted">Leer lassen = Honigraum ohne Nummer</p>`,
      async(data,close)=>{
        const nr=data.hrNr.trim().replace(/^-*$/,'--');
        /* Unveraendert (oder wieder wie gespeichert): nicht noch einmal fragen */
        if(nr!=='--' && nr!==entryHrNr && nr!==existing?.entryHrNr){
          const treffer=hrTreffer(await apiGet('./api/colonies?alle=1'), nr, hrAlt && {id:colonyId, ...hrAlt});
          if(treffer.length) return hrDoppeltHinweis(hrModal, nr, treffer, colonyId, ()=>setzeHr(nr,close));
        }
        return setzeHr(nr,close);
      },
      entryHrNr ? (close)=>setzeHr('',close) : null);
    if(entryHrNr) hrModal.querySelector('#m-del').textContent='Kein Honigraum';
  };
  const demBtn=document.getElementById('btn-demaree');
  if(demBtn) demBtn.onclick=()=>{ demareeActionVal=demareeActionVal?'':(existing?.demareeAction||String(nextStage)); demBtn.classList.toggle('on',!!demareeActionVal); };
  const oxBlockBtn=document.getElementById('btn-oxal-block');
  if(oxBlockBtn) oxBlockBtn.onclick=()=>{ oxalBlockActionVal=oxalBlockActionVal?'':(existing?.oxalBlockAction||String(oxNextStage)); oxBlockBtn.classList.toggle('on',!!oxalBlockActionVal); };

  const wabeTypBtn=document.getElementById('btn-wabentyp');
  if(wabeTypBtn) wabeTypBtn.onclick=()=>{
    openModal('Wabe – Typ je Position',`
      <label class="lbl">Wabentyp je Position (1–12)</label>
      <div class="wabe-pos-grid">${wabePosTypeGridHTML(entryWabenPositions)}</div>
      <p class="muted">Für jede Position optional einen Wabentyp wählen – auch unterschiedliche Typen an verschiedenen Positionen möglich.
      Häkchen „Tausch" setzen, wenn eine vorhandene Wabe ausgetauscht statt eine neue hinzugefügt wird (in der Übersicht vorne als farbiges ⇄ statt „+" markiert).</p>`,
      (data,close)=>{
        entryWabenPositions=readWabePosTypeGrid();
        wabeTypBtn.innerHTML = wabeBtnLabelHtml(entryWabenPositions);
        wabeTypBtn.classList.toggle('on', entryWabenPositions.length>0);
        close(); return Promise.resolve();
      },null);
  };
  /* Bewusst kein Auto-Fokus aufs Datumsfeld mehr: es liegt mitten im Formular, der Fokus
     scrollte das Fenster dorthin (Handy: man musste erst nach oben; Chrome am PC trotz
     preventScroll). Datum ist ohnehin mit heute vorbelegt. */
  wireObs(obs,swarmCounts,selectValues);
  /* Felder dieses Formulars festhalten: Ist die Zaehlung fertig, kann schon ein anderes offen sein */
  const varroaWrap=document.getElementById('entry-varroa-wrap'), varroaEl=document.getElementById('entry-varroa-auto'),
    varroaInp=varroaWrap.querySelector('input[name="varroaCount"]');
  wirePhotos(photos,'form-thumbs',allEntries,existing?.id, async(file, fromSaved)=>{
    const s=await settingsP;
    varroaWrap.hidden=false;
    const auto=await varroaAutoCount(file, varroaEl, varroaInp, s.varroaFotoSpeichern!=='false', varroaAuto, ()=>{
        varroaAuto=null;
        if(!hasVarroaCount && !varroaInp.value) varroaWrap.hidden=true;
      }, fromSaved);
    if(auto!==undefined) varroaAuto=auto;
  });
}

/* ---------- Sammeleintrag ---------- */
/* Zusatz fuer Sammelvorgaenge: Voelker, die es am Server nicht mehr gibt */
const volkWegText = (namen) => namen.length ? `\n\nÜbersprungen, weil inzwischen gelöscht: Volk ${namen.join(', ')}` : '';
function massEntryForm(apiaryId, colonies) {
  const obs=new Set(),swarmCounts={swarm_open_count:0,swarm_capped_count:0},massPhotos=[];
  let massWeiselprobe=false, massKaefigung=false, massKoeniginFrei=false;
  let massWabenPositions=[];
  /* Je Volk feste Eintrags-ID: Bricht das Speichern mittendrin
     ab, macht der naechste Versuch dort weiter, statt alles doppelt anzulegen. */
  const massStand=new Map();
  const selectValues={swarmMood:'', wildbauLevel:'', wabenAnzahl:''};
  const FUETTER_TYPES=['Zuckerwasser (1 : 1,2)','Zuckerwasser (1 : 1)','Zuckerwasser (3 : 2)','Sirup'];
  openModal('Sammeleintrag',`
    <label class="lbl">Völker auswählen *</label>
    <label class="check-item"><input type="checkbox" id="mass-select-all"><span><strong>Alle auswählen</strong></span></label>
    <div class="check-list">${colonies.map((c)=>`<label class="check-item"><input type="checkbox" class="col-check" value="${c.id}"><span>${esc(c.name)}</span></label>`).join('')}</div>
    ${obsTogglesHTML(obs,swarmCounts,selectValues,{food:'---'})}
    <label class="lbl">Aktionen</label>
    <div class="action-btns">
      <button type="button" class="obs-btn ${actionBtnHidden('weiselprobe')}" id="mass-btn-weiselprobe">🐝 + Weiselprobe</button>
      <button type="button" class="obs-btn ${actionBtnHidden('oxal')}" id="mass-btn-oxal">🧪 Oxalsäure Bedampfung</button>
      <button type="button" class="obs-btn ${actionBtnHidden('kaefigung')}" id="mass-btn-kaefigung">${KAEFIG_SVG} Käfigung</button>
      <button type="button" class="obs-btn ${actionBtnHidden('koeniginfrei')}" id="mass-btn-koenigin-frei">👑 freigelassen</button>
      <button type="button" class="obs-btn ${actionBtnHidden('fuettern')}" id="mass-btn-fuettern">🍯 Fütterung</button>
      <button type="button" class="obs-btn ${actionBtnHidden('wabentyp')}" id="mass-btn-wabentyp">${wabeBtnLabelHtml(massWabenPositions)}</button>
      <button type="button" class="obs-btn ${actionBtnHidden('futterkranzprobe')}" id="mass-btn-futterkranzprobe">🍯 Futterkranzprobe</button>
      <button type="button" class="obs-btn ${actionBtnHidden('koeniginabgedrueckt')}" id="mass-btn-koenigin-abgedrueckt">👑 abgedrückt</button>
    </div>
    <div id="mass-fuetter-block" style="display:none">
      ${selectField('Fütterungsart','fuetterType',FUETTER_TYPES[0],FUETTER_TYPES.map(t=>[t,t]))}
      ${field('Menge (Liter)','fuetterMenge','','','number')}
    </div>
    ${selectField('Art','type',ENTRY_TYPES[0],ENTRY_TYPES.map((t)=>[t,t]))}
    ${field('Datum','date',todayInput(),true,'date')}
    ${textareaField('Notizen','notes')}
    <label class="lbl">Fotos</label>
    <div class="photo-grid" id="mass-thumbs"></div>
    <div class="photo-row">
      <label class="btn btn-photo">📷 Kamera<input type="file" accept="image/*" capture="environment" class="mass-photo" hidden></label>
      <label class="btn btn-photo">🖼 Galerie<input type="file" accept="image/*" multiple class="mass-photo" hidden></label>
    </div>`,
    async(data,close)=>{
      const ids=[...document.querySelectorAll('.col-check:checked')].map((x)=>x.value);
      if(ids.length===0) return alert('Bitte mindestens ein Volk auswählen.');
      const oxalMassBtn=document.getElementById('mass-btn-oxal');
      if(oxalMassBtn?.classList.contains('on')) obs.add('oxal'); else obs.delete('oxal');
      const futterkranzprobeMassBtn=document.getElementById('mass-btn-futterkranzprobe');
      if(futterkranzprobeMassBtn?.classList.contains('on')) obs.add('futterkranzprobe'); else obs.delete('futterkranzprobe');
      const koeniginAbgedruecktMassBtn=document.getElementById('mass-btn-koenigin-abgedrueckt');
      if(koeniginAbgedruecktMassBtn?.classList.contains('on')) obs.add('koeniginabgedrueckt'); else obs.delete('koeniginabgedrueckt');
      /* wie beim Einzeleintrag auch in der Stockkarte festhalten, nicht nur als Datum am Volk */
      [['weiselprobe',massWeiselprobe],['kaefigung',massKaefigung],['koeniginFrei',massKoeniginFrei]]
        .forEach(([key,an])=>{ if(an) obs.add(key); else obs.delete(key); });
      const obs_extra={...swarmCounts, ...selectValues,
        fuetterType: document.getElementById('mass-btn-fuettern')?.classList.contains('on') ? (data.fuetterType||'') : '',
        fuetterMenge: document.getElementById('mass-btn-fuettern')?.classList.contains('on') ? (data.fuetterMenge||'') : '',
        wabenPositions: massWabenPositions};
      const datum=data.date||todayInput();
      let fertig=0;
      const weg=[];
      try{
        for(const cid of ids){
         try{
          if(!massStand.has(cid)) massStand.set(cid,neueId());
          /* Jedes Foto nur einmal hochladen, alle Eintraege zeigen darauf (der Server loescht die
             Datei erst, wenn kein Eintrag sie mehr braucht) */
          for(const mp of massPhotos) mp.id ||= (await api('POST','./api/photos',mp.blob,true)).id;
          const photos=massPhotos.map(mp=>({id:mp.id,caption:mp.caption||''}));
          await api('POST','./api/entries',{neueId:massStand.get(cid),colonyId:cid,type:data.type,date:datum,notes:data.notes,food:data.food,photos,obs:[...obs],obs_extra,createdAt:new Date().toISOString()});
          const col=colonies.find(c=>c.id===cid);
          if(col && (massWeiselprobe||massKaefigung||massKoeniginFrei)){
            const upd={...col};
            /* nachgetragener aelterer Eintrag: das neuere Datum am Volk bleibt */
            const setze=(an,feld)=>{ if(an && !(col[feld]>datum)) upd[feld]=datum; };
            setze(massWeiselprobe,'weiselprobeDate');
            setze(massKaefigung,'kaefigungDate');
            setze(massKoeniginFrei,'koeniginFreiDate');
            await putColony(col, upd);
          }
          fertig++;
         }catch(err){
          if(err.status!==404) throw err;
          weg.push(colonies.find(c=>c.id===cid)?.name||'?'); // inzwischen geloescht: die uebrigen trotzdem eintragen
         }
        }
      }catch(err){
        throw new Error(`${err.message}\n\n${fertig} von ${ids.length} Völkern sind gespeichert. „Speichern“ nochmal antippen, um den Rest nachzuholen (nichts wird doppelt angelegt).`);
      }
      await syncRequeueSafe();
      close(); alert(fertig+' Einträge erstellt.'+volkWegText(weg)); if(nav.view==='colonies') renderColonies();
    },null);
  wireObs(obs,swarmCounts,selectValues);

  document.getElementById('mass-select-all')?.addEventListener('change', (e) => {
    document.querySelectorAll('.col-check').forEach(chk => chk.checked = e.target.checked);
  });

  const massTypeSelect=document.querySelector('.modal-body select[name="type"]');
  document.getElementById('mass-btn-fuettern')?.addEventListener('click',function(){
    this.classList.toggle('on');
    const fb=document.getElementById('mass-fuetter-block');
    if(fb) fb.style.display=this.classList.contains('on')?'':'none';
    if(this.classList.contains('on') && massTypeSelect){
      massTypeSelect.value='Fütterung';
    }
  });
  document.getElementById('mass-btn-weiselprobe')?.addEventListener('click',function(){
    massWeiselprobe=!massWeiselprobe; this.classList.toggle('on',massWeiselprobe);
  });
  document.getElementById('mass-btn-oxal')?.addEventListener('click',function(){
    this.classList.toggle('on');
  });
  document.getElementById('mass-btn-futterkranzprobe')?.addEventListener('click',function(){
    this.classList.toggle('on');
  });
  document.getElementById('mass-btn-koenigin-abgedrueckt')?.addEventListener('click',function(){
    this.classList.toggle('on');
  });
  document.getElementById('mass-btn-kaefigung')?.addEventListener('click',function(){
    massKaefigung=!massKaefigung; this.classList.toggle('on',massKaefigung);
  });
  document.getElementById('mass-btn-koenigin-frei')?.addEventListener('click',function(){
    massKoeniginFrei=!massKoeniginFrei; this.classList.toggle('on',massKoeniginFrei);
  });
  const massWabeTypBtn=document.getElementById('mass-btn-wabentyp');
  if(massWabeTypBtn) massWabeTypBtn.onclick=()=>{
    openModal('Wabe – Typ je Position',`
      <label class="lbl">Wabentyp je Position (1–12)</label>
      <div class="wabe-pos-grid">${wabePosTypeGridHTML(massWabenPositions)}</div>
      <p class="muted">Für jede Position optional einen Wabentyp wählen – auch unterschiedliche Typen an verschiedenen Positionen möglich.
      Häkchen „Tausch" setzen, wenn eine vorhandene Wabe ausgetauscht statt eine neue hinzugefügt wird (in der Übersicht vorne als farbiges ⇄ statt „+" markiert).</p>`,
      (data,close)=>{
        massWabenPositions=readWabePosTypeGrid();
        massWabeTypBtn.innerHTML = wabeBtnLabelHtml(massWabenPositions);
        massWabeTypBtn.classList.toggle('on', massWabenPositions.length>0);
        close(); return Promise.resolve();
      },null);
  };
  /* "Buttons"-Button: Aktions-/Beobachtungs-Buttons per Popup ein-/ausblenden (direkt links neben Speichern) */
  const massSaveBtn = document.getElementById('m-save');
  if(massSaveBtn){
    const massBtnsBtn=document.createElement('button');
    massBtnsBtn.type='button';
    massBtnsBtn.className='btn btn-ghost btn-sm';
    massBtnsBtn.textContent='Buttons';
    massBtnsBtn.onclick=()=>openButtonManager();
    const massSaveWrap=document.createElement('div');
    massSaveWrap.style.cssText='display:flex;gap:.5rem;align-items:center';
    massSaveBtn.parentNode.insertBefore(massSaveWrap, massSaveBtn);
    massSaveWrap.appendChild(massBtnsBtn);
    massSaveWrap.appendChild(massSaveBtn);
  }

  const thumbs=$('#mass-thumbs');
  const drawMass=()=>{
    thumbs.innerHTML=massPhotos.map((mp,i)=>`<div class="photo-card"><div class="thumb-wrap"><img class="thumb" src="${mp.url}"><button class="thumb-del" type="button" data-i="${i}">✕</button></div><input class="cap-inp" data-i="${i}" placeholder="Beschreibung" value="${esc(mp.caption||'')}"></div>`).join('');
    thumbs.querySelectorAll('.thumb-del').forEach((b)=>b.onclick=()=>{massPhotos.splice(+b.dataset.i,1);drawMass();});
    thumbs.querySelectorAll('.cap-inp').forEach((inp)=>inp.oninput=()=>{massPhotos[+inp.dataset.i].caption=inp.value;});
  };
  const massFormular=thumbs.closest('.modal-back');
  document.querySelectorAll('.mass-photo').forEach((inp)=>inp.onchange=async(ev)=>{
    const labels=[...document.querySelectorAll('.btn-photo')];labels.forEach((l)=>l.classList.add('busy'));
    await fotoArbeit(thumbs, async()=>{
      for(const f of [...ev.target.files]){
        try{const blob=await resizeImage(f);massPhotos.push({blob,url:URL.createObjectURL(blob),caption:''});}
        catch(err){ massFormular._fotos.fehler++; alert('Foto-Fehler: '+err.message); }
      }
      ev.target.value='';drawMass();
    });
    labels.forEach((l)=>l.classList.remove('busy'));
  });
  drawMass();
}

/* ---------- Alle Völker ---------- */
async function renderAll() {
  const veraltet = ansichtBeginnt();
  setHeader('Alle Völker', true);
  const [settings, all] = await Promise.all([apiGet('./api/settings'), ladeAlleVoelker()]);
  const cols = getAllCols(settings);
  const uebersicht = cols.showLastEntry ? await apiGet('./api/entries/uebersicht') : {};
  if(veraltet()) return;

  // Alphabetisch, BK* ans Ende
  all.sort((a,b) => {
    const aIsBK = isBkName(a.name);
    const bIsBK = isBkName(b.name);
    if(aIsBK && !bIsBK) return 1;
    if(!aIsBK && bIsBK) return -1;
    return a.name.localeCompare(b.name, 'de', {numeric:true});
  });

  if(all.length === 0) {
    app.innerHTML = emptyState('Keine Völker', 'Noch keine Völker angelegt.');
    return;
  }

  const lastEntryMap = {};
  all.forEach(c=>{ lastEntryMap[c.id] = uebersicht[c.id] ? fmtDate(uebersicht[c.id].datum) : ''; });
  const STATUS_ICON = { ok:'🟢', watch:'🟡', varroa:'<img class="status-varroa-icon-sm" src="./icons/varroa.png" alt="Varroa?">', weak:'🟠', dead:'💀', dissolved:'✕' };
  const schlupfDays = parseInt(settings.schlupfDays || '11');
  const eilageDays  = parseInt(settings.eilageDays  || '28');
  const today = todayInput();

  app.innerHTML = `
    <div class="toolbar" style="justify-content:space-between;align-items:center">
      <span class="muted">${all.length} Völker · alphabetisch</span>
      <button class="btn btn-ghost btn-sm" id="print-all">🖨 Drucken</button>
    </div>
    <ul class="all-list${cols.showStatus&&cols.showFlags&&all.some(c=>c.requeueFlag||c.breedFlag)?' has-flags':''}">
      ${all.map(c => {
        const status = STATUS_ICON[c.status||'ok'] || '🟢';
        const _reqReasons = c.requeueFlag ? requeueParseReasons(c) : [];
        const _reqCls = _reqReasons.includes('Sanftmut') ? 'requeue-dot-sm requeue-red' : 'requeue-dot-sm requeue-orange';
        const requeue = c.requeueFlag ? `<span class="${_reqCls}" title="Umweiselung">⚠</span>` : '';
        const breed   = c.breedFlag   ? '<span class="breed-dot-sm"   title="Nachzucht">⭐</span>' : '';
        const demaree = c.demareeStage && !c.demareeEndedAt && demareeVisible(c)
          ? `<span class="all-badge all-demaree">D${esc(c.demareeStage)}</span>` : '';
        const _oxInfo = c.oxalBlockStage ? oxalBlockInfo(c) : null;
        const oxblock = _oxInfo && !_oxInfo.done
          ? `<span class="all-badge all-oxblock" title="${esc(oxalBlockLabel(c))}">${OXAL_BLOCK_ICON}${esc(c.oxalBlockStage)} (${_oxInfo.daysSinceStart}/${OXAL_BLOCK_DAYS}T)</span>` : '';

        // Königin
        const qYear2 = c.queenYear && c.queenYear !== 'unbekannt'
          ? String(c.queenYear).slice(-2) : '';
        const qBadge = qYear2
          ? `<span class="qbadge q-${queenClass(c.queenYear)}" style="font-size:.7rem;padding:0 .25rem">${qYear2}</span> ` : '';
        const qNr  = c.queenNr  ? `(${esc(c.queenNr)})` : '';
        const qGen = c.queenGen === 'F0' ? '👑' : (c.queenGen ? esc(c.queenGen) : '');

        // Honigräume
        const hrBadge = hrCountBadge(c, 'all-badge all-hr');

        // Umlarv
        let umlarvBadge = '';
        if(c.umlarvDate) {
          const schlupf = addDays(c.umlarvDate, schlupfDays);
          const eilage  = addDays(c.umlarvDate, schlupfDays + eilageDays);
          // Nächsten noch ausstehenden Termin anzeigen
          let label, date2, cls;
          if(today <= schlupf) {
            label='👑 Schlupf'; date2=schlupf; cls='all-umlarv';
          } else if(today <= eilage) {
            label='🥚 Eilage'; date2=eilage; cls='all-umlarv';
          } else {
            label='🐛 Umgelarvt'; date2=c.umlarvDate; cls='all-umlarv-done';
          }
          umlarvBadge = `<span class="all-badge ${cls}" title="Umgelarvt: ${fmtDate(c.umlarvDate)} · Schlupf: ${fmtDate(schlupf)} · Eilage: ${fmtDate(eilage)}">${label}: ${fmtDate(date2)}</span>`;
        }

        const notesSnip = cols.showNotes && c.notes ? `<span class="all-badge" style="color:var(--ink-soft)">${esc(c.notes.slice(0,20))}${c.notes.length>20?'…':''}</span>` : '';
        const lastEnt = cols.showLastEntry && lastEntryMap[c.id] ? `<span class="all-badge" style="background:#f1f3f5;color:var(--ink-soft)">📋 ${lastEntryMap[c.id]}</span>` : '';
        return `<li class="all-row" data-colony="${c.id}" data-apiary="${c._apiaryId||c.apiaryId}">
          <div class="all-line1">
          <span class="all-head">
          ${cols.showStatus||(cols.showFlags&&(requeue||breed))?`<span class="all-status">${cols.showStatus?status:''}${cols.showFlags?requeue+breed:''}</span>`:''}
          <span class="all-name">${esc(c.name)}</span>
          ${cols.showApiary?`<span class="all-sub">${esc(c._apiaryName)}</span>`:''}
          ${(cols.showQueenYear&&qBadge)||(cols.showQueenNr&&qNr)||(cols.showQueenGen&&qGen)?`<span class="all-queen">${cols.showQueenYear?qBadge:''}${cols.showQueenNr&&qNr ? qNr+' ' : ''}${cols.showQueenGen?qGen:''}</span>`:''}
          </span>
          <span class="all-badges">
            ${cols.showHr?hrBadge:''}
            ${cols.showDemaree?demaree:''}
            ${cols.showOxalBlock?oxblock:''}
            ${cols.showUmlarv?umlarvBadge:''}
            ${cols.showWeisel&&c.weiselprobeDate?`<span class="all-badge all-weisel">🐝 ${fmtDate(c.weiselprobeDate)}</span>`:''}
            ${cols.showKaef&&c.kaefigungDate&&(!c.koeniginFreiDate||c.koeniginFreiDate<c.kaefigungDate)?`<span class="all-badge all-kaef">${KAEFIG_SVG} ${tageSeit(c.kaefigungDate)}T</span>`:''}
            ${lastEnt}${notesSnip}
          </span>
          </div>
          ${cols.showSource&&c.source?`<div class="all-source">${esc(c.source)}</div>`:''}
        </li>`;
      }).join('')}
    </ul>`;

  app.querySelectorAll('.all-row').forEach(el => {
    el.onclick = () => go('colony', {
      colonyId: el.dataset.colony,
      apiaryId: el.dataset.apiary,
      from: 'all', fromParams: {restoreScrollY: window.scrollY}
    });
  });

  const printBtn = document.getElementById('print-all');
  if(printBtn) printBtn.onclick = () => printAllList(all, settings, lastEntryMap);
}

/* ---------- Druck der Alle-Liste ---------- */
function printAllList(all, settings, lastEntryMap={}) {
  const STATUS_TEXT = { ok:'In Ordnung', watch:'Beobachten', varroa:'Varroa?', weak:'Schwach', dead:'Tot', dissolved:'Aufgelöst' };
  const cols = getAllCols(settings);
  const schlupfDays = parseInt(settings.schlupfDays || '11');
  const eilageDays  = parseInt(settings.eilageDays  || '28');
  const today = todayInput();
  const dateStr = new Date().toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'});

  const mitStatus = cols.showFlags || cols.showDemaree || cols.showOxalBlock;
  const rows = all.map(c => {
    const flags = [];
    if(cols.showFlags && c.requeueFlag) flags.push('Umweiselung');
    if(cols.showFlags && c.breedFlag)   flags.push('Nachzucht');
    if(cols.showDemaree && c.demareeStage && !c.demareeEndedAt && demareeVisible(c)) flags.push('Demaree '+c.demareeStage);
    if(cols.showOxalBlock){
      const oi = c.oxalBlockStage ? oxalBlockInfo(c) : null;
      if(oi && !oi.done) flags.push('Oxal-Block Stufe '+c.oxalBlockStage+' ('+oi.daysSinceStart+'/'+OXAL_BLOCK_DAYS+'T)');
    }
    const hrs = parseHR(c);
    const hrTxt = hrs.length ? esc(hrs.length+' HR'+hrNummernText(hrs)) : '';
    let zucht = '';
    if(c.umlarvDate){
      const schlupf = addDays(c.umlarvDate, schlupfDays);
      const eilage  = addDays(c.umlarvDate, schlupfDays+eilageDays);
      zucht = `Schlupf ${fmtDate(schlupf)}, Eilage ${fmtDate(eilage)}`;
    }
    const cells = [];
    cells.push(`<td>${esc(c.name)}</td>`);
    if(cols.showApiary)  cells.push(`<td>${esc(c._apiaryName||'')}</td>`);
    if(cols.showStatus)  cells.push(`<td>${STATUS_TEXT[c.status||'ok']||''}</td>`);
    if(cols.showQueenYear) cells.push(`<td>${c.queenYear && c.queenYear!=='unbekannt' ? String(c.queenYear).slice(-2) : '?'}</td>`);
    if(cols.showQueenNr)   cells.push(`<td>${esc(c.queenNr||'')}</td>`);
    if(cols.showQueenGen)  cells.push(`<td>${esc(c.queenGen||'')}</td>`);
    if(cols.showSource)  cells.push(`<td>${esc(c.source||'')}</td>`);
    if(cols.showHr)      cells.push(`<td>${hrTxt}</td>`);
    if(mitStatus)        cells.push(`<td>${esc(flags.join(', '))}</td>`);
    if(cols.showUmlarv)  cells.push(`<td>${zucht}</td>`);
    if(cols.showWeisel)  cells.push(`<td>${c.weiselprobeDate?fmtDate(c.weiselprobeDate):''}</td>`);
    if(cols.showKaef)    cells.push(`<td>${c.kaefigungDate&&(!c.koeniginFreiDate||c.koeniginFreiDate<c.kaefigungDate)?fmtDate(c.kaefigungDate):''}</td>`);
    if(cols.showLastEntry) cells.push(`<td>${lastEntryMap[c.id]||''}</td>`);
    if(cols.showNotes)   cells.push(`<td>${esc((c.notes||'').slice(0,40))}</td>`);
    return `<tr>${cells.join('')}</tr>`;
  }).join('');

  const headers = ['Name'];
  if(cols.showApiary)  headers.push('Standort');
  if(cols.showStatus)  headers.push('Zustand');
  if(cols.showQueenYear) headers.push('Kön. Jahr');
  if(cols.showQueenNr)   headers.push('Kön. Nr');
  if(cols.showQueenGen)  headers.push('Kön. Gen');
  if(cols.showSource)  headers.push('Herkunft');
  if(cols.showHr)      headers.push('HR');
  if(mitStatus)        headers.push('Status');
  if(cols.showUmlarv)  headers.push('Königinnenzucht');
  if(cols.showWeisel)  headers.push('Weiselprobe');
  if(cols.showKaef)    headers.push('Käfigung');
  if(cols.showLastEntry) headers.push('Letzter Eintrag');
  if(cols.showNotes)   headers.push('Notizen');

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Völkerübersicht ${dateStr}</title>
    <style>
      body{font-family:Arial,sans-serif;margin:1.5cm;color:#000}
      h1{font-size:18px;margin:0 0 .2cm 0}
      .sub{font-size:11px;color:#555;margin-bottom:.5cm}
      table{width:100%;border-collapse:collapse;font-size:11px}
      th,td{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}
      th{background:#f0f0f0;font-weight:700}
      tr:nth-child(even){background:#f9f9f9}
      @media print{ .noprint{display:none} }
    </style></head><body>
    <h1>Völkerübersicht – BeeTown</h1>
    <div class="sub">${all.length} Völker · Stand ${dateStr}</div>
    <table>
      <thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${DRUCK_FUSS}
    </body></html>`;

  druckeSeite(html);
}

/* ---------- Honig-Ernte ---------- */
async function renderHoney() {
  const veraltet = ansichtBeginnt();
  setHeader('Honig-Ernte', true);
  const [list, apiaries, trachtenList] = await Promise.all([
    apiGet('./api/honey_harvests'),
    apiGet('./api/apiaries'),
    apiGet('./api/trachten')
  ]);
  if(veraltet()) return;

  const gesamt = list.reduce((s, h) => s + (h.menge || 0), 0);
  const byYear = {};
  list.forEach(h => {
    if (!byYear[h.year]) byYear[h.year] = [];
    byYear[h.year].push(h);
  });
  const years = Object.keys(byYear).sort((a,b) => b - a);

  const apiaryOpts = apiaries.map(a =>
    `<option value="${a.id}" data-name="${esc(a.name)}">${esc(a.name)}</option>`
  ).join('');

  const fmtKg = (n) => n.toFixed(1).replace('.',',');
  const curYearNum = new Date().getFullYear();

  /* Für die Gesamt-Ø je Standort (aktuelles Jahr): pro Standort die
     Völkeranzahl NICHT über Trachten aufsummieren (gleiche Völker!),
     sondern den Maximalwert nehmen. Menge dagegen wird aufsummiert. */
  const apiaryYearStats = {};
  list.filter(h => h.year === curYearNum).forEach(h => {
    const key = h.apiaryId || h.apiaryName || 'Kein Standort';
    if (!apiaryYearStats[key]) apiaryYearStats[key] = { name: apiaries.find(a => a.id === h.apiaryId)?.name || h.apiaryName || 'Kein Standort', menge: 0, voelker: 0 };
    apiaryYearStats[key].menge += h.menge || 0;
    apiaryYearStats[key].voelker = Math.max(apiaryYearStats[key].voelker, parseInt(h.anzahlVoelker) || 0);
  });
  const apiaryAvgList = Object.values(apiaryYearStats).filter(v => v.voelker > 0);
  const gesamtMengeAvg = apiaryAvgList.reduce((s, v) => s + v.menge, 0);
  const gesamtVoelkerAvg = apiaryAvgList.reduce((s, v) => s + v.voelker, 0);

  app.innerHTML = `
    <p class="muted" style="font-size:.8rem; margin:0 0 .8rem">Honigernten je Standort und Jahr erfassen und die
    Gesamtmenge im Überblick behalten.</p>
    <div style="padding:.5rem 0 1rem">
      <button class="btn btn-primary" id="btn-add-harvest">+ Ernte erfassen</button>
    </div>
    ${list.length === 0 ? emptyState('Noch keine Ernten', 'Erfasse deine erste Honigernte.') : `
      ${years.map(y => {
        const eintraege = byYear[y];
        const jahresMenge = eintraege.reduce((s, h) => s + (h.menge || 0), 0);
        const isCurYear = y == curYearNum;
        const byTracht = {};
        eintraege.forEach(h => {
          if (!byTracht[h.tracht]) byTracht[h.tracht] = [];
          byTracht[h.tracht].push(h);
        });
        const trachtKeys = Object.keys(byTracht);
        return `
          <h2 class="section-h">${esc(String(y))}</h2>
          ${trachtKeys.map(t => {
            const gruppe = byTracht[t];
            const trachtMenge = gruppe.reduce((s, h) => s + (h.menge || 0), 0);
            return `
              <h3 style="margin:.8rem 0 .3rem;font-size:.95rem;color:var(--honey-dark,#b8860b)">${esc(t)}</h3>
              <ul class="card-list">
                ${gruppe.map(h => {
                  const perVolk = (isCurYear && h.anzahlVoelker) ? h.menge / h.anzahlVoelker : null;
                  return `
                  <li class="card harvest-item" data-id="${esc(h.id)}">
                    <div class="card-main">
                      <div class="card-title">${h.apiaryName ? esc(h.apiaryName) : 'Kein Standort'}</div>
                      <div class="card-sub">${h.anzahlVoelker ? h.anzahlVoelker + ' Völker' : ''}${perVolk!==null ? ' · Ø ' + fmtKg(perVolk) + ' kg/Volk' : ''}${h.notizen ? ' · ' + esc(h.notizen) : ''}</div>
                    </div>
                    <div class="badge">${String(h.menge).replace('.',',')} kg</div>
                  </li>`;
                }).join('')}
                <li style="display:flex;justify-content:flex-end;padding:.3rem .5rem;color:var(--ink-soft);font-size:.9rem">
                  ${esc(t)} gesamt: <strong style="margin-left:.4rem">${fmtKg(trachtMenge)} kg</strong>
                </li>
              </ul>`;
          }).join('')}
          <p style="text-align:right;padding:.2rem .5rem;font-size:.95rem">Jahr ${esc(String(y))}: <strong>${fmtKg(jahresMenge)} kg</strong></p>
          ${isCurYear && apiaryAvgList.length ? `
          <ul class="card-list" style="margin-top:.6rem;padding-top:.6rem;border-top:1px solid var(--line)">
            ${apiaryAvgList.map(v => `
              <li class="card" style="background:var(--chip-bg)">
                <div class="card-main">
                  <div class="card-title" style="font-size:.9rem">Ø ${esc(v.name)} (alle Trachten)</div>
                  <div class="card-sub">${fmtKg(v.menge)} kg / ${v.voelker} Völker</div>
                </div>
                <div class="badge">${fmtKg(v.menge / v.voelker)} kg</div>
              </li>`).join('')}
            ${gesamtVoelkerAvg > 0 ? `
            <li style="display:flex;justify-content:flex-end;padding:.3rem .5rem;color:var(--ink-soft);font-size:.9rem">
              Ø über alle Standorte: <strong style="margin-left:.4rem">${fmtKg(gesamtMengeAvg/gesamtVoelkerAvg)} kg</strong>
            </li>` : ''}
          </ul>` : ''}`;
      }).join('')}
      <p style="text-align:right;padding:.4rem .5rem;font-size:1rem;border-top:1px solid var(--line,#ddd)">Gesamt alle Jahre: <strong>${fmtKg(gesamt)} kg</strong></p>
    `}`;

  function harvestModal(title, existing) {
    const curYear = new Date().getFullYear();
    const h = existing || {};
    /* Standort inzwischen geloescht: weiter anbieten, sonst verliert die Ernte ihn beim Speichern */
    const standortFehlt = !!h.apiaryId && !apiaries.some(a => a.id === h.apiaryId);
    /* Tracht der Ernte auch dann anbieten, wenn sie in den Einstellungen umbenannt/geloescht wurde */
    const trachtOptionen = (gewaehlt) => {
      const namen = trachtenList.map(t => t.name);
      if (h.tracht && !namen.includes(h.tracht)) namen.push(h.tracht);
      const leer = existing && !h.tracht ? `<option value="" ${gewaehlt?'':'selected'}>– keine Angabe –</option>` : '';
      return leer + namen.map(n => `<option value="${esc(n)}" ${n===gewaehlt?'selected':''}>${esc(n)}</option>`).join('');
    };
    openModal(title, `
      <label class="lbl">Standort</label>
      <select class="inp" name="apiaryId">
        <option value="">– Kein Standort –</option>
        ${apiaries.map(a => `<option value="${a.id}" ${h.apiaryId===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}
        ${standortFehlt ? `<option value="${esc(h.apiaryId)}" selected>${esc(h.apiaryName||'Standort')} (gelöscht)</option>` : ''}
      </select>
      <label class="lbl">Jahr</label>
      <input class="inp" name="year" type="number" value="${h.year || curYear}" min="2000" max="2099" required>
      <label class="lbl">Tracht</label>
      <select class="inp" name="tracht" id="harvest-tracht-select">
        ${trachtOptionen(existing ? h.tracht : trachtenList[0]?.name)}
      </select>
      <button type="button" class="btn btn-ghost btn-sm" id="harvest-add-tracht" style="margin-top:.4rem">+ Neue Tracht</button>
      <label class="lbl">Menge (kg)</label>
      <input class="inp" name="menge" type="number" step="0.1" min="0" value="${h.menge||''}" placeholder="z.B. 25.5" required>
      <label class="lbl">Anzahl Völker</label>
      <input class="inp" name="anzahlVoelker" type="number" step="1" min="0" value="${h.anzahlVoelker||''}" placeholder="z.B. 6">
      <label class="lbl">Notizen (optional)</label>
      <input class="inp" name="notizen" type="text" value="${esc(h.notizen||'')}" placeholder="Anmerkungen">
    `,
    async (data, close, neu) => {
      if (!data.year || !data.menge) return alert('Bitte Jahr und Menge eingeben.');
      const apiaryName = data.apiaryId
        ? (apiaries.find(a => a.id === data.apiaryId) || {}).name || (data.apiaryId === h.apiaryId ? h.apiaryName : '') || ''
        : '';
      const payload = {
        year: parseInt(data.year),
        tracht: data.tracht,
        menge: parseFloat(data.menge),
        notizen: data.notizen || '',
        apiaryId: data.apiaryId || '',
        apiaryName,
        anzahlVoelker: parseInt(data.anzahlVoelker) || 0
      };
      if (existing) {
        await api('PUT', './api/honey_harvests/' + existing.id, payload);
      } else {
        await api('POST', './api/honey_harvests', {...payload, neueId:neu});
      }
      close();
      if(nav.view==='honey') renderHoney();
    },
    existing ? async (close) => {
      if(!confirm('Diese Ernte löschen?')) return;
      await api('DELETE', './api/honey_harvests/' + existing.id);
      close();
      if(nav.view==='honey') renderHoney();
    } : null, true);

    document.getElementById('harvest-add-tracht').onclick = () => {
      trachtForm(null, (id, name) => {
        trachtenList.push({ id, name });
        const sel = document.getElementById('harvest-tracht-select');
        if (sel) sel.innerHTML = trachtOptionen(name);
      });
    };
  }

  document.getElementById('btn-add-harvest').onclick = () => harvestModal('Ernte erfassen', null);

  app.querySelectorAll('.harvest-item').forEach(li => {
    li.onclick = () => {
      const h = list.find(x => x.id === li.dataset.id);
      if (h) harvestModal('Ernte bearbeiten', h);
    };
  });
}

/* Fuß jeder Druckseite. Das iPhone startet den Druck nicht zuverlässig von selbst, deshalb
   gibt es dort nur den Knopf. Am PC öffnet sich der Druckdialog wie bisher automatisch. */
const DRUCK_FUSS = `
    <style>
      .druckleiste{position:fixed;left:0;right:0;bottom:0;padding:.6em;background:#fff;border-top:1px solid #999;text-align:center;font:16px Arial,sans-serif}
      .druckleiste button{font:inherit;font-weight:700;padding:.6em 1.4em;margin:0 .3em .3em}
      .druckleiste div{font-size:.8em;color:#555}
      @media (hover:none){.druckleiste{font-size:34px}}
      @media screen{body{padding-bottom:7em}}
      @media print{.druckleiste{display:none}}
    </style>
    <div class="druckleiste"><button onclick="window.print()">🖨 Drucken</button><button onclick="window.close()">Schließen</button>
      <div>Passiert nichts? Teilen-Symbol antippen, dann „Drucken“.</div></div>
    <script>
      window.onload=()=>{ if(!/iPhone|iPad|iPod/.test(navigator.userAgent) && !(/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints>1)) window.print(); };
    <\/script>`;

/* Als App vom Startbildschirm ignoriert iOS window.print() ohne Meldung (Test 24.12.2026).
   Dort geht die Seite über einen kurzlebigen Link nach Safari. x-safari- gibt es nur für https. */
const istIPhoneApp = () => istIPhone() && (navigator.standalone === true || matchMedia('(display-mode: standalone)').matches);
async function druckeSeite(html) {
  if (!istIPhoneApp()) {
    const w = window.open('', '_blank');
    if (!w) return alert('Bitte Pop-ups erlauben, um zu drucken.');
    w.document.write(html);
    w.document.close();
    return;
  }
  if (location.protocol !== 'https:') return alert('In der App druckt das iPhone nur, wenn BeeTown über https läuft. Bitte BeeTown in Safari öffnen und dort drucken.');
  try {
    const {pfad} = await api('POST', './api/druckseite', {html});
    location.href = 'x-safari-https://' + location.host + pfad;
  } catch(e) { alert('Drucken nicht möglich: ' + e.message); }
}

/* ---------- Abfüllung: Eimer (Lose) und gefüllte Gläser (seit v2.9.67) ----------
   Die Gläser meldet der Honigabfüller (HaniMandl) selbst, siehe Handler.abfueller() in
   server.py. Ein Los = ein Eimer-Aufkleber; mehrere Eimer mit gleichem Aufkleber sind ein Los. */
const HONIGSORTEN_STANDARD = [
  {name:'Sommertracht', kuerzel:'ST'}, {name:'Sommertracht Flüssig', kuerzel:'STF'},
  {name:'Frühtracht', kuerzel:'FT'}, {name:'Raps', kuerzel:'RA'},
];
function honigSorten(settings) {
  try {
    const l = JSON.parse(settings.honigSorten);
    if (Array.isArray(l)) return l.filter(s => s && s.name);
  } catch(_) {}
  return HONIGSORTEN_STANDARD.map(s => ({...s}));
}
/* Immer frisch lesen und ganz schreiben, sonst löscht ein zweites Handy die Sorte des ersten */
async function honigSortenAendern(fn) {
  const liste = fn(honigSorten(await apiGet('./api/settings')));
  await api('POST', './api/settings', {honigSorten: JSON.stringify(liste)});
  return liste;
}
/* Eimer-Kennung wie auf dem Aufkleber: "ST 12.06.2025" */
function losVorschlag(kuerzel, datum) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(datum || '');
  return [kuerzel, m ? `${m[3]}.${m[2]}.${m[1]}` : ''].filter(Boolean).join(' ');
}
/* Gibt es die Kennung schon, kommt " / 2", " / 3" … dahinter */
function losFrei(basis, lose, eigeneId) {
  const belegt = new Set(lose.filter(l => l.id !== eigeneId).map(l => l.lot));
  let lot = basis;
  for (let n = 2; belegt.has(lot); n++) lot = `${basis} / ${n}`;
  return lot;
}
/* Von selbst gebildet, auch mit " / 2"? Dann geht die Kennung bei Sorte und Datum mit */
const losAutomatisch = (lot, basis) => lot.startsWith(basis) && /^( \/ \d+)?$/.test(lot.slice(basis.length));
const losName = (l) => l.lot || '(ohne Kennung)';
/* MHD auf den Gläsern, zugleich deren Los (seit v2.9.82): honey_lots.mhd =
   [{"mhd":"JJJJ-MM-TT","druck":"JJJJ-MM-TT"}, …]. druck leer = von Hand eingetragen */
function mhdListe(los) {
  try { const l = JSON.parse(los.mhd); if (Array.isArray(l)) return l.filter(e => e && e.mhd); } catch(_) {}
  return [];
}
const mhdText = (e) => fmtDate(e.mhd) + (e.druck ? ` (gedruckt ${fmtDate(e.druck)})` : '');
/* Frisch laden, damit ein MHD von einem zweiten Gerät erhalten bleibt */
async function etikettMerken(losId, place, mhd) {
  const los = (await apiGet('./api/honey_lots')).find(l => l.id === losId);
  if (!los) throw new Error('Diesen Eimer gibt es nicht mehr.');
  const liste = mhdListe(los), neu = {};
  if (place !== los.place) neu.place = place;
  if (!liste.some(e => e.mhd === mhd)) neu.mhd = JSON.stringify([...liste, {mhd, druck: todayInput()}]);
  if (Object.keys(neu).length) await api('PUT', './api/honey_lots/' + losId, neu);
  return neu;
}
/* Alle Wörter müssen vorkommen. MHD auch als 25.12.28 oder 5.1.2028 */
function abfuellSuche(lose, text) {
  const worte = text.toLowerCase().replace(/(^|\D)(\d)(?=\.)/g, (_, davor, z) => davor + '0' + z).split(/\s+/).filter(Boolean);
  return lose.filter(l => {
    const heu = [l.lot, l.honeyType, l.place, ...mhdListe(l).flatMap(({mhd}) => {
      const [j, m, t] = mhd.split('-');
      return [`${t}.${m}.${j}`, `${t}.${m}.${j.slice(2)}`];
    })].join(' ').toLowerCase();
    return worte.every(w => heu.includes(w));
  });
}
const kgText = (gramm) => fmtKg((gramm || 0) / 1000) + ' kg';
/* fmtNum rundet auf eine Stelle, aus 12,55 kg würde beim Bearbeiten 12,6 */
const kgZahl = (n) => String(Math.round(n * 1000) / 1000).replace('.', ',');
const glaeserText = (n) => n + (n === 1 ? ' Glas' : ' Gläser');
/* Kennzahlen je Glasgröße (Soll-Gewicht), größte zuerst */
function abfuellSummen(glaeser) {
  const je = {};
  glaeser.forEach(g => (je[g.targetG || 0] = je[g.targetG || 0] || []).push(g));
  return Object.keys(je).map(Number).sort((a, b) => b - a).map(soll => {
    const l = je[soll], w = l.map(g => g.weightG || 0), summe = w.reduce((a, b) => a + b, 0);
    const zeiten = l.map(g => g.durationS || 0).filter(d => d > 0);
    return {soll, anzahl: l.length, summe, schnitt: summe / l.length, min: Math.min(...w), max: Math.max(...w),
      unter: w.filter(x => x < soll).length,
      dauer: zeiten.length ? zeiten.reduce((a, b) => a + b, 0) / zeiten.length : 0};
  });
}
/* Gläser nach Abfülltag, neuester zuerst; Gläser ohne Uhrzeit unter '' ganz oben */
function abfuellTage(glaeser) {
  const je = {};
  glaeser.forEach(g => { const t = (g.date || '').slice(0, 10); (je[t] = je[t] || []).push(g); });
  return Object.keys(je).sort((a, b) => !a ? -1 : !b ? 1 : b.localeCompare(a)).map(tag => ({tag, glaeser: je[tag]}));
}

/* Reinigung je Abfülltag (seit v2.9.70): honey_lots.cleaning = {"JJJJ-MM-TT": ["letzte", "glaeserVor", …]}.
   Mit false gibt es nur ein Danach: Im Eimer ist vorher schon Honig drin. */
const REINIGUNG = [['glaeser', 'Gläser', true], ['abfueller', 'Abfüller', true], ['eimer', 'Eimer', false],
  ['melitherm', 'Melitherm', false], ['spuele', 'Spüle', false]];
/* Vorher immer gereinigt: Haken sitzt von selbst, gespeichert wird nur das Abwählen als "…Nein" (seit v2.9.80) */
const REINIGUNG_IMMER = ['glaeserVor', 'abfuellerVor'];
const reinigungAn = (liste, k) => REINIGUNG_IMMER.includes(k) ? !liste.includes(k + 'Nein') : liste.includes(k);
function reinigungLesen(los) {
  try { const o = JSON.parse(los.cleaning); if (o && typeof o === 'object' && !Array.isArray(o)) return o; } catch(_) {}
  return {};
}
function reinigungHTML(los, tag) {
  const an = reinigungLesen(los)[tag] || [];
  const haken = (k, wann) => `<td><input type="checkbox" data-rein="${k}" data-tag="${esc(tag)}" aria-label="${wann}" ${reinigungAn(an, k)?'checked':''}></td>`;
  return `<label class="check-item" style="margin-bottom:.5rem"><input type="checkbox" data-rein="letzte" data-tag="${esc(tag)}" ${an.includes('letzte')?'checked':''}><span>Letzte Abfüllung</span></label>
    <table class="reinigung"><thead><tr><th>Gereinigt</th><th>vorher</th><th>danach</th></tr></thead><tbody>
    ${REINIGUNG.map(([k, name, vorher]) => `<tr><td>${name}</td>${vorher ? haken(k+'Vor', name+' vorher gereinigt') : '<td></td>'}${haken(k+'Nach', name+' danach gereinigt')}</tr>`).join('')}
  </tbody></table>`;
}
/* Frisch laden, damit Haken von einem zweiten Gerät erhalten bleiben */
async function reinigungSpeichern(losId, tag, punkt, an) {
  if (REINIGUNG_IMMER.includes(punkt)) { punkt += 'Nein'; an = !an; }
  const los = (await apiGet('./api/honey_lots')).find(l => l.id === losId);
  if (!los) throw new Error('Diesen Eimer gibt es nicht mehr.');
  const alle = reinigungLesen(los), liste = (alle[tag] || []).filter(p => p !== punkt);
  if (an) liste.push(punkt);
  if (liste.length) alle[tag] = liste; else delete alle[tag];
  const cleaning = JSON.stringify(alle);
  await api('PUT', './api/honey_lots/' + losId, {cleaning});
  return cleaning;
}

function sorteForm(existing, onSaved) {
  openModal(existing ? 'Honigsorte bearbeiten' : 'Neue Honigsorte', `
    <label class="lbl">Name</label>
    <input class="inp" name="name" type="text" maxlength="31" value="${esc(existing?.name||'')}" placeholder="z. B. Waldhonig">
    <label class="lbl">Kürzel für die Eimer-Kennung</label>
    <input class="inp" name="kuerzel" type="text" maxlength="8" value="${esc(existing?.kuerzel||'')}" placeholder="z. B. WH">`,
    async (data, close) => {
      const neu = {name: data.name.trim(), kuerzel: data.kuerzel.trim()};
      if (!neu.name) return alert('Bitte einen Namen eingeben.');
      let doppelt = false;
      await honigSortenAendern(l => {
        doppelt = l.some(s => s.name === neu.name && s.name !== existing?.name);
        if (doppelt) return l;
        const i = existing ? l.findIndex(s => s.name === existing.name) : -1;
        if (i >= 0) l[i] = neu; else l.push(neu);
        return l;
      });
      if (doppelt) return alert('Diese Sorte gibt es schon.');
      close();
      onSaved(neu);
    },
    existing ? async (close) => {
      if (!confirm('Diese Sorte aus der Auswahl löschen? Vorhandene Eimer und Gläser behalten sie.')) return;
      await honigSortenAendern(l => l.filter(s => s.name !== existing.name));
      close();
      onSaved(null);
    } : null);
}

/* Wassergehalt in % mit einer Nachkommastelle. Leer = 0 = nicht gemessen, NaN = Tippfehler */
function wasserLesen(text) {
  if (!text.trim()) return 0;
  const n = Math.round(parseDecimal(text.replace('%', '')) * 10) / 10;
  return n >= 10 && n <= 30 ? n : NaN;
}
/* Erwärmen: honey_lots.warming = [{"womit":"Wärmeschrank","grad":38,"minuten":1440}, …], beides nacheinander möglich.
   Dauer 0 = nicht angegeben. v2.9.77 kannte nur eine Methode ohne Dauer (warmMethod, warmTempC). */
const ERWAERMT_MIT = ['Wärmeschrank', 'Wasserbad'];
function waermeListe(l) {
  if (!l?.warmed) return [];
  try { const w = JSON.parse(l.warming); if (Array.isArray(w)) return w; } catch(_) {}
  return l.warmMethod ? [{womit: l.warmMethod, grad: l.warmTempC, minuten: 0}] : [];
}
/* eingaben: je angehakter Methode {womit, grad, std, min} als Text; Rückgabe Text = Fehlermeldung */
function waermeLesen(erwaermt, eingaben) {
  const leer = {warmTempC: 0, warmMethod: ''};
  if (!erwaermt) return {...leer, warmed: false, warming: ''};
  if (!eingaben.length) return 'Bitte auswählen, womit der Honig erwärmt wurde.';
  const liste = eingaben.map(e => ({womit: e.womit, grad: Math.round(parseDecimal(e.grad.replace(/°\s*C?/i, '')) * 10) / 10, minuten: e.std * 60 + +e.min}));
  const falsch = liste.find(w => !(w.grad >= 20 && w.grad <= 100));
  if (falsch) return `Bitte die Temperatur für ${falsch.womit} als Zahl zwischen 20 und 100 °C eingeben.`;
  return {...leer, warmed: true, warming: JSON.stringify(liste)};
}
function waermeText(w) {
  const std = Math.floor(w.minuten / 60), min = w.minuten % 60;
  return [`${w.womit}: ${String(w.grad).replace('.', ',')}\u00a0°C`, [std && std + '\u00a0h', min && min + '\u00a0min'].filter(Boolean).join('\u00a0')].filter(Boolean).join(', ');
}
/* Auswahl für die Dauer, "–" = keine Angabe */
const zahlOptionen = (bis, schritt, wert, einheit) => Array.from({length: bis / schritt + 1}, (_, i) => i * schritt).map(n =>
  `<option value="${n}" ${n===wert?'selected':''}>${n ? n + ' ' + einheit : '–'}</option>`).join('');
function waermeFelder(liste) {
  return ERWAERMT_MIT.map(m => {
    const w = liste.find(x => x.womit === m);
    return `<div class="los-methode" data-womit="${m}" style="margin:.4rem 0 0 1rem">
      <label class="check-item"><input type="checkbox" ${w?'checked':''}><span>${m}</span></label>
      <div class="los-methode-werte" hidden>
        <label class="lbl">Temperatur (°C)</label>
        <input class="inp los-grad" type="text" inputmode="decimal" placeholder="z. B. 38" value="${w ? String(w.grad).replace('.', ',') : ''}">
        <label class="lbl">Dauer</label>
        <div style="display:flex;gap:.5rem">
          <select class="inp los-std" aria-label="Stunden">${zahlOptionen(96, 1, w ? Math.floor(w.minuten / 60) : 0, 'Std.')}</select>
          <select class="inp los-min" aria-label="Minuten">${zahlOptionen(55, 5, w ? w.minuten % 60 : 0, 'Min.')}</select>
        </div>
      </div></div>`;
  }).join('');
}
/* Honigverordnung, Anlage 2 */
const wasserHinweis = (n) => n > 20 ? 'Über 20 %: laut Honigverordnung zu viel für Honig (Heidehonig bis 23 %).' : '';
function losForm(existing, settings, lose, onSaved, onDeleted) {
  let sorten = honigSorten(settings), automatisch = false;
  const mhdAlt = existing ? mhdListe(existing) : [];
  const optionen = (gewaehlt) => {
    const namen = sorten.map(s => s.name);
    if (gewaehlt && !namen.includes(gewaehlt)) namen.push(gewaehlt);
    return (existing && !gewaehlt ? '<option value="" selected>– keine Angabe –</option>' : '')
      + namen.map(n => `<option value="${esc(n)}" ${n===gewaehlt?'selected':''}>${esc(n)}</option>`).join('');
  };
  const back = openModal(existing ? 'Eimer bearbeiten' : 'Eimer anlegen', `
    <label class="lbl">Honigsorte</label>
    <select class="inp" name="honeyType">${optionen(existing ? existing.honeyType : sorten[0]?.name)}</select>
    <button type="button" class="btn btn-ghost btn-sm" id="los-neue-sorte" style="margin-top:.4rem">+ Neue Sorte</button>
    <label class="lbl">Herkunft (Ort wie auf dem Etikett, optional)</label>
    <input class="inp" name="place" type="text" maxlength="40" list="los-orte" autocomplete="off" value="${esc(existing?.place||'')}">
    <datalist id="los-orte">${ortsListe(settings).map(o => `<option value="${esc(o)}">`).join('')}</datalist>
    <label class="lbl">Datum auf dem Eimer</label>
    <input class="inp" name="date" type="date" value="${esc(existing ? existing.date : todayInput())}">
    <div style="display:flex;align-items:center;flex-wrap:wrap;gap:.6rem;margin-top:.5rem">
      <span>Aufkleber: <strong id="los-kennung"></strong></span>
      <button type="button" class="btn btn-ghost btn-sm" id="los-aendern" style="margin:0;width:auto">ändern</button>
    </div>
    <input class="inp" name="lot" type="text" maxlength="23" autocomplete="off" aria-label="Eimer-Kennung (Aufkleber)" value="${esc(existing?.lot||'')}" style="margin-top:.4rem" hidden>
    <p class="muted" id="los-doppelt" style="font-size:.8rem;margin:.4rem 0 0" hidden></p>
    <label class="lbl">Honig insgesamt (kg)</label>
    <input class="inp" name="amountKg" type="text" inputmode="decimal" placeholder="z. B. 25" value="${existing?.amountKg ? esc(kgZahl(existing.amountKg)) : ''}">
    <label class="lbl">Wassergehalt (%, optional)</label>
    <input class="inp" name="waterPct" type="text" inputmode="decimal" placeholder="z. B. 16,8" value="${existing?.waterPct ? zahlText(existing.waterPct, 1) : ''}">
    <p class="msg err" id="los-wasser" style="margin:.4rem 0 0" hidden></p>
    <label class="check-item" style="margin-top:.8rem"><input type="checkbox" id="los-melitherm" ${existing?.melitherm?'checked':''}><span>Melitherm eingesetzt</span></label>
    <label class="check-item" style="margin-top:.4rem"><input type="checkbox" id="los-erwaermt" ${existing?.warmed?'checked':''}><span>Honig erwärmt</span></label>
    <div id="los-waerme" hidden>${waermeFelder(waermeListe(existing))}</div>
    <label class="lbl">Anzahl Eimer mit diesem Aufkleber</label>
    <input class="inp" name="buckets" type="number" min="1" step="1" value="${existing?.buckets||1}">
    ${existing ? `<label class="lbl">MHD auf den Gläsern</label>
    <p class="muted" style="font-size:.8rem;margin:0 0 .4rem">Trägt der Etikettendruck ein. Zum Löschen das Datum leeren.</p>
    ${[...mhdAlt, {mhd: '', druck: ''}].map((e, i) => `<div style="margin-bottom:.4rem">
      <input class="inp" name="mhd${i}" type="date" value="${esc(e.mhd)}" aria-label="${e.mhd ? 'MHD' : 'Weiteres MHD'}">
      <div class="muted" style="font-size:.8rem">${e.druck ? 'gedruckt ' + fmtDate(e.druck) : e.mhd ? 'von Hand eingetragen' : 'weiteres MHD'}</div></div>`).join('')}` : ''}
    <label class="lbl">Notizen (optional)</label>
    <textarea class="inp" name="notes" rows="2">${esc(existing?.notes||'')}</textarea>
    ${existing ? `<label class="check-item" style="margin-top:.8rem"><input type="checkbox" id="los-fertig" ${existing.status==='done'?'checked':''}><span>Leer / abgeschlossen (nicht mehr am Abfüller anzeigen)</span></label>` : ''}`,
    async (data, close, neu) => {
      if (automatisch && !data.date) return alert('Bitte das Datum auf dem Eimer eingeben.');
      const menge = data.amountKg.trim() ? parseDecimal(data.amountKg) : 0;
      if (!(menge >= 0)) return alert('Bitte die Menge als Zahl eingeben.');
      const wasser = wasserLesen(data.waterPct);
      if (isNaN(wasser)) return alert('Bitte den Wassergehalt als Zahl zwischen 10 und 30 eingeben, z. B. 16,8.');
      const waerme = waermeLesen(erwaermt.checked, methoden.filter(m => m.querySelector('input').checked).map(m => ({
        womit: m.dataset.womit, grad: m.querySelector('.los-grad').value, std: m.querySelector('.los-std').value, min: m.querySelector('.los-min').value})));
      if (typeof waerme === 'string') return alert(waerme);
      const werte = {...data, ...waerme, place: data.place.trim(), melitherm: document.getElementById('los-melitherm').checked, amountKg: menge, waterPct: wasser, buckets: Math.max(1, parseInt(data.buckets) || 1)};
      /* Nur mitschicken, wenn hier geändert: Sonst ginge ein gerade gedrucktes MHD verloren */
      const mhd = [...mhdAlt, {druck: ''}].map((e, i) => ({mhd: data['mhd' + i], druck: e.druck}))
        .filter((e, i, l) => e.mhd && l.findIndex(x => x.mhd === e.mhd) === i);
      if (existing && JSON.stringify(mhd) !== JSON.stringify(mhdAlt)) werte.mhd = JSON.stringify(mhd);
      if (existing) await api('PUT', './api/honey_lots/' + existing.id, {...werte, status: document.getElementById('los-fertig').checked ? 'done' : 'active'});
      else await api('POST', './api/honey_lots', {...werte, neueId: neu});
      close();
      onSaved();
    },
    existing ? async (close) => {
      if (!confirm(`„${losName(existing)}“ ${existing.glasses ? 'mit ' + existing.glasses + (existing.glasses===1?' Glas ':' Gläsern ') : ''}endgültig löschen?`)) return;
      await api('DELETE', './api/honey_lots/' + existing.id);
      close();
      onDeleted();
    } : null);
  const feld = (n) => back.querySelector(`[name="${n}"]`);
  const wasserZeigen = () => {
    const el = back.querySelector('#los-wasser');
    el.textContent = wasserHinweis(wasserLesen(feld('waterPct').value));
    el.hidden = !el.textContent;
  };
  feld('waterPct').oninput = wasserZeigen;
  const erwaermt = back.querySelector('#los-erwaermt'), methoden = [...back.querySelectorAll('.los-methode')];
  const waermeZeigen = () => {
    back.querySelector('#los-waerme').hidden = !erwaermt.checked;
    methoden.forEach(m => { m.querySelector('.los-methode-werte').hidden = !m.querySelector('input').checked; });
  };
  [erwaermt, ...methoden.map(m => m.querySelector('input'))].forEach(el => { el.onchange = waermeZeigen; });
  waermeZeigen();
  wasserZeigen();
  /* Die Kennung folgt Sorte und Datum, bis „ändern“ angetippt wird. Frei benannte Eimer behalten ihre. */
  const basis = () => losVorschlag(sorten.find(s => s.name === feld('honeyType').value)?.kuerzel, feld('date').value);
  const basisAlt = existing?.date ? basis() : '';
  automatisch = !existing?.lot || (!!basisAlt && losAutomatisch(existing.lot, basisAlt));
  const nachfuehren = () => {
    const b = basis();
    if (automatisch) feld('lot').value = existing?.lot && b === basisAlt ? existing.lot : feld('date').value ? losFrei(b, lose, existing?.id) : '';
    const lot = feld('lot').value, hinweis = back.querySelector('#los-doppelt');
    back.querySelector('#los-kennung').textContent = lot || '–';
    hinweis.hidden = !automatisch || !lot || lot === b || lot === existing?.lot;
    hinweis.textContent = hinweis.hidden ? '' : `„${b}“ gibt es schon, deshalb „${lot.slice(b.length + 1)}“.${existing ? '' : ' Ist es derselbe Eimer? Dann nicht neu anlegen, sondern dort „Heute abfüllen“ antippen.'}`;
  };
  nachfuehren();
  back.querySelector('#los-aendern').onclick = (ev) => {
    automatisch = false;
    ev.target.remove();
    back.querySelector('#los-kennung').hidden = true;
    back.querySelector('#los-doppelt').hidden = true;
    feld('lot').hidden = false;
    feld('lot').focus();
  };
  feld('honeyType').onchange = nachfuehren;
  feld('date').onchange = nachfuehren;
  back.querySelector('#los-neue-sorte').onclick = () => sorteForm(null, (s) => {
    sorten = [...sorten, s];
    feld('honeyType').innerHTML = optionen(s.name);
    nachfuehren();
  });
}

/* Aufgeklappte Jahre merken, damit sie nach dem Öffnen eines Eimers offen bleiben */
const abfuellJahreOffen = new Set();
/* Oben: was der Abfüller heute anbietet, dazu Gläser ohne Kennung. Rest nach Jahr des Aufklebers, neuestes zuerst */
function abfuellGruppen(lose, heute) {
  const oben = [], je = {};
  lose.forEach(l => {
    if (l.status !== 'done' && (l.fillDay === heute || !l.lot)) return oben.push(l);
    const jahr = (l.date || l.createdAt || '').slice(0, 4) || 'ohne Jahr';
    (je[jahr] = je[jahr] || []).push(l);
  });
  return {oben, jahre: Object.keys(je).sort().reverse().map(jahr => ({jahr, lose: je[jahr]}))};
}

async function renderAbfuellung() {
  const veraltet = ansichtBeginnt();
  setHeader('Abfüllung', true);
  const [lose, settings, geraet] = await Promise.all([
    apiGet('./api/honey_lots'), apiGet('./api/settings'), apiGet('./api/abfueller_status')]);
  if (veraltet()) return;
  const neuZeichnen = () => { if (nav.view==='abfuellung') renderAbfuellung(); };
  const karte = (l, frueher) => {
    const rest = l.amountKg ? l.amountKg * 1000 - l.filledG : null;
    return `
      <li class="card" data-open="${esc(l.id)}">
        <div class="card-main">
          <div class="card-title">${esc(losName(l))}</div>
          <div class="card-sub">${esc(l.honeyType||'ohne Sorte')}${l.buckets>1?` · ${l.buckets} Eimer`:''}${l.amountKg?` · ${esc(kgZahl(l.amountKg))} kg`:''}</div>
          <div class="card-sub">${l.glasses ? `${glaeserText(l.glasses)} · ${kgText(l.filledG)} abgefüllt${rest!==null?` · Rest ${kgText(rest)}`:''}` : 'noch nicht abgefüllt'}${l.status==='done'?' · leer':''}</div>
          ${mhdListe(l).length ? `<div class="card-sub">MHD ${mhdListe(l).map(e => fmtDate(e.mhd)).join(', ')}</div>` : ''}
        </div>
        ${frueher && l.lot ? `<button type="button" class="btn btn-ghost btn-sm" data-heute="${esc(l.id)}">Heute abfüllen</button>` : ''}
      </li>`;
  };
  const {oben, jahre} = abfuellGruppen(lose, todayInput());
  app.innerHTML = `
    <p class="muted" style="font-size:.8rem; margin:0 0 .8rem">Eimer anlegen, am Abfüller auswählen, abfüllen.
    Der Abfüller zeigt nur die Eimer von heute. Der Abfüller meldet jedes Glas mit Gewicht und Eimer hierher.</p>
    <p class="abf-hinweis">ℹ️ <strong>Abfüller = HaniMandl.</strong> Damit er sich mit BeeTown verbindet, muss er einmal
    <strong>neu geflasht</strong> werden. Mit der Original-Firmware geht es nicht. Einzelheiten unten bei „Abfüller verbinden“.</p>
    <div style="padding:.2rem 0 1rem">
      <button class="btn btn-primary" id="btn-add-los">+ Eimer anlegen</button>
    </div>
    ${lose.length === 0 ? emptyState('Noch keine Eimer', 'Lege den ersten Eimer mit Sorte und Datum an.') : ''}
    ${lose.length ? '<input type="search" class="inp" id="abf-suche" placeholder="🔍 MHD, Eimer oder Sorte" aria-label="Eimer suchen" autocomplete="off" style="margin-bottom:.8rem"><div id="abf-treffer" hidden></div>' : ''}
    <div id="abf-liste">
    ${lose.length ? `<h2 class="section-h">Heute am Abfüller</h2>` : ''}
    ${oben.length ? `<ul class="card-list">${oben.map(l => karte(l)).join('')}</ul>` : ''}
    ${lose.length && !oben.length ? '<p class="muted">Heute noch kein Eimer. Neu anlegen oder unten bei einem früheren „Heute abfüllen“ antippen.</p>' : ''}
    ${jahre.map(j => `<details class="rq-year" data-jahr="${esc(j.jahr)}" ${abfuellJahreOffen.has(j.jahr)?'open':''}>
      <summary class="section-h rq-year-h">${esc(j.jahr)} <span class="muted">(${j.lose.length} Eimer)</span></summary>
      <ul class="card-list">${j.lose.map(l => karte(l, true)).join('')}</ul>
    </details>`).join('')}
    </div>
    <details class="settings-section" style="margin-top:1.4rem">
      <summary class="section-h">Sorten und Kürzel</summary>
      <div class="settings-section-body">
        <p class="muted">Das Kürzel steht vorn in der Eimer-Kennung. Zum Ändern antippen.</p>
        <ul class="card-list">${honigSorten(settings).map((s, i) => `
          <li class="card" data-sorte="${i}"><div class="card-main"><div class="card-title">${esc(s.name)}</div></div><div class="badge">${esc(s.kuerzel||'–')}</div></li>`).join('')}</ul>
        <button class="btn btn-ghost btn-sm" id="btn-add-sorte" style="margin-top:.6rem">+ Neue Sorte</button>
      </div>
    </details>
    <details class="settings-section">
      <summary class="section-h">Abfüller verbinden</summary>
      <div class="settings-section-body">
        <p class="muted">Passt zum Honigabfüller <strong>HaniMandl</strong> mit Heltec WiFi Kit 32 V2.</p>
        <ol class="abf-schritte">
          <li>HaniMandl neu flashen: die BuckyBees-Firmware (BB4-FLOW oder neuer) beim ersten Mal per USB aufspielen. Spätere Updates gehen per WLAN.</li>
          <li>HaniMandl mit dem WLAN verbinden.</li>
          <li>Hier die Adresse erzeugen und in die Einstellungen des HaniMandl eintragen.</li>
        </ol>
        <p class="muted">${!geraet.eingerichtet ? 'Noch kein Abfüller verbunden.' : geraet.zeit
          ? `Zuletzt gemeldet: ${fmtDateTime(geraet.zeit)}${geraet.version?' · '+esc(geraet.version):''}`
          : 'Eine Adresse ist vergeben. Seit dem letzten Serverstart hat sich der Abfüller noch nicht gemeldet.'}</p>
        <button class="btn btn-ghost btn-sm" id="btn-abf-adresse">${geraet.eingerichtet?'Neue Adresse erzeugen':'Adresse erzeugen'}</button>
        <div id="abf-adresse"></div>
      </div>
    </details>`;

  document.getElementById('btn-add-los').onclick = () => losForm(null, settings, lose, neuZeichnen);
  const verdrahten = (wo) => {
    wo.querySelectorAll('[data-open]').forEach(el => { el.onclick = () => go('abfuelllos', {losId: el.dataset.open}); });
    wo.querySelectorAll('[data-heute]').forEach(el => { el.onclick = async (ev) => {
      ev.stopPropagation();                      /* sonst öffnet der Klick den Eimer */
      el.disabled = true;
      try {
        await api('PUT', './api/honey_lots/' + el.dataset.heute, {fillDay: todayInput(), status: 'active'});
        showToast('Der Abfüller zeigt den Eimer heute an', 2500);
        neuZeichnen();
      } catch(err) { el.disabled = false; alert('Fehler: ' + err.message); }
    }; });
  };
  verdrahten(app);
  app.querySelectorAll('[data-jahr]').forEach(el => { el.ontoggle = () => abfuellJahreOffen[el.open ? 'add' : 'delete'](el.dataset.jahr); });
  const suche = document.getElementById('abf-suche');
  if (suche) suche.oninput = () => {
    const text = suche.value.trim(), wo = document.getElementById('abf-treffer');
    document.getElementById('abf-liste').hidden = !!text;
    wo.hidden = !text;
    const treffer = text ? abfuellSuche(lose, text) : [];
    wo.innerHTML = treffer.length ? `<ul class="card-list">${treffer.map(l => karte(l, !oben.includes(l))).join('')}</ul>`
      : '<p class="muted">Kein Eimer gefunden.</p>';
    verdrahten(wo);
  };
  document.getElementById('btn-add-sorte').onclick = () => sorteForm(null, neuZeichnen);
  app.querySelectorAll('[data-sorte]').forEach(el => { el.onclick = () => sorteForm(honigSorten(settings)[+el.dataset.sorte], neuZeichnen); });
  document.getElementById('btn-abf-adresse').onclick = async (ev) => {
    if (geraet.eingerichtet && !confirm('Neue Adresse erzeugen? Die bisherige gilt dann sofort nicht mehr, der Abfüller muss die neue bekommen.')) return;
    ev.target.disabled = true;
    try {
      const r = await api('POST', './api/abfueller_schluessel', {});
      geraet.eingerichtet = true;
      document.getElementById('abf-adresse').innerHTML = `
        <label class="lbl" style="margin-top:.8rem">Adresse für den Abfüller</label>
        <textarea class="inp" rows="3" readonly id="abf-adresse-text" style="word-break:break-all">${esc(r.adresse)}</textarea>
        <button class="btn btn-ghost btn-sm" id="btn-abf-kopieren" style="margin-top:.4rem">Kopieren</button>
        <p class="muted">Komplett in die Einstellungen des Abfüllers eintragen. Sie wird nur jetzt angezeigt und
        gilt im Heimnetz. Wie ein Passwort behandeln.</p>`;
      const feld = document.getElementById('abf-adresse-text');
      document.getElementById('btn-abf-kopieren').onclick = async () => {
        /* Zwischenablage-API gibt es nur über https, im Heimnetz läuft BeeTown über http */
        feld.focus(); feld.select();
        let ok = false;
        try { await navigator.clipboard.writeText(feld.value); ok = true; } catch(_) { try { ok = document.execCommand('copy'); } catch(_){} }
        showToast(ok ? 'Adresse kopiert' : 'Bitte von Hand markieren und kopieren', 2500);
      };
    } catch(err) { alert('Fehler: ' + err.message); }
    finally { ev.target.disabled = false; }
  };
}

async function renderAbfuellLos() {
  const veraltet = ansichtBeginnt();
  setHeader('Abfüllung', true);
  const losId = nav.losId;
  const [lose, settings] = await Promise.all([apiGet('./api/honey_lots'), apiGet('./api/settings')]);
  if (veraltet()) return;
  const los = lose.find(l => l.id === losId);
  if (!los) { app.innerHTML = emptyState('Nicht gefunden', 'Diesen Eimer gibt es nicht mehr.'); return; }
  const glaeser = await apiGet('./api/honey_fillings?lot=' + encodeURIComponent(los.lot || ''));
  if (veraltet()) return;
  setHeader(losName(los), true);
  const neuZeichnen = () => { if (nav.view==='abfuelllos') renderAbfuellLos(); };
  const tage = abfuellTage(glaeser), summen = abfuellSummen(glaeser);
  /* Schon vor dem ersten Glas abhaken können */
  const vorab = los.fillDay === todayInput() && los.status !== 'done' && !tage.some(t => t.tag === los.fillDay);
  const andere = lose.filter(l => l.id !== losId);
  const losAuswahl = (mitLeer) => `<select class="inp" name="lotId">${mitLeer?`<option value="">${esc(losName(los))}</option>`:''}${andere.map(l =>
    `<option value="${esc(l.id)}">${esc(losName(l))}${l.honeyType?' · '+esc(l.honeyType):''}</option>`).join('')}</select>`;

  app.innerHTML = `
    <div class="card" style="margin-bottom:1rem">
      <div class="card-main" style="width:100%">
        <div style="display:flex;justify-content:space-between;align-items:start;gap:.5rem">
          <div style="font-weight:600;margin-bottom:.3rem">${esc(los.honeyType||'ohne Sorte')}${los.status==='done'?' <span class="muted" style="font-size:.75rem">· abgeschlossen</span>':''}</div>
          <button class="btn btn-ghost btn-sm" id="btn-edit-los" style="margin:0;width:auto;padding:.3rem .6rem">✏️ Bearbeiten</button>
        </div>
        <div class="muted" style="font-size:.85rem">${los.date?'Eimer vom '+fmtDate(los.date):'ohne Datum'}${los.buckets>1?` · ${los.buckets} Eimer`:''}${los.amountKg?` · ${esc(kgZahl(los.amountKg))} kg`:''}${los.waterPct?` · ${zahlText(los.waterPct, 1)} % Wasser`:''}</div>
        ${mhdListe(los).map(e => `<div class="muted" style="font-size:.85rem">MHD ${mhdText(e)}</div>`).join('')}
        ${los.melitherm || los.warmed ? `<div class="muted" style="font-size:.85rem">${[los.melitherm && 'Melitherm eingesetzt', los.warmed && 'erwärmt: ' + esc(waermeListe(los).map(waermeText).join(' + '))].filter(Boolean).join(' · ')}</div>` : ''}
        <div style="margin-top:.5rem">${glaeser.length ? `<strong>${glaeserText(glaeser.length)}, ${kgText(los.filledG)}</strong>${los.amountKg?` · Rest ${kgText(los.amountKg*1000-los.filledG)}`:''}` : 'Noch nicht abgefüllt.'}</div>
        ${summen.map(s => `<div class="muted" style="font-size:.85rem">${s.soll} g: ${s.anzahl} × · Ø ${fmtNum(Math.round(s.schnitt*10)/10)} g (${s.min}–${s.max} g)${s.unter?` · <strong>${s.unter} unter Soll</strong>`:''}</div>`).join('')}
        ${los.notes?`<div style="margin-top:.4rem;white-space:pre-wrap;font-size:.85rem">${esc(los.notes)}</div>`:''}
      </div>
    </div>
    <button class="btn btn-ghost" id="btn-etiketten" style="margin-bottom:.4rem">🏷 Etiketten drucken</button>
    ${glaeser.length ? '<button class="btn btn-primary" id="btn-print-los" style="margin-bottom:.4rem">🖨 Abfüllprotokoll drucken</button>' : ''}
    ${vorab ? `<h2 class="section-h">${fmtDate(los.fillDay)} · noch keine Gläser</h2>${reinigungHTML(los, los.fillDay)}` : ''}
    ${tage.map((t, i) => `
      <h2 class="section-h">${t.tag ? fmtDate(t.tag) : 'Zeit unbekannt'} · ${glaeserText(t.glaeser.length)}</h2>
      <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.5rem">
        ${tage.length>1?`<button class="btn btn-ghost btn-sm" data-druck="${i}">🖨 Nur diesen Tag</button>`:''}
        ${andere.length?`<button class="btn btn-ghost btn-sm" data-umbuchen="${i}">Anderem Eimer zuordnen</button>`:''}
      </div>
      ${reinigungHTML(los, t.tag)}
      <ul class="card-list">${t.glaeser.slice().reverse().map(g => `
        <li class="card" data-glas="${esc(g.id)}" style="padding:.5rem .8rem">
          <div class="card-main"><div class="card-sub">Nr. ${g.nr}${g.date?' · '+esc(g.date.slice(11,16)):''} · ${g.durationS} s${g.notes?' · '+esc(g.notes):''}</div></div>
          <div class="badge">${g.weightG} g</div>
        </li>`).join('')}</ul>`).join('')}`;

  document.getElementById('btn-edit-los').onclick = () => losForm(los, settings, lose, neuZeichnen, () => { if (nav.view==='abfuelllos') go('abfuellung'); });
  document.getElementById('btn-etiketten').onclick = () => etikettForm(los, settings, neuZeichnen);
  const haken = [...app.querySelectorAll('[data-rein]')];
  haken.forEach(el => { el.onchange = async () => {
    haken.forEach(h => { h.disabled = true; });      /* nacheinander, sonst überholt ein Haken den anderen */
    try { los.cleaning = await reinigungSpeichern(los.id, el.dataset.tag, el.dataset.rein, el.checked); }
    catch(e) { el.checked = !el.checked; alert('Nicht gespeichert: ' + e.message); }
    finally { haken.forEach(h => { h.disabled = false; }); }
  }; });
  const druck = document.getElementById('btn-print-los');
  if (druck) druck.onclick = () => printAbfuellung(los, glaeser, false, settings);
  app.querySelectorAll('[data-druck]').forEach(b => { b.onclick = () => printAbfuellung(los, tage[+b.dataset.druck].glaeser, true, settings); });
  app.querySelectorAll('[data-umbuchen]').forEach(b => { b.onclick = () => {
    const l = tage[+b.dataset.umbuchen].glaeser;
    openModal('Anderem Eimer zuordnen', `
      <p class="muted">${glaeserText(l.length)} von „${esc(losName(los))}“ umbuchen auf:</p>
      <label class="lbl">Eimer</label>${losAuswahl(false)}`,
      async (data, close) => {
        await api('POST', './api/honey_fillings/umbuchen', {ids: l.map(g => g.id), lotId: data.lotId});
        close(); neuZeichnen();
      });
  }; });
  app.querySelectorAll('[data-glas]').forEach(el => { el.onclick = () => {
    const g = glaeser.find(x => x.id === el.dataset.glas);
    openModal('Glas Nr. ' + g.nr, `
      <p class="muted">${g.date?fmtDateTime(g.date):'Zeit unbekannt'} · Soll ${g.targetG} g · ${g.durationS} s</p>
      <label class="lbl">Gewicht (g)</label>
      <input class="inp" name="weightG" type="number" step="1" min="0" value="${g.weightG}">
      <label class="lbl">Eimer</label>${losAuswahl(true)}
      <label class="lbl">Notiz</label>
      <input class="inp" name="notes" type="text" value="${esc(g.notes||'')}">`,
      async (data, close) => {
        const gewicht = parseInt(data.weightG);
        if (!(gewicht >= 0)) return alert('Bitte das Gewicht als Zahl eingeben.');
        await api('PUT', './api/honey_fillings/' + g.id, {weightG: gewicht, notes: data.notes});
        if (data.lotId) await api('POST', './api/honey_fillings/umbuchen', {ids: [g.id], lotId: data.lotId});
        close(); neuZeichnen();
      },
      async (close) => {
        if (!confirm('Dieses Glas aus dem Protokoll löschen?')) return;
        await api('DELETE', './api/honey_fillings/' + g.id);
        close(); neuZeichnen();
      });
  }; });
}

/* ---------- Etiketten für die Gläser (seit v2.9.69) ----------
   Text und Bogen wie Christians LibreOffice-Vorlagen, das PDF baut etiketten_pdf() in server.py. */
const ETIKETT_ORTE = ['Petersfehn II', 'PTown II', 'Oldenburg', 'Kleefeld', 'Rysum'];
function etikettSorte(sorte) {
  const s = (sorte || '').trim();
  if (/\sflüssig$/i.test(s)) return s.replace(/\sflüssig$/i, ' flüssig aus');
  return s + (/honig$/i.test(s) ? ' aus' : ' Honig aus');
}
/* Datum + Monate; gibt es den Tag dort nicht (31.08. + 18 Monate), gilt der letzte des Monats */
function plusMonate(iso, monate) {
  const [j, m, t] = iso.split('-').map(Number);
  const letzter = new Date(Date.UTC(j, m - 1 + monate + 1, 0)).getUTCDate();
  return new Date(Date.UTC(j, m - 1 + monate, Math.min(t, letzter))).toISOString().slice(0, 10);
}
const etikettZeilen = (sorte, ort, mhd) => [etikettSorte(sorte), ort + ' / Deutschland', 'MHD ' + mhd.split('-').reverse().join('.')];
const istIPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/* Safari druckt Webseiten auf dem iPhone nie randlos, der Bogen säße verschoben (Probedruck 24.12.2026).
   Deshalb geht dort das PDF ans Teilen-Menü, „Drucken“ steht darin. Teilen gibt es nur über https.
   Liefert true, wenn geteilt wurde. */
async function etikettenTeilen(holen) {
  if (!navigator.canShare) {
    alert('Etiketten druckt das iPhone nur genau, wenn BeeTown über https läuft. Bitte die Etiketten am PC drucken.');
    return false;
  }
  const datei = new File([await holen()], 'Etiketten.pdf', {type: 'application/pdf'});
  if (!navigator.canShare({files: [datei]})) { alert('Dieses Gerät kann das PDF nicht weitergeben. Bitte die Etiketten am PC drucken.'); return false; }
  try { await navigator.share({files: [datei]}); return true; }
  catch(e) {
    if (e.name === 'NotAllowedError') alert('Das PDF ist jetzt fertig. Bitte noch einmal antippen.');   /* Laden dauerte zu lange nach dem Tippen */
    else if (e.name !== 'AbortError') throw e;                                                          /* AbortError = Menü geschlossen */
    return false;
  }
}
function etikettOrte(settings) {
  try { const o = JSON.parse(settings.etikettOrte); if (o && typeof o === 'object') return o; } catch(_) {}
  return {};
}
/* Ausgleich für den Drucker in mm, negativ = links bzw. hoch. Auswahl statt Zahlenfeld,
   weil die Zahlentastatur des iPhones kein Minus hat. */
function etikettVersatz(settings) {
  let v = {};
  try { v = JSON.parse(settings.etikettVersatz) || {}; } catch(_) {}
  const mm = (w) => Math.abs(w) <= 5 ? Math.round(w * 5) / 5 : 0;
  return {rechts: mm(v.rechts), runter: mm(v.runter)};
}
/* Schriftgröße in Schritten von 0,1 pt. 6,5 pt ist Standard und Minimum, siehe ETIKETT_PT in server.py */
function etikettPt(settings) {
  const pt = Math.round(settings.etikettPt * 10) / 10;
  return pt >= 6.5 && pt <= 8 ? pt : 6.5;
}
const ptOptionen = (wert) => Array.from({length: 16}, (_, i) => (65 + i) / 10).map(pt =>
  `<option value="${pt}" ${pt===wert?'selected':''}>${zahlText(pt, 1)} pt${pt===6.5?' (Standard)':''}</option>`).join('');
const zahlText = (n, stellen) => n.toFixed(stellen).replace('.', ',');
/* LMIV Art. 13: x-Höhe mindestens 1,2 mm (Abs. 2), bei Packungen unter 80 cm² 0,9 mm (Abs. 3) */
const LMIV_X_MM = 1.2, LMIV_X_KLEIN_MM = .9;
const xUrteil = (mm) => mm >= LMIV_X_MM ? 'erfüllt' : mm >= LMIV_X_KLEIN_MM ? 'nur bei Packungen unter 80 cm² erfüllt' : 'nicht erfüllt';
/* Nachweis zum Ausdrucken; zeilen = Antwort von /api/etiketten_groesse */
function etikettNachweisHTML(zeilen, kopf) {
  const kleinste = zeilen.reduce((a, z) => z.xMm < a.xMm ? z : a);
  const regeln = `
      body{font-family:Arial,sans-serif;margin:0;color:#000;font-size:14px;line-height:1.4}
      h1{font-size:21px;margin:.5cm 0 .1cm} h2{font-size:16px;margin:.6cm 0 .1cm} p{margin:.15cm 0}
      table{border-collapse:collapse;margin:.2cm 0} td,th{border:1px solid #888;padding:4px 8px;text-align:left}
      .k{font-size:12px;color:#444} .fazit{border:2px solid #000;padding:8px 12px;font-weight:700;page-break-inside:avoid}${IMKEREI_CSS}`;
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Nachweis Schriftgröße Honigetikett</title>
    <style>
      @page{margin:1.5cm 1cm 1.5cm 2cm}   /* links Platz zum Lochen */
      ${regeln}
      @media screen{body{margin:1.5cm}}
      ${istIPhone() ? `@media print{${dreiViertel(regeln)}}` : ''}
    </style></head><body>
    ${kopf}
    <h1>Nachweis der Schriftgröße – Honigetikett</h1>
    <p class="k">Stand: ${fmtDate(todayInput())} · Zusatzetikett 32 × 10 mm mit Bezeichnung, Herkunft und Mindesthaltbarkeitsdatum</p>
    <h2>1. Vorschrift</h2>
    <p>Nach Artikel 13 Absatz 2 der Verordnung (EU) Nr. 1169/2011 (Lebensmittelinformationsverordnung, LMIV) müssen die Pflichtangaben
    nach Artikel 9 Absatz 1 eine <strong>x-Höhe von mindestens 1,2 mm</strong> haben. Ist die größte Oberfläche der Verpackung kleiner als
    80 cm², genügen nach Artikel 13 Absatz 3 0,9 mm. Die x-Höhe ist die Höhe des Kleinbuchstabens „x“ (Anhang IV), nicht die Schriftgröße in Punkt.</p>
    <p>Pflichtangaben auf diesem Etikett: Bezeichnung (Artikel 9 Absatz 1 Buchstabe a LMIV), Ursprungsland (§ 3 Absatz 4 Honigverordnung)
    und Mindesthaltbarkeitsdatum (Artikel 9 Absatz 1 Buchstabe f LMIV).</p>
    <h2>2. Schrift</h2>
    <p>Das Etikett ist in <strong>Liberation Sans Regular</strong> 2.1.5 gesetzt. Die Schrift ist in die Druckdatei eingebettet, es wird also keine Ersatzschrift
    verwendet. Ihre x-Höhe beträgt laut Schriftdatei (OS/2-Tabelle, Feld sxHeight) 1082 von 2048 Einheiten, also 0,528 der Schriftgröße.
    Lizenz: SIL Open Font License 1.1, freie Nutzung erlaubt.</p>
    <h2>3. Berechnung</h2>
    <p>x-Höhe = Schriftgröße × 25,4 mm / 72 × 1082 / 2048</p>
    <table><tr><th>Zeile auf dem Etikett</th><th>Schriftgröße</th><th>x-Höhe</th><th>mindestens 1,2 mm</th></tr>
    ${zeilen.map(z => `<tr><td>${esc(z.text)}</td><td>${zahlText(z.pt, 2)} pt</td><td>${zahlText(z.xMm, 3)} mm</td><td>${xUrteil(z.xMm)}</td></tr>`).join('')}</table>
    <h2>4. Ergebnis</h2>
    <p class="fazit">Kleinste x-Höhe: ${zahlText(kleinste.xMm, 3)} mm. Anforderung von 1,2 mm: ${xUrteil(kleinste.xMm)}.</p>
    <p class="k">Der Nachweis ist berechnet und gilt für den Druck in Originalgröße (100 %). Drucker können leicht abweichen, im Zweifel am Ausdruck nachmessen.
    Er gilt nur für die Angaben auf diesem Etikett, nicht für weitere Etiketten auf dem Glas.</p>
    <p class="k">Quellen: Verordnung (EU) Nr. 1169/2011, eur-lex.europa.eu, CELEX 32011R1169 · Honigverordnung, gesetze-im-internet.de/honigv_2004 ·
    Schrift: github.com/liberationfonts/liberation-fonts</p>
    ${DRUCK_FUSS}
    </body></html>`;
}
function versatzOptionen(wert, minus, plus) {
  return Array.from({length: 51}, (_, i) => (i - 25) / 5).map(mm =>
    `<option value="${mm}" ${mm===wert?'selected':''}>${mm ? Math.abs(mm).toFixed(1).replace('.', ',') + ' mm ' + (mm < 0 ? minus : plus) : 'nicht verschieben'}</option>`).join('');
}
const ortsListe = (settings, ...weitere) => [...new Set([...ETIKETT_ORTE, ...Object.values(etikettOrte(settings)), ...weitere])];
function etikettForm(los, settings, onSaved) {
  if (!los.honeyType) return alert('Bitte beim Eimer zuerst die Honigsorte eintragen.');
  const zuletzt = etikettOrte(settings)[los.honeyType], vorwahl = los.place || zuletzt;
  const orte = ortsListe(settings, ...(los.place ? [los.place] : []));
  const mhd = [[12, '+ 1 Jahr'], [18, '+ 1,5 Jahre'], [24, '+ 2 Jahre']].map(([m, text]) => ({text, tag: plusMonate(todayInput(), m)}));
  /* Nachdruck: schon gedruckte MHD stehen oben. Vorgewählt nur eins von heute, sonst heute + 2 Jahre */
  const gedruckt = mhdListe(los), mhdVorwahl = gedruckt.filter(e => e.druck === todayInput()).pop()?.mhd || mhd[2].tag;
  const mhdOption = (tag, text) => `<option value="${esc(tag)}" ${tag===mhdVorwahl?'selected':''}>${text}</option>`;
  const mhdNeu = mhd.filter(o => !gedruckt.some(e => e.mhd === o.tag)).map(o => mhdOption(o.tag, `${fmtDate(o.tag)} (heute ${o.text})`)).join('');
  const iphone = istIPhone(), versatz = etikettVersatz(settings), schrift = etikettPt(settings);
  const pdfAdresse = (ort, tag, rechts, runter, pt, was = 'etiketten.pdf') => {
    const z = etikettZeilen(los.honeyType, ort, tag);
    return `./api/${was}?` + new URLSearchParams({z1: z[0], z2: z[1], z3: z[2], rechts, runter, pt});
  };
  /* Auf dem iPhone schon beim Auswählen laden: Das Teilen-Menü öffnet nur direkt nach dem Tippen */
  let geladen = {};
  const pdfLaden = (url) => {
    if (geladen.url !== url) {
      const pdf = apiGet(url).then(r => r.blob());
      geladen = {url, pdf};
      pdf.catch(() => { if (geladen.pdf === pdf) geladen = {}; });
    }
    return geladen.pdf;
  };
  const back = openModal('Etiketten drucken', `
    <label class="lbl">Mindestens haltbar bis</label>
    <select class="inp" name="mhd">${gedruckt.length ? `<optgroup label="Schon auf Gläsern (Nachdruck)">${gedruckt.map(e => mhdOption(e.mhd, mhdText(e))).join('')}</optgroup><optgroup label="Neu">${mhdNeu}</optgroup>` : mhdNeu}</select>
    <label class="lbl">Ort</label>
    <select class="inp" name="ort">${vorwahl?'':'<option value="">– bitte wählen –</option>'}${orte.map(o => `<option value="${esc(o)}" ${o===vorwahl?'selected':''}>${esc(o)}</option>`).join('')}<option value="*">Anderer Ort …</option></select>
    <input class="inp" name="ortNeu" type="text" maxlength="40" placeholder="Ort eingeben" style="margin-top:.4rem" hidden>
    <div class="card" style="margin-top:1rem;justify-content:center;text-align:center" id="etikett-vorschau"></div>
    <label class="lbl">Schriftgröße</label>
    <select class="inp" name="pt">${ptOptionen(schrift)}</select>
    <p class="muted" style="font-size:.8rem;margin:.3rem 0" id="etikett-xhoehe"></p>
    <button type="button" class="btn btn-ghost btn-sm" id="etikett-nachweis" disabled>Nachweis der Schriftgröße drucken</button>
    <label class="lbl">Druck verschieben, falls er nicht mittig sitzt</label>
    <select class="inp" name="rechts" aria-label="Waagerecht verschieben">${versatzOptionen(versatz.rechts, 'nach links', 'nach rechts')}</select>
    <select class="inp" name="runter" aria-label="Senkrecht verschieben" style="margin-top:.4rem">${versatzOptionen(versatz.runter, 'nach oben', 'nach unten')}</select>
    <p class="muted" style="font-size:.8rem">Ein Bogen A4 mit 135 Etiketten (32 × 10 mm). ${iphone ? 'Im Teilen-Menü „Drucken“ antippen.' : 'Beim Drucken „Tatsächliche Größe“ oder 100 % wählen.'}</p>`,
    async (data, close) => {
      const ort = (data.ort === '*' ? data.ortNeu : data.ort).trim();
      if (!ort) return alert('Bitte den Ort angeben.');
      const url = pdfAdresse(ort, data.mhd, data.rechts, data.runter, data.pt);
      if (iphone) { if (!await etikettenTeilen(() => pdfLaden(url))) return; }
      else if (!window.open(url, '_blank')) return alert('Bitte Pop-ups erlauben, um zu drucken.');
      close();
      /* Ort und MHD gehören zum Eimer, damit sie auch später noch richtig im Protokoll stehen */
      const gemerkt = await etikettMerken(los.id, ort, data.mhd);
      if (gemerkt.mhd) showToast(`MHD ${fmtDate(data.mhd)} beim Eimer gespeichert`, 2500);
      const neu = {};
      if (+data.rechts !== versatz.rechts || +data.runter !== versatz.runter)
        neu.etikettVersatz = JSON.stringify({rechts: +data.rechts, runter: +data.runter});
      if (+data.pt !== schrift) neu.etikettPt = data.pt;
      if (ort !== zuletzt)
        neu.etikettOrte = JSON.stringify({...etikettOrte(await apiGet('./api/settings')), [los.honeyType]: ort});
      if (Object.keys(neu).length) await api('POST', './api/settings', neu);
      onSaved();
    });
  back.querySelector('#m-save').textContent = 'Etiketten öffnen';
  const feld = (n) => back.querySelector(`[name="${n}"]`);
  /* Erst mit den Größen vom Server drucken: Zu lange Zeilen setzt er kleiner als eingestellt */
  let groessenUrl = '', groessen = null;
  const nachweis = back.querySelector('#etikett-nachweis'), hinweis = back.querySelector('#etikett-xhoehe');
  nachweis.onclick = () => druckeSeite(etikettNachweisHTML(groessen, imkereiKopf(settings)));
  const groessenLaden = async (url) => {
    groessenUrl = url; nachweis.disabled = true; hinweis.textContent = '';
    if (!url) return;
    let text;
    try {
      const zeilen = await apiGet(url);
      if (url !== groessenUrl) return;             /* inzwischen etwas anderes gewählt */
      groessen = zeilen; nachweis.disabled = false;
      const z = zeilen.reduce((a, b) => b.xMm < a.xMm ? b : a);
      text = `Kleinste x-Höhe ${zahlText(z.xMm, 2)} mm (Vorschrift 1,2 mm: ${xUrteil(z.xMm)}).${z.pt < +feld('pt').value ? ` „${z.text}“ ist zu lang und wird mit ${zahlText(z.pt, 2)} pt gedruckt.` : ''}`;
    } catch(e) { text = 'Schriftgröße nicht geprüft: ' + e.message; }
    if (url === groessenUrl) hinweis.textContent = text;
  };
  const zeigen = () => {
    feld('ortNeu').hidden = feld('ort').value !== '*';
    const ort = (feld('ort').value === '*' ? feld('ortNeu').value : feld('ort').value).trim();
    back.querySelector('#etikett-vorschau').innerHTML =
      `<div>${esc(etikettSorte(los.honeyType))}<br>${esc(ort || '…')} / Deutschland<br>MHD ${fmtDate(feld('mhd').value)}</div>`;
    if (iphone && navigator.canShare && ort && feld('ort').value !== '*') pdfLaden(pdfAdresse(ort, feld('mhd').value, feld('rechts').value, feld('runter').value, feld('pt').value));
    groessenLaden(ort && pdfAdresse(ort, feld('mhd').value, 0, 0, feld('pt').value, 'etiketten_groesse'));
  };
  ['mhd', 'ort', 'ortNeu', 'pt', 'rechts', 'runter'].forEach(n => { feld(n).oninput = zeigen; });
  zeigen();
}

/* Das iPhone druckt 1 CSS-Pixel als 1 Punkt: Aus 10,5 cm werden 14 cm (Ausdruck 24.12.2026).
   Mit drei Vierteln aller Maße kommt dieselbe Größe heraus wie am PC. */
const dreiViertel = (css) => css.replace(/(\d+(?:\.\d+)?)(px|cm)\b/g, (_, n, einheit) => +(n * .75).toFixed(3) + einheit);
/* Protokoll 5 % größer (seit v2.9.81), nur die Schrift, Klebefelder bleiben gleich */
const schriftPlus5 = (css) => css.replace(/font-size:([\d.]+)px/g, (_, n) => `font-size:${+(n * 1.05).toFixed(2)}px`);
function abfuellDruckHTML(los, glaeser, nurTag, kopf) {
  const rein = reinigungLesen(los), vorherListe = REINIGUNG.filter(([, , vorher]) => vorher);
  /* Nicht abgehakt = leeres Kästchen, lässt sich auf dem Papier ankreuzen */
  const haken = (an) => `<span class="kasten m">${an?'✓':''}</span>`;
  const kasten = (tag, k) => `<td class="m">${haken(reinigungAn(rein[tag]||[], k))}</td>`;
  const heute = new Date().toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'});
  const gramm = glaeser.reduce((a, g) => a + (g.weightG || 0), 0);
  const tage = [...new Set(glaeser.map(g => (g.date||'').slice(0,10)).filter(Boolean))].sort();
  const zeile = (a, b) => b ? `<tr><th>${a}</th><td>${b}</td></tr>` : '';
  const zahl = (n) => fmtNum(Math.round(n*10)/10);
  const regeln = schriftPlus5(`
      body{font-family:Arial,sans-serif;margin:0;color:#000;font-size:11px}
      h1{font-size:18px;margin:0 0 .1cm 0} h2{font-size:13px;margin:.6cm 0 .2cm}
      .sub{color:#555;margin-bottom:.4cm}
      table{border-collapse:collapse;width:100%}
      th,td{border:1px solid #999;padding:3px 6px;text-align:left;vertical-align:top}
      th{background:#f0f0f0} .r{text-align:right}
      .oben{display:flex;flex-wrap:wrap;justify-content:space-between;gap:.4cm;page-break-inside:avoid} .oben>div:first-child{flex:1 1 6cm;display:flex;flex-direction:column}
      /* Tabelle und Klebefeld enden unten auf gleicher Höhe */
      .kopf{margin-top:auto} .kopf th{width:2.9cm} .kopf td{overflow-wrap:break-word}
      /* Platz für den Zettel vom Eimer (9 × 9 cm), ringsum gut 7 mm für den Tesafilm */
      .zettel{flex:none;box-sizing:border-box;width:10.5cm;min-height:10.5cm;border:1px dashed #999;color:#999;display:flex;align-items:center;justify-content:center;text-align:center}
      /* Platz für ein Glasetikett (32 × 10 mm) */
      .etikett{box-sizing:border-box;width:3.4cm;height:1.2cm;border:1px dashed #999;color:#999;display:flex;align-items:center;justify-content:center}
      tr{page-break-inside:avoid} thead{display:table-header-group}
      .m{text-align:center} table.rein{page-break-inside:avoid}
      .kasten{display:inline-block;vertical-align:middle;width:12px;height:12px;border:1px solid #000;font-size:12px;line-height:12px;font-weight:700}
      .unterschrift{width:7cm;margin:2cm 0 0 auto;border-top:1px solid #000;padding-top:4px;text-align:center;page-break-inside:avoid}
      .ende{page-break-inside:avoid}${IMKEREI_CSS}`);
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Abfüllprotokoll ${esc(losName(los))}</title>
    <style>
      @page{margin:1.5cm 1cm 1.5cm 2cm}   /* links Platz zum Lochen */
      ${regeln}
      @media screen{body{margin:1.5cm}}
      ${istIPhone() ? `@media print{${dreiViertel(regeln)}}` : ''}
    </style></head><body>
    <div class="oben"><div>
    ${kopf}
    <h1>Abfüllprotokoll</h1>
    <div class="sub">gedruckt am ${heute}</div>
    <table class="kopf">
      ${zeile('Eimer-Kennung', `<strong>${esc(losName(los))}</strong>`)}
      ${zeile('Honigsorte', esc(los.honeyType||'–'))}
      ${zeile('Herkunft', esc(los.place||'') || '&nbsp;')}
      ${zeile('Los / MHD', mhdListe(los).map(e => mhdText(e) + '<br>').join('') + '<div class="etikett">Etikett aufkleben</div>')}
      ${zeile('Eimer', los.buckets > 1 ? los.buckets : '')}
      ${zeile('Honig insgesamt', los.amountKg ? esc(kgZahl(los.amountKg)) + ' kg' : '')}
      ${zeile('Wassergehalt', los.waterPct ? zahlText(los.waterPct, 1) + ' %' : '')}
      ${zeile('Melitherm', haken(los.melitherm) + ' eingesetzt')}
      ${zeile('Erwärmt', haken(los.warmed) + ' ' + (los.warmed ? waermeListe(los).map(w => esc(waermeText(w))).join('<br>') : 'ja'))}
      ${zeile('Abgefüllt am', tage.map(fmtDate).join(', ') || 'unbekannt')}
      ${zeile('Abgefüllt', `${glaeserText(glaeser.length)}, ${kgText(gramm)}`)}
      ${zeile('Rest im Eimer', !nurTag && los.amountKg ? kgText(los.amountKg*1000-gramm) : '')}
      ${zeile('Notizen', esc(los.notes||'').replace(/\n/g,'<br>'))}
    </table></div>
    <div class="zettel">Zettel vom Eimer<br>hier aufkleben<br>(9 × 9 cm)</div></div>
    <h2>Zusammenfassung</h2>
    <table><thead><tr><th>Glasgröße</th><th class="r">Gläser</th><th class="r">Summe</th><th class="r">Durchschnitt</th><th class="r">Leichtestes</th><th class="r">Schwerstes</th><th class="r">Unter Soll</th><th class="r">Ø Füllzeit</th></tr></thead><tbody>
    ${abfuellSummen(glaeser).map(s => `<tr><td>${s.soll} g</td><td class="r">${s.anzahl}</td><td class="r">${kgText(s.summe)}</td><td class="r">${zahl(s.schnitt)} g</td><td class="r">${s.min} g</td><td class="r">${s.max} g</td><td class="r">${s.unter}</td><td class="r">${s.dauer?Math.round(s.dauer)+' s':'–'}</td></tr>`).join('')}
    </tbody></table>
    <h2>Reinigung</h2>
    <table class="rein"><thead><tr><th rowspan="2">Abfülltag</th><th class="m" rowspan="2">Letzte<br>Abfüllung</th><th class="m" colspan="${vorherListe.length}">Vorher gereinigt</th><th class="m" colspan="${REINIGUNG.length}">Danach gereinigt</th></tr>
      <tr>${[...vorherListe, ...REINIGUNG].map(([, name]) => `<th class="m">${name}</th>`).join('')}</tr></thead><tbody>
    ${abfuellTage(glaeser).reverse().map(({tag}) => `<tr><td>${tag ? fmtDate(tag) : 'unbekannt'}</td>${kasten(tag, 'letzte')}${vorherListe.map(([k]) => kasten(tag, k+'Vor')).join('')}${REINIGUNG.map(([k]) => kasten(tag, k+'Nach')).join('')}</tr>`).join('')}
    </tbody></table>
    <h2>Alle Gläser</h2>
    <table><thead><tr><th class="r">Lfd.</th><th class="r">Glas-Nr.</th><th>Zeit</th><th class="r">Soll</th><th class="r">Ist</th><th class="r">Abweichung</th><th>Glas</th><th class="r">Füllzeit</th><th>Hinweis</th></tr></thead><tbody>
    ${glaeser.map((g, i) => { const ab = g.weightG - g.targetG; return `<tr><td class="r">${i+1}</td><td class="r">${g.nr}</td><td>${g.date?fmtDateTime(g.date):'unbekannt'}</td><td class="r">${g.targetG} g</td><td class="r">${g.weightG} g</td><td class="r">${ab>0?'+':ab<0?'−':''}${Math.abs(ab)} g</td><td>${esc(g.glass||'')}</td><td class="r">${g.durationS} s</td><td>${esc(g.notes||'')}</td></tr>`; }).join('')}
    </tbody></table>
    <div class="ende"><p style="color:#555">Gewichte laut Waage des Abfüllers.</p>
      <div class="unterschrift">Datum, Unterschrift</div></div>
    ${DRUCK_FUSS}
    </body></html>`;
}
function printAbfuellung(los, glaeser, nurTag, settings) {
  druckeSeite(abfuellDruckHTML(los, glaeser, nurTag, imkereiKopf(settings)));
}

/* ---------- Honig-Rühren (cremig rühren) ---------- */
const STIR_APPEARANCE_OPTIONS = [
  'Keine Änderung zum Vortag',
  'Schlieren im Honig – beginnende Kristallisation',
  'Masse wird homogener, aber noch Anteile vom dunklen Glukosehonig sichtbar',
  'Masse ist homogen, keine Glukoseanteile mehr sichtbar (überrührt)',
  'Masse ist fest geworden',
];

function honeyStirBatchModal(existing, onSaved) {
  openModal(existing ? 'Charge bearbeiten' : 'Neue Charge (Impfung)', `
    <label class="lbl">Honigsorte</label>
    <input class="inp" name="honeyType" type="text" placeholder="z. B. Sommertracht" value="${existing?esc(existing.honeyType):''}">
    <label class="lbl">Menge der Charge (kg)</label>
    <input class="inp" name="amountKg" type="text" inputmode="decimal" placeholder="z. B. 9" value="${existing?esc(existing.amountKg):''}">
    <label class="lbl">Datum + Uhrzeit der Impfung</label>
    <input class="inp" name="seedDate" type="datetime-local" value="${existing?existing.seedDate:nowDateTimeInput()}">
    <label class="lbl">Temperatur des Honigs (°C)</label>
    <input class="inp" name="seedTemp" type="text" inputmode="decimal" placeholder="z. B. 24" value="${existing?esc(existing.seedTemp):''}">
    <label class="lbl">Impfmenge (g)</label>
    <input class="inp" name="seedAmountG" type="text" inputmode="decimal" placeholder="z. B. 500" value="${existing?esc(existing.seedAmountG):''}">
    <label class="lbl">Sorte des Impfhonigs</label>
    <input class="inp" name="seedHoneyType" type="text" placeholder="z. B. Frühtracht, feincremig" value="${existing?esc(existing.seedHoneyType):''}">
    ${existing?`
    <label class="check-item" style="margin-top:.8rem"><input type="checkbox" id="stirbatch-done" ${existing.status==='done'?'checked':''}><span>Abgeschlossen</span></label>
    <label class="lbl" style="margin-top:.6rem">Schlussfazit</label>
    <textarea class="inp" name="conclusion" rows="4">${esc(existing.conclusion||'')}</textarea>`:''}`,
    async (data, close, neu) => {
      if (existing) {
        const status = document.getElementById('stirbatch-done').checked ? 'done' : 'active';
        await api('PUT', './api/honey_stir_batches/'+existing.id, {...existing, ...data, status});
      } else {
        await api('POST', './api/honey_stir_batches', {...data, neueId:neu});
      }
      close();
      onSaved();
    }, null);
}

async function renderHoneyStir() {
  const veraltet = ansichtBeginnt();
  setHeader('Rühren', true);
  const batches = await apiGet('./api/honey_stir_batches');
  if(veraltet()) return;

  app.innerHTML = `
    <p class="muted" style="font-size:.8rem; margin:0 0 .8rem">Hier den Rührvorgang beim cremig Rühren von Honig
    dokumentieren – von der Impfung bis zur fertigen Charge.</p>
    <div style="padding:.2rem 0 1rem">
      <button class="btn btn-primary" id="btn-add-stirbatch">+ Neue Charge (Impfung)</button>
    </div>
    ${batches.length === 0 ? emptyState('Noch keine Chargen', 'Erfasse deine erste Impfung.') : `
      <ul class="card-list">
        ${batches.map(b => `
          <li class="card" data-open="${esc(b.id)}">
            <div class="card-main">
              <div class="card-title">${esc(b.honeyType||'(ohne Sorte)')}${b.status==='done'?' <span class="muted" style="font-size:.75rem">· abgeschlossen</span>':''}</div>
              <div class="card-sub">${esc(b.amountKg||'?')} kg · geimpft ${fmtDateTime(b.seedDate)}</div>
            </div>
            <button class="btn btn-ghost btn-sm" data-delete="${esc(b.id)}">🗑</button>
          </li>`).join('')}
      </ul>`}`;

  document.getElementById('btn-add-stirbatch').onclick = () => honeyStirBatchModal(null, ()=>{ if(nav.view==='honeystir') renderHoneyStir(); });
  app.querySelectorAll('[data-open]').forEach(el => {
    el.onclick = () => go('honeystirbatch', {batchId: el.dataset.open});
  });
  app.querySelectorAll('[data-delete]').forEach(b => {
    b.onclick = async (e) => {
      e.stopPropagation();
      if(!confirm('Diese Charge inkl. aller Rühr-Einträge und Fotos endgültig löschen?')) return;
      await api('DELETE', './api/honey_stir_batches/' + b.dataset.delete);
      if(nav.view==='honeystir') renderHoneyStir();
    };
  });
}

async function renderHoneyStirBatch() {
  const veraltet = ansichtBeginnt();
  const batchId = nav.batchId;
  const batches = await apiGet('./api/honey_stir_batches');
  if(veraltet()) return;
  const batch = batches.find(b => b.id === batchId);
  setHeader(batch ? (batch.honeyType || 'Rühren') : 'Rühren', true);
  if (!batch) {
    app.innerHTML = emptyState('Nicht gefunden', 'Diese Charge existiert nicht mehr.');
    return;
  }
  const entries = await apiGet('./api/honey_stir_entries?batchId=' + batchId);
  if(veraltet()) return;

  const entryModal = (existing) => {
    const photos = (existing?.photos||[]).map((p)=>({...p}));
    const vorher = kopie(existing);
    openModal(existing ? 'Rühr-Eintrag bearbeiten' : 'Rühr-Eintrag erfassen', `
      <label class="lbl">Datum + Uhrzeit</label>
      <input class="inp" name="date" type="datetime-local" value="${existing ? existing.date : nowDateTimeInput()}">
      <label class="lbl">Temperatur (°C)</label>
      <input class="inp" name="temp" type="text" inputmode="decimal" value="${existing?esc(existing.temp):''}" placeholder="z. B. 22">
      ${selectField('Aussehen','appearance', existing?existing.appearance:STIR_APPEARANCE_OPTIONS[0], [...(existing&&!existing.appearance?[['','–']]:[]), ...STIR_APPEARANCE_OPTIONS.map(o=>[o,o])])}
      ${textareaField('Info','notes',existing?.notes)}
      ${photoButtonsHTML('stir-thumbs')}`,
      async (data, close, neu) => {
        data.photos = photos;
        if (existing) await putEintrag(vorher, data, 'honey_stir_entries');
        else await api('POST', './api/honey_stir_entries', {...data, neueId:neu, batchId});
        close();
        if(nav.view==='honeystirbatch') renderHoneyStirBatch();
      },
      existing ? async (close) => {
        if(!confirm('Diesen Rühr-Eintrag samt Fotos löschen?')) return;
        await api('DELETE', './api/honey_stir_entries/'+existing.id);
        close();
        if(nav.view==='honeystirbatch') renderHoneyStirBatch();
      } : null);
    wirePhotos(photos, 'stir-thumbs');
  };

  const finishModal = () => {
    openModal('Charge abschließen', `
      <p class="muted" style="font-size:.8rem">Kurzes Schlussfazit zu dieser Charge.</p>
      <label class="lbl">Schlussfazit</label>
      <textarea class="inp" name="conclusion" rows="4">${esc(batch.conclusion||'')}</textarea>`,
      async (data, close) => {
        await api('PUT', './api/honey_stir_batches/'+batchId, {...batch, status:'done', conclusion:data.conclusion});
        close();
        if(nav.view==='honeystirbatch') renderHoneyStirBatch();
      }, null);
  };

  app.innerHTML = `
    <div class="card" style="margin-bottom:1rem">
      <div class="card-main" style="width:100%">
        <div style="display:flex;justify-content:space-between;align-items:start;gap:.5rem">
          <div style="font-weight:600;margin-bottom:.3rem">${esc(batch.honeyType||'(ohne Sorte)')} – ${esc(batch.amountKg||'?')} kg</div>
          <button class="btn btn-ghost btn-sm" id="btn-edit-stirbatch" style="margin:0;width:auto;padding:.3rem .6rem">✏️ Bearbeiten</button>
        </div>
        <div class="muted" style="font-size:.85rem">Geimpft ${fmtDateTime(batch.seedDate)} bei ${esc(batch.seedTemp||'?')}°C
        mit ${esc(batch.seedAmountG||'?')} g ${esc(batch.seedHoneyType||'Impfhonig')}</div>
      </div>
    </div>
    <p class="muted" style="font-size:.8rem; margin:0 0 .8rem">Nur so lange rühren, bis immer noch wenige
    Glukose-Anteile sichtbar sind – ist die Masse schon homogen und es sind keine flüssigen Glukose-Anteile mehr
    sichtbar, dann ist der Honig überrührt und weniger lagerfähig.</p>
    ${batch.status==='done' ? `
      <div class="msg ok" style="margin-bottom:1rem">
        <strong>Abgeschlossen.</strong>${batch.conclusion?`<div style="margin-top:.4rem;white-space:pre-wrap">${esc(batch.conclusion)}</div>`:''}
      </div>` : ''}
    <div style="padding:.2rem 0 1rem;display:flex;gap:.5rem;flex-wrap:wrap">
      <button class="btn btn-primary" id="btn-add-stirentry">+ Rühr-Eintrag</button>
      ${batch.status!=='done'?'<button class="btn btn-ghost btn-sm" id="btn-finish-batch">✅ Abschließen</button>':''}
    </div>
    ${entries.length === 0 ? emptyState('Noch keine Einträge', 'Noch nichts gerührt.') : `
      <ul class="card-list">
        ${entries.map(e => `
          <li class="card" data-open="${esc(e.id)}">
            <div class="card-main" style="width:100%">
              <div class="card-title">${fmtDateTime(e.date)}${e.temp?` · ${esc(e.temp)}°C`:''}</div>
              <div class="card-sub">${esc(e.appearance||'')}</div>
              ${e.notes?`<div class="entry-notes">${esc(e.notes)}</div>`:''}
              ${e.photos && e.photos.length ? `<div class="photos">${e.photos.map(p=>`<figure class="photo-fig"><img class="thumb" loading="lazy" src="${photoURL(p.id)}" data-full="${photoURL(p.id)}" data-cap=""></figure>`).join('')}</div>` : ''}
            </div>
          </li>`).join('')}
      </ul>`}`;

  document.getElementById('btn-edit-stirbatch').onclick = () => honeyStirBatchModal(batch, ()=>{ if(nav.view==='honeystirbatch') renderHoneyStirBatch(); });
  document.getElementById('btn-add-stirentry').onclick = () => entryModal(null);
  const finishBtn = document.getElementById('btn-finish-batch');
  if (finishBtn) finishBtn.onclick = finishModal;
  app.querySelectorAll('[data-open]').forEach(el => {
    el.onclick = () => {
      const en = entries.find(x => x.id === el.dataset.open);
      if (en) entryModal(en);
    };
  });
  app.querySelectorAll('.thumb').forEach((im)=>im.onclick=(ev)=>{ ev.stopPropagation(); openLightbox(im.dataset.full,im.dataset.cap); });
}

/* ---------- Fütterungs-Übersicht ---------- */
/* Ungefährer Zuckeranteil je Liter fertiger Zuckerlösung.
   Verhältnis wird als Zucker:Wasser (Gewicht) verstanden; die Werte
   berücksichtigen die höhere Dichte der Zuckerlösung gegenüber Wasser.
   Bei Fertigsirup (z.B. Apiinvert) wird ein üblicher Zuckeranteil von ca. 73% angenommen. */
const SUGAR_PER_LITER = {
  'Zuckerwasser (1 : 1,2)': 0.54,
  'Zuckerwasser (1 : 1)':   0.62,
  'Zuckerwasser (3 : 2)':   0.77,
  'Sirup':                  1.05,
};

/* -> { jahr: { gesamt: {typ: liter}, voelker: { id: {name, apiaryName, archiviert, byType: {typ: liter}} }, geloescht: {typ: liter} } }
   Archivierte Völker zählen mit, gelöschte über die vom Server aufgehobenen Mengen (futtermengen_merken in server.py). */
function futterNachJahr(entries, aktiveIds, geloeschte) {
  const jahre = {};
  const plus = (ziel, typ, liter) => { ziel[typ] = (ziel[typ] || 0) + liter; };
  const jahrVon = (y) => jahre[y] ||= { gesamt: {}, voelker: {}, geloescht: {} };
  entries.forEach(e => {
    const extra = requeueEntryExtra(e);
    const y = /^\d{4}/.exec(e.date || '')?.[0];
    if(!extra.fuetterType || !y) return;
    const liter = parseFloat(extra.fuetterMenge) || 0;
    const j = jahrVon(+y);
    const archiviert = !aktiveIds.has(e.colonyId);
    /* nach ID, nicht Name: gleichnamige Völker an verschiedenen Standorten getrennt */
    const v = j.voelker[e.colonyId] ||= { archiviert, apiaryName: e.apiaryName || '', byType: {},
      name: archiviert ? (e.colonyName || '').replace(/^Archiv-/, '') : (e.colonyName || '') };
    plus(v.byType, extra.fuetterType, liter);
    plus(j.gesamt, extra.fuetterType, liter);
  });
  geloeschte.forEach(g => {
    const j = jahrVon(g.year);
    plus(j.geloescht, g.fuetterType, g.liter);
    plus(j.gesamt, g.fuetterType, g.liter);
  });
  return jahre;
}

let fuetterJahr = null; // gewähltes Jahr, null = laufendes

async function renderFuetterung() {
  const veraltet = ansichtBeginnt();
  setHeader('Fütterung', true);
  const curYear = new Date().getFullYear();
  const fmtKgZ = (n) => n.toFixed(2).replace('.',',');
  const fmtL = (n) => n.toFixed(1).replace('.',',');

  const [voelker, entries, geloeschte] = await Promise.all([
    ladeAlleVoelker(), apiGet('./api/entries/all'), apiGet('./api/feeding_deleted')]);
  if(veraltet()) return;
  const proJahr = futterNachJahr(entries, new Set(voelker.map(c => c.id)), geloeschte);
  const jahre = [...new Set([curYear, ...Object.keys(proJahr).map(Number)])].sort((x, y) => y - x);
  const jahr = jahre.includes(fuetterJahr) ? fuetterJahr : curYear;
  const daten = proJahr[jahr] || { gesamt: {}, voelker: {}, geloescht: {} };
  const liste = Object.values(daten.voelker).sort((x, y) =>
    x.archiviert - y.archiviert ||
    x.name.localeCompare(y.name, 'de', {numeric:true}) || x.apiaryName.localeCompare(y.apiaryName, 'de'));

  const row = (label, liter, zucker, bold) => `
    <div style="display:grid;grid-template-columns:1fr 62px 78px;gap:.4rem;align-items:center;padding:.15rem 0${bold?';border-top:1px solid var(--line);margin-top:.2rem;padding-top:.35rem':''}">
      <span${bold?' style="font-weight:600"':''}>${label}</span>
      <span style="text-align:right;color:var(--ink-soft);font-variant-numeric:tabular-nums">${fmtL(liter)} L</span>
      <strong style="text-align:right;font-variant-numeric:tabular-nums">${fmtKgZ(zucker)} kg</strong>
    </div>`;

  const zucker = (t, liter) => liter * (SUGAR_PER_LITER[t] || 0);
  const mengen = (byType) => {
    const arten = Object.entries(byType);
    return `<div class="card" style="margin-bottom:1rem">
      <div class="card-main" style="width:100%">
        ${arten.map(([t, l]) => row(esc(t), l, zucker(t, l))).join('')}
        ${row('Gesamt', arten.reduce((s, [, l]) => s + l, 0), arten.reduce((s, [t, l]) => s + zucker(t, l), 0), true)}
      </div>
    </div>`;
  };

  app.innerHTML = `
    <div class="toolbar">
      <button class="btn btn-ghost" id="open-gewicht">⚖️ Gewicht</button>
      <button class="btn btn-ghost" id="open-fuetterungsvorschlag">🍯 Fütterungsvorschlag</button>
      <button class="btn btn-ghost" id="open-sirupcalc">🍬 Zuckersirup-Rechner</button>
    </div>
    <h2 class="section-h">Bereits gefütterte Mengen</h2>
    <label class="lbl" for="fuetter-jahr">Jahr</label>
    <select class="inp" id="fuetter-jahr" style="margin-bottom:.75rem">
      ${jahre.map(y => `<option value="${y}" ${y===jahr?'selected':''}>${y}</option>`).join('')}
    </select>
    ${Object.keys(daten.gesamt).length === 0
      ? emptyState('Keine Fütterungen', 'Keine Fütterungen in ' + jahr + ' erfasst.')
      : mengen(daten.gesamt)
        + liste.map(v => `
            <h2 class="section-h">${esc(v.name)} <span class="muted" style="font-weight:normal;font-size:.85em">${esc([v.apiaryName, v.archiviert ? 'archiviert' : ''].filter(Boolean).join(' · '))}</span></h2>
            ${mengen(v.byType)}`).join('')
        + (Object.keys(daten.geloescht).length ? `<h2 class="section-h">Gelöschte Völker</h2>${mengen(daten.geloescht)}` : '')}`;
  $('#fuetter-jahr').onchange = (e) => { fuetterJahr = +e.target.value; renderFuetterung(); };
  $('#open-gewicht').onclick = () => go('gewicht', {from:'fuetterung', fromParams:{restoreScrollY: window.scrollY}});
  $('#open-fuetterungsvorschlag').onclick = () => go('fuetterungsvorschlag', {from:'fuetterung', fromParams:{restoreScrollY: window.scrollY}});
  $('#open-sirupcalc').onclick = () => go('sirupcalc', {from:'fuetterung', fromParams:{restoreScrollY: window.scrollY}});
}

/* Staffel-Regeln für den Fütterungsvorschlag: jede Stufe deckt einen eigenständigen,
   nicht überlappenden Bereich ab (kleinster Grenzwert zuerst). Die letzte Stufe je
   Fütterungsart hat kein "max" und fängt alles Darüberliegende auf. Der Nutzer kann
   die Werte auf der Seite anpassen; Speicherung als JSON in settings.fuetterTiers. */
const FUETTER_TIER_DEFAULTS = {
  '1:1 / 1:1,2': [ {max:5, liter:1}, {max:8, liter:2}, {max:11, liter:3}, {liter:4} ],
  '2:3 oder Sirup': [ {max:2, liter:2}, {max:5, liter:3}, {max:8, liter:3}, {liter:4} ],
};

/* Welche konkrete Fütterungsart (aus FUETTER_TYPES) zu welcher Vorschlags-Gruppe gehört —
   der Vorschlag rechnet nur mit der Gruppe, bei der Übernahme muss die tatsächlich
   gemischte Art konkret ausgewählt werden (sonst passt sie nicht zu "Bereits gefütterte Mengen"). */
const FUETTER_TYPES_BY_GROUP = {
  '1:1 / 1:1,2': ['Zuckerwasser (1 : 1,2)', 'Zuckerwasser (1 : 1)'],
  '2:3 oder Sirup': ['Zuckerwasser (3 : 2)', 'Sirup'],
};

function loadFuetterTiers(settingsObj) {
  try {
    const parsed = JSON.parse(settingsObj.fuetterTiers || 'null');
    if(parsed && parsed['1:1 / 1:1,2'] && parsed['2:3 oder Sirup']) return parsed;
  } catch(_) {}
  return JSON.parse(JSON.stringify(FUETTER_TIER_DEFAULTS));
}

/* gerundet: 32.2-27.2 ergibt sonst 5.000000000000004 und damit eine Staffelstufe zu viel */
const fehltKg = (ziel, cur) => Math.round((ziel - cur)*100)/100;
function fuetterLiterFor(fehlt, tierKey, tiersConfig) {
  if(fehlt <= 0) return 0;
  const bands = tiersConfig[tierKey] || [];
  for(const b of bands) {
    if(b.max === undefined || fehlt <= b.max) return b.liter;
  }
  return null;
}

/* Abgebrochene Uebernahme (Netz weg nach dem 2. von 5 Voelkern): merken, was schon gebucht ist und
   welche ID der Rest hat - ein neuer Anlauf wuerde sonst alles doppelt buchen. */
const _fvTeile = {}; // je Standort {datum, ids:{volkId:eintragId}, fertig:Set}

async function renderFuetterungsvorschlag() {
  const veraltet = ansichtBeginnt();
  setHeader('Fütterungsvorschlag', true);
  /* Einstellungen ohne Ersatzwerte laden: Mit den Standard-Staffeln weiterzuarbeiten, wuerde
     beim naechsten Speichern die eigenen ueberschreiben. */
  const [apiaries, settingsObj] = await Promise.all([apiGet('./api/apiaries'), apiGet('./api/settings')]);
  if(veraltet()) return;
  const fmtKg = (n) => n.toFixed(1).replace('.',',');

  if(apiaries.length === 0){
    app.innerHTML = emptyState('Keine Standorte','Noch keine Standorte angelegt.');
    return;
  }

  const savedFvApiaryId = settingsObj.fvApiaryFilter || '';
  let currentApiaryId = apiaries.some(a => a.id === savedFvApiaryId) ? savedFvApiaryId : apiaries[0].id;
  const savedFvTier = settingsObj.fvTierFilter;
  let currentTier = (savedFvTier === '1:1 / 1:1,2' || savedFvTier === '2:3 oder Sirup') ? savedFvTier : '1:1 / 1:1,2';
  let all = [];
  let lastRows = [];
  let lastGesamt = 0;
  const tiersConfig = loadFuetterTiers(settingsObj);
  let tiersDirty = false;
  const saveTiers = () => api('POST','./api/settings',{fuetterTiers: JSON.stringify(tiersConfig)});
  const updateSaveTiersBtn = () => {
    const btn = document.getElementById('btn-save-tiers');
    if(btn) btn.style.display = tiersDirty ? '' : 'none';
  };

  const renderTierEditor = () => {
    const editEl = document.getElementById('fv-tier-editor');
    if(!editEl) return;
    const bands = tiersConfig[currentTier];
    editEl.innerHTML = bands.map((b,i) => {
      const isLast = i === bands.length-1;
      return `
        <div style="display:flex;align-items:center;gap:.35rem;font-size:.8rem;margin-bottom:.3rem">
          ${isLast ? `<span>darüber:</span>` : `
          <span>bis</span>
          <input class="inp fv-tier-input" type="text" inputmode="decimal" data-idx="${i}" data-field="max" value="${String(b.max).replace('.',',')}" style="width:52px;padding:.2rem .4rem">
          <span>kg:</span>`}
          <input class="inp fv-tier-input" type="text" inputmode="decimal" data-idx="${i}" data-field="liter" value="${String(b.liter).replace('.',',')}" style="width:48px;padding:.2rem .4rem">
          <span>L</span>
        </div>`;
    }).join('');
    editEl.querySelectorAll('.fv-tier-input').forEach(inp => {
      inp.onchange = () => {
        const idx = +inp.dataset.idx, field = inp.dataset.field;
        const val = parseDecimal(inp.value);
        if(isNaN(val)) return;
        tiersConfig[currentTier][idx][field] = val;
        tiersDirty = true;
        updateSaveTiersBtn();
        renderTable();
      };
    });
    updateSaveTiersBtn();
  };

  const renderTable = () => {
    const bodyEl = document.getElementById('fv-body');
    if(!bodyEl) return;
    let gesamt = 0;
    const rows = all.map(c => {
      const cur = parseFloat(c.currentWeight);
      const ziel = parseFloat(c.zielGewicht);
      const hasCur = !isNaN(cur), hasZiel = !isNaN(ziel);
      const fehlt = (hasCur && hasZiel) ? fehltKg(ziel, cur) : null;
      const liter = fehlt !== null ? fuetterLiterFor(fehlt, currentTier, tiersConfig) : null;
      if(liter !== null) gesamt += liter;
      const daysSince = c.currentWeightDate ? Math.floor((Date.now() - new Date(c.currentWeightDate+'T00:00:00').getTime()) / 86400000) : null;
      const stale = !hasCur || daysSince === null || daysSince > 5;
      return { c, cur, ziel, hasCur, hasZiel, fehlt, liter, daysSince, stale };
    });
    lastRows = rows;
    lastGesamt = gesamt;

    bodyEl.innerHTML = `
      <h2 class="section-h">Gesamtmengen</h2>
      <div class="card" style="margin-bottom:1rem;flex-direction:column;align-items:stretch;gap:.5rem">
        <div class="card-main" style="width:100%;display:flex;justify-content:space-between;align-items:center">
          <span>Für den gesamten Stand</span>
          <strong style="font-variant-numeric:tabular-nums">${gesamt.toFixed(1).replace('.',',')} L</strong>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="fv-open-sirupcalc">🧪 Zuckersirup berechnen</button>
      </div>
      <h2 class="section-h">Mengen pro Volk</h2>
      ${rows.length === 0 ? emptyState('Keine Völker','Keine Völker (ohne BK) an diesem Standort.') : `
      <div style="display:grid;grid-template-columns:1fr 52px 52px 60px 56px;gap:.5rem;padding:0 .8rem;font-size:.72rem;color:var(--ink-soft);margin-bottom:.25rem">
        <span></span><span style="text-align:right">Ist</span><span style="text-align:right">Ziel</span><span style="text-align:right">Fehlt</span><span style="text-align:right">Menge</span>
      </div>
      <ul class="card-list">
        ${rows.map(r => `
          <li class="card" data-id="${esc(r.c.id)}" data-apiary="${esc(r.c.apiaryId)}" style="display:grid;grid-template-columns:1fr 52px 52px 60px 56px;gap:.5rem;align-items:center;padding:.55rem .8rem;cursor:pointer${r.stale?';background:var(--warn-bg);border-color:var(--warn-line)':''}">
            <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600${r.stale?';color:var(--warn-ink)':''}">${r.stale?'⚠️ ':''}${esc(r.c.name)}${r.stale?`<div style="font-weight:400;font-size:.72rem;white-space:normal">${!r.hasCur?'kein Gewicht erfasst':(r.daysSince===null?'noch nie gewogen':'letztes Wiegen vor '+r.daysSince+' Tagen')}</div>`:''}</div>
            <div style="text-align:right;font-size:.85rem;color:var(--ink-soft);font-variant-numeric:tabular-nums">${r.hasCur ? fmtKg(r.cur) : '–'}</div>
            <div style="text-align:right;font-size:.85rem;color:var(--ink-soft);font-variant-numeric:tabular-nums">${r.hasZiel ? fmtKg(r.ziel) : '–'}</div>
            <div style="text-align:right;font-size:.85rem;font-variant-numeric:tabular-nums">${r.fehlt===null ? '–' : (r.fehlt>0 ? fmtKg(r.fehlt) : '✓')}</div>
            <div style="text-align:right;font-size:.85rem;font-weight:650;font-variant-numeric:tabular-nums">${r.liter !== null ? r.liter+' L' : '–'}</div>
          </li>`).join('')}
      </ul>`}`;
    bodyEl.querySelectorAll('li.card[data-id]').forEach(li => {
      li.onclick = () => go('colony', {
        colonyId: li.dataset.id, apiaryId: li.dataset.apiary,
        from: 'fuetterungsvorschlag', fromParams: {restoreScrollY: window.scrollY}
      });
    });
    const sirupBtn = document.getElementById('fv-open-sirupcalc');
    if(sirupBtn) sirupBtn.onclick = () => go('sirupcalc', {
      prefillTarget: gesamt, prefillRatio: currentTier==='2:3 oder Sirup' ? '3:2' : '1:1.2', from: 'fuetterungsvorschlag', fromParams: {restoreScrollY: window.scrollY}
    });
  };

  const loadApiary = async(apiaryId) => {
    currentApiaryId = apiaryId;
    /* alte Liste sofort weg, sonst bucht "Uebernehmen" bei langsamer Verbindung auf den vorigen Standort */
    all = []; renderTable();
    const colsData = await apiGet('./api/colonies?apiaryId=' + apiaryId);
    if(veraltet() || currentApiaryId !== apiaryId) return; // inzwischen anderer Standort/andere Seite
    all = colsData.filter(c => !isBkName(c.name));
    all.sort((a,b) => a.name.localeCompare(b.name, 'de', {numeric:true}));
    renderTable();
  };

  const updateTakeoverBtn = () => {
    const btn = document.getElementById('btn-fv-takeover');
    if(!btn) return;
    const remainingMs = fvCooldownUntil ? (new Date(fvCooldownUntil).getTime() - Date.now()) : 0;
    if(remainingMs > 0){
      btn.disabled = true;
      btn.textContent = `⏳ Gesperrt noch ${Math.ceil(remainingMs/60000)} Min.`;
    } else {
      btn.disabled = false;
      btn.textContent = '✅ Für alle Völker übernehmen';
      stopFvCooldownTimer();
    }
  };

  let fvCooldownUntil = settingsObj.fvTakeoverCooldownUntil || null;

  const openTakeoverModal = () => {
    const eligible = lastRows.filter(r => r.liter !== null && r.liter > 0);
    if(eligible.length === 0){ alert('Keine Völker mit einem Fütterungsvorschlag > 0 L vorhanden.'); return; }
    const typeOptions = FUETTER_TYPES_BY_GROUP[currentTier] || [];
    const datum = todayInput();
    const standort = currentApiaryId, offen = _fvTeile[standort]?.datum === datum ? _fvTeile[standort] : null;
    const vorhin = new Set(offen?.fertig || []);
    const eintragIds = Object.fromEntries(eligible.map(r => [r.c.id, (!vorhin.has(r.c.id) && offen?.ids[r.c.id]) || neueId()]));
    const teil = {datum, ids:{...(offen?.ids||{}), ...eintragIds}, fertig:new Set(vorhin)};
    openModal('Fütterungsvorschlag übernehmen', `
      <div style="background:var(--warn-bg);border:1px solid var(--warn-line);border-radius:8px;padding:.6rem .7rem;margin-bottom:.9rem">
        <label class="lbl" style="color:var(--warn-ink);font-weight:700;margin-bottom:.3rem">⚠️ Welche Fütterungsart wurde tatsächlich gemischt?</label>
        <select class="inp" id="fv-take-type">
          <option value="" selected disabled>– bitte auswählen –</option>
          ${typeOptions.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}
        </select>
      </div>
      <p class="muted">Wähle die Völker aus, für die ein Fütterungs-Eintrag angelegt werden soll. Menge kann angepasst werden.</p>
      <div class="check-list">
        ${eligible.map(r => `
          <div style="display:flex;align-items:center;gap:.5rem;padding:.35rem 0;border-bottom:1px solid var(--line)">
            <input type="checkbox" class="fv-take-check" data-colony="${esc(r.c.id)}" ${vorhin.has(r.c.id)?'':'checked'}>
            <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.c.name)}${vorhin.has(r.c.id)?' <span class="muted" style="font-size:.75rem">schon gebucht</span>':''}</span>
            <input type="text" inputmode="decimal" class="inp fv-take-amount" data-colony="${esc(r.c.id)}" value="${String(r.liter).replace('.',',')}" style="width:56px;padding:.2rem .4rem">
            <span>L</span>
          </div>`).join('')}
      </div>`,
      async(data, close) => {
        const reenable = () => { const b = document.getElementById('m-save'); if(b) b.disabled = false; };
        const chosenType = document.getElementById('fv-take-type')?.value || '';
        if(!chosenType){ alert('Bitte zuerst die tatsächlich gemischte Fütterungsart auswählen.'); reenable(); return; }
        const items = [...document.querySelectorAll('.fv-take-check:checked')].map(cb => {
          const amountInp = document.querySelector(`.fv-take-amount[data-colony="${cb.dataset.colony}"]`);
          const menge = parseDecimal(amountInp?.value || '');
          return { colonyId: cb.dataset.colony, menge };
        }).filter(it => !isNaN(it.menge) && it.menge > 0);
        if(items.length === 0){ alert('Keine Völker ausgewählt.'); reenable(); return; }
        const gesamtMenge = items.reduce((s,it) => s+it.menge, 0);
        if(!confirm(`Fütterungsart: ${chosenType}\nVölker: ${items.length}\nGesamtmenge: ${gesamtMenge.toFixed(1).replace('.',',')} L\n\nIst die Fütterungsart oben richtig ausgewählt? Fortfahren?`)) { reenable(); return; }
        if(!confirm(`Wirklich für ${items.length} Völker "${chosenType}" eintragen? Diese Aktion kann nicht rückgängig gemacht werden.`)) { reenable(); return; }
        let fertig = 0;
        const weg = [];
        _fvTeile[standort] = teil;
        for(const it of items){
          try { await api('POST','./api/entries',{
            neueId: eintragIds[it.colonyId], colonyId: it.colonyId, type:'Fütterung', date: datum, notes:'', food:'---', photos:[], obs:[],
            obs_extra: { fuetterType: chosenType, fuetterMenge: String(it.menge) },
            createdAt: new Date().toISOString()
          }); }
          catch(err){
            if(err.status===404){ weg.push(lastRows.find(r=>r.c.id===it.colonyId)?.c.name||'?'); continue; }
            throw new Error(`${err.message}\n\n${fertig} von ${items.length} Völkern sind gebucht. „Jetzt übernehmen“ nochmal antippen, um den Rest nachzuholen (nichts wird doppelt gebucht).`);
          }
          fertig++; teil.fertig.add(it.colonyId);
        }
        delete _fvTeile[standort];
        close();
        if(weg.length) alert(`${fertig} Einträge erstellt.`+volkWegText(weg));
        if(!fertig) return;
        fvCooldownUntil = new Date(Date.now() + 5*60*1000).toISOString();
        api('POST','./api/settings',{fvTakeoverCooldownUntil: fvCooldownUntil}).catch(()=>{});
        updateTakeoverBtn();
        stopFvCooldownTimer();
        _fvCooldownTimer = setInterval(() => { if(nav.view==='fuetterungsvorschlag') updateTakeoverBtn(); }, 15000);
        showToast(`✅ Übernahme durchgeführt: ${fertig} Einträge erstellt`, 5000);
      }, null, true);
    const saveBtn = document.getElementById('m-save');
    if(saveBtn) saveBtn.textContent = 'Jetzt übernehmen';
  };

  app.innerHTML = `
    <p class="muted" style="font-size:.8rem; margin:0 0 .8rem">Hier wird ein Vorschlag auf Basis der aktuell
    erfassten Gewichte erstellt. Wenn die Fütterung so durchgeführt wurde, kann man mit dem Button unten die
    Fütterung für alle Völker übernehmen. Anpassungen sind noch möglich.</p>
    <label class="lbl">Standort</label>
    <select class="inp" id="fv-apiary-select" style="margin-bottom:.8rem">
      ${apiaries.map(a => `<option value="${esc(a.id)}" ${a.id===currentApiaryId?'selected':''}>${esc(a.name)}</option>`).join('')}
    </select>
    <label class="lbl">Fütterungsart</label>
    <select class="inp" id="fv-tier-select" style="margin-bottom:.6rem">
      <option value="1:1 / 1:1,2" ${currentTier==='1:1 / 1:1,2'?'selected':''}>1:1 / 1:1,2</option>
      <option value="2:3 oder Sirup" ${currentTier==='2:3 oder Sirup'?'selected':''}>2:3 oder Sirup</option>
    </select>
    <div class="card" style="margin-bottom:.8rem">
      <div class="card-main" style="width:100%">
        <div class="muted" style="font-size:.72rem;margin-bottom:.4rem">Fehlendes Gewicht → Fütterung(L)</div>
        <div id="fv-tier-editor"></div>
        <button class="btn btn-primary btn-sm" id="btn-save-tiers" style="display:none;margin-top:.4rem">💾 Speichern</button>
      </div>
    </div>
    <div id="fv-body"></div>
    <div style="padding:1rem .8rem .5rem;display:flex;justify-content:flex-end">
      <button class="btn btn-ghost btn-sm" id="btn-print-fv">🖨 Drucken</button>
    </div>
    <div style="padding:.5rem .8rem 1rem">
      <button class="btn btn-primary block" id="btn-fv-takeover">✅ Für alle Völker übernehmen</button>
    </div>`;

  document.getElementById('fv-apiary-select').onchange = (ev) => {
    api('POST','./api/settings',{fvApiaryFilter: ev.target.value}).catch(()=>{});
    loadApiary(ev.target.value);
  };
  document.getElementById('fv-tier-select').onchange = (ev) => {
    currentTier = ev.target.value;
    api('POST','./api/settings',{fvTierFilter: currentTier}).catch(()=>{});
    renderTierEditor();
    renderTable();
  };
  document.getElementById('btn-save-tiers').onclick = async () => {
    await saveTiers();
    tiersDirty = false;
    updateSaveTiersBtn();
    showToast('✅ Bedingungen gespeichert');
  };
  document.getElementById('btn-print-fv').onclick = () => {
    const apiaryName = apiaries.find(a => a.id === currentApiaryId)?.name || '';
    printFuetterungsvorschlagList(apiaryName, currentTier, lastRows, lastGesamt, fmtKg);
  };
  document.getElementById('btn-fv-takeover').onclick = () => openTakeoverModal();

  renderTierEditor();
  await loadApiary(currentApiaryId);
  if(veraltet()) return;
  updateTakeoverBtn();
  if(fvCooldownUntil && new Date(fvCooldownUntil).getTime() > Date.now()){
    stopFvCooldownTimer();
    _fvCooldownTimer = setInterval(() => { if(nav.view==='fuetterungsvorschlag') updateTakeoverBtn(); }, 15000);
  }
}

function printFuetterungsvorschlagList(apiaryName, tierKey, rows, gesamt, fmtKg) {
  const dateStr = new Date().toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'});
  const rowsHtml = rows.map(r => `<tr>
      <td>${esc(r.c.name)}</td>
      <td>${r.hasCur ? fmtKg(r.cur) : '–'}</td>
      <td>${r.hasZiel ? fmtKg(r.ziel) : '–'}</td>
      <td>${r.fehlt===null ? '–' : (r.fehlt>0 ? fmtKg(r.fehlt) : '✓')}</td>
      <td>${r.liter !== null ? r.liter+' L' : '–'}</td>
    </tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Fütterungsvorschlag ${dateStr}</title>
    <style>
      body{font-family:Arial,sans-serif;margin:1.5cm;color:#000}
      h1{font-size:18px;margin:0 0 .2cm 0}
      .sub{font-size:11px;color:#555;margin-bottom:.5cm}
      table{width:100%;border-collapse:collapse;font-size:11px}
      th,td{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}
      th{background:#f0f0f0;font-weight:700}
      .gesamt{margin-top:.4cm;font-size:12px;font-weight:700}
    </style></head><body>
    <h1>Fütterungsvorschlag</h1>
    <div class="sub">Standort: ${esc(apiaryName)} · Fütterungsart: ${esc(tierKey)} · Stand: ${dateStr}</div>
    <table><thead><tr><th>Volk</th><th>Ist (kg)</th><th>Ziel (kg)</th><th>Fehlt (kg)</th><th>Menge</th></tr></thead>
    <tbody>${rowsHtml}</tbody></table>
    <div class="gesamt">Gesamt für den Stand: ${gesamt.toFixed(1).replace('.',',')} L</div>
    ${DRUCK_FUSS}
    </body></html>`;
  druckeSeite(html);
}

async function renderSirupCalc() {
  const veraltet = ansichtBeginnt();
  setHeader('Zuckersirup-Rechner', true);

  app.innerHTML = `
    <p class="muted" style="font-size:.8rem; margin:0 0 .8rem">Zuckersirup berechnen – wahlweise ausgehend von
    der gewünschten Sirupmenge oder von der vorhandenen Zuckermenge.</p>
    <label class="lbl">Mischungsverhältnis (Zucker : Wasser)</label>
    <select class="inp" id="sirup-ratio">
      ${Object.entries(SIRUP_RATIOS).map(([k,r])=>`<option value="${esc(k)}">${esc(r.label)}</option>`).join('')}
    </select>

    <h2 class="section-h">Zielmenge → Zucker + Wasser</h2>
    <p class="muted">Wie viel Sirup soll am Ende herauskommen?</p>
    <label class="lbl">Zielmenge Sirup (Liter)</label>
    <input class="inp" id="sirup-target-input" type="text" inputmode="decimal" placeholder="z. B. 35">
    <button class="btn btn-primary block" id="btn-calc-target" style="margin-top:.5rem">Berechnen</button>
    <div class="card" id="sirup-target-result" style="margin-top:.6rem;display:none"></div>

    <h2 class="section-h">Zucker-Menge → Wasser + Ergebnis</h2>
    <p class="muted">Wie viel Zucker hast du (z. B. abgewogen)?</p>
    <label class="lbl">Zucker (kg)</label>
    <input class="inp" id="sirup-sugar-input" type="text" inputmode="decimal" placeholder="z. B. 5">
    <button class="btn btn-primary block" id="btn-calc-sugar" style="margin-top:.5rem">Berechnen</button>
    <div class="card" id="sirup-sugar-result" style="margin-top:.6rem;display:none"></div>

    <h2 class="section-h">Verlauf (letzte 20)</h2>
    <ul class="card-list" id="sirup-history"></ul>`;

  const ratioSelect = document.getElementById('sirup-ratio');

  const saveCalc = async(mode, inputValue, r) => {
    await api('POST','./api/sirup_calc',{
      date: todayInput(), ratio: ratioSelect.value, mode,
      inputValue: String(inputValue), sugar: fmtNum(r.sugar), water: fmtNum(r.water), result: fmtNum(r.result),
      createdAt: new Date().toISOString()
    });
    await loadHistory();
  };

  document.getElementById('btn-calc-target').onclick = async() => {
    const val = parseDecimal(document.getElementById('sirup-target-input').value);
    if(isNaN(val) || val<=0) return alert('Bitte eine gültige Zielmenge eingeben.');
    const r = sirupFromTarget(ratioSelect.value, val);
    const out = document.getElementById('sirup-target-result');
    out.style.display='';
    out.innerHTML = `<div class="card-main" style="width:100%">
      <div><strong>${fmtNum(r.sugar)} kg</strong> Zucker + <strong>${fmtNum(r.water)} L</strong> Wasser</div>
      <div class="muted">ergibt ca. ${fmtNum(r.result)} L Sirup</div>
    </div>`;
    await saveCalc('target', val, r);
  };

  document.getElementById('btn-calc-sugar').onclick = async() => {
    const val = parseDecimal(document.getElementById('sirup-sugar-input').value);
    if(isNaN(val) || val<=0) return alert('Bitte eine gültige Zucker-Menge eingeben.');
    const r = sirupFromSugar(ratioSelect.value, val);
    const out = document.getElementById('sirup-sugar-result');
    out.style.display='';
    out.innerHTML = `<div class="card-main" style="width:100%">
      <div>+ <strong>${fmtNum(r.water)} L</strong> Wasser</div>
      <div class="muted">ergibt ca. ${fmtNum(r.result)} L Sirup</div>
    </div>`;
    await saveCalc('sugar', val, r);
  };

  const loadHistory = async() => {
    const list = await apiGet('./api/sirup_calc').catch(()=>[]);
    const histEl = document.getElementById('sirup-history');
    if(veraltet() || !histEl) return;
    histEl.innerHTML = list.length===0 ? '<li class="card muted" style="justify-content:center">Noch keine Berechnungen</li>' : list.map(h=>{
      const ratioLabel = SIRUP_RATIOS[h.ratio]?.label || h.ratio;
      const desc = h.mode==='target'
        ? `Ziel ${esc(mitKomma(h.inputValue))} L → ${esc(mitKomma(h.sugar))} kg Zucker + ${esc(mitKomma(h.water))} L Wasser`
        : `${esc(mitKomma(h.inputValue))} kg Zucker → ${esc(mitKomma(h.water))} L Wasser = ${esc(mitKomma(h.result))} L Sirup`;
      return `<li class="card">
        <div class="card-main">
          <div class="card-title">${fmtDate(h.date)} · ${esc(ratioLabel)}</div>
          <div class="card-sub">${desc}</div>
        </div>
        <button class="btn btn-ghost btn-sm sirup-del" data-id="${esc(h.id)}" title="Löschen">✕</button>
      </li>`;
    }).join('');
    histEl.querySelectorAll('.sirup-del').forEach(b=>b.onclick=async()=>{
      await api('DELETE','./api/sirup_calc/'+b.dataset.id);
      loadHistory();
    });
  };
  /* Vorbelegung, wenn von einer anderen Seite mit einer Gesamtmenge verlinkt wurde
     (z. B. Fütterungsvorschlag "Gesamtmengen") - direkt mit ausrechnen, nicht nur eintragen. */
  if(nav.prefillTarget){
    document.getElementById('sirup-target-input').value = fmtNum(nav.prefillTarget);
    if(SIRUP_RATIOS[nav.prefillRatio]) ratioSelect.value = nav.prefillRatio;
    nav.prefillTarget = nav.prefillRatio = undefined;
    document.getElementById('btn-calc-target').click();
  }
  await loadHistory();
}

/* Langes Antippen (1 s) eines Volk-Eintrags in einer Arbeitsliste (Gewicht, Varroa)
   springt zur Volk-Seite; der Zurueck-Pfeil dort fuehrt an die alte Scroll-Position der
   Liste zurueck. Ein kurzer Tap loest weiterhin die Erfassung aus. Rueckgabe ist eine
   Pruef-Funktion fuer den onclick-Handler: liefert true, wenn der Tap ein Long-Press war
   und der Klick deshalb ignoriert werden soll. */
function attachColonyLongPress(li, resolveColony, fromView){
  let pressTimer = null;
  let longPressed = false;
  let activePointerId = null;

  const startPress = (e) => {
    longPressed = false;
    activePointerId = e.pointerId;
    pressTimer = setTimeout(() => {
      longPressed = true;
      /* Implizite Pointer-Capture explizit freigeben, BEVOR das Element aus dem DOM verschwindet –
         sonst bleibt der Browser (v.a. Android/iOS) in einem "Finger hängt noch am alten Element"-
         Zustand, der erst durch einen zweiten, ins Leere gehenden Tap aufgelöst wird. */
      try{ if(activePointerId!=null && li.hasPointerCapture?.(activePointerId)) li.releasePointerCapture(activePointerId); }catch(_){}
      const colony = resolveColony();
      if(colony) go('colony', { colonyId: colony.id, apiaryId: colony.apiaryId, from: fromView, fromParams: {restoreScrollY: window.scrollY} });
    }, 1000);
  };
  const cancelPress = () => {
    if(pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
  };

  li.addEventListener('pointerdown', startPress);
  li.addEventListener('pointerup', cancelPress);
  li.addEventListener('pointerleave', cancelPress);
  li.addEventListener('pointercancel', cancelPress);
  li.addEventListener('contextmenu', (e) => e.preventDefault());

  return () => { if(longPressed){ longPressed = false; return true; } return false; };
}

/* ---------- Gewicht ---------- */

async function renderLastEntries() {
  const veraltet = ansichtBeginnt();
  setHeader('Verlauf', true);
  const items = await apiGet('./api/entries/latest?limit='+(window._lastEntriesLimit||90));
  if(veraltet()) return;

  app.innerHTML = `
    ${items.length === 0 ? emptyState('Keine Einträge','Es wurden noch keine Stockkarten-Einträge erfasst.') : `
    <div class="toolbar" style="justify-content:space-between;align-items:center">
      <span class="muted">${items.length} Einträge · neuester zuerst</span>
    </div>
    <ul class="timeline">
      ${items.map((it) => {
        const extra = it.obs_extra || {};
        return `<li class="entry" data-open="${esc(it.colonyId)}" data-apiary="${esc(it.apiaryId||'')}" style="cursor:pointer">
          <div class="entry-date">${fmtDate(it.date)}</div>
          <div class="entry-body">
            <div class="entry-type"><strong>${esc(it.colonyName)}</strong> · ${esc(it.apiaryName||'–')} · ${esc(it.type||'')}</div>
            ${obsChipsHTML(it.obs,extra)}
            ${it.temper&&it.temper!=='---'?`<span class="obs-chip">Sanftmut: ${esc(it.temper)}</span>`:''}
            ${it.strength&&it.strength!=='---'?`<span class="obs-chip">Volksstärke: ${esc(it.strength)}</span>`:''}
            ${it.food&&it.food!=='---'?`<span class="obs-chip">Futter: ${esc(it.food)}</span>`:''}
            ${it.demareeAction?`<div class="entry-badge entry-badge-demaree">Demaree Stufe ${esc(it.demareeAction)}</div>`:''}
            ${it.oxalBlockAction?`<div class="entry-badge entry-badge-oxblock">${OXAL_BLOCK_ICON} Block Stufe ${esc(it.oxalBlockAction)}</div>`:''}
            ${varroaCountBadgeHTML(it)}
            ${it.entryHrNr?`<div class="entry-badge entry-badge-hr">🍯 HR ${esc(it.entryHrNr)}</div>`:''}
            ${it.notes?`<div class="entry-notes">${esc(it.notes)}</div>`:''}
            <div class="photos">${(it.photos||[]).map((p)=>`
              <figure class="photo-fig">
                <img class="thumb" loading="lazy" src="${photoURL(p.id)}" data-full="${photoURL(p.id)}" data-cap="${esc(p.caption||'')}">
                ${p.caption?`<figcaption>${esc(p.caption)}</figcaption>`:''}
              </figure>`).join('')}</div>
          </div>
        </li>`;
      }).join('')}
    </ul>`}`;

  app.querySelectorAll('.thumb').forEach((im)=>im.onclick=(ev)=>{ ev.stopPropagation(); openLightbox(im.dataset.full,im.dataset.cap); });
  app.querySelectorAll('[data-open]').forEach(el => {
    el.onclick = (ev) => {
      if (ev.target.closest('.thumb')) return;
      go('colony', { colonyId: el.dataset.open, apiaryId: el.dataset.apiary, from: 'lastentries', fromParams: {restoreScrollY: window.scrollY} });
    };
  });
}

async function renderVarroaCount() {
  const veraltet = ansichtBeginnt();
  setHeader('Varroa Zählung', true);
  const [apiaries, settings] = await Promise.all([apiGet('./api/apiaries'), apiGet('./api/settings')]);
  if(veraltet()) return;
  const autoNext = settings.varroaAutoNext === 'true';

  if(apiaries.length === 0){
    app.innerHTML = emptyState('Keine Standorte','Noch keine Standorte angelegt.');
    return;
  }

  const savedVarroaApiaryId = settings.varroaApiaryFilter || '';
  let currentApiaryId = apiaries.some(a => a.id === savedVarroaApiaryId) ? savedVarroaApiaryId : apiaries[0].id;
  let all = [];
  let lastCountMap = {}, zaehlungenFehlen = false, listenHinweis = '';
  /* Nur sinnvoll, wenn ueberhaupt automatisch weitergesprungen wird - der Haken wird
     deshalb gar nicht angezeigt, solange autoNext aus ist. */
  let editBackwards = false;

  const cardSub = (c) => {
    const last = lastCountMap[c.id];
    return last?`letzte Zählung: ${esc(last.varroaCount)} Milben (${fmtDate(last.date)})${last.varroaAnts?' · 🐜 Ameisen':''}`:(zaehlungenFehlen?'letzte Zählung nicht ladbar':'noch keine Zählung');
  };

  const renderList = () => {
    const listEl = document.getElementById('varroa-list');
    if(!listEl) return;
    listEl.innerHTML = all.length === 0
      ? `<p class="muted" style="padding:.6rem 0">${esc(listenHinweis||'Keine Völker an diesem Standort.')}</p>`
      : all.map(c => `
        <li class="card" data-colony="${esc(c.id)}" style="cursor:pointer;touch-action:manipulation;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none">
          <div class="card-main">
            <div class="card-title">${esc(c.name)}</div>
            <div class="card-sub" id="varroa-sub-${esc(c.id)}">${cardSub(c)}</div>
          </div>
          <img src="./icons/varroa.png" alt="" style="width:20px;height:20px;object-fit:contain">
        </li>`).join('');
    listEl.querySelectorAll('[data-colony]').forEach(el => {
      const wasLongPress = attachColonyLongPress(el, () => all.find(c=>c.id===el.dataset.colony), 'varroacount');
      el.onclick = () => {
        if(wasLongPress()) return;
        openForColony(all.findIndex(c=>c.id===el.dataset.colony));
      };
    });
    const countEl = document.getElementById('varroa-count-label');
    if(countEl) countEl.textContent = `${all.length} Völker`;
  };

  const loadApiary = async(apiaryId) => {
    currentApiaryId = apiaryId;
    /* alte Liste sofort weg, sonst landet die Zaehlung bei langsamer Verbindung beim gleichnamigen
       Volk des vorigen Standorts */
    all = []; listenHinweis = 'Lädt …'; renderList();
    const zaehlungen = apiGet('./api/entries/varroa').catch(()=>null);
    let colsData;
    try { colsData = await apiGet('./api/colonies?apiaryId=' + apiaryId); }
    catch(err) {
      if(!veraltet() && currentApiaryId === apiaryId){ listenHinweis = 'Völker nicht ladbar – bitte Standort nochmal wählen. ('+err.message+')'; renderList(); }
      return;
    }
    const varroaEntries = await zaehlungen;
    if(veraltet() || currentApiaryId !== apiaryId) return; // inzwischen anderer Standort/andere Seite
    all = colsData.filter(c => !isBkName(c.name));
    all.sort((a,b) => a.name.localeCompare(b.name, 'de', {numeric:true}));
    listenHinweis = ''; zaehlungenFehlen = !varroaEntries;
    lastCountMap = {};
    (varroaEntries||[]).forEach(v => { if(!lastCountMap[v.colonyId]) lastCountMap[v.colonyId] = v; });

    renderList();
  };

  const openForColony = (idx) => {
    if(idx < 0 || idx >= all.length) return;
    const c = all[idx];
    const infoText = document.getElementById('varroa-infotext')?.value || '';
    let varroaAuto = null; // automatische Zaehlung per Windelfoto (varroaAutoCount)
    openModal(`Varroa Zählung – ${c.name}`, `
      <div class="photo-row" style="margin-top:0">
        <label class="btn btn-photo">📷 Windel fotografieren<input type="file" accept="image/*" capture="environment" class="varroa-auto-input" hidden></label>
        <label class="btn btn-photo btn-sm photo-btn-hd">🖼 Galerie<input type="file" accept="image/*" class="varroa-auto-input" hidden></label>
      </div>
      <div id="varroa-auto" class="varroa-auto" hidden></div>
      <label class="lbl">Anzahl gezählter Varroen</label>
      <input class="inp" name="varroaCount" type="number" min="0" inputmode="numeric" autofocus>
      <button type="button" class="obs-btn" id="btn-ants" style="margin-top:.7rem">🐜 Ameisen gesehen</button>
    `, async(data, close, neu) => {
      if(data.varroaCount==='' && !confirm('Keine Zahl eingegeben – als 0 Milben speichern?')) return;
      let antsVal = false;
      const antsBtn = document.getElementById('btn-ants');
      if(antsBtn) antsVal = antsBtn.classList.contains('on');
      const fotos = varroaAuto ? await varroaAutoUpload(varroaAuto) : [];
      await api('POST','./api/entries',{
        neueId: neu, colonyId: c.id, date: todayInput(), type: 'Varroa-Zählung',
        notes: infoText, varroaCount: data.varroaCount || '0', varroaAnts: antsVal, photos: fotos,
        createdAt: new Date().toISOString()
      });
      if(varroaAuto?.markUrl) URL.revokeObjectURL(varroaAuto.markUrl);
      close();
      const sub = document.getElementById('varroa-sub-'+c.id);
      lastCountMap[c.id] = { varroaCount: data.varroaCount||'0', date: todayInput(), varroaAnts: antsVal };
      if(sub) sub.innerHTML = cardSub(c);
      if(autoNext && !veraltet()) openForColony(editBackwards ? idx-1 : idx+1);
    });
    const antsBtn = document.getElementById('btn-ants');
    if(antsBtn) antsBtn.onclick = () => antsBtn.classList.toggle('on');
    const autoEl = document.getElementById('varroa-auto');
    document.querySelectorAll('.varroa-auto-input').forEach(inp => inp.onchange = async() => {
      const file = inp.files[0];
      inp.value = '';
      if(!file) return;
      const auto = await varroaAutoCount(file, autoEl, document.querySelector('input[name="varroaCount"]'),
        settings.varroaFotoSpeichern !== 'false', varroaAuto, () => { varroaAuto = null; });
      if(auto !== undefined) varroaAuto = auto;
    });
    document.querySelector('input[name="varroaCount"]')?.focus();
  };

  app.innerHTML = `
    <p class="muted" style="font-size:.8rem; margin:0 0 .8rem">Ein Volk antippen, um eine neue Varroa-Zählung
    dafür zu erfassen.</p>
    <div class="toolbar" style="justify-content:space-between;align-items:center">
      <span class="muted" id="varroa-count-label">Völker</span>
      <button class="btn btn-ghost btn-sm" id="open-varroahistory">📋 Alle Zählungen</button>
    </div>
    <label class="lbl">Standort</label>
    <select class="inp" id="varroa-apiary-select">
      ${apiaries.map(a => `<option value="${esc(a.id)}" ${a.id===currentApiaryId?'selected':''}>${esc(a.name)}</option>`).join('')}
    </select>
    <label class="lbl" style="margin-top:.6rem">Info-Text (wird bei jeder Zählung übernommen)</label>
    <textarea class="inp" id="varroa-infotext" rows="2" placeholder="z.B. Windel eingelegt am ..., Auswertung nach 3 Tagen"></textarea>
    ${autoNext ? `
    <label class="check-item" style="margin-top:.6rem">
      <input type="checkbox" id="varroa-rueckwaerts-toggle">
      <span>Völker rückwärts bearbeiten</span>
    </label>` : ''}
    <ul class="card-list" id="varroa-list" style="margin-top:.8rem"></ul>`;

  $('#open-varroahistory').onclick = () => go('varroahistory', {from:'varroacount', fromParams:{restoreScrollY: window.scrollY}});
  document.getElementById('varroa-apiary-select').onchange = (ev) => {
    api('POST','./api/settings',{varroaApiaryFilter: ev.target.value}).catch(()=>{});
    loadApiary(ev.target.value);
  };
  const varroaRueckwaerts = document.getElementById('varroa-rueckwaerts-toggle');
  if(varroaRueckwaerts) varroaRueckwaerts.onchange = (ev) => { editBackwards = ev.target.checked; };

  await loadApiary(currentApiaryId);
}

async function renderVarroaHistory() {
  const veraltet = ansichtBeginnt();
  setHeader('Alle Varroa-Zählungen', true);
  let items = await apiGet('./api/entries/varroa');
  if(veraltet()) return;
  items = items.filter(it => !isBkName(it.colonyName));
  items.sort((a,b) => {
    const byName = a.colonyName.localeCompare(b.colonyName, 'de', {numeric:true});
    if(byName !== 0) return byName;
    return b.date.localeCompare(a.date);
  });

  if(items.length === 0){
    app.innerHTML = emptyState('Keine Zählungen','Es wurden noch keine Varroa-Zählungen erfasst.');
    return;
  }

  app.innerHTML = `
    <div class="toolbar" style="justify-content:space-between;align-items:center">
      <span class="muted">${items.length} Zählungen · nach Volk sortiert</span>
      <button class="btn btn-ghost btn-sm" id="print-varroa">🖨 Drucken</button>
    </div>
    <div class="table-wrap">
      <table class="data-table data-table-compact">
        <thead><tr>
          <th>Volk</th><th>Datum</th><th>Standort</th><th>Anzahl</th><th>Ameisen</th><th>Info</th><th></th>
        </tr></thead>
        <tbody>
          ${items.map(it => `
            <tr data-open="${esc(it.colonyId)}" data-apiary="${esc(it.apiaryId||'')}" style="cursor:pointer">
              <td>${esc(it.colonyName)}</td>
              <td>${fmtDate(it.date)}</td>
              <td>${esc(it.apiaryName||'–')}</td>
              <td>${esc(it.varroaCount)}</td>
              <td>${it.varroaAnts?'🐜 Ja':'–'}</td>
              <td class="ellipsis" title="${esc(it.notes||'')}">${esc(it.notes||'')}</td>
              <td><button class="btn btn-ghost btn-sm" data-edit="${esc(it.id)}" title="Bearbeiten">✎</button></td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;

  $('#print-varroa').onclick = () => printVarroaList(items);

  app.querySelectorAll('tr[data-open]').forEach(el => {
    el.onclick = (ev) => {
      if(ev.target.closest('[data-edit]')) return;
      go('colony', { colonyId: el.dataset.open, apiaryId: el.dataset.apiary, from: 'varroahistory', fromParams: {restoreScrollY: window.scrollY} });
    };
  });

  app.querySelectorAll('[data-edit]').forEach(btn => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      const it = items.find(x => x.id === btn.dataset.edit);
      if(it) openVarroaEditModal(it);
    };
  });
}

/* Steht im Eintrag mehr als Milbenzahl, Notiz und Fotos? 0, leer und '---' zaehlen nicht. */
function eintragHatWeiteres(e) {
  const belegt = (w)=>Array.isArray(w) ? w.length>0 : !!w && w!=='0' && w!=='---';
  return [e.obs, e.temper, e.strength, e.food, e.demareeAction, e.oxalBlockAction, e.entryHrNr,
    ...Object.values(requeueEntryExtra(e))].some(belegt);
}
function openVarroaEditModal(it) {
  /* Haengt am Eintrag mehr (Block, Demaree, Kaefigung, Gewicht ...), steht sein Datum auch am Volk.
     Datum und Loeschen gehoeren dann in die Stockkarte, die das Volk mit anpasst. */
  const amVolk = !!(it.oxalBlockAction || it.demareeAction || it.entryHrNr || requeueEntryExtra(it).gewicht
    || (it.obs||[]).some(o=>['weiselprobe','kaefigung','koeniginFrei'].includes(o)));
  const vorher = kopie(it);
  openModal(`Zählung bearbeiten – ${it.colonyName}`, `
    <label class="lbl">Datum</label>
    <input class="inp" name="date" type="date" value="${esc(it.date)}" ${amVolk?'disabled':''}>
    ${amVolk?'<p class="muted" style="font-size:.8rem;margin:.2rem 0 0">Der Eintrag enthält noch mehr – Datum bitte in der Stockkarte ändern.</p>':''}
    <label class="lbl" style="margin-top:.6rem">Anzahl gezählter Varroen</label>
    <input class="inp" name="varroaCount" type="number" min="0" value="${esc(it.varroaCount)}">
    <button type="button" class="obs-btn ${it.varroaAnts?'on':''}" id="btn-ants-edit" style="margin-top:.7rem">🐜 Ameisen gesehen</button>
    <label class="lbl" style="margin-top:.6rem">Info-Text</label>
    <textarea class="inp" name="notes" rows="2">${esc(it.notes||'')}</textarea>
  `, async(data, close) => {
    if(data.varroaCount==='' && !confirm('Keine Zahl eingegeben – als 0 Milben speichern?')) return;
    const antsBtn = document.getElementById('btn-ants-edit');
    const antsVal = antsBtn ? antsBtn.classList.contains('on') : false;
    await putEintrag(vorher, {
      ...it,
      date: data.date || it.date, notes: data.notes,
      varroaCount: data.varroaCount || '0', varroaAnts: antsVal
    });
    close();
    if(nav.view==='varroahistory') renderVarroaHistory();
  }, async(close) => {
    /* Milbenzahl in einer Durchsicht o. ae.: nur die Zahl entfernen. Frueher verschwand der
       ganze Stockkarten-Eintrag samt Notizen und Fotos. */
    if(it.type!=='Varroa-Zählung' || amVolk || eintragHatWeiteres(it)){
      if(!confirm(`Milbenzahl aus dem Eintrag „${it.type||'ohne Art'}“ vom ${fmtDate(it.date)} entfernen? Der Eintrag selbst und seine Fotos bleiben erhalten.`)) return;
      await putEintrag(vorher, {...it, varroaCount:'', varroaAnts:0});
    } else {
      const fotos=(it.photos||[]).length;
      if(!confirm(`Diese Zählung wirklich löschen?${fotos?` ${fotos===1?'Das Foto wird':`Die ${fotos} Fotos werden`} mitgelöscht.`:''}`)) return;
      await api('DELETE','./api/entries/'+it.id);
    }
    close();
    if(nav.view==='varroahistory') renderVarroaHistory();
  });
  const antsBtn = document.getElementById('btn-ants-edit');
  if(antsBtn) antsBtn.onclick = () => antsBtn.classList.toggle('on');
}

function printVarroaList(items) {
  const dateStr = new Date().toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'});
  const rowsHtml = items.map(it => `<tr>
    <td>${esc(it.colonyName)}</td>
    <td>${fmtDate(it.date)}</td>
    <td>${esc(it.apiaryName||'')}</td>
    <td>${esc(it.varroaCount)}</td>
    <td>${it.varroaAnts?'Ja':'–'}</td>
    <td>${esc(it.notes||'')}</td>
  </tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Varroa-Zählungen ${dateStr}</title>
    <style>
      body{font-family:Arial,sans-serif;margin:1.5cm;color:#000}
      h1{font-size:18px;margin:0 0 .2cm 0}
      .sub{font-size:11px;color:#555;margin-bottom:.5cm}
      table{width:100%;border-collapse:collapse;font-size:11px}
      th,td{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}
      th{background:#f0f0f0;font-weight:700}
      tr:nth-child(even){background:#f9f9f9}
    </style></head><body>
    <h1>Varroa-Zählungen</h1>
    <div class="sub">${items.length} Zählungen · Stand ${dateStr}</div>
    <table><thead><tr><th>Volk</th><th>Datum</th><th>Standort</th><th>Anzahl</th><th>Ameisen</th><th>Info</th></tr></thead>
    <tbody>${rowsHtml}</tbody></table>
    ${DRUCK_FUSS}
    </body></html>`;
  druckeSeite(html);
}

async function renderGewicht() {
  const veraltet = ansichtBeginnt();
  setHeader('Gewicht', true);
  /* Einmaliger Hinweis beim allerersten Besuch dieser Seite - erklaert den
     40-kg-Standard fuer neue Voelker und wo man ihn aendern kann. */
  try{
    if(!localStorage.getItem('imkerei-seen-gewicht-hint')){
      showToast('💡 Neue Völker bekommen automatisch ein Ziel-Gewicht von 40 kg zugewiesen.<div style="margin-top:.3rem;font-size:.8rem;font-weight:400;opacity:.85">Ändern kannst du das unter Einstellungen → Gewicht.</div><div style="margin-top:.3rem;font-size:.72rem;font-weight:400;opacity:.7">(Zum Schließen antippen)</div>', 0, true);
      localStorage.setItem('imkerei-seen-gewicht-hint', '1');
    }
  }catch(_){}
  const fmtKg = (n) => n.toFixed(1).replace('.',',');
  const [apiaries, voelker, gewichtSettings, beuten] = await Promise.all([
    apiGet('./api/apiaries'), ladeAlleVoelker(), apiGet('./api/settings'), apiGet('./api/beuten').catch(()=>({voelker:[]}))]);
  if(veraltet()) return;
  // BK-Standorte ausschließen
  const fullList = voelker.filter(c => !isBkName(c._apiaryName));

  const savedApiaryId = gewichtSettings.gewichtApiaryFilter || '';
  let currentApiaryId = apiaries.some(a => a.id === savedApiaryId) ? savedApiaryId : '';
  const rundgangTage = parseInt(gewichtSettings.gewichtRundgangTage) || 4;
  let onlyUnweighedMode = false;
  let editBackwards = false;
  let all = [];
  const applyFilter = () => {
    all = currentApiaryId ? fullList.filter(c => c.apiaryId === currentApiaryId) : fullList.slice();
    all.sort((a,b) => a.name.localeCompare(b.name, 'de', {numeric:true}));
  };
  applyFilter();

  /* War das Volk innerhalb der Rundgang-Tage-Schwelle (Einstellungen) schon dran? */
  const recentlyWeighed = (c) => {
    if(!c.currentWeightDate) return false;
    const diffDays = (new Date(todayInput()) - new Date(c.currentWeightDate)) / 86400000;
    return diffDays <= rundgangTage;
  };
  /* Naechster Index zum Weiterspringen - im Rundgang-Modus wird ueber bereits
     kuerzlich gewogene Voelker hinweg zum naechsten noch offenen gesprungen. */
  const findNextIndex = (fromIdx) => {
    if(!onlyUnweighedMode) return fromIdx+1;
    for(let i=fromIdx+1;i<all.length;i++){ if(!recentlyWeighed(all[i])) return i; }
    return all.length;
  };
  /* Spiegelbild von findNextIndex() fuer den Rueckwaerts-Modus. */
  const findPrevIndex = (fromIdx) => {
    if(!onlyUnweighedMode) return fromIdx-1;
    for(let i=fromIdx-1;i>=0;i--){ if(!recentlyWeighed(all[i])) return i; }
    return -1;
  };
  /* Richtung, in die nach dem Speichern und ueber den Sprung-Button weitergegangen wird. */
  const findStepIndex = (fromIdx) => editBackwards ? findPrevIndex(fromIdx) : findNextIndex(fromIdx);

  app.innerHTML = `
    <p class="muted" style="font-size:.8rem; margin:0 0 .8rem">Hier kannst du alle Gewichte erfassen –
    einfach oben das erste Volk antippen und dann der Reihe nach alle Völker durchgehen.</p>
    <label class="lbl">Standort</label>
    <select class="inp" id="gewicht-apiary-select" style="margin-bottom:.8rem">
      <option value="" ${currentApiaryId===''?'selected':''}>Alle Standorte</option>
      ${apiaries.map(a => `<option value="${esc(a.id)}" ${a.id===currentApiaryId?'selected':''}>${esc(a.name)}</option>`).join('')}
    </select>
    <label class="check-item">
      <input type="checkbox" id="gewicht-rundgang-toggle">
      <span>Nicht gewogen (${rundgangTage} Tage)</span>
    </label>
    <label class="check-item" style="margin-bottom:.8rem">
      <input type="checkbox" id="gewicht-rueckwaerts-toggle">
      <span>Völker rückwärts bearbeiten</span>
    </label>
    <div id="gewicht-body"></div>
    <div style="padding:1rem .8rem .5rem;display:flex;flex-direction:column;gap:.5rem">
      <button class="btn btn-primary" id="btn-set-ziel">🎯 Ziel-Gewicht setzen</button>
      <button class="btn btn-ghost" id="btn-beuten">📦 Beuten &amp; Gewichte</button>
      <button class="btn btn-ghost btn-sm" id="btn-print-gewicht" style="align-self:flex-end">🖨 Drucken</button>
    </div>`;

  const bodyEl = document.getElementById('gewicht-body');
  /* Futter = gewogenes Gewicht minus Leergewicht, nur wo es ein Leergewicht gibt */
  let futter = new Map(beuten.voelker.map(v=>[v.id, vorratText(v)]));
  const futterNeu = () => apiGet('./api/beuten').then(b=>{ futter = new Map(b.voelker.map(v=>[v.id, vorratText(v)])); if(bodyEl.isConnected) renderList(); }).catch(()=>{});
  const renderList = () => {
    bodyEl.innerHTML = all.length === 0 ? emptyState('Keine Völker','Keine Völker (ohne BK) vorhanden.') : `
      <div style="display:grid;grid-template-columns:1fr 52px 52px 60px;gap:.5rem;padding:0 .8rem;font-size:.72rem;color:var(--ink-soft);margin-bottom:.25rem">
        <span></span><span style="text-align:right">Ist</span><span style="text-align:right">Ziel</span><span style="text-align:right">Fehlt</span>
      </div>
      <ul class="card-list gewicht-list">
        ${all.map(c => {
          const cur = parseFloat(c.currentWeight);
          const ziel = parseFloat(c.zielGewicht);
          const hasCur = !isNaN(cur);
          const hasZiel = !isNaN(ziel);
          const fehlt = (hasCur && hasZiel) ? fehltKg(ziel, cur) : null;
          const fehltText = fehlt === null ? '–' : (fehlt > 0 ? fmtKg(fehlt) : '✓');
          const fehltColor = fehlt === null ? 'var(--ink-soft)' : (fehlt > 0 ? 'var(--ink)' : 'var(--ok,#2f9e44)');
          const needsWeighing = onlyUnweighedMode && !recentlyWeighed(c);
          return `
            <li class="card gewicht-item${needsWeighing?' gewicht-item-open':''}" data-id="${esc(c.id)}" data-apiary="${esc(c.apiaryId)}"
                style="display:grid;grid-template-columns:1fr 52px 52px 60px;gap:.5rem;align-items:center;padding:.55rem .8rem;touch-action:manipulation;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none">
              <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600">${esc(c.name)}${futter.get(c.id)?`<div class="muted small" style="font-weight:400;white-space:normal">Futter ${futter.get(c.id)}</div>`:''}</div>
              <div style="text-align:right;font-size:.85rem;color:var(--ink-soft);font-variant-numeric:tabular-nums;line-height:1.2">${hasCur ? fmtKg(cur) : '–'}${c.currentWeightDate ? `<div style="font-size:.62rem;opacity:.75">${fmtDateShort(c.currentWeightDate)}</div>` : ''}</div>
              <div style="text-align:right;font-size:.85rem;color:var(--ink-soft);font-variant-numeric:tabular-nums">${hasZiel ? fmtKg(ziel) : '–'}</div>
              <div style="text-align:right;font-size:.85rem;font-weight:650;color:${fehltColor};font-variant-numeric:tabular-nums">${fehltText}</div>
            </li>`;
        }).join('')}
      </ul>`;

    bodyEl.querySelectorAll('.gewicht-item').forEach(li => {
      const wasLongPress = attachColonyLongPress(li, () => all.find(c => c.id === li.dataset.id), 'gewicht');
      li.onclick = () => {
        if(wasLongPress()) return;
        const idx = all.findIndex(c => c.id === li.dataset.id);
        if(idx>=0) openWeightModal(idx);
      };
    });
  };

  /* Eigenes (nicht auf openModal() basierendes) Modal fuer die Gewichtserfassung:
     kein X, Fenster oben statt als Bottom-Sheet ausgerichtet, Abbrechen/Zurueck/
     Weiterspringen unten. Ein einziger Button rechts neben Teilgewicht 2 fuehrt durch
     die Eingabe: erst "Weiter" (springt auf Teilgewicht 2), dann "Speichern".
     Beim Volkswechsel wird das Modal absichtlich NICHT neu aufgebaut, sondern nur neu
     befuellt (loadColony) - so behaelt Teilgewicht 1 durchgehend den Fokus und die
     Handy-Tastatur bleibt offen. Ein focus() nach einem await ignorieren mobile Browser,
     weil es dann ausserhalb der Tap-Geste liegt. */
  const openWeightModal = (startIdx) => {
    if(startIdx<0 || startIdx>=all.length) return;
    let idx = startIdx;
    let c = all[idx];
    let oldCur = NaN, hasOld = false;
    let eintragId = neueId(), speichert = false;

    const back=document.createElement('div');
    back.className='modal-back modal-top';
    back.innerHTML=`<div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head" style="flex-direction:column;align-items:center;text-align:center;gap:.1rem">
        <div class="muted" style="font-size:.8rem">Gewicht erfassen</div>
        <h2 id="w-name" style="font-size:1.6rem;font-weight:700;margin:0"></h2>
      </div>
      <div style="padding:0 1rem .6rem;font-size:.85rem;color:var(--ink-soft)">Bisheriges Gewicht: <strong id="w-old" style="color:var(--ink)"></strong></div>
      <form class="modal-body">
        <div style="display:flex;align-items:center;gap:.6rem;margin:.4rem 0">
          <label class="lbl" style="margin:0;flex-shrink:0">Datum</label>
          <input class="inp" name="date" type="date" value="${todayInput()}" data-heute="${todayInput()}" style="flex:1;padding:.35rem .6rem">
          <button type="button" class="btn btn-ghost btn-sm date-clear" data-clear="date" title="Datum löschen" style="flex-shrink:0">✕</button>
        </div>
        <label class="lbl" style="font-size:1rem">Teilgewicht 1 (kg)</label>
        <input class="inp" name="teil1" type="text" inputmode="decimal" placeholder="z. B. 10,3 oder 124 → 12,4" style="width:100%;font-size:1.2rem">
        <label class="lbl" style="margin-top:.5rem;font-size:1rem">Teilgewicht 2 (kg)</label>
        <div style="display:flex;align-items:center;gap:.5rem">
          <input class="inp" name="teil2" type="text" inputmode="decimal" placeholder="z. B. 10,3 oder 124 → 12,4" style="flex:1;min-width:0;font-size:1.2rem">
          <button type="button" class="btn btn-primary" id="w-step" style="flex-shrink:0;font-size:1.2rem">Weiter</button>
        </div>
      </form>
      <div class="modal-foot" style="flex-direction:column;gap:.5rem;align-items:stretch">
        <div style="display:flex;gap:.5rem">
          <button type="button" class="btn btn-subtle btn-sm" id="w-prev" style="flex:0 0 auto">← Zurück</button>
          <button type="button" class="btn btn-subtle btn-sm" id="w-skip" style="flex:1">Zum nächsten Volk springen</button>
        </div>
        <button type="button" class="btn btn-ghost" id="w-cancel" style="width:100%">Abbrechen</button>
      </div>
    </div>`;
    document.body.appendChild(back);

    const form=back.querySelector('.modal-body');
    const nameEl = back.querySelector('#w-name');
    const oldEl = back.querySelector('#w-old');
    const stepBtn = back.querySelector('#w-step');
    const prevBtn = back.querySelector('#w-prev');
    const skipBtn = back.querySelector('#w-skip');
    const dateInput = form.querySelector('input[name="date"]');
    const t1input = form.querySelector('input[name="teil1"]');
    const t2input = form.querySelector('input[name="teil2"]');
    let initialValues = snapshotFormValues(form);

    back.querySelectorAll('.date-clear').forEach(b=>b.onclick=()=>{
      const inp=form.querySelector(`input[name="${b.dataset.clear}"]`);
      if(inp) inp.value='';
    });
    const close=()=>back.remove();
    const confirmLeave = () => !formIsDirty(form,initialValues) || confirm('Ohne zu speichern schließen?');

    /* Ein Tap auf einen Button wuerde dem Eingabefeld den Fokus nehmen und am Handy die
       Tastatur zuklappen - preventDefault auf mousedown verhindert den Fokuswechsel,
       der click-Handler laeuft trotzdem. */
    [stepBtn, prevBtn, skipBtn].forEach(b => b.addEventListener('mousedown', (e)=>e.preventDefault()));

    /* Komma automatisch setzen (Einstellungen → Gewicht), sobald das Feld verlassen
       wird bzw. bevor weitergesprungen/gespeichert wird. */
    const applyAutoKomma = (inp) => {
      if(!window._autoKomma) return;
      const fixed = autoKommaWeight(inp.value);
      if(fixed !== inp.value) inp.value = fixed;
    };
    t1input.addEventListener('blur', ()=>applyAutoKomma(t1input));
    t2input.addEventListener('blur', ()=>applyAutoKomma(t2input));

    /* Ein Button, zwei Stufen: 1 = "Weiter" (auf Teilgewicht 2), 2 = "Speichern". */
    let stage = 1;
    const setStage = (s) => { stage = s; stepBtn.textContent = (s===1 ? 'Weiter' : 'Speichern'); };
    t1input.addEventListener('focus', ()=>setStage(1));
    t2input.addEventListener('focus', ()=>setStage(2));

    /* Leeres Teilgewicht 1 beim Weiterspringen automatisch mit 0 besetzen, statt zu blockieren -
       eine Waagschale kann durchaus leer sein. */
    const advanceToTeil2 = () => {
      if(speichert===c) return;
      applyAutoKomma(t1input);
      if(t1input.value.trim()==='') t1input.value='0';
      t2input.focus();
      setStage(2);
    };

    /* Im Rueckwaerts-Modus tauschen die beiden Fussnavigations-Buttons die Richtung:
       gesprungen wird zum vorherigen Volk, "Zurueck" geht dann nach vorne. */
    const updateNavButtons = () => {
      if(editBackwards){
        prevBtn.textContent = 'Vorwärts →';
        prevBtn.disabled = idx >= all.length-1;
        skipBtn.textContent = 'Zum vorherigen Volk springen';
      }else{
        prevBtn.textContent = '← Zurück';
        prevBtn.disabled = idx <= 0;
        skipBtn.textContent = 'Zum nächsten Volk springen';
      }
    };

    /* Bestehendes Modal auf ein anderes Volk umstellen, ohne das DOM neu zu bauen. */
    const loadColony = (newIdx, schonGetippt='') => {
      if(newIdx<0 || newIdx>=all.length){ close(); return; }
      idx = newIdx;
      c = all[idx];
      eintragId = neueId();
      oldCur = parseFloat(c.currentWeight);
      hasOld = !isNaN(oldCur);
      nameEl.textContent = c.name;
      oldEl.textContent = hasOld
        ? `${fmtKg(oldCur)} kg${c.currentWeightDate ? ' (Stand '+fmtDate(c.currentWeightDate)+')' : ''}`
        : 'noch kein Gewicht erfasst';
      dateInput.value = todayInput();
      t1input.value = ''; t2input.value = '';
      stepBtn.disabled = false;
      setStage(1);
      updateNavButtons();
      initialValues = snapshotFormValues(form);
      t1input.value = schonGetippt;
      t1input.focus();
    };

    back.querySelector('#w-cancel').onclick=()=>{ if(confirmLeave()) close(); };
    skipBtn.onclick=()=>{ if(confirmLeave()) loadColony(findStepIndex(idx)); };
    prevBtn.onclick=()=>{
      if(prevBtn.disabled) return;
      if(confirmLeave()) loadColony(editBackwards ? idx+1 : idx-1);
    };

    const doSave = async()=>{
      if(speichert) return showToast('Das vorige Volk wird noch gespeichert – bitte gleich nochmal.');
      applyAutoKomma(t1input); applyAutoKomma(t2input);
      if(t1input.value.trim()==='') t1input.value='0';
      const t1 = parseDecimal(t1input.value), t2 = parseDecimal(t2input.value);
      if(isNaN(t1)){ alert('Teilgewicht 1 ist ungültig.'); t1input.focus(); return; }
      if(isNaN(t2)){ alert('Bitte Teilgewicht 2 eingeben.'); t2input.focus(); return; }
      const entryDate = dateInput.value || todayInput();
      const newWeight = Math.round((t1+t2)*10)/10;
      const totalStr = newWeight.toString();
      const t1raw = t1input.value, t2raw = t2input.value;
      const savedColony = c, savedOldCur = oldCur, savedHasOld = hasOld;
      stepBtn.disabled=true; speichert=savedColony;
      /* Nachgetragene aeltere Wiegung: nur in die Stockkarte, das aktuelle Gewicht bleibt */
      const nichtAelter = !savedColony.currentWeightDate || entryDate >= savedColony.currentWeightDate;
      /* Fokus noch innerhalb der Tap-Geste zurueck auf Teilgewicht 1 setzen - danach
         folgen awaits, und ein focus() von dort aus bleibt am Handy wirkungslos.
         Felder schon leeren: Wer blind weitertippt, meint das naechste Volk (Uebernahme unten). */
      t1input.value=''; t2input.value='';
      t1input.focus();
      try{
        await api('POST','./api/entries',{
          neueId: eintragId, colonyId: savedColony.id, type:'Gewichtserfassung', date: entryDate, notes:'', photos:[], obs:[],
          obs_extra: { gewicht: totalStr, teilgewicht1: t1raw, teilgewicht2: t2raw },
          createdAt: new Date().toISOString()
        });
        if(nichtAelter){
          await putColony(savedColony, {...savedColony, currentWeight: totalStr, currentWeightDate: entryDate});
          savedColony.currentWeight = totalStr; savedColony.currentWeightDate = entryDate;
        }
      }catch(err){
        stepBtn.disabled=false;
        if(c===savedColony){ t1input.value=t1raw; t2input.value=t2raw; }
        return alert(`${savedColony.name} nicht gespeichert: ${err.message}`);
      }
      finally{ speichert=false; }
      renderList(); futterNeu();
      if(!back.isConnected) return;
      let toastMsg = `<div style="font-size:1.3rem;font-weight:800;margin-bottom:.2rem">${esc(savedColony.name)}</div>✅ ${fmtKg(newWeight)} kg gespeichert`;
      if(!nichtAelter){
        toastMsg += `<div style="margin-top:.3rem;font-size:.78rem;font-weight:400;opacity:.85">Älteres Datum – nur in der Stockkarte, aktuelles Gewicht bleibt ${fmtKg(savedOldCur)} kg.</div>`;
      } else if(savedHasOld){
        const diff = Math.round((newWeight-savedOldCur)*10)/10;
        const diffSign = diff>0?'+':(diff<0?'−':'±');
        toastMsg += `<div style="margin-top:.3rem;font-size:.78rem;font-weight:400;opacity:.85">Alt: ${fmtKg(savedOldCur)} kg → Neu: ${fmtKg(newWeight)} kg</div>
          <div style="margin-top:.15rem;font-size:1.25rem;font-weight:800">${diffSign}${fmtKg(Math.abs(diff))} kg</div>`;
      }
      showToast(toastMsg, 6000, true);
      /* Waehrend des Speicherns schon weitergesprungen? Dann die neue Eingabe nicht wegwischen. */
      if(c===savedColony) loadColony(findStepIndex(idx), t1input.value);
    };

    stepBtn.onclick = () => { if(stage===1) advanceToTeil2(); else doSave(); };
    t1input.addEventListener('keydown', (e)=>{ if(e.key==='Enter'){ e.preventDefault(); advanceToTeil2(); } });
    t2input.addEventListener('keydown', (e)=>{ if(e.key==='Enter'){ e.preventDefault(); doSave(); } });

    loadColony(idx);
  };

  renderList();

  document.getElementById('gewicht-apiary-select').onchange = (ev) => {
    currentApiaryId = ev.target.value;
    api('POST','./api/settings',{gewichtApiaryFilter: currentApiaryId}).catch(()=>{});
    applyFilter();
    renderList();
  };

  document.getElementById('gewicht-rundgang-toggle').onchange = (ev) => {
    onlyUnweighedMode = ev.target.checked;
    renderList();
  };

  document.getElementById('gewicht-rueckwaerts-toggle').onchange = (ev) => {
    editBackwards = ev.target.checked;
  };

  document.getElementById('btn-beuten').onclick = () => go('beuten', {from:'gewicht', fromParams:{from:nav.from, fromParams:nav.fromParams, restoreScrollY:window.scrollY}});

  document.getElementById('btn-set-ziel').onclick = () => {
    openModal('Ziel-Gewicht setzen', `
      <label class="lbl">Ziel-Gewicht (kg)</label>
      <input class="inp" name="zielGewicht" type="number" step="0.1" min="0" placeholder="z.B. 44" required>
      <label class="lbl" style="margin-top:.8rem">Für welche Völker?</label>
      <label class="check-item"><input type="checkbox" id="ziel-select-all" checked><span>Alle auswählen</span></label>
      <div class="check-list">
        ${all.map(c => `<label class="check-item"><input type="checkbox" class="ziel-col-check" value="${c.id}" checked><span>${esc(c.name)}${c._apiaryName?' ('+esc(c._apiaryName)+')':''}</span></label>`).join('')}
      </div>`,
      async(data,close)=>{
        if(!data.zielGewicht) return alert('Bitte ein Ziel-Gewicht eingeben.');
        const ids=[...document.querySelectorAll('.ziel-col-check:checked')].map(x=>x.value);
        if(ids.length===0) return alert('Bitte mindestens ein Volk auswählen.');
        await api('POST','./api/colonies/bulk-update',{ids,fields:{zielGewicht:data.zielGewicht}});
        close(); if(nav.view==='gewicht') renderGewicht();
      }, null, true);
    document.getElementById('ziel-select-all').onchange = (e) => {
      document.querySelectorAll('.ziel-col-check').forEach(chk => chk.checked = e.target.checked);
    };
  };

  document.getElementById('btn-print-gewicht').onclick = () => printGewichtList(all, fmtKg);
}

/* ---------- Druck der Gewicht-Liste ---------- */
function printGewichtList(all, fmtKg) {
  const dateStr = new Date().toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'});
  const rows = all.map(c => {
    const cur = parseFloat(c.currentWeight);
    const ziel = parseFloat(c.zielGewicht);
    const hasCur = !isNaN(cur);
    const hasZiel = !isNaN(ziel);
    const fehlt = (hasCur && hasZiel) ? fehltKg(ziel, cur) : null;
    const fehltText = fehlt === null ? '–' : (fehlt > 0 ? fmtKg(fehlt) : '✓');
    return `<tr>
      <td>${esc(c.name)}</td>
      <td>${esc(c._apiaryName||'')}</td>
      <td>${hasCur ? fmtKg(cur) : '–'}</td>
      <td>${hasZiel ? fmtKg(ziel) : '–'}</td>
      <td>${fehltText}</td>
    </tr>`;
  }).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Gewichtsübersicht ${dateStr}</title>
    <style>
      body{font-family:Arial,sans-serif;margin:1.5cm;color:#000}
      h1{font-size:18px;margin:0 0 .2cm 0}
      .sub{font-size:11px;color:#555;margin-bottom:.5cm}
      table{width:100%;border-collapse:collapse;font-size:11px}
      th,td{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}
      th{background:#f0f0f0;font-weight:700}
    </style></head><body>
    <h1>Gewichtsübersicht</h1>
    <div class="sub">Stand: ${dateStr}</div>
    <table><thead><tr><th>Volk</th><th>Standort</th><th>Ist (kg)</th><th>Ziel (kg)</th><th>Fehlt (kg)</th></tr></thead>
    <tbody>${rows}</tbody></table>
    ${DRUCK_FUSS}
    </body></html>`;
  druckeSeite(html);
}

/* ---------- Honig-Verkauf ---------- */
function fmtEUR(n){ return (Math.round(((parseFloat(n)||0)+Number.EPSILON)*100)/100).toFixed(2).replace('.',',')+' €'; }
/* Wird aufgerufen, wenn beim Erfassen oder Bearbeiten der Betrag manuell vom automatisch
   berechneten Wert abweicht. Zwei Faelle, bewusst unterschiedlich behandelt:
   - Rabatt (Betrag niedriger, z.B. Geschenk): betrifft typischerweise ein einzelnes
     Glas, daher wird die Differenz nicht gleichmaessig verteilt, sondern faengt bei der
     ERSTEN Position an und "verbraucht" den Rabatt dort, bevor die naechste Position
     angefasst wird - unrabattierte Glaeser bleiben zum vollen Preis stehen.
   - Aufpreis (Betrag hoeher, z.B. allgemeine Preiserhoehung): betrifft typischerweise
     ALLE verkauften Glaeser gleichermassen, daher wird die Differenz proportional auf
     alle Positionen verteilt statt auf eine einzelne gepackt.
   Menge (Stueck) bleibt in jedem Fall unangetastet.*/
function applyManualTotalAdjustment(items, total){
  const summe = (l)=>l.reduce((s,it)=>s+it.qty*it.unitPrice, 0);
  if(Math.abs(summe(items)-total) < 0.005) return {items, note:''};
  /* Schon einmal verteilt (Posten traegt in "voll" den Preis davor)? Dann wieder von dort aus
     rechnen - sonst blieben nach einem korrigierten Tippfehler (18 -> 1,80 -> 18 Euro) die
     Einnahmen bei der falschen Sorte stehen. */
  items = items.map(({voll, ...it})=>voll===undefined ? it : {...it, unitPrice:voll});
  const nominal = summe(items);
  const diff = Math.round((nominal-total)*100)/100; // >0 = Rabatt, <0 = Aufpreis
  const slots = [];
  /* Weitere Angaben der Position (Glasgroesse/Art geloeschter Produkte) mitnehmen */
  items.forEach(it=>{ const {qty, unitPrice, ...rest} = it; for(let i=0;i<qty;i++) slots.push({rest, voll:unitPrice, price:unitPrice}); });
  if(Math.abs(diff) < 0.005 || !slots.length) return {items, note:''};
  /* Verteilt wird nur auf Glaeser mit Preis: 0-Euro-Posten bekaemen sonst den Rundungsrest
     ab (-0,01 Euro). */
  const mitPreis = slots.filter(slot=>slot.price>0);
  if(diff > 0){
    let remaining = diff;
    for(const slot of mitPreis){
      if(remaining <= 0.001) break;
      const take = Math.min(slot.price, remaining);
      slot.price = Math.round((slot.price-take)*100)/100;
      remaining = Math.round((remaining-take)*100)/100;
    }
  } else if(!mitPreis.length){
    /* Alle Preise 0 (z. B. Geschenk mit Spende): Betrag gleichmaessig verteilen, eine
       anteilige Verteilung waere eine Division durch 0. */
    const je = Math.round(total/slots.length*100)/100;
    slots.forEach((slot, idx) => {
      slot.price = idx===slots.length-1 ? Math.round((total-je*(slots.length-1))*100)/100 : je;
    });
  } else {
    const ohne = slots.reduce((s,slot)=>s+(slot.price>0?0:slot.price), 0); // negative Posten bleiben stehen
    const ziel = total-ohne, scale = ziel / mitPreis.reduce((s,slot)=>s+slot.price, 0);
    let running = 0;
    mitPreis.forEach((slot, idx) => {
      if(idx === mitPreis.length-1){
        slot.price = Math.round((ziel-running)*100)/100;
      } else {
        slot.price = Math.round(slot.price*scale*100)/100;
        running = Math.round((running+slot.price)*100)/100;
      }
    });
  }
  const grouped = [];
  slots.forEach(slot=>{
    const last = grouped[grouped.length-1];
    const voll = Math.abs(slot.voll-slot.price)<0.005 ? undefined : slot.voll;
    if(last && last.productId===slot.rest.productId && last.productName===slot.rest.productName && last.unitPrice.toFixed(2)===slot.price.toFixed(2) && last.voll===voll) last.qty += 1;
    else grouped.push({...slot.rest, qty:1, unitPrice:slot.price, ...(voll===undefined?{}:{voll})});
  });
  return {items: grouped, note: anpassungsVermerk(nominal, total)};
}
function anpassungsVermerk(nominal, total){
  const diff = Math.round((nominal-total)*100)/100;
  if(Math.abs(diff) < 0.005) return '';
  return `${diff>0?'Rabatt':'Aufpreis'}: ${fmtEUR(Math.abs(diff))} (${fmtEUR(nominal)} → ${fmtEUR(total)})`;
}
const VERKAUF_CATEGORIES = ['Box','Familie','Nachbarn','Freunde','Firma'];
const FS_ZOOM_LEVELS = [1, 0.85, 0.7, 0.55]; // Zoomstufen im Vollbild der Verkäufe-Tabelle
/* Schwarz oder Weiß je nach Helligkeit der Hintergrundfarbe, damit der Produkt-Kachel-Text
   bei beliebig gewählten Farben lesbar bleibt. */
function readableTextColor(hex){
  const h = (hex||'').replace('#','');
  if(h.length!==6) return '#1a1a1a';
  const r=parseInt(h.substr(0,2),16), g=parseInt(h.substr(2,2),16), b=parseInt(h.substr(4,2),16);
  const yiq = (r*299+g*587+b*114)/1000;
  return yiq>=150 ? '#1a1a1a' : '#ffffff';
}

/* Wirtschaftsjahr-Grenzen: startet am Stichtag (Format "MM-DD") des jeweiligen Startjahres,
   endet am selben Stichtag im Folgejahr (exklusiv). */
function wjFromStartYear(startYear, stichtag){
  const [mm,dd] = (stichtag||'06-01').split('-').map(Number);
  return { startYear, start: new Date(startYear,mm-1,dd), end: new Date(startYear+1,mm-1,dd), label: `${startYear}/${startYear+1}` };
}
function wjBounds(dateStr, stichtag){
  const [mm,dd] = (stichtag||'06-01').split('-').map(Number);
  const d = new Date(dateStr);
  let startYear = d.getFullYear();
  if(d < new Date(startYear,mm-1,dd)) startYear -= 1;
  return wjFromStartYear(startYear, stichtag);
}
function inWJ(dateStr, wj){
  if(!dateStr) return false;
  const d = new Date(dateStr);
  return d >= wj.start && d < wj.end;
}

async function renderVerkauf(){
  const veraltet = ansichtBeginnt();
  setHeader('Finanzen', true);
  let [products, sales, costs, settings] = await Promise.all([
    apiGet('./api/honey_products'),
    apiGet('./api/honey_sales'),
    apiGet('./api/honey_costs'),
    apiGet('./api/settings')
  ]);
  if(veraltet()) return;
  const stichtag = settings.verkaufStichtag || '06-01';
  const currentWJ = wjBounds(todayInput(), stichtag);
  const computeWJYears = () => {
    const set = new Set([currentWJ.startYear]);
    [...sales,...costs].forEach(x=>{ if(x.date) set.add(wjBounds(x.date, stichtag).startYear); });
    return [...set].sort((a,b)=>b-a);
  };
  let selectedWJYear = currentWJ.startYear;
  let fsZoomIdx = 0; // Zoomstufe im Vollbild der Verkäufe-Tabelle, siehe FS_ZOOM_LEVELS
  let activeTab = 'erfassen';

  app.innerHTML = `
    <div class="toolbar" style="margin-bottom:.8rem">
      <button class="btn btn-primary" id="vk-tab-erfassen">Erfassen</button>
      <button class="btn btn-ghost" id="vk-tab-verkaeufe">Einnahmen</button>
      <button class="btn btn-ghost" id="vk-tab-kosten">Kosten</button>
      <button class="btn btn-ghost" id="vk-tab-produkte">Produkte</button>
    </div>
    <div id="vk-body"></div>`;

  const bodyEl = document.getElementById('vk-body');
  const tabBtns = { erfassen:$('#vk-tab-erfassen'), verkaeufe:$('#vk-tab-verkaeufe'), kosten:$('#vk-tab-kosten'), produkte:$('#vk-tab-produkte') };
  const setTab = (t) => {
    if(window._leaveGuard && window._leaveGuard() && !confirm('Ohne zu speichern verlassen?')) return;
    window._leaveGuard = null;
    activeTab = t;
    Object.keys(tabBtns).forEach(k=>{ tabBtns[k].className = 'btn ' + (k===t?'btn-primary':'btn-ghost'); });
    drawTab();
  };
  Object.keys(tabBtns).forEach(k=>tabBtns[k].onclick=()=>{ if(k!==activeTab) setTab(k); });

  function drawTab(){
    if(activeTab==='erfassen') return drawErfassen();
    if(activeTab==='verkaeufe') return drawVerkaeufe();
    if(activeTab==='kosten') return drawKosten();
    if(activeTab==='produkte') return drawProdukte();
  }

  /* ---------- Tab: Erfassen (Schnellerfassung) ---------- */
  function drawErfassen(){
    const active = products.filter(p=>p.active);
    const honigProducts = active.filter(p=>p.kind!=='sonstige').sort((a,b)=>a.sortOrder-b.sortOrder);
    const sonstigeProducts = active.filter(p=>p.kind==='sonstige').sort((a,b)=>a.sortOrder-b.sortOrder);
    const activeProducts = [...honigProducts, ...sonstigeProducts];
    const tileHTML = (p) => `
          <div class="vk-product-tile${p.kind==='sonstige'?' vk-product-tile-other':''}" data-id="${esc(p.id)}" ${p.color?`style="background:${esc(p.color)};color:${readableTextColor(p.color)}"`:''}>
            <div class="vk-product-name">${esc(p.name)}</div>
            <div class="vk-product-price">${fmtEUR(p.price)}</div>
            <div class="vk-product-qty-row">
              <button type="button" class="cnt-btn vk-minus" data-id="${esc(p.id)}">−</button>
              <span class="cnt-val" id="vk-qty-${esc(p.id)}">0</span>
            </div>
          </div>`;
    const tilesPerRow = window._vkTilesPerRow || 'auto';
    const gridStyleAttr = tilesPerRow==='auto' ? '' : ` style="grid-template-columns:repeat(${parseInt(tilesPerRow)},1fr)"`;
    const nameLastDate = {};
    sales.forEach(s=>{ if(s.buyerName && s.date && (!nameLastDate[s.buyerName] || s.date>nameLastDate[s.buyerName])) nameLastDate[s.buyerName]=s.date; });
    const nameCutoff = addDays(todayInput(), -365);
    let nameSuggestions = Object.keys(nameLastDate).filter(n=>nameLastDate[n]>=nameCutoff).sort((a,b)=>a.localeCompare(b,'de'));
    if(nameSuggestions.length===0) nameSuggestions = Object.keys(nameLastDate).sort((a,b)=>a.localeCompare(b,'de'));
    bodyEl.innerHTML = `<div class="vk-formular">
      <label class="lbl" style="margin-top:0">Datum</label>
      <input class="inp" id="vk-date" type="date" value="${todayInput()}" data-heute="${todayInput()}">
      <label class="lbl">Kategorie</label>
      <select class="inp" id="vk-category">
        ${VERKAUF_CATEGORIES.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('')}
      </select>
      <label class="lbl">Name (optional)</label>
      <div class="vk-name-wrap" style="position:relative">
        <input class="inp" id="vk-name" type="text" placeholder="z. B. Familie Meyer" autocomplete="off">
        <div class="vk-name-suggestions" id="vk-name-suggestions" style="display:none"></div>
      </div>
      <label class="lbl" style="margin-top:1rem">Produkte antippen zum Hochzählen</label>
      ${activeProducts.length===0 ? '<p class="muted">Keine aktiven Produkte – unter „Produkte" anlegen.</p>' : `
      <div class="vk-product-grid"${gridStyleAttr}>
        ${honigProducts.map(tileHTML).join('')}
      </div>
      ${sonstigeProducts.length?`
      <div class="section-h" style="margin:.9rem 0 .3rem">Weitere Produkte</div>
      <div class="vk-product-grid"${gridStyleAttr}>
        ${sonstigeProducts.map(tileHTML).join('')}
      </div>`:''}`}
      <div id="vk-selection-summary" class="muted" style="font-size:1rem;margin-top:1rem;padding-top:.6rem;border-top:1px solid var(--line);display:none"></div>
      <label class="lbl" style="margin-top:.6rem">Betrag (€)</label>
      <input class="inp" id="vk-total" type="text" inputmode="decimal" value="0,00">
      <label class="lbl">Notiz (optional)</label>
      <input class="inp" id="vk-notes" type="text" placeholder="z. B. Geschenkbox klein">
      <button class="btn btn-primary" id="vk-save" style="width:100%;margin-top:1rem">Verkauf speichern</button></div>`;

    const qty = {}; activeProducts.forEach(p=>qty[p.id]=0);
    let totalManual = false;
    const totalInput = document.getElementById('vk-total');
    const recalcTotal = () => {
      if(totalManual) return;
      const sum = activeProducts.reduce((s,p)=>s+qty[p.id]*p.price,0);
      totalInput.value = fmtEUR(sum).replace(' €','');
    };
    const summaryEl = document.getElementById('vk-selection-summary');
    const updateSummary = () => {
      const parts = activeProducts.filter(p=>qty[p.id]>0).map(p=>`<div>${qty[p.id]}× ${esc(p.name)}</div>`);
      summaryEl.innerHTML = parts.join('');
      summaryEl.style.display = parts.length ? '' : 'none';
    };
    totalInput.addEventListener('input', ()=>{ totalManual = true; });

    // Eigene Namensvorschläge statt <datalist> - Safari (iOS/macOS) zeigt
    // datalist-Vorschläge grundsätzlich nicht an.
    const nameInput = document.getElementById('vk-name');
    const nameSuggBox = document.getElementById('vk-name-suggestions');
    const hideNameSuggestions = () => { nameSuggBox.style.display = 'none'; nameSuggBox.innerHTML = ''; };
    const showNameSuggestions = () => {
      const q = nameInput.value.trim().toLowerCase();
      const matches = (q ? nameSuggestions.filter(n=>n.toLowerCase().includes(q)) : nameSuggestions).slice(0,6);
      if(matches.length===0){ hideNameSuggestions(); return; }
      nameSuggBox.innerHTML = matches.map(n=>`<div class="vk-name-suggestion">${esc(n)}</div>`).join('');
      nameSuggBox.style.display = '';
    };
    nameInput.addEventListener('input', showNameSuggestions);
    nameInput.addEventListener('focus', showNameSuggestions);
    nameInput.addEventListener('blur', ()=>setTimeout(hideNameSuggestions, 150));
    nameSuggBox.addEventListener('mousedown', (e)=>{
      const item = e.target.closest('.vk-name-suggestion');
      if(!item) return;
      e.preventDefault();
      nameInput.value = item.textContent;
      hideNameSuggestions();
    });

    const incQty = (pid) => {
      qty[pid] = (qty[pid]||0) + 1;
      const qtyEl = document.getElementById('vk-qty-'+pid);
      if(qtyEl) qtyEl.textContent = qty[pid];
      bodyEl.querySelector(`.vk-product-tile[data-id="${pid}"]`)?.classList.toggle('vk-active', qty[pid]>0);
      recalcTotal();
      updateSummary();
    };
    const openGiftSetPicker = (p) => {
      const count = p.giftSetVarieties || 2;
      const allowedIds = p.giftSetProductIds || [];
      const allowed = activeProducts.filter(x=>allowedIds.includes(x.id));
      if(allowed.length===0){
        alert(`Für "${p.name}" sind noch keine Sorten konfiguriert (Produkte → ${p.name} bearbeiten → Geschenkset).`);
        return;
      }
      const optsHTML = allowed.map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
      const rows = Array.from({length:count}, (_,i)=>`
        <label class="lbl" style="margin-top:${i===0?0:'.6rem'}">Sorte ${i+1}</label>
        <select class="inp" name="gs${i}"><option value="">–</option>${optsHTML}</select>`).join('');
      openModal(`${p.name} – Sorten wählen`, rows, async (data, close) => {
        const chosen = Array.from({length:count}, (_,i)=>data['gs'+i]).filter(Boolean);
        if(chosen.length < count){ alert('Bitte für jede Position eine Sorte auswählen.'); return; }
        chosen.forEach(incQty);
        incQty(p.id);
        close();
      });
    };
    bodyEl.querySelectorAll('.vk-product-tile').forEach(tile=>{
      const pid = tile.dataset.id;
      tile.addEventListener('click', (e)=>{
        if(e.target.closest('.vk-minus')) return;
        const p = activeProducts.find(x=>x.id===pid);
        if(p && p.giftSetVarieties){ openGiftSetPicker(p); return; }
        incQty(pid);
      });
    });
    bodyEl.querySelectorAll('.vk-minus').forEach(btn=>{
      btn.addEventListener('click', (e)=>{
        e.stopPropagation();
        const pid = btn.dataset.id;
        if(qty[pid]>0) qty[pid]--;
        document.getElementById('vk-qty-'+pid).textContent = qty[pid];
        bodyEl.querySelector(`.vk-product-tile[data-id="${pid}"]`)?.classList.toggle('vk-active', qty[pid]>0);
        recalcTotal();
        updateSummary();
      });
    });

    const verkaufId = neueId(), verkaufBtn = document.getElementById('vk-save');
    verkaufBtn.onclick = async () => {
      if(totalInput.value.trim() && isNaN(parseGeld(totalInput.value))) return alert('Der Betrag ist keine gültige Zahl.');
      let items = activeProducts.filter(p=>qty[p.id]>0).map(p=>({productId:p.id, productName:p.name, qty:qty[p.id], unitPrice:p.price}));
      if(items.length && !totalInput.value.trim()) return alert('Bitte einen Betrag eingeben (0 für geschenkt).');
      const total = parseGeld(totalInput.value) || 0;
      if(items.length===0 && total<=0) return alert('Bitte mindestens ein Produkt antippen oder einen Betrag eingeben.');
      const date = document.getElementById('vk-date').value || todayInput();
      const category = document.getElementById('vk-category').value;
      const buyerName = document.getElementById('vk-name').value;
      let notes = document.getElementById('vk-notes').value;
      if(items.length && totalManual){
        const adj = applyManualTotalAdjustment(items, total);
        items = adj.items;
        if(adj.note) notes = notes ? `${notes}\n${adj.note}` : adj.note;
      }
      /* Formular sperren: Doppeltipp = sonst zwei Verkäufe, und was man waehrenddessen schon fuer
         den naechsten Kunden eintippt, waere nach dem Speichern weg. */
      const formular = verkaufBtn.closest('.vk-formular'), knopfText = verkaufBtn.textContent;
      verkaufBtn.disabled = true; formular.inert = true; verkaufBtn.textContent = 'Speichert …';
      let res;
      try { res = await api('POST','./api/honey_sales',{neueId:verkaufId,date,category,buyerName,items,total,notes}); }
      catch(err){ alert('Verkauf nicht gespeichert: '+err.message); return; }
      finally { verkaufBtn.disabled = false; formular.inert = false; verkaufBtn.textContent = knopfText; }
      if(veraltet()) return showToast('✅ Verkauf gespeichert');
      sales.unshift({id:res.id,date,category,buyerName,items,total,notes,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
      const groups = {};
      items.forEach(it=>{
        const g = groups[it.productName] || (groups[it.productName] = {qty:0, sum:0});
        g.qty += it.qty; g.sum += it.qty*it.unitPrice;
      });
      const lines = Object.entries(groups).map(([name,g])=>`<div>${g.qty}× ${esc(name)} — ${fmtEUR(g.sum)}</div>`).join('');
      /* Tab gewechselt (auch schon zurueck in ein neues Formular): nicht neu zeichnen */
      if(!verkaufBtn.isConnected){ if(activeTab==='verkaeufe') drawVerkaeufe(); return showToast('✅ Verkauf gespeichert'); }
      showToast(`✅ Verkauf gespeichert<div style="margin-top:.3rem">${lines}</div><div style="margin-top:.3rem"><strong>Gesamt: ${fmtEUR(total)}</strong></div>`, 6000, true);
      drawErfassen();
    };

    /* Verlassen-Warnung (Tab-Wechsel via setTab() sowie Seite verlassen via go()) -
       liest bei jeder Pruefung live aus dem DOM, damit auch nach Speichern (frisch
       zurueckgesetztes Formular) sofort wieder "nicht dirty" erkannt wird. */
    window._leaveGuard = () => {
      const nameV = document.getElementById('vk-name')?.value || '';
      const notesV = document.getElementById('vk-notes')?.value || '';
      const totalV = document.getElementById('vk-total')?.value || '0,00';
      const anyQty = Object.values(qty).some(v=>v>0);
      return !!(nameV || notesV || anyQty || totalV!=='0,00');
    };
  }

  /* ---------- Tab: Verkäufe ---------- */
  function drawVerkaeufe(){
    const wjYears = computeWJYears();
    if(!wjYears.includes(selectedWJYear)) selectedWJYear = wjYears[0];
    const wj = wjFromStartYear(selectedWJYear, stichtag);
    const filtered = sales.filter(s=>inWJ(s.date, wj)).sort((a,b)=> b.date.localeCompare(a.date));
    const filteredCosts = costs.filter(c=>inWJ(c.date, wj));
    const revenue = filtered.reduce((s,x)=>s+(parseFloat(x.total)||0),0);
    const costSum = filteredCosts.reduce((s,x)=>s+(parseFloat(x.amount)||0),0);

    const nameOrder = {}; products.forEach(p=>{ if(!(p.name in nameOrder)) nameOrder[p.name]=p.sortOrder; });
    const colSet = new Set();
    filtered.forEach(s=>s.items.forEach(it=>colSet.add(it.productName)));
    const cols = [...colSet].sort((a,b)=>(nameOrder[a]??999)-(nameOrder[b]??999) || a.localeCompare(b,'de'));
    const qtyFor = (s,name) => { const items=s.items.filter(i=>i.productName===name); return items.length ? items.reduce((a,i)=>a+i.qty,0) : null; };
    const colTotal = (name) => filtered.reduce((s,x)=>s+x.items.filter(i=>i.productName===name).reduce((a,i)=>a+i.qty,0),0);
    const colRevenue = (name) => filtered.reduce((s,x)=>s+x.items.filter(i=>i.productName===name).reduce((a,i)=>a+i.qty*i.unitPrice,0),0);
    const colCount = 2 + cols.length + 3 + 2; // Datum,Kategorie + Sorten + Betrag,Name,Notiz + Löschen,Geändert

    /* Glasgroesse je Spalte ueber die (umbenennungsstabile) productId aufloesen, nicht ueber
       den aktuellen Produktnamen - sonst verlieren Alt-Verkaufszeilen, deren gespeicherter
       productName nach einer Produkt-Umbenennung nicht mehr zum aktuellen Namen passt, ihren
       kg-Beitrag (Stk/Betrag bleiben korrekt, da die unabhaengig von der Produktliste sind).
       Geloeschte Produkte: Der Server schreibt Glasgroesse und Art beim Loeschen in die
       Verkaufszeilen (it.sizeGrams, it.kind); Name-Lookup nur noch als letzter Fallback. */
    const gramsById = {}; products.forEach(p=>{ gramsById[p.id]=p.sizeGrams; });
    const gramsByName = {}; products.forEach(p=>{ gramsByName[p.name]=p.sizeGrams; });
    const gramsForCol = (c) => {
      for(const s of filtered){
        const it = s.items.find(i=>i.productName===c);
        if(it) return gramsById[it.productId] ?? it.sizeGrams ?? gramsByName[c] ?? 0;
      }
      return 0;
    };
    /* Gleiches Prinzip wie bei gramsForCol: Kategorie (Honig/Sonstiges) ueber die
       productId aufloesen, nicht ueber den aktuellen Namen - "Sonstiges" (z. B.
       Geschenkset) soll unten getrennt vom Honig aufgefuehrt werden. */
    const kindById = {}; products.forEach(p=>{ kindById[p.id]=p.kind; });
    const kindByName = {}; products.forEach(p=>{ kindByName[p.name]=p.kind; });
    const kindForCol = (c) => {
      for(const s of filtered){
        const it = s.items.find(i=>i.productName===c);
        if(it) return kindById[it.productId] ?? it.kind ?? kindByName[c] ?? 'sonstige';
      }
      return 'sonstige';
    };
    const honigCols = cols.filter(c=>kindForCol(c)!=='sonstige');
    const sonstigeCols = cols.filter(c=>kindForCol(c)==='sonstige');
    /* Sorte = Produktname ohne die abschliessende Glasgroesse ("Frühtracht 500g" -> "Frühtracht"),
       damit sich Glasgroessen derselben Sorte zu einer Zeile zusammenfassen lassen. */
    const productBase = (name) => name.replace(/\s*\d+\s*g\s*$/i,'').trim() || name;
    const sortenMap = new Map();
    cols.forEach(c => {
      const base = productBase(c), qty = colTotal(c), grams = gramsForCol(c);
      const s = sortenMap.get(base) || {name:base, qty:0, revenue:0, kg:0};
      s.qty += qty; s.revenue += colRevenue(c); s.kg += grams ? (grams*qty)/1000 : 0;
      sortenMap.set(base, s);
    });
    const sorten = [...sortenMap.values()];

    const rowHTML = (s) => `
      <tr data-edit="${esc(s.id)}" style="cursor:pointer">
        <td>${fmtDate(s.date)}</td><td>${esc(s.category||'')}</td>
        ${cols.map(c=>{const q=qtyFor(s,c);return `<td style="text-align:right">${q!=null?q:''}</td>`;}).join('')}
        <td style="text-align:right">${fmtEUR(s.total)}</td>
        <td>${esc(s.buyerName||'')}</td>
        <td style="white-space:pre-wrap; min-width:12rem">${esc(s.notes||'')}</td>
        <td class="muted">${fmtDate(s.updatedAt||s.createdAt)}</td>
        <td><button class="btn btn-ghost btn-sm" data-del="${esc(s.id)}" title="Löschen">🗑</button></td>
      </tr>`;
    const rowMatches = (s, term) => {
      const hay = [fmtDate(s.date), s.category||'', s.buyerName||'',
        ...cols.map(c=>{const q=qtyFor(s,c); return q!=null?String(q):'';}),
        fmtEUR(s.total), s.notes||''].join(' ').toLowerCase();
      return hay.includes(term);
    };
    const tableHeadHTML = `<th>Datum</th><th>Kategorie</th>
      ${cols.map(c=>`<th class="vk-th-vertical"><span>${esc(c)}</span></th>`).join('')}
      <th style="text-align:right">Betrag</th><th>Name</th><th>Notiz</th><th>Geändert</th><th></th>`;
    const tableFootHTML = `<th colspan="2">Summe</th>
      ${cols.map(c=>`<th style="text-align:right">${colTotal(c)}</th>`).join('')}
      <th style="text-align:right">${fmtEUR(revenue)}</th><th colspan="4"></th>`;

    const allProductsText = (s) => s.items.map(it=>`${it.qty}× ${it.productName}`).join(', ');
    const miniRowHTML = (s) => `
      <tr data-edit="${esc(s.id)}" style="cursor:pointer">
        <td>${fmtDate(s.date)}</td>
        <td style="white-space:normal; min-width:10rem">${esc(allProductsText(s))}</td>
        <td style="text-align:right">${fmtEUR(s.total)}</td>
        <td>${esc(s.buyerName||'')}</td>
        <td><button class="btn btn-ghost btn-sm" data-del="${esc(s.id)}" title="Löschen">🗑</button></td>
        <td class="muted">${fmtDate(s.updatedAt||s.createdAt)}</td>
      </tr>`;

    const openFullscreenTable = () => {
      const back = document.createElement('div');
      back.className = 'vk-fullscreen-back';
      back.innerHTML = `
        <div class="vk-fullscreen-head">
          <input class="inp" id="vk-search-fs" type="text" placeholder="🔍 Tabelle durchsuchen …">
          <div class="vk-fs-zoom-controls">
            <button type="button" class="btn btn-ghost btn-sm" id="vk-fs-zoom-out" aria-label="Verkleinern">−</button>
            <span id="vk-fs-zoom-label" class="muted" style="font-size:.8rem;min-width:2.6rem;text-align:center"></span>
            <button type="button" class="btn btn-ghost btn-sm" id="vk-fs-zoom-in" aria-label="Vergrößern">+</button>
          </div>
          <button type="button" class="btn btn-ghost" id="vk-fullscreen-close" aria-label="Schließen">✕</button>
        </div>
        <div class="vk-fullscreen-body">
          <table class="data-table data-table-compact">
            <thead><tr>${tableHeadHTML}</tr></thead>
            <tbody id="vk-fs-table-body">${filtered.map(rowHTML).join('')}</tbody>
            <tfoot><tr>${tableFootHTML}</tr></tfoot>
          </table>
        </div>`;
      document.body.appendChild(back);
      const closeFs = () => back.remove();
      back.querySelector('#vk-fullscreen-close').onclick = closeFs;
      const fsBody = back.querySelector('.vk-fullscreen-body');
      const zoomOutBtn = back.querySelector('#vk-fs-zoom-out');
      const zoomInBtn = back.querySelector('#vk-fs-zoom-in');
      const zoomLabel = back.querySelector('#vk-fs-zoom-label');
      const applyZoom = () => {
        fsBody.style.zoom = FS_ZOOM_LEVELS[fsZoomIdx];
        zoomLabel.textContent = Math.round(FS_ZOOM_LEVELS[fsZoomIdx]*100)+'%';
        zoomOutBtn.disabled = fsZoomIdx >= FS_ZOOM_LEVELS.length-1;
        zoomInBtn.disabled = fsZoomIdx <= 0;
      };
      zoomOutBtn.onclick = () => { if(fsZoomIdx < FS_ZOOM_LEVELS.length-1){ fsZoomIdx++; applyZoom(); } };
      zoomInBtn.onclick = () => { if(fsZoomIdx > 0){ fsZoomIdx--; applyZoom(); } };
      applyZoom();
      const wireFsRows = () => {
        back.querySelectorAll('tr[data-edit]').forEach(tr=>{
          tr.onclick = (e) => {
            if(e.target.closest('[data-del]')) return;
            closeFs(); openSaleEditModal(sales.find(s=>s.id===tr.dataset.edit));
          };
        });
        back.querySelectorAll('[data-del]').forEach(btn=>{
          btn.onclick = async (e) => {
            e.stopPropagation();
            if(!confirm('Diesen Verkauf wirklich löschen?')) return;
            await api('DELETE','./api/honey_sales/'+btn.dataset.del);
            sales = sales.filter(s=>s.id!==btn.dataset.del);
            closeFs();
            if(!veraltet() && activeTab==='verkaeufe') drawVerkaeufe();
          };
        });
      };
      const searchFs = back.querySelector('#vk-search-fs');
      searchFs.addEventListener('input', ()=>{
        const t = searchFs.value.trim().toLowerCase();
        const rows = !t ? filtered : filtered.filter(s=>rowMatches(s,t));
        const tbody = back.querySelector('#vk-fs-table-body');
        tbody.innerHTML = rows.length ? rows.map(rowHTML).join('')
          : `<tr><td colspan="${colCount}" class="muted" style="text-align:center;padding:1rem">Keine Treffer</td></tr>`;
        wireFsRows();
      });
      wireFsRows();
    };

    bodyEl.innerHTML = `
      <div class="toolbar" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem">
        <select class="inp" id="vk-wj-select" style="width:auto">
          ${wjYears.map(y=>`<option value="${y}" ${y===selectedWJYear?'selected':''}>WJ ${y}/${y+1}</option>`).join('')}
        </select>
        <button class="btn btn-ghost btn-sm" id="vk-print-verkaeufe">🖨 Drucken</button>
      </div>
      <p class="muted" style="font-size:.85rem">Einnahmen: <strong style="color:var(--ink)">${fmtEUR(revenue)}</strong> · Kosten: <strong style="color:var(--ink)">${fmtEUR(costSum)}</strong> · Gewinn: <strong style="color:var(--ink)">${fmtEUR(revenue-costSum)}</strong></p>
      ${filtered.length===0 ? emptyState('Keine Einnahmen','Für dieses Wirtschaftsjahr wurden noch keine Einnahmen erfasst.') : `
      <button class="btn btn-primary" id="vk-open-fullscreen" style="width:100%;margin-bottom:.8rem">⛶ Tabelle Vollbild öffnen (${filtered.length})</button>
      <div class="table-wrap" style="margin-bottom:.8rem">
        <table class="data-table data-table-compact">
          <thead><tr><th>Datum</th><th>Alle Produkte</th><th style="text-align:right">Betrag</th><th>Name</th><th></th><th>Geändert</th></tr></thead>
          <tbody>${filtered.map(miniRowHTML).join('')}</tbody>
        </table>
      </div>
      <div class="vk-summary-grid">
        <div class="vk-summary-box">
          <div class="section-h" style="margin:0 0 .3rem">Gesamtmengen</div>
          <table class="vk-summary-table">
            <tbody>
              ${honigCols.map(c=>`<tr><td>${esc(c)}</td><td class="num">${colTotal(c)} Stk</td><td class="num">${fmtKg((gramsForCol(c)*colTotal(c))/1000)} kg</td><td class="num">${fmtEUR(colRevenue(c))}</td></tr>`).join('')}
              <tr class="vk-summary-total-row"><td>Gesamt</td><td class="num">${honigCols.reduce((a,c)=>a+colTotal(c),0)} Stk</td><td class="num">${fmtKg(honigCols.reduce((a,c)=>a+(gramsForCol(c)*colTotal(c))/1000,0))} kg</td><td class="num">${fmtEUR(honigCols.reduce((a,c)=>a+colRevenue(c),0))}</td></tr>
            </tbody>
          </table>
          ${sonstigeCols.length ? `
          <div class="section-h" style="margin:.7rem 0 .3rem">Sonstiges</div>
          <table class="vk-summary-table">
            <tbody>
              ${sonstigeCols.map(c=>`<tr><td>${esc(c)}</td><td class="num">${colTotal(c)} Stk</td><td class="num"></td><td class="num">${fmtEUR(colRevenue(c))}</td></tr>`).join('')}
            </tbody>
          </table>` : ''}
        </div>
      </div>
      `}`;

    document.getElementById('vk-wj-select').onchange = (e)=>{ selectedWJYear=parseInt(e.target.value); drawVerkaeufe(); };
    const printBtn = document.getElementById('vk-print-verkaeufe');
    if(printBtn) printBtn.onclick = () => printVerkaufList(filtered, cols, wj, revenue, sorten);
    const fsBtn = document.getElementById('vk-open-fullscreen');
    if(fsBtn) fsBtn.onclick = openFullscreenTable;
    bodyEl.querySelectorAll('tr[data-edit]').forEach(tr=>{
      tr.onclick = (e) => { if(e.target.closest('[data-del]')) return; openSaleEditModal(sales.find(s=>s.id===tr.dataset.edit)); };
    });
    bodyEl.querySelectorAll('[data-del]').forEach(btn=>{
      btn.onclick = async (e) => {
        e.stopPropagation();
        if(!confirm('Diesen Verkauf wirklich löschen?')) return;
        await api('DELETE','./api/honey_sales/'+btn.dataset.del);
        sales = sales.filter(s=>s.id!==btn.dataset.del);
        if(!veraltet() && activeTab==='verkaeufe') drawVerkaeufe();
      };
    });
  }

  function openSaleEditModal(s){
    if(!s) return;
    const items = s.items.map(it=>({...it})), itemsVorher = JSON.stringify(items);
    const neuZeichnen = () => { if(!veraltet() && activeTab==='verkaeufe') drawVerkaeufe(); };
    const productOptions = [...products].sort((a,b)=>a.sortOrder-b.sortOrder);
    const optionsHTML = (currentId, currentName) => {
      const hasCurrent = productOptions.some(p=>p.id===currentId);
      const placeholderLabel = currentId ? '(gelöschtes Produkt)' : '–';
      const opts = hasCurrent ? productOptions : [{id:currentId||'', name:currentName||placeholderLabel}, ...productOptions];
      return opts.map(p=>`<option value="${esc(p.id)}" ${p.id===currentId?'selected':''}>${esc(p.name)}</option>`).join('');
    };
    const renderItemsList = () => items.map((it,idx)=>`
      <div class="sale-item-row" data-idx="${idx}">
        <select class="inp sale-item-product" data-idx="${idx}">${optionsHTML(it.productId, it.productName)}</select>
        <input class="inp sale-item-qty" data-idx="${idx}" type="number" min="0" value="${it.qty}" title="Menge">
        <input class="inp sale-item-price" data-idx="${idx}" type="text" inputmode="decimal" value="${fmtGeld(it.unitPrice)}" title="Einzelpreis (€)">
        <button type="button" class="btn btn-ghost btn-sm sale-item-del" data-idx="${idx}">✕</button>
      </div>`).join('');

    openModal(`Verkauf bearbeiten — ${fmtDate(s.date)}`, `
      ${field('Datum','date',s.date,true,'date')}
      ${selectField('Kategorie','category',s.category||'',[...(s.category?[]:[['','–']]), ...VERKAUF_CATEGORIES.map(c=>[c,c])])}
      <label class="lbl">Name</label>
      <input class="inp" name="buyerName" type="text" value="${esc(s.buyerName||'')}">
      <label class="lbl" style="margin-top:.6rem">Produkte</label>
      <div id="sale-items-list">${renderItemsList()}</div>
      <button type="button" class="btn btn-ghost btn-sm" id="sale-item-add">+ Produkt</button>
      <label class="lbl" style="margin-top:.6rem">Betrag (€)</label>
      <input class="inp" id="sale-edit-total" name="total" type="text" inputmode="decimal" value="${fmtGeld(s.total)}">
      ${textareaField('Notiz','notes',s.notes)}
    `, async(data,close)=>{
      if(data.total.trim() && isNaN(parseGeld(data.total))) return alert('Der Betrag ist keine gültige Zahl.');
      if(items.some(it=>!it.productId && !it.productName && it.unitPrice)) return alert('Bei einer Position fehlt das Produkt.');
      /* Menge 0: Die Position entfaellt */
      let neueItems = items.filter(it=>(it.productId||it.productName) && it.qty), notes = data.notes;
      if(!data.total.trim() && neueItems.length) return alert('Bitte einen Betrag eingeben (0 für geschenkt).');
      const total = parseGeld(data.total)||0;
      /* Menge x Einzelpreis soll den bezahlten Betrag ergeben (sonst fehlt er in der Auswertung
         je Sorte). Cent-Differenzen aus dem alten Import bleiben, solange nichts geaendert wurde. */
      const summe = neueItems.reduce((a,it)=>a+it.qty*it.unitPrice, 0);
      if(Math.abs(total-s.total)>=0.005 || JSON.stringify(items)!==itemsVorher || Math.abs(total-summe)>=1){
        const adj = applyManualTotalAdjustment(neueItems, total);
        /* Neu verteilt oder Preise von Hand zurueckgesetzt: Der Vermerk der vorigen Verteilung gilt nicht mehr */
        if(s.items.some(it=>it.voll!==undefined)){
          /* Nur ein Teil zurueckgesetzt: Vermerk fuer den Rest neu */
          if(adj.items===neueItems && neueItems.some(it=>it.voll!==undefined))
            adj.note = anpassungsVermerk(neueItems.reduce((a,it)=>a+it.qty*(it.voll ?? it.unitPrice), 0), total);
          notes = notes.split('\n').filter(z=>!/^(Rabatt|Aufpreis): -?\d+,\d\d € \(-?\d+,\d\d € → -?\d+,\d\d €\)$/.test(z.trim())).join('\n');
        }
        neueItems = adj.items;
        if(adj.note) notes = notes ? `${notes}\n${adj.note}` : adj.note;
      }
      const payload = {date:data.date||s.date, category:data.category, buyerName:data.buyerName, items: neueItems, total, notes};
      await api('PUT','./api/honey_sales/'+s.id, payload);
      Object.assign(s, payload, {updatedAt:new Date().toISOString()});
      close(); neuZeichnen();
    }, async(close)=>{
      if(!confirm('Diesen Verkauf wirklich löschen?')) return;
      await api('DELETE','./api/honey_sales/'+s.id);
      sales = sales.filter(x=>x.id!==s.id);
      close(); neuZeichnen();
    }, true);

    const itemsListRoot = document.getElementById('sale-items-list');
    /* Betrag-Feld live um die Differenz aus einer Positions-Aenderung verschieben - Basis ist
       immer der Wert, der aktuell im Feld steht (auch wenn der Nutzer ihn manuell angepasst hat). */
    const adjustTotal = (delta) => {
      if(!delta) return;
      const el = document.getElementById('sale-edit-total');
      if(!el) return;
      el.value = fmtGeld((parseGeld(el.value)||0) + delta);
    };
    const wireItemRows = () => {
      itemsListRoot.querySelectorAll('.sale-item-product').forEach(sel=>{
        sel.onchange = () => {
          const idx = parseInt(sel.dataset.idx);
          const before = items[idx].qty*items[idx].unitPrice;
          const prod = productOptions.find(p=>p.id===sel.value);
          items[idx].productId = sel.value;
          items[idx].productName = prod ? prod.name : '';
          items[idx].unitPrice = prod ? prod.price : 0;
          delete items[idx].voll;
          adjustTotal(items[idx].qty*items[idx].unitPrice - before);
          itemsListRoot.innerHTML = renderItemsList();
          wireItemRows();
        };
      });
      itemsListRoot.querySelectorAll('.sale-item-qty').forEach(inp=>{
        inp.onchange = () => {
          const idx = parseInt(inp.dataset.idx);
          const before = items[idx].qty*items[idx].unitPrice;
          items[idx].qty = parseInt(inp.value)||0;
          adjustTotal(items[idx].qty*items[idx].unitPrice - before);
        };
      });
      itemsListRoot.querySelectorAll('.sale-item-price').forEach(inp=>{
        inp.onchange = () => {
          const idx = parseInt(inp.dataset.idx);
          const before = items[idx].qty*items[idx].unitPrice;
          items[idx].unitPrice = parseGeld(inp.value)||0;
          delete items[idx].voll;
          adjustTotal(items[idx].qty*items[idx].unitPrice - before);
        };
      });
      itemsListRoot.querySelectorAll('.sale-item-del').forEach(btn=>{
        btn.onclick = () => {
          const idx = parseInt(btn.dataset.idx);
          const before = items[idx].qty*items[idx].unitPrice;
          items.splice(idx,1);
          adjustTotal(-before);
          itemsListRoot.innerHTML = renderItemsList();
          wireItemRows();
        };
      });
    };
    wireItemRows();
    document.getElementById('sale-item-add').onclick = () => {
      items.push({productId:'', productName:'', qty:1, unitPrice:0});
      itemsListRoot.innerHTML = renderItemsList();
      wireItemRows();
    };
  }

  /* ---------- Tab: Kosten ---------- */
  function drawKosten(){
    const wjYears = computeWJYears();
    if(!wjYears.includes(selectedWJYear)) selectedWJYear = wjYears[0];
    const wj = wjFromStartYear(selectedWJYear, stichtag);
    const filtered = costs.filter(c=>inWJ(c.date, wj)).sort((a,b)=>b.date.localeCompare(a.date));
    const revenue = sales.filter(s=>inWJ(s.date, wj)).reduce((s,x)=>s+(parseFloat(x.total)||0),0);
    const sum = filtered.reduce((s,x)=>s+(parseFloat(x.amount)||0),0);

    bodyEl.innerHTML = `
      <div class="toolbar" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem">
        <select class="inp" id="vk-wj-select-k" style="width:auto">
          ${wjYears.map(y=>`<option value="${y}" ${y===selectedWJYear?'selected':''}>WJ ${y}/${y+1}</option>`).join('')}
        </select>
        <div style="display:flex;gap:.5rem">
          <button class="btn btn-ghost btn-sm" id="vk-print-kosten">🖨 Drucken</button>
          <button class="btn btn-primary btn-sm" id="vk-add-cost">+ Kosten</button>
        </div>
      </div>
      <p class="muted" style="font-size:.85rem">Einnahmen: <strong style="color:var(--ink)">${fmtEUR(revenue)}</strong> · Kosten: <strong style="color:var(--ink)">${fmtEUR(sum)}</strong> · Gewinn: <strong style="color:var(--ink)">${fmtEUR(revenue-sum)}</strong></p>
      ${filtered.length===0 ? emptyState('Keine Kosten','Für dieses Wirtschaftsjahr wurden noch keine Kosten erfasst.') : `
      <div class="table-wrap">
        <table class="data-table data-table-compact">
          <thead><tr><th>Datum</th><th>Beschreibung</th><th>Lieferant</th><th style="text-align:right">Betrag</th><th>Notiz</th><th></th><th>Geändert</th></tr></thead>
          <tbody>
            ${filtered.map(c=>`
              <tr data-edit="${esc(c.id)}" style="cursor:pointer">
                <td>${fmtDate(c.date)}</td><td>${esc(c.description||'')}</td><td>${esc(c.supplier||'')}</td>
                <td style="text-align:right">${fmtEUR(c.amount)}</td>
                <td class="ellipsis" title="${esc(c.notes||'')}">${esc(c.notes||'')}</td>
                <td><button class="btn btn-ghost btn-sm" data-del="${esc(c.id)}" title="Löschen">🗑</button></td>
                <td class="muted">${fmtDate(c.updatedAt||c.createdAt)}</td>
              </tr>`).join('')}
          </tbody>
          <tfoot><tr><th colspan="3">Summe</th><th style="text-align:right">${fmtEUR(sum)}</th><th colspan="3"></th></tr></tfoot>
        </table>
      </div>`}`;

    document.getElementById('vk-wj-select-k').onchange = (e)=>{ selectedWJYear=parseInt(e.target.value); drawKosten(); };
    document.getElementById('vk-add-cost').onclick = () => openCostEditModal(null);
    const printBtn = document.getElementById('vk-print-kosten');
    if(printBtn) printBtn.onclick = () => printKostenList(filtered, wj, sum);
    bodyEl.querySelectorAll('tr[data-edit]').forEach(tr=>{
      tr.onclick = (e)=>{ if(e.target.closest('[data-del]')) return; openCostEditModal(costs.find(c=>c.id===tr.dataset.edit)); };
    });
    bodyEl.querySelectorAll('[data-del]').forEach(btn=>{
      btn.onclick = async(e)=>{
        e.stopPropagation();
        if(!confirm('Diesen Kosten-Eintrag wirklich löschen?')) return;
        await api('DELETE','./api/honey_costs/'+btn.dataset.del);
        costs = costs.filter(c=>c.id!==btn.dataset.del);
        if(!veraltet() && activeTab==='kosten') drawKosten();
      };
    });
  }

  function openCostEditModal(c){
    const isNew = !c;
    openModal(isNew?'Kosten erfassen':'Kosten bearbeiten', `
      ${field('Datum','date',c?c.date:todayInput(),true,'date')}
      <label class="lbl">Beschreibung</label>
      <input class="inp" name="description" type="text" value="${esc(c?c.description:'')}">
      <label class="lbl">Lieferant</label>
      <input class="inp" name="supplier" type="text" value="${esc(c?c.supplier:'')}">
      <label class="lbl">Betrag (€)</label>
      <input class="inp" name="amount" type="text" inputmode="decimal" value="${c?fmtGeld(c.amount):''}">
      <label class="lbl">Notiz</label>
      <input class="inp" name="notes" type="text" value="${esc(c?c.notes:'')}">
    `, async(data,close,neu)=>{
      if(data.amount.trim() && isNaN(parseGeld(data.amount))) return alert('Der Betrag ist keine gültige Zahl.');
      const amount = parseGeld(data.amount)||0;
      const payload = {date:data.date||c?.date||todayInput(), description:data.description, supplier:data.supplier, amount, notes:data.notes};
      if(isNew){
        const res = await api('POST','./api/honey_costs', {...payload, neueId:neu});
        costs.unshift({id:res.id, ...payload, createdAt:new Date().toISOString(), updatedAt:new Date().toISOString()});
      } else {
        await api('PUT','./api/honey_costs/'+c.id, payload);
        Object.assign(c, payload, {updatedAt:new Date().toISOString()});
      }
      close(); if(!veraltet() && activeTab==='kosten') drawKosten();
    }, isNew?null:async(close)=>{
      if(!confirm('Diesen Kosten-Eintrag wirklich löschen?')) return;
      await api('DELETE','./api/honey_costs/'+c.id);
      costs = costs.filter(x=>x.id!==c.id);
      close(); if(!veraltet() && activeTab==='kosten') drawKosten();
    });
  }

  /* ---------- Tab: Produkte ---------- */
  function drawProdukte(){
    const [stMM,stDD] = stichtag.split('-');
    bodyEl.innerHTML = `
      <div style="border:1px solid var(--line);border-radius:var(--radius);padding:.8rem;margin-bottom:1rem;background:var(--surface)">
        <label class="lbl" style="margin-top:0">Wirtschaftsjahr beginnt am (Tag.Monat)</label>
        <div style="display:flex;gap:.5rem;align-items:center">
          <input class="inp" id="vk-stichtag" type="text" placeholder="01.06." value="${esc(stDD)}.${esc(stMM)}." style="max-width:8rem">
          <button class="btn btn-ghost btn-sm" id="vk-save-stichtag">Speichern</button>
        </div>
      </div>
      <div class="toolbar" style="justify-content:space-between;align-items:center">
        <h2 class="section-h" style="margin:0">Produkte</h2>
        <button class="btn btn-primary btn-sm" id="vk-add-product">+ Produkt</button>
      </div>
      ${(() => {
        const li = (p) => `
          <li class="card" data-edit="${esc(p.id)}" style="cursor:pointer;opacity:${p.active?1:.5}">
            <div class="card-main">
              <div class="card-title">${p.color?`<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${esc(p.color)};border:1px solid var(--line);margin-right:.4rem;vertical-align:middle"></span>`:''}${esc(p.name)}</div>
              <div class="card-sub">${fmtEUR(p.price)}${p.sizeGrams?' · '+p.sizeGrams+'g':''}${p.active?'':' · ausgeblendet'}</div>
            </div>
          </li>`;
        const honigList = products.filter(p=>p.active && p.kind!=='sonstige').sort((a,b)=>a.sortOrder-b.sortOrder);
        const sonstigeList = products.filter(p=>p.active && p.kind==='sonstige').sort((a,b)=>a.sortOrder-b.sortOrder);
        const inactiveList = products.filter(p=>!p.active).sort((a,b)=>a.sortOrder-b.sortOrder);
        return `<ul class="card-list">${honigList.map(li).join('')}</ul>`
          + (sonstigeList.length?`<div class="section-h" style="margin:.9rem 0 .3rem">Weitere Produkte</div><ul class="card-list">${sonstigeList.map(li).join('')}</ul>`:'')
          + (inactiveList.length?`<div class="section-h" style="margin:.9rem 0 .3rem">Deaktivierte Produkte</div><ul class="card-list">${inactiveList.map(li).join('')}</ul>`:'');
      })()}`;

    document.getElementById('vk-save-stichtag').onclick = async () => {
      const raw = document.getElementById('vk-stichtag').value.trim();
      const m = raw.match(/^(\d{1,2})\.(\d{1,2})\.?$/);
      if(!m) return alert('Bitte im Format TT.MM. eingeben, z. B. 01.06.');
      const dd = m[1].padStart(2,'0'), mm = m[2].padStart(2,'0');
      /* 2025 = kein Schaltjahr: der 29.02. taugt nicht als jaehrlicher Stichtag */
      if(+mm<1 || +mm>12 || +dd<1 || +dd>new Date(2025,+mm,0).getDate()) return alert('Dieses Datum gibt es nicht (jedes Jahr). Bitte z. B. 01.06. eingeben.');
      await api('POST','./api/settings',{verkaufStichtag: `${mm}-${dd}`});
      showToast('✅ Stichtag gespeichert');
      if(!veraltet() && activeTab==='produkte') renderVerkauf();
    };
    document.getElementById('vk-add-product').onclick = () => openProductEditModal(null);
    bodyEl.querySelectorAll('[data-edit]').forEach(li=>{
      li.onclick = () => openProductEditModal(products.find(p=>p.id===li.dataset.edit));
    });
  }

  function openProductEditModal(p){
    const isNew = !p;
    const giftChecked = new Set(p&&p.giftSetProductIds||[]);
    /* Deaktivierte, aber zugeordnete Sorten mit anzeigen - sonst fielen sie beim Speichern still raus */
    const giftCandidates = products.filter(x=>(x.active || giftChecked.has(x.id)) && (!p || x.id!==p.id));
    const neuZeichnen = () => { if(!veraltet() && activeTab==='produkte') drawProdukte(); };
    openModal(isNew?'Produkt anlegen':'Produkt bearbeiten', `
      <label class="lbl">Name</label>
      <input class="inp" name="name" type="text" value="${esc(p?p.name:'')}" placeholder="z. B. Frühtracht 500g">
      <label class="lbl">Preis (€)</label>
      <input class="inp" name="price" type="text" inputmode="decimal" value="${p?fmtGeld(p.price):''}">
      <label class="lbl">Glasgröße (g, optional)</label>
      <input class="inp" name="sizeGrams" type="number" min="0" value="${p&&p.sizeGrams?p.sizeGrams:''}">
      <label class="lbl">Kategorie</label>
      <select class="inp" id="vk-product-kind">
        <option value="honig" ${p&&p.kind==='honig'?'selected':''}>🍯 Honigprodukt</option>
        <option value="sonstige" ${(!p||p.kind!=='honig')?'selected':''}>📦 Sonstiges Produkt (immer unten)</option>
      </select>
      <label class="check-item" style="margin-top:.6rem"><input type="checkbox" id="vk-product-active" ${(!p||p.active)?'checked':''}><span>Aktiv (in der Schnellerfassung anzeigen)</span></label>
      <label class="check-item" style="margin-top:.5rem"><input type="checkbox" id="vk-product-color-enabled" ${p&&p.color?'checked':''}><span>Eigene Button-Farbe</span></label>
      <div id="vk-product-color-row" style="margin-top:.4rem${p&&p.color?'':';display:none'}">
        <input class="inp" id="vk-product-color-input" type="color" value="${p&&p.color?esc(p.color):'#ffd43b'}" style="width:4rem;height:2.6rem;padding:.2rem">
      </div>
      <label class="lbl" style="margin-top:.6rem">Geschenkset</label>
      <select class="inp" id="vk-product-giftset">
        <option value="0" ${(!p||!p.giftSetVarieties)?'selected':''}>Nein</option>
        <option value="2" ${p&&p.giftSetVarieties===2?'selected':''}>Ja – 2 Sorten wählbar</option>
        <option value="3" ${p&&p.giftSetVarieties===3?'selected':''}>Ja – 3 Sorten wählbar</option>
      </select>
      <div id="vk-product-giftset-products" style="margin-top:.4rem${p&&p.giftSetVarieties?'':';display:none'}">
        <div class="muted" style="font-size:.85rem;margin-bottom:.3rem">Welche Produkte dürfen für dieses Geschenkset gewählt werden?</div>
        ${giftCandidates.map(c=>`<label class="check-item"><input type="checkbox" value="${esc(c.id)}" ${giftChecked.has(c.id)?'checked':''}><span>${esc(c.name)}${c.active?'':' (deaktiviert)'}</span></label>`).join('')}
      </div>
    `, async(data,close,neu)=>{
      if(!data.name) return alert('Bitte einen Namen eingeben.');
      if(data.price.trim() && isNaN(parseGeld(data.price))) return alert('Der Preis ist keine gültige Zahl.');
      const colorEnabled = document.getElementById('vk-product-color-enabled').checked;
      const color = colorEnabled ? document.getElementById('vk-product-color-input').value : '';
      const kindVal = document.getElementById('vk-product-kind').value;
      const giftSetVarieties = parseInt(document.getElementById('vk-product-giftset').value)||0;
      const giftSetProductIds = giftSetVarieties ? [...document.querySelectorAll('#vk-product-giftset-products input[type=checkbox]:checked')].map(el=>el.value) : [];
      if(giftSetVarieties && giftSetProductIds.length===0) return alert('Bitte mindestens ein Produkt für das Geschenkset auswählen.');
      const payload = { name:data.name, price:parseGeld(data.price)||0, sizeGrams:parseInt(data.sizeGrams)||0, active: document.getElementById('vk-product-active').checked, color, kind: kindVal, giftSetVarieties, giftSetProductIds };
      if(isNew){
        const res = await api('POST','./api/honey_products', {...payload, neueId:neu});
        products.push({id:res.id, ...payload, sortOrder:Math.max(-1,...products.map(x=>x.sortOrder||0))+1, createdAt:new Date().toISOString()});
      } else {
        await api('PUT','./api/honey_products/'+p.id, {...p, ...payload});
        Object.assign(p, payload);
      }
      close(); neuZeichnen();
    }, isNew?null:async(close)=>{
      if(!confirm('Dieses Produkt wirklich löschen? Bereits erfasste Einnahmen bleiben davon unberührt.')) return;
      await api('DELETE','./api/honey_products/'+p.id);
      products = products.filter(x=>x.id!==p.id);
      sales = await apiGet('./api/honey_sales').catch(()=>sales); // Verkaufszeilen tragen jetzt Glasgroesse und Art
      close(); neuZeichnen();
    });
    document.getElementById('vk-product-color-enabled').onchange = (e) => {
      document.getElementById('vk-product-color-row').style.display = e.target.checked ? '' : 'none';
    };
    document.getElementById('vk-product-giftset').onchange = (e) => {
      document.getElementById('vk-product-giftset-products').style.display = e.target.value!=='0' ? '' : 'none';
    };
  }

  drawTab();
}

function printVerkaufList(filtered, cols, wj, revenue, sorten){
  const dateStr = new Date().toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'});
  const rowsHtml = filtered.map(s=>{
    const qtyCells = cols.map(c=>{
      const items=s.items.filter(i=>i.productName===c);
      const q=items.reduce((a,i)=>a+i.qty,0);
      return `<td class="qty">${items.length?q:''}</td>`;
    }).join('');
    return `<tr><td>${fmtDate(s.date)}</td><td>${esc(s.category||'')}</td>${qtyCells}<td>${fmtEUR(s.total)}</td><td>${esc(s.buyerName||'')}</td><td>${esc(s.notes||'')}</td></tr>`;
  }).join('');
  const sortenHtml = (sorten||[]).map(s=>`<tr><td>${esc(s.name)}</td><td>${s.qty}</td><td>${s.kg?fmtKg(s.kg):'–'}</td><td>${fmtEUR(s.revenue)}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Einnahmen ${wj.label}</title>
    <style>
      body{font-family:Arial,sans-serif;margin:1.5cm;color:#000}
      h1{font-size:18px;margin:0 0 .2cm 0}
      h2{font-size:13px;margin:.8cm 0 .2cm 0}
      .sub{font-size:11px;color:#555;margin-bottom:.5cm}
      table{width:100%;border-collapse:collapse;font-size:10px}
      th,td{border:1px solid #999;padding:3px 5px;text-align:left;vertical-align:top}
      th{background:#f0f0f0;font-weight:700}
      .vertical{writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap;text-align:left}
      td.qty{text-align:center}
    </style></head><body>
    <h1>Honig-Einnahmen – Wirtschaftsjahr ${wj.label}</h1>
    <div class="sub">Erstellt: ${dateStr} · Gesamt: ${fmtEUR(revenue)}</div>
    <table><thead><tr><th>Datum</th><th>Kategorie</th>${cols.map(c=>`<th class="vertical">${esc(c)}</th>`).join('')}<th>Betrag</th><th>Name</th><th>Notiz</th></tr></thead>
    <tbody>${rowsHtml}</tbody></table>
    <h2>Je Sorte</h2>
    <table><thead><tr><th>Sorte</th><th>Stück</th><th>kg</th><th>Betrag</th></tr></thead>
    <tbody>${sortenHtml}</tbody></table>
    ${DRUCK_FUSS}
    </body></html>`;
  druckeSeite(html);
}

function printKostenList(filtered, wj, sum){
  const dateStr = new Date().toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'});
  const rowsHtml = filtered.map(c=>`<tr><td>${fmtDate(c.date)}</td><td>${esc(c.description||'')}</td><td>${esc(c.supplier||'')}</td><td>${fmtEUR(c.amount)}</td><td>${esc(c.notes||'')}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Kosten ${wj.label}</title>
    <style>
      body{font-family:Arial,sans-serif;margin:1.5cm;color:#000}
      h1{font-size:18px;margin:0 0 .2cm 0}
      .sub{font-size:11px;color:#555;margin-bottom:.5cm}
      table{width:100%;border-collapse:collapse;font-size:11px}
      th,td{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}
      th{background:#f0f0f0;font-weight:700}
    </style></head><body>
    <h1>Kosten – Wirtschaftsjahr ${wj.label}</h1>
    <div class="sub">Erstellt: ${dateStr} · Summe: ${fmtEUR(sum)}</div>
    <table><thead><tr><th>Datum</th><th>Beschreibung</th><th>Lieferant</th><th>Betrag</th><th>Notiz</th></tr></thead>
    <tbody>${rowsHtml}</tbody></table>
    ${DRUCK_FUSS}
    </body></html>`;
  druckeSeite(html);
}

/* ---------- Archiv ---------- */
/* ============================================================
   Stockwaagen (seit v2.9.88)
   ============================================================ */
const KG = (v, stellen=1) => v==null ? '–' : v.toLocaleString('de-DE', {minimumFractionDigits:stellen, maximumFractionDigits:stellen});
/* Zuwachs mit Vorzeichen (echtes Minus), Kleinkram unter der Anzeigegenauigkeit ist ±0 */
function kgDiff(v, stellen=1) {
  if(v==null) return '–';
  const r = Number(v.toFixed(stellen));
  return (r>0?'+':r<0?'−':'±') + KG(Math.abs(r), stellen);
}
const tagVon = (iso) => new Date(iso+'T12:00:00');
const isoTag = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const tagKurz = (iso) => tagVon(iso).toLocaleDateString('de-DE', {weekday:'short', day:'2-digit', month:'2-digit'});
const tsText = (ts) => fmtDateTime(new Date(ts*1000).toISOString());
/* Ernte, Honigraum, Futter und andere Spruenge hat der Server aus diff schon herausgerechnet */
const tageSumme = (tage) => { const w = tage.filter(t=>t.diff!=null); return w.length ? w.reduce((x,t)=>x+t.diff, 0) : null; };
/* Volk und Standort, die gerade auf der Waage stehen */
const waageVoelker = (w) => w.zeitraeume.filter(z=>!z.toTs);
const waageVolkText = (w) => waageVoelker(w).map(z=>[z.colonyName, z.apiaryName].filter(Boolean).join(' · ')).join(' / ');

const waageHinweise = (x) => x.hinweise.map(h=>`<div class="wa-fehler">⚠ ${esc(h)}</div>`).join('');
/* Abrufabstand [Minuten, Text], wie WAAGEN_INTERVALLE_MIN in server.py */
const WAAGEN_INTERVALLE = [[15,'15 Minuten'],[30,'30 Minuten'],[45,'45 Minuten'],[60,'1 Stunde'],
  ...[2,3,4,6,8,12,24].map(h=>[h*60, h+' Stunden'])];
/* Waagentypen [Wert, Name, Hilfe zur Adresse]. Abruf und Grenzwerte je Typ: WAAGENTYPEN in server.py */
const WAAGEN_TYPEN = [['beelogger', 'Beelogger', 'beelogger-Seite der einzelnen Waage, z. B. https://…/beeloggerD1_1/beelogger_show.php.']];

async function waageAbrufen(id) {
  try {
    const r = await api('POST', `./api/waagen/${id}/abrufen`, {});
    showToast(r.fehler ? '⚠ '+r.fehler : (r.neu ? `⚖️ ${r.neu} neue Messwerte` : '⚖️ Keine neuen Messwerte'), r.fehler?6000:3000);
    return r;
  } catch(e) { showToast('⚠ '+e.message, 6000); return {neu:0, fehler:e.message}; }
}

/* Waage wird einem Volk zugeordnet, haengt aber noch an einem anderen: meist ist sie umgezogen */
async function waageUmhaengen(scaleId, eigeneId, scales) {
  const andere = (await apiGet('./api/colonies?alle=1')).filter(c=>c.scaleId===scaleId && c.id!==eigeneId);
  if(!andere.length) return;
  const name = scales.find(s=>s.id===scaleId)?.name || 'Die Waage';
  if(!confirm(`„${name}“ ist noch zugeordnet: ${andere.map(c=>`${c.name} (${c.apiaryName})`).join(', ')}.\n\nOK = dort entfernen (Waage ist umgezogen)\nAbbrechen = bei beiden lassen`)) return;
  for(const c of andere) await putColony(c, {...c, scaleId:''});
}

/* Volk von der Waagen-Seite aus zuordnen. Achtung, wenn es schon auf einer anderen steht oder hier schon eins steht */
async function volkZuweisen(w, drauf, after) {
  const daten = await formularDaten(()=>Promise.all([apiGet('./api/colonies?alle=1'), apiGet('./api/scales')]));
  if(!daten) return;
  const [alle, waagen] = daten;
  const voelker = alle.filter(c=>c.scaleId!==w.id).sort((a,b)=>a.name.localeCompare(b.name,'de',{numeric:true}));
  if(!voelker.length) return alert('Es gibt kein weiteres Volk.');
  const andere = (c) => c && waagen.find(s=>s.id===c.scaleId);
  const namen = drauf.map(z=>z.colonyName).join(' und ');
  const back = openModal('Volk auf '+w.name, `
    <label class="lbl">Volk</label><select class="inp" name="colonyId"><option value="">— bitte wählen —</option>
      ${[...new Set(voelker.map(c=>c.apiaryName||''))].sort((a,b)=>a.localeCompare(b,'de')).map(ort=>`<optgroup label="${esc(ort||'Ohne Standort')}">${voelker.filter(c=>(c.apiaryName||'')===ort).map(c=>`<option value="${esc(c.id)}">${esc(c.name)}${andere(c)?` (steht auf ${esc(andere(c).name)})`:''}</option>`).join('')}</optgroup>`).join('')}</select>
    <div class="wa-fehler" id="wa-wechsel" role="status"></div>
    ${drauf.length ? selectField(`Zurzeit steht hier ${namen}`,'allein','1',[['1',`${namen} von der Waage nehmen`],['','Bleibt, sie stehen zusammen auf der Waage']]) : ''}`,
    async(data, close)=>{
      const c = voelker.find(c=>c.id===data.colonyId), alt = andere(c);
      if(!c) return alert('Bitte ein Volk auswählen.');
      if(alt && !confirm(`${c.name} steht auf „${alt.name}“.\n\nAuf „${w.name}“ umstellen? „${alt.name}“ ist dann für dieses Volk beendet.`)) return;
      await api('POST', `./api/waagen/${w.id}/zuordnen`, {colonyId:c.id, wechselVon:alt?.id||'', allein:!!data.allein});
      close(); showToast(`⚖️ ${c.name} steht jetzt auf ${w.name}`); after();
    });
  const wahl = back.querySelector('[name=colonyId]');
  wahl.onchange = () => {
    const c = voelker.find(c=>c.id===wahl.value), alt = andere(c);
    back.querySelector('#wa-wechsel').textContent = alt ? `⚠ ${c.name} steht schon auf „${alt.name}“. Beim Speichern wechselt es hierher, seine bisherigen Werte behält es.` : '';
  };
}
async function volkAbnehmen(zeitraeume, after) {
  const namen = zeitraeume.map(z=>z.colonyName).join(' und ');
  if(!confirm(`${namen} von „${zeitraeume[0].scaleName}“ nehmen?\n\nDie bisherigen Werte und Auswertungen bleiben.`)) return;
  try { await api('POST','./api/colonies/bulk-update',{ids:zeitraeume.map(z=>z.colonyId), fields:{scaleId:''}}); after(); }
  catch(e) { alert('Fehler: '+e.message); }
}
async function zuordnungLoeschen(z, after) {
  if(!confirm(`Zuordnung ${z.colonyName} – ${z.scaleName} löschen?\n\nDie Messwerte aus dieser Zeit zählen dann nicht mehr für ${z.colonyName}, bleiben aber bei der Waage.${z.toTs?'':' Steht das Volk nur nicht mehr darauf, nimm stattdessen „von der Waage nehmen“.'}`)) return;
  try { await api('DELETE','./api/waagen_zeitraum/'+z.id); after(); }
  catch(e) { alert('Fehler: '+e.message); }
}
/* Ohne Messwerte gleich ganz weg, sonst die Wahl: Archiv behalten oder alles loeschen */
async function waageLoeschen(w, anzahl, after) {
  const n = anzahl.toLocaleString('de-DE')+(anzahl===1?' Messwert':' Messwerte');
  const ganz = async() => { await api('DELETE','./api/waagen_komplett/'+w.id); showToast(`${w.name} gelöscht`); after(); };
  if(!anzahl) {
    if(!confirm(`Waage „${w.name}“ löschen?${w.zeitraeume.length?`\n\nAuch die Zuordnung zu ${[...new Set(w.zeitraeume.map(z=>z.colonyName))].join(' und ')} verschwindet.`:''}`)) return;
    try { await ganz(); } catch(e) { alert('Fehler: '+e.message); }
    return;
  }
  const back = openModal('Waage löschen', `
    <p>Zu „${esc(w.name)}“ gibt es <strong>${n}</strong>.</p>
    ${w.deletedAt ? '' : '<label class="check-item"><input type="radio" name="art" value="archiv" checked><span>Waage entfernen, Messwerte behalten</span></label>'}
    <label class="check-item"><input type="radio" name="art" value="ganz" ${w.deletedAt?'checked':''}><span>Komplett löschen, auch alle Messwerte</span></label>
    <p class="muted small">Ohne die Messwerte fehlen Zuwachs, Tracht und Kurven der Völker aus dieser Zeit.</p>`,
    async(_, close)=>{
      if(back.querySelector('[name=art]:checked').value==='ganz') {
        if(!confirm(`„${w.name}“ und ${n} endgültig löschen? Das lässt sich nicht rückgängig machen.`)) return;
        close(); await ganz();
      } else { await api('DELETE','./api/scales/'+w.id); close(); showToast(`${w.name} entfernt`); after(); }
    });
  const knopf = back.querySelector('#m-save'); knopf.textContent = 'Löschen'; knopf.className = 'btn btn-danger';
}

/* ---------- Uebersicht: Voelker auf Waagen, darunter die Geraete ---------- */
let waagenTage = 14;
const EINGRIFF_HINWEIS = '* Ernte, Honigraum, Futter oder ein anderer Sprung ist herausgerechnet.';
async function renderWaagen() {
  const veraltet = ansichtBeginnt();
  setHeader('Waagen', true);
  const [waagen, voelker, vergleich] = await Promise.all([apiGet('./api/waagen'), apiGet('./api/waagen_voelker?tage=' + Math.max(8, waagenTage)), apiGet('./api/waagen_vergleich')]);
  if(veraltet()) return;
  voelker.sort((a,b)=>a.name.localeCompare(b.name,'de',{numeric:true}) || a.apiaryName.localeCompare(b.apiaryName,'de'));
  const aktiv = waagen.filter(w=>!w.deletedAt), frueher = waagen.filter(w=>w.deletedAt);
  const drauf = voelker.filter(v=>v.scaleId), ehemals = voelker.filter(v=>!v.scaleId);
  const heuteIso = isoTag(new Date());
  const abIso = (n) => { const d = new Date(); d.setDate(d.getDate()-n+1); return isoTag(d); };
  const standText = (x) => `<div class="muted small">zuletzt ${tsText(x.letzter.ts)}${x.letzter.weight==null?' · Waage leer':''}</div>`;
  const gewicht = (x) => `<div class="wa-gewicht">${x.gewicht && x.letzter.weight!=null ? `${KG(x.gewicht.weight)}<small>kg</small>` : '–'}</div>`;

  const volkKarte = (v) => {
    const mit = drauf.filter(x=>v.scaleId && x.scaleId===v.scaleId && x.id!==v.id).map(x=>x.name).join(', ');
    return `<li class="card wa-card" data-volk="${esc(v.id)}" role="button" tabindex="0">
      <div class="card-main">
        <div class="card-title">${esc(v.name)}</div>
        <div class="card-sub card-sub-wrap">${[v.apiaryName, v.scaleName && '⚖️ '+v.scaleName].filter(Boolean).map(esc).join(' · ')}${mit?` (zusammen mit ${esc(mit)})`:''}</div>
        ${v.scaleId && v.letzter ? `<div class="wa-zeile"><span>heute <strong>${kgDiff(v.tage.find(t=>t.tag===heuteIso)?.diff)}</strong></span><span>7 Tage <strong>${kgDiff(tageSumme(v.tage.filter(t=>t.tag>=abIso(7))))}</strong></span></div>` : ''}
        ${v.tracht ? `<div class="wa-tracht">🌼 ${trachtText(v.tracht)}</div>` : ''}
        ${v.letzter ? standText(v) : '<div class="muted small">Noch keine Messwerte</div>'}
        ${waageHinweise(v)}
      </div>${v.scaleId ? gewicht(v) : ''}</li>`;
  };
  const waageKarte = (w) => `<li class="card wa-card" data-waage="${esc(w.id)}" role="button" tabindex="0">
      <div class="card-main">
        <div class="card-title">${esc(w.name)}</div>
        <div class="card-sub card-sub-wrap">${esc(waageVolkText(w) || (w.deletedAt ? 'entfernt am '+fmtDate(w.deletedAt) : 'keinem Volk zugeordnet'))}</div>
        ${w.letzter ? `<div class="wa-zeile"><span>Akku <strong>${KG(w.letzter.battery,2)} V</strong></span></div>${standText(w)}`
          : `<div class="muted small">${w.url ? 'Noch keine Messwerte' : 'Keine Adresse eingetragen'}</div>`}
        ${waageHinweise(w)}
      </div>${w.deletedAt ? '' : gewicht(w)}</li>`;

  /* Taeglicher Zuwachs: eine Zeile je Tag, eine Spalte je Volk. Ein Waagenwechsel aendert die Spalte nicht */
  const tabelle = () => {
    const tage = Array.from({length:waagenTage}, (_,i)=>{ const d=new Date(); d.setDate(d.getDate()-i); return isoTag(d); });
    const mit = voelker.filter(v=>v.scaleId ? v.gewicht : v.tage.some(t=>t.tag>=tage[tage.length-1]));
    if(!mit.length) return !waagen.length ? '' : `<h2 class="section-h">Täglicher Zuwachs (kg)</h2>
      <p class="muted">Noch keine Tabelle: ${drauf.length ? 'Die Waagen mit Volk haben noch kein Gewicht gemeldet.' : 'Kein Volk steht auf einer Waage.'} Waage unten antippen, dann „+ Volk zuweisen“.</p>`;
    const wert = mit.map(v=>new Map(v.tage.map(t=>[t.tag, t])));
    const zahl = (t) => t ? t.diff : null;
    const zelle = (v) => `<td class="num${v!=null&&v<=-0.5?' wa-minus':''}">${kgDiff(v)}</td>`;
    const zusammen = (werte) => { const da=werte.filter(v=>v!=null); return da.length ? da.reduce((a,b)=>a+b,0) : null; };
    /* Zwei Voelker auf einer Waage: ihr gemeinsames Gewicht zaehlt in "Alle" nur einmal */
    const alle = (z) => zusammen([...new Map(z.filter(Boolean).map(t=>[t.waage, zahl(t)])).values()]);
    const zeilen = tage.map(t=>wert.map(m=>m.get(t)));
    const viele = mit.length>1;
    return `<h2 class="section-h">Täglicher Zuwachs (kg)</h2>
      <select class="inp" id="wa-tage" aria-label="Zeitraum">${[7,14,30,90].map(n=>`<option value="${n}" ${n===waagenTage?'selected':''}>letzte ${n} Tage</option>`).join('')}</select>
      <div class="table-wrap"><table class="data-table data-table-compact wa-tabelle">
        <thead><tr><th>Tag</th>${mit.map(v=>`<th class="num">${esc(v.name)}<small>${esc(v.apiaryName||'–')}</small></th>`).join('')}${viele?'<th class="num">Alle</th>':''}</tr></thead>
        <tbody>
          <tr class="wa-summe"><th scope="row">Summe</th>${wert.map(m=>zelle(zusammen(tage.map(t=>zahl(m.get(t)))))).join('')}${viele?zelle(zusammen(zeilen.map(alle))):''}</tr>
          ${zeilen.map((z,i)=>`<tr><th scope="row">${tage[i]===heuteIso?'heute':tagKurz(tage[i])}</th>${z.map(t=>t?.eingriff?`<td class="num muted">${kgDiff(t.diff)}*</td>`:zelle(t?.diff)).join('')}${viele?zelle(alle(z)):''}</tr>`).join('')}
        </tbody></table></div>
      <p class="muted small">Letztes Gewicht des Tages minus letztes Gewicht des Vortags. „–“: an einem der beiden Tage fehlt das Gewicht, oder die Waage wurde gewechselt.${zeilen.flat().some(t=>t?.eingriff)?' '+EINGRIFF_HINWEIS:''}</p>`;
  };

  /* Saison nebeneinander: Eingriffe und Spruenge sind herausgerechnet */
  const vergleichHTML = () => {
    const z = vergleich.voelker.map(x=>({...x, v:voelker.find(v=>v.id===x.id)})).filter(x=>x.v).sort((a,b)=>b.kg-a.kg);
    return !z.length ? '' : `<h2 class="section-h">Saison ${vergleich.jahr} im Vergleich</h2>
      <div class="table-wrap"><table class="data-table data-table-compact wa-tabelle">
        <thead><tr><th>Volk</th><th class="num">Zuwachs kg</th><th class="num">Tracht&shy;tage</th><th class="num">Bester Tag</th><th class="num">Tage mit Daten</th></tr></thead>
        <tbody>${z.map(x=>`<tr><th scope="row">${esc(x.v.name)}</th><td class="num"><strong>${kgDiff(x.kg)}</strong></td><td class="num">${x.trachttage}</td><td class="num">${x.besterKg>0?`${kgDiff(x.besterKg)}<small class="wa-klein">${tagKurz(x.besterTag)}</small>`:'–'}</td><td class="num">${x.tage}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted small">März bis September. Ernte, Honigräume, Futter und andere Sprünge sind herausgerechnet.</p>`;
  };

  const liste = (titel, karten) => karten.length ? `<h2 class="section-h">${titel}</h2><ul class="card-list">${karten.join('')}</ul>` : '';
  app.innerHTML = `
    <div class="toolbar">${aktiv.some(w=>w.url)?'<button class="btn btn-ghost" id="wa-abrufen">↻ Jetzt abrufen</button>':''}
      ${waagen.length?'<button class="btn btn-ghost" id="wa-archiv">📊 Archiv</button>':''}</div>
    ${tabelle()}
    ${liste('Völker auf Waagen', drauf.map(volkKarte))}
    ${liste('Früher auf einer Waage', ehemals.map(volkKarte))}
    ${vergleichHTML()}
    ${liste('Waagen', aktiv.map(waageKarte)) || emptyState('Noch keine Waagen','Trage deine erste beelogger-Waage ein.')}
    <button class="btn btn-ghost block" id="wa-neu">+ Waage</button>
    ${liste('Frühere Waagen', frueher.map(waageKarte))}`;

  $('#wa-neu').onclick = () => scaleForm(null, ()=>{ if(nav.view==='waagen') renderWaagen(); });
  const archiv = $('#wa-archiv');
  if(archiv) archiv.onclick = () => go('waagenarchiv', {archivJahr:undefined, from:'waagen', fromParams:{from:nav.from, fromParams:nav.fromParams, restoreScrollY:window.scrollY}});
  const ab = $('#wa-abrufen');
  if(ab) ab.onclick = async () => {
    ab.disabled = true;
    let neu = 0; const fehler = [];
    for(const w of aktiv.filter(w=>w.url)) {
      try { const r = await api('POST', `./api/waagen/${w.id}/abrufen`, {}); neu += r.neu; if(r.fehler) fehler.push(w.name); }
      catch(_) { fehler.push(w.name); }
    }
    showToast(`⚖️ ${neu} neue Messwerte${fehler.length?` · ⚠ Fehler bei ${fehler.join(', ')}`:''}`, fehler.length?6000:3000);
    if(nav.view==='waagen') renderWaagen();
  };
  const sel = $('#wa-tage');
  if(sel) sel.onchange = () => { waagenTage = +sel.value; renderWaagen(); };
  app.querySelectorAll('.wa-card').forEach(el=>{
    const auf = () => waageOeffnen({volkId:el.dataset.volk, waageId:el.dataset.waage}, 'waagen', {from:nav.from, fromParams:nav.fromParams, restoreScrollY:window.scrollY});
    el.onclick = auf;
    el.onkeydown = (e) => { if(e.key==='Enter'||e.key===' '){ e.preventDefault(); auf(); } };
  });
}
/* Kurven eines Volks (volkId) oder eines Geraets (waageId) */
function waageOeffnen(ziel, from, fromParams) {
  go('waage', {volkId:undefined, waageId:undefined, ...ziel, waageArt:undefined, waageVersatz:undefined, from, fromParams});
}

/* ---------- Kurven: ein Volk ueber alle seine Waagen oder ein einzelnes Geraet ---------- */
const WAAGE_ARTEN = [['woche','Woche'],['monat','Monat'],['saison','Saison'],['jahr','Jahr']];
/* Zeitraum als [von, bis) in Sekunden; versatz 0 = laufender, 1 = davor ... */
function waageZeitraum(art, versatz) {
  const h = new Date(), j = h.getFullYear();
  const datum = { woche: [new Date(j,h.getMonth(),h.getDate()-6-7*versatz), new Date(j,h.getMonth(),h.getDate()+1-7*versatz)],
    monat: [new Date(j,h.getMonth()-versatz,1), new Date(j,h.getMonth()-versatz+1,1)],
    saison: [new Date(j-versatz,2,1), new Date(j-versatz,9,1)],
    jahr: [new Date(j-versatz,0,1), new Date(j-versatz+1,0,1)] }[art];
  const [a, b] = datum, letzter = new Date(b.getTime()-3600000);
  const text = art==='jahr' ? String(a.getFullYear()) : art==='saison' ? 'März – Sept. '+a.getFullYear()
    : art==='monat' ? a.toLocaleDateString('de-DE',{month:'long',year:'numeric'})
    : `${fmtDateShort(a)} – ${fmtDate(letzter)}`;
  return {von:a.getTime()/1000, bis:b.getTime()/1000, text};
}
/* Der juengste Zeitraum, in dem es Messwerte gibt */
function waageVersatzFuer(art, ts) {
  for(let v=0; v<600; v++) if(waageZeitraum(art, v).von<=ts) return v;
  return 0;
}

async function renderWaage() {
  const veraltet = ansichtBeginnt();
  setHeader('Waage', true);
  const volk = !!nav.volkId, pfad = volk ? './api/waagen_voelker' : './api/waagen';
  const alle = await apiGet(pfad + (volk?'?tage=1':''));
  if(veraltet()) return;
  const w = alle.find(x=>x.id===(nav.volkId||nav.waageId));
  if(!w) { app.innerHTML = volk ? emptyState('Noch keine Messwerte','Dieses Volk steht auf keiner Waage.') : emptyState('Waage nicht gefunden','Sie wurde inzwischen gelöscht.'); return; }
  const art = nav.waageArt || 'woche';
  const versatz = nav.waageVersatz ?? (w.letzter ? waageVersatzFuer(art, w.letzter.ts) : 0);
  const zr = waageZeitraum(art, versatz);
  const auswertJahr = new Date((zr.bis-3600)*1000).getFullYear();
  const [d, a] = await Promise.all([apiGet(`${pfad}/${w.id}?von=${zr.von}&bis=${zr.bis}`), volk ? apiGet(`${pfad}/${w.id}/auswertung?jahr=${auswertJahr}`) : null]);
  if(veraltet()) return;
  setHeader(w.name, true);

  const zeige = (a, v) => { nav.waageArt=a; nav.waageVersatz=v; renderWaage(); };
  const gewichte = d.punkte.filter(p=>p[1]!=null);
  const zuwachs = tageSumme(d.tage);
  const beste = d.tage.filter(t=>t.diff!=null).sort((a,b)=>b.diff-a.diff)[0];
  const kachel = (titel, wert, zusatz='') => `<div class="wa-kachel"><span>${titel}</span><strong>${wert}</strong><small>${zusatz}</small></div>`;
  const jahre = [];
  if(d.messwerte.anzahl) for(let j=new Date(d.messwerte.bis*1000).getFullYear(); j>=new Date(d.messwerte.von*1000).getFullYear(); j--) jahre.push(j);
  const letztes = d.tage[d.tage.length-1];
  const drauf = d.zeitraeume.filter(z=>!z.toTs);   // laufende Zuordnungen

  app.innerHTML = `
    <div class="card wa-kopf"><div class="card-main">
      <div class="card-title">${esc(volk ? [w.apiaryName, w.scaleName ? '⚖️ '+w.scaleName : 'zurzeit ohne Waage'].filter(Boolean).join(' · ') : waageVolkText(w) || (w.deletedAt?'Entfernte Waage':'Keinem Volk zugeordnet'))}</div>
      <div class="muted small">${w.letzter?'zuletzt '+tsText(w.letzter.ts)+(w.letzter.weight==null?' · Waage leer':''):'Noch keine Messwerte'}</div>
      ${waageHinweise(w)}
    </div></div>
    <div class="toolbar wa-menue">
      ${volk||w.deletedAt?'':'<button class="btn btn-primary btn-sm" id="wa-zuweisen">+ Volk zuweisen</button>'}
      ${drauf.length?`<button class="btn btn-ghost btn-sm" id="wa-abnehmen">${drauf.length>1?'Alle Völker':'Volk'} von der Waage nehmen</button>`:''}
      ${volk||w.deletedAt?'':'<button class="btn btn-ghost btn-sm" id="wa-bearbeiten">Bearbeiten</button>'}
      ${volk?'':'<button class="btn btn-danger btn-sm" id="wa-loeschen">Waage löschen</button>'}
    </div>
    <div class="wa-arten" role="group" aria-label="Zeitraum">${WAAGE_ARTEN.map(([k,t])=>`<button class="btn btn-sm ${k===art?'btn-primary':'btn-ghost'}" data-art="${k}" aria-pressed="${k===art}">${t}</button>`).join('')}</div>
    <div class="wa-blaettern">
      <button class="btn btn-ghost btn-sm" id="wa-zurueck" aria-label="Früher">‹</button>
      <strong>${zr.text}</strong>
      <button class="btn btn-ghost btn-sm" id="wa-vor" aria-label="Später" ${versatz<=0?'disabled':''}>›</button>
    </div>
    ${d.punkte.length ? `
      <div class="wa-kacheln">
        ${kachel('Zuwachs', kgDiff(zuwachs)+' kg', 'ohne Eingriffe')}
        ${kachel('Bester Tag', beste&&beste.diff>0 ? kgDiff(beste.diff)+' kg' : '–', beste&&beste.diff>0 ? tagKurz(beste.tag) : '')}
        ${kachel('Gewicht', letztes?KG(letztes.gewicht)+' kg':'–', letztes?tagKurz(letztes.tag):'')}
      </div>
      <div id="wa-k-gewicht"></div><div id="wa-k-tage"></div><div id="wa-k-temp"></div><div id="wa-k-akku"></div>
      ${d.tage.length?`<details class="wa-details"><summary>Tageswerte als Tabelle</summary>
        <div class="table-wrap"><table class="data-table data-table-compact wa-tabelle"><thead><tr><th>Tag</th><th class="num">Gewicht kg</th><th class="num">Zuwachs kg</th></tr></thead>
        <tbody>${[...d.tage].reverse().map(t=>`<tr><th scope="row">${tagKurz(t.tag)}</th><td class="num">${KG(t.gewicht,2)}</td><td class="num${t.eingriff?' muted':t.diff<=-0.5?' wa-minus':''}">${kgDiff(t.diff,2)}${t.eingriff?'*':''}</td></tr>`).join('')}</tbody></table></div>${d.tage.some(t=>t.eingriff)?`<p class="muted small">${EINGRIFF_HINWEIS}</p>`:''}</details>`:''}`
      : emptyState('Keine Messwerte','In diesem Zeitraum wurde nichts gemeldet.')}
    ${volk ? waageAuswertung(w, a) : ''}
    ${d.ereignisse.length ? `<h2 class="section-h">Eingriffe im Zeitraum</h2>
      <ul class="card-list">${[...d.ereignisse].reverse().map(e=>`<li class="card"><div class="card-main"><div class="muted small">${tagKurz(e.tag)}${!volk&&e.volk?' · '+esc(e.volk):''}</div><div class="wa-text">${esc(e.text)}</div></div></li>`).join('')}</ul>` : ''}
    <h2 class="section-h">${volk?'Waagen dieses Volks':'Völker auf dieser Waage'}</h2>
    ${d.zeitraeume.length ? `<ul class="card-list">${d.zeitraeume.map(z=>`<li class="card"><div class="card-main">
        <div class="card-title">${esc(volk ? z.scaleName : z.colonyName)}</div>
        <div class="card-sub card-sub-wrap">${esc(z.apiaryName||'–')}${z.queenYear?` · Kö ${esc(z.queenYear)}${z.queenNr?' Nr. '+esc(z.queenNr):''}`:''}</div>
        <div class="muted small">${tsText(z.fromTs)} – ${z.toTs?tsText(z.toTs):'heute'}</div>
        <div class="toolbar wa-zeit"><button class="btn btn-ghost btn-sm" data-zeitraum="${esc(z.id)}">Zeitraum ändern</button>
          ${!z.toTs&&drauf.length>1?`<button class="btn btn-ghost btn-sm" data-abnehmen="${esc(z.id)}">Von der Waage nehmen</button>`:''}
          <button class="btn btn-ghost btn-sm" data-weg="${esc(z.id)}">Löschen</button></div></div></li>`).join('')}</ul>`
      : '<p class="muted small">Noch keins. Mit „+ Volk zuweisen“ oben stellst du eins darauf.</p>'}
    ${jahre.length?`<h2 class="section-h">Archiv</h2>
      <p class="muted small">${d.messwerte.anzahl.toLocaleString('de-DE')} Messwerte seit ${tsText(d.messwerte.von)}. Jahresblatt mit Kalender und Tageswerten, dort lassen sich auch Messwerte löschen:</p>
      <div class="toolbar">${jahre.map(j=>`<button class="btn btn-primary btn-sm" data-blatt="${j}">📊 ${j} ansehen</button>`).join('')}</div>
      <p class="muted small">Export mit Volk, Standort und Waage für LibreOffice/Excel:</p>
      <div class="toolbar">${jahre.map(j=>`<a class="btn btn-ghost btn-sm" href="${pfad}/${esc(w.id)}/export.csv?jahr=${j}" download>⬇ ${j} (.csv)</a>`).join('')}</div>`:''}
    ${safeHttpUrl(w.url)?`<a class="btn btn-ghost block" href="${esc(safeHttpUrl(w.url))}" target="_blank" rel="noopener">beelogger-Seite öffnen ↗</a>`:''}`;

  if(d.punkte.length) {
    /* Ueber Monate verschmiert der Tagesgang Temperatur und Akku zu einem Balken: dort Tagesmittel */
    const lang = art==='saison' || art==='jahr';
    const reihe = (nr) => {
      if(!lang) return d.punkte.map(p=>[p[0],p[nr]]);
      const m = new Map();
      for(const p of d.punkte) if(p[nr]!=null) { const t=isoTag(new Date(p[0]*1000)); (m.get(t)||m.set(t,[]).get(t)).push(p[nr]); }
      return [...m].map(([t,w])=>[tagVon(t)/1000, w.reduce((a,b)=>a+b,0)/w.length]);
    };
    const mittel = lang ? ', Tagesmittel' : '';
    const nebenluecke = lang ? 1.5*86400 : Math.max(6*3600, 3*d.schritt);
    const basis = {von:zr.von, bis:zr.bis, art, luecke:Math.max(6*3600, 3*d.schritt)};
    if(gewichte.length) waageKurve('#wa-k-gewicht', {...basis, titel:'Gewicht (kg)', punkte:d.punkte.map(p=>[p[0],p[1]]), farbe:'var(--wa-gewicht)', stellen:2, einheit:'kg', hoehe:210, ereignisse:d.ereignisse});
    if(d.tage.some(t=>t.diff!=null)) waageBalken('#wa-k-tage', {...basis, titel:'Zuwachs pro Tag (kg)', tage:d.tage});
    if(d.punkte.some(p=>p[2]!=null)) waageKurve('#wa-k-temp', {...basis, luecke:nebenluecke, titel:'Außentemperatur (°C)'+mittel, nurTag:lang, punkte:reihe(2), farbe:'var(--wa-temp)', stellen:1, einheit:'°C', hoehe:140});
    if(d.punkte.some(p=>p[3]!=null)) waageKurve('#wa-k-akku', {...basis, luecke:nebenluecke, titel:'Akku (V)'+mittel, nurTag:lang, punkte:reihe(3), farbe:'var(--ink-soft)', stellen:2, einheit:'V', hoehe:120, minSpanne:0.4});
  }
  app.querySelectorAll('[data-art]').forEach(b=>b.onclick=()=>zeige(b.dataset.art, w.letzter?waageVersatzFuer(b.dataset.art, Math.min(w.letzter.ts, zr.bis-1)):0));
  $('#wa-zurueck').onclick = () => zeige(art, versatz+1);
  $('#wa-vor').onclick = () => zeige(art, versatz-1);
  const leer = $('#wa-leergewicht');
  if(leer) leer.onclick = () => beuteForm(w.id, ()=>{ if(nav.view==='waage') renderWaage(); });
  app.querySelectorAll('[data-stockkarte]').forEach(b=>b.onclick=()=>go('colony', {colonyId:w.id, apiaryId:w.apiaryId, from:'waage', fromParams:{volkId:w.id, waageId:undefined, waageArt:art, waageVersatz:versatz, from:nav.from, fromParams:nav.fromParams, restoreScrollY:window.scrollY}}));
  app.querySelectorAll('[data-blatt]').forEach(b=>b.onclick=()=>blattOeffnen({volkId:nav.volkId, waageId:nav.waageId}, +b.dataset.blatt, 'waage',
    {volkId:nav.volkId, waageId:nav.waageId, waageArt:art, waageVersatz:versatz, from:nav.from, fromParams:nav.fromParams, restoreScrollY:window.scrollY}));
  const bearb = $('#wa-bearbeiten');
  if(bearb) bearb.onclick = () => scaleForm(w, ()=>{ if(nav.view==='waage') renderWaage(); });
  const neu = () => { if(nav.view==='waage') renderWaage(); };
  const zu = $('#wa-zuweisen'), ab = $('#wa-abnehmen'), weg = $('#wa-loeschen');
  if(zu) zu.onclick = () => volkZuweisen(w, drauf, neu);
  if(ab) ab.onclick = () => volkAbnehmen(drauf, neu);
  if(weg) weg.onclick = () => waageLoeschen(w, d.messwerte.anzahl, ()=>{ if(nav.view==='waage') backBtn.click(); });
  app.querySelectorAll('[data-abnehmen]').forEach(b=>b.onclick=()=>volkAbnehmen(drauf.filter(z=>z.id===b.dataset.abnehmen), neu));
  app.querySelectorAll('[data-weg]').forEach(b=>b.onclick=()=>zuordnungLoeschen(d.zeitraeume.find(z=>z.id===b.dataset.weg), neu));
  app.querySelectorAll('[data-zeitraum]').forEach(b=>b.onclick=()=>zeitraumForm(d.zeitraeume.find(z=>z.id===b.dataset.zeitraum)));
}

/* ---------- Auswertung eines Volks ---------- */
const trachtText = (t) => `Tracht ${t.laeuft ? 'läuft seit '+tagKurz(t.von) : tagKurz(t.von)+' – '+tagKurz(t.bis)}: <strong>${kgDiff(t.kg)} kg</strong> an ${t.trachttage} Trachttagen`;
const MONATE_LANG = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
const wertZeile = (titel, text, zusatz='') => `<li class="card"><div class="card-main"><div class="muted small">${titel}</div><div class="wa-text">${text}</div></div>${zusatz}</li>`;
/* Auffaelligkeiten und Trachten eines Jahres als Karten */
function jahresKarten(a, zusatz='') {
  const karten = [];
  for(const x of [...a.auffaellig].reverse()) karten.push(wertZeile(tsText(x.ts),
    `${x.art==='schwarm' ? '🐝 <strong>Schwarmverdacht:</strong> ' : '❓ '}plötzlich <strong>${kgDiff(x.kg)} kg</strong>, ohne Eintrag in der Stockkarte`,
    zusatz));
  for(const t of [...a.trachten].reverse()) karten.push(wertZeile(t.laeuft ? '🌼 läuft gerade' : '🌼 beendet', `${trachtText(t)}<br>Bester Tag ${kgDiff(t.besterKg)} kg am ${tagKurz(t.besterTag)}`));
  return karten;
}
function waageAuswertung(w, a) {
  const karten = jahresKarten(a, w.apiaryId ? '<button class="btn btn-ghost btn-sm" data-stockkarte>Stockkarte</button>' : '');
  const f = w.futter;   /* Stand heute, unabhaengig vom gewaehlten Zeitraum */
  const futter = !f ? '' : `<h2 class="section-h">Futter heute</h2><ul class="card-list">${wertZeile('🍬 Verbrauch und Vorrat', [
      f.verbrauch ? `Verbrauch der letzten 4 Wochen: <strong>${KG(f.verbrauch*30)} kg im Monat</strong> (${KG(f.verbrauch*1000,0)} g am Tag)` : w.tracht ? 'Kein Verbrauch, die Tracht läuft.' : 'Verbrauch: noch zu wenige Tage mit Messwerten.',
      f.vorrat!=null ? `Vorrat etwa <strong>${KG(f.vorrat)} kg</strong>${f.reichtBis ? `, reicht bei gleichem Verbrauch bis ${fmtDate(f.reichtBis)}.${[9,10,11,0,1].includes(new Date().getMonth()) ? ' Mit Brut ab Februar steigt der Verbrauch.' : ''}` : ''}` : f.leerGewicht ? 'Vorrat: zurzeit kein Gewicht.' : f.fehlt?.length ? `Für den Vorrat noch nicht gewogen: ${f.fehlt.map(esc).join(', ')}.` : 'Für den Vorrat fehlt das Leergewicht.'].join('<br>'),
    w.apiaryId ? `<button class="btn btn-ghost btn-sm" id="wa-leergewicht">Leergewicht</button>` : '')}</ul>`;
  const s = a.saison;
  if(!s.tage && !a.monate.length && !karten.length) return futter;
  return `${futter}<h2 class="section-h">Auswertung ${a.jahr}</h2>
    ${s.tage ? `<div class="wa-kacheln">
      <div class="wa-kachel"><span>Saison</span><strong>${kgDiff(s.kg)} kg</strong><small>März – Sept.</small></div>
      <div class="wa-kachel"><span>Trachttage</span><strong>${s.trachttage}</strong><small>ab 0,5 kg</small></div>
      <div class="wa-kachel"><span>Bester Tag</span><strong>${s.besterKg>0?kgDiff(s.besterKg)+' kg':'–'}</strong><small>${s.besterKg>0?tagKurz(s.besterTag):''}</small></div></div>` : ''}
    ${karten.length ? `<ul class="card-list">${karten.join('')}</ul>` : ''}
    ${a.monate.length ? `<details class="wa-details"><summary>Zuwachs und Verbrauch je Monat</summary><div class="table-wrap"><table class="data-table data-table-compact wa-tabelle">
      <thead><tr><th>Monat</th><th class="num">kg</th><th class="num">Tage mit Daten</th></tr></thead>
      <tbody>${a.monate.map(m=>`<tr><th scope="row">${MONATE_LANG[m.monat-1]}</th><td class="num${m.kg<=-0.5?' wa-minus':''}">${kgDiff(m.kg)}</td><td class="num">${m.tage}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
    <p class="muted small">Ernte, Honigräume, Futter und andere Sprünge sind herausgerechnet, der Zuwachs des Tages bleibt.</p>`;
}

/* ---------- Archiv: ein Jahr, alle Voelker (seit v3.0.04) ---------- */
function blattOeffnen(ziel, jahr, from, fromParams) {
  go('waagenblatt', {volkId:undefined, waageId:undefined, ...ziel, blattJahr:jahr, blattTag:undefined, from, fromParams});
}
const tsTag = (ts) => fmtDate(isoTag(new Date(ts*1000)));
const tageText = (a, b) => tsTag(a)===tsTag(b) ? tsTag(a) : `${tsTag(a)} – ${tsTag(b)}`;
const werteText = (n) => n.toLocaleString('de-DE')+(n===1?' Messwert':' Messwerte');
async function renderWaagenArchiv() {
  const veraltet = ansichtBeginnt();
  setHeader('Waagen-Archiv', true);
  const d = await apiGet('./api/waagen_archiv'+(nav.archivJahr?'?jahr='+nav.archivJahr:''));
  if(veraltet()) return;
  const v = [...d.voelker].sort((a,b)=>!!b.tage-!!a.tage || b.kg-a.kg);
  const gewertet = v.filter(x=>x.tage), bester = gewertet.filter(x=>x.besterKg>0).sort((a,b)=>b.besterKg-a.besterKg)[0];
  const max = Math.max(1, ...gewertet.map(x=>x.kg));
  const nr = d.jahre.indexOf(d.jahr), kachel = (t, w, z='') => `<div class="wa-kachel"><span>${t}</span><strong>${w}</strong><small>${z}</small></div>`;
  const karte = (x) => `<li class="card wa-card" data-volk="${esc(x.id)}" role="button" tabindex="0"><div class="card-main">
      <div class="card-title">${esc(x.name)}${x.status?` <span class="badge">${x.status}</span>`:''}</div>
      <div class="card-sub card-sub-wrap">${[x.orte.join(' → '), '⚖️ '+x.waagen.join(' → ')].filter(Boolean).map(esc).join(' · ')}</div>
      ${x.tage ? `<div class="wa-balken"><i style="width:${Math.max(0, x.kg/max*100).toFixed(1)}%"></i></div>
      <div class="wa-zeile"><span>Trachttage <strong>${x.trachttage}</strong></span><span>bester Tag <strong>${x.besterKg>0?kgDiff(x.besterKg)+' kg':'–'}</strong>${x.besterKg>0?' am '+tagKurz(x.besterTag):''}</span></div>
      <div class="wa-zeile"><span>Vorjahr <strong>${x.vorjahr?kgDiff(x.vorjahr.kg)+' kg':'–'}</strong>${x.vorjahr?` an ${x.vorjahr.tage} Tagen`:''}</span></div>` : ''}
      <div class="muted small">${tsTag(x.von)} – ${tsTag(x.bis)} · ${x.tage ? `${x.tage} ${x.tage===1?'Tag':'Tage'} gewertet` : 'keine Saisonwerte'}</div>
    </div>${x.tage?`<div class="wa-gewicht">${kgDiff(x.kg)}<small>kg</small></div>`:''}</li>`;
  app.innerHTML = `
    <div class="wa-blaettern">
      <button class="btn btn-ghost btn-sm" id="ar-zurueck" aria-label="Früheres Jahr" ${nr>=d.jahre.length-1?'disabled':''}>‹</button>
      <strong>${d.jahr}</strong>
      <button class="btn btn-ghost btn-sm" id="ar-vor" aria-label="Späteres Jahr" ${nr<=0?'disabled':''}>›</button>
    </div>
    ${gewertet.length ? `<div class="wa-kacheln">
      ${kachel('Völker', d.voelker.length, 'mit Daten')}
      ${kachel('Bestes Volk', kgDiff(v[0].kg)+' kg', esc(v[0].name))}
      ${kachel('Bester Tag', bester?kgDiff(bester.besterKg)+' kg':'–', bester?esc(bester.name)+', '+tagKurz(bester.besterTag):'')}</div>` : ''}
    <h2 class="section-h">Völker ${d.jahr}</h2>
    ${v.length ? `<ul class="card-list">${v.map(karte).join('')}</ul>
      <p class="muted small">Zuwachs von März bis September. Ernte, Honigräume, Futter und andere Sprünge sind herausgerechnet. Antippen öffnet das Jahresblatt.</p>`
      : `<p class="muted">Für ${d.jahr} gehören keine Messwerte zu einem Volk. Weise der Waage ein Volk zu (Seite der Waage, „+ Volk zuweisen“). Stand es dort schon früher, setze den Beginn mit „Zeitraum ändern“ zurück, dann zählen die alten Messwerte mit.</p>`}
    ${d.ohneVolk.length ? `<h2 class="section-h">Messwerte ohne Volk</h2>
      <ul class="card-list">${d.ohneVolk.map(x=>`<li class="card wa-card" data-waage="${esc(x.id)}" role="button" tabindex="0"><div class="card-main">
        <div class="card-title">⚖️ ${esc(x.name)}${x.entfernt?' <span class="badge">entfernt</span>':''}</div>
        <div class="muted small">${werteText(x.anzahl)}, ${tageText(x.von, x.bis)}</div></div></li>`).join('')}</ul>
      <p class="muted small">Zum Beispiel Tests oder Zeiten im Lager. Sie zählen in keiner Saison mit.</p>` : ''}
    ${d.sperren.length ? `<h2 class="section-h">Gelöschte Zeiträume</h2>
      <ul class="card-list">${d.sperren.map(s=>`<li class="card"><div class="card-main">
        <div class="card-title">${esc(s.name)}</div>
        <div class="card-sub card-sub-wrap">${tageText(s.fromTs, s.toTs-1)}</div>
        <div class="muted small">${werteText(s.anzahl)}, gelöscht am ${fmtDate(s.createdAt)}</div></div>
        ${s.aufhebbar?`<button class="btn btn-ghost btn-sm" data-sperre="${esc(s.id)}">Wieder holen</button>`:''}</li>`).join('')}</ul>
      <p class="muted small">Diese Zeiträume überspringt BeeTown beim Abruf. „Wieder holen“ lädt die Werte neu, solange sie auf der beelogger-Seite stehen.</p>` : ''}`;
  const jahrZeigen = (j) => { nav.archivJahr = j; renderWaagenArchiv(); };
  $('#ar-zurueck').onclick = () => jahrZeigen(d.jahre[nr+1]);
  $('#ar-vor').onclick = () => jahrZeigen(d.jahre[nr-1]);
  app.querySelectorAll('.wa-card').forEach(el=>{
    const auf = () => blattOeffnen({volkId:el.dataset.volk, waageId:el.dataset.waage}, d.jahr, 'waagenarchiv',
      {archivJahr:d.jahr, from:nav.from, fromParams:nav.fromParams, restoreScrollY:window.scrollY});
    el.onclick = auf;
    el.onkeydown = (e) => { if(e.key==='Enter'||e.key===' '){ e.preventDefault(); auf(); } };
  });
  app.querySelectorAll('[data-sperre]').forEach(b=>b.onclick=async()=>{
    const s = d.sperren.find(x=>x.id===b.dataset.sperre);
    if(!confirm(`Messwerte von ${s.name} wieder holen?\n\n${tageText(s.fromTs, s.toTs-1)}`)) return;
    b.disabled = true;
    try {
      const r = await api('POST', `./api/waagen_sperre/${s.id}/aufheben`, {});
      if(r.fehler) alert(`Nicht geholt: ${r.fehler}. Der Zeitraum bleibt gesperrt.`);
      else showToast(r.neu ? `⚖️ ${werteText(r.neu)} geholt` : 'Auf der beelogger-Seite stehen dafür keine Werte mehr', 4000);
    } catch(e) { alert('Fehler: '+e.message); }
    if(nav.view==='waagenarchiv') renderWaagenArchiv();
  });
}

/* ---------- Jahresblatt: ein Volk oder eine Waage, ein Jahr ---------- */
/* Farbstufen des Kalenders [ab kg, Klasse, Legende]; ab 0,5 kg zaehlt der Server einen Trachttag */
const KAL_STUFEN = [[3,'p4','ab 3'],[1.5,'p3','1,5 – 3'],[0.5,'p2','0,5 – 1,5'],[0.15,'p1','bis 0,5'],[-0.15,'n','um 0'],[-0.5,'m1','bis −0,5'],[-Infinity,'m2','unter −0,5']];
const kalKlasse = (v) => KAL_STUFEN.find(([ab])=>v>=ab)[1];
async function renderWaagenblatt() {
  const veraltet = ansichtBeginnt();
  const volk = !!nav.volkId, id = nav.volkId||nav.waageId, pfad = `./api/waagen${volk?'_voelker':''}/${id}`, jahr = nav.blattJahr;
  setHeader('Jahresblatt', true);
  const von = new Date(jahr,0,1)/1000, bis = new Date(jahr+1,0,1)/1000;
  const [d, a] = await Promise.all([apiGet(`${pfad}?von=${von}&bis=${bis}`), volk ? apiGet(`${pfad}/auswertung?jahr=${jahr}`) : null]);
  if(veraltet()) return;
  setHeader(`${d.name} ${jahr}`, true);
  const jahrVon = (ts) => new Date(ts*1000).getFullYear(), m = d.messwerte;
  const zr = d.zeitraeume.filter(z=>z.fromTs<bis && (!z.toTs || z.toTs>von)).sort((x,y)=>x.fromTs-y.fromTs);
  const einmal = (f) => [...new Set(zr.map(f).filter(Boolean))].join(' → ');
  const kachel = (t, w, z='') => `<div class="wa-kachel"><span>${t}</span><strong>${w}</strong><small>${z}</small></div>`;
  const s = a?.saison, gewichte = d.punkte.filter(p=>p[1]!=null);
  const karten = a ? jahresKarten(a) : [];
  app.innerHTML = `
    <div class="wa-blaettern">
      <button class="btn btn-ghost btn-sm" id="bl-zurueck" aria-label="Früheres Jahr" ${m.anzahl&&jahrVon(m.von)<jahr?'':'disabled'}>‹</button>
      <strong>${jahr}</strong>
      <button class="btn btn-ghost btn-sm" id="bl-vor" aria-label="Späteres Jahr" ${m.anzahl&&jahrVon(m.bis)>jahr?'':'disabled'}>›</button>
    </div>
    <div class="card wa-kopf"><div class="card-main">
      <div class="card-title">${esc(volk ? [einmal(z=>z.apiaryName), '⚖️ '+einmal(z=>z.scaleName)].filter(Boolean).join(' · ') : zr.length ? einmal(z=>z.colonyName) : 'Kein Volk auf dieser Waage')}</div>
      ${volk&&einmal(z=>z.queenYear)?`<div class="muted small">Königin ${esc(einmal(z=>z.queenYear&&z.queenYear+(z.queenNr?' Nr. '+z.queenNr:'')))}</div>`:''}
      ${volk?'':`<div class="muted small">Trachten und Saison stehen beim Volk. Hier siehst du alles, was die Waage gemeldet hat.</div>`}
    </div></div>
    ${!d.punkte.length ? emptyState('Keine Messwerte',`Für ${jahr} ist nichts gespeichert.`) : `
    <div class="toolbar wa-menue">
      <a class="btn btn-ghost btn-sm" href="${pfad}/export.csv?jahr=${jahr}" download>⬇ ${jahr} (.csv)</a>
      <button class="btn btn-danger btn-sm" id="bl-loeschen">Messwerte löschen</button>
    </div>
    ${s?.tage ? `<div class="wa-kacheln">${kachel('Saison', kgDiff(s.kg)+' kg', `März – Sept., ${s.tage} Tage`)}${kachel('Trachttage', s.trachttage, 'ab 0,5 kg')}${kachel('Bester Tag', s.besterKg>0?kgDiff(s.besterKg)+' kg':'–', s.besterKg>0?tagKurz(s.besterTag):'')}</div>` : ''}
    <div id="bl-kalender"></div><div id="bl-tag"></div>
    <div id="bl-gewicht"></div>
    ${karten.length ? `<h2 class="section-h">Trachten und Auffälligkeiten</h2><ul class="card-list">${karten.join('')}</ul>` : ''}
    ${a?.monate.length ? `<h2 class="section-h">Monate</h2><div class="table-wrap"><table class="data-table data-table-compact wa-tabelle">
      <thead><tr><th>Monat</th><th class="num">Zuwachs kg</th><th class="num">Tage mit Daten</th></tr></thead>
      <tbody>${a.monate.map(x=>`<tr><th scope="row">${MONATE_LANG[x.monat-1]}</th><td class="num${x.kg<=-0.5?' wa-minus':''}">${kgDiff(x.kg)}</td><td class="num">${x.tage}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${d.ereignisse.length ? `<details class="wa-details"><summary>Eingriffe (${d.ereignisse.length})</summary><ul class="card-list">${[...d.ereignisse].reverse().map(e=>wertZeile(tagKurz(e.tag)+(!volk&&e.volk?' · '+esc(e.volk):''), esc(e.text))).join('')}</ul></details>` : ''}
    ${d.tage.length ? `<details class="wa-details"><summary>Alle Tage als Tabelle</summary><div class="table-wrap"><table class="data-table data-table-compact wa-tabelle">
      <thead><tr><th>Tag</th><th class="num">Gewicht kg</th><th class="num">Zuwachs kg</th></tr></thead>
      <tbody>${[...d.tage].reverse().map(t=>`<tr><th scope="row">${tagKurz(t.tag)}</th><td class="num">${KG(t.gewicht,2)}</td><td class="num${t.eingriff?' muted':t.diff<=-0.5?' wa-minus':''}">${kgDiff(t.diff,2)}${t.eingriff?'*':''}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
    ${d.tage.some(t=>t.eingriff)?`<p class="muted small">${EINGRIFF_HINWEIS}</p>`:''}`}`;

  const zeigeJahr = (j) => { nav.blattJahr = j; nav.blattTag = undefined; renderWaagenblatt(); };
  const neu = () => { if(nav.view==='waagenblatt') renderWaagenblatt(); };
  $('#bl-zurueck').onclick = () => zeigeJahr(jahr-1);
  $('#bl-vor').onclick = () => zeigeJahr(jahr+1);
  if(!d.punkte.length) return;
  const loeschen = (v, b) => datenLoeschenForm({art:volk?'volk':'waage', id, name:d.name, pfad}, v, b, neu);
  $('#bl-loeschen').onclick = () => loeschen(isoTag(new Date(Math.max(von, m.von)*1000)), isoTag(new Date(Math.min(bis-1, m.bis)*1000)));

  let lauf = 0;
  const kalender = jahresKalender('#bl-kalender', jahr, d.tage, (tag)=>zeigeTag(tag));
  /* Ein Tag: Verlauf, Gewicht, Eintraege. Erscheint unter dem Kalender, ohne die Seite neu zu zeichnen */
  const zeigeTag = async(tag) => {
    const nr = ++lauf, ziel = $('#bl-tag'), t = d.tage.find(x=>x.tag===tag), tagAls = tagVon(tag);
    nav.blattTag = tag; kalender.waehle(tag);
    const a0 = new Date(jahr, tagAls.getMonth(), tagAls.getDate())/1000, b0 = new Date(jahr, tagAls.getMonth(), tagAls.getDate()+1)/1000;
    let e;
    try { e = await apiGet(`${pfad}?von=${a0}&bis=${b0}`); } catch(err) { if(nr===lauf) ziel.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    if(nr!==lauf || !ziel.isConnected) return;
    const mitGewicht = e.punkte.filter(p=>p[1]!=null), temp = e.punkte.map(p=>p[2]).filter(x=>x!=null);
    const nachbar = (n) => { const x = tagVon(tag); x.setDate(x.getDate()+n); return x.getFullYear()===jahr ? isoTag(x) : null; };
    ziel.innerHTML = `<div class="card bl-tagkarte"><div class="card-main">
      <div class="wa-blaettern"><button class="btn btn-ghost btn-sm" data-tag="${nachbar(-1)||''}" aria-label="Tag davor" ${nachbar(-1)?'':'disabled'}>‹</button>
        <strong>${tagAls.toLocaleDateString('de-DE',{weekday:'long', day:'numeric', month:'long'})}</strong>
        <button class="btn btn-ghost btn-sm" data-tag="${nachbar(1)||''}" aria-label="Tag danach" ${nachbar(1)?'':'disabled'}>›</button></div>
      <div class="wa-zeile"><span>Zuwachs <strong>${t?kgDiff(t.diff,2)+(t.diff!=null?' kg':''):'–'}${t?.eingriff?'*':''}</strong></span><span>abends <strong>${t?KG(t.gewicht,2)+' kg':'–'}</strong></span>${temp.length?`<span>außen <strong>${KG(Math.min(...temp),0).replace('-','−')} bis ${KG(Math.max(...temp),0).replace('-','−')} °C</strong></span>`:''}</div>
      ${e.ereignisse.map(x=>`<div class="wa-text bl-eintrag">📋 ${!volk&&x.volk?esc(x.volk)+': ':''}${esc(x.text)}</div>`).join('')}
      <div id="bl-tagkurve"></div>
      ${e.punkte.length?`<button class="btn btn-ghost btn-sm" id="bl-tag-weg">Diesen Tag löschen</button>`:'<p class="muted small">An diesem Tag wurde nichts gemeldet.</p>'}</div></div>`;
    if(mitGewicht.length) waageKurve('#bl-tagkurve', {von:a0, bis:b0, art:'tag', luecke:6*3600, titel:'Gewicht (kg)', punkte:e.punkte.map(p=>[p[0],p[1]]), farbe:'var(--wa-gewicht)', stellen:2, einheit:'kg', hoehe:150, minSpanne:0.5});
    ziel.querySelectorAll('[data-tag]').forEach(b=>b.onclick=()=>zeigeTag(b.dataset.tag));
    const weg = $('#bl-tag-weg'); if(weg) weg.onclick = () => loeschen(tag, tag);
  };
  if(nav.blattTag) zeigeTag(nav.blattTag);
  if(gewichte.length) waageKurve('#bl-gewicht', {von, bis, art:'jahr', luecke:Math.max(6*3600, 3*d.schritt), titel:'Gewicht (kg)', punkte:d.punkte.map(p=>[p[0],p[1]]), farbe:'var(--wa-gewicht)', stellen:2, einheit:'kg', hoehe:210, ereignisse:d.ereignisse});
}

/* Zeilen = Monate, Spalten = Tage. Zellen sind am Handy klein: Es zaehlt die naechste, feiner geht es mit ‹ › am Tag */
function jahresKalender(ziel, jahr, tage, beiWahl) {
  const el = $(ziel), breite = Math.max(300, el.clientWidth-14), links = 30, oben = 16, w = (breite-links)/31, h = Math.min(22, Math.max(15, w));
  const je = new Map(tage.map(t=>[t.tag, t])), hoehe = oben+12*h;
  const ort = (tag) => { const [, m, d] = tag.split('-').map(Number); return [links+(d-1)*w, oben+(m-1)*h]; };
  let zellen = '', punkte = '';
  for(let d=new Date(jahr,0,1,12); d.getFullYear()===jahr; d.setDate(d.getDate()+1)) {
    const tag = isoTag(d), t = je.get(tag), [x, y] = ort(tag);
    zellen += `<rect class="kal-${!t?'leer':t.diff==null?'ohne':kalKlasse(t.diff)}" x="${(x+.75).toFixed(1)}" y="${(y+.75).toFixed(1)}" width="${(w-1.5).toFixed(1)}" height="${(h-1.5).toFixed(1)}" rx="2"/>`;
    if(t?.eingriff) punkte += `<circle class="kal-eingriff" cx="${(x+w/2).toFixed(1)}" cy="${(y+h/2).toFixed(1)}" r="1.8"/>`;
  }
  const monate = Array.from({length:12}, (_,i)=>`<text x="0" y="${(oben+i*h+h/2+4).toFixed(1)}">${new Date(jahr,i,1).toLocaleDateString('de-DE',{month:'short'}).slice(0,3)}</text>`).join('');
  const kopf = [1,5,10,15,20,25,30].map(d=>`<text x="${(links+(d-.5)*w).toFixed(1)}" y="11" text-anchor="middle">${d}</text>`).join('');
  const mitWert = tage.filter(t=>t.diff!=null);
  el.innerHTML = `<figure class="wa-diagramm kal"><figcaption>Zuwachs pro Tag (kg)<output></output></figcaption>
    <svg viewBox="0 0 ${breite} ${hoehe}" role="img" tabindex="0" aria-label="Kalender ${jahr}, ${mitWert.length} Tage mit Zuwachs oder Abnahme. Alle Werte stehen unten in der Tabelle.">${kopf}${monate}${zellen}${punkte}<rect class="kal-wahl" hidden width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="3"/></svg>
    <div class="kal-legende">${[...KAL_STUFEN].reverse().map(([,k,text])=>`<span><i class="kal-${k}"></i>${text}</span>`).join('')}<span><i class="kal-ohne"></i>ohne Vortag</span><span><i class="kal-leer"></i>kein Gewicht</span>${punkte?'<span><i class="kal-n kal-mitpunkt"></i>Eingriff herausgerechnet</span>':''}</div>
    <p class="muted small kal-tipp">Tag antippen für Verlauf und Einträge.</p></figure>`;
  const svg = $('svg', el), wahl = $('.kal-wahl', el), anzeige = $('output', el);
  let gewaehlt = null;
  const zeige = (tag) => { const t = tag && je.get(tag); anzeige.textContent = tag ? `${t?kgDiff(t.diff,2)+(t.diff!=null?' kg':''):'–'} · ${tagKurz(tag)}` : ''; };
  const suche = (e) => {
    const r = svg.getBoundingClientRect(), px = (e.clientX-r.left)/r.width*breite, py = (e.clientY-r.top)/r.height*hoehe;
    const m = Math.min(11, Math.max(0, Math.floor((py-oben)/h))), letzter = new Date(jahr, m+1, 0).getDate();
    return isoTag(new Date(jahr, m, Math.min(letzter, Math.max(1, Math.floor((px-links)/w)+1)), 12));
  };
  svg.addEventListener('pointermove', (e)=>zeige(suche(e)));
  svg.addEventListener('pointerleave', ()=>zeige(gewaehlt));
  svg.addEventListener('click', (e)=>beiWahl(suche(e)));
  svg.addEventListener('keydown', (e)=>{
    const n = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-30, ArrowDown:30}[e.key];
    if(!n) return;
    e.preventDefault();
    const d = gewaehlt ? tagVon(gewaehlt) : tagVon(tage.length ? tage[tage.length-1].tag : jahr+'-01-01');
    if(gewaehlt) d.setDate(d.getDate()+n);
    if(d.getFullYear()===jahr) beiWahl(isoTag(d));
  });
  return {waehle(tag) {
    gewaehlt = tag; zeige(tag);
    const [x, y] = ort(tag); wahl.removeAttribute('hidden'); wahl.setAttribute('x', x.toFixed(1)); wahl.setAttribute('y', y.toFixed(1));
  }};
}

/* Messwerte eines Zeitraums loeschen: erst zeigen, was wegfaellt */
function datenLoeschenForm(o, vonTag, bisTag, after) {
  let stand = null, lauf = 0;
  const grenzen = () => {
    const v = back.querySelector('[name=von]').value, b = back.querySelector('[name=bis]').value;
    if(!v || !b || b<v) return null;
    const ende = new Date(b+'T00:00:00'); ende.setDate(ende.getDate()+1);
    return {art:o.art, id:o.id, von:new Date(v+'T00:00:00')/1000, bis:ende/1000};
  };
  const back = openModal('Messwerte löschen', `
    <p class="muted">${o.art==='volk'?'Volk':'Waage'} ${esc(o.name)}</p>
    ${field('Von (ganzer Tag)','von',vonTag,true,'date')}${field('Bis (ganzer Tag)','bis',bisTag,true,'date')}
    <div id="dl-stand" aria-live="polite" style="margin-top:.8rem"></div>`,
    async(_, close)=>{
      const g = grenzen();
      if(!g || !stand?.anzahl) return;
      if(!confirm(`${werteText(stand.anzahl)} von „${o.name}“ löschen?${stand.aufhebbar?'':'\n\nSie lassen sich nicht wieder holen.'}`)) return;
      const r = await api('POST', './api/waagen_daten_loeschen', g);
      close(); showToast(`${werteText(r.anzahl)} gelöscht`); after();
    });
  const knopf = back.querySelector('#m-save'); knopf.textContent = 'Löschen'; knopf.className = 'btn btn-danger';
  const pruefen = async() => {
    const nr = ++lauf, g = grenzen(), ziel = back.querySelector('#dl-stand');
    stand = null; knopf.disabled = true;
    if(!g) { ziel.innerHTML = '<p class="muted">Bitte einen gültigen Zeitraum wählen.</p>'; return; }
    try {
      const r = await api('POST', './api/waagen_daten_loeschen', {...g, pruefen:true});
      if(nr!==lauf) return;
      stand = r; knopf.disabled = !r.anzahl;
      if(!r.anzahl) { ziel.innerHTML = '<p class="muted">In diesem Zeitraum gibt es keine Messwerte.</p>'; return; }
      const jahre = []; for(let j=new Date(r.von*1000).getFullYear(); j<=new Date(r.bis*1000).getFullYear(); j++) jahre.push(j);
      ziel.innerHTML = `<p><strong>${werteText(r.anzahl)}</strong>, ${tsText(r.von)} – ${tsText(r.bis)}</p>
        <ul class="dl-liste">${r.voelker.map(v=>`<li>Volk ${esc(v.name)}: ${werteText(v.anzahl)}</li>`).join('')}${r.ohneVolk?`<li>ohne Volk: ${werteText(r.ohneVolk)}</li>`:''}</ul>
        ${r.voelker.length?'<p class="muted small">Zuwachs, Trachten und Kurven fehlen dann für diese Tage, und der Tag danach hat keinen Vergleich zum Vortag.</p>':''}
        <p class="muted small">BeeTown holt diese Werte nicht von selbst wieder. ${r.aufhebbar?'Auf der beelogger-Seite löscht BeeTown nichts: Im Archiv unter „Gelöschte Zeiträume“ kannst du sie wieder holen, solange sie dort stehen.':'<strong>Endgültig:</strong> Die Waage ist entfernt oder hat keine Adresse, die Werte lassen sich nicht wieder holen.'}</p>
        <p class="muted small dl-csv">Vorher sichern: ${jahre.map(j=>`<a href="${o.pfad}/export.csv?jahr=${j}" download>${j} (.csv)</a>`).join(', ')}</p>`;
    } catch(e) { if(nr===lauf) ziel.innerHTML = `<p class="wa-fehler">${esc(e.message)}</p>`; }
  };
  back.querySelectorAll('[name=von],[name=bis]').forEach(i=>i.addEventListener('change', pruefen));
  back.querySelectorAll('.date-clear').forEach(b=>b.addEventListener('click', pruefen));
  pruefen();
}

/* ---------- Beuten & Gewichte: Teile, Standardsetups, Leergewicht je Volk (seit v3.0.01) ---------- */
const kgFein = (v) => v==null ? '–' : v.toLocaleString('de-DE', {minimumFractionDigits:1, maximumFractionDigits:3});
const teilName = (t) => [t.gruppe, t.name].filter(Boolean).join(': ');
const teilKg = (t) => String(t?.kg??'').trim()==='' ? null : parseDecimal(t.kg);
const fehltText = (n) => n===1 ? '1 Gewicht fehlt' : `${n} Gewichte fehlen`;
/* Wie teile_summe() in server.py: ohne ein Gewicht gibt es keine Summe, geloeschte Teile zaehlen nicht */
function teileSumme(liste, teile) {
  let kg = 0; const fehlt = [];
  for(const x of liste) {
    const t = teile.find(t=>t.id===x.teilId);
    if(!t) continue;
    const g = teilKg(t);
    if(g==null) fehlt.push(teilName(t)); else kg += g*x.anzahl;
  }
  return {kg, fehlt};
}
const nachGruppen = (teile) => [...new Set(teile.map(t=>t.gruppe||''))].map(g=>[g, teile.filter(t=>(t.gruppe||'')===g)]);
/* Tabelle mit Anzahl je Teil; spalten = [[Feldname, Titel, Liste], ...] */
function anzahlTabelle(teile, spalten) {
  return `<table class="beu-anzahl"><thead><tr><th></th>${spalten.map(([,titel])=>`<th>${titel}</th>`).join('')}</tr></thead><tbody>
    ${nachGruppen(teile).map(([g, liste])=>`<tr class="beu-gruppe"><th colspan="${spalten.length+1}">${esc(g||'Ohne Gruppe')}</th></tr>
      ${liste.map(t=>`<tr><th scope="row">${esc(t.name)}<small>${teilKg(t)==null?'noch nicht gewogen':kgFein(teilKg(t))+' kg'}</small></th>
        ${spalten.map(([feld, titel, werte])=>`<td><input class="inp" type="number" inputmode="numeric" min="0" max="99" step="1" data-feld="${feld}" data-teil="${esc(t.id)}" aria-label="${esc(teilName(t))}, ${titel}" placeholder="0" value="${werte.find(x=>x.teilId===t.id)?.anzahl??''}"></td>`).join('')}</tr>`).join('')}`).join('')}
    </tbody></table>`;
}
function anzahlLesen(root, feld) {
  return [...root.querySelectorAll(`input[data-feld="${feld}"]`)].map(i=>({teilId:i.dataset.teil, anzahl:Math.trunc(+i.value)||0})).filter(x=>x.anzahl!==0);
}
const gleicheTeile = (a, b) => a.length===b.length && a.every(x=>b.some(y=>y.teilId===x.teilId && y.anzahl===x.anzahl));

async function renderBeuten() {
  const veraltet = ansichtBeginnt();
  setHeader('Beuten & Gewichte', true);
  let d = await apiGet('./api/beuten');
  if(veraltet()) return;
  const offen = d.teile.filter(t=>teilKg(t)==null).length;
  app.innerHTML = `
    <p class="muted small">Gewicht eines Volks minus Leergewicht ergibt das Futter. Das Leergewicht rechnet BeeTown aus den Teilen zusammen. Die Honigräume, die beim Volk eingetragen sind, zählen automatisch mit.</p>
    <h2 class="section-h">1. Teile wiegen</h2>
    <details class="wa-details" ${offen?'open':''}><summary id="beu-stand"></summary>
      <p class="muted small">Gewicht je Stück in kg, zum Beispiel 0,25. Zum Umbenennen oder Löschen den Namen antippen.</p>
      ${nachGruppen(d.teile).map(([g, liste])=>`<h3 class="beu-titel">${esc(g||'Ohne Gruppe')}</h3>
        ${liste.map(t=>`<div class="beu-teil"><button type="button" class="beu-name" data-teil="${esc(t.id)}">${esc(t.name)}</button>
          <input class="inp" type="text" inputmode="decimal" data-kg="${esc(t.id)}" aria-label="${esc(teilName(t))}, Gewicht in kg" placeholder="–" value="${teilKg(t)==null?'':esc(kgFein(teilKg(t)))}"><span>kg</span></div>`).join('')}`).join('')}
      <button type="button" class="btn btn-ghost block" id="beu-teil-neu" style="margin-top:.6rem">+ Teil</button>
    </details>
    <div id="beu-rest"></div>`;
  const neu = () => { if(nav.view==='beuten') renderBeuten(); };
  /* Setups und Voelker neu zeichnen, ohne die Gewichtsfelder anzufassen: Man tippt sie der Reihe nach durch */
  const zeichne = () => {
    const f = d.teile.filter(t=>teilKg(t)==null).length;
    $('#beu-stand').textContent = `${d.teile.length} Teile${f ? ', '+fehltText(f) : ', alle gewogen'}`;
    $('#beu-rest').innerHTML = `
      <h2 class="section-h">2. Standardsetups</h2>
      <ul class="card-list">${d.setups.map(s=>`<li class="card" data-setup="${esc(s.id)}" role="button" tabindex="0" style="cursor:pointer"><div class="card-main">
        <div class="card-title">${esc(s.name)}${s.id===d.vorgabe?' <span class="badge">für neue Völker</span>':''}</div>
        <div class="card-sub card-sub-wrap">${s.kg!=null ? `ohne Honigraum <strong>${KG(s.kg)} kg</strong>` : ''}${s.kg!=null && s.kgHr!=null ? ` · je Honigraum ${KG(s.kgHr)} kg` : ''}${s.kg!=null||s.kgHr!=null?' · ':''}${s.voelker===1?'1 Volk':s.voelker+' Völker'}</div>
        ${s.fehlt.length ? `<div class="wa-fehler">⚠ ${fehltText(s.fehlt.length)}${s.fehlt.length<=3?': '+s.fehlt.map(esc).join(', '):''}</div>` : ''}</div></li>`).join('') || '<li class="card muted" style="justify-content:center">Noch kein Setup</li>'}</ul>
      <button type="button" class="btn btn-ghost block" id="beu-setup-neu" style="margin-top:.5rem">+ Setup</button>
      <h2 class="section-h">3. Völker</h2>
      ${d.voelker.length ? `<button type="button" class="btn btn-primary block" id="beu-zuweisen" ${d.setups.length?'':'disabled'}>Setup mehreren Völkern zuweisen</button>
      <p class="muted small">Ein Volk antippen, um Teile abweichend einzustellen oder eine Korrektur einzutragen.</p>
      <table class="data-table data-table-compact wa-tabelle beu-voelker"><thead><tr><th>Volk</th><th>Setup</th><th class="num">Leergewicht</th></tr></thead>
        <tbody>${d.voelker.map(v=>`<tr data-volk="${esc(v.id)}" role="button" tabindex="0"><th scope="row">${esc(v.name)}<small>${esc(v.apiaryName)}</small></th>
          <td class="wrap">${esc(leerQuelle(v.leer))||'–'}</td><td class="num">${v.leer.kg!=null ? `<strong>${KG(v.leer.kg)} kg</strong>` : v.leer.fehlt.length ? `<span class="wa-minus">${fehltText(v.leer.fehlt.length)}</span>` : '–'}</td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">Noch keine Völker.</p>'}`;
    const tippen = (sel, f) => app.querySelectorAll(sel).forEach(el=>{ el.onclick=()=>f(el); el.onkeydown=(e)=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); f(el); } }; });
    tippen('[data-setup]', el=>setupForm(d, d.setups.find(s=>s.id===el.dataset.setup), neu));
    tippen('[data-volk]', el=>beuteForm(el.dataset.volk, neu));
    $('#beu-setup-neu').onclick = () => setupForm(d, null, neu);
    const zu = $('#beu-zuweisen'); if(zu) zu.onclick = () => setupZuweisen(d, neu);
  };
  zeichne();
  $('#beu-teil-neu').onclick = () => teilForm(d, null, neu);
  app.querySelectorAll('.beu-name').forEach(b=>b.onclick=()=>teilForm(d, d.teile.find(t=>t.id===b.dataset.teil), neu));
  app.querySelectorAll('[data-kg]').forEach(inp=>inp.onchange=async()=>{
    const teil = d.teile.find(t=>t.id===inp.dataset.kg), v = inp.value.trim();
    const zurueck = () => { inp.value = teilKg(teil)==null ? '' : kgFein(teilKg(teil)); };
    if(v && !gewichtOk(v)) { showToast('⚠ Bitte ein Gewicht zwischen 0 und 200 kg eingeben.', 5000); return zurueck(); }
    try {
      const kg = v ? String(parseDecimal(v)) : '';
      await api('PUT', './api/hive_parts/'+teil.id, {kg});
      teil.kg = kg; zurueck();
      const frisch = await apiGet('./api/beuten');
      if(nav.view!=='beuten' || !inp.isConnected) return;
      d.setups = frisch.setups; d.voelker = frisch.voelker; zeichne();
    } catch(e) { showToast('⚠ '+e.message, 6000); zurueck(); }
  });
}
const gewichtOk = (v) => /^\d{1,3}([.,]\d+)?$/.test(v.trim()) && parseDecimal(v)<=200;
const leerQuelle = (l) => l.quelle==='hand' ? 'von Hand' : l.setup ? l.setup+(l.abweichend?' (angepasst)':'') : '';

function teilForm(d, teil, after) {
  const gruppen = [...new Set(d.teile.map(t=>t.gruppe).filter(Boolean))];
  openModal(teil?'Teil bearbeiten':'Neues Teil', `
    ${field('Name','name',teil?.name,true)}
    <label class="lbl">Gruppe</label><input class="inp" name="gruppe" list="beu-gruppen" value="${esc(teil?.gruppe??'')}" placeholder="z. B. 12er Dadant">
    <datalist id="beu-gruppen">${gruppen.map(g=>`<option value="${esc(g)}">`).join('')}</datalist>
    <label class="lbl">Gewicht je Stück (kg)</label><input class="inp" name="kg" type="text" inputmode="decimal" value="${teil&&teilKg(teil)!=null?esc(kgFein(teilKg(teil))):''}" placeholder="leer = noch nicht gewogen">`,
    async(data, close, neu)=>{
      const kg = data.kg.trim();
      if(!data.name.trim()) return alert('Bitte einen Namen eingeben.');
      if(kg && !gewichtOk(kg)) return alert('Bitte ein Gewicht zwischen 0 und 200 kg eingeben.');
      const werte = {name:data.name.trim(), gruppe:data.gruppe.trim(), kg:kg?String(parseDecimal(kg)):''};
      if(teil) await api('PUT','./api/hive_parts/'+teil.id, werte); else await api('POST','./api/hive_parts', {...werte, neueId:neu});
      close(); after();
    },
    teil ? async(close)=>{
      const in_ = d.setups.filter(s=>[...s.teile,...s.hrTeile].some(x=>x.teilId===teil.id)).map(s=>s.name);
      const n = d.voelker.filter(v=>v.beuteTeile.some(x=>x.teilId===teil.id)).length;
      if(!confirm(`„${teilName(teil)}“ löschen?${in_.length||n ? `\n\nEs steckt in ${[in_.join(', '), n&&`${n} angepassten Völkern`].filter(Boolean).join(' und ')}. Dort wird es entfernt, das Leergewicht sinkt entsprechend.` : ''}`)) return;
      await api('DELETE','./api/hive_parts/'+teil.id); close(); after();
    } : null, true);
}

function setupForm(d, setup, after) {
  const back = openModal(setup?'Setup bearbeiten':'Neues Setup', `
    ${field('Name','name',setup?.name,true)}
    <label class="check-item" style="margin-top:.6rem"><input type="checkbox" id="beu-vorgabe" ${setup&&setup.id===d.vorgabe?'checked':''}><span>Vorgabe für neue Völker</span></label>
    <p class="muted small">Wie viele Stück gehören dazu? Die Spalte „je HR“ zählt für jeden Honigraum, der beim Volk eingetragen ist.</p>
    ${anzahlTabelle(d.teile, [['b','Beute',setup?.teile||[]], ['h','je HR',setup?.hrTeile||[]]])}
    <div class="beu-summe" aria-live="polite"></div>`,
    async(data, close, neu)=>{
      const teile = anzahlLesen(back,'b'), hrTeile = anzahlLesen(back,'h');
      if(!data.name.trim()) return alert('Bitte einen Namen eingeben.');
      if(!teile.length) return alert('Bitte mindestens ein Teil in der Spalte „Beute“ eintragen.');
      const werte = {name:data.name.trim(), teile:JSON.stringify(teile), hrTeile:JSON.stringify(hrTeile)};
      if(setup) await api('PUT','./api/hive_setups/'+setup.id, werte); else await api('POST','./api/hive_setups', {...werte, neueId:neu});
      /* Nur eines kann die Vorgabe sein: Ein neuer Haken loest den bisherigen ab */
      const id = setup?.id||neu, vorgabe = back.querySelector('#beu-vorgabe').checked;
      if(vorgabe !== (id===d.vorgabe)) await api('POST','./api/settings',{setupStandard:vorgabe?id:''});
      close(); after();
    },
    setup ? async(close)=>{
      if(!confirm(`Setup „${setup.name}“ löschen?${setup.voelker ? `\n\n${setup.voelker===1?'1 Volk hat':setup.voelker+' Völker haben'} dann kein Setup mehr und damit auch kein berechnetes Leergewicht.` : ''}`)) return;
      await api('DELETE','./api/hive_setups/'+setup.id); close(); after();
    } : null, true);
  const rechne = () => {
    const b = teileSumme(anzahlLesen(back,'b'), d.teile), h = teileSumme(anzahlLesen(back,'h'), d.teile);
    const text = (s) => s.fehlt.length ? fehltText(s.fehlt.length) : KG(s.kg)+' kg';
    back.querySelector('.beu-summe').innerHTML = `<div><span>Ohne Honigraum</span><strong>${text(b)}</strong></div><div><span>Je Honigraum</span><strong>${text(h)}</strong></div>`;
  };
  back.querySelector('.modal-body').addEventListener('input', rechne); rechne();
}

/* Ein anderes Setup verwirft die angepassten Teile eines Volks: vorher fragen */
function setupWechselOk(voelker, ids, setupId) {
  const weg = voelker.filter(v=>ids.includes(v.id) && v.beuteTeile.length && v.setupId!==setupId).map(v=>v.name);
  return !weg.length || confirm(`Angepasste Teile gehen verloren bei: ${weg.join(', ')}.\n\nTrotzdem das Setup ändern? Korrekturen bleiben.`);
}
function setupZuweisen(d, after) {
  const voelker = d.voelker.filter(v=>!isBkName(v.apiaryName));
  const orte = [...new Set(voelker.map(v=>v.apiaryId))].map(id=>voelker.filter(v=>v.apiaryId===id));
  const back = openModal('Setup zuweisen', `
    ${selectField('Setup','setupId',d.setups[0].id,d.setups.map(s=>[s.id,s.name]))}
    <p class="muted small">Angekreuzt sind die Völker ohne Setup.</p>
    <label class="check-item"><input type="checkbox" data-alle=""><span><strong>Alle auswählen</strong></span></label>
    ${orte.map(liste=>`<div class="check-list beu-ort">
      ${orte.length>1 ? `<label class="check-item"><input type="checkbox" data-alle="${esc(liste[0].apiaryId)}"><span><strong>${esc(liste[0].apiaryName||'Ohne Standort')}</strong> (alle ${liste.length})</span></label>` : ''}
      ${liste.map(v=>`<label class="check-item"><input type="checkbox" class="beu-wahl" value="${esc(v.id)}" data-ort="${esc(v.apiaryId)}" ${v.setupId?'':'checked'}><span>${esc(v.name)}${leerQuelle(v.leer)?` <span class="muted small">${esc(leerQuelle(v.leer))}</span>`:''}</span></label>`).join('')}</div>`).join('')}`,
    async(data, close)=>{
      const ids = [...back.querySelectorAll('.beu-wahl:checked')].map(x=>x.value);
      if(!ids.length) return alert('Bitte mindestens ein Volk auswählen.');
      if(!setupWechselOk(voelker, ids, data.setupId)) return;
      await api('POST','./api/colonies/bulk-update',{ids, fields:{setupId:data.setupId}});
      close(); showToast(ids.length===1?'1 Volk zugewiesen':`${ids.length} Völker zugewiesen`); after();
    }, null, true);
  /* Die Haken fuer "alle" zeigen immer, was wirklich angekreuzt ist */
  const wahl = (ort) => [...back.querySelectorAll('.beu-wahl')].filter(c=>!ort || c.dataset.ort===ort);
  const abgleichen = () => back.querySelectorAll('[data-alle]').forEach(a=>{
    const da = wahl(a.dataset.alle), n = da.filter(c=>c.checked).length;
    a.checked = n>0 && n===da.length; a.indeterminate = n>0 && n<da.length;
  });
  back.querySelector('.modal-body').addEventListener('change', (e)=>{
    if('alle' in e.target.dataset) wahl(e.target.dataset.alle).forEach(c=>c.checked=e.target.checked);
    abgleichen();
  });
  abgleichen();
}

/* Beute eines Volks: Setup, Abweichungen, Korrekturen mit Begruendung. after(volk) nach dem Speichern */
async function beuteForm(volkId, after) {
  const d = await formularDaten(()=>apiGet('./api/beuten'));
  if(!d) return;
  const v = d.voelker.find(x=>x.id===volkId);
  if(!v) return alert('Dieses Volk gibt es nicht mehr.');
  const setupVon = (id) => d.setups.find(s=>s.id===id);
  const korrZeile = (k) => `<div class="beu-korr" data-datum="${esc(k.datum||'')}">
      <select class="inp" aria-label="Richtung"><option value="1">+ schwerer</option><option value="-1" ${parseDecimal(k.kg)<0?'selected':''}>− leichter</option></select>
      <input class="inp beu-korr-kg" type="text" inputmode="decimal" placeholder="kg" aria-label="Korrektur in kg" value="${k.kg?esc(kgFein(Math.abs(parseDecimal(k.kg)))):''}">
      <button type="button" class="btn btn-ghost btn-sm beu-korr-weg" aria-label="Korrektur löschen">✕</button>
      <input class="inp beu-korr-grund" type="text" maxlength="120" placeholder="Begründung, z. B. Stein auf dem Deckel" aria-label="Begründung" value="${esc(k.grund||'')}">
      <small class="muted">${k.datum?'eingetragen am '+fmtDate(k.datum):''}</small></div>`;
  const back = openModal('Leergewicht: '+v.name, `
    ${selectField('Standardsetup','setupId',v.setupId,[['','— keins —'],...d.setups.map(s=>[s.id,s.name])])}
    <details class="wa-details" id="beu-abw" ${v.beuteTeile.length?'open':''}><summary>Teile nur für dieses Volk anpassen</summary><div id="beu-abw-inhalt"></div></details>
    <div class="form-section-label" style="margin-top:.8rem">Korrekturen</div>
    <p class="muted small">Für alles, was das Setup nicht kennt. Jede Korrektur braucht eine Begründung.</p>
    <div id="beu-korr">${v.korrekturen.map(korrZeile).join('')}</div>
    <button type="button" class="btn btn-ghost block" id="beu-korr-neu">+ Korrektur</button>
    <label class="lbl" style="margin-top:.8rem">Leergewicht von Hand (kg)</label>
    <input class="inp" name="leerGewicht" type="text" inputmode="decimal" placeholder="leer = aus dem Setup berechnen" value="${esc(String(v.leerGewicht).replace('.',','))}">
    <div class="beu-summe" aria-live="polite"></div>`,
    async(data, close)=>{
      const hand = data.leerGewicht.trim();
      if(hand && !(gewichtOk(hand) && parseDecimal(hand)>0)) return alert('Bitte ein Leergewicht zwischen 0 und 200 kg eingeben.');
      const korr = korrLesen();
      if(korr.some(k=>!k.ok)) return alert('Eine Korrektur braucht ein Gewicht größer als 0, höchstens 200 kg.');
      if(korr.some(k=>!k.grund)) return alert('Bitte jede Korrektur begründen.');
      const setup = setupVon(data.setupId), teile = anzahlLesen(back,'v');
      if(setup && !teile.length) return alert('Ohne Teile gibt es kein Leergewicht. Bitte mindestens ein Teil eintragen.');
      const werte = {setupId:data.setupId, leerGewicht:hand?String(parseDecimal(hand)):'',
        beuteTeile: setup && !gleicheTeile(teile, setup.teile) ? JSON.stringify(teile) : '',
        gewichtKorrekturen: korr.length ? JSON.stringify(korr.map(k=>({kg:k.kg, grund:k.grund, datum:k.datum}))) : ''};
      await api('PUT','./api/colonies/'+v.id, werte);
      close(); after?.(werte);
    }, null, true);
  const korrLesen = () => [...back.querySelectorAll('.beu-korr')].map(z=>{
    const roh = z.querySelector('.beu-korr-kg').value.trim(), kg = gewichtOk(roh) ? parseDecimal(roh) : 0;
    return {ok:kg>0, kg:kg*+z.querySelector('select').value, grund:z.querySelector('.beu-korr-grund').value.trim(), datum:z.dataset.datum||todayInput()};
  });
  const wahl = back.querySelector('[name=setupId]');
  const teileZeigen = (liste) => {
    back.querySelector('#beu-abw').hidden = !wahl.value;
    back.querySelector('#beu-abw-inhalt').innerHTML = wahl.value ? anzahlTabelle(d.teile, [['v','Anzahl',liste]]) : '';
  };
  const rechne = () => {
    const setup = setupVon(wahl.value), hand = back.querySelector('[name=leerGewicht]').value.trim(), zeilen = [];
    let summe = null, fehlt = [];
    if(hand) { if(gewichtOk(hand) && parseDecimal(hand)>0) { summe = parseDecimal(hand); zeilen.push(['Von Hand', KG(summe)+' kg']); } }
    else if(setup) {
      const b = teileSumme(anzahlLesen(back,'v'), d.teile), n = v.leer.honigraeume, h = n ? teileSumme(setup.hrTeile, d.teile) : {kg:0, fehlt:[]};
      fehlt = [...new Set([...b.fehlt, ...h.fehlt])]; summe = b.kg+h.kg*n;
      zeilen.push(['Beute', b.fehlt.length?fehltText(b.fehlt.length):KG(b.kg)+' kg']);
      if(n) zeilen.push([n===1?'1 Honigraum':n+' Honigräume', h.fehlt.length?fehltText(h.fehlt.length):KG(h.kg*n)+' kg']);
    }
    for(const k of korrLesen()) if(k.ok) zeilen.push([k.grund||'Korrektur', kgDiff(k.kg)+' kg']), summe = summe==null ? null : summe+k.kg;
    const gesamt = summe!=null && !fehlt.length && summe>0 ? KG(summe)+' kg' : '–';
    back.querySelector('.beu-summe').innerHTML = zeilen.map(([t,w])=>`<div><span>${esc(t)}</span><span>${w}</span></div>`).join('')
      + `<div><strong>Leergewicht</strong><strong>${gesamt}</strong></div>${fehlt.length?`<div class="wa-fehler">⚠ Noch nicht gewogen: ${fehlt.map(esc).join(', ')}</div>`:''}`;
  };
  back.querySelector('#beu-korr').addEventListener('click', (e)=>{ const weg = e.target.closest('.beu-korr-weg'); if(weg){ weg.closest('.beu-korr').remove(); rechne(); } });
  back.querySelector('#beu-korr-neu').onclick = () => {
    back.querySelector('#beu-korr').insertAdjacentHTML('beforeend', korrZeile({}));
    back.querySelector('.beu-korr:last-child .beu-korr-kg').focus();
  };
  wahl.onchange = () => { teileZeigen(wahl.value===v.setupId && v.beuteTeile.length ? v.beuteTeile : setupVon(wahl.value)?.teile||[]); rechne(); };
  back.querySelector('.modal-body').addEventListener('input', rechne);
  wahl.onchange();
}
/* Zeile in der Stockkarte: Leergewicht und Futter */
function beuteInfo(id) {
  apiGet('./api/beuten').then(({voelker})=>{
    const v=voelker.find(x=>x.id===id), el=document.getElementById('beute-info');
    if(el) el.textContent = v?.leer.kg==null ? '' : `Leergewicht ${KG(v.leer.kg)} kg`+(v.vorrat!=null?` · Futter${v.gewogen?' am '+fmtDate(v.gewogen):''}: ${vorratText(v)}`:'');
  }).catch(()=>{});
}
/* Futter aus der letzten Wiegung von Hand, z. B. "etwa 8,2 kg" */
function vorratText(v) {
  if(v?.vorrat==null) return '';
  if(v.vorrat<0) return `⚠ ${KG(-v.vorrat)} kg unter dem Leergewicht, bitte prüfen`;
  return `${v.vorrat<5?'⚠ nur ':''}etwa ${KG(v.vorrat)} kg`;
}

function zeitraumForm(z) {
  const lokal = (ts) => { const t=new Date(ts*1000); return isoTag(t)+'T'+t.toTimeString().slice(0,5); };
  openModal('Zeitraum ändern', `
    <p class="muted">${esc(z.colonyName)} · ${esc(z.scaleName)}</p>
    ${field('Auf der Waage seit','von',lokal(z.fromTs),true,'datetime-local')}
    ${z.toTs ? field('bis','bis',lokal(z.toTs),true,'datetime-local') : '<p class="muted small">Das Ende trägt BeeTown ein, sobald das Volk umzieht oder eine andere Waage bekommt.</p>'}`,
    async(data, close)=>{
      /* unveraenderte Felder sekundengenau lassen */
      const ts = (text, alt) => text===lokal(alt) ? alt : Math.floor(new Date(text).getTime()/1000);
      if(!data.von || (z.toTs && !data.bis)) return alert('Bitte Datum und Uhrzeit angeben.');
      await api('POST', './api/waagen_zeitraum/'+z.id, {fromTs:ts(data.von, z.fromTs), toTs:z.toTs?ts(data.bis, z.toTs):0});
      close(); if(nav.view==='waage') renderWaage();
    });
}

/* ---------- Diagramme ---------- */
const WD = {links:38, rechts:10, oben:12, unten:22};
/* Runde Achsenwerte, hoechstens rund `anzahl` Stueck */
function achsenWerte(min, max, anzahl=4) {
  const roh = (max-min)/anzahl || 1, zehner = 10**Math.floor(Math.log10(roh));
  const schritt = [1,2,5,10].map(f=>f*zehner).find(x=>x>=roh*0.999);
  const erg = [];
  for(let v=Math.floor(min/schritt+1e-9)*schritt; v<max+schritt*0.999; v+=schritt) erg.push(Number(v.toFixed(6)));
  return erg;
}
function zeitAchse(o, x) {
  const marken = [], d = new Date(o.von*1000);
  if(o.art==='woche') for(let i=0;i<7;i++) marken.push([new Date(d.getFullYear(),d.getMonth(),d.getDate()+i,12), t=>t.toLocaleDateString('de-DE',{weekday:'short'}).slice(0,2)+' '+t.getDate()+'.']);
  else if(o.art==='tag') for(const std of [0,6,12,18]) marken.push([new Date(d.getFullYear(),d.getMonth(),d.getDate(),std), t=>t.getHours()+' Uhr']);
  else if(o.art==='monat') for(const tag of [1,5,10,15,20,25,30]) { const t=new Date(d.getFullYear(),d.getMonth(),tag,12); if(t.getMonth()===d.getMonth()) marken.push([t, t=>t.getDate()+'.']); }
  else for(let m=d.getMonth(); new Date(d.getFullYear(),m,1)/1000<o.bis; m++) marken.push([new Date(d.getFullYear(),m,15), t=>t.toLocaleDateString('de-DE',{month:'short'}).slice(0,o.art==='jahr'?1:3)]);
  return marken.map(([t,f])=>`<text x="${x(t/1000).toFixed(1)}" y="${o.hoehe-6}" text-anchor="middle">${f(t)}</text>`).join('');
}
function diagrammRahmen(ziel, o, min, max) {
  const el = $(ziel), breite = Math.max(280, el.clientWidth);
  const werte = achsenWerte(min, max, o.hoehe>180?4:3), u = werte[0], ob = werte[werte.length-1];
  const x = (ts)=>WD.links+(ts-o.von)/(o.bis-o.von)*(breite-WD.links-WD.rechts);
  const y = (v)=>o.hoehe-WD.unten-(v-u)/(ob-u)*(o.hoehe-WD.unten-WD.oben);
  const nk = Math.max(0, Math.min(2, -Math.floor(Math.log10(werte[1]-werte[0])+1e-9)));
  const gitter = werte.map(v=>`<line class="wa-gitter" x1="${WD.links}" x2="${breite-WD.rechts}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text x="${WD.links-6}" y="${(y(v)+4).toFixed(1)}" text-anchor="end">${KG(v,nk).replace('-','−')}</text>`).join('');
  const zeichne = (inhalt, beschreibung) => {
    el.innerHTML = `<figure class="wa-diagramm"><figcaption>${o.titel}<output></output></figcaption>
      <svg viewBox="0 0 ${breite} ${o.hoehe}" tabindex="0" role="img" aria-label="${esc(o.titel+', '+beschreibung)}">${gitter}${zeitAchse(o,x)}${inhalt}<g class="wa-zeiger"></g></svg></figure>`;
    return {svg:$('svg',el), zeiger:$('.wa-zeiger',el), anzeige:$('output',el)};
  };
  return {breite, x, y, zeichne};
}
/* Finger/Maus/Pfeiltasten: naechster Messwert mit senkrechter Linie, Wert steht neben dem Titel */
function diagrammZeiger(teile, breite, stellenX, zeige) {
  let nr = -1;
  const setze = (n) => { nr = n; teile.zeiger.innerHTML = n<0 ? '' : zeige(n, teile.anzeige); if(n<0) teile.anzeige.textContent=''; };
  const suche = (e) => {
    const r = teile.svg.getBoundingClientRect(), px = (e.clientX-r.left)/r.width*breite;
    let best = 0;
    stellenX.forEach((sx,i)=>{ if(Math.abs(sx-px)<Math.abs(stellenX[best]-px)) best=i; });
    setze(best);
  };
  teile.svg.addEventListener('pointerdown', suche);
  teile.svg.addEventListener('pointermove', suche);
  teile.svg.addEventListener('pointerleave', (e)=>{ if(e.pointerType==='mouse') setze(-1); });
  teile.svg.addEventListener('blur', ()=>setze(-1));
  teile.svg.addEventListener('keydown', (e)=>{
    if(e.key!=='ArrowLeft' && e.key!=='ArrowRight') return;
    e.preventDefault();
    setze(nr<0 ? stellenX.length-1 : Math.max(0, Math.min(stellenX.length-1, nr+(e.key==='ArrowLeft'?-1:1))));
  });
}
function waageKurve(ziel, o) {
  const p = o.punkte.filter(q=>q[1]!=null);
  let min = Infinity, max = -Infinity;
  for(const [,v] of p) { if(v<min) min=v; if(v>max) max=v; }
  const fehlt = (o.minSpanne||1)-(max-min);
  if(fehlt>0) { min-=fehlt/2; max+=fehlt/2; }
  const {breite, x, y, zeichne} = diagrammRahmen(ziel, o, min, max);
  /* Linie unterbrechen, wo die Waage laenger nichts gemeldet hat oder leer war */
  let pfad = '', vor = null, unterbrochen = true;
  for(const [ts,v] of o.punkte) {
    if(v==null) { unterbrochen = true; continue; }
    pfad += unterbrochen || ts-vor>o.luecke ? `M${x(ts).toFixed(1)} ${y(v).toFixed(1)}h0` : `L${x(ts).toFixed(1)} ${y(v).toFixed(1)}`;
    vor = ts; unterbrochen = false;
  }
  const tageMitEingriff = [...new Set((o.ereignisse||[]).map(e=>e.tag))];
  const marken = tageMitEingriff.map(t=>{ const mx=x(tagVon(t)/1000).toFixed(1);
    return `<line class="wa-eingriff" x1="${mx}" x2="${mx}" y1="${WD.oben}" y2="${o.hoehe-WD.unten}"/><circle class="wa-eingriff-punkt" cx="${mx}" cy="${WD.oben}" r="4"/>`; }).join('');
  const letzter = p[p.length-1];
  const teile = zeichne(`${marken}<path d="${pfad}" fill="none" stroke="${o.farbe}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
    `letzter Wert ${KG(letzter[1],o.stellen)} ${o.einheit}`);
  if(tageMitEingriff.length) $(ziel).insertAdjacentHTML('beforeend','<p class="wa-legende"><i></i>Eingriff laut Stockkarte oder Waagenwechsel</p>');
  diagrammZeiger(teile, breite, p.map(q=>x(q[0])), (n, anzeige)=>{
    const [ts,v] = p[n], px = x(ts).toFixed(1);
    anzeige.textContent = `${KG(v,o.stellen)} ${o.einheit} · ${o.nurTag ? tagKurz(isoTag(new Date(ts*1000))) : tsText(ts)}`;
    return `<line x1="${px}" x2="${px}" y1="${WD.oben}" y2="${o.hoehe-WD.unten}"/><circle cx="${px}" cy="${y(v).toFixed(1)}" r="4.5" fill="${o.farbe}"/>`;
  });
}
function waageBalken(ziel, o) {
  o = {...o, hoehe:150};
  const tage = o.tage.filter(t=>t.diff!=null);
  let min = Math.min(0, ...tage.map(t=>t.diff)), max = Math.max(0, ...tage.map(t=>t.diff));
  if(max-min<1) { if(-min>max) min = max-1; else max = min+1; }
  const {breite, x, y, zeichne} = diagrammRahmen(ziel, o, min, max);
  const platz = x(o.von+86400)-x(o.von), b = Math.min(24, Math.max(1, platz-(platz>4?2:0.5)));
  const mitte = (t)=>x(tagVon(t.tag)/1000);
  const balken = (t) => {
    const h = Math.abs(y(t.diff)-y(0)), r = Math.min(4, b/2, h), l = mitte(t)-b/2, re = l+b, s = t.diff<0?1:-1, y0 = y(0), ye = y0+s*h;
    return `M${l.toFixed(1)} ${y0.toFixed(1)}V${(ye-s*r).toFixed(1)}Q${l.toFixed(1)} ${ye.toFixed(1)} ${(l+r).toFixed(1)} ${ye.toFixed(1)}H${(re-r).toFixed(1)}Q${re.toFixed(1)} ${ye.toFixed(1)} ${re.toFixed(1)} ${(ye-s*r).toFixed(1)}V${y0.toFixed(1)}Z`;
  };
  const teile = zeichne(`<path d="${tage.filter(t=>t.diff>=0).map(balken).join('')}" fill="var(--wa-gewicht)"/><path d="${tage.filter(t=>t.diff<0).map(balken).join('')}" fill="var(--wa-temp)"/>
    <line class="wa-null" x1="${WD.links}" x2="${breite-WD.rechts}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>`, `${tage.length} Tage`);
  diagrammZeiger(teile, breite, tage.map(mitte), (n, anzeige)=>{
    const t = tage[n];
    anzeige.textContent = `${kgDiff(t.diff,2)} kg · ${tagKurz(t.tag)}`;
    return `<path class="wa-balken-aktiv" d="${balken(t)}"/>`;
  });
}

async function renderArchive() {
  const veraltet = ansichtBeginnt();
  setHeader('Archiv',true);
  const list=await apiGet('./api/archive');
  if(veraltet()) return;
  if(list.length===0){app.innerHTML=emptyState('Archiv ist leer','Archivierte Völker erscheinen hier.');return;}
  const groups={};
  for(const c of list){const y=String(new Date(c.archivedAt||NaN).getFullYear()||'Ohne Jahr');(groups[y]=groups[y]||[]).push(c);}
  const years=Object.keys(groups).sort((a,b)=>b.localeCompare(a));
  app.innerHTML='<p class="muted" style="font-size:.8rem; margin:0 0 .8rem">Archivierte Völker nach Jahr – hier'+
    ' wiederherstellen oder endgültig löschen.</p>'+years.map((y)=>`<h2 class="section-h">${esc(y)}</h2>
    <ul class="card-list">${groups[y].map((c)=>`<li class="card" data-open="${c.id}">
      <div class="card-main"><div class="card-title">${esc(c.name)}</div>
      <div class="card-sub">${c.apiaryName?esc(c.apiaryName):'(Standort gelöscht)'}${c.queenYear?` · Kö ${queenYearBadge(c.queenYear)}`:''}</div></div>
      <button class="btn btn-ghost btn-sm" data-restore="${c.id}">Wiederherstellen</button>
      <button class="btn btn-danger btn-sm" data-delete="${c.id}" title="Endgültig löschen">🗑</button></li>`).join('')}</ul>`).join('');
  app.querySelectorAll('[data-open]').forEach((el)=>el.onclick=()=>go('colony',{colonyId:el.dataset.open,from:'archive',fromParams:{}}));
  app.querySelectorAll('[data-restore]').forEach((b)=>b.onclick=(e)=>{e.stopPropagation();restoreColony(b.dataset.restore);});
  app.querySelectorAll('[data-delete]').forEach((b)=>b.onclick=async(e)=>{
    e.stopPropagation();
    const c=list.find((x)=>x.id===b.dataset.delete);
    if(!confirm(`„${c?.name||'Dieses Volk'}" endgültig aus dem Archiv löschen? Alle Einträge und Fotos werden unwiderruflich mitgelöscht. Die gefütterten Mengen bleiben in der Jahresübersicht.`)) return;
    await api('DELETE','./api/colonies/'+b.dataset.delete);
    if(nav.view==='archive') renderArchive();
  });
}

/* Aktive Völker (alle Standorte) mit demselben Namen, Groß-/Kleinschreibung und Leerzeichen egal */
function gleichnamigeVoelker(voelker, name) {
  const norm = (s) => String(s||'').trim().replace(/\s+/g,' ').toLowerCase();
  return norm(name) ? voelker.filter(c => norm(c.name) === norm(name)) : [];
}

async function restoreColony(colonyId) {
  const geladen=await formularDaten(()=>Promise.all([apiGet('./api/apiaries'), ladeAlleVoelker(), apiGet('./api/archive')]));
  if(!geladen) return;
  const [apiaries,aktive,archiv]=geladen;
  if(apiaries.length===0){alert('Bitte zuerst einen Standort anlegen.');return;}
  const volk=archiv.find((c)=>c.id===colonyId);
  const name=(volk?.name||'').replace(/^Archiv-/,'');
  /* Vorauswahl: der Standort, an dem das Volk stand. Gibt es ihn nicht mehr, muss gewählt werden. */
  const ort=apiaries.find((a)=>a.id===volk?.apiaryId) || (apiaries.length===1 ? apiaries[0] : null);
  const back=openModal('Wiederherstellen',`${field('Name','name',name,true)}
    <div class="hr-doppelt" id="name-doppelt" role="status" hidden></div>
    <p class="muted">An welchen Standort?</p>${selectField('Standort','apiaryId',ort?.id||'',[...(ort?[]:[['','— bitte wählen —']]),...apiaries.map((a)=>[a.id,a.name])])}`,
    async(data,close)=>{
      if(!data.name.trim()) return alert('Bitte einen Namen eingeben.');
      if(!data.apiaryId) return alert('Bitte einen Standort auswählen.');
      await api('POST','./api/colonies/'+colonyId+'/restore',{apiaryId:data.apiaryId,name:data.name.trim()});
      close(); if(nav.view==='archive') renderArchive();
    },null);
  const eingabe=back.querySelector('input[name="name"]'), box=back.querySelector('#name-doppelt');
  const pruefen=()=>{
    const treffer=gleichnamigeVoelker(aktive,eingabe.value);
    box.hidden=!treffer.length;
    box.innerHTML=treffer.length?`⚠ „${esc(eingabe.value.trim())}“ gibt es schon:<ul>${treffer.map((c)=>
      `<li>${esc(c._apiaryName||'ohne Standort')}</li>`).join('')}</ul>Am besten hier gleich umbenennen, z. B. in „${esc(eingabe.value.trim())} alt“.`:'';
    back.querySelector('#m-save').textContent=treffer.length?'Trotzdem wiederherstellen':'Wiederherstellen';
  };
  eingabe.oninput=pruefen; pruefen();
}

/* ---------- Einstellungen ---------- */
async function renderSettings() {
  const veraltet = ansichtBeginnt();
  setHeader('Einstellungen',true);
  /* Einstellungen VOR dem Aufbau laden. Schlaegt das fehl, erscheint die Fehlermeldung statt
     eines Formulars mit Standardwerten - das haette beim Speichern alles ueberschrieben. */
  const [trachten,apiaries,einst]=await Promise.all([
    apiGet('./api/trachten'), apiGet('./api/apiaries'), apiGet('./api/settings')]);
  if(veraltet()) return;
  const settingsSection = (id,title,body) => `<details class="settings-section" data-sec="${id}">
      <summary class="section-h">${title}</summary>
      <div class="settings-section-body">${body}</div>
    </details>`;
  app.innerHTML=`<div class="settings">
    <div class="settings-sticky-toolbar">
      <span class="settings-autosave-hint">Änderungen werden automatisch gespeichert</span>
      <a class="btn btn-ghost btn-sm" id="setup-portal-link" style="display:none">⚙️ Setup / Update / Backup</a>
    </div>

    <div class="settings-group-label first">Betrieb</div>
    ${settingsSection('betrieb','Name, Adresse &amp; Logo',`
      <label class="lbl">Betriebsname (wird oben angezeigt)</label>
      <input class="inp" id="apiary-name-input" type="text" placeholder="z. B. Imkerei Mustermann" value="">
      <label class="lbl" style="margin-top:1rem">Inhaber</label>
      <input class="inp" id="betrieb-inhaber" type="text" maxlength="60" placeholder="z. B. Erika Mustermann">
      <label class="lbl">Adresse</label>
      <textarea class="inp" id="betrieb-adresse" rows="2" maxlength="150" placeholder="Straße und Hausnummer&#10;PLZ und Ort"></textarea>
      <label class="lbl">Registernummer (Veterinäramt, 12 Stellen)</label>
      <input class="inp" id="betrieb-registernummer" type="text" maxlength="30">
      <p class="muted" style="font-size:.8rem">Inhaber, Adresse und Registernummer stehen nur auf Ausdrucken: Abfüllprotokoll und Nachweis der Schriftgröße.</p>
      <label class="lbl" style="margin-top:1rem">Betriebslogo</label>
      <div id="logo-preview-wrap" style="margin:.3rem 0;display:none">
        <img id="logo-preview" src="./api/logo" style="max-height:60px;max-width:200px;object-fit:contain"
          onerror="document.getElementById('logo-preview-wrap').style.display='none'">
      </div>
      <div class="photo-row" style="margin-top:.3rem">
        <label class="btn btn-ghost">📂 Logo hochladen
          <input type="file" id="logo-upload-input" accept="image/png,image/jpeg" hidden>
        </label>
        <button class="btn btn-ghost btn-sm" id="logo-delete-btn" style="display:none">Logo löschen</button>
      </div>`)}
    ${settingsSection('standorte','Standorte',`
      <p class="muted">Zum Bearbeiten antippen.</p>
      <ul class="card-list">
        ${apiaries.map(a=>`<li class="card" data-edit-apiary="${esc(a.id)}" style="cursor:pointer"><div class="card-main"><div class="card-title">${esc(a.name)}</div><div class="card-sub">${esc(a.location||'–')}</div></div></li>`).join('')}
        ${apiaries.length===0?'<li class="card muted" style="justify-content:center">Noch keine Standorte</li>':''}
      </ul>
      <button class="btn btn-ghost block" id="add-apiary" style="margin-top:.5rem">+ Standort anlegen</button>`)}
    ${settingsSection('waagen','Stockwaagen',`
      <p class="muted">Eintragen, ändern und löschen: alles auf der Seite „Waagen“.</p>
      <button class="btn btn-ghost block" id="settings-waagen">⚖️ Waagen öffnen</button>
      <label class="lbl" for="waagen-intervall">Waagen abrufen alle …</label>
      <select class="inp" id="waagen-intervall">${WAAGEN_INTERVALLE.map(([m,t])=>`<option value="${m}">${t}</option>`).join('')}</select>
      <p class="muted" style="font-size:.8rem;margin-top:.3rem">So oft holt BeeTown neue Messwerte vom Server der Waagen. Wie oft die Waagen selbst messen und senden, ändert sich dadurch nicht. Kürzer als ihr Sendeabstand bringt nichts.</p>`)}
    ${settingsSection('beuten','Beuten &amp; Gewichte',`
      <p class="muted">Was wiegen Boden, Zargen, Deckel und Rähmchen? Daraus entstehen Standardsetups und das Leergewicht je Volk.</p>
      <button class="btn btn-ghost block" id="settings-beuten">📦 Beuten &amp; Gewichte öffnen</button>`)}
    ${settingsSection('trachten','Ernte – Trachten',`
      <p class="muted">Welche Trachten stehen beim Ernte-Erfassen zur Auswahl? Zum Umbenennen antippen.</p>
      <ul class="card-list" id="trachten-list">
        ${trachten.map(t=>`<li class="card" data-id="${esc(t.id)}" style="cursor:pointer"><div class="card-main"><div class="card-title">${esc(t.name)}</div></div></li>`).join('')}
        ${trachten.length===0?'<li class="card muted" style="justify-content:center">Noch keine Trachten</li>':''}
      </ul>
      <button type="button" class="btn btn-ghost block" id="trachten-add" style="margin-top:.5rem">+ Tracht hinzufügen</button>`)}

    <div class="settings-group-label">Aussehen</div>
    ${settingsSection('designfarben','Design &amp; Farben',`
      <label class="lbl">Design</label>
      <select class="inp" id="theme-select" data-own-save>
        <option value="system">System (automatisch)</option>
        <option value="light">Hell</option>
        <option value="dark">Dunkel</option>
      </select>
      <div class="section-h">Startseiten-Buttons</div>
      <p class="muted">Eigene Farbe je Button, gilt oben und im „Mehr“-Menü. Antippen des Farbfelds wählt eine Farbe, „Zurücksetzen“ stellt die normale Farbe wieder her.</p>
      <div class="cfg-bulk">
        <input type="color" id="home-btn-bulk-color" value="#ffd43b" title="Farbe für alle">
        <button type="button" class="btn btn-ghost btn-sm" id="home-btn-bulk-apply">Für alle übernehmen</button>
        <button type="button" class="btn btn-ghost btn-sm" id="home-btn-bulk-reset">Alle zurücksetzen</button>
      </div>
      <div class="cfg-list">
        ${HOME_BTN_SIZE_CONFIG.map(c=>`
        <div class="cfg-row">
          <span class="cfg-name">${esc(c.label)}</span>
          <div class="cfg-controls">
            <input class="home-btn-color-inp" data-key="${c.key}" data-custom="0" type="color" value="#ffd43b" title="Farbe wählen">
            <button type="button" class="btn btn-ghost btn-sm home-btn-color-reset" data-key="${c.key}">Zurücksetzen</button>
            <span class="cfg-std">Standard</span>
          </div>
        </div>`).join('')}
      </div>

      <div class="section-h">Übrige Buttons der App</div>
      <p class="muted">Gilt für alle Buttons außerhalb der Startseite. Nur zwei Farben für die ganze App:</p>
      <label class="check-item" style="margin-top:.4rem">
        <input type="checkbox" id="btn-ghost-color-chk"><span>Standard-Buttons (z. B. "Einnahmen")</span>
      </label>
      <input class="inp" id="btn-ghost-color-inp" type="color" value="#ffffff" style="width:2.4rem;height:2.2rem;padding:.15rem;margin-top:.3rem;display:none">
      <label class="check-item" style="margin-top:.7rem">
        <input type="checkbox" id="btn-primary-color-chk"><span>Hervorgehobene Buttons (z. B. "Erfassen")</span>
      </label>
      <input class="inp" id="btn-primary-color-inp" type="color" value="#ffd43b" style="width:2.4rem;height:2.2rem;padding:.15rem;margin-top:.3rem;display:none">`)}
    ${settingsSection('startbuttons','Startseite – Buttons',`
      <p class="muted">Wo soll jeder Button erscheinen? Ein Button steht immer nur an einer Stelle.</p>
      <p class="muted" style="font-size:.8rem;margin-top:.2rem">„Start“ und „Mehr“ sind fest in der Leiste unten. „Mehr“ erscheint nur, wenn dort mindestens ein Button einsortiert ist. Mehr als 4 Buttons in der Leiste werden auf dem Handy eng.</p>
      <div class="cfg-list">
        ${HOME_BTN_SIZE_CONFIG.map(c=>`
        <div class="cfg-row">
          <span class="cfg-name">${esc(c.label)}</span>
          <select class="inp home-btn-place-sel" data-key="${c.key}">
            <option value="top">Oben</option>
            <option value="bar">Leiste unten</option>
            <option value="more">Unter „Mehr“</option>
            ${c.noHide ? '' : '<option value="hidden">Ausgeblendet</option>'}
          </select>
        </div>`).join('')}
      </div>`)}
    ${settingsSection('startgroesse','Startseite – Kachelgröße',`
      <p class="muted">Gilt für die Kacheln oben auf der Startseite und im „Mehr“-Menü. Die Breite bestimmt, wie viele Kacheln nebeneinander passen. Die Höhe steuert auch die Größe von Icon und Schrift.</p>
      <div class="cfg-list">
        ${HOME_BTN_SIZE_CONFIG.map(c=>`
        <div class="cfg-row cfg-row-wrap">
          <span class="cfg-name">${esc(c.label)}</span>
          <div class="cfg-controls">
            <select class="inp home-btn-size-sel" data-key="${c.key}" title="Breite">
              <option value="klein">Klein (4 pro Reihe)</option>
              <option value="mittel">Mittel (3 pro Reihe)</option>
              <option value="gross">Groß (2 pro Reihe)</option>
            </select>
            <label class="cfg-height"><input class="inp home-btn-height-inp" data-key="${c.key}" type="number" min="30" max="200" title="Höhe in Pixel"><span>px hoch</span></label>
            <label class="check-item cfg-check"><input type="checkbox" class="home-btn-text-chk" data-key="${c.key}" checked><span>Text</span></label>
          </div>
        </div>`).join('')}
      </div>`)}
    ${settingsSection('uebersichten','Übersichten',`
      <label class="check-item">
        <input type="checkbox" id="toggle-show-search"> <span>Suchfeld auf der Startseite</span>
      </label>
      <label class="check-item" style="margin-top:.5rem">
        <input type="checkbox" id="toggle-hr-nrs"> <span>Honigraum-Nummern anzeigen (Völkerliste, „Alle Völker“ und Ausdruck)</span>
      </label>
      <div class="section-h">„Alle Völker“ – Spalten</div>
      <div class="check-list" id="all-cols-cfg">
        ${ALL_COLS.map(c=>`<label class="check-item">
          <input type="checkbox" class="all-col-chk" data-key="${c.key}" ${c.def?'checked':''}><span>${esc(c.label)}</span>
        </label>`).join('')}
      </div>

      <div class="section-h">Verlauf</div>
      <label class="lbl">Anzahl Einträge im Verlauf (über alle Völker)</label>
      <input class="inp" id="last-entries-limit" type="number" min="1" max="500" value="90">
      <div class="section-h">Finanzen – Erfassen</div>
      <label class="lbl">Produkt-Kacheln pro Zeile</label>
      <select class="inp" id="vk-tiles-per-row">
        <option value="auto">Automatisch (je nach Bildschirmbreite)</option>
        <option value="2">2 pro Zeile</option>
        <option value="3">3 pro Zeile</option>
        <option value="4">4 pro Zeile</option>
      </select>`)}

    <div class="settings-group-label">Eintragen &amp; Erfassen</div>
    ${settingsSection('eintragsformular','Eintragsformular',`
      <p class="muted">Welche Buttons sollen im Eintrag erscheinen? Geht auch direkt im Eintrag über „Buttons“.</p>
      <div class="section-h">Beobachtungen</div>
      <div class="check-list" id="obs-btns-cfg">
        ${[...OBS_OPTIONS,...OBS_SELECT_CONFIG.map((c)=>[c.key,c.label]),...ENTRY_RATING_CONFIG.map((c)=>[c.key,c.label])].map(([k,l])=>`<label class="check-item">
          <input type="checkbox" class="obs-btn-chk" data-key="${k}" checked><span>${esc(l)}</span>
        </label>`).join('')}
      </div>
      <div class="section-h">Aktionen</div>
      <div class="check-list" id="action-btns-cfg">
        ${ACTION_BTN_CONFIG.map(c=>`<label class="check-item">
          <input type="checkbox" class="action-btn-chk" data-key="${c.key}" checked><span>${esc(c.label)}</span>
        </label>`).join('')}
      </div>`)}
    ${settingsSection('gewicht','Gewicht',`
      <label class="lbl">Ziel-Gewicht für neue Völker (kg)</label>
      <input class="inp" id="ziel-gewicht" type="number" step="0.1" min="0" placeholder="z.B. 44">
      <label class="lbl">Rundgang: „erledigt“, wenn letzte Wägung höchstens … Tage alt</label>
      <input class="inp" id="gewicht-rundgang-tage" type="number" min="1" max="60" value="4">
      <label class="check-item" style="margin-top:.8rem">
        <input type="checkbox" id="toggle-auto-komma"> <span>Komma bei Teilgewichten automatisch setzen</span>
      </label>
      <p class="muted" style="font-size:.8rem;margin-top:.3rem">1234 → 12,34 · 123 → 12,3 · 12 → 12,0. Ein selbst getipptes Komma bleibt.</p>`)}
    ${settingsSection('varroa','Varroa-Zählung',`
      <label class="check-item">
        <input type="checkbox" id="toggle-varroa-autonext"> <span>Nach dem Speichern automatisch zum nächsten Volk</span>
      </label>
      <label class="check-item">
        <input type="checkbox" id="toggle-varroa-foto"> <span>Markiertes Bild der automatischen Varroa-Zählung speichern</span>
      </label>
      <p class="muted" style="font-size:.8rem;margin-top:.3rem">Vorauswahl für den Varroa-Dialog und „🔍 Varroa“ im Eintrag: Haken beim markierten Bild (Kreise + Raster, ca. 1–2 MB) gesetzt. Das Original ist immer abgewählt. Beides lässt sich nach jeder Zählung einzeln an- oder abhaken. Aus = nur die Anzahl wird gespeichert.</p>`)}

    <div class="settings-group-label">Völker</div>
    ${settingsSection('bkfilter','BK-Völker',`
      <p class="muted">Völker und Standorte mit diesem Namens-Anfang werden in Übersichten (Alle Völker, Gewicht, Varroa) gesondert behandelt. Leer = aus.</p>
      <label class="lbl">Präfix</label>
      <input class="inp" id="bk-prefix" type="text" maxlength="10" placeholder="BK">`)}
    ${settingsSection('fristen','Fristen &amp; Zeitabstände',`
      <p class="muted">Wie lange Hinweise in der Volk-Übersicht stehen bleiben und welche Abstände für Berechnungen gelten.</p>
      <div class="section-h">Demaree</div>
      <label class="lbl">Hinweis anzeigen für … Tage (falls nie „beendet“)</label>
      <input class="inp" id="demaree-show-days" type="number" min="1" max="365" value="40">
      <div class="section-h">Käfigung</div>
      <label class="lbl">„freigelassen“ anzeigen für … Tage</label>
      <input class="inp" id="kaefigung-frei-show-days" type="number" min="1" max="365" value="60">
      <p class="muted" style="font-size:.8rem;margin-top:.3rem">Solange die Königin gekäfigt ist, bleibt der Hinweis immer sichtbar.</p>
      <div class="section-h">Oxalsäure-Blockbehandlung</div>
      <label class="lbl">Tage zwischen den Stufen</label>
      <input class="inp" id="oxal-block-gap-days" type="number" min="1" max="30" value="4">
      <p class="muted" style="font-size:.8rem;margin-top:.3rem">Nach jeder Stufe wird automatisch eine Erinnerung für die nächste angelegt.</p>
      <label class="lbl">„Block abgeschlossen“ anzeigen für … Tage</label>
      <input class="inp" id="oxal-block-show-days" type="number" min="1" max="365" value="40">
      <div class="section-h">Königinnenzucht</div>
      <label class="lbl">Umlarven → Schlupf (Tage)</label>
      <input class="inp" id="schlupf-days" type="number" min="1" max="30" value="11">
      <label class="lbl">Schlupf → erste Eilage (Tage)</label>
      <input class="inp" id="eilage-days" type="number" min="1" max="60" value="28">`)}

    <div class="settings-group-label">System &amp; Daten</div>
    ${settingsSection('system','Passwortschutz',`
      <label class="check-item">
        <input type="checkbox" id="toggle-zugangsschutz" data-own-save> <span>Passwort-Abfrage beim Öffnen der App</span>
      </label>
      <p class="muted" style="margin-top:.4rem">Ein gemeinsames Passwort für den Browser-Zugriff. Ohne ist die App für jeden im Netzwerk erreichbar.</p>`)}
    <div id="sysupd-wrap" style="display:none">${settingsSection('systemupdates','Systemupdates',`
      <p class="muted">Sicherheitsupdates für das Betriebssystem werden automatisch installiert (ca. wöchentlich).
      Damit sie vollständig wirken, startet die Box gelegentlich nachts um 5 Uhr neu – nur bei Bedarf und frühestens nach dem eingestellten Abstand.</p>
      <p class="muted" id="sysupd-honigbox" style="display:none">Auf dieser Box läuft auch HonigBox – der Neustart wird von dort gesteuert (Einstellungen unter „Systemupdates“ in der HonigBox).</p>
      <div id="sysupd-felder">
        <label class="check-item">
          <input type="checkbox" id="sysupd-auto" data-own-save checked> <span>Automatischer Neustart nach Systemupdates</span>
        </label>
        <label class="lbl" for="sysupd-intervall">Frühestens alle</label>
        <select class="inp" id="sysupd-intervall" data-own-save>
          <option value="4">4 Wochen</option>
          <option value="8">8 Wochen</option>
          <option value="12">12 Wochen</option>
        </select>
      </div>
      <p class="muted" id="sysupd-status" style="margin-top:.6rem"></p>`)}</div>
    <div id="backup-section-wrap">${settingsSection('datensicherung','Backup',`
      <a class="btn btn-ghost block" href="./api/backup?format=zip" download>Backup exportieren (.zip, mit Fotos)</a>
      <a class="btn btn-ghost block" href="./api/backup" download style="margin-top:.5rem">Nur Daten exportieren (.json, ohne Fotos und Waagen-Messwerte)</a>
      <label class="btn btn-ghost block" style="margin-top:.5rem">Backup importieren (.zip oder .json)<input type="file" accept="application/zip,.zip,application/json,.json" id="import-input" hidden></label>
      <p class="muted" style="margin-top:.5rem">Die .json-Datei enthält keine Fotos – für eine vollständige Sicherung die .zip-Datei nehmen.</p>`)}</div>
    ${settingsSection('bereinigen','Daten bereinigen',`
      <div id="bereinigen-warning" class="banner-error" style="display:none;margin-bottom:.75rem">
        ⚠️ Diese Aktionen sind erst wieder möglich, sobald ein Backup existiert, das
        höchstens ${BACKUP_GRACE_DAYS_FRONTEND} Tage alt ist.
        <a class="btn btn-ghost block" href="#" id="bereinigen-backup-link" style="margin-top:.5rem">Jetzt Backup erstellen</a>
      </div>
      <button type="button" class="btn btn-danger block bereinigen-btn" id="btn-clear-fuetterung">Alle Fütterungen entfernen</button>
      <button type="button" class="btn btn-danger block bereinigen-btn" id="btn-clear-honigraeume" style="margin-top:.5rem">Alle Honigräume entfernen</button>
      <button type="button" class="btn btn-danger block bereinigen-btn" id="btn-clear-demaree" style="margin-top:.5rem">Demaree-Status (Volkseinstellungen) zurücksetzen</button>
      <button type="button" class="btn btn-danger block bereinigen-btn" id="btn-clear-oxalblock" style="margin-top:.5rem">Oxalsäure-Blockbehandlung (Volkseinstellungen) zurücksetzen</button>
      <button type="button" class="btn btn-danger block bereinigen-btn" id="btn-clear-umlarv" style="margin-top:.5rem">Königinnenzucht-Datum (Volkseinstellungen) zurücksetzen</button>
      <p class="muted" style="margin-top:.5rem">„Alle Fütterungen entfernen“ löscht Einträge, in denen nur eine Fütterung steht. Die übrigen Knöpfe setzen nur die Felder am Volk zurück – Einträge in der Stockkarte bleiben erhalten.</p>`)}
  </div>`;
  /* Sticky-Leiste (Hinweis Auto-Speichern + Setup/Backup) muss direkt unter der (ebenfalls sticky)
     Kopfzeile "einrasten" - deren Höhe ist je nach Geraet (Safe-Area-Inset oben bei
     Notch-Displays) unterschiedlich, daher hier gemessen statt fest verdrahtet. */
  const topbarEl = document.querySelector('.topbar');
  const stickyToolbar = document.querySelector('.settings-sticky-toolbar');
  if(topbarEl && stickyToolbar) stickyToolbar.style.top = topbarEl.offsetHeight + 'px';
  document.querySelectorAll('.settings-section').forEach(sec=>{
    const key='settingsSecOpen_'+sec.dataset.sec;
    if(localStorage.getItem(key)==='1') sec.open=true;
    sec.addEventListener('toggle', ()=>{ localStorage.setItem(key, sec.open?'1':'0'); });
  });
  // Setup/Update/Backup: ist ein Setup-Portal installiert (Pi ODER
  // Linux-Server per install.sh), einen einzigen Button oben neben
  // "Speichern" dorthin anzeigen (deckt Backup, Update, WLAN etc. ab) und
  // die separate Backup-Sektion (nur einfache JSON-Sicherung) ausblenden.
  // Ohne Setup-Portal (z. B. rein manuelle Installation) bleibt die
  // JSON-Sicherung die einzige Option, der Button bleibt versteckt.
  (async()=>{
    try{
      const r=await fetch('./api/platform');
      const d=await r.json();
      if(d && d.setupPortal){
        const setupLink=document.getElementById('setup-portal-link');
        const backupWrap=document.getElementById('backup-section-wrap');
        if(setupLink){ setupLink.href=setupPortalUrl(d,'/'); setupLink.style.display=''; }
        if(backupWrap) backupWrap.style.display='none';
      }
      // "Daten bereinigen" nur mit einem ausreichend aktuellen Backup erlauben
      // (serverseitig ohnehin erzwungen - hier nur fuer klares Feedback vorab).
      const warn=document.getElementById('bereinigen-warning');
      const btns=document.querySelectorAll('.bereinigen-btn');
      if(d && !d.recentBackup){
        if(warn) warn.style.display='';
        btns.forEach(b=>{ b.disabled=true; b.style.opacity='.5'; });
        const bl=document.getElementById('bereinigen-backup-link');
        if(bl){
          bl.onclick=(ev)=>{
            ev.preventDefault();
            if(d.setupPortal) window.location.href=setupPortalUrl(d,'/backup');
            else window.location.href='./api/backup?format=zip';
          };
        }
      }
    }catch(_){}
  })();
  // Logo-Vorschau
  (async()=>{
    try{
      const r=await fetch('./api/logo',{method:'HEAD'});
      if(r.ok){
        const pw=document.getElementById('logo-preview-wrap');
        const db=document.getElementById('logo-delete-btn');
        if(pw) pw.style.display='';
        if(db) db.style.display='';
      }
    }catch(_){}
  })();
  const logoInp=document.getElementById('logo-upload-input');
  if(logoInp) logoInp.onchange=async(ev)=>{
    const file=ev.target.files[0]; if(!file) return;
    logoInp.disabled=true;
    try{
      const blob=await resizeImage(file,800,0.88);
      await api('POST','./api/logo',blob,true);
      const pw=document.getElementById('logo-preview-wrap');
      const lp=document.getElementById('logo-preview');
      const db=document.getElementById('logo-delete-btn');
      _logoStand=Date.now();
      if(lp){ lp.src='./api/logo?t='+_logoStand; }
      if(pw) pw.style.display='';
      if(db) db.style.display='';
      alert('Logo gespeichert.');
    }catch(err){alert('Fehler: '+err.message);}
    logoInp.disabled=false; ev.target.value='';
  };
  const logoDelBtn=document.getElementById('logo-delete-btn');
  if(logoDelBtn) logoDelBtn.onclick=async()=>{
    if(!confirm('Logo löschen?')) return;
    try{
      await api('DELETE','./api/logo');
      const pw=document.getElementById('logo-preview-wrap');
      if(pw) pw.style.display='none';
      logoDelBtn.style.display='none';
      alert('Logo gelöscht.');
    }catch(err){alert('Fehler: '+err.message);}
  };
  // Gespeicherte Werte eintragen
  {
    const s = einst;
    const sd = document.getElementById('schlupf-days');
    const ed = document.getElementById('eilage-days');
    if(sd) sd.value = s.schlupfDays || '11';
    if(ed) ed.value = s.eilageDays  || '28';
    const zg = document.getElementById('ziel-gewicht');
    if(zg) zg.value = s.zielGewicht || '40';
    const grt = document.getElementById('gewicht-rundgang-tage');
    if(grt) grt.value = s.gewichtRundgangTage || '4';
    const obg = document.getElementById('oxal-block-gap-days');
    if(obg) obg.value = s.oxalBlockGapDays || '4';
    const obsd = document.getElementById('oxal-block-show-days');
    if(obsd) obsd.value = s.oxalBlockShowDays || '40';
    const bkP = document.getElementById('bk-prefix');
    if(bkP) bkP.value = s.bkPrefix !== undefined ? s.bkPrefix : 'BK';
    const vktpr = document.getElementById('vk-tiles-per-row');
    if(vktpr) vktpr.value = s.vkTilesPerRow || 'auto';
    const wai = document.getElementById('waagen-intervall');
    if(wai) wai.value = WAAGEN_INTERVALLE.some(([m])=>String(m)===s.waagenIntervall) ? s.waagenIntervall : '60';
    const lel = document.getElementById('last-entries-limit');
    if(lel) lel.value = s.lastEntriesLimit || '90';
    const dsd = document.getElementById('demaree-show-days');
    if(dsd) dsd.value = s.demareeShowDays || '40';
    const kfsd = document.getElementById('kaefigung-frei-show-days');
    if(kfsd) kfsd.value = s.kaefigungFreiShowDays || '60';
  }

  const nameInp = document.getElementById('apiary-name-input');
  if(nameInp) nameInp.value = einst.betriebsname ?? getApiaryName(); // frisch vom Server, nicht der Stand beim Laden der App
  for(const [id,key] of BETRIEB_FELDER) document.getElementById(id).value = einst[key] || '';

  $('#add-apiary').onclick=()=>apiaryForm(null,()=>renderSettings());
  document.querySelectorAll('[data-edit-apiary]').forEach(li=>{
    li.onclick=()=>apiaryForm(apiaries.find(x=>x.id===li.dataset.editApiary),()=>renderSettings());
  });
  $('#settings-beuten').onclick=()=>go('beuten',{from:'settings', fromParams:{restoreScrollY:window.scrollY}});
  $('#settings-waagen').onclick=()=>go('waagen',{from:'settings', fromParams:{restoreScrollY:window.scrollY}});

  document.getElementById('trachten-add')?.addEventListener('click', ()=>trachtForm(null, ()=>renderSettings()));
  document.querySelectorAll('#trachten-list li[data-id]').forEach(li=>{
    li.onclick = () => trachtForm(trachten.find(t=>t.id===li.dataset.id), ()=>renderSettings(), ()=>renderSettings());
  });

  document.getElementById('btn-clear-fuetterung')?.addEventListener('click', async () => {
    if(!confirm('Wirklich ALLE Fütterungen unwiderruflich entfernen? Einträge, in denen noch mehr steht (Notizen, Fotos, Beobachtungen ...), bleiben erhalten und verlieren nur die Fütterung. Auch die Mengen gelöschter Völker werden entfernt.')) return;
    try {
      const r = await api('POST','./api/entries/clear-fuetterung',{});
      alert(`${r.deleted||0} reine Fütterungs-Einträge entfernt.`+(r.geleert?`\nAus ${r.geleert} weiteren Einträgen nur die Fütterung entfernt.`:''));
      if(nav.view==='settings') renderSettings();
    } catch(err) { alert('Fehler: '+err.message); }
  });

  document.getElementById('btn-clear-honigraeume')?.addEventListener('click', async () => {
    if(!confirm('Wirklich bei ALLEN Völkern die Honigräume entfernen?')) return;
    try {
      await api('POST','./api/colonies/clear-honigraeume',{});
      alert('Honigräume bei allen Völkern entfernt.');
      if(nav.view==='settings') renderSettings();
    } catch(err) { alert('Fehler: '+err.message); }
  });

  document.getElementById('btn-clear-demaree')?.addEventListener('click', async () => {
    if(!confirm('Wirklich bei ALLEN Völkern den Demaree-Status zurücksetzen? Einträge in der Stockkarte bleiben erhalten.')) return;
    try {
      await api('POST','./api/colonies/clear-demaree',{});
      alert('Demaree-Status bei allen Völkern zurückgesetzt.');
      if(nav.view==='settings') renderSettings();
    } catch(err) { alert('Fehler: '+err.message); }
  });

  document.getElementById('btn-clear-oxalblock')?.addEventListener('click', async () => {
    if(!confirm('Wirklich bei ALLEN Völkern die Oxalsäure-Blockbehandlung zurücksetzen? Einträge in der Stockkarte bleiben erhalten.')) return;
    try {
      await api('POST','./api/colonies/clear-oxalblock',{});
      alert('Oxalsäure-Blockbehandlung bei allen Völkern zurückgesetzt.');
      if(nav.view==='settings') renderSettings();
    } catch(err) { alert('Fehler: '+err.message); }
  });

  document.getElementById('btn-clear-umlarv')?.addEventListener('click', async () => {
    if(!confirm('Wirklich bei ALLEN Völkern das Königinnenzucht-Datum (Umlarvdatum) zurücksetzen? Einträge in der Stockkarte bleiben erhalten.')) return;
    try {
      await api('POST','./api/colonies/clear-umlarv',{});
      alert('Königinnenzucht-Datum bei allen Völkern zurückgesetzt.');
      if(nav.view==='settings') renderSettings();
    } catch(err) { alert('Fehler: '+err.message); }
  });
  // Alle-Völker Konfiguration laden
  {
    const s=einst;
    const allColsCfg=getAllCols(s);
    document.querySelectorAll('.all-col-chk').forEach(chk=>{ chk.checked=!!allColsCfg[chk.dataset.key]; });
    /* Position + Ausblenden stecken in EINEM Auswahlfeld ("Ausgeblendet" = homeBtn_<key>=false) */
    document.querySelectorAll('.home-btn-place-sel').forEach(sel=>{
      const k=sel.dataset.key;
      const hidden = s['homeBtn_'+k]==='false' && sel.querySelector('option[value="hidden"]');
      sel.value = hidden ? 'hidden' : (s['homeBtnPlace_'+k] || HOME_BTN_PLACE_DEFAULT[k] || 'top');
    });
    document.querySelectorAll('.home-btn-size-sel').forEach(sel=>{
      const k=sel.dataset.key;
      const cfg=HOME_BTN_SIZE_CONFIG.find(c=>c.key===k);
      sel.value = s['homeBtnSize_'+k] || (cfg?cfg.defaultSize:'mittel');
    });
    document.querySelectorAll('.home-btn-height-inp').forEach(inp=>{
      const k=inp.dataset.key;
      const cfg=HOME_BTN_SIZE_CONFIG.find(c=>c.key===k);
      inp.value = parseInt(s['homeBtnHeight_'+k]) || (cfg?cfg.defaultHeight:HOME_BTN_HEIGHT_BASE);
    });
    document.querySelectorAll('.home-btn-text-chk').forEach(chk=>{
      chk.checked = (s['homeBtnShowText_'+chk.dataset.key] !== 'false');
    });
    document.querySelectorAll('.home-btn-color-inp').forEach(inp=>{
      const stored=s['homeBtnColor_'+inp.dataset.key];
      inp.value=stored||'#ffd43b';
      inp.dataset.custom=stored?'1':'0';
    });
    const ghostChk=document.getElementById('btn-ghost-color-chk'), ghostInp=document.getElementById('btn-ghost-color-inp');
    if(ghostChk){ ghostChk.checked=!!s.btnGhostColor; ghostInp.value=s.btnGhostColor||'#ffffff'; ghostInp.style.display=s.btnGhostColor?'':'none'; }
    const primaryChk=document.getElementById('btn-primary-color-chk'), primaryInp=document.getElementById('btn-primary-color-inp');
    if(primaryChk){ primaryChk.checked=!!s.btnPrimaryColor; primaryInp.value=s.btnPrimaryColor||'#ffd43b'; primaryInp.style.display=s.btnPrimaryColor?'':'none'; }
  }
  /* Farbfeld antippen = eigene Farbe, "Zurücksetzen" = wieder Standardfarbe.
     data-custom merkt sich, ob eine eigene Farbe gesetzt ist. */
  document.querySelectorAll('.home-btn-color-inp').forEach(inp=>{
    /* manche Mobil-Browser feuern beim Farbwaehler nur 'change', nicht 'input' */
    inp.addEventListener('input', ()=>{ inp.dataset.custom='1'; });
    inp.addEventListener('change', ()=>{ inp.dataset.custom='1'; });
  });
  document.querySelectorAll('.home-btn-color-reset').forEach(b=>{
    b.onclick=()=>{
      const inp=document.querySelector(`.home-btn-color-inp[data-key="${b.dataset.key}"]`);
      if(inp) inp.dataset.custom='0';
      scheduleSettingsSave();
    };
  });
  document.getElementById('btn-ghost-color-chk')?.addEventListener('change', (e)=>{
    document.getElementById('btn-ghost-color-inp').style.display = e.target.checked?'':'none';
  });
  document.getElementById('btn-primary-color-chk')?.addEventListener('change', (e)=>{
    document.getElementById('btn-primary-color-inp').style.display = e.target.checked?'':'none';
  });
  /* Sammel-Farbe: dieselbe Farbe fuer alle Startseiten-Buttons bzw. alle zuruecksetzen. */
  document.getElementById('home-btn-bulk-apply')?.addEventListener('click', ()=>{
    const color=document.getElementById('home-btn-bulk-color').value;
    document.querySelectorAll('.home-btn-color-inp').forEach(inp=>{ inp.value=color; inp.dataset.custom='1'; });
    scheduleSettingsSave();
  });
  document.getElementById('home-btn-bulk-reset')?.addEventListener('click', ()=>{
    document.querySelectorAll('.home-btn-color-inp').forEach(inp=>{ inp.dataset.custom='0'; });
    scheduleSettingsSave();
  });
  /* Zahlenfeld: Wert nur, wenn er in den erlaubten Grenzen (min/max des Felds) liegt. Beim Tippen
     bleibt der alte Stand, beim Verlassen rueckt zahlBegrenzen() den Wert zurecht. */
  const zahlFeld=(el)=>el && el.value && zahlInGrenzen(el.value, el.min, el.max, el.step)===el.value ? el.value : '';
  function zahlBegrenzen(el){
    if(!el.value) return;
    const gut=zahlInGrenzen(el.value, el.min, el.max, el.step);
    if(gut===el.value) return;
    el.value=gut;
    showToast(`Erlaubt ist ${el.max?`${el.min} bis ${el.max}`:`ab ${el.min}`} – auf ${gut.replace('.',',')} gesetzt`, 4000);
  }
  /* Alle Einstellungen aus dem Formular einsammeln (Passwortschutz nicht -
     der hat wegen der Rueckfrage einen eigenen Handler). */
  function collectSettingsPayload(){
    const payload={};
    payload.betriebsname=(document.getElementById('apiary-name-input')?.value||'').trim();
    for(const [id,key] of BETRIEB_FELDER) payload[key]=(document.getElementById(id)?.value||'').trim();
    // Zucht-Einstellungen
    const sd=zahlFeld(document.getElementById('schlupf-days'));
    const ed=zahlFeld(document.getElementById('eilage-days'));
    if(sd) payload.schlupfDays=sd;
    if(ed) payload.eilageDays=ed;
    const zg=zahlFeld(document.getElementById('ziel-gewicht'));
    if(zg) payload.zielGewicht=zg;
    const grt=zahlFeld(document.getElementById('gewicht-rundgang-tage'));
    if(grt) payload.gewichtRundgangTage=grt;
    const obg=zahlFeld(document.getElementById('oxal-block-gap-days'));
    if(obg) payload.oxalBlockGapDays=obg;
    const obsdEl=document.getElementById('oxal-block-show-days');
    if(zahlFeld(obsdEl)) payload.oxalBlockShowDays=obsdEl.value;
    const bkPEl=document.getElementById('bk-prefix');
    if(bkPEl) payload.bkPrefix=bkPEl.value.trim();
    const vktprEl=document.getElementById('vk-tiles-per-row');
    if(vktprEl) payload.vkTilesPerRow=vktprEl.value;
    const waiEl=document.getElementById('waagen-intervall');
    if(waiEl) payload.waagenIntervall=waiEl.value;
    const lelEl=document.getElementById('last-entries-limit');
    if(zahlFeld(lelEl)) payload.lastEntriesLimit=lelEl.value;
    const dsdEl=document.getElementById('demaree-show-days');
    if(zahlFeld(dsdEl)) payload.demareeShowDays=dsdEl.value;
    const kfsdEl=document.getElementById('kaefigung-frei-show-days');
    if(zahlFeld(kfsdEl)) payload.kaefigungFreiShowDays=kfsdEl.value;
    // Alle-Spalten
    document.querySelectorAll('.all-col-chk').forEach(chk=>{
      payload['allCol_'+chk.dataset.key]=chk.checked?'true':'false';
    });
    // Startseite-Buttons
    document.querySelectorAll('.home-btn-place-sel').forEach(sel=>{
      const k=sel.dataset.key;
      const canHide=!!sel.querySelector('option[value="hidden"]');
      if(sel.value==='hidden'){ payload['homeBtn_'+k]='false'; return; }
      payload['homeBtnPlace_'+k]=sel.value;
      if(canHide) payload['homeBtn_'+k]='true';
    });
    document.querySelectorAll('.home-btn-size-sel').forEach(sel=>{
      payload['homeBtnSize_'+sel.dataset.key]=sel.value;
    });
    document.querySelectorAll('.home-btn-height-inp').forEach(inp=>{
      if(zahlFeld(inp)) payload['homeBtnHeight_'+inp.dataset.key]=inp.value;
    });
    document.querySelectorAll('.home-btn-text-chk').forEach(chk=>{
      payload['homeBtnShowText_'+chk.dataset.key]=chk.checked?'true':'false';
    });
    document.querySelectorAll('.home-btn-color-inp').forEach(inp=>{
      payload['homeBtnColor_'+inp.dataset.key]=inp.dataset.custom==='1'?inp.value:'';
    });
    // Globale Button-Farben (uebrige Menues)
    const ghostChkSave=document.getElementById('btn-ghost-color-chk'), ghostInpSave=document.getElementById('btn-ghost-color-inp');
    if(ghostChkSave) payload.btnGhostColor=(ghostChkSave.checked && ghostInpSave)?ghostInpSave.value:'';
    const primaryChkSave=document.getElementById('btn-primary-color-chk'), primaryInpSave=document.getElementById('btn-primary-color-inp');
    if(primaryChkSave) payload.btnPrimaryColor=(primaryChkSave.checked && primaryInpSave)?primaryInpSave.value:'';
    // HR-Nummern
    const hrNrsToggle=document.getElementById('toggle-hr-nrs');
    if(hrNrsToggle) payload.showHrNrs=hrNrsToggle.checked?'true':'false';
    // Suchfeld
    const showSearchToggle=document.getElementById('toggle-show-search');
    if(showSearchToggle) payload.showSearch=showSearchToggle.checked?'true':'false';
    // Automatische Kommasetzung bei Teilgewichten
    const autoKommaToggleSave=document.getElementById('toggle-auto-komma');
    if(autoKommaToggleSave) payload.autoKomma=autoKommaToggleSave.checked?'true':'false';
    // Aktions-Buttons
    document.querySelectorAll('.action-btn-chk').forEach(chk=>{
      payload['actionBtn_'+chk.dataset.key]=chk.checked?'true':'false';
    });
    // Beobachtungs-Buttons
    document.querySelectorAll('.obs-btn-chk').forEach(chk=>{
      payload['obsBtn_'+chk.dataset.key]=chk.checked?'true':'false';
    });
    const varroaAutoNextEl=document.getElementById('toggle-varroa-autonext');
    if(varroaAutoNextEl) payload.varroaAutoNext=varroaAutoNextEl.checked?'true':'false';
    const varroaFotoEl=document.getElementById('toggle-varroa-foto');
    if(varroaFotoEl) payload.varroaFotoSpeichern=varroaFotoEl.checked?'true':'false';
    return payload;
  }
  /* Automatisch speichern statt "Speichern"-Button: Aenderungen werden kurz
     gesammelt und dann gemeinsam gespeichert. Ausstehendes wird beim Verlassen
     der Seite sofort gespeichert (go() ruft dafuer window._leaveGuard auf).
     Ausgenommen: Datei-Felder, die Sammelfarbe (wirkt erst ueber ihren Button)
     und Felder mit eigener Logik (data-own-save). */
  let settingsSaveTimer=null, gespeichert={};
  function saveSettingsNow(){
    clearTimeout(settingsSaveTimer); settingsSaveTimer=null;
    /* Seite schon verlassen (das Entfernen eines Felds mit Fokus loest noch ein "change" aus):
       Die Felder fehlen dann, und der Betriebsname wuerde leer gespeichert. */
    if(!settingsRoot.isConnected) return;
    /* Nur geaenderte Werte schicken: So ueberschreibt eine laenger offene Seite nicht, was
       inzwischen auf einem anderen Geraet eingestellt wurde.
       Speichervorgaenge laufen nacheinander und vergleichen erst, wenn sie dran sind: Sonst galt
       "schnell wieder zurueckgestellt" als unveraendert, und am Server blieb der falsche Wert. */
    const stand=collectSettingsPayload();
    _einstellungenSpeichern=_einstellungenSpeichern.then(()=>sendeEinstellungen(stand));
  }
  async function sendeEinstellungen(stand){
    const payload={};
    for(const [k,v] of Object.entries(stand)) if(gespeichert[k]!==v) payload[k]=v;
    if(!Object.keys(payload).length) return;
    try{
      await api('POST','./api/settings',payload);
      Object.assign(gespeichert,payload);
      await loadSettings();
      updateBottomNav();
      showToast('Gespeichert ✓',1200);
    }catch(err){
      /* Unklar, ob der Server gespeichert hat -> beim naechsten Mal auf jeden Fall wieder schicken */
      for(const k of Object.keys(payload)) delete gespeichert[k];
      alert('Speichern fehlgeschlagen: '+err.message);
    }
  }
  function scheduleSettingsSave(delay=500){
    clearTimeout(settingsSaveTimer);
    settingsSaveTimer=setTimeout(saveSettingsNow, delay);
  }
  const isAutoSaveField=(el)=>el.matches('input,select,textarea') && el.type!=='file'
    && el.id!=='home-btn-bulk-color' && !el.hasAttribute('data-own-save');
  const settingsRoot=document.querySelector('.settings');
  settingsRoot.addEventListener('change', (e)=>{
    if(!isAutoSaveField(e.target)) return;
    if(e.target.type==='number') zahlBegrenzen(e.target);
    scheduleSettingsSave();
  });
  settingsRoot.addEventListener('input', (e)=>{
    const t=e.target;
    if(isAutoSaveField(t) && ['text','number','textarea'].includes(t.type)) scheduleSettingsSave(1200);
  });
  window._leaveGuard=()=>{ if(settingsSaveTimer) saveSettingsNow(); return false; };
  /* App neu geladen, geschlossen oder in den Hintergrund: Ausstehendes noch abschicken */
  window._beimVerlassen=()=>{ if(settingsSaveTimer) saveSettingsNow(); };
  /* Passwortschutz: Abschalten nur nach Rueckfrage, dann sofort speichern */
  document.getElementById('toggle-zugangsschutz')?.addEventListener('change', async(e)=>{
    const on=e.target.checked;
    if(!on && !confirm('Passwort-Abfrage wirklich abschalten? Dann ist die App für jeden im Netzwerk ohne Passwort erreichbar.')){
      e.target.checked=true; return;
    }
    try{
      await api('POST','./api/settings',{zugangDeaktiviert: on?'false':'true'});
      showToast('Gespeichert ✓',1200);
    }catch(err){ e.target.checked=!on; alert('Speichern fehlgeschlagen: '+err.message); }
  });
  const ts=$('#theme-select'); ts.value=currentTheme(); ts.onchange=()=>applyTheme(ts.value);
  const hrNrsToggle=document.getElementById('toggle-hr-nrs');
  if(hrNrsToggle) hrNrsToggle.checked=(einst.showHrNrs!=='false');
  const autoKommaToggle=document.getElementById('toggle-auto-komma');
  if(autoKommaToggle) autoKommaToggle.checked=(einst.autoKomma!=='false');
  const showSearchToggle=document.getElementById('toggle-show-search');
  if(showSearchToggle) showSearchToggle.checked=(einst.showSearch!=='false');
  /* Systemupdates: nur auf einem Raspberry Pi sichtbar. Einstellungen liegen in der
     settings-Tabelle (sysAutoNeustart/sysIntervallWochen), der Status kommt vom
     root-Skript ueber /api/systemupdate. */
  (async()=>{
    try{
      const d=await apiGet('./api/systemupdate');
      if(!d || !d.pi) return;
      const s=einst;
      const autoEl=document.getElementById('sysupd-auto'), intEl=document.getElementById('sysupd-intervall');
      autoEl.checked=(s.sysAutoNeustart!=='false');
      intEl.value=['4','8','12'].includes(s.sysIntervallWochen)?s.sysIntervallWochen:'4';
      const save=async()=>{
        try{
          await api('POST','./api/settings',{sysAutoNeustart:autoEl.checked?'true':'false',sysIntervallWochen:intEl.value});
          showToast('Gespeichert ✓',1200);
        }catch(err){ alert('Speichern fehlgeschlagen: '+err.message); }
      };
      autoEl.addEventListener('change',save); intEl.addEventListener('change',save);
      if(d.honigbox){
        document.getElementById('sysupd-honigbox').style.display='';
        document.getElementById('sysupd-felder').style.display='none';
      }
      const st=d.status||{}, teile=[];
      const fmt=(ts)=>new Date(ts*1000).toLocaleString('de-DE',{dateStyle:'medium',timeStyle:'short'});
      if(st.geprueft){
        teile.push('Letzte Prüfung: '+fmt(st.geprueft));
        if(st.letztes_update) teile.push('Letztes Systemupdate: '+fmt(st.letztes_update));
        teile.push(st.neustart_noetig?'Neustart nötig ('+(st.grund||'Systemupdate')+')':'Kein Neustart nötig');
        if(st.laufzeit_tage!=null) teile.push('Läuft seit '+st.laufzeit_tage+' Tagen');
        if(st.notiz) teile.push(st.notiz);
      }else teile.push('Noch keine Prüfung durchgeführt (läuft nachts um 5 Uhr).');
      document.getElementById('sysupd-status').textContent=teile.join(' · ');
      document.getElementById('sysupd-wrap').style.display='';
    }catch(_){}
  })();
  const zugangToggleLoad=document.getElementById('toggle-zugangsschutz');
  if(zugangToggleLoad) zugangToggleLoad.checked=(einst.zugangDeaktiviert!=='true');
  const varroaAutoNextToggle=document.getElementById('toggle-varroa-autonext');
  if(varroaAutoNextToggle) varroaAutoNextToggle.checked=(einst.varroaAutoNext==='true');
  const varroaFotoToggle=document.getElementById('toggle-varroa-foto');
  if(varroaFotoToggle) varroaFotoToggle.checked=(einst.varroaFotoSpeichern!=='false');
  // Aktions- und Beobachtungs-Buttons: Checkbox-Zustand (Default: alle an)
  {
    const s=einst;
    document.querySelectorAll('.action-btn-chk').forEach(chk=>{
      const stored = s['actionBtn_'+chk.dataset.key];
      chk.checked = ACTION_BTN_DEFAULT_OFF.has(chk.dataset.key) ? (stored === 'true') : (stored !== 'false');
    });
    document.querySelectorAll('.obs-btn-chk').forEach(chk=>{
      chk.checked = (s['obsBtn_'+chk.dataset.key] !== 'false');
    });
  }
  /* Ausgangsstand: Alles steht jetzt im Formular, gespeichert wird nur, was davon abweicht */
  gespeichert=collectSettingsPayload();
  /* Betriebsname bisher nur im Browser gespeichert: beim naechsten Speichern mit uebernehmen */
  gespeichert.betriebsname=einst.betriebsname;
  $('#import-input').onchange=async(ev)=>{
    const file=ev.target.files[0]; if(!file) return;
    if(!confirm('Backup importieren? Vorhandene Daten werden ersetzt.')){ ev.target.value=''; return; }
    try{
      const istZip = /\.zip$/i.test(file.name) || /^application\/(x-)?zip/i.test(file.type);
      const erg = istZip ? await api('POST','./api/restore',file,'application/zip')
        : await api('POST','./api/restore',JSON.parse(await file.text()));
      alert('Backup importiert.'+(erg?.fotosDefekt?`\n\n⚠ ${erg.fotosDefekt} beschädigte Fotos konnten nicht übernommen werden.`:'')); await loadSettings(); go('apiaries');
    }
    catch(err){alert('Import fehlgeschlagen: '+err.message);}
    finally{ ev.target.value=''; } // sonst loest dieselbe Datei beim zweiten Versuch nichts aus
  };
}

/* Wird sowohl aus den Einstellungen (Verwaltung) als auch direkt aus dem
   Ernte-Erfassen-Formular heraus aufgerufen (dort ohne vollen Seiten-Reload -
   onSaved bekommt id+name, um die Auswahl lokal zu aktualisieren). */
function trachtForm(existing, onSaved, onDeleted) {
  openModal(existing?'Tracht bearbeiten':'Neue Tracht',
    field('Name','name',existing?.name,true),
    async(data,close,neu)=>{
      const name = data.name.trim();
      if(!name) return alert('Bitte einen Namen eingeben.');
      let id = existing?.id;
      if(existing) await api('PUT','./api/trachten/'+existing.id,{name});
      else { const res = await api('POST','./api/trachten',{name, neueId:neu}); id = res.id; }
      close();
      if(onSaved) onSaved(id, name);
    },
    existing ? async(close)=>{
      if(!confirm('Diese Tracht wirklich löschen?')) return;
      await api('DELETE','./api/trachten/'+existing.id);
      close();
      if(onDeleted) onDeleted(existing.id);
    } : null, true);
}
function scaleForm(existing, after) {
  const typ = existing?.typ || WAAGEN_TYPEN[0][0];
  openModal(existing?'Waage bearbeiten':'Neue Waage',`
    ${field('Name','name',existing?.name,true)}${selectField('Typ','typ',typ,WAAGEN_TYPEN.map(([v,t])=>[v,t]))}${field('Adresse','url',existing?.url)}
    <p class="muted small">${WAAGEN_TYPEN.find(([v])=>v===typ)?.[2]||''} Welches Volk darauf steht, legst du beim Volk fest.</p>${textareaField('Notizen','notes',existing?.notes)}`,
    async(data,close,neu)=>{ if(!data.name.trim()) return alert('Bitte einen Namen eingeben.'); if(existing) await api('PUT','./api/scales/'+existing.id,data); else await api('POST','./api/scales',{...data, neueId:neu}); close(); if(after) after();
      if(data.url.trim() && data.url!==existing?.url) waageAbrufen(existing?.id||neu); });
}

/* ============================================================
   UI-Bausteine
   ============================================================ */
function emptyState(title,sub){
  return `<div class="empty"><svg viewBox="0 0 100 100" class="hex" aria-hidden="true"><polygon points="50,3 93,27 93,73 50,97 7,73 7,27"/></svg><div class="empty-title">${esc(title)}</div><div class="empty-sub">${esc(sub)}</div></div>`;
}
function field(label,name,val,required,type='text'){
  if(type==='date'){
    return `<label class="lbl">${esc(label)}${required?' *':''}</label>
      <div style="display:flex;gap:.4rem;align-items:center">
        <input class="inp" name="${name}" type="date" value="${esc(val??'')}" style="flex:1">
        <button type="button" class="btn btn-ghost btn-sm date-clear" data-clear="${name}" title="Datum löschen">✕</button>
      </div>`;
  }
  return `<label class="lbl">${esc(label)}${required?' *':''}</label><input class="inp" name="${name}" type="${type}" value="${esc(val??'')}">`;
}
function textareaField(label,name,val){
  return `<label class="lbl">${esc(label)}</label><textarea class="inp" name="${name}" rows="3">${esc(val??'')}</textarea>`;
}
function selectField(label,name,val,options){
  /* Gespeicherter Wert, den es in der Auswahl nicht (mehr) gibt: anzeigen und behalten,
     sonst ersetzt ihn der Browser beim Speichern still durch die erste Option. */
  if(val!=null && val!=='' && !options.some(([v])=>String(v)===String(val))) options=[...options,[val,val]];
  return `<label class="lbl">${esc(label)}</label><select class="inp" name="${name}">${options.map(([v,t])=>`<option value="${esc(v)}" ${String(v)===String(val??'')?'selected':''}>${esc(t)}</option>`).join('')}</select>`;
}

/* ---------- Honigraum-Editor (Punkt 4: Sortierung + Nummer editieren) ---------- */
function wireHR(colony) {
  const container = document.getElementById('hr-list');
  if (!container) return;
  const hrs = colony ? parseHR(colony) : [];
  const hierId = colony?.id || '';
  const geaendert = new Set(); // Honigraeume, deren Nummer hier von Hand geaendert wurde
  let andere = [];             // alle anderen Voelker, fuer den Hinweis auf doppelte Nummern
  const ladeAndere = async()=>{ andere=(await apiGet('./api/colonies?alle=1')).filter(v=>v.id!==hierId); };
  const trefferFuer = (nr, ausser) => hrTreffer([{id:hierId, honigRaeume:JSON.stringify(hrs.filter(h=>h!==ausser))}, ...andere], nr);
  const zeigeDoppelte = () => container.querySelectorAll('.hr-doppelt').forEach((box)=>{
    const hr = hrs[+box.dataset.i], treffer = geaendert.has(hr) ? trefferFuer(hr.nr, hr) : [];
    box.hidden = !treffer.length;
    box.innerHTML = treffer.length ? hrTrefferHTML(hr.nr, treffer, hierId)+'Beim Speichern wird sie doppelt gezählt.' : '';
  });

  const draw = () => {
    if(!hrs.length){ container.innerHTML='<p class="muted">Keine Honigräume eingetragen</p>'; syncHR(); return; }
    container.innerHTML = hrs.map((hr, i) => `
      <div class="hr-row">
        <span class="hr-position">${hrs.length - i}</span>
        <div class="hr-sort-ctrl">
          <button type="button" class="sort-btn hr-up" data-i="${i}" ${i===0?'disabled':''}>▲</button>
          <button type="button" class="sort-btn hr-down" data-i="${i}" ${i===hrs.length-1?'disabled':''}>▼</button>
        </div>
        <span class="hr-nr">Nr. <input class="inp hr-nr-inp" data-i="${i}" maxlength="2" value="${esc(hr.nr||'--')}" style="width:3rem;display:inline;padding:.1rem .3rem"></span>
        <input class="inp hr-date-inp" data-i="${i}" type="date" value="${esc(hr.date||'')}" style="width:9rem;display:inline;padding:.1rem .3rem">
        <button type="button" class="btn btn-ghost btn-sm hr-del" data-i="${i}">✕</button>
      </div>
      <div class="hr-doppelt" data-i="${i}" hidden></div>`).join('');
    container.querySelectorAll('.hr-del').forEach((b)=>b.onclick=()=>{ hrs.splice(+b.dataset.i,1); draw(); updateAddBtn(); });
    container.querySelectorAll('.hr-nr-inp').forEach((inp)=>inp.oninput=()=>{ const hr=hrs[+inp.dataset.i]; hr.nr=inp.value; geaendert.add(hr); syncHR(); zeigeDoppelte(); });
    container.querySelectorAll('.hr-date-inp').forEach((inp)=>inp.onchange=()=>{ hrs[+inp.dataset.i].date=inp.value; syncHR(); });
    container.querySelectorAll('.hr-up').forEach((b)=>b.onclick=()=>{ const i=+b.dataset.i; if(i>0){[hrs[i-1],hrs[i]]=[hrs[i],hrs[i-1]];draw();} });
    container.querySelectorAll('.hr-down').forEach((b)=>b.onclick=()=>{ const i=+b.dataset.i; if(i<hrs.length-1){[hrs[i],hrs[i+1]]=[hrs[i+1],hrs[i]];draw();} });
    syncHR(); zeigeDoppelte();
  };
  const syncHR = () => {
    let inp = document.getElementById('hr-data-input');
    if (!inp) { inp=document.createElement('input'); inp.type='hidden'; inp.name='honigRaeume'; inp.id='hr-data-input'; container.parentNode.appendChild(inp); }
    inp.value = JSON.stringify(hrs);
  };
  const updateAddBtn = () => { const btn=document.getElementById('btn-add-hr'); if(btn) btn.style.display=hrs.length>=HR_MAX?'none':''; };
  const addBtn = document.getElementById('btn-add-hr');
  if(addBtn) addBtn.onclick=()=>{
    const back=openModal('Honigraum hinzufügen',`
      <label class="lbl">Nummer (2-stellig)</label>
      <input class="inp" name="hrNr" type="text" maxlength="2" placeholder="leer = ohne Nummer" value="">
      <label class="lbl">Datum</label>
      <input class="inp" name="hrDate" type="date" value="${todayInput()}">`,
      async(data,close)=>{
        const nr=data.hrNr.trim().replace(/^-*$/,'--');
        /* Datum erst beim Anlegen lesen: Es kann nach dem Hinweis noch geaendert werden */
        const anlegen=()=>{ hrs.unshift({nr,date:back.querySelector('[name=hrDate]').value||todayInput()}); draw(); updateAddBtn(); close(); };
        if(nr!=='--'){
          await ladeAndere();
          const treffer=trefferFuer(nr);
          if(treffer.length) return hrDoppeltHinweis(back, nr, treffer, hierId, anlegen);
        }
        anlegen();
      },null);
  };
  draw();
  ladeAndere().then(zeigeDoppelte).catch(()=>{}); // ohne Netz scheitert spaetestens das Speichern sichtbar
}

/* Abdruck des Formularinhalts, um beim Schliessen zu erkennen, ob ungespeichert geaendert
   wurde: Felder, Haken, Beobachtungs-/Aktions-Knoepfe, Schwarmzellen-Zaehler und Fotos. */
function snapshotFormValues(form){
  return JSON.stringify([...form.querySelectorAll('input,select,textarea,.obs-btn,.cnt-val,.photo-grid img')].map((el)=>{
    if(el.type==='file') return '';
    if(el.type==='checkbox'||el.type==='radio') return el.checked;
    if(el.tagName==='IMG') return el.getAttribute('src');
    if(el.tagName==='BUTTON') return el.classList.contains('on')+el.textContent;
    return el.tagName==='SPAN' ? el.textContent : el.value;
  }));
}
function formIsDirty(form,initial){ return snapshotFormValues(form)!==initial; }
/* onSave(data, close, neueIdFuerPost): die ID bleibt fuer dieses Formular immer gleich, siehe neueId(). */
function openModal(title,bodyHTML,onSave,onDelete,noBackdropClose=false){
  const back=document.createElement('div');
  back.className='modal-back';
  back.innerHTML=`<div class="modal" role="dialog" aria-modal="true">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="btn btn-ghost modal-close" aria-label="Schließen">✕</button></div>
    <form class="modal-body">${bodyHTML}</form>
    <div class="modal-foot">${onDelete?'<button type="button" class="btn btn-danger btn-sm" id="m-del">Löschen</button>':'<span></span>'}
    <button type="button" class="btn btn-primary" id="m-save">Speichern</button></div></div>`;
  document.body.appendChild(back);
  const form=back.querySelector('.modal-body');
  const formId=neueId();
  const fotos=back._fotos={laufend:0, zaehlt:0, fehler:0};
  /* Erst merken, wenn der Aufrufer sein Formular fertig verdrahtet hat (Fotos, Honigraeume ...) */
  let initialValues=snapshotFormValues(form);
  queueMicrotask(()=>{ initialValues=snapshotFormValues(form); });
  const close=()=>{ back.remove(); ladeNeuWennFaellig(); };
  back._geaendert=()=>formIsDirty(form,initialValues);
  const closeGuarded=()=>{
    if((fotos.laufend>0 || formIsDirty(form,initialValues)) && !confirm('Ohne zu speichern schließen?')) return;
    close();
  };
  back.querySelector('.modal-close').onclick=closeGuarded;
  if(!noBackdropClose){ back.onclick=(e)=>{if(e.target===back)closeGuarded();}; }
  /* Datum-Löschen-Buttons */
  back.querySelectorAll('.date-clear').forEach(b=>b.onclick=()=>{
    const inp=form.querySelector(`input[name="${b.dataset.clear}"]`);
    if(inp) inp.value='';
  });
  const saveBtn=back.querySelector('#m-save');
  /* Enter in einem Feld = Speichern. Ohne das schickte der Browser das Formular selbst ab
     und lud die Seite neu - die Eingabe war weg. */
  form.addEventListener('submit',(e)=>{ e.preventDefault(); saveBtn.click(); });
  saveBtn.onclick=async()=>{
    saveBtn.disabled=true;
    try{
      if(fotos.laufend>0){
        const text=saveBtn.textContent, fehlerVorher=fotos.fehler, zaehlt=fotos.zaehlt>0;
        saveBtn.textContent=zaehlt?'Zählung läuft …':'Foto lädt …';
        while(fotos.laufend>0) await new Promise((r)=>setTimeout(r,100));
        saveBtn.textContent=text;
        if(!back.isConnected) return;
        if(fotos.fehler>fehlerVorher) return;
        if(zaehlt){ showToast('🔍 Zählung fertig – bitte Zahl prüfen und dann speichern.',4000); return; }
      }
      const data={};
      form.querySelectorAll('input[name],select[name],textarea[name]').forEach((el)=>{data[el.name]=el.value;});
      await onSave(data,close,formId);
    }
    catch(err){alert('Fehler: '+err.message);}
    finally{saveBtn.disabled=false;}
  };
  if(onDelete) back.querySelector('#m-del').onclick=async(ev)=>{
    ev.target.disabled=true;
    try{await onDelete(close);}
    catch(err){alert('Fehler: '+err.message);}
    finally{ev.target.disabled=false;}
  };
  return back;
}
/* Kurze Rückmeldung, verschwindet nach ca. 1 Sekunde von selbst */
/* duration=0: Toast bleibt stehen, bis man ihn antippt (statt automatisch zu verschwinden) -
   fuer Hinweise, die der Nutzer bewusst zur Kenntnis nehmen soll. */
function showToast(msg, duration=3000, isHtml=false){
  const t=document.createElement('div');
  t.className='toast';
  if(isHtml) t.innerHTML=msg; else t.textContent=msg;
  document.body.appendChild(t);
  if(duration===0){
    t.classList.add('toast-dismissible');
    t.title='Zum Schließen antippen';
    t.onclick=()=>{ t.classList.add('toast-out'); setTimeout(()=>t.remove(),300); };
    return;
  }
  setTimeout(()=>t.classList.add('toast-out'), duration);
  setTimeout(()=>t.remove(), duration+300);
}
function openLightbox(url,caption){
  const back=document.createElement('div');
  back.className='lightbox';
  back.innerHTML=`<figure><img src="${url}">${caption?`<figcaption>${esc(caption)}</figcaption>`:''}</figure>`;
  back.onclick=()=>back.remove();
  /* Klick aufs Bild selbst vergroessert es auf Originalgroesse (scrollbar) statt die Lightbox
     zu schliessen - vor allem am PC gedacht, wo es keine Pinch-Geste gibt. */
  back.querySelector('img').onclick=(e)=>{ e.stopPropagation(); back.classList.toggle('lightbox-zoomed'); };
  document.body.appendChild(back);
}

/* App nach Mitternacht aus dem Hintergrund geholt: ein nicht geaendertes "heute" im offenen
   Formular (Verkauf, Gewicht) auf den neuen Tag setzen, sonst wird mit gestern gebucht. */
document.addEventListener('visibilitychange',()=>{
  if(document.hidden) return window._beimVerlassen?.();
  const heute=todayInput();
  document.querySelectorAll('input[data-heute]').forEach((el)=>{
    if(el.dataset.heute===heute) return;
    if(el.value===el.dataset.heute) el.value=heute;
    el.dataset.heute=heute;
  });
});

window.addEventListener('pagehide',()=>window._beimVerlassen?.());

if('serviceWorker' in navigator){
  window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
  let _swRefreshing=false;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(_swRefreshing) return;
    _swRefreshing=true;
    _neuLadenFaellig=true;
    ladeNeuWennFaellig();
  });
}
render().then(()=>checkDueReminders());
