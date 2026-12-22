# lineone app: spec

A tiny local web app. A writing coach that never writes for you: you write in a plain text box, the coach only asks questions. The program never puts model text into the draft, so the refusal is built into the program, not requested of the model.

## Constraints

- Node 22, CommonJS, no dependencies (no npm install). Native `http`, `fs`, `fetch`.
- Listens on 127.0.0.1 only, port `PORT` or 3737. Request body max 200 KB, JSON only.
- Data dir: `LINEONE_HOME` or `~/.lineone`. Contains `drafts/` and `ledger.md`. Plain markdown, created on demand.
- Claude access: `ANTHROPIC_API_KEY` (env), `ANTHROPIC_BASE_URL` (default `https://api.anthropic.com`), `LINEONE_MODEL` (default `claude-sonnet-5-5`). `POST {base}/v1/messages`, headers `x-api-key`, `anthropic-version: 2023-06-01`, `content-type: application/json`, body `{model, max_tokens: 300, system, messages}`. The reply text is `content[0].text`.
- The server starts without a key. Only the two coach endpoints need it; without it they return 400 `{"error":"Set ANTHROPIC_API_KEY and restart."}`.
- Never log the key. Never read or write outside the data dir. The draft file path comes from the server, never from the client.
- English UI only in v0.

## Files

- `server.js`: server plus exports.
- `public/index.html`: the whole UI, one file, inline CSS and JS, no framework.
- `test.js`: `node --test`.
- `package.json`: scripts `start` (`node server.js`) and `test` (`node --test`), license MIT, no dependencies.
- `README.md`: what it is, `ANTHROPIC_API_KEY=... node server.js`, open http://127.0.0.1:3737, the one rule, where data lives, cost note (each coach question is one API call), license.

## server.js

`module.exports = { quoteOk, ledgerRow, slugFor }`. Only call `listen` when `require.main === module`.

`quoteOk(reply, draft) -> boolean`. True only if all hold: `reply.trim()` has no newline; it ends with `?`; it does not match (case-insensitive) `you could say`, `try:`, `better version`, `how about`; it contains at least one segment between straight double quotes `"..."` whose text, whitespace collapsed to single spaces, has at least 3 words and appears as a substring of `draft` with whitespace also collapsed.

`ledgerRow(date, title, who, first, asked, useful) -> string`: `| date | title | who | first | asked | useful |` where `useful` is a number array joined by commas with no spaces, or `-` when empty. Replace `|` and newlines in `title` with a space.

`slugFor(firstLine) -> string`: lowercase, runs of non `[a-z0-9]` become `-`, trimmed of `-`, max 40 characters, `untitled` if empty.

Routes (all JSON, errors are `{error: string}` with a 4xx/5xx status):

- `GET /` serves `public/index.html`. Nothing else is served.
- `POST /api/start {first}`: `first` non-empty string. Creates `drafts/YYYY-MM-DD-<slug>.md` (append `-2`, `-3` if it exists, never overwrite) whose content is exactly `first` plus a newline. Remembers it as the current draft in memory. Returns `{text}` (the file content).
- `POST /api/draft {text}`: overwrites the current draft file with `text`. 400 if there is no current draft.
- `POST /api/question {previous: string[]}`: reads the current draft file, asks the model (system prompt A below; user message is the draft, plus a line `Questions already asked, do not repeat: ...` when `previous` is non-empty, and the line `The draft is only one line so far. Ask what happened next.` when it has a single non-blank line). Up to 2 attempts; the first reply that passes `quoteOk` against the draft is returned as `{q}`. If neither passes: 502 `{error:"The coach reply was rejected. Try again."}`. Upstream API errors: 502 with a short message, never the key.
- `POST /api/compare {short}`: asks the model (system prompt B) with a user message `DRAFT:\n<draft>\n\nSHORT VERSION:\n<short>`. Returns `{note}`: empty string if the reply, trimmed, is `OK`, else the reply.
- `POST /api/save {title, who, useful, asked, first}`: `who` in `me|assisted|AI-written`, `first` in `yes|no`, `useful` array of integers in `1..asked`. Appends `ledgerRow(today, ...)` to `ledger.md`, creating it with this header first if missing: `| date | title | who | first sentence in session 1 | questions asked | useful |` and `| --- | --- | --- | --- | --- | --- |`. Returns `{ok:true}`. Clears the current draft.

System prompt A (verbatim):

> You are a writing coach. The person wrote the draft in the user message. You never write, rewrite, polish or suggest wording, and you never give advice. Reply with exactly one question on one line. It must quote at least three consecutive words of the draft in straight double quotes, exactly as written, and end with a question mark. Choose one issue: a claim that goes further than what the draft shows, a buried main point, or a vague word. Ask something the person can answer by checking the facts. Reply in the language of the draft. No praise, no preamble.

System prompt B (verbatim):

> You compare a draft with the short version its author wrote from memory. If the short version contradicts the draft, reply in one or two plain lines that quote the author's own words from both, exactly as written, with no correction and no suggested wording. If it does not contradict the draft, reply with exactly: OK

## public/index.html

One screen at a time, centered column, max width 680px (the draft screen up to 1000px with the coach card at the right, wrapping under the text box on narrow screens). Dark mode only. Palette: page `#1B1A18`, text `#ECE7DC`, input `#24221F`, border `#3A3731`, muted `#A39D90`, card `#2A2824`, accent `#8CCDB2` with dark text `#10201A`, quote highlight background `#5A4B1E` text `#F6E7B0`. Headings and the textareas use a serif stack (`'Source Serif 4', Georgia, serif`), the rest `Inter, system-ui, sans-serif`; no web font downloads. Text boxes: focus border becomes accent with a soft glow. Buttons at least 48px high; real `<button>`, `<label>` (visually hidden is fine) and `<textarea>`; visible focus outlines; no emoji, no score, no streak.

Screens and exact strings:

1. First. Label `Q1`. Heading starts as `What happened, in one sentence, like you'd tell a friend?`. Textarea (3 rows). Primary button `Start writing` (ignore when empty). Quiet text button `Nothing comes`, which swaps the heading to `Say it badly.` and the button text to `Still nothing`; a second click swaps the heading to `What surprised you?`; further clicks do nothing. Helper line `Bad is fine. This becomes line 1 of your draft.` Count the nudge clicks. On submit call `/api/start`.
2. Second. Shows the first line above a divider. Label `Q2`, heading `What's the one thing you'd want a reader to remember?`, textarea (2 rows), button `Open my draft`. The answer is not sent anywhere.
3. Draft. Large textarea (min height 400px) holding the server text. Autosave to `/api/draft` 600 ms after typing stops; show `Saved` top right after a success. Right card, before any question: `I'm quiet while you write. Tell me when you're done.` Button `I'm done` (after the first question it reads `Done editing`). Clicking it first flushes the save, then calls `/api/question` with the questions asked so far, and shows the card: label `Q3` (then `Q4`, `Q5`), the question with the quoted words highlighted, and the line `Edit the draft yourself. I won't suggest wording.` After the third question the next click goes to screen 4. While waiting, disable the button. An error shows in the card in plain words and re-enables the button.
4. Exit check. The draft is hidden. Heading `Write the short version of this post, 2 or 3 sentences, from memory.`, textarea (4 rows), helper `The draft is hidden on purpose.`, button `Done`. Calls `/api/compare`.
5. Close. If the compare note is non-empty, show it first as plain text. Then `Title` (input, required), `Who wrote this?` with single-select pill buttons `me`, `assisted`, `AI-written` (required), `Which questions helped?` with toggle pills `Q1`.. up to the number asked, helper `Pick none if none did.`, button `Save`. `first` is `yes` if no nudge was clicked, else `no`; `asked` counts Q1, Q2 and each coach question.
6. Saved. Heading `Saved.`, line `No score. See you next time.`, quiet button `Start another` (resets everything to screen 1).

## Not in scope

Serbian UI, accounts, a database, resuming after a page reload, a habits profile, packaging as a desktop app.

## v0.2 changes (hardening, from the review)

Server (`server.js`, `test.js`):

1. `quoteOk` normalizes before checking, for both `reply` and `draft`: Unicode NFC; the quote characters `„ “ ” ‟ « »` and the typographic `‘ ’` pairs used as quotes become a straight `"` (leave apostrophes inside words alone: only convert `„ “ ” ‟ « »`). After normalizing, strip trailing `"` characters from the reply before the `?` check, so `...?"` passes. The containment check is case-insensitive (`toLocaleLowerCase`). Everything else in `quoteOk` stays as specified. The banned phrases list also gets these (matched case-insensitive on the normalized reply): `mogao bi da`, `mogla bi da`, `možeš reći`, `mozes reci`, `pokušaj:`, `pokusaj:`, `bolja verzija`, `što kažeš na`, `sto kazes na`.
2. `slugFor` transliterates before slugging: NFD-decompose and drop combining marks (so š→s, č→c, ć→c, ž→z), map `đ`/`Đ` to `dj`, and map Serbian Cyrillic to Latin with this table: а a, б b, в v, г g, д d, ђ dj, е e, ж z, з z, и i, ј j, к k, л l, љ lj, м m, н n, њ nj, о o, п p, р r, с s, т t, ћ c, у u, ф f, х h, ц c, ч c, џ dz, ш s (upper case maps the same). So "Šta se desilo" gives `sta-se-desilo` and "Шта се десило" gives `sta-se-desilo`.
3. `callModel` times out: `AbortSignal.timeout(ms)` with `ms` from `LINEONE_TIMEOUT_MS` (default 20000). On timeout: 504 `The coach took too long. Keep writing and try again.` Upstream status 429 or 529: 503 `The coach is busy. Keep writing and try again in a minute.` Any other non-ok status: 502 as today. A non-JSON body, or JSON without `content[0].text`, stays 502. No error message, response body or log line may ever contain the API key.
4. `handleQuestion`'s user message wraps the draft: `<draft>\n<draft text>\n</draft>`, followed by the extra lines (already-asked questions, one-line note) after the closing tag. `quoteOk` still checks against the raw draft text. `handleCompare` keeps its format.

`test.js` (all in `node:test`, no dependencies): keep the 12 existing tests and add:

- `quoteOk` table: Serbian „...“ quotes pass; English “...” pass; reply ending `?"` passes; quote text differing from the draft only by case passes; decomposed (NFD) diacritics in the reply against a composed draft pass; a quote with 2 words fails; a Serbian banned phrase fails; a quote that is not in the draft fails.
- `slugFor`: the Latin and Cyrillic examples above, plus `đurađ` gives `djurad`.
- Route tests. A helper starts `node server.js` as a child process with a temp `LINEONE_HOME` (from `fs.mkdtempSync`), a free `PORT` (pick a random one in 40000-49999 and wait for the `listening` line on stdout), `ANTHROPIC_API_KEY=sk-test-SECRET`, `LINEONE_TIMEOUT_MS=300`, and `ANTHROPIC_BASE_URL` pointing at a stub `http.createServer` inside the test (listen on port 0, read the port from `server.address()`); the stub counts calls and replies according to a mode the test sets. Always kill the child and close the stub in an `after` hook. Cover: a second `/api/start` with the same first line makes a `-2` file; `/api/draft` before `/api/start` returns 400; two saves write the ledger header once; `useful` out of range returns 400; `/api/question` retry (stub bad once then good gives 200 and exactly 2 stub calls; bad twice gives 502 `The coach reply was rejected. Try again.` and exactly 2 stub calls); upstream 429 and 529 give 503 with the busy message; a non-JSON upstream body gives 502; upstream JSON with empty `content` gives 502; a hanging upstream gives 504 within 2 seconds; the string `sk-test-SECRET` never appears in any response body or in the child's stderr; a 150 KB draft passes `/api/draft` and `/api/question`; a 210 KB body gets 413; `/api/compare` with stub reply `OK` gives `{note: ""}`.

UI (`public/index.html`):

5. Keyboard: Cmd+Enter or Ctrl+Enter inside a textarea or the title input clicks that screen's primary button (Start writing, Open my draft, I'm done / Done editing, Done, Save). Each time a screen is shown, focus its main field (first box, second box, the draft box with the cursor at the end, the short-version box, the title input). While waiting for the coach, show `Thinking...` in the coach card (the button stays disabled) and replace it with the question or the error.

## v0.3 changes (these override anything above that conflicts)

Why: the only real session so far stopped after one sentence. The app could not read a real model reply, had no way past the draft screen when the coach failed, spent feedback rounds on one-line drafts, and lost everything on reload.

### Server (`server.js`, `test.js`)

1. **Model reply.** The request body is `{model, max_tokens: 4000, output_config: {effort: "low"}, system, messages}`. Current models think first, so the text is the first item of `content` with `type === "text"`, never `content[0]`. `stop_reason: "refusal"` gives 502 `The coach passed on this one. Try again or carry on without it.` No text block gives 502 as today. Default timeout becomes 30000 ms.
2. **Short lines.** `quoteOk` requires `min(3, number of words in the draft)` quoted words, so a two-word draft can still be asked about. An empty draft never passes.
3. **Session file.** The in-memory current draft is replaced by `session.json` in the data dir, read on each request, so a reload or restart loses nothing: `{file, screen, remember, questions, rounds, nudged}`. `file` is a basename inside `drafts/`; reject a session whose `file` is not a plain `*.md` basename or does not exist (treat it as no session). A malformed `session.json` counts as no session and never crashes the server. Write `session.json` and draft files atomically (temp file in the same folder, then rename).
4. **Routes** (POST unless noted; "no open draft" stays 400 `There is no open draft. Start one first.`):
   - `/api/start {first, nudged}`: as before, `nudged` boolean (default false); creates the session with `screen: 2, remember: "", questions: [], rounds: 0`. Returns the same shape as `open` below.
   - `GET /api/session` -> `{open, recent}`. `open` is null or `{text, firstLine, screen, remember, questions, rounds}`. `recent` is up to 3 newest drafts by modified time as `{name, firstLine}`, without the open one.
   - `/api/open {name}`: `name` must equal an entry of the drafts folder listing (404 `That draft is not there.` otherwise). Starts a session on it with `screen: 3`, empty questions, `rounds: 0`, `nudged: false`. Returns `open`.
   - `/api/state {screen, remember}`: both optional; `screen` an integer 2 to 5, `remember` a string. Updates the session.
   - `/api/aside`: deletes `session.json` only; the draft file stays.
   - `/api/question {mode}`: `mode` is `done` or `stuck` (400 otherwise). `previous` is gone, the server uses `questions`. The user message is the `<draft>` block, then `They want a reader to remember: <remember>` when non-empty, then the already-asked line. If `mode` is `stuck` or the draft has one non-blank line, add `They are stuck. Ask one small, concrete question about what happened next, answerable in one sentence.` and do NOT add to `rounds`; otherwise add 1 to `rounds`. An accepted question is appended to `questions` and saved. Returns `{q, questions, rounds}`. `done` with `rounds` already 3 is 400 `Three questions is the limit. Move on.`
   - `/api/compare {short}`: blank `short` returns `{note: ""}` without calling the model. A reply matching `/^ok[.!]?$/i` returns an empty note. Any other reply is returned only if it quotes at least 3 consecutive words of the draft (same normalizing as `quoteOk`) and has no banned phrase; otherwise the note is empty.
   - `/api/save {title, who, useful}`: the server computes `asked` as `2 + questions.length` and `first` as `no` when `nudged`, else `yes`. Returns `{path, text}` (absolute draft path and its text), then deletes `session.json`.
5. **Host check.** Any request whose `Host` header is not `127.0.0.1:<port>` or `localhost:<port>` gets 403 (`<port>` is the port the server listens on).
6. **Port in use.** On `EADDRINUSE` print `Port <port> is in use. Is lineone already running? Try PORT=3738 node server.js` and exit 1, no stack trace.
7. **Tests.** Update existing tests to the new contracts and add: a stub reply with a `thinking` block before the `text` block works; the request sent upstream has `max_tokens` 4000 and effort `low`; refusal gives 502; a session survives killing and restarting the server; malformed `session.json` and a session with `file: "../x.md"` give `open: null`; `/api/open` with `../ledger.md` gives 404 and with a real draft works; stuck and one-line questions leave `rounds` at 0; the fourth `done` question is refused; the `remember` text reaches the model; a compare reply without a draft quote gives an empty note; `/api/aside` keeps the draft file; save returns path and text and computes `asked` and `first`; a wrong Host gives 403.

### Page (`public/index.html`)

8. **Resume.** On load call `GET /api/session`. If `open` exists, go straight to its `screen` with text, questions and remember restored (nothing typed on screens 4 and 5 is restored). Otherwise show screen 1; when `recent` is non-empty show, under the helper line, the muted text `Or pick one up again:` and one quiet button per draft with its first line (cut at 60 characters with an ellipsis), which calls `/api/open`. Post `/api/state` whenever the screen changes to 2-5, and `remember` when leaving screen 2.
9. **The remember line stays visible.** On screen 3, above the draft box, when `remember` is non-empty: muted small text `You want a reader to remember: ` followed by the user's words.
10. **Stuck.** On screen 3 under the primary button: a quiet button `I'm stuck` (mode `stuck`). The primary button uses mode `done`. After three rounds the primary button moves to screen 4.
11. **Never a dead end.** On screen 3 a quiet button `Finish without questions` always goes to screen 4 (after flushing the draft). On screen 4 a quiet button `Skip this` goes to screen 5 without calling the model. Both work with no API key.
12. **Set aside.** Top left on screen 3, a quiet button `Set this aside` flushes the draft, calls `/api/aside` and returns to screen 1 with a fresh `recent` list.
13. **Highlight.** The quoted words are highlighted for `"..."`, `„...“`, `„...”`, `“...”` and `«...»`.
14. **After saving.** Screen 6 adds the file path as small muted text and a primary button `Copy the post`, which copies the saved text and then reads `Copied` (on failure: `Could not copy. The file is at the path above.`).
15. While any coach request is in flight, all screen 3 buttons are disabled; typing in the draft is always possible.

16. **System prompt A is replaced** by this text, verbatim, line breaks included (tested on claude-sonnet-5-5: 18 of 18 replies on six invented drafts passed `quoteOk`):

```
You are a writing coach. The person wrote the draft in the user message. You never write, rewrite, polish or suggest wording, and you never give advice.

Reply with one line in exactly this form:
"<words copied from the draft>": <one question>?

- The part in straight double quotes is 3 to 12 consecutive words copied from the draft exactly, letter for letter. If the draft is shorter than 3 words, copy all of it.
- The question is at most 20 words, in plain words, like a friend asking. It asks about one thing the person can answer from what happened.
- Choose one issue: a claim that goes further than what the draft shows, a buried main point, or a vague word.
- Do not offer possible answers or an "or" choice. The answer has to come from them.
- Write the question in the same language and script as the draft. An English draft gets an English question. If that language has informal and formal "you", use the informal one, and do not assume the person's gender.
- Nothing before or after that line.
```

### v0.3 review fixes

17. **Two tabs must not overwrite each other's draft.** The `open` object also has `name` (the draft's basename). `/api/draft`, `/api/state`, `/api/question`, `/api/compare`, `/api/save` and `/api/aside` require `name` in the body; if it is not the open session's `file`, answer 409 `Another draft is open now. Copy your text, then reload.` and write nothing. The page keeps `name` from `open` and sends it on all six. On a 409 the page keeps the text box content untouched and shows the message.
18. After the model replies, `/api/question` re-reads the session; if its `file` changed or it is gone, answer 409 with the same message, otherwise add the question to the fresh session, so a `state` change made meanwhile is not lost.
19. `/api/aside` reads its body with the same JSON check as the other routes.
20. Tests for 17 to 19: a draft save with a stale `name` gives 409 and leaves both files unchanged; `/api/aside` without a JSON content type gives 400; a session switched while the stub is answering gives 409 and does not touch the new session.
