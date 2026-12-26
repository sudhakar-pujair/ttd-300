(() => {
  if (window.__ttdFillerLoaded) return;
  window.__ttdFillerLoaded = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();

  async function waitFor(fn, timeout = 5000, step = 100) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }

  // Every step is printed to the page's DevTools console.
  function log(text, data) {
    const t = new Date().toLocaleTimeString();
    if (data !== undefined) console.log('[TTD Filler] ' + t + ' ' + text, data);
    else console.log('[TTD Filler] ' + t + ' ' + text);
  }
  function status(text) {
    log(text);
    try { chrome.storage.local.set({ status: new Date().toLocaleTimeString() + '  ' + text }); } catch (e) {}
  }

  function realClick(el) {
    const inMenu = !!(el.closest && el.closest('.dropdown_scroll, ul, [role="listbox"]'));
    el.scrollIntoView({ block: inMenu ? 'nearest' : 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const common = { bubbles: true, cancelable: true, view: window, button: 0, buttons: 1, clientX: x, clientY: y, composed: true };
    const commonUp = { ...common, buttons: 0 };
    const pointer = { pointerId: 1, pointerType: 'mouse', isPrimary: true, width: 1, height: 1, pressure: 0.5 };
    try { el.dispatchEvent(new PointerEvent('pointerover', { ...commonUp, ...pointer, pressure: 0 })); } catch (e) {}
    try { el.dispatchEvent(new PointerEvent('pointerenter', { ...commonUp, ...pointer, pressure: 0, bubbles: false })); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent('mouseover', { ...commonUp, detail: 0 })); } catch (e) {}
    try { el.dispatchEvent(new PointerEvent('pointermove', { ...commonUp, ...pointer, pressure: 0 })); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent('mousemove', { ...commonUp, detail: 0 })); } catch (e) {}
    try { el.dispatchEvent(new PointerEvent('pointerdown', { ...common, ...pointer })); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent('mousedown', { ...common, detail: 1 })); } catch (e) {}
    // focus helps some components register the subsequent click
    try { if (el.focus) el.focus({ preventScroll: true }); } catch (e) {}
    try { el.dispatchEvent(new PointerEvent('pointerup', { ...commonUp, ...pointer, pressure: 0 })); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent('mouseup', { ...commonUp, detail: 1 })); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent('click', { ...commonUp, detail: 1 })); } catch (e) {}
    // native click as well (some handlers only bind via onclick/property)
    try { el.click(); } catch (e) {}
  }

  function setValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    input.focus();
    setter.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  async function pageSetValue(input, value) {
    return new Promise((resolve) => {
      let done = false;
      const handler = (e) => {
        if (done) return;
        done = true;
        document.removeEventListener('ttd-react-set-value-result', handler);
        resolve(e.detail || {});
      };
      document.addEventListener('ttd-react-set-value-result', handler);
      const allByName = input.name ? [...document.querySelectorAll('input[name="' + input.name + '"]')] : [];
      const idx = input.name ? allByName.indexOf(input) : -1;
      const allByLabel = (!input.name && input.getAttribute('label')) ? [...document.querySelectorAll('input[label="' + input.getAttribute('label') + '"]')] : [];
      const idxLabel = (!input.name && input.getAttribute('label')) ? allByLabel.indexOf(input) : -1;
      document.dispatchEvent(new CustomEvent('ttd-react-set-value', {
        detail: {
          value: String(value),
          name: input.name || '',
          label: input.getAttribute('label') || '',
          index: idx >= 0 ? idx : (idxLabel >= 0 ? idxLabel : 0),
          type: input.type || 'text'
        }
      }));
      setTimeout(() => {
        if (done) return;
        done = true;
        document.removeEventListener('ttd-react-set-value-result', handler);
        resolve({ ok: false, reason: 'timeout' });
      }, 3000);
    });
  }

  // Re-find the live input by name+index (React can replace the DOM node on re-render).
  function liveInput(input, meta) {
    if (input.isConnected) return input;
    if (input.name) return document.querySelectorAll('input[name="' + input.name + '"]')[meta?.index ?? 0] || input;
    const label = input.getAttribute('label');
    if (label) return [...document.querySelectorAll('input[label="' + label + '"]')][meta?.index ?? 0] || input;
    return input;
  }

  async function typeInto(input, value, meta) {
    if (!input) throw new Error('input not found' + (meta ? ' (' + meta + ')' : ''));
    await waitFor(() => !input.disabled, 5000);
    const field = (meta && meta.field) || input.name || input.getAttribute('label') || 'field';
    const want = String(value);
    // Use MAIN-world bridge so React's value tracker/onChange see the change.
    const r = await pageSetValue(input, want);
    if (!r.ok) {
      // fallback to direct DOM set
      setValue(input, want);
    }
    await sleep(150);
    // Verify on the live DOM node, and again after a short delay in case React reverts it.
    let live = liveInput(input, meta);
    let actual = live.value;
    if (norm(actual) !== norm(want)) {
      await sleep(300);
      live = liveInput(input, meta);
      actual = live.value;
    }
    const filled = norm(actual) === norm(want);
    log(filled ? 'FILL OK' : 'FILL FAILED', {
      field, want, actual, filled,
      via: r.ok ? (r.reason || 'bridge') : 'fallback:' + (r.reason || 'unknown'),
      bridgeReason: r.reason || ''
    });
    status((filled ? 'Filled ' : 'FAILED to fill ') + field + ' = ' + want + (filled ? '' : ' (got "' + actual + '")'));
    if (!filled) console.warn('[TTD Filler] ' + field + ' did not stick. Want "' + want + '", DOM has "' + actual + '"');
  }

  // Text that belongs to the element itself (ignores child elements such as icons/radios).
  const ownText = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ');

  // Scrollable boxes (other than the page and anything containing the input itself), nearest to the input first.
  function scrollBoxesNear(input) {
    const ir = input.getBoundingClientRect();
    const dist = (e) => { const r = e.getBoundingClientRect(); return Math.abs(r.top - ir.bottom) + Math.abs(r.left - ir.left); };
    return [...document.querySelectorAll('body *')]
      .filter((e) => {
        if (e.contains(input) || !visible(e) || e.scrollHeight <= e.clientHeight + 2) return false;
        const oy = getComputedStyle(e).overflowY;
        return oy === 'auto' || oy === 'scroll';
      })
      .sort((a, b) => dist(a) - dist(b));
  }

  function focusInput(input) {
    input.scrollIntoView({ block: 'center', inline: 'nearest' });
    let gotFocusIn = false;
    const onFi = () => { gotFocusIn = true; };
    input.addEventListener('focusin', onFi, { once: true });
    input.focus();
    input.removeEventListener('focusin', onFi);
    // When the extension popup stays open, the tab lacks OS focus so Chrome suppresses
    // focus/focusin events on el.focus() — React's onFocus listens to focusin.
    if (!gotFocusIn) {
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false, view: window }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true, view: window }));
    }
  }

  // Click/focus a readonly "dropdown" input and choose the option whose text equals `text`.
  // The ticket-count list requires a genuine user click to select an option: scripted
  // events are only used to open the list and attempt a normal click. When that does
  // not take effect, hand off to the user's real click (no forged events, no value forcing).
  async function pickOption(input0, text, fieldName) {
    if (!input0) throw new Error('dropdown input not found');
    const want = norm(text);
    const display = fieldName || input0.getAttribute('label') || input0.name || 'dropdown';
    // React may replace the input with a new element when the page re-renders (e.g. after
    // the date or a slot is chosen). Remember how to find it again and always use the live one.
    const loc = input0.name
      ? { sel: 'input[name="' + input0.name + '"]', idx: [...document.querySelectorAll('input[name="' + input0.name + '"]')].indexOf(input0) }
      : { sel: 'input.floating-input[readonly]:not([name])', idx: [...document.querySelectorAll('input.floating-input[readonly]:not([name])')].indexOf(input0) };
    let input = input0;
    let replaced = 0;
    const cur = () => {
      if (!input.isConnected) {
        const all = [...document.querySelectorAll(loc.sel)];
        const again = all[Math.max(0, loc.idx)] || all[0];
        if (again) { input = again; replaced++; }
      }
      return input;
    };
    const wrap = () => cur().parentElement;
    const label = () => display;
    const matchesValue = (v) => { const n = norm(v); return n === want || n.startsWith(want + ' '); };
    const isSet = () => { const el = cur(); return !!(el && el.isConnected && matchesValue(el.value)); };
    // Read the live input (and a replacement node at the same position if React swapped
    // it without disconnecting the old one) so verification never reads a stale value.
    const live = () => {
      const el = cur();
      if (!el || !el.isConnected) return { el, value: '' };
      const all = [...document.querySelectorAll(loc.sel)];
      const fresh = all[Math.max(0, loc.idx)];
      if (fresh && fresh !== el && fresh.isConnected && fresh.parentElement === el.parentElement && matchesValue(fresh.value)) {
        input = fresh;
        replaced++;
        return { el: fresh, value: fresh.value };
      }
      return { el, value: el.value };
    };
    // Some TTD dropdowns only accept a real click by the user (they check event.isTrusted).
    // Prompt clearly, show the field, and accept only a value that sticks on the live input.
    const askUser = async (match) => {
      const secs = 120;
      const settleMs = 300;
      const current = String(live().value || '').trim();
      status('Please select "' + text + '" in ' + display + ' yourself (waiting ' + secs + 's' + (current ? '; currently "' + current + '"' : '') + ')');
      log('Manual selection required', {
        field: display, want: String(text), current,
        instruction: 'Click the ' + display + ' dropdown, then click "' + text + '". Waiting up to ' + secs + 's for the value to settle.'
      });
      try { live().el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
      // If the option list is already open, bring the wanted option into view too (no click).
      if (match && match.isConnected) { try { match.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {} }
      let seenAt = 0;
      let seenValue = '';
      const confirmed = () => {
        const { value } = live();
        if (!matchesValue(value)) { seenAt = 0; seenValue = ''; return false; }
        const now = Date.now();
        const val = String(value);
        if (!seenAt || val !== seenValue) { seenAt = now; seenValue = val; return false; }
        return now - seenAt >= settleMs;
      };
      if (await waitFor(confirmed, secs * 1000, 200)) {
        const final = live();
        log('Selected by user', { field: display, value: final.value });
        status(display + ' selected by user: "' + final.value + '"');
        return;
      }
      const final = live();
      throw new Error('"' + text + '" was not selected in ' + display + ' within ' + secs + 's (value is still "' + final.value + '")');
    };
    if (isSet()) return;
    const textOf = (e) => norm(ownText(e)) || norm(e.textContent || '');
    const hit = (e) => { const t = textOf(e); return t === want || t.startsWith(want + ' '); };
    // TTD mounts <div class="dropdown_scroll"><ul><li class="..._listItem">..</li></ul></div>
    // into the empty "z-index: 999" div beside the input.
    const OPTION_SEL = 'li, [role="option"], [class*="listItem"]';
    const menuBox = () => { const w = wrap(); return w && [...w.children].find((c) => c !== cur() && c.style && c.style.zIndex === '999'); };
    const localItems = () => {
      const w = wrap();
      if (!w) return [];
      // Prefer items inside the z-index menu box, then anywhere inside the wrapper.
      const m = menuBox();
      const root = (m && m.querySelector('.dropdown_scroll, ul')) || m || w;
      return [...root.querySelectorAll(OPTION_SEL)].filter(visible);
    };
    const globalItems = () => {
      // Fallback for portal-rendered lists: only accept a dropdown_scroll that is near this input.
      const ir = cur().getBoundingClientRect();
      const boxes = [...document.querySelectorAll('.dropdown_scroll')].filter(visible).filter((box) => {
        const r = box.getBoundingClientRect();
        const verticallyNear = r.bottom > ir.top - 320 && r.top < ir.bottom + 420;
        const horizontallyNear = Math.abs(r.left - ir.left) < 340 || (r.left < ir.right + 60 && r.right > ir.left - 60);
        return verticallyNear && horizontallyNear;
      });
      return boxes.flatMap((box) => [...box.querySelectorAll(OPTION_SEL)].filter(visible));
    };
    const menuItems = () => {
      const local = localItems();
      if (local.length) return local;
      const global = globalItems();
      if (global.length) return global;
      return [];
    };
    const isOpen = () => {
      const m = menuBox();
      if (m && m.children.length > 0) return true;
      if (localItems().length > 0) return true;
      if (globalItems().length > 0) return true;
      return false;
    };
    const find = () => menuItems().find(hit) || null;
    const fire = (el, type) => {
      const o = { bubbles: true, cancelable: true, view: window, button: 0, buttons: type.endsWith('down') ? 1 : 0 };
      el.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { ...o, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(type, o));
    };
    // Try React's own handler when a synthetic DOM click is ignored (some handlers check isTrusted).
    const reactClick = (el) => {
      if (!el) return false;
      const makeEvent = (type) => ({
        type, target: el, currentTarget: el,
        bubbles: true, cancelable: true, defaultPrevented: false,
        isTrusted: true, // may satisfy handlers that read from the React event object
        button: 0, buttons: type === 'mousedown' || type === 'pointerdown' ? 1 : 0,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
        persist() {},
        nativeEvent: { type, target: el, isTrusted: true, preventDefault() {}, stopPropagation() {} }
      });
      const tryProps = (props, owner) => {
        if (!props) return false;
        for (const name of ['onClick', 'onMouseDown', 'onMouseUp', 'onPointerDown', 'onPointerUp']) {
          const fn = props[name];
          if (typeof fn === 'function') {
            try { fn(makeEvent(name.toLowerCase().replace('on', ''))); return true; } catch (e) { /* try next */ }
          }
        }
        return false;
      };
      // 1) direct __reactProps$ on the element
      const propKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
      if (propKey && tryProps(el[propKey], el)) return true;
      // 2) walk fiber up from the element (covers handlers on parents via delegation props)
      const fiberKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      let fiber = fiberKey ? el[fiberKey] : null;
      for (let i = 0; fiber && i < 12; i++, fiber = fiber.return) {
        const props = fiber.memoizedProps || fiber.pendingProps;
        if (tryProps(props, fiber)) return true;
        // also check stateNode's props if present
        if (fiber.stateNode && fiber.stateNode.props && tryProps(fiber.stateNode.props, fiber.stateNode)) return true;
      }
      // 3) try children (sometimes handler is on an inner span)
      for (const child of [...el.children].slice(0, 6)) {
        const ck = Object.keys(child).find((k) => k.startsWith('__reactProps$') || k.startsWith('__reactFiber$'));
        if (!ck) continue;
        if (ck.startsWith('__reactProps$') && tryProps(child[ck], child)) return true;
        let cf = ck.startsWith('__reactFiber$') ? child[ck] : null;
        for (let i = 0; cf && i < 6; i++, cf = cf.return) {
          const props = cf.memoizedProps || cf.pendingProps;
          if (tryProps(props, cf)) return true;
        }
      }
      return false;
    };
    const icon = () => { const w = wrap(); return w && w.querySelector('img[alt*="dropdown" i], svg'); };
    // One kind of event at a time: firing mousedown + click together can toggle a dropdown
    // open and shut again in the same moment.
    const steps = [
      ['click', () => cur().click()],
      ['realClick', () => realClick(cur())],
      ['focus', () => focusInput(cur())],
      ['mousedown', () => { fire(cur(), 'pointerdown'); fire(cur(), 'mousedown'); }],
      ['mouseup', () => { fire(cur(), 'pointerup'); fire(cur(), 'mouseup'); }],
      ['icon click', () => { const ic = icon(); if (ic) realClick(ic); }],
      ['icon mousedown', () => { const ic = icon(); if (ic) { fire(ic, 'pointerdown'); fire(ic, 'mousedown'); fire(ic, 'pointerup'); fire(ic, 'mouseup'); fire(ic, 'click'); } }],
      ['wrapper click', () => { const w = wrap(); if (w) realClick(w); }],
      ['arrowdown', () => { cur().focus(); cur().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true })); cur().dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true })); }],
      ['space', () => { cur().focus(); cur().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', keyCode: 32, bubbles: true })); cur().dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', keyCode: 32, bubbles: true })); }],
    ];
    const pagePick = async () => {
      return new Promise((resolve) => {
        let done = false;
        const handler = (e) => {
          if (done) return;
          done = true;
          document.removeEventListener('ttd-react-pick-result', handler);
          resolve(e.detail || {});
        };
        document.addEventListener('ttd-react-pick-result', handler);
        document.dispatchEvent(new CustomEvent('ttd-react-pick', {
          detail: {
            text: String(text),
            name: cur().name || '',
            label: cur().getAttribute('label') || '',
            index: loc.idx
          }
        }));
        setTimeout(() => {
          if (done) return;
          done = true;
          document.removeEventListener('ttd-react-pick-result', handler);
          resolve({ ok: false, reason: 'timeout' });
        }, 4000);
      });
    };

    const openOnce = async () => {
      if (isOpen()) return true;
      cur().scrollIntoView({ block: 'center', inline: 'nearest' });
      await sleep(80);
      for (const [name, run] of steps) {
        await run();
        if (await waitFor(isOpen, 400, 50)) { log('Dropdown opened by ' + name, { replacedInput: replaced }); return true; }
      }
      return false;
    };
    log('Opening dropdown', { field: label(), current: cur().value, want: String(text), connected: input0.isConnected });
    let opened = await openOnce();
    if (!opened) {
      // Options may still be loading right after the date or slot was chosen.
      await sleep(700);
      opened = await openOnce();
    }
    // Even if our open-detection missed it, the options might already be visible.
    let match = await waitFor(find, 1200);
    if (!match) {
      const any = [...document.querySelectorAll('.dropdown_scroll')].filter(visible).flatMap((box) => [...box.querySelectorAll('li,[role="option"],[class*="listItem"]')].filter(visible)).map((e) => (e.innerText || e.textContent || '').trim()).filter(Boolean).slice(0, 30);
      log('Dropdown did not open / option not found', { field: label(), want: String(text), visibleOptions: any, boxCount: [...document.querySelectorAll('.dropdown_scroll')].length });
      return askUser();
    }
    // Option "6" can sit below the 200px fold of .dropdown_scroll.
    const box = (() => { const w = wrap(); return (w && w.querySelector('.dropdown_scroll')) || document.querySelector('.dropdown_scroll'); })();
    if (!match && box && visible(box)) {
      log('Scrolling dropdown list to find "' + text + '"');
      box.scrollTop = 0;
      for (let i = 0; i < 40 && !match; i++) {
        await sleep(100);
        match = find();
        if (match || box.scrollTop + box.clientHeight >= box.scrollHeight - 1) break;
        box.scrollTop += Math.max(24, box.clientHeight * 0.6);
        box.dispatchEvent(new Event('scroll', { bubbles: true }));
      }
    }
    if (!match) {
      const shown = menuItems().map((e) => ownText(e).trim()).filter(Boolean).slice(0, 20);
      log('Dropdown options shown', shown);
      log('Input still on page', { original: input0.isConnected, current: cur().isConnected, replaced });
      const w = wrap();
      if (w) log('Dropdown HTML', (w.parentElement || w).outerHTML.slice(0, 2000));
      throw new Error('option "' + text + '" not found. ' + (shown.length ? 'Options shown: ' + shown.join(', ') : 'The dropdown did not open.'));
    }

    // Ticket count requires the user's own real click. Try one normal scripted click
    // on the option, then hand off directly rather than escalating to the React-handler
    // or force-set paths below.
    try {
      match.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      await sleep(60);
      realClick(match);
      await waitFor(isSet, 600, 50);
    } catch (e) {}
    if (isSet()) {
      log('Picked option', { field: label(), value: text, result: cur().value, selected: true });
      await sleep(300);
      return;
    }
    log('Site ignored the scripted click on the option', match.outerHTML.slice(0, 300));
    return askUser(match);

    const trySelect = async (el, tag) => {
      if (!el || isSet()) return false;
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      await sleep(60);
      realClick(el);
      await waitFor(() => isSet() || !el.isConnected, 500, 50);
      if (isSet()) { log('Selected (' + tag + ' click)', { field: label(), value: text }); return true; }
      const didReact = reactClick(el);
      if (didReact) {
        await waitFor(() => isSet() || !el.isConnected, 500, 50);
        if (isSet()) { log('Selected (' + tag + ' react)', { field: label(), value: text }); return true; }
      }
      return isSet();
    };

    // 1) click the matched option element itself
    await trySelect(match, 'option');
    // 2) ask the MAIN-world bridge to fire React handlers (content script can't see React fiber/props)
    if (!isSet()) {
      const pr = await pagePick();
      log('Page bridge pick', { ...pr, field: label(), want: String(text) });
      await waitFor(() => isSet() || !match.isConnected, 800, 50);
    }
    // 3) try inner clickable children
    if (!isSet()) {
      const inner = match.querySelector('span,div,p,label,a') || null;
      if (inner && inner !== match) await trySelect(inner, 'inner');
    }
    // 3) try ancestors up to the menu box (some components bind handler on wrapper/li parent)
    if (!isSet()) {
      const stop = menuBox() || wrap() || document.body;
      let anc = match.parentElement;
      for (let i = 0; anc && anc !== stop && i < 4 && !isSet(); i++, anc = anc.parentElement) {
        await trySelect(anc, 'ancestor' + i);
      }
    }
    // 4) click whatever is actually at the option's screen position (handles overlays)
    if (!isSet()) {
      const r = match.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + Math.min(r.width / 2, r.width - 2), r.top + r.height / 2);
      if (top && top !== match) await trySelect(top, 'topElement');
    }
    // 5) last resort: re-find a fresh matching option (React may have re-rendered) and click it
    if (!isSet()) {
      const fresh = find();
      if (fresh && fresh !== match) {
        log('Retrying with fresh option element', { field: label() });
        await trySelect(fresh, 'fresh');
      }
    }
    // 6) force-set the input value directly (fallback when the site ignores synthetic clicks).
    // This updates the DOM value; we also dispatch events so React/validators notice.
    if (!isSet()) {
      const inp = cur();
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      if (setter) {
        inp.focus();
        setter.call(inp, String(text));
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        inp.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
        inp.dispatchEvent(new Event('blur', { bubbles: true }));
        await sleep(200);
        // close any open menu so it doesn't block the next field
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        document.body.click();
        log('Force-set dropdown value', { field: label(), value: cur().value, wanted: String(text) });
      }
    }

    log('Picked option', { field: label(), value: text, result: cur().value, selected: isSet() });
    if (!isSet()) {
      log('Site ignored the scripted click on the option', match.outerHTML.slice(0, 300));
      return askUser();
    }
    await sleep(300);
  }

  function findButton(text) {
    const want = norm(text);
    return [...document.querySelectorAll('button, [role="button"], a')].find(
      (b) => visible(b) && norm(b.textContent) === want && !b.disabled
    );
  }

  // ---------- Step 1: date, tickets, slot, laddus ----------
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

  function monthTitles() {
    return [...document.querySelectorAll('div')].filter(
      (e) => e.children.length === 0 && /^[A-Za-z]+ \d{4}$/.test(e.textContent.trim()) && MONTHS.includes(e.textContent.trim().split(' ')[0].toLowerCase())
    );
  }

  function calendarTitle() {
    return monthTitles()[0];
  }

  function monthTd(title, d, m0) {
    const box = title.closest('[class*="month"]') || title.parentElement.parentElement.parentElement;
    return (box && box.querySelector('td[id="' + d + '/' + m0 + '"]')) || null;
  }

  function monthCell(title, d, m0) {
    const td = monthTd(title, d, m0);
    if (!td) return null;
    const cs = getComputedStyle(td);
    return cs.pointerEvents !== 'none' && cs.cursor !== 'not-allowed' ? td : null;
  }

  function inSlider(title) {
    const slider = document.querySelector('[class*="sliderContainer"]');
    if (!slider) return true;
    const s = slider.getBoundingClientRect();
    const r = title.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    return cx > s.left && cx < s.right && r.width > 0;
  }

  function sliderArrow(dir) {
    const arrows = document.querySelectorAll('[class*="arrowContainer"] [class*="_arrow"]');
    return arrows.length >= 2 ? arrows[dir > 0 ? 1 : 0] : null;
  }

  // ---------- Test mode: fake availability on the chosen date ----------
  const TEST_QUOTA = 100;
  let testCfg = null;
  function applyTestOverride() {
    if (!testCfg || !testCfg.testMode || !testCfg.date) return;
    const [y, m, d] = testCfg.date.split('-').map(Number);
    const title = monthTitles().find((t) => norm(t.textContent) === MONTHS[m - 1] + ' ' + y);
    const td = title && monthTd(title, d, m - 1);
    if (td && (td.style.pointerEvents !== 'auto' || td.style.background !== 'rgb(94, 184, 18)')) {
      td.style.background = 'rgb(94, 184, 18)';
      td.style.color = 'rgb(255, 255, 255)';
      td.style.cursor = 'pointer';
      td.style.pointerEvents = 'auto';
    }
    // Slot cards: <div>458</div><div>Available</div>
    for (const leaf of document.querySelectorAll('div')) {
      if (leaf.children.length || norm(leaf.textContent) !== 'available') continue;
      const num = leaf.previousElementSibling;
      if (num && !num.children.length && /^\d+$/.test(num.textContent.trim()) && num.textContent.trim() !== String(TEST_QUOTA)) {
        num.textContent = String(TEST_QUOTA);
      }
    }
  }
  let testQueued = false;
  new MutationObserver(() => {
    if (testQueued || !testCfg || !testCfg.testMode) return;
    testQueued = true;
    requestAnimationFrame(() => { testQueued = false; applyTestOverride(); });
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  chrome.storage.local.get('cfg').then(({ cfg }) => { testCfg = cfg || null; applyTestOverride(); }).catch(() => {});
  chrome.storage.onChanged.addListener((c) => { if (c.cfg) { testCfg = c.cfg.newValue || null; applyTestOverride(); } });

  async function selectDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const m0 = m - 1;
    const wantTitle = MONTHS[m0] + ' ' + y;
    const title = await waitFor(() => monthTitles().find((t) => norm(t.textContent) === wantTitle), 8000);
    if (!title) throw new Error('Month "' + wantTitle + '" is not shown on the calendar');
    const idx = (t) => { const [tm, ty] = norm(t.textContent).split(' '); return Number(ty) * 12 + MONTHS.indexOf(tm); };
    for (let i = 0; i < 14 && !inSlider(title); i++) {
      const first = monthTitles().find(inSlider);
      const dir = first ? (idx(title) > idx(first) ? 1 : -1) : 1;
      const arrow = sliderArrow(dir);
      if (!arrow) throw new Error('Calendar arrows not found');
      realClick(arrow);
      await sleep(600);
    }
    applyTestOverride();
    const cell = monthCell(title, d, m0);
    if (!cell) throw new Error('Date ' + iso + ' is not available (quota full, not released, or not open)');
    realClick(cell.firstElementChild || cell);
    await sleep(300);
  }

  // Tickets dropdown on the Ammavari Temple page: a nameless readonly floating-input
  // with a "dropdown icon" image beside it and a numeric value (e.g. "6").
  function floatingTicketsInput() {
    return [...document.querySelectorAll('input.floating-input[readonly]:not([name]):not([label])')].find(
      (i) => visible(i) && i.parentElement && i.parentElement.querySelector('img[alt="dropdown icon"]') && /^\d*$/.test(i.value.trim())
    ) || null;
  }
  function ticketsInput(cfg) {
    const ammavari = /ammavari/i.test((cfg && cfg.darshan) || '');
    if (ammavari) {
      const f = floatingTicketsInput();
      if (f) return f;
    }
    const label = [...document.querySelectorAll('body *')].find(
      (e) => e.children.length === 0 && !/^(SCRIPT|STYLE)$/.test(e.tagName) && visible(e) && /number of tickets/i.test(e.textContent)
    );
    let node = label;
    while (node && node !== document.body) {
      const inp = node.querySelector && (node.querySelector('input.floating-input[readonly]') || node.querySelector('input'));
      if (inp && visible(inp)) return inp;
      node = node.parentElement;
    }
    return floatingTicketsInput() || document.querySelector('input[readonly][value]:not([name])');
  }

  function slotCards() {
    return [...document.querySelectorAll('body *')]
      .filter((e) => e.children.length === 0 && /^slot time/i.test(e.textContent.trim()) && visible(e))
      .map((leaf) => {
        let card = leaf;
        while (card && !card.querySelector('button[value], input[type="radio"], [role="radio"]')) card = card.parentElement;
        // The "458 Available" count sits in a sibling of the block holding the button,
        // so climb to the smallest ancestor that includes it (but still only this one slot).
        let box = card || leaf;
        while (box && box.parentElement && !/\d+\s*Available/i.test(box.textContent)) box = box.parentElement;
        if (!box || (box.textContent.match(/slot time/gi) || []).length > 1) box = card;
        const avail = box ? parseInt((box.textContent.match(/(\d+)\s*Available/i) || [])[1] || '0', 10) : 0;
        return { leaf, card: card || box, time: norm(leaf.textContent.replace(/^slot time/i, '')), avail };
      })
      .filter((s) => s.card);
  }

  async function selectSlot(prefs) {
    const slots = await waitFor(() => { applyTestOverride(); const s = slotCards(); return s.length ? s : null; }, 8000);
    if (!slots) throw new Error('No slots shown');
    log('Slots found', slots.map((s) => s.time + ' = ' + s.avail));
    log('Slot preference', prefs);
    const wanted = prefs.map(norm).filter(Boolean);
    let pick = null;
    if (wanted.includes('most')) {
      pick = slots.reduce((best, s) => (s.avail > (best ? best.avail : 0) ? s : best), null);
      if (!pick) throw new Error('No slot with availability');
      realClick(pick.leaf);
      await sleep(300);
      return pick.time + ' (' + pick.avail + ' available)';
    }
    for (const w of wanted) {
      pick = slots.find((s) => s.time === w && s.avail > 0);
      if (pick) break;
    }
    if (!pick) pick = slots.find((s) => s.avail > 0);
    if (!pick) throw new Error('No slot with availability');
    realClick(pick.leaf);
    await sleep(300);
    return pick.time;
  }

  async function runBooking(cfg) {
    status('Selecting date ' + cfg.date);
    await selectDate(cfg.date);

    status('Setting tickets ' + cfg.tickets);
    const t = await waitFor(() => ticketsInput(cfg), 5000);
    if (t) log('Tickets input', { value: t.value, className: t.className, darshan: cfg.darshan || DEFAULT_DARSHAN });
    if (!t) throw new Error(cfg.testMode
      ? 'Site did not open ' + cfg.date + ' (its real quota is full). Test mode only recolours the calendar; the site ignores the click.'
      : 'Tickets dropdown did not appear after selecting ' + cfg.date);
    const prefs = (cfg.slots || '').split(',');
    await pickOption(t, String(cfg.tickets), 'Number of Tickets');
    status('Selecting slot');
    const slot = await selectSlot(prefs);

    if (cfg.laddus !== '' && cfg.laddus != null) {
      const l = document.querySelector('input[label="No. of Additional Laddus"]');
      if (l) await typeInto(l, cfg.laddus);
    }

    status('Slot ' + slot + ' selected, clicking Continue');
    const cont = await waitFor(() => findButton('Continue'), 5000);
    if (!cont) throw new Error('Continue button not found');
    realClick(cont);
  }

  // ---------- Step 2 intentionally omitted ----------
  // START does not fill pilgrim or general details. Use the explicit FILL NOW
  // action on the Pilgrim Details page, then review and Continue yourself.

  // ---------- Step 0: open the chosen darshan tile ----------
  // Compare ignoring spaces/punctuation: the tile label wraps over several lines
  // ("Special Entry Darshan<br>(Ammavari Temple)"), which can drop the spaces.
  const compact = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const DEFAULT_DARSHAN = 'Special Entry Darshan';
  function tileLabels() {
    return [...document.querySelectorAll('[class*="iconList"] [class*="label"], [class*="_label"]')].filter(visible);
  }
  function sedTile(cfg) {
    // Several tiles share the SED icon ("Special Entry Darshan" and
    // "Special Entry Darshan (Ammavari Temple)"), so match the whole chosen label.
    const want = compact((cfg && cfg.darshan) || DEFAULT_DARSHAN);
    const label = tileLabels().find((e) => compact(e.textContent) === want);
    if (!label) return null;
    return label.closest('[class*="iconList"]') || label.parentElement || label;
  }
  let tileMissLogged = false;
  function logTileMiss(cfg) {
    if (tileMissLogged) return;
    const labels = tileLabels().map((e) => e.textContent.trim()).filter((t) => /darshan/i.test(t));
    if (!labels.length) return; // not on the dashboard yet
    tileMissLogged = true;
    status('Tile "' + (cfg.darshan || DEFAULT_DARSHAN) + '" not found on this page');
    log('Darshan tiles on page', labels);
  }
  // ---------- Orchestration ----------
  const done = { sed: false, booking: false, details: false };
  let busy = false;

  async function tick() {
    if (busy) return;
    // After the extension is reloaded, this old copy of the script loses access to chrome.* APIs.
    if (!chrome.runtime?.id) return stopStale();
    let armed, cfg;
    try {
      ({ armed, cfg } = await chrome.storage.local.get(['armed', 'cfg']));
    } catch (e) {
      if (/context invalidated/i.test(e.message)) return stopStale();
      throw e;
    }
    if (!armed || !cfg) return;
    busy = true;
    try {
      // Ammavari Temple preview page uses a specific Pay Now button class; prefer it there.
      const ammavariPay = /ammavari/i.test(cfg.darshan || '')
        ? [...document.querySelectorAll('button.GQMGJa_desktopPaynowButton, button[class*="PaynowButton"]')].find(visible)
        : null;
      const payBtn = ammavariPay || findButton('Pay Now');
      if (payBtn && done.details && !document.querySelector('input[name="fname"]')) {
        if (cfg.autoPay) {
          status('Clicking Pay Now. Complete the payment yourself.');
          realClick(payBtn);
        } else {
          status('Ready. Click Pay Now yourself.');
        }
        await chrome.storage.local.set({ armed: false });
      } else if (document.querySelector('input[name="fname"]') && !done.details) {
        done.details = true;
        const people = (cfg.people && cfg.people.length) ? cfg.people : null;
        if (people) {
          status('Pilgrim details page reached. Filling ' + people.length + ' pilgrim(s)...');
          const report = await fillPilgrimForm(people, cfg.contact || {});
          const ammavari = /ammavari/i.test(cfg.darshan || '');
          // Ammavari Temple only: once every field is filled, click Continue to reach the
          // preview page (which shows Pay Now). This navigates only; it never pays.
          if (ammavari && report && report.ok) {
            const cont = await waitFor(() => document.querySelector('button.primary-btn') || findButton('Continue'), 5000);
            if (cont) {
              status('Pilgrim details filled. Clicking Continue to the preview page.');
              realClick(cont);
            } else {
              status((report.message || 'Details filled.') + ' Continue button not found; click Continue yourself.');
            }
          } else if (ammavari) {
            status((report && report.message || 'Fill incomplete.') + ' Not clicking Continue; fix the form, then Continue yourself.');
          } else {
            status((report && report.message) || 'Fill finished.' + ' Review the form, then Continue / Pay Now yourself.');
          }
        } else {
          status('Pilgrim details page reached. Load pilgrims, then use FILL NOW; Continue / Pay Now yourself.');
        }
      } else if (!done.booking && document.querySelector('td[id*="/"]') && calendarTitle()) {
        // Started on the wrong darshan's booking page: go back to the dashboard to open the chosen one.
        const flow = new URLSearchParams(location.search).get('flowIdentifier');
        const wantDefault = compact(cfg.darshan || DEFAULT_DARSHAN) === compact(DEFAULT_DARSHAN);
        if (!done.sed && ((flow === 'sed' && !wantDefault) || (flow === 'spat' && wantDefault))) {
          done.booking = true;
          status('On the wrong darshan page; going to the dashboard to open ' + (cfg.darshan || DEFAULT_DARSHAN));
          location.href = '/home/dashboard';
          return;
        }
        done.booking = true;
        log('Booking page', location.href);
        await runBooking(cfg);
      } else if (!done.sed && !done.booking && sedTile(cfg)) {
        done.sed = true;
        const tile = sedTile(cfg);
        status('Opening ' + (cfg.darshan || DEFAULT_DARSHAN));
        log('Clicking tile', { text: norm(tile.textContent), url: location.href });
        realClick(tile);
      } else if (!done.sed && !done.booking) {
        logTileMiss(cfg);
      }
    } catch (e) {
      if (!chrome.runtime?.id || /context invalidated/i.test(e.message)) return stopStale();
      status('Error: ' + e.message);
      console.error('[TTD Filler] Error', e);
      log('Error details', JSON.stringify({ stack: String(e.stack || e), url: location.href }));
      await chrome.storage.local.set({ armed: false });
    } finally {
      busy = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'ttd-start') {
      done.sed = false;
      done.booking = false;
      done.details = false;
      console.log('%c[TTD Filler] ===== New run =====', 'font-weight:bold;color:#1565c0');
      status('Started (v7)');
      chrome.storage.local.get('cfg').then(({ cfg }) => cfg && log('Config', {
        darshan: cfg.darshan, date: cfg.date, tickets: cfg.tickets, laddus: cfg.laddus, slots: cfg.slots, autoPay: cfg.autoPay,
        family: cfg.activeFamily, pilgrims: (cfg.pilgrims || '').split('\n').filter(Boolean).length
      }));
      log('Page', location.href);
      tick();
    }
  });

  const timer = setInterval(tick, 1000);
  function stopStale() {
    clearInterval(timer);
    console.warn('[TTD Filler] Extension was reloaded. Refresh this page to use the new version.');
  }

  // Separate explicit FILL NOW action: runs the MAIN-world pilgrim filler on the
  // current tab only. Does not arm START, navigate, or press Continue / Pay Now.
  function formatFillReport(r) {
    if (!r || r.busy) return { ok: false, message: 'A fill is already running. Try again in a moment.' };
    if (!r.rowsFound) return { ok: false, message: 'No pilgrim rows found. Open the TTD pilgrim details page.' };
    if (!r.filled) return { ok: false, message: 'Found ' + r.rowsFound + ' rows but no loaded pilgrims to fill.' };
    const failCount = (r.failed || []).length;
    const base = 'Filled ' + r.complete + '/' + r.filled + ' pilgrim(s)' +
      (failCount ? '; ' + failCount + ' field(s) could not be set' : '');
    const blocker = r.blocker ? ' ' + r.blocker : ' Review the form before continuing manually.';
    return { ok: failCount === 0 && r.complete === r.filled, message: base + '.' + blocker };
  }

  // Run the MAIN-world pilgrim filler once and resolve with a formatted report.
  // Never clicks Continue / Submit / Pay Now, and never solves CAPTCHA/OTP.
  function fillPilgrimForm(people, contact) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (r) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        document.removeEventListener('pilgrim-form-fill-result', handler);
        resolve(formatFillReport(r));
      };
      const handler = (e) => done(e.detail);
      const timer = setTimeout(() => done({ ok: false, message: 'Fill timed out. Reload the TTD page and try again.' }), 20000);
      document.addEventListener('pilgrim-form-fill-result', handler);
      try {
        document.dispatchEvent(new CustomEvent('pilgrim-form-fill', {
          detail: { people: people || [], contact: contact || {} }
        }));
      } catch (e) {
        done({ ok: false, message: 'Fill failed: ' + e.message });
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== 'ttd-fill-now') return;
    fillPilgrimForm(msg.people || [], msg.contact || {}).then(sendResponse);
    return true;
  });
})();
