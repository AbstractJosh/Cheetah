# Cheat sheet for big and non-text files

**Why:** Cheetah sends up to 250,000 characters of small text files with every question. Everything else in the
folder (files over 200 KB, documents, pictures, whatever did not fit) was invisible to it.

**What:** when a project folder is opened, the AI reads those files once and writes notes. The notes go along with
every question, after the full text of the small files.

## Approaches
- **Full text for small files, notes for the rest (chosen).** Keeps exact code and line numbers, adds the big files.
- Notes for everything: fewer tokens per question, but code details and line references are lost.
- Look files up while answering: most exact, but adds a second request to a live answer.

## Rules
- Read: text of any size, PDF, Word, PowerPoint, Excel, PNG, JPEG, WebP, GIF. Everything else is only listed by name.
- Text up to 2 MB is read whole, in parts of about 200,000 characters with line numbers. Longer files are sampled in
  four places, without line numbers, and the notes say so.
- Limits per folder: 40 requests, 60,000 characters of notes, 20 MB per document, 5 MB per picture. Pictures under
  10 KB are taken for icons and skipped.
- The same model as for answers, with light thinking, three requests at a time.
- Notes are kept on the PC by a hash of what was sent, so an unchanged file is never read twice.
- Reading starts by itself, shows progress and can be skipped. A call can start meanwhile.
- One unreadable file does not stop the others. A lost connection or a used-up plan stops the reading, says so, and
  offers to read the rest.
- The rules about secrets still hold: excluded files stay excluded, known kinds of keys are blanked out of text before it
  is sent and out of the notes. Keys inside documents and pictures cannot be blanked before sending, and the setup
  screen says so.
- Claude keys cannot read Office files; those are listed by name.

## Left out
Audio and video (the plan sign-in does not accept them), zip files, one overall summary of the project.
