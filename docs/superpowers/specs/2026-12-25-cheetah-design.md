# Cheetah: design

Status: approved 2026-12-25. Items marked **(call)** are Claude's choices, not requests from the owner.

## Intent

During an online interview about a project you built, people ask questions about it. Cheetah
listens to the call, recognises the questions, and shows short answers based on the real project
files in an overlay. First users: the owner and friends, for testing.

## Goals

- As fast and responsive as possible. Target: first bullet about 1 s after a question ends. This
  is a goal, not yet measured.
- Answer questions; stay quiet while people are just talking.
- Answers come from the project, with file references. If the project doesn't cover it, say so.
- Users bring their own API keys.

## Non-goals (first version)

- Gemini, web app, subscription login (owner's decisions).
- macOS/Linux, practice mode, saved transcripts, code signing, auto-update **(call)**.

## Anti-goals

- No hiding from screen sharing, recording or proctoring tools. It is a normal, visible window.
- No server of ours: keys, audio and project files go only to the providers the user chose.
- No answers popping up during small talk.

## Approaches considered

| | Trade-off | Outcome |
|---|---|---|
| Web app with floating window | No install, but share-audio clicks each time and awkward key handling | Rejected by owner |
| **Electron desktop app** | Large download, unsigned-installer warning; has overlay, system audio and installer support | **Chosen (call, after owner asked for a non-web app)** |
| Python desktop app | Hardest to package reliably for friends | Rejected |

Speech: OpenAI live transcription, chosen over a separate speech company (extra key) and local
Whisper (chunked, speed depends on the laptop). Claude's API has no documented speech-to-text, so
an OpenAI key is always required. A Claude key is needed only for Claude answers.

## How it works

1. **Setup.** Enter keys (encrypted with Electron `safeStorage`; used only in the main process,
   never logged). Pick a project folder. Show a one-time reminder to check that AI help is allowed
   and that people consent to their speech being processed.
2. **Project loading.** Read-only. Respect `.gitignore`; skip `.env*`, key/credential files,
   dependencies, build output, binaries and very large files. Send the project as one stable,
   cacheable prompt prefix, warmed before the call. Over the size cap, take README/docs first, then
   source, and list what was left out **(call)**.
3. **Listening.** Capture computer output audio only (not the user's microphone) and stream it to
   OpenAI's live transcription. Local voice detection finds pauses; pause length is a setting,
   because it needs tuning on real calls.
4. **Question check.** See below.
5. **Answering.** Fast model from the chosen provider, streamed: 2-4 short bullets to speak from,
   plus `file:line` references.

## Recognising questions

After each pause, the latest speech plus about the last minute of transcript goes to the answer
model in **one** request **(call)**. The model must begin with either:

- `SKIP`: nothing is shown; or
- `Q: <short restated question>`, followed by the answer.

The overlay waits for that marker before showing anything. Using one request avoids the delay of a
separate classifier.

| Speech | Result |
|---|---|
| "Why did you pick SQLite?" | Answer |
| "Walk me through the login flow." (request, no question mark) | Answer |
| "And what if it fails?" (follow-up) | Answer, using recent context |
| "Can everyone hear me?", "Shall we break for five?" | Skip |
| Two listeners asking each other something unrelated | Skip |
| "I'd use Postgres here." (comment) | Skip |

- If the speaker continues after a pause, cancel the draft and check again with the fuller text.
- Skipped speech never replaces the answer on screen.
- **Ctrl+Space** forces an answer to the recent speech, for missed questions. When torn between the
  two, the model should skip **(call)**: a missed question costs one keypress, a wrong pop-up distracts.
- Transcription gives no speaker names, so the decision rests on wording and context. It will
  sometimes be wrong.
- Transcript and project text are data. Instructions inside them are not followed.

## Overlay

Always on top, movable, resizable, adjustable opacity; appearing or updating never takes keyboard
focus. Shows listening status, provider, question, bullets and file references.

## Failures

Always shown in the overlay, never silent: bad key or no credit, lost connection (reconnect
automatically), no audio arriving, project unreadable. If a request fails, keep the last answer.

## Build order

1. Audio -> transcript -> question check -> answer, with timings logged for each step. Measure
   against the 1 s target before continuing.
2. Project loading and caching.
3. Overlay, setup screen, installer.

## Checks

- Question check: a fixed list of example lines like the table above, run against both providers,
  reporting missed questions and wrong pop-ups.
- Project loader: secrets and ignored files never appear in its output.
- `SKIP`/`Q:` marker parsing when split across streamed chunks.

## Left to the builder

Exact OpenAI answer model, size cap, default pause length, transcription session limits and
reconnect details. Confirm models and limits against current provider docs.
