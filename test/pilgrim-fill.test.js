// Synthetic tests for extension-300's Google Sheet adapter and explicit fill-now filler.
// All names, IDs, emails and sheet rows below are invented test fixtures.
// No real sheet data, credentials, or personal data are used; no booking or payment runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDomEnv } = require('./fake-dom.js');

const env = createDomEnv();
const adapter = require('../sheet-adapter.js');
const { fillPilgrims, safeContinue, blockers } = require('../pilgrim-filler.js');

const CSV = [
  'Name,Age,Gender,ID Proof,ID Number,Family',
  'Synthetic One,34,Male,Aadhaar Card,100000000001,A1',
  'Synthetic Two,29,Female,Aadhaar Card,100000000002,A1',
  'Synthetic Three,41,Male,Aadhaar Card,100000000003,B2',
  'Emails,City,State,Country,Pincode',
  'fixture@example.test,Tirupati,Andhra Pradesh,India,517501',
].join('\n');

const cfg = {
  activeFamily: 'A1',
  families: {
    A1: [
      { name: 'Synthetic One', age: '34', gender: 'Male', idType: 'Aadhaar Card', idNumber: '100000000001' },
      { name: 'Synthetic Two', age: '29', gender: 'Female', idType: 'Aadhaar Card', idNumber: '100000000002' },
    ],
  },
  general: { email: 'fixture@example.test', city: 'Tirupati', state: 'Andhra Pradesh', country: 'India', pincode: '517501' },
};

// Reproduces extension-300's details form: parallel input[name=...] arrays and
// readonly React floating inputs for Gender / Photo Id Type.
function makeTtdDetailsPage(dom, count = 2) {
  const mk = (name, label, extra = {}) => dom.el('input', { name, label, ...extra });
  const fields = { fname: [], age: [], gender: [], photoIdType: [], idProofNumber: [] };
  for (let i = 0; i < count; i++) {
    fields.fname.push(mk('fname', 'Name', { maxlength: '80' }));
    fields.age.push(mk('age', 'Age', { maxlength: '3' }));
    fields.idProofNumber.push(mk('idProofNumber', 'Photo Id Number', { maxlength: '12' }));
    for (const [type, label, options, want] of [
      ['gender', 'Gender', ['Male', 'Female', 'Transgender'], 'Male'],
      ['photoIdType', 'Photo Id Type', ['Aadhaar Card', 'Passport'], 'Aadhaar Card'],
    ]) {
      const inp = mk(type, label, { readonly: '' });
      let value = '';
      Object.defineProperty(inp, 'value', { get: () => value, set: (v) => { value = String(v); }, configurable: true });
      const props = { name: type + 'Options', options, selectedItem: (item) => { value = String(item); } };
      inp.__reactFiber$test = { return: { memoizedProps: props, return: null } };
      inp.__reactProps$test = {};
      fields[type].push(inp);
    }
  }
  const general = {
    email: mk('emailId', 'Email'),
    city: mk('city', 'City'),
    state: mk('state', 'State'),
    country: mk('country', 'Country'),
    pincode: mk('pincode', 'Pincode'),
  };
  const captcha = mk('captcha', 'Enter Captcha');
  let payClicks = 0;
  let submitClicks = 0;
  const pay = dom.el('button', { class: 'GQMGJa_desktopPaynowButton' });
  pay.textContent = 'Pay Now';
  pay.onclick = () => { payClicks++; };
  const submit = dom.el('button', { type: 'submit' });
  submit.textContent = 'Submit booking';
  submit.onclick = () => { submitClicks++; };
  return { fields, general, captcha, pay, submit, isPayClicked: () => payClicks, isSubmitted: () => submitClicks };
}

test('sheet adapter parses the existing Google Sheet CSV into pilgrims and general details', () => {
  const parsed = adapter.parseSheetCsv(CSV);
  const a1 = parsed.rows.filter((r) => parsed.get(r, 'family') === 'A1');
  const people = adapter.toPilgrims({ activeFamily: 'A1', families: { A1: a1.map((r) => ({
    name: parsed.get(r, 'name'), age: parsed.get(r, 'age'), gender: parsed.get(r, 'gender') || 'Male',
    idType: parsed.get(r, 'idType') || 'Aadhaar Card', idNumber: parsed.get(r, 'idNumber'),
  })) } });
  assert.equal(people.length, 2);
  assert.deepEqual(people[0], {
    name: 'Synthetic One', age: '34', gender: 'Male', idType: 'Aadhaar Card', idNumber: '100000000001',
  });
  assert.deepEqual(parsed.general, {
    email: 'fixture@example.test', city: 'Tirupati', state: 'Andhra Pradesh',
    country: 'India', pincode: '517501',
  });
  assert.deepEqual(adapter.toPilgrims(cfg).map((p) => p.name), ['Synthetic One', 'Synthetic Two']);
  assert.equal(adapter.toContact(cfg).email, 'fixture@example.test');
});

test('fillPilgrims fills synthetic TTD form and never clicks Pay Now or Submit or solve CAPTCHA', async () => {
  const dom = createDomEnv();
  const page = makeTtdDetailsPage(dom);
  const people = adapter.toPilgrims(cfg);
  const contact = adapter.toContact(cfg);
  const report = await fillPilgrims({ people, contact, budgetMs: 4000 });

  assert.equal(report.mode, 'ttd');
  assert.equal(report.rowsFound, 2);
  assert.equal(report.filled, 2);
  assert.equal(report.complete, 2);
  assert.deepEqual(report.failed, []);
  assert.equal(page.fields.fname[0].value, 'Synthetic One');
  assert.equal(page.fields.age[0].value, '34');
  assert.equal(page.fields.gender[0].value, 'Male');
  assert.equal(page.fields.photoIdType[0].value, 'Aadhaar Card');
  assert.equal(page.fields.idProofNumber[0].value, '100000000001');
  assert.equal(page.fields.fname[1].value, 'Synthetic Two');
  assert.equal(page.fields.gender[1].value, 'Female');
  assert.equal(page.fields.idProofNumber[1].value, '100000000002');
  assert.equal(page.general.email.value, 'fixture@example.test');
  assert.equal(page.general.city.value, 'Tirupati');
  assert.equal(page.general.state.value, 'Andhra Pradesh');
  assert.equal(page.general.country.value, 'India');
  assert.equal(page.general.pincode.value, '517501');
  assert.equal(page.captcha.value, '');
  assert.equal(page.isPayClicked(), 0);
  assert.equal(page.isSubmitted(), 0);
  assert.match(report.blocker, /CAPTCHA|Payment/);
  assert.ok(dom.document.execCommands.length > 0, 'uses trusted insertText');
  assert.equal(dom.win.__pilgrimFormFillLock, null);
});

test('fillPilgrims reports missing values and refuses to truncate fields', async () => {
  const dom = createDomEnv();
  const page = makeTtdDetailsPage(dom, 2);
  page.fields.fname[0].setAttribute('maxlength', '5');
  const partial = [
    { name: 'Synthetic One', age: '34', gender: 'Male', idType: 'Aadhaar Card', idNumber: '100000000001' },
    { name: 'Synthetic Two', age: '', gender: 'Female', idType: 'Aadhaar Card', idNumber: '100000000002' },
  ];
  const report = await fillPilgrims({ people: partial, contact: {}, budgetMs: 4000 });
  assert.ok(report.failed.some((f) => f.row === 1 && f.type === 'name'));
  assert.equal(page.fields.fname[0].value, '');
  assert.ok(report.noValue.some((f) => f.row === 2 && f.type === 'age'));
  assert.equal(page.isPayClicked(), 0);
});

test('fillPilgrims falls back to React onChange when execCommand is unavailable', async () => {
  const dom = createDomEnv();
  const input = dom.el('input', { name: 'fname', label: 'Name' });
  const props = { name: 'fname', value: '', onChange: (e) => { input.value = e.target.value; } };
  input.__reactFiber$fb = { return: { memoizedProps: props, return: null } };
  input.__reactProps$fb = {};
  dom.document.execCommand = () => false;
  const report = await fillPilgrims({
    people: [{ name: 'Synthetic Controlled', age: '', gender: '', idType: '', idNumber: '' }],
    contact: {}, budgetMs: 2500,
  });
  assert.equal(input.value, 'Synthetic Controlled');
  assert.equal(report.complete, 1);
});

test('blockers detects manual-only challenges and final payment controls', () => {
  const dom = createDomEnv();
  dom.el('input', { name: 'otp', label: 'One Time Password' });
  assert.match(blockers(), /CAPTCHA|OTP/);
});

test('safeContinue stops before Pay Now or Submit, and never presses them', () => {
  const dom = createDomEnv();
  let pressed = false;
  const cont = dom.el('button');
  cont.textContent = 'Continue';
  cont.onclick = () => { pressed = true; };
  const pay = dom.el('button');
  pay.textContent = 'Pay Now';
  pay.onclick = () => { pressed = true; };
  const r = safeContinue({ flowId: 'pay-test' });
  assert.equal(r.action, 'stop');
  assert.match(r.reason, /Payment \/ final submission/);
  assert.equal(pressed, false);
});

test('safeContinue presses an unambiguous intermediate Continue button', () => {
  const dom = createDomEnv();
  let pressed = 0;
  const cont = dom.el('button', { class: 'mg5vGq_continue-btn' });
  cont.textContent = 'Continue';
  cont.onclick = () => { pressed++; };
  const r = safeContinue({ flowId: 'continue-test' });
  assert.equal(r.action, 'continue');
  assert.equal(pressed, 1);
});
