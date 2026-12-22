# lineone

lineone is a tiny local writing coach that never writes for you. You write in a plain text box and the coach only asks questions about what you wrote. The program never puts model text into your draft, so the refusal is built into the program rather than requested of the model.

## Run

You need Node 22 and an Anthropic API key. There are no dependencies to install.

```
ANTHROPIC_API_KEY=... node server.js
```

Then open http://127.0.0.1:3737. The server listens on `127.0.0.1` only.

Optional environment variables:

- `PORT`: port to listen on (default `3737`).
- `LINEONE_HOME`: data folder (default `~/.lineone`).
- `LINEONE_MODEL`: model name (default `claude-sonnet-5-5`).
- `ANTHROPIC_BASE_URL`: API base URL (default `https://api.anthropic.com`).
- `LINEONE_TIMEOUT_MS`: how long to wait for the coach (default `30000`).

The server starts without a key. Only the coach needs it: you can still write, finish and save a post without one. The key is never logged.

## How a post goes

1. Say what happened, in one sentence. It becomes line 1 of your draft.
2. Say what you want a reader to remember. It stays above the draft while you write.
3. Write. "I'm stuck" asks one small question and never counts against you. "I'm done" asks a harder one, three times at most. Both quote your own words. "Finish without questions" skips the coach.
4. Write the short version from memory, or skip it.
5. Say who wrote it, save, and copy the post.

You can close the page or restart the server at any point and carry on where you were. "Set this aside" puts a draft away; the first screen offers your three latest drafts again.

## The one rule

The coach never writes for you. It never rewrites, polishes or suggests wording, and nothing it says is ever put into your draft. It only asks questions and quotes your own words back to you.

## Where data lives

Everything is plain text in `LINEONE_HOME`, which defaults to `~/.lineone`:

- `drafts/YYYY-MM-DD-<slug>.md`: one file per draft session. New drafts never overwrite old ones.
- `session.json`: which draft is open and the questions asked so far. Deleted when you save or set the draft aside.
- `ledger.md`: one row per saved session with the date, title, who wrote it, whether the first sentence came from you, how many questions were asked, and which ones you marked useful.

Your draft and the line you want remembered are sent to the Anthropic API only when you ask the coach a question or run the exit check.

## Cost

Each coach question is one API call (up to two if the first reply fails the format check). The exit check is one more API call. The model thinks briefly before it answers, and each call is capped at 4000 output tokens.

## License

MIT. See LICENSE.
