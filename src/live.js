const STOPPED = Object.assign(new Error('Speech recognition stopped. Close Cheetah and open it again'), { stopped: true });

// Speech recognised while it arrives, in a worker thread (live-worker.js), because every step of it blocks for a moment.
// Resolves with openSpeech once the model is loaded.
function openLive(worker) {
  const reads = new Map(); // request -> { resolve, reject }
  let speeches = 0;
  let requests = 0;
  let stopped = false;
  const loaded = Promise.withResolvers();

  function stop(error) {
    stopped = true;
    loaded.reject(error);
    for (const { reject } of reads.values()) reject(STOPPED);
    reads.clear();
  }

  worker.on('error', stop);
  worker.on('exit', () => stop(STOPPED));
  worker.on('message', ({ ready, request, text, error }) => {
    if (ready) {
      loaded.resolve(openSpeech);
      return;
    }
    const read = reads.get(request);
    reads.delete(request);
    if (error === undefined) read?.resolve(text);
    else read?.reject(new Error(error));
  });

  function openSpeech() {
    const speech = ++speeches;
    return {
      push: (audio) => worker.postMessage({ speech, audio }),
      read() {
        if (stopped) return Promise.reject(STOPPED);
        const request = ++requests;
        return new Promise((resolve, reject) => {
          reads.set(request, { resolve, reject });
          worker.postMessage({ speech, read: request });
        });
      },
      end: () => worker.postMessage({ speech, end: true }),
    };
  }

  return loaded.promise;
}

module.exports = { openLive };
