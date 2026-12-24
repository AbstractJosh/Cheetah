# Speed

Measured on 2026-12-25 with `npm run speed`: a Ryzen 7 5700 PC, real ChatGPT sign-in, model `gpt-6-luna`,
41,000 characters of project text, and five computer-voiced questions asked twice.
Times run from the end of the question to the first complete bullet.

| Version | Answered | Median | Slowest | Waited for silence | First word | First bullet |
|---|---|---|---|---|---|---|
| Asks as soon as a sentence ends in "?" | 12 answers to 10 questions | 1600 ms | 2177 ms | 280 ms | 723 ms | 1348 ms |
| Plus a shorter heading and first bullet | 10 of 10 | 1465 ms | 2892 ms | 280 ms | 734 ms | 1136 ms |

"First word" and "First bullet" are counted from when the request is sent.

What we learned:

- Speech recognition adds nothing noticeable: it runs during the wait for silence.
- About 0.7 s is ChatGPT's own response time. It barely changes with project size: the first bullet took
  1305, 1278 and 1414 ms with 3,000, 15,000 and 47,000 tokens (five questions each).
- ChatGPT sign-in rejects prompt-cache settings, so every request reads the whole project again (about 10,500 tokens here).
- `service_tier: "priority"` is accepted. Over five questions the first bullet took 961 ms instead of 1206 ms, and the
  whole answer 1425 ms instead of 2166 ms. OpenAI's Codex pricing lists it at 2.5 times the plan usage for this model.
