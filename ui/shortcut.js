// Keyboard shortcuts, written the way Electron wants them: Control+Shift+Space
// Every key Electron can listen for except Esc, by key code, because Windows registers shortcuts by it.
const KEYS = {
  8: 'Backspace', 9: 'Tab', 13: 'Enter', 20: 'Capslock', 32: 'Space', 33: 'PageUp', 34: 'PageDown', 35: 'End', 36: 'Home',
  37: 'Left', 38: 'Up', 39: 'Right', 40: 'Down', 45: 'Insert', 46: 'Delete',
  106: 'nummult', 107: 'numadd', 109: 'numsub', 110: 'numdec', 111: 'numdiv', 144: 'Numlock', 145: 'Scrolllock',
  173: 'VolumeMute', 174: 'VolumeDown', 175: 'VolumeUp', 176: 'MediaNextTrack', 177: 'MediaPreviousTrack', 178: 'MediaStop', 179: 'MediaPlayPause',
  // Named after a US keyboard. Other keyboards print something else on these.
  186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'",
};
for (let i = 0; i < 26; i++) KEYS[65 + i] = String.fromCharCode(65 + i);
for (let i = 0; i < 10; i++) Object.assign(KEYS, { [48 + i]: String(i), [96 + i]: `num${i}` });
for (let i = 1; i <= 24; i++) KEYS[111 + i] = `F${i}`;
const KEY_NAMES = new Set(Object.values(KEYS));

const SHOWN = {
  Control: 'Ctrl', Super: 'Win', Capslock: 'Caps Lock', Numlock: 'Num Lock', Scrolllock: 'Scroll Lock', PageUp: 'Page Up', PageDown: 'Page Down',
  nummult: 'Num *', numadd: 'Num +', numsub: 'Num -', numdec: 'Num .', numdiv: 'Num /',
  VolumeMute: 'Mute', VolumeDown: 'Volume Down', VolumeUp: 'Volume Up', MediaNextTrack: 'Next Track', MediaPreviousTrack: 'Previous Track', MediaStop: 'Stop', MediaPlayPause: 'Play/Pause',
};

// The shortcut in a keydown event, or null while the keys make none.
function shortcutFrom(event) {
  const key = KEYS[event.keyCode];
  if (!key) return null;
  const altGr = event.getModifierState('AltGraph'); // Windows sees it as Ctrl and Alt
  return [(event.ctrlKey || altGr) && 'Control', (event.altKey || altGr) && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super', key].filter(Boolean).join('+');
}

function isShortcut(text) {
  return typeof text === 'string' && KEY_NAMES.has(text.replace(/^(Control\+)?(Alt\+)?(Shift\+)?(Super\+)?/, ''));
}

// `printed` has what this keyboard prints on the keys named after a US one.
const showKeys = (shortcut, printed = {}) => shortcut.split('+')
  .map((key) => printed[key] ?? SHOWN[key] ?? key.replace(/^num(\d)$/, 'Num $1')).join('+');

if (typeof module !== 'undefined') module.exports = { isShortcut, shortcutFrom, showKeys };
