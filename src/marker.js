// The model must open with "SKIP" or "Q: <question>". Nothing is shown until that line is complete.
function createMarkerParser({ onSkip, onQuestion, onText }) {
  let head = '';
  let state = 'waiting'; // waiting | answering | skipped

  function decide(line) {
    const question = /^Q\s*:\s*(.+)$/.exec(line.trim());
    if (question) {
      state = 'answering';
      onQuestion(question[1]);
    } else {
      // Includes output that ignored the format: a wrong pop-up is worse than a missed question.
      state = 'skipped';
      onSkip();
    }
  }

  return {
    push(delta) {
      if (state === 'skipped') return;
      if (state === 'answering') {
        onText(delta);
        return;
      }
      head = (head + delta).trimStart();
      const newline = head.indexOf('\n');
      if (newline === -1) return;
      const rest = head.slice(newline + 1);
      decide(head.slice(0, newline));
      if (state === 'answering' && rest) onText(rest);
    },
    end() {
      if (state === 'waiting') decide(head);
    },
  };
}

module.exports = { createMarkerParser };
