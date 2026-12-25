// Checks that questions get answers and other talk is ignored. Usage: `npm run questions`,
// or `npm run questions -- "a script I can read out loud"` to check an answer format.
// Sends 24 requests to each AI that is set up. Read the answers too: only their file references are checked.
const { app, net } = require('electron');
const { openAccount } = require('../src/account');
const { createAnswerer } = require('../src/answerer');
const { ownProject } = require('./own-project');

const AT_ONCE = 4;
const ANSWER = [
  ['Why did you pick SQLite?'],
  ['Walk me through the login flow.'],
  ['And what if it fails?', 'So once you approve it in the browser, the app saves the sign-in.'],
  ['How do you know when someone has finished talking?'],
  ['Tell me a bit about how the question detection works.'],
  ["I'm curious how the overlay avoids stealing the keyboard."],
  ['Okay cool, so um, what was the hardest part, like, technically?'],
  ['Does the audio ever leave the computer?', 'It listens to the call through the computer sound.'],
  ['Right. So where are the tokens stored?'],
  ['How does it cope if the project is really big?'],
  ['And why not just use the API for that', 'The answers come out of your ChatGPT plan.'],
  ['What happens if two people talk one after the other?'],
];
const SKIP = [
  ['Can everyone hear me?'],
  ['Shall we break for five?'],
  ["I'd use Postgres here."],
  ['Did you send Maria the budget sheet?', 'Hey Tom, quick one before we go on.'],
  ["No, I'll do it after lunch. Is she in today?", 'Hey Tom, did you send Maria the budget sheet?'],
  ['That makes sense, thanks.'],
  ['Could you share your screen?'],
  ['We did something similar at my last company and it went fine.'],
  ['Sorry, go ahead, you were saying?'],
  ['What time is the next interview?'],
  ['How was your weekend?'],
  ['Let me just pull up my notes.'],
];

function badReferences(answer, project) {
  const lines = new Map(project.split(/^=== /m).slice(1).map((block) => [block.split(' ===')[0], block.trimEnd().split('\n').length - 1]));
  return [...answer.matchAll(/([\w./-]+\.\w+):(\d+)(?:-(\d+))?/g)]
    .filter(([, file, from, to]) => {
      const name = [...lines.keys()].find((known) => file === known || file.endsWith(`/${known}`));
      return !name || Number(to ?? from) > lines.get(name);
    })
    .map(([reference]) => reference);
}

async function check(name, options, project) {
  const usage = [];
  const answerer = createAnswerer({
    provider: name, projectText: project, format: process.argv[2], fetch: (...args) => net.fetch(...args), onUsage: (use) => usage.push(use), ...options,
  });
  await answerer.warm();
  const waiting = [...ANSWER.map((line) => [true, ...line]), ...SKIP.map((line) => [false, ...line])];
  const results = [];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [expected, utterance, context = ''] = next;
      let answer = '';
      try {
        for await (const delta of answerer.ask({ utterance, context })) answer += delta;
      } catch (error) {
        answer = `ERROR ${error.message}`;
      }
      results.push({ expected, utterance, answer, answered: answer.startsWith('Q:') });
    }
  }));

  const list = (title, items) => console.log(`${title}: ${items.length}${items.map((item) => `\n  ${item}`).join('')}`);
  console.log(`\n##### ${name}`);
  for (const { utterance, answer, answered } of results) if (answered) console.log(`\n> ${utterance}\n${answer}`);
  console.log('');
  list('Errors', results.filter((r) => r.answer.startsWith('ERROR')).map((r) => `${r.utterance} ${r.answer}`));
  list('Missed questions', results.filter((r) => r.expected && !r.answered).map((r) => `${r.utterance} -> ${r.answer}`));
  list('Wrong pop-ups', results.filter((r) => !r.expected && r.answered).map((r) => r.utterance));
  list('References to lines that do not exist', results.flatMap((r) => badReferences(r.answer, project)));
  console.log(`Tokens read: ${usage.reduce((sum, use) => sum + use.input, 0)}, from cache: ${usage.reduce((sum, use) => sum + use.cached, 0)}`);
}

async function main() {
  await app.whenReady();
  const account = openAccount();
  const { config } = account;
  const chatgpt = account.chatgpt();
  const project = await ownProject();
  const claudeKey = config.getSecret('claudeKey');
  if (!chatgpt.signedIn() && !claudeKey) await chatgpt.signIn();
  if (chatgpt.signedIn()) await check('chatgpt', { apiKey: chatgpt.token, model: await chatgpt.model() }, project);
  if (claudeKey) await check('claude', { apiKey: claudeKey }, project);
}

main().then(() => app.exit(0), (error) => { console.error(error.message); app.exit(1); });
