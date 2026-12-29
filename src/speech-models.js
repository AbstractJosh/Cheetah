const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { setTimeout: delay } = require('node:timers/promises');
const languages = require('./languages');
const { MODEL_DIR } = require('./transcriber');

const UNFINISHED = '.new';
const REMOVE = { recursive: true, force: true, maxRetries: 5 };

function explain(error) {
  if (error.damaged) return 'The download was damaged';
  if (error.code === 'ENOSPC') return 'Not enough space on this PC';
  return 'The download stopped. Check your connection';
}

// A virus scanner that is still reading the new files blocks the move for a moment.
async function move(from, to) {
  for (let tries = 1; ; tries++) {
    try {
      return await fs.promises.rename(from, to);
    } catch (error) {
      if (tries === 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      await delay(250);
    }
  }
}

// Speech models for languages the installer does not bring. Nothing is downloaded until the user asks.
function createSpeechModels({ dir, fetch, onChange, modelFor = languages.modelFor }) {
  const downloads = new Map(); // model -> { percent, problem, controller }. `percent` is null unless it is running.

  // Left by a Cheetah that was closed halfway.
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith(UNFINISHED)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    }
  } catch {
    // Nothing downloaded yet, or in use by another program. It never counts as ready, and the next start tries again.
  }

  const home = (model) => (model.bundled ? MODEL_DIR : path.join(dir, model.name));
  const bytesOf = (model) => (model.files ?? []).reduce((sum, { size }) => sum + size, 0);
  const running = (model) => (downloads.get(model)?.percent ?? null) !== null;
  const ready = (model) => model.bundled === true || model.files.every(({ name, size }) => (
    fs.statSync(path.join(home(model), name), { throwIfNoEntry: false })?.size === size));

  function report(model, change) {
    downloads.set(model, { ...downloads.get(model), ...change });
    onChange();
  }

  async function fetchFiles(model, folder, signal) {
    const total = bytesOf(model);
    let done = 0;
    for (const { name, sha256 } of model.files) {
      const response = await fetch(`${model.url}/${name}`, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const hash = crypto.createHash('sha256');
      await pipeline(response.body, async function* (pieces) {
        for await (const piece of pieces) {
          hash.update(piece);
          done += piece.length;
          const percent = Math.min(100, Math.floor((100 * done) / total));
          if (percent > downloads.get(model).percent) report(model, { percent });
          yield piece;
        }
      }, fs.createWriteStream(path.join(folder, name)), { signal });
      if (hash.digest('hex') !== sha256) throw Object.assign(new Error(`${name} is not the expected file`), { damaged: true });
    }
  }

  return {
    folder: (code) => home(modelFor(code)),

    state(code) {
      const model = modelFor(code);
      const { percent = null, problem = null } = downloads.get(model) ?? {};
      return { ready: percent === null && ready(model), megabytes: Math.round(bytesOf(model) / 1e6), percent, problem };
    },

    async download(code) {
      const model = modelFor(code);
      if (running(model) || ready(model)) return;
      const controller = new AbortController();
      const folder = home(model) + UNFINISHED;
      report(model, { percent: 0, problem: null, controller });
      let problem = null;
      try {
        await fs.promises.rm(folder, REMOVE);
        await fs.promises.mkdir(folder, { recursive: true });
        await fetchFiles(model, folder, controller.signal);
        await fs.promises.rm(home(model), REMOVE);
        await move(folder, home(model));
      } catch (error) {
        if (!controller.signal.aborted) problem = explain(error);
        await fs.promises.rm(folder, REMOVE).catch(() => {}); // the next start tries again
      }
      report(model, { percent: null, problem });
    },

    cancel: (code) => downloads.get(modelFor(code))?.controller.abort(),

    // Every download on this PC, whole or damaged, with those of `codes` it serves.
    downloaded: (codes) => [...Map.groupBy(codes, modelFor)]
      .filter(([model]) => !model.bundled && fs.existsSync(home(model)))
      .map(([model, served]) => ({ codes: served, megabytes: Math.round(bytesOf(model) / 1e6) })),

    async remove(code) {
      const model = modelFor(code);
      if (model.bundled || running(model) || !fs.existsSync(home(model))) return;
      const folder = `${home(model)}.deleted${UNFINISHED}`;
      try {
        await fs.promises.rm(folder, REMOVE);
        await move(home(model), folder); // first, so that one in use stays whole
      } catch {
        throw new Error('Another program is using that download. Try again later');
      }
      await fs.promises.rm(folder, REMOVE).catch(() => {}); // the next start tries again
    },
  };
}

module.exports = { createSpeechModels };
