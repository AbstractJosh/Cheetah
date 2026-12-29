const test = require('node:test');
const assert = require('node:assert/strict');
const { isShortcut, shortcutFrom, showKeys } = require('../ui/shortcut');

const press = (keyCode, ...held) => shortcutFrom({
  keyCode, ctrlKey: held.includes('ctrl'), altKey: held.includes('alt'), shiftKey: held.includes('shift'), metaKey: held.includes('win'),
  getModifierState: (name) => name === 'AltGraph' && held.includes('altgr'),
});

test('any key makes a shortcut, alone or with others held', () => {
  assert.equal(press(32, 'ctrl'), 'Control+Space');
  assert.equal(press(75, 'win', 'shift', 'alt', 'ctrl'), 'Control+Alt+Shift+Super+K');
  assert.equal(press(75), 'K');
  assert.equal(press(49, 'shift'), 'Shift+1');
  assert.equal(press(120), 'F9');
  assert.equal(press(9, 'ctrl'), 'Control+Tab');
  assert.equal(press(13), 'Enter');
  assert.equal(press(101, 'alt'), 'Alt+num5');
  assert.equal(press(186, 'ctrl'), 'Control+;');
  assert.equal(press(179), 'MediaPlayPause');
});

test('AltGr counts as Ctrl and Alt, as it does for Windows', () => {
  assert.equal(press(81, 'altgr'), 'Control+Alt+Q');
});

test('held keys alone, Esc and unknown keys make none', () => {
  for (const code of [16, 17, 18, 91]) assert.equal(press(code, 'ctrl'), null);
  assert.equal(press(27), null);
  assert.equal(press(27, 'ctrl', 'shift'), null);
  assert.equal(press(255), null);
});

test('only what the settings can make is accepted', () => {
  for (const [code, ...held] of [[32, 'ctrl'], [75], [135, 'shift'], [186, 'alt'], [57, 'win'], [107, 'ctrl']]) assert.ok(isShortcut(press(code, ...held)));
  for (const bad of ['', 'Control', 'Control+', 'Control+k', 'Escape', 'Control+Escape', 'Shift+Control+K', 'F25', 'Control+K+L', 'constructor', null, ['Control+K']]) {
    assert.equal(isShortcut(bad), false, String(bad));
  }
});

test('shortcuts read the way they are printed on the keys', () => {
  assert.equal(showKeys('Control+Shift+Super+Space'), 'Ctrl+Shift+Win+Space');
  assert.equal(showKeys('Alt+num5'), 'Alt+Num 5');
  assert.equal(showKeys('Control+;'), 'Ctrl+;');
  assert.equal(showKeys('Control+;', { ';': 'Ş' }), 'Ctrl+Ş');
});
