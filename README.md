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

The server starts without a key. Only the two coach actions (asking a question and the exit check) need it; without a key they return a 400 asking you to set `ANTHROPIC_API_KEY` and restart. The key is never logged.

## The one rule

The coach never writes for you. It never rewrites, polishes or suggests wording, and nothing it says is ever put into your draft. It only asks questions and quotes your own words back to you.

## Where data lives

Everything is plain markdown in `LINEONE_HOME`, which defaults to `~/.lineone`:

- `drafts/YYYY-MM-DD-<slug>.md`: one file per draft session. New drafts never overwrite old ones.
- `ledger.md`: one row per saved session with the date, title, who wrote it, whether the first sentence came from you, how many questions were asked, and which ones you marked useful.

Your draft text is sent to the Anthropic API only when you ask the coach a question or run the exit check.

## Cost

Each coach question is one API call (up to two if the first reply fails the format check). The exit check is one more API call. Calls ask for at most 300 tokens.

## License

MIT. See LICENSE.
