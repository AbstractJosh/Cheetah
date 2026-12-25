const { createAnswerer } = require('./answerer');
const { loadProject } = require('./project');
const { studyFiles } = require('./study');

const SIGN_IN_REJECTED = 'subscription_sharing_invalid_user';

// The AI, plan and project folder the user has chosen right now. Every question looks them up again,
// so a change takes effect at once and nothing is ever sent to a choice the user has left.
function createConnection({
  config, chatgpt, fetch, cache, load = loadProject, makeNotes = studyFiles, create = createAnswerer, onProjectChange = () => {},
}) {
  const NOT_STUDIED = { reading: false, done: 0, total: 0, problem: null, unfinished: false };
  // content: { text, included, omitted, noted }. `text` ends with the AI's notes once they are ready.
  let project = { loading: false, problem: null, content: null, study: NOT_STUDIED };
  let builtFor = [];
  let building = null;

  async function openProject(dir) {
    project.skip?.abort();
    const mine = { dir, loading: true, problem: null, content: null, study: NOT_STUDIED };
    project = mine;
    onProjectChange();
    try {
      mine.loaded = await load(dir);
      mine.content = { ...mine.loaded, noted: [] };
    } catch (error) {
      mine.problem = error.message;
    }
    mine.loading = false;
    if (project !== mine) return; // another folder was picked meanwhile
    onProjectChange();
    study();
  }

  // Has the AI make notes on the files that could not be included. Free when nothing changed since last time.
  async function study() {
    const mine = project;
    if (!mine.content || mine.study.reading || missing()) return;
    const report = (change) => {
      mine.study = { ...mine.study, ...change };
      if (project === mine) onProjectChange();
    };
    mine.skip = new AbortController();
    report({ ...NOT_STUDIED, reading: true });
    try {
      const { notes, noted, omitted, problem, unfinished } = await makeNotes({
        root: mine.dir,
        omitted: mine.loaded.omitted,
        read: (parts, signal) => withRenewal(async () => (await current()).read(parts, signal)),
        cache,
        signal: mine.skip.signal,
        onProgress: (done, total) => report({ done, total }),
      });
      mine.content = { ...mine.loaded, text: mine.loaded.text + notes, noted, omitted };
      report({ reading: false, problem, unfinished });
      if (project === mine && !missing()) current().catch(() => {}); // ready before the next question
    } catch (error) {
      report({ reading: false, problem: error.message, unfinished: true });
    }
  }

  function missing() {
    if (config.get().provider === 'claude') return config.getSecret('claudeKey') ? null : 'Add your Claude key first';
    return chatgpt().signedIn() ? null : 'Sign in with ChatGPT first';
  }

  function current() {
    const problem = missing() ?? project.problem ?? (project.loading ? 'Still reading your project folder' : null)
      ?? (project.content ? null : 'Choose your project folder first');
    if (problem) throw new Error(problem);

    const { provider, fast, format, language } = config.get();
    const projectText = project.content.text;
    const wanted = [provider, projectText, format, language, provider === 'claude' ? config.getSecret('claudeKey') : fast];
    if (!building || wanted.some((value, i) => value !== builtFor[i])) {
      builtFor = wanted;
      const attempt = build({ provider, projectText, format, language, fetch }, fast);
      building = attempt;
      attempt.catch(() => { if (building === attempt) building = null; }); // try again next time
    }
    return building;
  }

  async function build(shared, fast) {
    if (shared.provider === 'claude') return create({ ...shared, apiKey: config.getSecret('claudeKey') });
    return create({ ...shared, apiKey: chatgpt().token, model: await chatgpt().model(), fast });
  }

  const renewed = async (error) => error.code === SIGN_IN_REJECTED && chatgpt().renew();
  async function withRenewal(attempt) {
    try {
      return await attempt();
    } catch (error) {
      if (!(await renewed(error))) throw error;
      return attempt();
    }
  }

  return {
    openProject,
    project: () => project,
    ready: () => missing() === null,

    study,
    skipStudy: () => project.skip?.abort(),
    warm: () => withRenewal(async () => (await current()).warm()),

    async* ask(question) {
      let started = false;
      try {
        for await (const text of (await current()).ask(question)) {
          started = true;
          yield text;
        }
        return;
      } catch (error) {
        if (started || !(await renewed(error))) throw error;
      }
      yield* (await current()).ask(question);
    },
  };
}

module.exports = { createConnection };
