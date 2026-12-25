const PROBLEM = 'The update could not be installed';

// Looks for a newer Cheetah on GitHub. Nothing is downloaded until the user agrees.
function createUpdates({ updater, inCall, onChange }) {
  // { version, percent, waiting, problem }. `percent` is null until the user agrees.
  let update = null;

  function report(change) {
    update = { ...update, ...change };
    onChange();
  }

  updater.autoDownload = false;
  updater.requestHeaders = { 'x-user-staging-id': '' }; // otherwise it sends an ID made for this PC
  updater.on('download-progress', ({ percent }) => report({ percent: Math.floor(percent) }));
  updater.on('error', () => { if (update && update.percent !== null) report({ percent: null, problem: PROBLEM }); });

  return {
    state: () => update,

    async check() {
      try {
        const found = await updater.checkForUpdates();
        if (found?.isUpdateAvailable) report({ version: found.updateInfo.version, percent: null, waiting: false, problem: null });
      } catch {
        // No connection: the next start looks again.
      }
    },

    async install() {
      if (!update || update.percent !== null) return;
      report({ percent: 0, problem: null });
      try {
        await updater.downloadUpdate(); // also checks that the file is the one that was released
      } catch {
        report({ percent: null, problem: PROBLEM });
        return;
      }
      if (inCall()) report({ waiting: true }); // the updater installs it once Cheetah closes
      else updater.quitAndInstall();
    },
  };
}

module.exports = { createUpdates };
