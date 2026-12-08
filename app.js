'use strict';
/* דיווח שעות — PWA */
const APP_VERSION = '1.0.0';
// הגנה מפני הטמעת האפליקציה בתוך אתר אחר (clickjacking)
if (window.top !== window.self) {
  document.documentElement.innerHTML = '';
  throw new Error('framing is not allowed');
}
const KEY = 'hoursapp.data.v1';
const SKEY = 'hoursapp.settings.v1';
const COLORS = ['#2563eb', '#16a34a', '#dc2626', '#9333ea', '#ea580c', '#0891b2', '#ca8a04', '#db2777', '#4b5563'];
const WORKDAYS = [0, 1, 2, 3, 4]; // ראשון–חמישי

// ---------- utils ----------
const $ = s => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const DAY = 864e5, HOUR = 36e5;
function fmtDur(ms) { const m = Math.round(ms / 60000); return Math.floor(m / 60) + ':' + pad(m % 60); }
function dateKey(d) { d = new Date(d); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function timeStr(d) { d = new Date(d); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function fmtDate(d) { d = new Date(d); return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear(); }
function startOfDay(d) { d = new Date(d); d.setHours(0, 0, 0, 0); return d; }
function addDays(d, n) { d = new Date(d); d.setDate(d.getDate() + n); return d; }
function startOfWeek(d) { d = startOfDay(d); return addDays(d, -((d.getDay() - settings.weekStart + 7) % 7)); }
const roundTo5 = ms => Math.round(ms / 3e5) * 3e5;
const DAY_FMT = new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long' });
const WD_FMT = new Intl.DateTimeFormat('he-IL', { weekday: 'short' });
const MONTH_FMT = new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' });
const ltr = s => `<span class="ltr">${s}</span>`;

// ---------- אימות נתונים ----------
// כל נתון שנכנס מבחוץ (אחסון מקומי, קובץ גיבוי, ענן) עובר כאן לפני שהוא נשמר או מוצג.
// מזהים וצבעים משולבים ב-HTML, ולכן מותרים בהם רק תווים בטוחים.
const KINDS = ['clients', 'projects', 'entries'];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const MAX_ITEMS = 100000;
const cleanStr = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, max).trim() : '';
const cleanTime = v => typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 4102444800000 ? Math.round(v) : 0; // עד שנת 2100
const cleanId = v => typeof v === 'string' && ID_RE.test(v) ? v : '';
function sanitizeItem(kind, o) {
  if (!o || typeof o !== 'object' || !cleanId(o.id)) return null;
  const base = { id: o.id, updatedAt: cleanTime(o.updatedAt) };
  if (o.deleted === true) return { ...base, deleted: true };
  if (kind === 'clients') {
    const name = cleanStr(o.name, 60);
    return name ? { ...base, name } : null;
  }
  if (kind === 'projects') {
    const name = cleanStr(o.name, 60);
    if (!name) return null;
    return { ...base, name, clientId: cleanId(o.clientId), color: COLOR_RE.test(o.color) ? o.color : COLORS[0], archived: o.archived === true };
  }
  if (kind === 'entries') {
    const start = cleanTime(o.start), end = cleanTime(o.end), projectId = cleanId(o.projectId);
    if (!projectId || !start || end <= start || end - start > 2 * DAY) return null;
    const out = { ...base, projectId, start, end, task: cleanStr(o.task, 120) };
    if (cleanTime(o.createdAt)) out.createdAt = cleanTime(o.createdAt);
    return out;
  }
  return null;
}
const sanitizeList = (kind, arr) => (Array.isArray(arr) ? arr.slice(0, MAX_ITEMS) : []).map(o => sanitizeItem(kind, o)).filter(Boolean);

// ---------- storage ----------
let data = loadData();
let settings = loadSettings();
function loadData() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(KEY)); } catch (e) { }
  d = d && typeof d === 'object' ? d : {};
  return { clients: sanitizeList('clients', d.clients), projects: sanitizeList('projects', d.projects), entries: sanitizeList('entries', d.entries) };
}
function loadSettings() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SKEY)); } catch (e) { }
  s = s && typeof s === 'object' ? s : {};
  const r = s.reminder && typeof s.reminder === 'object' ? s.reminder : {};
  return {
    weekStart: s.weekStart === 1 ? 1 : 0,
    reminder: {
      enabled: r.enabled === true,
      hour: Number.isInteger(r.hour) && r.hour >= 12 && r.hour <= 23 ? r.hour : 17,
      dismissed: /^\d{4}-\d{2}-\d{2}$/.test(r.dismissed) ? r.dismissed : ''
    }
  };
}
function saveData() { localStorage.setItem(KEY, JSON.stringify(data)); updateReminderMeta(); }
function saveSettings() { localStorage.setItem(SKEY, JSON.stringify(settings)); updateReminderMeta(); }

const allProjects = () => data.projects.filter(p => !p.deleted);
const liveProjects = () => allProjects().filter(p => !p.archived);
const allEntries = () => data.entries.filter(e => !e.deleted);
const proj = id => data.projects.find(p => p.id === id && !p.deleted) || { name: '(פרויקט נמחק)', color: '#9ca3af' };
const allClients = () => data.clients.filter(c => !c.deleted);
const NO_CLIENT = 'ללא לקוח';
const client = id => (id && data.clients.find(c => c.id === id && !c.deleted)) || { id: '', name: NO_CLIENT };
const clientOf = p => client(p && p.clientId);
const heSort = (a, b) => a.localeCompare(b, 'he');
// מקבץ פרויקטים לפי לקוח (ללא לקוח — בסוף)
function clientGroups(projects, includeEmptyClients) {
  const groups = new Map();
  if (includeEmptyClients) for (const c of allClients()) groups.set(c.id, []);
  for (const p of projects) {
    const k = clientOf(p).id;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  return [...groups].map(([cid, ps]) => ({ cid, name: client(cid).name, projects: ps.sort((a, b) => heSort(a.name, b.name)) }))
    .sort((a, b) => (a.cid === '' ? 1 : 0) - (b.cid === '' ? 1 : 0) || heSort(a.name, b.name));
}

function upsert(kind, obj) {
  obj.updatedAt = Date.now();
  const arr = data[kind];
  const i = arr.findIndex(o => o.id === obj.id);
  if (i < 0) arr.push(obj); else arr[i] = obj;
  saveData();
  if (sync) sync.push(kind, obj);
}
const removeItem = (kind, id) => upsert(kind, { id, deleted: true });

function sumIn(a, b, filter) {
  let t = 0;
  for (const e of allEntries()) {
    if (filter && !filter(e)) continue;
    const s = Math.max(e.start, a), en = Math.min(e.end, b);
    if (en > s) t += en - s;
  }
  return t;
}
const entriesIn = (a, b, filter) => allEntries().filter(e => e.start >= a && e.start < b && (!filter || filter(e))).sort((x, y) => x.start - y.start);

// ---------- views ----------
let view = 'home';
const TITLES = { home: 'דיווח שעות', log: 'יומן', reports: 'דוחות', settings: 'הגדרות' };
function render() {
  $('#title').textContent = TITLES[view];
  document.querySelectorAll('.view').forEach(s => s.hidden = s.id !== 'view-' + view);
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  ({ home: renderHome, log: renderLog, reports: renderReports, settings: renderSettings })[view]();
  updateSyncBadge();
}

function entryRow(e, showDate) {
  const p = proj(e.projectId);
  const sub = [esc(clientOf(p).name), e.task ? esc(e.task) : '', showDate ? fmtDate(e.start) : ''].filter(Boolean).join(' · ');
  return `<button class="entry" data-act="edit" data-id="${e.id}">
    <span class="dot" style="background:${p.color}"></span>
    <span class="en"><span class="ep">${esc(p.name)}</span>${sub ? `<span class="eno">${sub}</span>` : ''}</span>
    <span class="et"><span class="ed">${ltr(fmtDur(e.end - e.start))}</span><span class="er">${ltr(timeStr(e.start) + '–' + timeStr(e.end))}</span></span>
  </button>`;
}

function missingDays() {
  const r = settings.reminder;
  if (!r.enabled || r.dismissed === dateKey(Date.now())) return [];
  const es = allEntries();
  if (!es.length) return [];
  const first = startOfDay(Math.min(...es.map(e => e.start))).getTime();
  const have = new Set(es.map(e => dateKey(e.start)));
  const now = new Date(), out = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(startOfDay(now), -i);
    if (d.getTime() < first) break;
    if (i === 0 && now.getHours() < r.hour) continue;
    if (WORKDAYS.includes(d.getDay()) && !have.has(dateKey(d))) out.push(d);
  }
  return out.reverse();
}

function renderHome() {
  const now = Date.now(), today = startOfDay(now).getTime();
  const tToday = sumIn(today, today + DAY);
  const tWeek = sumIn(startOfWeek(now).getTime(), today + DAY);
  const m0 = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime();
  const tMonth = sumIn(m0, today + DAY);
  const projects = liveProjects();
  let h = `<div class="stats">
    <div class="stat"><div class="stat-v">${ltr(fmtDur(tToday))}</div><div class="stat-l">היום</div></div>
    <div class="stat"><div class="stat-v">${ltr(fmtDur(tWeek))}</div><div class="stat-l">השבוע</div></div>
    <div class="stat"><div class="stat-v">${ltr(fmtDur(tMonth))}</div><div class="stat-l">החודש</div></div>
  </div>`;
  const miss = missingDays();
  if (miss.length) {
    h += `<div class="banner"><div class="banner-t">חסרים דיווחים 🔔</div>
      <div class="chips">${miss.map(d => `<button class="chip" data-act="new-entry" data-date="${dateKey(d)}">${WD_FMT.format(d)} ${d.getDate()}/${d.getMonth() + 1}</button>`).join('')}</div>
      <button class="link" data-act="dismiss-reminder">הסתרה להיום</button></div>`;
  }
  if (!projects.length) {
    h += `<div class="empty"><p>כדי להתחיל, הוסיפי את הפרויקט הראשון.</p><button class="btn btn-primary" data-act="new-project">+ פרויקט חדש</button></div>`;
  } else {
    h += `<button class="btn btn-primary wide big" data-act="new-entry">+ דיווח חדש</button>
      <h2 class="sec">דיווח מהיר לפרויקט</h2>
      <div class="proj-grid">${clientGroups(projects).flatMap(g => g.projects).map(p => `<button class="proj-btn" style="--c:${p.color}" data-act="new-entry" data-project="${p.id}"><span class="pn">${esc(p.name)}</span><span class="ps">${esc(clientOf(p).name)}</span></button>`).join('')}</div>`;
  }
  const todays = entriesIn(today, today + DAY).reverse();
  h += `<h2 class="sec">הדיווחים של היום</h2>` + (todays.length
    ? `<div class="card list">${todays.map(e => entryRow(e)).join('')}</div>`
    : `<p class="muted">עוד אין דיווחים היום.</p>`);
  $('#view-home').innerHTML = h;
}

let logMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
function renderLog() {
  const a = logMonth.getTime(), b = new Date(logMonth.getFullYear(), logMonth.getMonth() + 1, 1).getTime();
  const list = entriesIn(a, b).reverse();
  const total = list.reduce((s, e) => s + e.end - e.start, 0);
  let h = `<div class="month-nav">
    <button class="icon-btn" data-act="log-prev" aria-label="חודש קודם">→</button>
    <div class="center"><div class="mn">${MONTH_FMT.format(logMonth)}</div><div class="muted small">סה"כ ${ltr(fmtDur(total))} · ${list.length} דיווחים</div></div>
    <button class="icon-btn" data-act="log-next" aria-label="חודש הבא">←</button></div>`;
  if (!list.length) h += `<div class="empty"><p>אין דיווחים בחודש הזה.</p></div>`;
  const groups = new Map();
  for (const e of list) { const k = dateKey(e.start); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
  for (const [k, es] of groups) {
    const dt = es.reduce((s, e) => s + e.end - e.start, 0);
    h += `<div class="day-h"><span>${DAY_FMT.format(es[0].start)}</span><span>${ltr(fmtDur(dt))}</span></div>
      <div class="card list">${es.slice().reverse().map(e => entryRow(e)).join('')}</div>`;
  }
  h += `<button class="btn btn-secondary wide" data-act="new-entry">+ דיווח חדש</button>`;
  $('#view-log').innerHTML = h;
}

// ---------- reports ----------
let rep = { range: 'month', from: '', to: '', client: '', project: '' };
function getRange() {
  const now = new Date(); let a, b;
  switch (rep.range) {
    case 'week': a = startOfWeek(now); b = addDays(a, 7); break;
    case 'lastweek': b = startOfWeek(now); a = addDays(b, -7); break;
    case 'month': a = new Date(now.getFullYear(), now.getMonth(), 1); b = new Date(now.getFullYear(), now.getMonth() + 1, 1); break;
    case 'lastmonth': a = new Date(now.getFullYear(), now.getMonth() - 1, 1); b = new Date(now.getFullYear(), now.getMonth(), 1); break;
    default: a = parseDate(rep.from); b = addDays(parseDate(rep.to), 1);
  }
  return [a.getTime(), b.getTime()];
}
const hrs = ms => Math.round(ms / HOUR * 100) / 100;
const repClientId = () => rep.client === '__none' ? '' : rep.client;
function reportFilter() {
  if (rep.project) return e => e.projectId === rep.project;
  if (rep.client) return e => clientOf(proj(e.projectId)).id === repClientId();
  return null;
}
// מקבץ את הדיווחים: לקוח ← פרויקט ← משימה
function reportData() {
  const [a, b] = getRange();
  const list = entriesIn(a, b, reportFilter());
  const cMap = new Map(), tMap = new Map();
  for (const e of list) {
    const d = e.end - e.start, p = proj(e.projectId), c = clientOf(p);
    if (!cMap.has(c.id)) cMap.set(c.id, { cid: c.id, name: c.name, t: 0, pm: new Map() });
    const cg = cMap.get(c.id); cg.t += d;
    if (!cg.pm.has(e.projectId)) cg.pm.set(e.projectId, { id: e.projectId, name: p.name, color: p.color, client: c.name, t: 0 });
    cg.pm.get(e.projectId).t += d;
    const tk = e.projectId + '\u0000' + (e.task || '');
    if (!tMap.has(tk)) tMap.set(tk, { pid: e.projectId, project: p.name, client: c.name, color: p.color, task: e.task || '', t: 0 });
    tMap.get(tk).t += d;
  }
  const clients = [...cMap.values()].map(c => ({ cid: c.cid, name: c.name, t: c.t, projects: [...c.pm.values()].sort((x, y) => y.t - x.t) }))
    .sort((x, y) => y.t - x.t);
  const projects = clients.flatMap(c => c.projects);
  const tasks = [...tMap.values()].sort((x, y) => heSort(x.client, y.client) || heSort(x.project, y.project) || y.t - x.t);
  const total = list.reduce((s, e) => s + e.end - e.start, 0);
  const days = new Set(list.map(e => dateKey(e.start))).size;
  return { a, b, list, total, days, clients, projects, tasks };
}
function reportScope() {
  if (rep.project) { const p = proj(rep.project); return `${clientOf(p).name} · ${p.name}`; }
  if (rep.client) return client(repClientId()).name;
  return '';
}
function renderReports() {
  const R = reportData();
  const chips = [['week', 'השבוע'], ['lastweek', 'שבוע שעבר'], ['month', 'החודש'], ['lastmonth', 'חודש שעבר'], ['custom', 'טווח אחר']];
  const pct = t => Math.round(t / (R.total || 1) * 100);
  const bar = (name, t, color, max, cls = '') => `<div class="bar-row ${cls}"><div class="bar-top"><span>${esc(name)}</span><span>${ltr(fmtDur(t))} · ${pct(t)}%</span></div>
    <div class="bar"><span style="width:${(t / (max || 1) * 100).toFixed(1)}%;background:${color}"></span></div></div>`;
  let h = `<div class="chips">${chips.map(([k, l]) => `<button class="chip${rep.range === k ? ' on' : ''}" data-act="range" data-range="${k}">${l}</button>`).join('')}</div>`;
  if (rep.range === 'custom') h += `<div class="row"><label>מתאריך<input type="date" id="rep-from" value="${rep.from}"></label><label>עד תאריך<input type="date" id="rep-to" value="${rep.to}"></label></div>`;
  const clientsList = allClients().sort((a, b) => heSort(a.name, b.name));
  const hasNoClient = allProjects().some(p => !clientOf(p).id);
  const projOpts = allProjects().filter(p => !rep.client || clientOf(p).id === repClientId());
  h += `<div class="row"><label>לקוח<select id="rep-client"><option value="">כל הלקוחות</option>
      ${clientsList.map(c => `<option value="${c.id}"${rep.client === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}
      ${hasNoClient ? `<option value="__none"${rep.client === '__none' ? ' selected' : ''}>${NO_CLIENT}</option>` : ''}</select></label>
    <label>פרויקט<select id="rep-project"><option value="">כל הפרויקטים</option>
      ${clientGroups(projOpts).map(g => `<optgroup label="${esc(g.name)}">${g.projects.map(p => `<option value="${p.id}"${rep.project === p.id ? ' selected' : ''}>${esc(p.name)}${p.archived ? ' (ארכיון)' : ''}</option>`).join('')}</optgroup>`).join('')}
    </select></label></div>`;
  const scope = reportScope();
  h += `<div class="card pad total-card">
    ${scope ? `<div class="small"><b>${esc(scope)}</b></div>` : ''}
    <div class="muted small">${ltr(fmtDate(R.a) + ' – ' + fmtDate(R.b - 1))}</div>
    <div class="total-v">${ltr(fmtDur(R.total))}</div>
    <div class="muted small">${hrs(R.total).toFixed(2)} שעות · ${R.days} ימי עבודה · ${R.list.length} דיווחים</div></div>`;
  if (!R.list.length) h += `<p class="muted center">אין דיווחים בטווח הזה.</p>`;
  else if (rep.project) {
    const ts = R.tasks.slice().sort((x, y) => y.t - x.t);
    h += `<h2 class="sec">לפי משימה</h2><div class="card pad bars">${ts.map(t => bar(t.task || 'ללא משימה', t.t, t.color, ts[0].t)).join('')}</div>`;
  } else if (rep.client) {
    h += `<h2 class="sec">לפי פרויקט</h2><div class="card pad bars">${R.projects.map(p => bar(p.name, p.t, p.color, R.projects[0].t)).join('')}</div>`;
  } else {
    const max = R.clients[0].t;
    h += `<h2 class="sec">לפי לקוח ופרויקט</h2><div class="card pad bars">${R.clients.map(c =>
      bar(c.name, c.t, '#64748b', max, 'client') + c.projects.map(p => bar(p.name, p.t, p.color, max, 'sub')).join('')).join('')}</div>`;
  }
  h += `<h2 class="sec">דוח אקסל</h2><p class="muted small">כולל גיליונות: דיווחים, לפי לקוח, לפי פרויקט, לפי משימה.</p><div class="btn-row">
    ${navigator.canShare ? `<button class="btn btn-primary" data-act="xlsx-share">📧 שליחה במייל / שיתוף</button>` : ''}
    <button class="btn btn-secondary" data-act="xlsx-download">⬇ הורדת קובץ</button></div>`;
  $('#view-reports').innerHTML = h;
}

function buildXlsx() {
  const R = reportData();
  if (!R.list.length) { toast('אין דיווחים בטווח הזה'); return null; }
  const { S, dateSerial, timeSerial } = XLSX;
  const scope = reportScope();
  const title = `דוח שעות ${fmtDate(R.a)} – ${fmtDate(R.b - 1)}` + (scope ? ` · ${scope}` : '');
  const H = arr => arr.map(v => ({ v, s: S.header }));
  const num = t => ({ v: hrs(t), s: S.num }), dur = t => ({ v: t / DAY, s: S.dur }), pc = t => ({ v: t / R.total, s: S.pct });
  const bold = v => ({ v, s: S.textBold }), numB = t => ({ v: hrs(t), s: S.numBold }), durB = t => ({ v: t / DAY, s: S.durBold });
  const top = () => [[{ v: title, s: S.title }], []];

  // גיליון 1: כל הדיווחים
  const rows = [...top(), H(['תאריך', 'יום', 'לקוח', 'פרויקט', 'משימה', 'התחלה', 'סיום', 'משך', 'שעות'])];
  for (const e of R.list) {
    const s = new Date(e.start), en = new Date(e.end), d = e.end - e.start, p = proj(e.projectId);
    rows.push([{ v: dateSerial(s), s: S.date }, WD_FMT.format(s), clientOf(p).name, p.name, e.task || '',
      { v: timeSerial(s), s: S.time }, { v: timeSerial(en), s: S.time }, dur(d), num(d)]);
  }
  const last = rows.length;
  rows.push([bold('סה"כ'), '', '', '', '', '', '',
    { f: `SUM(H4:H${last})`, v: R.total / DAY, s: S.durBold }, { f: `SUM(I4:I${last})`, v: hrs(R.total), s: S.numBold }]);

  // גיליון 2: לפי לקוח
  const byClient = [...top(), H(['לקוח', 'שעות', 'משך', 'אחוז'])];
  for (const c of R.clients) byClient.push([c.name, num(c.t), dur(c.t), pc(c.t)]);
  byClient.push([bold('סה"כ'), numB(R.total), durB(R.total), { v: 1, s: S.pct }]);

  // גיליון 3: לפי לקוח ופרויקט, עם סיכום ביניים לכל לקוח
  const byProject = [...top(), H(['לקוח', 'פרויקט', 'שעות', 'משך', 'אחוז'])];
  for (const c of R.clients) {
    for (const p of c.projects) byProject.push([c.name, p.name, num(p.t), dur(p.t), pc(p.t)]);
    byProject.push([bold(`סה"כ ${c.name}`), '', numB(c.t), durB(c.t), pc(c.t)], []);
  }
  byProject.push([bold('סה"כ כללי'), '', numB(R.total), durB(R.total), { v: 1, s: S.pct }]);

  // גיליון 4: לפי משימה
  const byTask = [...top(), H(['לקוח', 'פרויקט', 'משימה', 'שעות', 'משך'])];
  for (const t of R.tasks) byTask.push([t.client, t.project, t.task || 'ללא משימה', num(t.t), dur(t.t)]);
  byTask.push([bold('סה"כ'), '', '', numB(R.total), durB(R.total)]);

  const blob = XLSX.build([
    { name: 'דיווחים', rows, widths: [12, 8, 20, 22, 30, 9, 9, 9, 9], freeze: 3 },
    { name: 'לפי לקוח', rows: byClient, widths: [26, 10, 10, 10], freeze: 3 },
    { name: 'לפי פרויקט', rows: byProject, widths: [24, 24, 10, 10, 10], freeze: 3 },
    { name: 'לפי משימה', rows: byTask, widths: [22, 22, 30, 10, 10], freeze: 3 }
  ]);
  const safe = s => s.replace(/[\\/:*?"<>|·]+/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-');
  const name = `דוח-שעות_${scope ? safe(scope) + '_' : ''}${dateKey(R.a)}_${dateKey(R.b - 1)}.xlsx`;
  return { blob, name, title, R };
}
async function exportXlsx(share) {
  const x = buildXlsx(); if (!x) return;
  if (share) {
    const file = new File([x.blob], x.name, { type: x.blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: x.title, text: `${x.title}\nסה"כ ${fmtDur(x.R.total)} שעות (${(x.R.total / HOUR).toFixed(2)})` });
      } catch (e) { if (e.name !== 'AbortError') toast('השיתוף נכשל'); }
      return;
    }
    toast('שיתוף קבצים לא נתמך כאן — מוריד את הקובץ');
  }
  download(x.blob, x.name);
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

// ---------- settings ----------
function renderSettings() {
  const live = liveProjects(), arch = allProjects().filter(p => p.archived);
  const projTotal = id => allEntries().filter(e => e.projectId === id).reduce((s, e) => s + e.end - e.start, 0);
  const row = (p, showClient) => `<button class="entry" data-act="edit-project" data-id="${p.id}"><span class="dot" style="background:${p.color}"></span>
      <span class="en"><span class="ep">${esc(p.name)}</span>${showClient ? `<span class="eno">${esc(clientOf(p).name)}</span>` : ''}</span>
      <span class="et"><span class="ed">${ltr(fmtDur(projTotal(p.id)))}</span><span class="er">סה"כ</span></span></button>`;
  let h = `<h2 class="sec">סנכרון לענן</h2><div class="card pad">${syncHtml()}</div>`;
  h += `<h2 class="sec">לקוחות ופרויקטים</h2>`;
  const groups = clientGroups(live, true);
  if (!groups.length) h += `<p class="muted">עוד אין לקוחות ופרויקטים.</p>`;
  for (const g of groups) {
    const t = g.projects.reduce((s, p) => s + projTotal(p.id), 0);
    h += `<div class="client-h">${g.cid ? `<button class="client-name" data-act="edit-client" data-id="${g.cid}">${esc(g.name)} <span class="muted">✎</span></button>` : `<span class="client-name">${esc(g.name)}</span>`}<span class="muted small">${ltr(fmtDur(t))}</span></div>
      <div class="card list">${g.projects.length ? g.projects.map(p => row(p)).join('') : `<button class="entry muted" data-act="new-project" data-client="${g.cid}">+ הוספת פרויקט ללקוח</button>`}</div>`;
  }
  h += `<div class="btn-row mt"><button class="btn btn-primary" data-act="new-project">+ פרויקט חדש</button><button class="btn btn-secondary" data-act="new-client">+ לקוח חדש</button></div>`;
  if (arch.length) h += `<h2 class="sec">פרויקטים בארכיון</h2><div class="card list faded">${arch.map(p => row(p, true)).join('')}</div>`;
  const r = settings.reminder;
  h += `<h2 class="sec">תזכורת לדיווח</h2><div class="card pad">
    <label class="switch"><input type="checkbox" id="rem-on"${r.enabled ? ' checked' : ''}><span>תזכורת בימים א׳–ה׳ אם לא דיווחתי</span></label>
    <label>החל מהשעה<select id="rem-hour"${r.enabled ? '' : ' disabled'}>${Array.from({ length: 12 }, (_, i) => i + 12).map(hh => `<option value="${hh}"${hh === r.hour ? ' selected' : ''}>${hh}:00</option>`).join('')}</select></label>
    <p class="muted small" id="rem-note">${reminderNote()}</p></div>`;
  h += `<h2 class="sec">כללי</h2><div class="card pad"><label>השבוע מתחיל ביום<select id="week-start">
    <option value="0"${settings.weekStart === 0 ? ' selected' : ''}>ראשון</option><option value="1"${settings.weekStart === 1 ? ' selected' : ''}>שני</option></select></label></div>`;
  h += `<h2 class="sec">גיבוי</h2><div class="card pad">
    <p class="muted small">גיבוי ידני לקובץ (בנוסף לסנכרון לענן).</p>
    <div class="btn-row"><button class="btn btn-secondary" data-act="backup">גיבוי לקובץ</button><button class="btn btn-secondary" data-act="restore">ייבוא מגיבוי</button></div>
    <input type="file" id="restore-file" accept=".json,application/json" hidden></div>`;
  h += `<h2 class="sec">פרטיות</h2><div class="card pad">
    <p class="muted small">הנתונים נשמרים במכשיר הזה${syncState.status === 'off' ? ' בלבד' : ' ובחשבון הענן שלך'}. האפליקציה לא אוספת סטטיסטיקות ולא שולחת מידע לשום גורם אחר.</p>
    <button class="btn btn-danger" data-act="wipe">מחיקת כל הנתונים מהמכשיר הזה</button></div>`;
  h += `<p class="muted small center">${allEntries().length} דיווחים · גרסה ${APP_VERSION}</p>`;
  $('#view-settings').innerHTML = h;
}

// ---------- dialogs ----------
const dlg = () => $('#dlg');
function openDialog(html, onAction) {
  const d = dlg(); d.innerHTML = html;
  const f = d.querySelector('form');
  f.addEventListener('submit', ev => {
    ev.preventDefault();
    const act = ev.submitter ? ev.submitter.value : 'save';
    if (act === 'cancel') { d.close(); return; }
    if (onAction(act, f) !== false) d.close();
  });
  d.showModal();
  return f;
}

function lastProjectId() {
  const live = new Set(liveProjects().map(p => p.id));
  const e = allEntries().filter(e => live.has(e.projectId)).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return e ? e.projectId : liveProjects()[0]?.id;
}
function defaultTimes(day) {
  const today = dateKey(Date.now());
  day = day || today;
  const d0 = parseDate(day).getTime();
  const prev = allEntries().filter(e => dateKey(e.start) === day).sort((a, b) => b.end - a.end)[0];
  const start = prev ? prev.end : d0 + 9 * HOUR;
  let end;
  if (day === today) { end = roundTo5(Date.now()); if (end <= start) end = start + HOUR; }
  else end = prev ? start + HOUR : d0 + 17 * HOUR;
  return { start, end };
}
function readTimes(f) {
  if (!f.date.value || !f.from.value || !f.to.value) return null;
  const d = parseDate(f.date.value);
  const [h1, m1] = f.from.value.split(':').map(Number), [h2, m2] = f.to.value.split(':').map(Number);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h1, m1).getTime();
  let end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h2, m2).getTime();
  if (end === start) return null;
  if (end < start) end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, h2, m2).getTime(); // חוצה חצות
  return { start, end };
}
function tasksFor(pid) {
  const seen = new Set(), out = [];
  for (const e of allEntries().filter(e => e.projectId === pid && e.task).sort((a, b) => b.start - a.start)) {
    if (!seen.has(e.task)) { seen.add(e.task); out.push(e.task); if (out.length >= 30) break; }
  }
  return out;
}

function openEntry(entry, opts = {}) {
  if (!entry && !liveProjects().length) { toast('קודם צריך להוסיף פרויקט'); openProject(); return; }
  const isNew = !entry;
  let e = entry;
  if (isNew) e = { projectId: opts.projectId || lastProjectId(), task: '', ...defaultTimes(opts.date) };
  const options = clientGroups(allProjects().filter(p => !p.archived || p.id === e.projectId))
    .map(g => `<optgroup label="${esc(g.name)}">${g.projects.map(p => `<option value="${p.id}"${p.id === e.projectId ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>`).join('');
  const f = openDialog(`<form class="dlg-form" novalidate>
    <h3>${isNew ? 'דיווח חדש' : 'עריכת דיווח'}</h3>
    <label>פרויקט<select name="project">${options}</select></label>
    <label>תאריך<input type="date" name="date" value="${dateKey(e.start)}"></label>
    <div class="row"><label>שעת התחלה<input type="time" name="from" value="${timeStr(e.start)}"></label>
      <label>שעת סיום<input type="time" name="to" value="${timeStr(e.end)}"></label></div>
    <div class="dur-out" id="dur-out"></div>
    <label>משימה (לא חובה)<input name="task" list="task-list" maxlength="120" value="${esc(e.task || '')}" placeholder="על מה עבדת?" autocomplete="off"></label>
    <datalist id="task-list"></datalist>
    <div class="dlg-actions">
      <button class="btn btn-primary" value="save">שמירה</button>
      <button class="btn btn-secondary" value="cancel">ביטול</button>
      ${isNew ? '' : '<button class="btn btn-danger" value="delete">מחיקה</button>'}
    </div></form>`, (act, f) => {
    if (act === 'delete') {
      if (!confirm('למחוק את הדיווח?')) return false;
      removeItem('entries', entry.id); render(); toast('הדיווח נמחק'); return;
    }
    const t = readTimes(f);
    if (!t) { toast('שעת ההתחלה והסיום לא תקינות'); return false; }
    if (t.end - t.start > 16 * HOUR && !confirm(`הדיווח הוא ${fmtDur(t.end - t.start)} שעות. לשמור?`)) return false;
    upsert('entries', { id: isNew ? uid() : entry.id, projectId: f.project.value, start: t.start, end: t.end, task: f.task.value.trim(), createdAt: isNew ? Date.now() : (entry.createdAt || entry.updatedAt) });
    render(); toast(isNew ? 'הדיווח נשמר' : 'הדיווח עודכן');
  });
  const out = f.querySelector('#dur-out');
  const updDur = () => {
    const t = readTimes(f);
    out.innerHTML = t ? `משך: ${ltr(fmtDur(t.end - t.start))}${t.end - t.start > 0 && new Date(t.end).getDate() !== new Date(t.start).getDate() ? ' (עד למחרת)' : ''}` : '<span class="err">שעות לא תקינות</span>';
  };
  const fillTasks = () => { f.querySelector('#task-list').innerHTML = tasksFor(f.project.value).map(t => `<option value="${esc(t)}">`).join(''); };
  ['from', 'to', 'date'].forEach(n => { f[n].addEventListener('input', updDur); f[n].addEventListener('change', updDur); });
  f.project.addEventListener('change', fillTasks);
  updDur(); fillTasks();
}

function openProject(p, opts = {}) {
  const isNew = !p;
  const color = p ? p.color : COLORS[allProjects().length % COLORS.length];
  const clients = allClients().sort((a, b) => heSort(a.name, b.name));
  const curClient = p ? clientOf(p).id : (opts.clientId || '');
  const selNew = !clients.length || (!curClient && isNew);
  const clientOpts = clients.map(c => `<option value="${c.id}"${c.id === curClient ? ' selected' : ''}>${esc(c.name)}</option>`).join('')
    + `<option value="__new"${selNew ? ' selected' : ''}>+ לקוח חדש…</option>`;
  const f = openDialog(`<form class="dlg-form" novalidate>
    <h3>${isNew ? 'פרויקט חדש' : 'עריכת פרויקט'}</h3>
    <label>לקוח<select name="client">${!isNew && !curClient ? `<option value="" selected>${NO_CLIENT}</option>` : ''}${clientOpts}</select></label>
    <label id="new-client-wrap"${selNew ? '' : ' hidden'}>שם הלקוח החדש<input name="newClient" maxlength="60" placeholder="לדוגמה: חברת ABC"></label>
    <label>שם הפרויקט<input name="name" maxlength="60" value="${esc(p?.name || '')}" placeholder="לדוגמה: אתר חדש"></label>
    <div><div class="lbl">צבע</div><div class="swatches">${COLORS.map(c => `<label class="sw"><input type="radio" name="color" value="${c}"${c === color ? ' checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div></div>
    ${isNew ? '' : `<label class="switch"><input type="checkbox" name="archived"${p.archived ? ' checked' : ''}><span>בארכיון (מוסתר ממסך הדיווח)</span></label>`}
    <div class="dlg-actions">
      <button class="btn btn-primary" value="save">שמירה</button>
      <button class="btn btn-secondary" value="cancel">ביטול</button>
      ${isNew ? '' : '<button class="btn btn-danger" value="delete">מחיקה</button>'}
    </div></form>`, (act, f) => {
    if (act === 'delete') {
      const es = allEntries().filter(e => e.projectId === p.id);
      const msg = es.length ? `לפרויקט יש ${es.length} דיווחים. למחוק את הפרויקט ואת כל הדיווחים שלו?\n(אפשר במקום זה להעביר לארכיון)` : 'למחוק את הפרויקט?';
      if (!confirm(msg)) return false;
      es.forEach(e => removeItem('entries', e.id));
      removeItem('projects', p.id); render(); toast('הפרויקט נמחק'); return;
    }
    const name = f.name.value.trim();
    let clientId = f.client.value;
    if (clientId === '__new') {
      const cname = f.newClient.value.trim();
      if (!cname) { toast('צריך לבחור לקוח או להזין שם ללקוח חדש'); return false; }
      clientId = ensureClient(cname);
    }
    if (!name) { toast('צריך לתת שם לפרויקט'); return false; }
    upsert('projects', { id: isNew ? uid() : p.id, name, clientId, color: f.color.value, archived: !isNew && f.archived.checked });
    render(); toast('נשמר');
  });
  const wrap = f.querySelector('#new-client-wrap');
  f.client.addEventListener('change', () => { wrap.hidden = f.client.value !== '__new'; if (!wrap.hidden) f.newClient.focus(); });
  setTimeout(() => { if (isNew) (selNew ? f.newClient : f.name).focus(); }, 50);
}

// מחזיר מזהה של לקוח קיים באותו שם, או יוצר לקוח חדש
function ensureClient(name) {
  const ex = allClients().find(c => c.name.trim() === name);
  if (ex) return ex.id;
  const id = uid();
  upsert('clients', { id, name });
  return id;
}

function openClient(c) {
  const isNew = !c;
  openDialog(`<form class="dlg-form" novalidate>
    <h3>${isNew ? 'לקוח חדש' : 'עריכת לקוח'}</h3>
    <label>שם הלקוח<input name="name" maxlength="60" value="${esc(c?.name || '')}" placeholder="לדוגמה: חברת ABC"></label>
    <div class="dlg-actions">
      <button class="btn btn-primary" value="save">שמירה</button>
      <button class="btn btn-secondary" value="cancel">ביטול</button>
      ${isNew ? '' : '<button class="btn btn-danger" value="delete">מחיקה</button>'}
    </div></form>`, (act, f) => {
    if (act === 'delete') {
      const n = allProjects().filter(p => p.clientId === c.id).length;
      if (n) { toast(`ללקוח יש ${n} פרויקטים — יש להעביר אותם ללקוח אחר או למחוק אותם קודם`); return false; }
      if (!confirm('למחוק את הלקוח?')) return false;
      removeItem('clients', c.id); render(); toast('הלקוח נמחק'); return;
    }
    const name = f.name.value.trim();
    if (!name) { toast('צריך לתת שם ללקוח'); return false; }
    if (allClients().some(x => x.name.trim() === name && (!c || x.id !== c.id))) { toast('כבר קיים לקוח בשם הזה'); return false; }
    upsert('clients', { ...(c || {}), id: isNew ? uid() : c.id, name });
    render(); toast('נשמר');
  });
  setTimeout(() => dlg().querySelector('[name=name]').focus(), 50);
}

// ---------- backup ----------
async function backup() {
  const blob = new Blob([JSON.stringify({ app: 'hoursapp', version: 1, exportedAt: new Date().toISOString(), ...data }, null, 1)], { type: 'application/json' });
  download(blob, `גיבוי-שעות_${dateKey(Date.now())}.json`);
}
async function restore(file) {
  try {
    if (file.size > 20 * 1024 * 1024) throw new Error('too big');
    const d = JSON.parse(await file.text());
    if (!d || typeof d !== 'object' || !Array.isArray(d.projects) || !Array.isArray(d.entries)) throw new Error('bad');
    // הקובץ מגיע מבחוץ: כל פריט עובר אימות, ופריטים לא תקינים נזרקים
    const cl = sanitizeList('clients', d.clients), pr = sanitizeList('projects', d.projects), en = sanitizeList('entries', d.entries);
    const live = a => a.filter(o => !o.deleted).length;
    const skipped = (Array.isArray(d.clients) ? d.clients.length : 0) + d.projects.length + d.entries.length - cl.length - pr.length - en.length;
    if (!confirm(`לייבא ${live(cl)} לקוחות, ${live(pr)} פרויקטים ו-${live(en)} דיווחים? פריטים קיימים עם אותו מזהה יוחלפו.` + (skipped ? `\n(${skipped} פריטים לא תקינים בקובץ לא ייובאו)` : ''))) return;
    cl.forEach(c => upsert('clients', c));
    pr.forEach(p => upsert('projects', p));
    en.forEach(e => upsert('entries', e));
    render(); toast('הייבוא הושלם');
  } catch (e) { toast('קובץ גיבוי לא תקין'); }
}

// מחיקת כל המידע מהמכשיר (למשל לפני מסירת הטלפון או החלפתו). לא מוחק מהענן.
async function wipeDevice() {
  const cloud = syncState.user ? '\nנתונים שכבר סונכרנו לענן יישארו שם ויחזרו בהתחברות הבאה. נתונים שעוד לא סונכרנו יימחקו לצמיתות.' : '\nאין סנכרון פעיל, ולכן הנתונים יימחקו לצמיתות. מומלץ לגבות לקובץ לפני כן.';
  if (!confirm('למחוק את כל הנתונים מהמכשיר הזה?' + cloud)) return;
  try { if (sync) await sync.wipe(); } catch (e) { console.error(e); }
  localStorage.removeItem(KEY); localStorage.removeItem(SKEY);
  try { await caches.delete('hours-meta'); } catch (e) { }
  location.reload();
}

// ---------- reminder ----------
let reminderSupport = '';
async function updateReminderMeta() {
  if (!('caches' in window)) return;
  try {
    const c = await caches.open('hours-meta');
    const old = await c.match('./__reminder').then(r => r ? r.json() : {}).catch(() => ({}));
    const today = dateKey(Date.now());
    const meta = { ...old, enabled: settings.reminder.enabled, hour: settings.reminder.hour, workdays: WORKDAYS,
      reportedDate: allEntries().some(e => dateKey(e.start) === today) ? today : '' };
    await c.put('./__reminder', new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
  } catch (e) { }
}
async function setReminder(on) {
  settings.reminder.enabled = on; saveSettings();
  reminderSupport = '';
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.ready : null;
    if (on) {
      let notif = 'Notification' in window ? await Notification.requestPermission() : 'unsupported';
      let periodic = false;
      if (reg && 'periodicSync' in reg) {
        const st = await navigator.permissions.query({ name: 'periodic-background-sync' }).catch(() => ({ state: 'denied' }));
        if (st.state === 'granted') { await reg.periodicSync.register('hours-reminder', { minInterval: 6 * HOUR }); periodic = true; }
      }
      reminderSupport = notif === 'granted' && periodic ? 'push' : 'inapp';
    } else if (reg && 'periodicSync' in reg) {
      await reg.periodicSync.unregister('hours-reminder');
    }
  } catch (e) { reminderSupport = on ? 'inapp' : ''; }
  render();
}
function reminderNote() {
  if (!settings.reminder.enabled) return 'התזכורת כבויה.';
  if (reminderSupport === 'push') return 'פעיל: תופיע התראה בטלפון (Android קובע מתי בדיוק לבדוק), ובנוסף הודעה במסך הבית על ימים חסרים.';
  return 'פעיל: ימים חסרים יופיעו כהודעה במסך הבית. התראות לטלפון פועלות רק כשהאפליקציה מותקנת למסך הבית ויש הרשאת התראות.';
}

// ---------- cloud sync ----------
let sync = null;
let syncState = { status: window.FIREBASE_CONFIG ? 'connecting' : 'off' };
async function initSync() {
  if (!window.FIREBASE_CONFIG) return;
  try {
    const m = await import('./sync.js');
    sync = await m.startSync(window.FIREBASE_CONFIG, {
      allItems: () => [...data.clients.map(o => ['clients', o]), ...data.projects.map(o => ['projects', o]), ...data.entries.map(o => ['entries', o])],
      applyRemote,
      onStatus: s => { syncState = s; updateSyncBadge(); if (view === 'settings' && !dlg().open) render(); }
    });
  } catch (e) {
    console.error(e);
    syncState = { status: 'error', message: 'לא ניתן לטעון את רכיב הסנכרון (אין חיבור לאינטרנט?)' };
    updateSyncBadge();
  }
}
function applyRemote(changes) {
  let changed = false;
  for (const ch of changes) {
    // גם נתונים מהענן עוברים אימות לפני שהם נשמרים ומוצגים
    if (!ch || !KINDS.includes(ch.kind)) continue;
    const kind = ch.kind, obj = sanitizeItem(kind, ch.obj);
    if (!obj) continue;
    const arr = data[kind];
    const i = arr.findIndex(o => o.id === obj.id);
    if (i < 0) { arr.push(obj); changed = true; }
    else if ((obj.updatedAt || 0) > (arr[i].updatedAt || 0)) { arr[i] = obj; changed = true; }
  }
  if (changed) { saveData(); render(); }
}
const SYNC_LABEL = { ok: '☁️ מסונכרן', pending: '☁️ שומר…', offline: '☁️ לא מחובר', connecting: '☁️ מתחבר…', signedout: '☁️ לא מחובר לחשבון', error: '⚠️ שגיאת סנכרון' };
function updateSyncBadge() {
  const b = $('#sync-badge');
  if (syncState.status === 'off') { b.hidden = true; return; }
  b.hidden = false; b.textContent = SYNC_LABEL[syncState.status] || '';
  b.className = 'sync-badge s-' + syncState.status;
}
function syncHtml() {
  const s = syncState;
  if (s.status === 'off') return `<p class="muted small">הסנכרון לא הוגדר עדיין — הנתונים נשמרים רק במכשיר הזה. כדי להפעיל סנכרון בין הטלפון למחשב יש למלא את הקובץ <code>firebase-config.js</code> (הוראות ב-README).</p>`;
  if (s.status === 'error' && !s.user) return `<p class="err small">${esc(s.message || 'שגיאה')}</p>${sync ? '<button class="btn btn-primary" data-act="sign-in">התחברות עם Google</button>' : ''}`;
  if (s.status === 'connecting' && !s.user) return `<p class="muted small">מתחבר…</p>`;
  if (!s.user) return `${s.message ? `<p class="err small">${esc(s.message)}</p>` : ''}<p class="muted small">התחברי עם חשבון Google כדי לסנכרן את הדיווחים בין הטלפון למחשב.</p><button class="btn btn-primary" data-act="sign-in">התחברות עם Google</button>`;
  return `<p class="small">מחוברת כ-<b>${esc(s.user.email)}</b></p><p class="small">${SYNC_LABEL[s.status] || ''}${s.message ? ' — ' + esc(s.message) : ''}</p>
    <button class="btn btn-secondary" data-act="sign-out">התנתקות</button>`;
}

// ---------- toast ----------
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600);
}

// ---------- events ----------
document.addEventListener('click', async ev => {
  const t = ev.target.closest('[data-act],.tabbar [data-view]');
  if (!t) return;
  if (t.dataset.view) { view = t.dataset.view; render(); window.scrollTo(0, 0); return; }
  const id = t.dataset.id;
  switch (t.dataset.act) {
    case 'new-entry': openEntry(null, { date: t.dataset.date, projectId: t.dataset.project }); break;
    case 'edit': openEntry(data.entries.find(e => e.id === id)); break;
    case 'new-project': openProject(null, { clientId: t.dataset.client }); break;
    case 'new-client': openClient(); break;
    case 'edit-client': openClient(data.clients.find(c => c.id === id)); break;
    case 'edit-project': openProject(data.projects.find(p => p.id === id)); break;
    case 'log-prev': logMonth = new Date(logMonth.getFullYear(), logMonth.getMonth() - 1, 1); render(); break;
    case 'log-next': logMonth = new Date(logMonth.getFullYear(), logMonth.getMonth() + 1, 1); render(); break;
    case 'range':
      rep.range = t.dataset.range;
      if (rep.range === 'custom' && !rep.from) { const [a, b] = [startOfDay(addDays(new Date(), -30)), startOfDay(new Date())]; rep.from = dateKey(a); rep.to = dateKey(b); }
      render(); break;
    case 'xlsx-share': exportXlsx(true); break;
    case 'xlsx-download': exportXlsx(false); break;
    case 'backup': backup(); break;
    case 'wipe': wipeDevice(); break;
    case 'restore': $('#restore-file').click(); break;
    case 'dismiss-reminder': settings.reminder.dismissed = dateKey(Date.now()); saveSettings(); render(); break;
    case 'sign-in': try { await sync.signIn(); } catch (e) { toast('ההתחברות נכשלה'); console.error(e); } break;
    case 'sign-out': if (confirm('להתנתק? הנתונים יישארו במכשיר.')) sync.signOut(); break;
  }
});
document.addEventListener('change', ev => {
  const t = ev.target;
  if (t.id === 'week-start') { settings.weekStart = Number(t.value); saveSettings(); toast('נשמר'); }
  if (t.id === 'rep-client') { rep.client = t.value; rep.project = ''; render(); }
  if (t.id === 'rep-project') { rep.project = t.value; render(); }
  if (t.id === 'rep-from' || t.id === 'rep-to') {
    rep[t.id === 'rep-from' ? 'from' : 'to'] = t.value;
    if (rep.from && rep.to && rep.from <= rep.to) render();
  }
  if (t.id === 'restore-file' && t.files[0]) { restore(t.files[0]); t.value = ''; }
  if (t.id === 'rem-on') setReminder(t.checked);
  if (t.id === 'rem-hour') { settings.reminder.hour = Number(t.value); saveSettings(); }
});
dlg().addEventListener('click', e => { if (e.target === dlg()) dlg().close(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !dlg().open) render(); });

// ---------- start ----------
render();
updateReminderMeta();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(console.error);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
initSync();
