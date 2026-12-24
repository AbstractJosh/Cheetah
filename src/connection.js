const { createAnswerer } = require('./answerer');
const { loadProject } = require('./project');

const SIGN_IN_REJECTED = 'subscription_sharing_invalid_user';

// The AI, plan and project folder the user has chosen right now. Every question looks them up again,
// so a change takes effect at once and nothing is ever sent to a choice the user has left.
function createConnection({ config, chatgpt, fetch, load = loadProject, create = createAnswerer, onProjectChange = () => {} }) {
  let project = { loading: false, problem: null, content: null }; // content: { text, included, omitted }
  let builtFor = [];
  let building = null;

  async function openProject(dir) {
    const mine = { loading: true, problem: null, content: null };
    project = mine;
    onProjectChange();
    try {
      mine.content = await load(dir);
    } catch (error) {
      mine.problem = error.message;
    }
    mine.loading = false;
    if (project === mine) onProjectChange(); // otherwise another folder was picked meanwhile
  }

  function missing() {
    if (config.get().provider === 'claude') return config.getSecret('claudeKey') ? null : 'Add your Claude key first';
    return chatgpt().signedIn() ? null : 'Sign in with ChatGPT first';
  }

  function current() {
    const problem = missing() ?? project.problem ?? (project.loading ? 'Still reading your project folder' : null)
      ?? (project.content ? null : 'Choose your project folder first');
    if (problem) throw new Error(problem);

    const { provider, fast } = config.get();
    const projectText = project.content.text;
    const wanted = provider === 'claude' ? [provider, projectText, config.getSecret('claudeKey')] : [provider, projectText, fast];
    if (!building || wanted.some((value, i) => value !== builtFor[i])) {
      builtFor = wanted;
      const attempt = build({ provider, projectText, fetch }, fast);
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

  return {
    openProject,
    project: () => project,
    ready: () => missing() === null,

    async warm() {
      const attempt = async () => (await current()).warm();
      try {
        await attempt();
      } catch (error) {
        if (!(await renewed(error))) throw error;
        await attempt();
      }
    },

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
