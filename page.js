(() => {
  if (window.__ttdPageBridge) return;
  window.__ttdPageBridge = true;

  function norm(s) { return (s || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }

  function textMatches(el, want) {
    const t = norm(el.innerText || el.textContent || '');
    const own = norm([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''));
    return t === want || own === want || t === want + ' ' || t.startsWith(want + ' ');
  }

  function findByText(text, root) {
    const want = norm(text);
    const nodes = [...(root || document).querySelectorAll('li, [role="option"], [class*="listItem"], div, span, p, label, a, button')];
    const visibleNodes = nodes.filter(visible);
    const exact = visibleNodes.filter((e) => textMatches(e, want));
    exact.sort((a, b) => {
      const sa = (a.matches('li,[role="option"],[class*="listItem"]') ? 0 : 1);
      const sb = (b.matches('li,[role="option"],[class*="listItem"]') ? 0 : 1);
      if (sa !== sb) return sa - sb;
      return ((a.innerText || a.textContent || '').length - (b.innerText || b.textContent || '').length);
    });
    return exact[0] || null;
  }

  function getInput(detail) {
    if (detail.name) {
      const all = [...document.querySelectorAll('input[name="' + CSS.escape(detail.name) + '"]')];
      return all[Math.max(0, detail.index || 0)] || null;
    }
    if (detail.label) {
      const all = [...document.querySelectorAll('input[label="' + CSS.escape(detail.label) + '"]')];
      if (typeof detail.index === 'number' && all.length > 1) return all[Math.max(0, detail.index)] || null;
      return all[0] || null;
    }
    // fallback: readonly floating inputs (ticket dropdown has no name)
    const readonly = [...document.querySelectorAll('input.floating-input[readonly]:not([name])')];
    if (readonly.length && typeof detail.index === 'number') return readonly[Math.max(0, detail.index)] || null;
    return null;
  }

  function getReactProps(el) {
    if (!el) return null;
    const k = Object.keys(el).find((x) => x.startsWith('__reactProps$'));
    return k ? el[k] : null;
  }
  function getFiber(el) {
    if (!el) return null;
    const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    return k ? el[k] : null;
  }

  function fireReact(el) {
    if (!el) return false;
    const makeEvent = (type) => ({
      type, target: el, currentTarget: el,
      bubbles: true, cancelable: true, defaultPrevented: false,
      isTrusted: true, button: 0,
      buttons: (type === 'mousedown' || type === 'pointerdown') ? 1 : 0,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {},
      persist() {},
      nativeEvent: { type, target: el, currentTarget: el, isTrusted: true, preventDefault() {}, stopPropagation() {} }
    });
    const tryProps = (props) => {
      if (!props || typeof props !== 'object') return false;
      for (const name of ['onClick', 'onMouseDown', 'onMouseUp', 'onPointerDown', 'onPointerUp', 'onFocus', 'onChange', 'onSelect']) {
        const fn = props[name];
        if (typeof fn === 'function') {
          try { fn(makeEvent(name.replace(/^on/, '').toLowerCase())); return name; } catch (e) { /* continue */ }
        }
      }
      return false;
    };
    const props = getReactProps(el);
    if (props) { const r = tryProps(props); if (r) return r; }
    let fiber = getFiber(el);
    for (let i = 0; fiber && i < 25; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps || fiber.pendingProps;
      const r = tryProps(p);
      if (r) return r;
      if (fiber.stateNode && fiber.stateNode.props) {
        const r2 = tryProps(fiber.stateNode.props);
        if (r2) return r2;
      }
    }
    return false;
  }

  function clickEl(el) {
    if (!el) return false;
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {}
    const r = el.getBoundingClientRect();
    const x = r.left + Math.min(r.width / 2, Math.max(0, r.width - 2));
    const y = r.top + Math.min(r.height / 2, Math.max(0, r.height - 2));
    const base = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0, composed: true };
    for (const [Ctor, type, extra] of [
      [PointerEvent, 'pointerover', { buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }],
      [MouseEvent, 'mouseover', { buttons: 0 }],
      [PointerEvent, 'pointermove', { buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }],
      [MouseEvent, 'mousemove', { buttons: 0 }],
      [PointerEvent, 'pointerdown', { buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }],
      [MouseEvent, 'mousedown', { buttons: 1, detail: 1 }],
      [PointerEvent, 'pointerup', { buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }],
      [MouseEvent, 'mouseup', { buttons: 0, detail: 1 }],
      [MouseEvent, 'click', { buttons: 0, detail: 1 }],
    ]) {
      try { el.dispatchEvent(new Ctor(type, { ...base, ...extra })); } catch (e) {}
    }
    try { if (el.focus) el.focus(); } catch (e) {}
    try { el.click(); } catch (e) {}
    return true;
  }

  function isSet(input, want) {
    if (!input) return false;
    const v = norm(input.value);
    return v === want || v.startsWith(want + ' ');
  }

  function findMenuScope(input) {
    if (!input) return null;
    const w = input.parentElement;
    if (!w) return null;
    const menu = [...w.children].find((c) => c !== input && c.style && c.style.zIndex === '999');
    if (menu) return menu;
    const local = w.querySelector('.dropdown_scroll');
    if (local && visible(local)) return local;
    return null;
  }

  function allVisibleOptionsNear(input) {
    const out = [];
    const ir = input ? input.getBoundingClientRect() : null;
    const boxes = [...document.querySelectorAll('.dropdown_scroll')].filter(visible);
    for (const box of boxes) {
      const r = box.getBoundingClientRect();
      const near = !ir || (r.bottom > ir.top - 320 && r.top < ir.bottom + 420 && (Math.abs(r.left - ir.left) < 360 || (r.left < ir.right + 80 && r.right > ir.left - 80)));
      if (near) out.push(...[...box.querySelectorAll('li, [role="option"], [class*="listItem"]')].filter(visible));
    }
    // fallback: any visible option-like elements globally (only if none found near)
    if (!out.length) {
      for (const box of boxes) out.push(...[...box.querySelectorAll('li, [role="option"], [class*="listItem"]')].filter(visible));
    }
    return out;
  }

  function findOption(text, input) {
    const want = norm(text);
    const scope = findMenuScope(input);
    if (scope) {
      const m = findByText(text, scope);
      if (m) return m;
    }
    const candidates = allVisibleOptionsNear(input);
    for (const el of candidates) {
      if (textMatches(el, want)) return el;
    }
    return null;
  }

  async function waitForOption(text, input, timeoutMs) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const m = findOption(text, input);
      if (m) return m;
      await sleep(80);
    }
    return null;
  }

  async function tryOpen(input) {
    if (!input) return false;
    const w = input.parentElement;
    const icon = w ? w.querySelector('img[alt*="dropdown" i], svg, [class*="icon"]') : null;
    // Also the clickable label/div area often sits as siblings
    const siblings = w ? [...w.children].filter((c) => c !== input) : [];
    const targets = [input, icon, ...siblings, w].filter(Boolean);
    const seen = new Set();
    for (const t of targets) {
      if (seen.has(t)) continue; seen.add(t);
      clickEl(t);
      fireReact(t);
      await sleep(180);
      if (findOption('__never__', input) !== null) return true; // impossible, but keep shape
      const scope = findMenuScope(input);
      if (scope && scope.querySelector('li,[role="option"],[class*="listItem"]')) return true;
      const any = allVisibleOptionsNear(input);
      if (any.length > 0) return true;
    }
    // keyboard fallback
    try {
      input.focus();
      for (const key of ['ArrowDown', 'Enter', ' ']) {
        input.dispatchEvent(new KeyboardEvent('keydown', { key, code: key === ' ' ? 'Space' : key, bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keyup', { key, code: key === ' ' ? 'Space' : key, bubbles: true }));
      }
      fireReact(input);
      await sleep(200);
    } catch (e) {}
    return allVisibleOptionsNear(input).length > 0 || !!findMenuScope(input);
  }

  async function doPick(detail) {
    const text = detail.text || '';
    const want = norm(text);
    let input = getInput(detail);
    let ok = false;
    let reason = 'not-found';
    let handler = null;

    let match = findOption(text, input);
    if (!match) {
      await tryOpen(input);
      match = await waitForOption(text, input, 1800);
      if (!match) {
        // try opening again once (some dropdowns toggle)
        await tryOpen(input);
        match = await waitForOption(text, input, 1200);
      }
    }

    if (match) {
      if (!input || !input.isConnected) input = getInput(detail);
      // scroll the option/menu into view
      try { match.scrollIntoView({ block: 'nearest' }); } catch (e) {}

      const candidates = [match, match.querySelector('span,div,p,label,a'), match.firstElementChild, match.parentElement].filter(Boolean);
      const seen = new Set();
      const uniq = candidates.filter((el) => { if (seen.has(el)) return false; seen.add(el); return true; });
      for (const el of uniq) {
        clickEl(el);
        handler = fireReact(el) || handler;
        if (!input || !input.isConnected) input = getInput(detail);
        if (isSet(input, want)) { ok = true; reason = 'react:' + (handler || 'click'); break; }
        await sleep(150);
        if (!input || !input.isConnected) input = getInput(detail);
        if (isSet(input, want)) { ok = true; reason = 'react-after-wait:' + (handler || 'click'); break; }
      }
      // walk ancestors
      if (!ok) {
        let anc = match.parentElement;
        for (let i = 0; anc && i < 10 && !ok; i++, anc = anc.parentElement) {
          clickEl(anc);
          handler = fireReact(anc) || handler;
          if (!input || !input.isConnected) input = getInput(detail);
          if (isSet(input, want)) { ok = true; reason = 'ancestor-react'; break; }
        }
      }
      // click at point
      if (!ok) {
        const r = match.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + Math.min(r.width / 2, r.width - 2), r.top + Math.min(r.height / 2, r.height - 2));
        if (top && top !== match) {
          clickEl(top);
          handler = fireReact(top) || handler;
          if (!input || !input.isConnected) input = getInput(detail);
          if (isSet(input, want)) { ok = true; reason = 'top-react'; }
        }
      }
      // force value + onChange on input props
      if (!ok && input) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        if (setter) {
          input.focus();
          setter.call(input, String(text));
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          const pk = Object.keys(input).find((k) => k.startsWith('__reactProps$'));
          if (pk && input[pk]) {
            const props = input[pk];
            if (typeof props.onChange === 'function') {
              try { props.onChange({ target: input, currentTarget: input, preventDefault() {}, stopPropagation() {}, persist() {} }); } catch (err) {}
            }
            if (typeof props.onBlur === 'function') {
              try { props.onBlur({ target: input, currentTarget: input, preventDefault() {}, stopPropagation() {}, persist() {} }); } catch (err) {}
            }
          }
          // also try fiber onChange handlers up the tree
          const fk = Object.keys(input).find((k) => k.startsWith('__reactFiber$'));
          let f = fk ? input[fk] : null;
          for (let i = 0; f && i < 12; i++, f = f.return) {
            const props = f.memoizedProps || f.pendingProps;
            if (props && typeof props.onChange === 'function') {
              try { props.onChange({ target: { value: String(text), name: input.name, id: input.id }, currentTarget: input, preventDefault() {}, stopPropagation() {}, persist() {} }); } catch (err) {}
            }
            // some custom dropdowns use onSelect/onClick on wrapper
            if (props && typeof props.onSelect === 'function') {
              try { props.onSelect(String(text)); } catch (err) {}
            }
          }
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          input.dispatchEvent(new Event('blur', { bubbles: true }));
          await sleep(150);
          if (!input || !input.isConnected) input = getInput(detail);
          if (isSet(input, want)) { ok = true; reason = 'force-value'; }
        }
      }
      if (!ok) reason = 'clicked-no-state-change' + (handler ? '(handler:' + handler + ')' : '');
    } else {
      // No option element found. As a last resort for simple dropdowns, try force-setting the input value.
      if (input) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        if (setter) {
          input.focus();
          setter.call(input, String(text));
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          const pk = Object.keys(input).find((k) => k.startsWith('__reactProps$'));
          if (pk && input[pk] && typeof input[pk].onChange === 'function') {
            try { input[pk].onChange({ target: input, currentTarget: input, preventDefault() {}, stopPropagation() {}, persist() {} }); } catch (err) {}
          }
          await sleep(150);
          if (!input || !input.isConnected) input = getInput(detail);
          if (isSet(input, want)) { ok = true; reason = 'force-value-no-option'; }
        }
      }
      if (!ok) {
        const visibleOpts = allVisibleOptionsNear(input).map((el) => (el.innerText || el.textContent || '').trim()).filter(Boolean).slice(0, 20);
        reason = 'option-not-found';
        return { ok, reason, text, inputName: detail.name || '', index: detail.index || 0, value: input ? input.value : null, optionFound: false, visibleOptions: visibleOpts };
      }
    }

    if (!input || !input.isConnected) input = getInput(detail);
    return { ok, reason, text, inputName: detail.name || '', index: detail.index || 0, value: input ? input.value : null, optionFound: !!match };
  }

  function setNativeValue(input, value) {
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    const proto = input.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter2 = Object.getOwnPropertyDescriptor(proto, 'value')?.set || setter;
    if (!setter2) return false;

    const lastValue = input.value;
    input.focus();
    // React 16+ value tracker hack
    const tracker = input._valueTracker;
    if (tracker) {
      try { tracker.setValue(lastValue); } catch (e) {}
    }
    setter2.call(input, String(value));
    // dispatch input event (React listens to this)
    try { input.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
    try { input.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) {}

    // also call React onChange prop directly
    const pk = Object.keys(input).find((k) => k.startsWith('__reactProps$'));
    if (pk && input[pk]) {
      const props = input[pk];
      if (typeof props.onChange === 'function') {
        try {
          props.onChange({
            target: input, currentTarget: input,
            preventDefault() {}, stopPropagation() {}, persist() {},
            nativeEvent: { target: input }
          });
        } catch (e) {}
      }
    }
    // walk fiber for onChange
    const fk = Object.keys(input).find((k) => k.startsWith('__reactFiber$'));
    let f = fk ? input[fk] : null;
    for (let i = 0; f && i < 12; i++, f = f.return) {
      const props = f.memoizedProps || f.pendingProps;
      if (props && typeof props.onChange === 'function') {
        try {
          props.onChange({
            target: input, currentTarget: input,
            preventDefault() {}, stopPropagation() {}, persist() {}
          });
          break;
        } catch (e) {}
      }
    }
    try { input.dispatchEvent(new Event('blur', { bubbles: true })); } catch (e) {}
    return norm(input.value) === norm(String(value)) || input.value === String(value);
  }

  document.addEventListener('ttd-react-set-value', (e) => {
    const d = e.detail || {};
    let input = getInput(d);
    let ok = false;
    let reason = 'not-found';
    if (input) {
      // wait briefly if disabled
      if (input.disabled) {
        // can't wait async in this simple handler; report disabled
        reason = 'disabled';
      } else {
        ok = setNativeValue(input, d.value ?? '');
        reason = ok ? 'setNativeValue' : 'set-but-mismatch';
        // recheck after a tick in case React normalizes
        if (!ok) {
          const want = norm(String(d.value ?? ''));
          ok = norm(input.value) === want || String(input.value) === String(d.value ?? '');
          if (ok) reason = 'value-matches';
        }
      }
    }
    if (!input || !input.isConnected) input = getInput(d);
    document.dispatchEvent(new CustomEvent('ttd-react-set-value-result', {
      detail: { ok, reason, value: input ? input.value : null, name: d.name || '', index: d.index || 0 }
    }));
  });

  document.addEventListener('ttd-react-pick', async (e) => {
    const d = e.detail || {};
    let result;
    try {
      result = await doPick(d);
    } catch (err) {
      result = { ok: false, reason: 'error:' + (err && err.message), text: d.text, inputName: d.name || '', index: d.index || 0, value: null };
    }
    document.dispatchEvent(new CustomEvent('ttd-react-pick-result', { detail: result }));
  });

  // Additional bridge used by pilgrim-filler.js (FILL NOW) to reuse the same
  // React value setter and dropdown picker.
  document.addEventListener('pilgrim-form-set', (e) => {
    const d = e.detail || {};
    const input = getInput(d);
    let ok = false;
    let reason = 'not-found';
    if (input) {
      if (input.disabled) reason = 'disabled';
      else {
        ok = !!setNativeValue(input, d.value ?? '');
        reason = ok ? 'setNativeValue' : 'set-but-mismatch';
      }
    }
    document.dispatchEvent(new CustomEvent('pilgrim-form-set-result', {
      detail: { ok, reason, value: input ? input.value : null, name: d.name || '', index: d.index || 0 }
    }));
  });

  document.addEventListener('pilgrim-form-pick', async (e) => {
    const d = e.detail || {};
    let result;
    try {
      result = await doPick(d);
    } catch (err) {
      result = { ok: false, reason: 'error:' + (err && err.message), text: d.text, inputName: d.name || '', index: d.index || 0, value: null };
    }
    document.dispatchEvent(new CustomEvent('pilgrim-form-pick-result', { detail: result }));
  });
})();
