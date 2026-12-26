const $ = (id) => document.getElementById(id);
const isSidePanel = new URLSearchParams(location.search).has('sidepanel');
if (isSidePanel) document.body.classList.add('sidepanel');
const copiedKeys = new Set();
const flashTimers = new Map();

async function copyText(text) {
  const val = String(text || '').trim();
  if (!val) return false;
  try {
    await navigator.clipboard.writeText(val);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = val;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

function flashStatus(statusId, msg, ok = true) {
  const el = $(statusId);
  if (!el) return;
  el.className = 'status ' + (ok ? 'ok' : 'err');
  el.textContent = msg;
  clearTimeout(flashTimers.get(statusId));
  flashTimers.set(statusId, setTimeout(() => { el.textContent = ''; }, 2000));
}

if (!isSidePanel && $('openSidePanel')) {
  if (!chrome.sidePanel || !chrome.sidePanel.open) {
    $('openSidePanel').style.display = 'none';
  } else {
    $('openSidePanel').onclick = async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab && tab.windowId != null) {
          await chrome.sidePanel.open({ windowId: tab.windowId });
          window.close();
        }
      } catch (e) {
        flashStatus('pilgrimsStatus', 'Could not open Side Panel: ' + e.message, false);
      }
    };
  }
}

const FAMILIES = ['A','B','C','D'].flatMap((l) => [1,2,3].map((n) => l + n));
let families = Object.fromEntries(FAMILIES.map((f) => [f, []]));
let activeFamily = 'A1';
const syncTickets = () => { $('tickets').value = Math.max(1, families[activeFamily].length); };
$('familySelect').innerHTML = FAMILIES.map((f) => '<option>' + f + '</option>').join('');
const serialize = (list) => list.map((u) => [u.name, u.age, u.gender, u.idType, u.idNumber].map((x) => String(x || '').replace(/,/g, ' ').trim()).join(', ')).join('\n');
const parseLines = (t) => t.split('\n').filter((l) => l.trim()).map((l) => {
  const [name, age, gender, idType, idNumber] = l.split(',').map((x) => x.trim());
  return { name: name || '', age: age || '', gender: gender || 'Male', idType: idType || 'Aadhaar Card', idNumber: idNumber || '', open: false };
});
const persist = () => { syncTickets(); return chrome.storage.local.set({ cfg: readCfg() }); };
const FIELDS = ['date', 'tickets', 'laddus', 'slots', 'pilgrims', 'email', 'city', 'state', 'country', 'pincode'];

function readCfg() {
  return {
    darshan: $('darshan').value,
    date: $('date').value,
    tickets: $('tickets').value,
    laddus: $('laddus').value,
    slots: $('slots').value,
    pilgrims: serialize(families[activeFamily]),
    families,
    activeFamily,
    sheetUrl: $('sheetUrl').value.trim(),
    testMode: false, // test mode removed from the UI; keep it off for older saved settings
    general: {
      email: $('email').value.trim(),
      city: $('city').value.trim(),
      state: $('state').value.trim(),
      country: $('country').value.trim(),
      pincode: $('pincode').value.trim()
    }
  };
}

function writeCfg(cfg) {
  if (!cfg) return;
  if (cfg.families) families = { ...families, ...cfg.families };
  else if (cfg.pilgrims) families.A1 = parseLines(cfg.pilgrims);
  for (const f of FAMILIES) (families[f] || []).forEach((u) => (u.open = false));
  if (cfg.sheetUrl) $('sheetUrl').value = cfg.sheetUrl;
  if (FAMILIES.includes(cfg.activeFamily)) activeFamily = cfg.activeFamily;
  renderFamily();
  for (const f of ['darshan', 'date', 'laddus', 'slots']) if (cfg[f] != null) $(f).value = cfg[f];
  for (const f of ['email', 'city', 'state', 'country', 'pincode']) if (cfg.general && cfg.general[f] != null) $(f).value = cfg.general[f];
}

let isArmed = false;
let lastStatus = '';
const setStatus = (s) => { lastStatus = s || ''; $('status').className = 'status'; $('status').textContent = lastStatus; };
const renderToggle = (armed) => {
  isArmed = !!armed;
  const b = $('toggle');
  b.textContent = isArmed ? 'STOP' : 'START';
  b.className = 'btn ' + (isArmed ? 'btn-stop' : 'btn-arm');
};

chrome.storage.local.get(['cfg', 'status', 'armed'], ({ cfg, status, armed }) => {
  writeCfg(cfg);
  setStatus(status);
  renderToggle(armed);
});
chrome.storage.onChanged.addListener((c) => {
  if (c.status) setStatus(c.status.newValue);
  if (c.armed) renderToggle(c.armed.newValue);
});

$('toggle').onclick = async () => {
  if (isArmed) {
    await chrome.storage.local.set({ armed: false, status: 'Stopped' });
    return;
  }
  const cfg = readCfg();
  if (!cfg.date) return ($('status').textContent = 'Pick a date.');
  // Carry the pilgrim/contact data so START can fill the details page automatically.
  cfg.people = window.__ttdSheetAdapter.toPilgrims(cfg);
  cfg.contact = window.__ttdSheetAdapter.toContact(cfg);
  await chrome.storage.local.set({ cfg, armed: true, status: 'Armed' });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) chrome.tabs.sendMessage(tab.id, { type: 'ttd-start' }).catch(() => {});
};

$('saveActions').onclick = async () => {
  await persist();
  const el = $('status');
  el.className = 'status ok';
  el.textContent = 'Saved date, slot and laddus';
  setTimeout(() => setStatus(lastStatus), 2000);
};

document.querySelectorAll('.tab[data-tab]').forEach((t) => {
  t.onclick = () => {
    document.querySelectorAll('.tab[data-tab]').forEach((x) => x.classList.toggle('active', x === t));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'panel-' + t.dataset.tab));
  };
});

// Persist edits as you type so closing the popup never loses them
document.querySelectorAll('input, textarea, select').forEach((el) =>
  el.addEventListener('change', () => chrome.storage.local.set({ cfg: readCfg() }))
);
function makeChip(key, label, value, cls, statusId, toastLabel) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'copy-chip ' + cls + (copiedKeys.has(key) ? ' copied-done' : '');
  const k = document.createElement('span');
  k.className = 'chip-k';
  const kText = document.createElement('span');
  kText.textContent = label;
  const mark = document.createElement('span');
  mark.className = 'chip-mark';
  mark.textContent = copiedKeys.has(key) ? '✓' : '';
  k.append(kText, mark);
  const v = document.createElement('span');
  v.className = 'chip-v';
  v.textContent = value || '—';
  btn.append(k, v);
  btn.onclick = async () => {
    if (!String(value || '').trim()) return flashStatus(statusId, toastLabel + ' is empty', false);
    const ok = await copyText(value);
    if (!ok) return flashStatus(statusId, 'Copy failed', false);
    copiedKeys.add(key);
    btn.classList.add('copied-done', 'copied-now');
    mark.textContent = '✓ Copied';
    flashStatus(statusId, 'Copied ' + toastLabel + ': ' + value, true);
    clearTimeout(btn._t);
    btn._t = setTimeout(() => {
      btn.classList.remove('copied-now');
      mark.textContent = '✓';
    }, 900);
  };
  return btn;
}

function renderFamily() {
  syncTickets();
  $('familySelect').value = activeFamily;
  const list = families[activeFamily] || [];
  const hint = $('pilgrimsHint');
  if (hint) {
    hint.textContent = list.length
      ? list.length + ' pilgrim' + (list.length === 1 ? '' : 's') + ' in ' + activeFamily + ' — click any field to copy'
      : 'Click LOAD to import ' + activeFamily + ' from your Google Sheet';
  }
  const box = $('pList');
  box.innerHTML = '';
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No pilgrims loaded for ' + activeFamily + '. Click LOAD above to fetch from your sheet.';
    box.appendChild(empty);
    renderGeneral();
    return;
  }
  list.forEach((u, i) => {
    const num = i + 1;
    const row = document.createElement('div');
    row.className = 'pilgrim-card';
    const prefix = activeFamily + ':' + i + ':';
    row.append(
      makeChip(prefix + 'name', 'Name', u.name, 'chip-name', 'pilgrimsStatus', '#' + num + ' Name'),
      makeChip(prefix + 'gender', 'Gender', u.gender, 'chip-gender chip-ref', 'pilgrimsStatus', '#' + num + ' Gender'),
      makeChip(prefix + 'age', 'Age', u.age, 'chip-age', 'pilgrimsStatus', '#' + num + ' Age'),
      makeChip(prefix + 'idNumber', 'ID Number', u.idNumber, 'chip-idnum', 'pilgrimsStatus', '#' + num + ' ID Number'),
      makeChip(prefix + 'idType', 'ID Proof', u.idType, 'chip-idtype chip-ref chip-hidden', 'pilgrimsStatus', '#' + num + ' ID Proof')
    );
    box.appendChild(row);
  });
  renderGeneral();
}

// General details as plain copy rows under the pilgrims (no titles).
function renderGeneral() {
  const box = $('generalList');
  if (!box) return;
  box.innerHTML = '';
  // Show nothing when no general detail has a value (e.g. after CLEAR).
  if (!['email', 'city', 'state', 'country', 'pincode'].some((id) => $(id) && $(id).value.trim())) return;
  const rows = [
    [['email', 'Email']],
    [['city', 'City'], ['state', 'State']],
    [['country', 'Country'], ['pincode', 'Pincode']]
  ];
  for (const fields of rows) {
    const row = document.createElement('div');
    row.className = 'pilgrim-card general-row';
    for (const [id, label] of fields) {
      const value = ($(id) && $(id).value || '').trim();
      if (!value) continue; // only show fields that have a value
      row.appendChild(makeChip('general:' + id, label, value, 'chip-general', 'pilgrimsStatus', label));
    }
    if (row.children.length) box.appendChild(row);
  }
}

function resetCopiedMarks() {
  copiedKeys.clear();
  document.querySelectorAll('.copy-field').forEach((wrap) => {
    wrap.classList.remove('copied-done', 'copied-now');
    const b = wrap.querySelector('.copy-badge');
    if (b) b.textContent = 'Copy';
  });
  renderFamily();
}

document.querySelectorAll('.copy-field[data-copy-field]').forEach((wrap) => {
  const id = wrap.dataset.copyField;
  const label = wrap.dataset.copyLabel || id;
  const badge = wrap.querySelector('.copy-badge');
  wrap.onclick = async () => {
    const val = ($(id) && $(id).value || '').trim();
    if (!val) return flashStatus('generalStatus', label + ' is empty — click LOAD first', false);
    const ok = await copyText(val);
    if (!ok) return flashStatus('generalStatus', 'Copy failed', false);
    copiedKeys.add('general:' + id);
    wrap.classList.add('copied-done', 'copied-now');
    if (badge) badge.textContent = '✓ Copied';
    flashStatus('generalStatus', 'Copied ' + label + ': ' + val, true);
    clearTimeout(wrap._t);
    wrap._t = setTimeout(() => {
      wrap.classList.remove('copied-now');
      if (badge) badge.textContent = '✓';
    }, 900);
  };
});

$('familySelect').onchange = (e) => { activeFamily = e.target.value; persist(); resetCopiedMarks(); };
renderFamily();

$('sheetUrl').value = 'https://docs.google.com/spreadsheets/d/1Y1bnAdm-hYubU3eTP8qmi1AM1XIZ3PvKCHYWL3F2WLg/edit?usp=sharing';
// Sheet CSV parsing is shared with sheet-adapter.js so the popup and FILL NOW
// always agree on column aliases and the general-details label/value row.
const tabGidCache = {};
async function tabGid(id, name) {
  if (!tabGidCache[id]) {
    const res = await fetch('https://docs.google.com/spreadsheets/d/' + id + '/htmlview');
    if (!res.ok) throw new Error('Sheet tabs not readable (HTTP ' + res.status + '). Share it as "Anyone with the link".');
    const html = await res.text();
    const map = {};
    for (const m of html.matchAll(/\{name: "((?:[^"\\]|\\.)*)", pageUrl: "[^"]*", gid: "(\d+)"/g)) map[m[1].trim().toLowerCase()] = m[2];
    tabGidCache[id] = map;
  }
  const gid = tabGidCache[id][name.toLowerCase()];
  if (gid == null) throw new Error('No tab named "' + name + '" in the Google Sheet. Tabs found: ' + (Object.keys(tabGidCache[id]).join(', ').toUpperCase() || 'none'));
  return gid;
}
async function fetchSheet() {
  const url = $('sheetUrl').value.trim();
  const id = (url.match(/\/d\/([\w-]+)/) || [])[1];
  if (!id) throw new Error('Paste a valid Google Sheet link.');
  // Each family (A1, A2, ...) is its own tab in the spreadsheet. Look up that tab's gid by name.
  const gid = await tabGid(id, activeFamily);
  const res = await fetch('https://docs.google.com/spreadsheets/d/' + id + '/export?format=csv' + (gid ? '&gid=' + gid : ''));
  if (!res.ok) throw new Error('Sheet not readable (HTTP ' + res.status + '). Share it as "Anyone with the link".');
  return window.__ttdSheetAdapter.parseSheetCsv(await res.text());
}
const statusSayer = (id) => (msg, ok) => { const el = $(id); el.className = 'status ' + (ok ? 'ok' : 'err'); el.textContent = msg; };

// Explicit, fill-only action: uses the loaded sheet family, never presses
// Continue, Submit or Pay Now, and never solves CAPTCHA/OTP.
$('fillNow').onclick = async () => {
  const say = statusSayer('status');
  const cfg = readCfg();
  const people = window.__ttdSheetAdapter.toPilgrims(cfg);
  const contact = window.__ttdSheetAdapter.toContact(cfg);
  if (!people.length) return say('No pilgrims loaded for ' + activeFamily + '. Open Pilgrims and click LOAD first.', false);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return say('Open the TTD pilgrim details page first.', false);
  say('Filling ' + people.length + ' pilgrim(s)...', true);
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'ttd-fill-now', people, contact });
    say((r && r.message) || 'Fill failed.', !!(r && r.ok));
  } catch (e) {
    say('Fill failed: ' + e.message + '. Open the TTD pilgrim details page first.', false);
  }
};

$('loadSheet').onclick = async () => {
  const say = statusSayer('pilgrimsStatus');
  say('Loading...', true);
  try {
    const { rows, ix, get, general } = await fetchSheet();
    // Only overwrite a general field when the sheet actually has a value for it;
    // a blank cell must not wipe what the user already has.
    for (const k of Object.keys(general)) if (general[k]) $(k).value = general[k];
    if (ix.name < 0) return say('Sheet needs a "Name" column.');
    let list = rows.filter((r) => get(r, 'name'));
    if (ix.family >= 0 && list.some((r) => get(r, 'family'))) list = list.filter((r) => get(r, 'family').toLowerCase() === activeFamily.toLowerCase());
    // General details from column aliases, when not already given as a label/value block.
    for (const k of ['email', 'city', 'state', 'country', 'pincode']) {
      if (general[k]) continue;
      const src = list.find((r) => get(r, k)) || rows.find((r) => get(r, k));
      if (src) $(k).value = get(src, k);
    }
    families[activeFamily] = list.map((r) => ({
      name: get(r, 'name'), age: get(r, 'age'), gender: get(r, 'gender') || 'Male',
      idType: get(r, 'idType') || 'Aadhaar Card', idNumber: get(r, 'idNumber'), open: false
    }));
    await persist();
    resetCopiedMarks();
    say('Loaded ' + families[activeFamily].length + ' into ' + activeFamily + (Object.keys(general).length ? ' + general details' : ''), true);
  } catch (e) {
    say(e.message);
  }
};
$('loadGeneral').onclick = async () => {
  const say = statusSayer('generalStatus');
  say('Loading...', true);
  try {
    const { rows, ix, get, general } = await fetchSheet();
    for (const k of Object.keys(general)) if (general[k]) $(k).value = general[k];
    let filled = Object.keys(general).filter((k) => general[k]).length;
    const fam = rows.filter((r) => ix.family >= 0 && get(r, 'family').toLowerCase() === activeFamily.toLowerCase());
    for (const k of ['email', 'city', 'state', 'country', 'pincode']) {
      if (general[k]) continue;
      const src = fam.find((r) => get(r, k)) || rows.find((r) => get(r, k));
      if (src) { $(k).value = get(src, k); filled++; }
    }
    await persist();
    say(filled ? 'Loaded ' + filled + ' general fields' : 'No general columns found (Email, City, State, Country, Pincode).', !!filled);
  } catch (e) {
    say(e.message);
  }
};
$('clearPilgrims').onclick = async () => {
  // Clear everything: all family lists, general details, and the booking inputs.
  for (const f of FAMILIES) families[f] = [];
  for (const k of ['email', 'city', 'state', 'country', 'pincode']) $(k).value = '';
  $('date').value = '';
  $('laddus').value = '';
  $('slots').value = '';
  await persist();
  resetCopiedMarks();
  flashStatus('pilgrimsStatus', 'Cleared all pilgrims, general details and booking inputs', true);
};
