/*
 * Material-Seiten im Schul-WLAN (ausgeliefert von server/material.mjs unter /m/app.js).
 * - Kopier-Knopf an jedem Beispiel-Prompt (Zitatblock)
 * - Gemeinsame Arbeitsblätter: Felder speichern sich automatisch, andere Geräte der Gruppe
 *   sehen Änderungen nach wenigen Sekunden. Was gerade bearbeitet wird, bleibt unangetastet.
 * - Prompt-Protokoll/-Sammlung: eigene Einträge hinzufügen und löschen.
 * Anonym: nur eine zufällige Geräte-ID im Speicher dieses Browsers (dieselbe wie bei der Abstimmung).
 */
(() => {
  'use strict';

  function deviceId() {
    const make = () => Array.from({ length: 24 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
    try {
      let id = localStorage.getItem('ki-live-device');
      if (!id) { id = make(); localStorage.setItem('ki-live-device', id); }
      return id;
    } catch {
      return (window.__kiDevice ??= make());
    }
  }
  const device = deviceId();
  const space = document.body.dataset.space || '';
  const statusEl = document.querySelector('.status');
  let statusTimer = 0;
  function status(text, kind = 'ok', sticky = false) {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.dataset.kind = kind;
    clearTimeout(statusTimer);
    if (!sticky) statusTimer = setTimeout(() => { statusEl.textContent = ''; }, 2500);
  }

  /* ---------- Kopieren (klappt auch ohne HTTPS) ---------- */
  async function copy(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch { /* Fallback unten */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
  function copyButton(getText) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'copy';
    b.textContent = 'Kopieren';
    b.addEventListener('click', async () => {
      const ok = await copy(getText());
      b.textContent = ok ? 'Kopiert ✓' : 'Bitte markieren und kopieren';
      setTimeout(() => { b.textContent = 'Kopieren'; }, 1800);
    });
    return b;
  }
  document.querySelectorAll('.doc blockquote').forEach((q) => {
    q.append(copyButton(() => q.innerText.replace(/\s*Kopier(en|t ✓)\s*$/, '').trim()));
  });

  /* ---------- API ---------- */
  async function api(path, body) {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const j = await r.json().catch(() => ({ ok: false, error: 'Antwort unlesbar' }));
    if (!r.ok && j.ok !== false) j.ok = false;
    return j;
  }

  const fields = [...document.querySelectorAll('[data-key]')];
  const entries = document.querySelector('.entries');
  if (!space || (!fields.length && !entries)) return;

  /* ---------- Gemeinsame Felder ---------- */
  const pending = new Map(); // key → Timer
  const dirty = new Set(); // lokal geändert, noch nicht bestätigt
  const savedAt = new Map(); // key → Zeitpunkt der letzten erfolgreichen Speicherung
  const byKey = new Map();
  for (const el of fields) {
    const k = el.dataset.key;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(el);
  }
  const valueOf = (k) => {
    const els = byKey.get(k);
    if (els[0].type === 'radio') return els.find((e) => e.checked)?.value ?? '';
    return els[0].value;
  };
  async function save(k) {
    pending.delete(k);
    status('speichert …', 'busy', true);
    try {
      const r = await api('/api/m/field', { space, key: k, value: valueOf(k), deviceId: device });
      if (r.ok) { dirty.delete(k); savedAt.set(k, Date.now()); status('gespeichert ✓'); }
      else status(r.error || 'nicht gespeichert', 'err', true);
    } catch {
      status('keine Verbindung – wird erneut versucht', 'err', true);
      pending.set(k, setTimeout(() => save(k), 3000));
    }
  }
  function schedule(k, delay = 700) {
    dirty.add(k);
    clearTimeout(pending.get(k));
    pending.set(k, setTimeout(() => save(k), delay));
  }
  for (const [k, els] of byKey) {
    for (const el of els) {
      if (el.type === 'radio') {
        el.addEventListener('change', () => schedule(k, 0));
        // Nochmal antippen = Auswahl aufheben
        el.addEventListener('click', () => {
          if (el.dataset.was === '1') { el.checked = false; el.dataset.was = ''; schedule(k, 0); }
          for (const o of els) o.dataset.was = o.checked ? '1' : '';
        });
      } else {
        el.addEventListener('input', () => schedule(k));
        el.addEventListener('blur', () => { if (pending.has(k)) { clearTimeout(pending.get(k)); save(k); } });
      }
    }
  }
  /** Übernimmt den Stand vom Laptop. Felder, die nach dem Start dieser Abfrage gespeichert
   *  wurden, bleiben unangetastet (sonst würde eine ältere Antwort die neue Eingabe überschreiben). */
  function applyFields(remote, requestedAt) {
    for (const [k, els] of byKey) {
      if (dirty.has(k) || els.includes(document.activeElement)) continue;
      if ((savedAt.get(k) ?? 0) >= requestedAt) continue;
      const v = remote[k] ?? '';
      if (els[0].type === 'radio') for (const e of els) { e.checked = e.value === v; e.dataset.was = e.checked ? '1' : ''; }
      else if (els[0].value !== v) els[0].value = v;
    }
  }

  /* ---------- Einträge (Prompt-Protokoll / Sammlung) ---------- */
  const entryFields = entries ? JSON.parse(entries.dataset.fields || '[]') : [];
  const list = entries?.querySelector('.entry-list');
  const form = entries?.querySelector('.entry-form');
  let lastEntries = '';
  function renderEntries(es) {
    if (!list) return;
    const sig = JSON.stringify(es);
    if (sig === lastEntries) return;
    lastEntries = sig;
    list.replaceChildren();
    if (!es.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'Noch keine Einträge.'; list.append(p); return; }
    for (const e of [...es].reverse()) {
      const card = document.createElement('article');
      card.className = `entry ${e.own ? 'own' : ''}`;
      for (const [k, lab] of entryFields) {
        if (!e.data[k]) continue;
        const d = document.createElement('div');
        d.className = `e-${k}`;
        const s = document.createElement('span'); s.textContent = lab;
        const t = document.createElement('p'); t.textContent = e.data[k];
        d.append(s, t);
        if (k === 'prompt') d.append(copyButton(() => e.data[k]));
        card.append(d);
      }
      const meta = document.createElement('div');
      meta.className = 'e-meta';
      meta.textContent = new Date(e.ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + (e.own ? ' · von diesem Gerät' : '');
      if (e.own) {
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'del'; del.textContent = 'Löschen';
        del.addEventListener('click', async () => {
          if (!confirm('Diesen Eintrag löschen?')) return;
          const r = await api('/api/m/entry-delete', { space, entryId: e.id, deviceId: device }).catch(() => ({ ok: false, error: 'keine Verbindung' }));
          if (r.ok) { status('gelöscht'); refresh(); } else status(r.error, 'err');
        });
        meta.append(del);
      }
      card.append(meta);
      list.append(card);
    }
  }
  form?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const data = Object.fromEntries(entryFields.map(([k]) => [k, form.elements[k]?.value ?? '']));
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      const r = await api('/api/m/entry', { space, data, deviceId: device });
      if (r.ok) { form.reset(); status('Eintrag gespeichert ✓'); refresh(); }
      else status(r.error || 'nicht gespeichert', 'err', true);
    } catch {
      status('keine Verbindung – Eintrag bitte erneut senden', 'err', true);
    } finally {
      btn.disabled = false;
    }
  });

  /* ---------- Abgleich mit dem Laptop ---------- */
  let offline = false;
  async function refresh() {
    const requestedAt = Date.now();
    try {
      const r = await fetch(`/api/m/space/${encodeURIComponent(space)}?device=${device}`);
      const v = await r.json();
      applyFields(v.fields || {}, requestedAt);
      renderEntries(v.entries || []);
      if (offline) { offline = false; status('wieder verbunden ✓'); }
    } catch {
      if (!offline) { offline = true; status('keine Verbindung zum Laptop', 'err', true); }
    }
  }
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  // Vor dem Verlassen noch ausstehende Änderungen senden
  window.addEventListener('pagehide', () => {
    for (const k of pending.keys()) {
      clearTimeout(pending.get(k));
      try { navigator.sendBeacon('/api/m/field', new Blob([JSON.stringify({ space, key: k, value: valueOf(k), deviceId: device })], { type: 'application/json' })); } catch { /* egal */ }
    }
  });
})();
