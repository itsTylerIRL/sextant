/* shared by Sextant's widgets for %vantage */
'use strict';
document.documentElement.style.overflow = 'hidden'; // the frame is sized to fit: a scrollbar would only squeeze the page
const API = '/apps/sextant/api', $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
async function api(path, body, method) {
  const r = await fetch(API + path, body === undefined && !method ? { credentials: 'include' }
    : { method: method || 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error(r.status === 403 ? 'logged out' : 'no answer');
  return r.status === 204 ? null : r.json();
}
const openShip = p => vantage.open('/apps/sextant#/' + p);
const age = ms => { if (!ms) return '–'; const s = Math.max(0, (Date.now() - ms) / 1000); return s < 60 ? 'now' : s < 3600 ? Math.floor(s / 60) + 'm' : s < 86400 ? Math.floor(s / 3600) + 'h' : Math.floor(s / 86400) + 'd'; };
const short = p => p.length > 28 ? p.slice(0, 7) + '…' + p.slice(-6) : p; // comets
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
/* run now, on pull to refresh, and every so often while someone can see it */
function every(sec, f) {
  let busy = false, again = false;
  const go = async () => { if (busy) { again = true; return; } busy = true; try { await f(); $('err').textContent = ''; } catch (e) { $('err').textContent = e.message; } finally { busy = false; if (again) { again = false; go(); } } };
  let last = 0;
  const due = () => { if (!document.hidden && Date.now() - last >= sec * 1000) { last = Date.now(); go(); } };
  setInterval(due, 5000); document.addEventListener('visibilitychange', due);
  vantage.on('refresh', () => { last = Date.now(); go(); });
  due();
  return go;
}
