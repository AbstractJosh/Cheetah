<img src="assets/icon.png" alt="" width="96">

# Cheetah

Cheetah helps you answer questions about your own project during an online interview. It listens to the
call, notices when someone asks you something, and shows a short answer drawn from your project files in a
small window that stays on top.

It runs on 64-bit Windows 10 and 11 and uses your own ChatGPT plan or a Claude API key. It understands spoken **English**
right away, and **25 other languages** after a download of about 680 MB. See [Languages](#languages).

![Cheetah's first screen: a white cheetah running across a gold sun](docs/welcome.png)

![The window during a call, with a short answer and the files it came from](docs/overlay.png)

## Before you use it

- **Ask first.** Only use Cheetah where AI help is allowed, and where people agree to their speech being processed.
  It asks you to confirm this before it starts.
- **Check your screen share.** Cheetah asks Windows to keep its windows out of screen shares
  while you still see them. Some apps may show them, and Windows 10 versions before 2004 may show a black box.
  For a presentation, share just the slide show window and check the preview. If people should see Cheetah, tick
  **Show Cheetah in screen shares** in the settings.
- **It can be wrong.** Answers come from an AI reading your files. Check the file references when it matters.

## Install

1. Download `Cheetah-Setup-1.2.3.exe` from the [latest release](https://github.com/AbstractJosh/Cheetah/releases/latest) and run it.
2. Windows may say "Windows protected your PC", because the installer is not signed by a paid publisher
   certificate. Choose **More info**, then **Run anyway**, but only if you got the file from someone you trust.
3. Press **Continue with ChatGPT** and approve Cheetah on OpenAI's page, or press **Use Claude** and follow the steps.
4. Choose your project folder, tick the box, and press **Start listening**.

## Languages

Choose the **Language of the interview** on the start screen before the call. Cheetah listens for that language and answers in it, unless
your **Answer format** asks for another. Its own buttons and messages stay in English.

- English is included. For any other language, press **Download** once.
- One download covers Bulgarian, Croatian, Czech, Danish, Dutch, Estonian, Finnish, French, German, Greek, Hungarian, Italian, Latvian,
  Lithuanian, Maltese, Polish, Portuguese, Romanian, Russian, Slovak, Slovenian, Spanish, Swedish and Ukrainian. Turkish has its own.
- **Turkish** is less exact: in our test about one word in seven was wrong, mostly names and word endings. Try a practice call before you
  rely on it. Of the others, Greek, Latvian, Lithuanian, Maltese and Slovenian are the weakest.
- Very short questions are missed more often than in English. Press **Ctrl+Space** for those.
- During a call these languages use about 0.9 GB of memory, English about 0.3 GB.
- Delete a download under **On this PC** in the settings. Uninstalling Cheetah leaves the downloads in `%APPDATA%\Cheetah\models`.

## Updates

When Cheetah starts, it looks on GitHub for a newer version and asks before installing it. **Not now** asks again next time.
**Don't ask again** stops looking until you tick **Look for updates when Cheetah starts** in the settings. An update never closes Cheetah
during a call. Versions 1.1.0 and older cannot do this, so install the next one by hand.

## During the call

- Cheetah hears what comes out of your computer: the other people, not your own microphone.
- Questions and requests get an answer. Small talk, comments and people talking to each other are ignored.
- If it misses a question, press **Ctrl+Space**.
- To keep an answer while new ones come in, press **Ctrl+Shift+Space** or click **Pop out**. It opens in its own window at the edge of the
  overlay and moves along with it until you drag it away. It never changes to another answer. Close it with its **X**.
- Both shortcuts can be changed in the settings, also during a call. Any key works, alone or with Ctrl, Alt, Shift or the Windows key. **Esc**
  cancels. During a call the keys you choose stop working in other apps, so a single letter is rarely a good choice.
- A dragged pop-out snaps to the overlay and to other pop-outs. Touching the overlay again docks it again. Set how close it must be, or turn
  snapping off, with **Pop-out snap sensitivity** in the settings.
- The three spots at the top left fill with the loudness of the call. If they stay dark while people talk,
  the call is playing through a different device than your default Windows output.
- Answers are short bullets. If you want something else, such as a numbered list or a script to read out loud, say so under
  **Answer format** on the start screen.
- If it answers too early or too late, change **Wait after someone stops talking** in the settings.

## Big files, documents and pictures

Small text files go to the AI in full with every question, up to 250,000 characters in total. When you open a folder, the AI also reads
what does not fit there, once, and writes a cheat sheet for itself: big text files, PDFs, Word, PowerPoint, Excel and pictures.

- You can start a call while it reads, or press **Skip**. The notes are used as soon as they are ready.
- Notes stay on your PC (`%APPDATA%\Cheetah\notes.json`), so a file is only read again when it changes. Delete them under **On this PC**
  in the settings, all at once or file by file. The open folder keeps using its notes until you close Cheetah, and makes new ones next time.
- It reads at most 40 pieces per folder. A piece is one document, one picture, or about 200,000 characters of text. Text files over
  2 MB are sampled in four places instead of read whole.
- Video, audio and zip files are only known to it by name. With a Claude key, so are Word, PowerPoint and Excel files.

## What is sent where

| What | Where it goes |
|---|---|
| Call audio | Nowhere. Speech becomes text on your PC and the audio is not saved |
| Text of what was said (the last remark plus about a minute before it) | OpenAI, or Anthropic if you use a Claude key |
| Text of your small project files, the AI's notes on the others, and your answer format | The same, after nearly every pause in the conversation |
| Big text files, documents and pictures in your project | The same, once, when you open the folder and again when they change |
| Your sign-in or Claude key | Stored encrypted on your PC, sent only to OpenAI or Anthropic |

When it starts, Cheetah also asks GitHub for the newest version number, unless you turned updates off. When you press **Download** for a
language, it gets the speech model from [Hugging Face](https://huggingface.co). Neither request says anything about you or your project.

Cheetah has no server and collects nothing. It never changes your project files.

It skips files whose names suggest secrets (`.env`, keys, credentials, passwords and anything starting with a dot),
whatever the `.gitignore` files inside the folder you choose list, dependencies and build output. Well-known kinds of access keys inside
other text files are blanked out. It cannot recognise every secret, and it cannot blank anything out of documents or pictures, so do not
point it at a folder that has passwords in ordinary files.

## Your ChatGPT plan

- OpenAI lists Go, Plus, Pro and Business plans for use in other apps. On Business, an admin has to allow it.
  We have not confirmed whether Free works.
- Nearly every pause in the conversation uses one request, and each request reads your whole project (up to 250,000
  characters, plus up to 60,000 of notes). A smaller folder uses less of your plan. Making notes on 1 MB of text costs roughly as much
  as four questions about a full-size project. Check
  [your usage](https://chatgpt.com/settings/usage) after a practice call, before you rely on it.
- **Faster answers** is quicker but uses about 2.5 times as much of your plan.

## Your Claude plan

Anthropic [does not let other apps](https://code.claude.com/docs/en/legal-and-compliance) sign in with a Claude account or use
its plan limits, so Cheetah needs an API key. **Use Claude** in the app walks you through it.

- **Max, Ultra and Team** plans include
  [monthly API credits](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers), from the eighth day of the
  plan. Link a Console organization once, and a key from that organization spends them. When they run out, Cheetah stops
  answering unless you have bought more.
- **Free and Pro** plans include none. The key still works, but Anthropic bills what you use.

## Speed

In our test the first full bullet appeared about 1.5 seconds after a question ended. See [docs/speed.md](docs/speed.md).

## Run it from source

You need [Node.js](https://nodejs.org) 24.

```
npm install
npm run model      # downloads the speech model, 103 MB
npm start
```

`npm test` runs the tests. `npm run speed` and `npm run questions` measure speed and question detection, and use some of your plan.

`npm run dist` builds the installer. A release needs three files from `dist`: the installer, its `.blockmap` and `latest.yml`.
Without them, installed copies do not see the update.

## Licence

MIT, see [LICENSE](LICENSE). Cheetah includes other people's work, listed in [THIRD_PARTY.md](THIRD_PARTY.md).
