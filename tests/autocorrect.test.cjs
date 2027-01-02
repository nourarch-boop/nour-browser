// node --test tests/autocorrect.test.cjs
const assert = require('node:assert/strict');
const test = require('node:test');
const {correctWord, findCorrection, looksLikeAddress, installAutocorrect} = require('../app/autocorrect.js');

test('correctWord fixes typos, contractions, standalone i, and double initial caps while preserving case', () => {
  assert.equal(correctWord('teh'), 'the');
  assert.equal(correctWord('Teh'), 'The');
  assert.equal(correctWord('TEH'), 'THE');
  assert.equal(correctWord('recieve'), 'receive');
  assert.equal(correctWord('dont'), "don't");
  assert.equal(correctWord('Dont'), "Don't");
  assert.equal(correctWord('DONT'), "DON'T");
  assert.equal(correctWord('im'), "I'm");
  assert.equal(correctWord('ive'), "I've");
  assert.equal(correctWord('i'), 'I');
  assert.equal(correctWord('I'), null);
  assert.equal(correctWord('THis'), 'This');
  assert.equal(correctWord('BRowser'), 'Browser');
});

test('correctWord leaves real words, acronyms, and Nour design tokens untouched', () => {
  for (const valid of [
    'the', 'form', 'from', 'lets', 'were', 'well', 'ill', 'id', 'wether', 'fro', 'lightening',
    'DSkill', 'DPhil', 'GitHub', 'YouTube', 'JavaScript', 'GHz', 'MHz', 'PhD', 'APIs', 'URLs', 'PDFs'
  ]) {
    assert.equal(correctWord(valid), null, `expected "${valid}" to remain untouched`);
  }
});

test('findCorrection skips URLs, domains, flags, handles, hashtags, and snake/kebab identifiers', () => {
  assert.equal(looksLikeAddress('https://github.com/teh'), true);
  assert.equal(looksLikeAddress('teh.com'), true);
  assert.equal(looksLikeAddress('localhost:3000'), true);
  assert.equal(looksLikeAddress('teh weather tomorrow'), false);

  assert.equal(findCorrection('https://github.com/teh', {addressField:true}), null);
  assert.equal(findCorrection('teh.com', {addressField:true}), null);
  assert.equal(findCorrection('cmd -i'), null);
  assert.equal(findCorrection('cmd --im'), null);
  assert.equal(findCorrection('ping @teh'), null);
  assert.equal(findCorrection('tag #teh'), null);
  assert.equal(findCorrection('var_teh'), null);
  assert.equal(findCorrection('my-teh'), null);
  assert.equal(findCorrection('obj.teh'), null);

  assert.deepEqual(findCorrection('hello teh'), {
    start:6, end:9, original:'teh', replacement:'the'
  });
  assert.deepEqual(findCorrection('hello teh.', {allowTrailingDot:true}), {
    start:6, end:9, original:'teh', replacement:'the'
  });
  assert.equal(findCorrection('hello teh.', {allowTrailingDot:false}), null);
});

test('installAutocorrect replaces on Space/punctuation/Enter and reverts on immediate Backspace', () => {
  const listeners = new Map();
  class FakeEvent {
    constructor(type, props = {}) {
      this.type = type;
      this.defaultPrevented = false;
      this.isTrusted = true;
      Object.assign(this, props);
    }
    preventDefault() { this.defaultPrevented = true; }
    composedPath() { return this._path || [this.target]; }
  }
  const win = {
    Event: FakeEvent,
    InputEvent: FakeEvent,
    addEventListener(type, fn) { listeners.set(type, fn); }
  };
  installAutocorrect(win, {allowSynthetic:true});

  function makeInput({type = 'text', ariaLabel = ''} = {}) {
    const attrs = {type, 'aria-label':ariaLabel};
    const field = {
      nodeType:1,
      tagName:'INPUT',
      disabled:false,
      readOnly:false,
      value:'',
      selectionStart:0,
      selectionEnd:0,
      ownerDocument:{defaultView:win},
      getAttribute:name => attrs[name] ?? null,
      closest:() => null,
      setSelectionRange(s, e) { this.selectionStart = s; this.selectionEnd = e; },
      dispatchEvent() { return true; }
    };
    return field;
  }

  function typeChar(field, ch) {
    const ev = new FakeEvent('beforeinput', {target:field, inputType:'insertText', data:ch});
    listeners.get('beforeinput')(ev);
    if (!ev.defaultPrevented) {
      const pos = field.selectionStart;
      field.value = field.value.slice(0, pos) + ch + field.value.slice(field.selectionEnd);
      field.setSelectionRange(pos + ch.length, pos + ch.length);
    }
  }
  function pressKey(field, key) {
    const ev = new FakeEvent('keydown', {target:field, key});
    listeners.get('keydown')(ev);
    if (!ev.defaultPrevented && key === 'Backspace' && field.selectionStart > 0) {
      const pos = field.selectionStart;
      field.value = field.value.slice(0, pos - 1) + field.value.slice(pos);
      field.setSelectionRange(pos - 1, pos - 1);
    }
    return ev;
  }

  const box = makeInput();
  for (const ch of 'teh ') typeChar(box, ch);
  assert.equal(box.value, 'the ');

  // Immediate Backspace reverts "the " -> "teh" and remembers dismissal on next Space
  pressKey(box, 'Backspace');
  assert.equal(box.value, 'teh');
  typeChar(box, ' ');
  assert.equal(box.value, 'teh ');

  // Contraction + punctuation trigger
  for (const ch of 'dont!') typeChar(box, ch);
  assert.equal(box.value, "teh don't!");

  // Password input is never touched
  const pass = makeInput({type:'password'});
  for (const ch of 'teh ') typeChar(pass, ch);
  assert.equal(pass.value, 'teh ');

  // Hybrid address bar fixes search queries on Enter, but leaves domains untouched
  const addr = makeInput({type:'text', ariaLabel:'Address bar'});
  for (const ch of 'teh.com') typeChar(addr, ch);
  pressKey(addr, 'Enter');
  assert.equal(addr.value, 'teh.com');

  addr.value = '';
  addr.setSelectionRange(0, 0);
  for (const ch of 'teh weatehr') typeChar(addr, ch);
  // "teh " became "the "; add a final misspelled word and press Enter
  addr.value = 'the tommorow';
  addr.setSelectionRange(addr.value.length, addr.value.length);
  pressKey(addr, 'Enter');
  assert.equal(addr.value, 'the tomorrow');
});
