# Languages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The user picks the language of the interview before it starts; Cheetah understands it and answers in it.

**Architecture:** A table maps each language to a speech model. English uses the bundled model; the others download a model once, from a fixed Hugging Face version, checked by SHA-256. Parakeet v3 loads like today's model. Turkish uses Nemotron 3.5, which has to hear the speech while it arrives, so it runs in a worker thread behind the same small interface.

**Tech Stack:** As today: Electron, plain CommonJS JavaScript, `node:test`, `sherpa-onnx-node` 2.0.4. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-25-languages-design.md`

## Global Constraints

- Work on a new branch `languages`. Do not push, release or change the version number.
- With English chosen: same model, 2 threads, and the instructions to the AI stay exactly as they are.
- Nothing downloads until the user presses **Download**.
- Models live in `<userData>\models` (`%APPDATA%\Cheetah\models`). The bundled one stays where it is.
- Call audio never leaves the PC and is never written to disk or logs.
- Cheetah's own text stays in English. Messages in the settings have no full stop at the end, like the existing ones.
- Renderers use `textContent`, never `innerHTML`.
- The settings fit the window without scrolling.

## Review Focus

- German is downloaded, then the user picks French -> ready at once, no second download (Task 1).
- The user changes the language while a download runs -> each language shows its own model's state, and the download goes on (Task 1).
- Cheetah is closed or crashes halfway through a download -> the leftovers are removed and never count as ready (Task 1).
- The AI writes `Q : ...` with a space, as French does -> still an answer, not silence (Task 2).
- A Turkish speaker pauses briefly, is read early, then goes on -> one question with all the words, none twice (Task 4).

## Files

| File | Responsibility |
|---|---|
| `src/languages.js` (new) | Which languages there are, their names, and the model each one needs |
| `src/speech-models.js` (new) | Download, check and find speech models |
| `src/live.js`, `src/live-worker.js` (new) | Recognise speech while it arrives, in a worker thread |
| `src/transcriber.js` | Load the right recogniser; one interface for both kinds |
| `src/answerer.js`, `src/connection.js`, `src/marker.js` | Answer in the chosen language |
| `src/config.js`, `src/main.js`, `src/preload.js`, `ui/setup.*`, `ui/style.css` | The setting and the download button |
| `README.md`, `THIRD_PARTY.md` | What changed for users |

---

### Task 1: Languages and model downloads

**Files:** Create `src/languages.js`, `src/speech-models.js`, `test/languages.test.js`, `test/speech-models.test.js`

**Interfaces - Produces:**
- `LANGUAGES: { code, name }[]`, English first, then by name. Names come from `new Intl.DisplayNames('en', { type: 'language' })`.
- `languageName(code: string): string`
- `modelFor(code: string): Model`, where `Model` is `{ bundled: true }` or `{ name: string, url: string, files: { name: string, size: number, sha256: string }[] }`. An unknown code gets the English model.
- `createSpeechModels({ dir, fetch, onChange, modelFor? })` with
  - `state(code): { ready: boolean, megabytes: number, percent: number | null, problem: string | null }` (`percent` is null unless downloading)
  - `folder(code): string` (`MODEL_DIR` from `src/transcriber.js` for the bundled model)
  - `download(code): Promise<void>` (never rejects; does nothing if ready or already running)
  - `cancel(code): void`

**Values.** Codes for Parakeet v3: `bg hr cs da nl et fi fr de el hu it lv lt mt pl pt ro ru sk sl es sv uk`. Turkish joins in Task 4.

`https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/1b9656b62082e659d631466eedad15e7fa75b2e0/<file>`

| File | Bytes | SHA-256 |
|---|---|---|
| `encoder.int8.onnx` | 653312901 | `75746d7d8c3c386eb12e4a853f97bc821c577f2635aba078777ed3466c5dfd2f` |
| `decoder.int8.onnx` | 11845274 | `0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5` |
| `joiner.int8.onnx` | 6355277 | `cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98` |
| `tokens.txt` | 93939 | `d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d` |

**How a download works:** delete `<dir>/<name>.new`, stream each file into it while hashing, compare the hash, and only then rename the folder to `<dir>/<name>`, replacing any damaged one. Remove `.new` whenever it does not finish, and any leftover `.new` when `createSpeechModels` is called. `ready` means every file exists with the listed size. State is kept per model, not per language. Call `onChange` when the whole percentage changes, not for every piece.

- [ ] **Step 1: Write the failing tests.** For downloads use a temporary folder, a fake `fetch` that returns `new Response(bytes)`, and a tiny two-file model with real hashes.

```js
test('every language has a name and a model', () => {
  assert.equal(LANGUAGES.length, 25); // 26 with Turkish, Task 4
  assert.deepEqual(LANGUAGES[0], { code: 'en', name: 'English' });
  assert.equal(modelFor('en').bundled, true);
  assert.equal(modelFor('de'), modelFor('fr'));
  assert.equal(modelFor('nonsense'), modelFor('en'));
});
```

  In `test/speech-models.test.js`, by name and what each asserts:
  - `the bundled language is always ready`: `state('en').ready === true`, `folder('en') === MODEL_DIR`.
  - `nothing is fetched until the user asks`: after creating and calling `state('de')`, no requests; `{ ready: false, percent: null, problem: null }` and `megabytes` is the rounded sum of sizes.
  - `a finished download is ready, also for other languages that share the model`: both files have the right content, `state('fr').ready === true`, `download('fr')` makes no request, no `.new` folder is left.
  - `progress is reported in whole percents`: reported percentages only rise and never repeat.
  - `a damaged download is thrown away`: wrong bytes give `problem === 'The download was damaged'`, `ready === false`, and neither folder exists.
  - `a lost connection says so, and trying again works`: a rejected fetch or HTTP 503 gives `'The download stopped. Check your connection'`; a second `download` clears `problem` and succeeds.
  - `a full disk is explained`: a body stream failing with `code: 'ENOSPC'` gives `'Not enough space on this PC'`.
  - `cancelling leaves nothing behind and is not a problem`: `percent === null`, `problem === null`, no folders.
  - `another language shows its own state while one downloads`: with two different models, `state(other).percent === null` while the first has a number, and the first still finishes.
  - `leftovers of a closed app are removed and do not count`: a `.new` folder with complete files exists before creating; afterwards it is gone and `ready === false`.
  - `a model with a missing or shortened file is not ready`: delete or truncate a file after a download; `ready === false`, and `download` repairs it.

- [ ] **Step 2: Run them.** `node --test test/languages.test.js test/speech-models.test.js`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement both files** with the interfaces and values above.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: download speech models for other languages`

### Task 2: Answers in the chosen language

**Files:** Modify `src/answerer.js` (`instructions`, `createAnswerer`), `src/connection.js` (`current`), `src/marker.js:8`. Test `test/answerer.test.js`, `test/connection.test.js`, `test/marker.test.js`

**Interfaces:**
- Consumes: `languageName(code)`.
- Produces: `createAnswerer({ ..., language = 'en' })`; `connection` passes `config.get().language` along and rebuilds the answerer when it changes.

**Exact text**, added after the existing instructions for every language but English:

```
The call is in German. Write what follows "Q: " and the whole answer in German[, unless the format above asks for another language].
The line still starts with exactly "Q: ", and SKIP stays SKIP. Leave code, file names and references as they are.
The transcript comes from speech recognition and can contain misheard words, above all technical names. Read them in the light of the project.
```

The part in brackets appears only when the user has set an answer format.

- [ ] **Step 1: Write the failing tests**
  - answerer, for both providers: `English instructions do not change`: the system text with `language: 'en'` equals the text without `language`, and does not contain `misheard`.
  - answerer, for both providers: `another language is asked for by name`: `language: 'de'` contains `The call is in German.`; `unless the format` appears only together with a `format`.
  - connection: `a new language is used from the next question`: changing `settings.language` from `'en'` to `'de'` makes a second answerer, created with `language: 'de'`.
  - marker: `a space before the colon still counts`: `Q : la connexion\n- texte` reports the question `la connexion` and the text `- texte`.
- [ ] **Step 2: Run them.** `node --test test/answerer.test.js test/connection.test.js test/marker.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** The marker accepts `/^Q\s*:\s*(.+)$/`.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: answer in the language of the interview`

### Task 3: Choose the language in the settings

**Files:** Modify `src/config.js:4`, `src/transcriber.js` (`loadRecognizer`), `src/main.js`, `src/preload.js:3`, `ui/setup.html`, `ui/setup.js`, `ui/style.css`. Test `test/config.test.js`, `test/transcriber.test.js`

**Interfaces:**
- Consumes: everything from Task 1.
- Produces: setting `language`, `'en'` by default. `loadRecognizer(modelDir, language = 'en')`: 2 threads for English, 4 otherwise. `tidy(text: string, language: string): string` in `src/transcriber.js`: trims, and for Greek turns `;` and `\u037e` into `?`, because Greek writes its question mark that way and Cheetah looks for `?`.
- Setup state gains `languages: LANGUAGES` and `speech: speechModels.state(language)`. Actions `download-speech` and `cancel-speech` act on the chosen language.

**In `main.js`:** `CHANGEABLE.language` accepts only codes in `LANGUAGES`. Changing it during a call throws `Change the language after the call`. `start` also requires `speech.ready`. `download-speech` does not wait for the download, like `update`. `startCall` loads `speechModels.folder(language)` with that language. If loading fails, English keeps today's message and the others say `Speech recognition could not start. Close Cheetah and open it again`.

**In the settings**, first in "During the call": a row with the label `Language of the interview` and a `<select id="language">`, disabled during a call; below it a row like `#study`, hidden when the language is ready:

| State | Text | Button |
|---|---|---|
| Not downloaded | `German needs a 672 MB download, once` | `Download` |
| Downloading | `Downloading German, 43%` | `Cancel` |
| Problem (in the `problem` colour) | the problem | `Try again` |

`nextStep` gains, before the consent step: `Download German first`, or `Downloading German` while it runs.

- [ ] **Step 1: Write the failing tests**: `language` is `'en'` with no settings file and survives a restart; `tidy(' Γιατί SQLite; ', 'el') === 'Γιατί SQLite?'`; `tidy('a; b', 'de') === 'a; b'`.
- [ ] **Step 2: Run them.** `node --test test/config.test.js test/transcriber.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the setting, `loadRecognizer`, the wiring and the settings row. Style the `<select>` like the text box.
- [ ] **Step 4: Run all tests.** `npm test`. Expected: PASS.
- [ ] **Step 5: Check the window.** Load `ui/setup.html` at 840 x 531 in Electron in all four states (ready and the three above) and take a screenshot of each. `document.documentElement.scrollHeight <= innerHeight` must hold; if not, raise the height in `main.js` to the smallest that fits. The select must be reachable with the keyboard and named by its label. In the last three states **Start listening** is off, and `cheetah.run('start')` from the page's console also refuses and opens no overlay.
- [ ] **Step 6: Check real speech.** Run the German, French and Spanish `test_wavs` from the model's Hugging Face page through `loadRecognizer`, resampled to 16 kHz. Expected: readable sentences in the right language, as measured for the spec.
- [ ] **Step 7: Commit** `feat: choose the language of the interview`

### Task 4: Turkish

**Files:** Create `src/live.js`, `src/live-worker.js`, `test/live.test.js`. Modify `src/languages.js`, `src/transcriber.js`, `src/session.js:8-10`, `src/main.js`, `eval/speed.js`. Test `test/transcriber.test.js`, `test/session.test.js`, `test/languages.test.js`

**Interfaces - Produces:**
- `openSpeech(): { push(pcm: Buffer): void, read(): Promise<string>, end(): void }`, one per stretch of speech. `read` gives the text of everything pushed so far and may be called more than once; `end` frees it.
- `loadRecognizer(modelDir, language): Promise<openSpeech>` (it returned `recognize` until now).
- `atOnce(recognize: (samples: Float32Array) => Promise<string>): openSpeech` in `src/transcriber.js`, for the Parakeet models and the tests.
- `openLive(worker): Promise<openSpeech>` in `src/live.js`. `worker` is a `worker_threads.Worker` or anything with `postMessage` and the events `message`, `error`, `exit`.
- `createTranscriber({ openSpeech, onFinal, onError })` and `createSession({ openSpeech, ... })` replace `recognize`. What the transcriber does for its callers stays the same.

**Messages.** To the worker: `{ speech: number, audio: Uint8Array }`, `{ speech, read: requestNumber }`, `{ speech, end: true }`. Back: `{ ready: true }`, `{ request, text }`, `{ request, error }`. If the worker fails or stops, every open and later `read` rejects, and `openLive` rejects if it was not ready yet.

**In the worker:** one `OnlineRecognizer` (4 threads, no `modelType`), and one stream per `speech` with `setOption('language', 'tr')`. Audio: `acceptWaveform`, then `decode` while `isReady`. Read: 740 ms of zeros, `decode` while `isReady`, then `getResult(stream).text`. Never call `inputFinished`, so the same stream can go on.

**Values.** Turkish is `tr`, and its model also has `live: true`.
`https://huggingface.co/csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11/resolve/ab43d895f5985b1bbab8b6eac8607fcdc05343f3/<file>`

| File | Bytes | SHA-256 |
|---|---|---|
| `encoder.int8.onnx` | 657601403 | `012e9321373af99021415e0b0eb3ec827b4be3153be6f30d9b448fe65e896e68` |
| `decoder.int8.onnx` | 14978075 | `19f9c98fc6d0a2c33a65a43b36fdb2e914c26c0aa9764be3aebc502a1e982fb0` |
| `joiner.int8.onnx` | 9504438 | `4101c7c679a0bc30483794b27a059e34e79232aa2068d78d51231a22c8b0d7ce` |
| `tokens.txt` | 131440 | `729cc103155bafa785f9cd45746cd41cabe97eab7182fc04d594129587958f8a` |

- [ ] **Step 1: Write the failing tests**
  - languages: there are 26, and `modelFor('tr').live === true`.
  - live, with an `EventEmitter` as the worker: `reads get their own text, also when answered out of order`; `sound is sent as it arrives, before anyone reads`; `a worker that stops fails open and later reads`; `a model that does not load is reported`.
  - transcriber, with a fake `openSpeech`: `speech read early and then continued is one text`: push, `current()`, push, `commit()` uses the same speech object, and `onFinal` fires once with the text of the last read; `each stretch of speech is ended once its text is final`, also when `commit` is given `knownText`.
- [ ] **Step 2: Run them.** `node --test test/languages.test.js test/live.test.js test/transcriber.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** In the existing tests only the setup changes, from `recognize` to `openSpeech: atOnce(...)`; their assertions stay as they are.
- [ ] **Step 4: Run all tests.** `npm test`. Expected: PASS, including the one with the real English model.
- [ ] **Step 5: Check real speech.** Feed three Turkish FLEURS recordings through `createSession` in 20 ms pieces at real speed, with a fake answerer. Expected: one question each, text like in the spec's measurement, and ready within the 500 ms pause. Also run `npm run speed` and compare with `docs/speed.md`: English must not have become slower. This uses a little of the owner's ChatGPT plan, so ask first.
- [ ] **Step 6: Commit** `feat: understand Turkish`

### Task 5: Documents and the built app

**Files:** Modify `README.md`, `THIRD_PARTY.md`

- [ ] **Step 1: Update the README**
  - Line 9: the languages, and that English works at once while the others need a download of about 680 MB.
  - A short "Languages" section: where to choose; about 0.9 GB of memory during a call; models are in `%APPDATA%\Cheetah\models`, stay there after uninstalling and can be deleted by hand; Turkish gets more words wrong, so try a practice call; Greek, Latvian, Lithuanian, Maltese and Slovenian are the weakest of the others; Ctrl+Space for short questions it misses.
  - "What is sent where": pressing **Download** fetches the model from Hugging Face, which learns nothing about the user's project or calls.
- [ ] **Step 2: Update `THIRD_PARTY.md`**: Parakeet TDT 0.6B v3 (NVIDIA, CC BY 4.0) and Nemotron 3.5 ASR (NVIDIA, OpenMDW 1.1), both converted by sherpa-onnx, downloaded by the user and not part of the installer.
- [ ] **Step 3: Build and try it.** `npx electron-builder --win --dir`, then start `dist/win-unpacked/Cheetah.exe`. Press **Download** for Turkish, cancel once, download fully, start a call and play a Turkish recording through the PC's speakers. Expected: the overlay reacts and shows no problem. Repeat with German. Then choose English and start a call: no download is asked for.
- [ ] **Step 4: Run all tests** once more: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `docs: describe the new languages`
- [ ] **Step 6: Hand over.** The owner makes a practice call in Turkish before anything is released.
