/* Pure helpers shared by the popup and the content script.
 * Reuses extension-300's existing Google Sheet CSV layout and cfg schema.
 * No network access and no sheet credentials live in this file.
 */
(() => {
  function parseCsv(t) {
    const rows = [];
    let row = [], cur = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) {
        if (c === '"' && t[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && t[i + 1] === '\n') i++;
        row.push(cur); rows.push(row); row = []; cur = '';
      } else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  // Same header aliases and "label row + value row" general block as popup.js fetchSheet().
  function parseSheetCsv(text) {
    const rows = parseCsv(String(text || '').replace(/^\uFEFF/, ''));
    if (!rows.length) throw new Error('Sheet is empty.');
    const head = rows.shift().map((x) => x.trim().toLowerCase());
    const col = (...names) => head.findIndex((h) => names.includes(h));
    const ix = {
      name: col('name'), age: col('age'), gender: col('gender'),
      idType: col('id proof', 'id type'), idNumber: col('id number'), family: col('family'),
      email: col('email', 'e-mail', 'email id'), city: col('city'), state: col('state'),
      country: col('country'), pincode: col('pincode', 'pin code', 'pin', 'zip'),
    };
    const get = (r, k) => (ix[k] >= 0 ? (r[ix[k]] || '').trim() : '');
    const keyOf = (s) => {
      s = String(s || '').trim().toLowerCase();
      if (/^e-?mails?( id)?$/.test(s)) return 'email';
      if (s === 'city') return 'city';
      if (s === 'state') return 'state';
      if (s === 'country') return 'country';
      if (['pincode', 'pin code', 'pin', 'zip'].includes(s)) return 'pincode';
      return '';
    };
    const gIdx = rows.findIndex((r) => r.some((c) => keyOf(c) === 'email'));
    const general = {};
    if (gIdx >= 0) {
      const vals = rows[gIdx + 1] || [];
      rows[gIdx].forEach((c, i) => {
        const k = keyOf(c);
        if (k && (vals[i] || '').trim()) general[k] = vals[i].trim();
      });
    }
    const pilgrimRows = gIdx >= 0 ? rows.slice(0, gIdx) : rows;
    return { rows: pilgrimRows, ix, get, general };
  }

  const clean = (v) => String(v ?? '').replace(/,/g, ' ').trim();

  function parsePilgrimLines(text) {
    return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [name, age, gender, idType, idNumber] = l.split(',').map((x) => x.trim());
      return {
        name: clean(name), age: clean(age), gender: clean(gender) || 'Male',
        idType: clean(idType) || 'Aadhaar Card', idNumber: clean(idNumber),
      };
    }).filter((p) => p.name || p.idNumber);
  }

  // Convert extension-300's cfg (families[activeFamily] or serialized cfg.pilgrims)
  // into the [{name, age, gender, idType, idNumber}] schema used by the filler.
  function toPilgrims(cfg) {
    if (!cfg || typeof cfg !== 'object') return [];
    const fam = cfg.families && cfg.families[cfg.activeFamily];
    const source = Array.isArray(fam) && fam.length ? fam : parsePilgrimLines(cfg.pilgrims);
    return source.map((u) => ({
      name: clean(u?.name), age: clean(u?.age),
      gender: clean(u?.gender) || 'Male',
      idType: clean(u?.idType) || 'Aadhaar Card',
      idNumber: clean(u?.idNumber),
    })).filter((p) => p.name || p.idNumber);
  }

  // cfg.general -> contact fields understood by the pilgrim filler.
  function toContact(cfg) {
    const g = (cfg && cfg.general) || {};
    return {
      email: clean(g.email), city: clean(g.city), state: clean(g.state),
      country: clean(g.country) || 'India', pincode: clean(g.pincode),
    };
  }

  const api = { parseCsv, parseSheetCsv, parsePilgrimLines, toPilgrims, toContact };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.__ttdSheetAdapter = api;
})();
