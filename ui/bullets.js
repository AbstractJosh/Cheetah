// Splits the AI's text into bullets to speak from and the file references under them.
// file.js:10-20, report.pdf p. 4, slides.pptx slide 3, diagram.png
const REFERENCE = /[\w./\\-]+\.\w+(?::|,? (?:pp?\.?|pages?|slides?|lines?) ?)\d[\d\s,–-]*|[\w./\\-]+\.(?:pdf|docx?|pptx?|xlsx?|png|jpe?g|webp|gif)\b/g;

// The references in a line that holds nothing else, or an empty list.
function onlyReferences(line) {
  const bare = line.replaceAll('`', '');
  const found = bare.match(REFERENCE) ?? [];
  const rest = bare.replace(REFERENCE, '').replace(/^(relevant |file )?references?:?/i, '');
  return /\w/.test(rest) ? [] : found.map((item) => item.replace(/[\s,]+$/, ''));
}

// `asWritten` is for answers in the user's own format: every line stays a line of its own, whatever it starts with.
function readAnswer(text, asWritten = false) {
  const bullets = [];
  for (const line of text.split('\n').map((part) => (asWritten ? part.trimEnd() : part.trim()))) {
    if (asWritten) bullets.push(line);
    else if (/^-(\s|$)/.test(line)) bullets.push(line.slice(1).trim());
    else if (line && bullets.length && !onlyReferences(line).length) bullets[bullets.length - 1] += ` ${line}`;
    else if (line) bullets.push(line);
  }
  const lines = bullets.filter(Boolean);
  const references = onlyReferences(lines.at(-1) ?? '');
  if (references.length) lines.pop();
  return { bullets: lines, references };
}

if (typeof module !== 'undefined') module.exports = { readAnswer };
