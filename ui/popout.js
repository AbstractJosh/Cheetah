cheetah.on('answer', ({ question, ownFormat, text }) => {
  el('question').textContent = question;
  showAnswer(text, ownFormat);
});
el('close').addEventListener('click', () => window.close());
