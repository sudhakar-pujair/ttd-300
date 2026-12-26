/* Pilgrim form filler for extension-300, running in the page's MAIN world.
 * Adapted from pilgrim-form-app to extension-300's Google Sheet schema
 * ({name, age, gender, idType, idNumber} + {email, city, state, country, pincode})
 * and its TTD details form (fname, age, gender, photoIdType, idProofNumber).
 *
 * Safety: fills only when asked, never solves CAPTCHA/OTP, never uploads files,
 * never clicks a final submit, booking or payment control.
 */
(() => {
  async function fillPilgrims({ people = [], contact = {}, budgetMs = 12000 } = {}) {
    const t0 = performance.now();
    const deadline = t0 + Math.max(1000, Number(budgetMs) || 12000);
    const left = () => Math.max(0, deadline - performance.now());
    const tick = (ms = 0) => new Promise((r) => setTimeout(r, Math.min(ms, left())));
    const waitFor = async (fn, ms) => {
      await Promise.resolve();
      const end = Math.min(performance.now() + ms, deadline);
      let v = fn();
      while (!v && performance.now() < end) { await tick(16); v = fn(); }
      return v;
    };

    // One fill at a time per page; a stale marker from a crashed fill expires.
    const LOCK = '__pilgrimFormFillLock';
    const other = window[LOCK];
    if (other && typeof other.at === 'number' && Date.now() - other.at < 5000) return { busy: true };
    const lock = { at: Date.now() };
    window[LOCK] = lock;
    const done = (report) => { if (window[LOCK] === lock) window[LOCK] = null; return report; };

    // Delegate to extension-300's existing MAIN-world page.js bridge when loaded.
    const bridgeActive = () => !!(window.__ttdPageBridge && typeof CustomEvent === 'function');
    const pageAsk = (eventName, detail, timeoutMs = 1500) => new Promise((resolve) => {
      if (!bridgeActive()) return resolve(null);
      let settled = false;
      const handler = (e) => {
        if (settled) return;
        settled = true;
        document.removeEventListener(eventName + '-result', handler);
        clearTimeout(timer);
        resolve(e.detail || null);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        document.removeEventListener(eventName + '-result', handler);
        resolve(null);
      }, timeoutMs);
      document.addEventListener(eventName + '-result', handler);
      document.dispatchEvent(new CustomEvent(eventName, { detail }));
    });
    const nameIndex = (el) => {
      if (!el || !el.name) return 0;
      const all = [...document.querySelectorAll('input[name="' + CSS.escape(el.name) + '"]')];
      return Math.max(0, all.indexOf(el));
    };
    const bridgeDetail = (el) => ({
      name: el.name || '', label: el.getAttribute('label') || '', index: nameIndex(el),
    });

    try {
      const norm = (s) => String(s ?? '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/([a-zA-Z])(\d)/g, '$1 $2')
        .replace(/(\d)([a-zA-Z])/g, '$1 $2')
        .toLowerCase().replace(/[_\-.:*/|]+/g, ' ').replace(/\s+/g, ' ').trim();
      const canon = (s) => norm(s).replace(/\ba{1,2}dh?a{1,2}r/g, 'aadhaar').replace(/licen[cs]e/g, 'licence');
      const canonOpt = (s) => canon(String(s ?? '')
        .replace(/\b(ab|a|b|o)\s*(\+\s*ve|\+|positive|pos)(?![a-z])/gi, '$1 positive')
        .replace(/\b(ab|a|b|o)\s*(-\s*ve|-|negative|neg)(?![a-z])/gi, '$1 negative'));
      const squash = (s) => String(s ?? '').replace(/\s/g, '').toUpperCase();
      const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

      const CONTROLS = 'input, select, textarea, [role="combobox"], mat-select';
      const TEXT_TYPES = ['', 'text', 'number', 'tel', 'search', 'email'];
      const OPTION_SEL = '[role="option"], mat-option, .ng-option, .select2-results__option, li';
      const isVisible = (el) => {
        if (!el.getClientRects || !el.getClientRects().length) return false;
        const cs = getComputedStyle(el);
        return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
      };
      const isHelper = (el) => el.type === 'hidden' || el.type === 'checkbox' ||
        el.getAttribute('aria-hidden') === 'true' || !!el.parentElement?.closest('[role="listbox"], [role="menu"]');
      const fieldControls = (root) => [...root.querySelectorAll(CONTROLS)].filter((c) => !isHelper(c));
      const allControls = () => {
        const out = [];
        const walk = (root) => {
          for (const el of root.querySelectorAll('*')) {
            if (el.matches && el.matches(CONTROLS)) out.push(el);
            if (el.shadowRoot) walk(el.shadowRoot);
          }
        };
        walk(document);
        return out;
      };
      const shortText = (node) => {
        const t = String(node?.textContent ?? '').trim();
        return t.length > 0 && t.length <= 60 ? t : '';
      };
      const ownText = (node) => {
        if (!node) return '';
        let out = '';
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
          acceptNode: (t) => (t.parentElement.closest('select, option, ul, button, script, style')
            ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
        });
        while (walker.nextNode()) out += ' ' + walker.currentNode.textContent;
        out = out.trim();
        return out.length <= 60 ? out : '';
      };
      const describe = (el) => {
        const attrs = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'),
          el.getAttribute('formcontrolname'), el.getAttribute('label'), el.getAttribute('data-label')];
        const labels = [];
        if (el.id && !/^\d+$/.test(el.id)) {
          try { labels.push(shortText(document.querySelector(`label[for="${CSS.escape(el.id)}"]`))); } catch {}
        }
        labels.push(ownText(el.closest('label')));
        for (let i = 0, p = el.parentElement; i < 4 && p; i++, p = p.parentElement) {
          if (fieldControls(p).length > 1) break;
          const t = ownText(p);
          if (t) { labels.push(t); break; }
          const prev = p.previousElementSibling;
          if (prev && !fieldControls(prev).length && shortText(prev)) { labels.push(shortText(prev)); break; }
        }
        return [norm(attrs.filter(Boolean).join(' | ')), norm(labels.filter(Boolean).join(' | '))];
      };

      // Includes extension-300's exact TTD names: fname, age, gender, photoIdType,
      // idProofNumber, emailId, city, state, country, pincode.
      const RULES = [
        ['email', /e ?mail/, 'text'],
        ['idNumber', /aadhaar|passport (no|num)|id proof (no|num)|proof (no|num)|\bid (no|num)|photo id (no|num)|\bidno\b|id card (no|num)|document (no|num)/, 'text'],
        ['idType', /proof type|\bid type\b|id proof|photo id|document type|\bproof\b|aadhaar/, 'choice'],
        ['dob', /date of birth|\bdob\b|birth ?date/, 'dateish'],
        ['age', /(^|[^a-z])age(?! ?(group|category|band|limit|proof|certificate))([^a-z]|$)/, 'any'],
        ['gender', /gender|(^|[^a-z])sex([^a-z]|$)/, 'any'],
        ['bloodGroup', /blood/, 'any'],
        ['mobile', /mobile|phone|\bcell\b|whats ?app|contact (no|num)/, 'text'],
        ['pincode', /pin ?code|postal|\bzip\b|\bpin\b/, 'text'],
        ['doorNo', /\bdoor\b|house (no|num)|\bflat\b|\bplot\b/, 'text'],
        ['gothram', /goth?ra/, 'any'],
        ['district', /district/, 'any'],
        ['city', /\bcity\b|\btown\b/, 'any'],
        ['state', /\bstate\b|province/, 'any'],
        ['nationality', /nationality|citizenship/, 'any'],
        ['country', /country/, 'any'],
        ['languages', /language/, 'any'],
        ['street', /street|address|\badrs\b|locality|village|landmark|line ?1/, 'text'],
        ['name', /name/, 'text'],
      ];
      const CHOICE = ['select', 'custom', 'radio', 'multi'];
      const ALLOWED = {
        text: (k) => k === 'text',
        choice: (k) => CHOICE.includes(k),
        any: (k) => k !== 'file' && k !== 'date',
        dateish: (k) => k === 'text' || k === 'date',
      };
      const NOT_PILGRIM_NAME = /user ?name|login|father|mother|guardian|spouse|husband|relative|card holder|nominee|organi[sz]ation|company|employer/;
      const classify = (desc, kind) => {
        const d = canon(desc);
        if (!d) return null;
        if (/captcha|security code|verification code|enter (the )?code/.test(d)) return 'captcha';
        if (kind === 'file') return null; // attachments are never uploaded
        for (const [type, re, allowed] of RULES) {
          if (!ALLOWED[allowed](kind) || !re.test(d)) continue;
          if (type === 'idNumber' && /\bname\b/.test(d)) continue;
          if (type === 'name' && NOT_PILGRIM_NAME.test(d)) return null;
          return type;
        }
        return null;
      };

      const kindOf = (el) => {
        const tag = el.tagName;
        if (tag === 'SELECT') return el.multiple ? 'multi' : 'select';
        if (tag === 'MAT-SELECT') return 'custom';
        if (tag === 'TEXTAREA') return el.readOnly ? 'locked' : 'text';
        if (tag === 'INPUT') {
          const type = el.type;
          if (type === 'radio' || type === 'date' || type === 'file') return type;
          if (!TEXT_TYPES.includes(type)) return null;
          if (el.readOnly) return 'custom'; // TTD gender / photoIdType dropdowns
          return 'text';
        }
        return el.getAttribute('role') === 'combobox' ? 'custom' : null;
      };

      const scan = () => {
        const items = [];
        let captcha = null;
        const seenRadio = new Set();
        for (const el of allControls()) {
          if (isHelper(el)) continue;
          let kind = kindOf(el);
          if (!kind) continue;
          const locked = kind === 'locked';
          if (locked) kind = 'text';
          if (kind === 'radio') {
            if (!el.name || seenRadio.has(el.name)) continue;
            seenRadio.add(el.name);
          } else if (kind !== 'select' && kind !== 'multi' && !isVisible(el)) continue;
          const [attrs, labels] = describe(el);
          const type = classify(attrs, kind) || classify(labels, kind);
          if (type === 'captcha') { if (!captcha && !el.disabled) captcha = el; continue; }
          if (!type) continue;
          items.push({ el, kind, type, off: locked || el.disabled || el.getAttribute('aria-disabled') === 'true', locked, idx: items.length });
        }
        for (let i = 0; i + 1 < items.length; i++) {
          if (items[i].type === 'country' && items[i + 1].type === 'idNumber') items[i].type = 'passportCountry';
        }
        return { items, captcha };
      };

      const ANCHORS = ['name', 'age', 'idNumber', 'gender'];
      const buildRows = (items) => {
        const present = ANCHORS.filter((t) => items.some((i) => i.type === t));
        if (!present.length) return [];
        const anchorType = present[0];
        const anchors = items.filter((i) => i.type === anchorType);
        return anchors.map((a) => {
          let row = a.el;
          while (row.parentElement && !anchors.some((o) => o !== a && row.parentElement.contains(o.el))) {
            row = row.parentElement;
          }
          const fields = {};
          for (const it of items) {
            if (!row.contains(it.el)) continue;
            const cur = fields[it.type];
            if (!cur || Math.abs(it.idx - a.idx) < Math.abs(cur.idx - a.idx)) fields[it.type] = it;
          }
          return { el: row, fields };
        });
      };

      // TTD's details page repeats fields as parallel input[name=...] arrays.
      // Align by index so grouping works whether rows are nested or flat grids.
      const TTD_NAMES = {
        name: 'fname', age: 'age', gender: 'gender',
        idType: 'photoIdType', idNumber: 'idProofNumber',
      };
      const ttdRows = (items) => {
        const byName = {};
        let count = 0;
        for (const [type, name] of Object.entries(TTD_NAMES)) {
          const list = [...document.querySelectorAll('input[name="' + CSS.escape(name) + '"]')];
          byName[type] = list;
          count = Math.max(count, list.length);
        }
        if (!count) return [];
        const rows = [];
        for (let i = 0; i < count; i++) {
          const fields = {};
          for (const [type, name] of Object.entries(TTD_NAMES)) {
            const el = byName[type][i];
            if (!el) continue;
            const it = items.find((x) => x.el === el);
            if (it) fields[type] = it;
          }
          if (Object.keys(fields).length) {
            rows.push({ el: fields.name?.el || Object.values(fields)[0].el, fields });
          }
        }
        return rows;
      };

      // ---------- option matching ----------
      const ALIASES = {
        transgender: ['third gender', 'other', 'others', 'tg'],
        aadhaar: ['aadhaar card', 'uid'], passport: ['passport'], india: ['indian', 'bharat'],
      };
      const scoreOne = (t, w) => {
        if (!t || !w || /^(select|choose|--)/.test(t)) return 0;
        if (t === w) return 4;
        if (w === 'male' && t.includes('female')) return 0;
        if (t.length <= 2 && w.startsWith(t)) return 2;
        if (t.startsWith(w)) return 3;
        const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${esc}\\b`).test(t) ? 2 : 0;
      };
      const score = (text, wanted) => {
        const t = canonOpt(text);
        const w = canonOpt(wanted);
        let s = scoreOne(t, w);
        for (const a of ALIASES[w] || []) s = Math.max(s, Math.min(3, scoreOne(t, a)));
        return s;
      };
      const best = (candidates, wanted, textOf) => {
        let top = null, topScore = 0;
        for (const c of candidates) {
          const s = Math.max(0, ...textOf(c).map((t) => score(t, wanted)));
          if (s > topScore) { top = c; topScore = s; }
        }
        return top;
      };

      const fire = (el) => {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const submits = (n) => {
        for (let x = n; x && x !== document.documentElement; x = x.parentElement) {
          if (x.tagName === 'A' && x.hasAttribute('href') && !/^(#|javascript:)/i.test(x.getAttribute('href').trim())) return true;
          if (x.tagName === 'BUTTON' && /^(submit|reset)$/i.test(x.type || '')) return true;
        }
        return false;
      };
      const clickOnly = (n) => {
        const stop = (e) => { if (e.target === n || n.contains(e.target)) e.preventDefault(); };
        document.addEventListener('click', stop, true);
        try { n.click(); } finally { document.removeEventListener('click', stop, true); }
      };

      // React fiber helpers: find the owning component's props in MAIN world.
      const liveFiber = (el) => {
        const keys = Object.keys(el);
        const f = el[keys.find((k) => k.startsWith('__reactFiber$'))] || null;
        const committed = el[keys.find((k) => k.startsWith('__reactProps$'))];
        return f && f.alternate && committed && f.memoizedProps !== committed && f.alternate.memoizedProps === committed ? f.alternate : f;
      };
      const ownProps = (el) => {
        const out = [];
        const start = liveFiber(el);
        if (!start) return out;
        for (let f = start.return, i = 0; f && i < 30; f = f.return, i++) {
          const n = f.stateNode;
          if (n && n.nodeType === 1 && fieldControls(n).some((c) => c !== el)) break;
          for (const p of [f.memoizedProps, f.alternate && f.alternate.memoizedProps]) {
            if (p && typeof p === 'object' && !out.includes(p)) out.push(p);
          }
        }
        return out;
      };
      const plainObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && !v.$$typeof && !v.nodeType
        && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
      const entriesOf = (p) => {
        const out = [];
        for (const k of Object.keys(p)) {
          out.push([p, k]);
          if (plainObj(p[k])) for (const j of Object.keys(p[k])) out.push([p[k], j]);
        }
        return out;
      };
      const isOptionList = (a) => Array.isArray(a) && a.length > 0 && a.slice(0, 30).every(
        (o) => typeof o === 'string' || typeof o === 'number' ||
          (!!o && typeof o === 'object' && !Array.isArray(o) && !o.$$typeof &&
            ['title', 'label', 'name', 'text', 'value', 'id'].some((k) => typeof o[k] === 'string' || typeof o[k] === 'number')),
      );

      const setterOf = (el) => Object.getOwnPropertyDescriptor(
        el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value',
      )?.set;

      const setText = async (el, v) => {
        const want = String(v ?? '');
        if (squash(el.value) === squash(want)) return true;
        const setter = setterOf(el);
        const same = () => squash(el.value) === squash(want);
        const max = el.tagName === 'TEXTAREA' || !/^(number|date)$/.test(el.type) ? el.maxLength : -1;
        if (max > 0 && want.length > max) return false; // never silently truncate
        try {
          el.focus({ preventScroll: true });
          if (typeof document.execCommand === 'function') {
            if (el.value && typeof el.select === 'function') el.select();
            document.execCommand('insertText', false, want);
            if (same()) return true;
          }
        } catch {}
        const HANDLERS = ['onChange', 'onInput', 'onValueChange', 'onTextChange', 'handleChange', 'setValue'];
        for (const p of ownProps(el)) {
          if ((p.name === el.name || 'value' in p) && HANDLERS.some((k) => typeof p[k] === 'function')) {
            const fn = p[HANDLERS.find((k) => typeof p[k] === 'function')];
            for (const arg of [{ target: el, currentTarget: el, type: 'change', preventDefault() {}, stopPropagation() {} }, want]) {
              try {
                if (setter) setter.call(el, want); else el.value = want;
                fn(arg);
                await tick(16);
                if (same()) return true;
              } catch {}
            }
          }
        }
        // extension-300's page.js bridge handles React 16+ value trackers and onChange.
        if (bridgeActive()) {
          const r = await pageAsk('pilgrim-form-set', { ...bridgeDetail(el), value: want }, 1200);
          if (r && (r.ok || same()) && same()) return true;
        }
        if (setter) setter.call(el, want); else el.value = want;
        fire(el);
        return same();
      };

      const setSelect = (el, want) => {
        const opt = best([...el.options], want, (o) => [o.text, o.value]);
        if (!opt) return false;
        if (el.value === opt.value) return true;
        el.value = opt.value;
        fire(el);
        return el.value === opt.value;
      };

      const optionText = (o) => (o && typeof o === 'object'
        ? ['title', 'label', 'name', 'text', 'value', 'id'].map((k) => o[k]).filter((x) => x != null).map(String)
        : [String(o)]);
      const setCustom = async (el, want) => {
        if (submits(el)) return false;
        if (score(el.value ?? '', want) >= 3) return true;
        // 1) Reuse extension-300's proven dropdown picker (TTD .dropdown_scroll / React props).
        if (bridgeActive()) {
          const r = await pageAsk('pilgrim-form-pick', { ...bridgeDetail(el), text: want }, 4500);
          if (r && r.ok) return true;
        }
        // 2) React option list + choice callback.
        const PICK = /select|pick|chos|option|item|change|value|set/i;
        const NOT_PICK = /^(get|is|has|render|format|validat)|blur|focus|key|open|close|toggle|search|filter|input|scroll|mouse|hover|clear|remove|delete|disabled|label|cancel|reset|submit|load|fetch/i;
        for (const p of ownProps(el)) {
          let item = null, top = 0, holder = null;
          for (const [h, k] of entriesOf(p)) {
            if (isOptionList(h[k])) {
              for (const o of h[k]) {
                const s = Math.max(0, ...optionText(o).map((t) => score(t, want)));
                if (s > top) { top = s; item = o; holder = h; }
              }
            }
          }
          if (!item) continue;
          const fns = entriesOf(p).filter(([h, k]) => h === holder && typeof h[k] === 'function' && PICK.test(k) && !NOT_PICK.test(k))
            .sort((a, b) => (/selectedItem|onSelect/i.test(a[1]) ? -1 : 0) - (/selectedItem|onSelect/i.test(b[1]) ? -1 : 0));
          for (const [h, k] of fns) {
            const arg = item && typeof item === 'object' ? (item.value ?? item.id ?? item) : item;
            try { h[k](arg, item); } catch {}
            await tick(0);
            if (score(el.value ?? el.textContent ?? '', want) >= 3) return true;
          }
        }
        // 3) DOM list fallback (native popup widgets).
        const before = new Set([...document.querySelectorAll(OPTION_SEL)].filter(isVisible));
        clickOnly(el);
        const opts = await waitFor(() => {
          const found = [...document.querySelectorAll(OPTION_SEL)].filter(isVisible).filter((x) => !before.has(x));
          return found.length ? found : null;
        }, 250);
        if (!opts) return false;
        const opt = best(opts, want, (o) => [o.textContent]);
        if (!opt || submits(opt)) return false;
        clickOnly(opt);
        return !!(await waitFor(() => score(el.value ?? el.textContent ?? '', want) >= 3, 200));
      };

      const setRadio = (el, want) => {
        const group = [...document.querySelectorAll(`input[type="radio"][name="${CSS.escape(el.name)}"]`)];
        const r = best(group, want, (x) => [x.value, shortText(x.closest('label')), shortText(x.nextElementSibling)]);
        if (!r) return false;
        if (!r.checked) r.click();
        return r.checked;
      };

      const fmtDate = (iso, el) => {
        if (el.type === 'date') return iso;
        const [y, m, d] = String(iso).split('-');
        const ph = String(el.placeholder || '').toLowerCase();
        if (/^y/.test(ph)) return [y, m, d].join('/');
        if (/^m/.test(ph)) return [m, d, y].join('/');
        return [d, m, y].join('/');
      };

      const setField = async (f, v) => {
        const { el, kind, type } = f;
        if (kind === 'file' || typeof v === 'object') return false;
        if (type === 'dob') return (kind === 'text' || kind === 'date') ? setText(el, fmtDate(String(v), el)) : false;
        const want = String(v);
        if (kind === 'text' || kind === 'date') return setText(el, want);
        if (kind === 'select') return setSelect(el, want);
        if (kind === 'radio') return setRadio(el, want);
        return setCustom(el, want);
      };

      const CONTACT_TYPES = ['mobile', 'email', 'city', 'state', 'country', 'pincode', 'gothram', 'street', 'district', 'doorNo'];
      const valueFor = (p, type) => {
        if (type === 'passportCountry') return p.nationality;
        return isEmpty(p[type]) ? contact[type] : p[type];
      };

      let snap = scan();
      let rows = ttdRows(snap.items);
      const mode = rows.length ? 'ttd' : 'generic';
      if (!rows.length) rows = buildRows(snap.items);
      if (!rows.length) await waitFor(() => {
        snap = scan();
        rows = mode === 'ttd' ? ttdRows(snap.items) : buildRows(snap.items);
        return rows.length > 0;
      }, 2000);
      if (!rows.length) return done({ rowsFound: 0, filled: 0, complete: 0, failed: [], noValue: [], mode, ms: Math.round(performance.now() - t0) });

      const list = people.filter((p) => p && [p.name, p.age, p.idNumber].some((x) => String(x ?? '').trim()));
      const n = Math.min(rows.length, list.length);
      const okKeys = new Set();
      const failed = [];
      const noValue = [];
      const DEFERRED = ['idNumber', 'passportCountry', 'nationality'];
      const contactItems = () => snap.items.filter((it) => CONTACT_TYPES.includes(it.type) && !rows.some((r) => r.el.contains(it.el)));

      const round = async (first) => {
        let changed = 0;
        for (let i = 0; i < n; i++) {
          if (!rows[i]) continue;
          for (const [type, f] of Object.entries(rows[i].fields)) {
            const key = `${i}:${type}`;
            if (okKeys.has(key) || f.off || (first && DEFERRED.includes(type))) continue;
            const v = valueFor(list[i], type);
            if (isEmpty(v)) continue;
            if (await setField(f, v)) { okKeys.add(key); changed++; }
            else failed.push({ row: i + 1, type });
          }
        }
        for (const it of contactItems()) {
          if (it.off) continue;
          const v = list.length === 1 && isEmpty(contact[it.type]) ? list[0][it.type] : contact[it.type];
          if (isEmpty(v)) continue;
          if (await setField(it, v)) changed++;
          else failed.push({ row: 0, type: it.type });
        }
        return changed;
      };

      let changed = await round(true);
      for (let k = 0; k < 5; k++) {
        await tick(changed ? 16 : 40);
        snap = scan();
        rows = mode === 'ttd' ? ttdRows(snap.items) : buildRows(snap.items);
        changed = await round(false);
        if (!changed && k > 0) break;
      }
      let complete = 0;
      for (let i = 0; i < n; i++) {
        let rowOk = true;
        for (const [type, f] of Object.entries(rows[i].fields)) {
          if (okKeys.has(`${i}:${type}`)) continue;
          const v = valueFor(list[i], type);
          if (f.off && f.el.value) continue;
          if (isEmpty(v)) { if (!CONTACT_TYPES.includes(type)) noValue.push({ row: i + 1, type }); continue; }
          if (!failed.some((x) => x.row === i + 1 && x.type === type)) failed.push({ row: i + 1, type });
          rowOk = false;
        }
        if (rowOk) complete++;
      }
      await tick(150); // let a controlled form settle before returning

      const blocker = blockers();
      const firstProblem = failed[0];
      if (firstProblem && rows[firstProblem.row - 1]?.fields[firstProblem.type]) {
        const el = rows[firstProblem.row - 1].fields[firstProblem.type].el;
        try { el.scrollIntoView?.({ block: 'center' }); if (!el.disabled && !el.readOnly) el.focus({ preventScroll: true }); } catch {}
      } else if (snap.captcha) {
        try { snap.captcha.scrollIntoView?.({ block: 'center' }); snap.captcha.focus({ preventScroll: true }); } catch {}
      }
      return done({
        mode, rowsFound: rows.length, filled: n, complete,
        failed: failed.filter((x, i, a) => a.findIndex((y) => y.row === x.row && y.type === x.type) === i),
        noValue, blocker, focused: firstProblem ? 'problem' : snap.captcha ? 'captcha' : null,
        ms: Math.round(performance.now() - t0),
      });
    } finally {
      if (window[LOCK] === lock) window[LOCK] = null;
    }
  }

  // Detect manual-only obstacles and payment/final-submit controls. Never solves or clicks them.
  function blockers() {
    const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const visible = (el) => {
      if (!el || el.disabled) return false;
      const r = el.getBoundingClientRect?.(), s = getComputedStyle(el);
      return !!r && r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
    };
    const fields = () => [...document.querySelectorAll('input,textarea,select,[contenteditable="true"]')]
      .filter(visible).filter((el) => !['hidden', 'button', 'submit', 'reset', 'image'].includes(el.type));
    const CHALLENGE = /captcha|otp|one.?time.?password|verification.?code|security.?code|2fa|mfa/i;
    const FINAL = /\b(pay|payment|checkout|book now|confirm booking|final submit|submit|place order|donate)\b/i;
    if (fields().some((el) => CHALLENGE.test([el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('label')].join(' ')))) {
      return 'A CAPTCHA, OTP or verification code is present; complete it manually.';
    }
    for (const el of fields()) {
      if (el.type === 'checkbox' && el.required && !el.checked) return 'Required consent must be accepted manually.';
    }
    const buttons = () => [...document.querySelectorAll('button,input[type="button"],input[type="submit"],a[href],[role="button"]')].filter(visible);
    if (buttons().some((el) => FINAL.test(norm(el.innerText || el.textContent || el.value || el.getAttribute('aria-label') || '')))) {
      return 'Payment / final submission is present; review and finish manually.';
    }
    return '';
  }

  // Only presses an unambiguous intermediate Continue/Next. Stops before payment/final submit.
  function safeContinue({ flowId = 'default', waitMs = 800 } = {}) {
    const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const text = (el) => norm(el.innerText || el.textContent || el.value || el.getAttribute?.('aria-label') || '');
    const visible = (el) => {
      if (!el || el.disabled || el.getAttribute?.('aria-disabled') === 'true') return false;
      const r = el.getBoundingClientRect?.(), s = getComputedStyle(el);
      return !!r && r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
    };
    const result = (action, reason) => ({ action, reason });
    const next = /^(?:continue|continue booking|continue to booking|continue to review|continue and proceed|confirm and continue|proceed|proceed further|proceed to next|proceed to next step|proceed to review|next|next step|go to next)$/i;
    const hold = blockers();
    if (hold) return result(/payment \/ final submission/i.test(hold) ? 'stop' : 'hold', hold);
    const btns = [...document.querySelectorAll('button,input[type="button"],input[type="submit"],a[href],[role="button"]')].filter(visible);
    const action = btns.find((el) => next.test(text(el)));
    if (!action) return result('hold', 'Waiting for a safe Continue button.');
    const marker = '__pilgrimFormLastClick';
    const sig = location.pathname + '|' + text(action);
    const last = window[marker];
    if (last && last.flowId === flowId && last.sig === sig && Date.now() - last.when < 1600) {
      return result('hold', 'Waiting for the page to transition.');
    }
    window[marker] = { flowId, sig, when: Date.now() };
    try { action.scrollIntoView?.({ block: 'center' }); action.click(); } catch {
      return result('hold', 'Could not press Continue.');
    }
    return result('continue', `Pressed "${text(action)}".`);
  }

  const api = { fillPilgrims, safeContinue, blockers };
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    window.__pilgrimFormBridge = api;
    document.addEventListener('pilgrim-form-fill', async (e) => {
      const r = await fillPilgrims(e.detail || {});
      document.dispatchEvent(new CustomEvent('pilgrim-form-fill-result', { detail: r }));
    });
    document.addEventListener('pilgrim-form-continue', (e) => {
      const r = safeContinue(e.detail || {});
      document.dispatchEvent(new CustomEvent('pilgrim-form-continue-result', { detail: r }));
    });
  }
})();
