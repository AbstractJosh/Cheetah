// Splits the AI's text into bullets to speak from and the file references under them.
const REFERENCE = /[\w./\\-]+\.\w+:\d[\d\s,-]*/g;

function readAnswer(text) {
  const bullets = [];
  for (const line of text.split('\n').map((part) => part.trim())) {
    if (/^-(\s|$)/.test(line)) bullets.push(line.slice(1).trim());
    else if (line && bullets.length) bullets[bullets.length - 1] += ` ${line}`;
    else if (line) bullets.push(line);
  }
  const last = (bullets.at(-1) ?? '').replaceAll('`', '');
  const found = last.match(REFERENCE) ?? [];
  const rest = last.replace(REFERENCE, '').replace(/^(relevant |file )?references?:?/i, '');
  const references = found.length && !/\w/.test(rest) ? found.map((item) => item.replace(/[\s,]+$/, '')) : [];
  if (references.length) bullets.pop();
  return { bullets: bullets.filter(Boolean), references };
}

if (typeof module !== 'undefined') module.exports = { readAnswer };
