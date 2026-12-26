// Minimal synthetic DOM for testing the injected pilgrim filler without a browser.
// Only implements the subset of DOM APIs used by pilgrim-filler.js.
// No real sheet data, credentials, or personal data appear in these fixtures.

class FakeEvent {
  constructor(type, opts = {}) {
    this.type = type;
    this.isTrusted = false;
    this.bubbles = !!opts.bubbles;
    this.cancelable = !!opts.cancelable;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() {}
}

class FakeCustomEvent extends FakeEvent {
  constructor(type, opts = {}) {
    super(type, opts);
    this.detail = opts.detail ?? null;
  }
}

class FakeUIEvent extends FakeEvent {
  constructor(type, opts = {}) {
    super(type, opts);
    this.view = opts.view ?? null;
    this.detail = opts.detail ?? 0;
  }
}

class FakeMouseEvent extends FakeUIEvent {
  constructor(type, opts = {}) {
    super(type, opts);
    this.button = opts.button ?? 0;
    this.buttons = opts.buttons ?? 0;
    this.clientX = opts.clientX ?? 0;
    this.clientY = opts.clientY ?? 0;
    this.composed = !!opts.composed;
  }
}

class FakePointerEvent extends FakeMouseEvent {
  constructor(type, opts = {}) {
    super(type, opts);
    this.pointerId = opts.pointerId ?? 0;
    this.pointerType = opts.pointerType ?? '';
    this.isPrimary = !!opts.isPrimary;
    this.width = opts.width ?? 0;
    this.height = opts.height ?? 0;
    this.pressure = opts.pressure ?? 0;
  }
}

class FakeKeyboardEvent extends FakeUIEvent {
  constructor(type, opts = {}) {
    super(type, opts);
    this.key = opts.key ?? '';
    this.code = opts.code ?? '';
    this.keyCode = opts.keyCode ?? 0;
  }
}

class FakeFocusEvent extends FakeUIEvent {}

class FakeNode {
  constructor(nodeType, text = '') {
    this.nodeType = nodeType;
    this._text = text;
    this.parentElement = null;
    this.childNodes = [];
  }
  get textContent() {
    if (this.nodeType === 3) return this._text;
    return this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.childNodes = [];
    if (String(v)) this.appendChild(new FakeText(String(v)));
  }
  appendChild(child) {
    child.parentElement = this;
    this.childNodes.push(child);
    return child;
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get isConnected() {
    for (let n = this; n; n = n.parentElement) if (n === this.ownerDocument) return true;
    return false;
  }
  remove() {
    const p = this.parentElement;
    if (!p) return;
    const i = p.childNodes.indexOf(this);
    if (i >= 0) p.childNodes.splice(i, 1);
    this.parentElement = null;
  }
  contains(other) {
    for (let n = other; n; n = n.parentElement) if (n === this) return true;
    return false;
  }
}

class FakeText extends FakeNode {
  constructor(text = '') { super(3, text); }
}

class FakeClassList {
  constructor(el) { this.el = el; }
  contains(c) { return (String(this.el.getAttribute('class') || '')).split(/\s+/).includes(c); }
  add(c) {
    const cur = String(this.el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    if (!cur.includes(c)) cur.push(c);
    this.el.setAttribute('class', cur.join(' '));
  }
}

class FakeTreeWalker {
  constructor(root, acceptNode) {
    this.root = root;
    this.acceptNode = acceptNode;
    this.nodes = [];
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) this.nodes.push(c);
        else walk(c);
      }
    };
    walk(root);
    this.i = -1;
    this.currentNode = null;
  }
  nextNode() {
    while (++this.i < this.nodes.length) {
      const n = this.nodes[this.i];
      if (this.acceptNode(n) === 1) { this.currentNode = n; return n; }
    }
    this.currentNode = null;
    return null;
  }
}

const splitSelectorParts = (sel) => {
  const out = [];
  let buf = '', depth = 0, quote = '';
  for (const ch of String(sel)) {
    if (quote) { buf += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) { out.push(buf.trim()); buf = ''; } else buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
};

const parseGroup = (group) => {
  const tokens = [];
  const re = /([a-zA-Z*][\w-]*)|:(not)\(([^)]*)\)|\.([\w-]+)|\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/gi;
  let m;
  while ((m = re.exec(group))) {
    if (m[1]) tokens.push({ kind: 'tag', value: m[1].toLowerCase() });
    else if (m[2]) {
      const inner = m[3].trim();
      if (inner.startsWith('[')) {
        const am = /^\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]$/i.exec(inner);
        if (am) tokens.push({ kind: 'notAttr', name: am[1].toLowerCase(), value: am[2] ?? am[3] ?? am[4] });
      } else if (inner.startsWith('.')) tokens.push({ kind: 'notClass', value: inner.slice(1) });
    } else if (m[4]) tokens.push({ kind: 'class', value: m[4] });
    else tokens.push({ kind: 'attr', name: m[5].toLowerCase(), value: m[6] ?? m[7] ?? m[8] });
  }
  return tokens;
};

const parseSelector = (sel) => splitSelectorParts(sel).map((part) => part.split(/\s+/).map(parseGroup));

const matchTokens = (el, tokens) => tokens.every((t) => {
  if (t.kind === 'tag') return t.value === '*' || el.tagName.toLowerCase() === t.value;
  if (t.kind === 'class') return el.classList.contains(t.value);
  if (t.kind === 'notClass') return !el.classList.contains(t.value);
  if (t.kind === 'notAttr') {
    if (t.value === undefined) return !el.hasAttribute(t.name);
    return String(el.getAttribute(t.name) ?? '') !== String(t.value);
  }
  if (t.value === undefined) return el.hasAttribute(t.name);
  return String(el.getAttribute(t.name) ?? '') === String(t.value);
});

const matchesParsed = (el, selector) => selector.some((groups) => {
  if (!groups.length || !matchTokens(el, groups[groups.length - 1])) return false;
  let ancestor = el.parentElement;
  for (let i = groups.length - 2; i >= 0; i--) {
    while (ancestor && !matchTokens(ancestor, groups[i])) ancestor = ancestor.parentElement;
    if (!ancestor) return false;
    ancestor = ancestor.parentElement;
  }
  return true;
});

class FakeElement extends FakeNode {
  constructor(tagName, attrs = {}) {
    super(1);
    this.tagName = String(tagName).toUpperCase();
    this.attributes = new Map();
    this.classList = new FakeClassList(this);
    this.shadowRoot = null;
    this.listeners = { capture: [], bubble: [] };
    this._visible = true;
    this._rect = { width: 120, height: 30, left: 0, top: 0 };
    this._style = { visibility: 'visible', display: 'block', opacity: '1' };
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.scrollTop = 0;
    for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
  }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', v); }
  setAttribute(k, v) { this.attributes.set(String(k).toLowerCase(), String(v)); }
  getAttribute(k) { return this.attributes.has(String(k).toLowerCase()) ? this.attributes.get(String(k).toLowerCase()) : null; }
  hasAttribute(k) { return this.attributes.has(String(k).toLowerCase()); }
  removeAttribute(k) { this.attributes.delete(String(k).toLowerCase()); }
  get id() { return this.getAttribute('id') || ''; }
  get name() { return this.getAttribute('name') || ''; }
  get placeholder() { return this.getAttribute('placeholder') || ''; }
  get innerText() { return this.textContent; }
  get type() {
    if (this.tagName === 'INPUT') return this.getAttribute('type') || 'text';
    return this.getAttribute('type') || '';
  }
  get value() { return this.getAttribute('value') ?? ''; }
  set value(v) { this.setAttribute('value', v); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(v) { if (v) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
  get readOnly() { return this.hasAttribute('readonly'); }
  get required() { return this.hasAttribute('required'); }
  get checked() { return !!this._checked; }
  set checked(v) { this._checked = !!v; }
  get maxLength() { return this.hasAttribute('maxlength') ? Number(this.getAttribute('maxlength')) : -1; }
  get innerHTML() { return this.textContent; }
  set innerHTML(v) { this.textContent = String(v).replace(/<[^>]*>/g, ''); }
  get style() { return this._style; }
  matches(sel) {
    return matchesParsed(this, parseSelector(sel));
  }
  closest(sel) {
    const parts = parseSelector(sel);
    for (let n = this; n && n.nodeType === 1; n = n.parentElement) {
      if (matchesParsed(n, parts)) return n;
    }
    return null;
  }
  querySelectorAll(sel) {
    const parts = parseSelector(sel);
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (matchesParsed(c, parts)) out.push(c);
        walk(c);
        if (c.shadowRoot) walk(c.shadowRoot);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getClientRects() { return this._visible && this._rect.width > 0 && this._rect.height > 0 ? [this._rect] : []; }
  getBoundingClientRect() { return this._rect; }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  select() { if (this.ownerDocument) this.ownerDocument.selectedElement = this; }
  scrollIntoView() {}
  click() {
    const ev = new FakeEvent('click', { bubbles: true });
    this.dispatchEvent(ev);
    if (!ev.defaultPrevented && this.type === 'checkbox') this.checked = !this.checked;
  }
  dispatchEvent(ev) {
    ev.target = this;
    let chain = [];
    for (let n = this; n; n = n.parentElement) chain.push(n);
    if (this === this.ownerDocument) chain = [this];
    for (const n of chain.reverse()) {
      ev.currentTarget = n;
      for (const fn of n.listeners.capture) fn(ev);
    }
    for (const n of chain) {
      if (!ev.bubbles && n !== this) break;
      ev.currentTarget = n;
      for (const fn of n.listeners.bubble) fn(ev);
    }
    ev.currentTarget = this;
    if (!ev.defaultPrevented && this['on' + ev.type]) this['on' + ev.type](ev);
    return !ev.defaultPrevented;
  }
  addEventListener(type, fn, capture = false) {
    (capture ? this.listeners.capture : this.listeners.bubble).push(fn);
  }
  removeEventListener(type, fn, capture = false) {
    const arr = capture ? this.listeners.capture : this.listeners.bubble;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }
}

class FakeInputElement extends FakeElement {
  constructor(tag, attrs) { super(tag, attrs); this._value = this.getAttribute('value') || ''; }
  get value() { return this._value; }
  set value(v) { this._value = String(v ?? ''); }
}
class FakeTextAreaElement extends FakeElement {
  constructor(tag, attrs) { super(tag, attrs); this._value = ''; }
  get value() { return this._value; }
  set value(v) { this._value = String(v ?? ''); }
}
class FakeSelectElement extends FakeElement {
  constructor(tag, attrs) { super(tag, attrs); }
  get options() { return this.children.filter((c) => c.tagName === 'OPTION'); }
  get value() {
    const opt = this.options.find((o) => o.selected) || this.options[0];
    return opt ? opt.value : '';
  }
  set value(v) {
    for (const o of this.options) o.selected = o.value === String(v);
  }
  get multiple() { return this.hasAttribute('multiple'); }
}

class FakeDocument extends FakeElement {
  constructor() {
    super('#document');
    this.ownerDocument = this;
    this.documentElement = this.appendChild(new FakeElement('html'));
    this.documentElement.ownerDocument = this;
    this.activeElement = null;
    this.selectedElement = null;
    this.execCommands = [];
  }
  elementFromPoint() { return null; }
  createTreeWalker(root, whatToShow, filter) {
    return new FakeTreeWalker(root, filter?.acceptNode || (() => 1));
  }
  execCommand(cmd, ui, value) {
    this.execCommands.push([cmd, value]);
    const el = this.activeElement;
    if (!el) return false;
    const want = String(value ?? '');
    if (this.selectedElement === el && el.value) el.value = want;
    else el.value += want;
    el.dispatchEvent(new FakeEvent('input', { bubbles: true }));
    return true;
  }
}

function createDomEnv() {
  const document = new FakeDocument();
  const location = { protocol: 'https:', hostname: 'ttdevasthanams.ap.gov.in', pathname: '/pilgrim-details' };
  const NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  const CSS = { escape: (s) => String(s) };
  const win = {
    document, location, NodeFilter, CSS, Event: FakeEvent, CustomEvent: FakeCustomEvent,
    MouseEvent: FakeMouseEvent, PointerEvent: FakePointerEvent,
    KeyboardEvent: FakeKeyboardEvent, FocusEvent: FakeFocusEvent,
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    performance: { now: () => performance.now() },
    setTimeout, clearTimeout,
    getComputedStyle: (el) => el._style,
  };
  win.window = win;
  win.HTMLInputElement = FakeInputElement;
  win.HTMLTextAreaElement = FakeTextAreaElement;
  Object.assign(globalThis, {
    window: win, document, location, NodeFilter, CSS, Event: FakeEvent, CustomEvent: FakeCustomEvent,
    MouseEvent: FakeMouseEvent, PointerEvent: FakePointerEvent,
    KeyboardEvent: FakeKeyboardEvent, FocusEvent: FakeFocusEvent,
    MutationObserver: win.MutationObserver, requestAnimationFrame: win.requestAnimationFrame,
    HTMLInputElement: FakeInputElement, HTMLTextAreaElement: FakeTextAreaElement,
    getComputedStyle: win.getComputedStyle,
  });
  return {
    document, location, win,
    el(tag, attrs = {}, parent = document.documentElement) {
      const Ctor = tag === 'input' ? FakeInputElement
        : tag === 'textarea' ? FakeTextAreaElement
        : tag === 'select' ? FakeSelectElement : FakeElement;
      const node = new Ctor(tag, attrs);
      node.ownerDocument = document;
      parent.appendChild(node);
      return node;
    },
    text(value, parent) {
      const t = new FakeText(value);
      parent.appendChild(t);
      return t;
    },
    label(textValue, parent = document.documentElement) {
      const l = this.el('label', {}, parent);
      this.text(textValue, l);
      return l;
    },
    option(textValue, value = textValue, select = null) {
      const o = select ? this.el('option', { value }, select) : { text: textValue, value, selected: false };
      if (select) this.text(textValue, o);
      return o;
    },
  };
}

module.exports = { createDomEnv, FakeEvent, FakeCustomEvent, FakeMouseEvent, FakePointerEvent, FakeKeyboardEvent, FakeFocusEvent };
