# Interviews in other languages

Status: approved 2026-12-25. Items marked **(call)** are Claude's choices, not requests from the owner.

**Why:** Cheetah only understands spoken English. The owner wants it to work for interviews in other European
languages and in Turkish.

**What:** the user picks the language of the interview before it starts. Cheetah understands that language and answers
in it.

## Goals
- 26 languages: English, Turkish, Bulgarian, Croatian, Czech, Danish, Dutch, Estonian, Finnish, French, German, Greek,
  Hungarian, Italian, Latvian, Lithuanian, Maltese, Polish, Portuguese, Romanian, Russian, Slovak, Slovenian, Spanish,
  Swedish, Ukrainian.
- Speech is still recognised on the PC, for free.
- Nothing changes for people who stay with English: same model, same speed, same installer size.

## Non-goals
- Translating Cheetah's own buttons and messages **(call)**.
- Languages outside the list, and noticing the language by itself **(call)**.

## Anti-goals
- A big download nobody asked for.
- Starting a call in a language that is not ready.

## Approaches
- **Parakeet v3, plus Nemotron 3.5 for Turkish (chosen by the owner).** Every language gets its better model, but there
  is a second way of recognising speech to build.
- Parakeet v3 only: simplest, but it does not know Turkish and turns it into nonsense (tried).
- Nemotron 3.5 for everything: one model, but by NVIDIA's figures it gets 8.8% of English words wrong instead of 4.9%,
  and it does not cover Greek, Latvian, Lithuanian, Maltese or Slovenian.

## Which model

| Language | Model | Arrives | Memory in use |
|---|---|---|---|
| English | Parakeet 110M, as today **(call)** | In the installer | 0.26 GB |
| Turkish | Nemotron 3.5, 560 ms version | 682 MB download | 0.9 GB |
| The other 24 | Parakeet v3 | 672 MB download, once for all of them | 0.9 GB |

Both downloads are free to use, also commercially: CC BY 4.0 (Parakeet v3) and OpenMDW 1.1 (Nemotron 3.5).

## What the user sees

At the top of "During the call" in the settings:

    During the call
    Language of the interview             [ Turkish  v ]
    Turkish needs a 682 MB download, once     Download

- English is chosen until the user changes it. The choice is remembered.
- Nothing downloads until the user presses **Download**. It then shows a percentage and **Cancel**.
- **Start listening** stays off until the language is ready, and the line next to it says why.
- The language cannot be changed during a call **(call)**.

## Rules
- The question heading and the answer are in the chosen language **(call)**. If **Answer format** asks for another
  language, that wins. File names, code and references are never translated.
- For every language but English, the AI is told that the transcript may contain misheard words, above all technical
  names, and to read them in the light of the project **(call)**.
- With English chosen, the instructions to the AI stay exactly as they are, because their speed and question detection
  were measured.
- Downloads come from Hugging Face, from one fixed version, and are checked against a known SHA-256 before use. The
  archives on GitHub are smaller (about 480 MB) but their files get replaced, which would break the check in copies
  already installed **(call)**.
- Models are kept in `%APPDATA%\Cheetah\models`, so updating Cheetah does not download them again.
- A failed, cancelled or interrupted download leaves nothing half-finished that could be used. The settings say what went
  wrong and offer **Try again**. It starts over instead of continuing **(call)**.

## Measured on the owner's PC (Ryzen 7 5700)

| | Result |
|---|---|
| Parakeet v3, 4 threads | 37 ms per second of speech, so about 0.4 s for a 10-second question. 74 ms with 2 threads |
| Nemotron, everything after the person stops | 164 to 172 ms per second of speech: too slow for long questions |
| Nemotron, while the person is still talking, 4 threads | Text ready about 0.13 s after the speech ends (3 clips) |
| Nemotron, Turkish accuracy | 14% of words wrong in 21 recordings of people reading aloud (394 words) |

So Turkish has to be recognised while the person is talking. Its steps take up to about 0.1 s each and block, so they
run in a worker thread, which was tried and works.

## Known limits
- One in seven Turkish words may be wrong, mostly names and word endings. Technical English words inside Turkish speech
  were not tested. A practice call has to show whether answers are good enough.
- The only Turkish question in the test came back without its question mark. Cheetah then waits for the full pause
  before asking (about 0.2 s later), and ignores questions of one or two words. **Ctrl+Space** covers those.
- By NVIDIA's figures, Parakeet v3 gets about one word in five wrong in Greek, Latvian, Lithuanian, Maltese and
  Slovenian, against one in twenty in German, French or Spanish.

## Order
1. The language choice, the download and the 24 Parakeet languages.
2. Turkish.

## Checks
- Tests: each language leads to the right model; a wrong checksum, a cancelled or a failed download leaves nothing usable;
  a call cannot start without its model; Turkish text arrives in the order it was spoken; the English instructions are
  unchanged.
- Real recordings: German, French and Spanish through Parakeet v3, and Turkish through Nemotron, in the built app.
- The settings still fit the window without scrolling.
- A practice call in Turkish by the owner before release.

## Documents to update
- README: the languages, download size and memory, where the models are kept and that uninstalling leaves them there, and
  Hugging Face under "What is sent where" (it sees a download, nothing about the user or project).
- `THIRD_PARTY.md`: both models and their licences.

## Facts for the builder
- Parakeet v3: `csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8` at `1b9656b62082e659d631466eedad15e7fa75b2e0`. It
  loads exactly like today's model.
- Nemotron: `csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11` at
  `ab43d895f5985b1bbab8b6eac8607fcdc05343f3`. It uses `OnlineRecognizer`, with the stream option `language` set to `tr`.
- Each needs `encoder.int8.onnx`, `decoder.int8.onnx`, `joiner.int8.onnx` and `tokens.txt`. Hugging Face lists the SHA-256
  of the three model files; the one for `tokens.txt` has to be computed.
- Nemotron holds back the last words until more sound arrives. 740 ms of silence releases them, and the same stream can
  carry on afterwards if the person was not finished (one word came out differently in the test).

## Left to the builder
How the Turkish path fits into `createTranscriber`, how progress is reported, and the exact wording of messages.
