// Local tests for the ticket-count manual handoff in content.js.
// Synthetic DOM and virtual clock only: no live site, no booking, no payment, no real data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createDomEnv } = require('./fake-dom.js');

const CONTENT_JS = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

// Deterministic clock so the 120s wait and value-settle check run instantly.
function createClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  class VirtualDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const setTimeoutFn = (fn, ms = 0) => {
    const id = ++seq;
    timers.set(id, { due: now + Math.max(0, ms), fn, interval: null });
    return id;
  };
  const setIntervalFn = (fn, ms = 0) => {
    const id = ++seq;
    timers.set(id, { due: now + Math.max(0, ms), fn, interval: Math.max(1, ms) });
    return id;
  };
  const clear = (id) => timers.delete(id);
  const drain = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const advance = async (ms) => {
    const target = now + ms;
    await drain();
    while (true) {
      let next = null;
      for (const [id, t] of timers) {
        if (t.due <= target && (!next || t.due < next.due || (t.due === next.due && id < next.id))) next = { id, ...t };
      }
      if (!next) break;
      now = Math.max(now, next.due);
      const t = timers.get(next.id);
      if (t && t.interval) t.due = now + t.interval;
      else timers.delete(next.id);
      await drain();
      t.fn();
      await drain();
    }
    now = target;
    await drain();
  };
  return { VirtualDate, setTimeout: setTimeoutFn, clearTimeout: clear, setInterval: setIntervalFn, clearInterval: clear, advance };
}

// Reproduces the TTD booking page's ticket-count dropdown: scripted clicks open the
// list, but only a genuine user click on the option changes the input's value.
function buildBookingPage(dom) {
  const root = dom.document.documentElement;
  const body = dom.el('body', {}, root);

  // One available calendar date matching cfg.date = 2027-03-01.
  const cal = dom.el('div', { class: 'month' }, body);
  const titleWrap = dom.el('div', {}, cal);
  const title = dom.el('div', {}, titleWrap);
  title.textContent = 'March 2027';
  const table = dom.el('table', {}, cal);
  const tbody = dom.el('tbody', {}, table);
  const tr = dom.el('tr', {}, tbody);
  const td = dom.el('td', { id: '1/2' }, tr);
  td._style.pointerEvents = 'auto';
  td._style.cursor = 'pointer';
  const tdText = dom.el('div', {}, td);
  tdText.textContent = '1';

  // Nameless readonly floating-input for "Number of Tickets".
  const wrapper = dom.el('div', { class: 'ticketField' }, body);
  const label = dom.el('div', {}, wrapper);
  label.textContent = 'Number of Tickets:';
  const input = dom.el('input', { class: 'floating-input', readonly: '' }, wrapper);
  input.value = '1';
  dom.el('img', { alt: 'dropdown icon' }, wrapper);
  const menuBox = dom.el('div', {}, wrapper);
  menuBox.style.zIndex = '999';
  let open = false;
  const clicks = [];
  const syntheticValueEvents = [];
  let optionReactCalls = 0;

  const populateOptions = () => {
    const scroll = dom.el('div', { class: 'dropdown_scroll' }, menuBox);
    scroll.scrollHeight = 400;
    scroll.clientHeight = 200;
    const ul = dom.el('ul', {}, scroll);
    for (const n of ['1', '2', '3', '4', '5', '6', '7', '8']) {
      const li = dom.el('li', { class: '_36WbrG_listItem' }, ul);
      li.textContent = n;
      // A forged isTrusted:true React event would be recorded here.
      li.__reactProps$test = { onClick: (e) => { if (e && e.isTrusted === true) optionReactCalls++; } };
      li.addEventListener('click', (e) => {
        clicks.push({ target: 'option:' + n, isTrusted: e.isTrusted });
        // Site ignores untrusted scripted clicks on options.
      });
    }
  };
  input.addEventListener('click', (e) => {
    clicks.push({ target: 'tickets-input', isTrusted: e.isTrusted });
    if (!open) { open = true; populateOptions(); }
  });
  for (const type of ['input', 'change', 'blur', 'keydown']) {
    input.addEventListener(type, (e) => syntheticValueEvents.push({ type, isTrusted: e.isTrusted }));
  }

  // Slot card and Continue button to verify the flow resumes after handoff.
  const slot = dom.el('div', {}, body);
  const avail = dom.el('div', {}, slot);
  avail.textContent = '458 Available';
  const slotLeaf = dom.el('div', {}, slot);
  slotLeaf.textContent = 'Slot Time 12:00 pm';
  dom.el('button', { value: '1200' }, slot);
  const cont = dom.el('button', {}, body);
  cont.textContent = 'Continue';
  let continueClicks = 0;
  cont.addEventListener('click', () => { continueClicks++; });

  // Only the test's simulated user action writes the live node's value (no events).
  const userSelect = (el, value) => { el._value = String(value); };
  const replaceInput = (value) => {
    input.remove();
    const fresh = dom.el('input', { class: 'floating-input', readonly: '' }, wrapper);
    fresh.value = value;
    return fresh;
  };
  return {
    input, wrapper, userSelect, replaceInput,
    stats: () => ({ clicks, optionReactCalls, syntheticValueEvents, continueClicks }),
  };
}

function boot() {
  const dom = createDomEnv();
  const clock = createClock();
  const logs = [];
  const warns = [];
  const errors = [];
  const listeners = [];
  const store = {
    armed: false,
    cfg: {
      darshan: 'Special Entry Darshan (Ammavari Temple)',
      date: '2027-03-01', tickets: '6', slots: '12:00 pm', laddus: '', autoPay: false,
    },
  };
  const bridge = { pick: 0, setValue: 0 };
  const chrome = {
    runtime: { id: 'test-ext', onMessage: { addListener: (fn) => listeners.push(fn) } },
    storage: {
      local: {
        get: async (keys) => {
          const out = {};
          for (const k of (Array.isArray(keys) ? keys : [keys])) if (k in store) out[k] = store[k];
          return out;
        },
        set: async (obj) => { Object.assign(store, obj); },
      },
      onChanged: { addListener: () => {} },
    },
  };
  const location = {
    protocol: 'https:', hostname: 'ttdevasthanams.ap.gov.in',
    pathname: '/spat/slot-booking', search: '?flow=spat&flowIdentifier=spat',
    href: 'https://ttdevasthanams.ap.gov.in/spat/slot-booking?flow=spat&flowIdentifier=spat',
  };
  const sandbox = {
    document: dom.document, location, chrome,
    console: {
      log: (...args) => logs.push(args),
      warn: (...args) => warns.push(args),
      error: (...args) => errors.push(args),
    },
    URL, URLSearchParams, CSS: dom.win.CSS, NodeFilter: dom.win.NodeFilter,
    Event: dom.win.Event, CustomEvent: dom.win.CustomEvent,
    MouseEvent: dom.win.MouseEvent, PointerEvent: dom.win.PointerEvent,
    KeyboardEvent: dom.win.KeyboardEvent, FocusEvent: dom.win.FocusEvent,
    MutationObserver: dom.win.MutationObserver, requestAnimationFrame: dom.win.requestAnimationFrame,
    getComputedStyle: dom.win.getComputedStyle,
    HTMLInputElement: dom.win.HTMLInputElement, HTMLTextAreaElement: dom.win.HTMLTextAreaElement,
    Date: clock.VirtualDate,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval, clearInterval: clock.clearInterval,
    Math, JSON, Object, Array, String, Number, RegExp, Error, Promise, Set, Map, Boolean, parseInt, isNaN,
  };
  vm.createContext(sandbox);
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInContext(CONTENT_JS, sandbox, { filename: 'content.js' });

  // page.js is intentionally not loaded: any attempt to use the MAIN-world bridge fails.
  dom.document.addEventListener('ttd-react-pick', () => { bridge.pick++; });
  dom.document.addEventListener('ttd-react-set-value', () => { bridge.setValue++; });

  const page = buildBookingPage(dom);
  const logText = () => logs.map((a) => a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')).join('\n');
  return {
    dom, clock, store, logs, warns, errors, bridge, page, logText,
    start: () => { store.armed = true; for (const fn of listeners) fn({ type: 'ttd-start' }); },
  };
}

async function waitForClock(h, predicate, timeoutMs = 10000) {
  let elapsed = 0;
  while (elapsed < timeoutMs) {
    if (predicate()) return;
    await h.clock.advance(50);
    elapsed += 50;
  }
  if (!predicate()) console.error('DEBUG status:', h.store.status, '\nDEBUG logs:\n', h.logText(), '\nDEBUG warns/errors:', h.warns, h.errors);
  assert.ok(predicate(), 'condition not met within ' + timeoutMs + 'ms of virtual time');
}

function assertNoBypass(h) {
  const { clicks, optionReactCalls, syntheticValueEvents } = h.page.stats();
  assert.equal(h.bridge.pick, 0, 'must not dispatch ttd-react-pick');
  assert.equal(h.bridge.setValue, 0, 'must not dispatch ttd-react-set-value');
  assert.equal(optionReactCalls, 0, 'must not invoke React handlers with forged isTrusted');
  assert.deepEqual(syntheticValueEvents, [], 'must not force or dispatch value-changing events');
  assert.ok(clicks.every((c) => c.isTrusted === false), 'must not forge trusted click events');
}

test('ticket handoff prompts with field, value, current state and 120s wait, then times out without false success', async () => {
  const h = boot();
  h.start();
  await waitForClock(h, () => /Please select "6" in Number of Tickets yourself \(waiting 120s; currently "1"\)/.test(h.store.status));
  assert.match(h.logText(), /Manual selection required[\s\S]*Click the Number of Tickets dropdown, then click "6"/);

  await h.clock.advance(121000);
  assert.match(h.store.status, /"6" was not selected in Number of Tickets within 120s \(value is still "1"\)/);
  assert.equal(h.store.armed, false);
  assert.doesNotMatch(h.logText(), /Selected by user/);
  assert.equal(h.page.stats().continueClicks, 0);
  assertNoBypass(h);
});

test('ticket handoff accepts the user selection only once it sticks and resumes the flow', async () => {
  const h = boot();
  h.start();
  await waitForClock(h, () => /Please select "6" in Number of Tickets yourself/.test(h.store.status));

  h.page.userSelect(h.page.input, '6');
  await h.clock.advance(250);
  assert.doesNotMatch(h.logText(), /Selected by user/, 'value must settle before reporting success');

  await h.clock.advance(400);
  assert.match(h.logText(), /Selected by user.*"value": "6"/);
  assert.match(h.store.status, /Number of Tickets selected by user: "6"/);
  await waitForClock(h, () => h.page.stats().continueClicks === 1);
  assert.match(h.logText(), /Slot 12:00 pm selected, clicking Continue/);
  assertNoBypass(h);
});

test('ticket handoff rejects a transient value that reverts before settling', async () => {
  const h = boot();
  h.start();
  await waitForClock(h, () => /Please select "6" in Number of Tickets yourself/.test(h.store.status));

  h.page.userSelect(h.page.input, '6');
  await h.clock.advance(100);
  h.page.userSelect(h.page.input, '1');
  await h.clock.advance(5000);
  assert.doesNotMatch(h.logText(), /Selected by user/, 'reverted value must not count as success');

  h.page.userSelect(h.page.input, '6');
  await h.clock.advance(600);
  assert.match(h.logText(), /Selected by user/);
  assertNoBypass(h);
});

test('ticket handoff verifies the live input after React replaces it and ignores a stale node', async () => {
  const h = boot();
  h.start();
  await waitForClock(h, () => /Please select "6" in Number of Tickets yourself/.test(h.store.status));

  const fresh = h.page.replaceInput('1');
  h.page.userSelect(h.page.input, '6'); // detached old node must not satisfy verification
  await h.clock.advance(1000);
  assert.doesNotMatch(h.logText(), /Selected by user/, 'stale detached input must not count');

  h.page.userSelect(fresh, '6'); // genuine selection on the replacement node
  await h.clock.advance(600);
  assert.match(h.logText(), /Selected by user.*"value": "6"/);
  assertNoBypass(h);
});
