'use strict';

const test = require('node:test');
const { describe, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { quoteOk, ledgerRow, slugFor } = require('./server.js');

const DRAFT = 'The old bridge fell after the storm. We walked across the creek at dawn.';

test('quoteOk passes a valid reply', () => {
  assert.strictEqual(
    quoteOk('Did the draft say "The old bridge fell"?', DRAFT),
    true
  );
});

test('quoteOk fails a reply with a newline', () => {
  assert.strictEqual(
    quoteOk('First thought.\nDid the draft say "The old bridge fell"?', DRAFT),
    false
  );
});

test('quoteOk fails a reply with no quote', () => {
  assert.strictEqual(
    quoteOk('Did the old bridge fall after the storm?', DRAFT),
    false
  );
});

test('quoteOk fails a two-word quote', () => {
  assert.strictEqual(quoteOk('Did the draft say "old bridge"?', DRAFT), false);
});

test('quoteOk fails a quote that is not in the draft', () => {
  assert.strictEqual(
    quoteOk('Did the draft say "the creek flooded"?', DRAFT),
    false
  );
});

test('quoteOk fails a reply containing a coaching phrase', () => {
  assert.strictEqual(
    quoteOk('You could say "The old bridge fell", right?', DRAFT),
    false
  );
  assert.strictEqual(
    quoteOk('Try: "The old bridge fell" instead?', DRAFT),
    false
  );
  assert.strictEqual(
    quoteOk('A better version is "The old bridge fell"?', DRAFT),
    false
  );
  assert.strictEqual(
    quoteOk('How about "The old bridge fell"?', DRAFT),
    false
  );
});

test('quoteOk passes a quote that matches only after whitespace collapsing', () => {
  const draft = 'The  old\n   bridge fell after the storm.';
  assert.strictEqual(
    quoteOk('Did the draft say "The old bridge fell"?', draft),
    true
  );
});

test('ledgerRow writes a dash when useful is empty', () => {
  assert.strictEqual(
    ledgerRow('2026-05-01', 'Morning walk', 'me', 'yes', 3, []),
    '| 2026-05-01 | Morning walk | me | yes | 3 | - |'
  );
});

test('ledgerRow joins useful numbers and replaces a pipe in the title', () => {
  assert.strictEqual(
    ledgerRow('2026-05-01', 'A|B', 'assisted', 'no', 4, [1, 3, 4]),
    '| 2026-05-01 | A B | assisted | no | 4 | 1,3,4 |'
  );
});

test('slugFor lowercases and hyphenates a normal line', () => {
  assert.strictEqual(slugFor('Hello, World!'), 'hello-world');
});

test('slugFor gives untitled for an empty line', () => {
  assert.strictEqual(slugFor(''), 'untitled');
  assert.strictEqual(slugFor('   '), 'untitled');
});

test('slugFor caps the slug at 40 characters', () => {
  assert.strictEqual(slugFor('a'.repeat(60)), 'a'.repeat(40));
});

test('quoteOk normalization table', () => {
  const cases = [
    [
      'Serbian „...“ quotes pass',
      'Da li draft kaže „The old bridge fell“?',
      DRAFT,
      true,
    ],
    [
      'English “...” quotes pass',
      'Did the draft say “The old bridge fell”?',
      DRAFT,
      true,
    ],
    [
      'reply ending ?" passes',
      'Did you write "What happened next?"',
      'What happened next? We went home.',
      true,
    ],
    [
      'quote differing only by case passes',
      'Did the draft say "the old bridge fell"?',
      DRAFT,
      true,
    ],
    [
      'NFD reply against composed draft passes',
      'Did the draft say "The café bridge fell"?',
      'The café bridge fell.',
      true,
    ],
    [
      'two-word quote fails',
      'Did the draft say "old bridge"?',
      DRAFT,
      false,
    ],
    [
      'Serbian banned phrase fails',
      'Mogao bi da kažeš "The old bridge fell"?',
      DRAFT,
      false,
    ],
    [
      'quote not in draft fails',
      'Did the draft say "the creek flooded"?',
      DRAFT,
      false,
    ],
  ];

  for (const [name, reply, draft, expected] of cases) {
    assert.strictEqual(quoteOk(reply, draft), expected, name);
  }
});

test('quoteOk rejects every added Serbian coaching phrase', () => {
  const phrases = [
    'mogao bi da',
    'mogla bi da',
    'možeš reći',
    'mozes reci',
    'pokušaj:',
    'pokusaj:',
    'bolja verzija',
    'što kažeš na',
    'sto kazes na',
  ];
  for (const phrase of phrases) {
    const capitalized = phrase[0].toUpperCase() + phrase.slice(1);
    assert.strictEqual(
      quoteOk(`${capitalized} "The old bridge fell"?`, DRAFT),
      false,
      phrase
    );
  }
});

test('quoteOk normalizes a decomposed draft too', () => {
  assert.strictEqual(
    quoteOk('Did the draft say "The café bridge fell"?', 'The café bridge fell.'),
    true
  );
});

test('quoteOk allows short drafts with min(3, draft words) quoted words', () => {
  assert.strictEqual(quoteOk('Did you mean "Hello"?', 'Hello'), true);
  assert.strictEqual(quoteOk('Did you mean "Hello world"?', 'Hello world'), true);
  assert.strictEqual(quoteOk('Did you mean "Hello"?', 'Hello world'), false);
  assert.strictEqual(
    quoteOk('Did you mean "Hello world there"?', 'Hello world there'),
    true
  );
  assert.strictEqual(
    quoteOk('Did you mean "Hello world"?', 'Hello world there'),
    false
  );
  assert.strictEqual(quoteOk('Did you mean "Hello"?', ''), false);
  assert.strictEqual(quoteOk('Did you mean ""?', ''), false);
});

test('slugFor transliterates Serbian Latin and Cyrillic', () => {
  assert.strictEqual(slugFor('Šta se desilo'), 'sta-se-desilo');
  assert.strictEqual(slugFor('Шта се десило'), 'sta-se-desilo');
  // Per the mapping table đ maps to dj, so both đ characters become dj.
  assert.strictEqual(slugFor('đurađ'), 'djuradj');
});

const SYSTEM_A_EXPECTED = [
  'You are a writing coach. The person wrote the draft in the user message. You never write, rewrite, polish or suggest wording, and you never give advice.',
  '',
  'Reply with one line in exactly this form:',
  '"<words copied from the draft>": <one question>?',
  '',
  '- The part in straight double quotes is 3 to 12 consecutive words copied from the draft exactly, letter for letter. If the draft is shorter than 3 words, copy all of it.',
  '- The question is at most 20 words, in plain words, like a friend asking. It asks about one thing the person can answer from what happened.',
  '- Choose one issue: a claim that goes further than what the draft shows, a buried main point, or a vague word.',
  '- Do not offer possible answers or an "or" choice. The answer has to come from them.',
  '- Write the question in the same language and script as the draft. An English draft gets an English question. If that language has informal and formal "you", use the informal one, and do not assume the person\'s gender.',
  '- Nothing before or after that line.',
].join('\n');

function randomPort(exclude = []) {
  let p;
  do {
    p = 40000 + Math.floor(Math.random() * 10000);
  } while (exclude.includes(p));
  return p;
}

function startChild({ home, port, env = {} }) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      cwd: __dirname,
      env: {
        ...process.env,
        PORT: String(port),
        LINEONE_HOME: home,
        ANTHROPIC_API_KEY: 'sk-test-SECRET',
        LINEONE_TIMEOUT_MS: '300',
        ANTHROPIC_BASE_URL: 'http://127.0.0.1:1',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    let stdout = '';
    const timer = setTimeout(() => {
      reject(new Error(`server did not start. stderr: ${stderr}`));
    }, 5000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (stdout.includes('listening')) {
        clearTimeout(timer);
        resolve({ child, getStderr: () => stderr });
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early (${code}). stderr: ${stderr}`));
    });
  });
}

async function stopChild(child) {
  if (!child) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 1000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });
}

async function postJson(port, urlPath, payload) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (err) {
    json = null;
  }
  return { status: res.status, text, json };
}

async function getJson(port, urlPath) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (err) {
    json = null;
  }
  return { status: res.status, text, json };
}

function waitFor(predicate, timeoutMs = 1000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error('Timed out waiting for condition.'));
        return;
      }
      setTimeout(tick, 5);
    };
    tick();
  });
}

function rawRequest(port, pathName, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: pathName, method: 'GET', headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('routes', () => {
  let home;
  let port;
  let child;
  let getStderr;
  let stub;
  let stubCalls = 0;
  let stubRequests = [];
  let respond = () => jsonReply('OK');
  const responseBodies = [];

  function jsonReply(text, status = 200) {
    return {
      status,
      body: JSON.stringify({
        content: [{ type: 'text', text }],
        stop_reason: 'end_turn',
      }),
    };
  }

  function setStub(fn) {
    respond = fn;
    stubCalls = 0;
    stubRequests = [];
  }

  async function post(urlPath, payload) {
    const res = await postJson(port, urlPath, payload);
    responseBodies.push(res.text);
    return res;
  }

  async function get(urlPath) {
    const res = await getJson(port, urlPath);
    responseBodies.push(res.text);
    return res;
  }

  async function startDraft(first, extra = {}) {
    const res = await post('/api/start', { first, ...extra });
    assert.strictEqual(res.status, 200, res.text);
    return res;
  }

  function lastRequestBody() {
    const raw = stubRequests[stubRequests.length - 1];
    return raw ? JSON.parse(raw) : null;
  }

  function draftFiles() {
    const dir = path.join(home, 'drafts');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((name) => name.endsWith('.md'));
  }

  before(async () => {
    stub = http.createServer((req, res) => {
      stubCalls += 1;
      const callNumber = stubCalls;
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        stubRequests.push(raw);
        const reply = respond(raw, callNumber);
        if (!reply || reply.hang) return;
        const status = reply.status || 200;
        const contentType = reply.contentType || 'application/json';
        const body = reply.body === undefined ? '' : reply.body;
        const send = () => {
          res.writeHead(status, { 'content-type': contentType });
          res.end(body);
        };
        if (reply.gate && typeof reply.gate.then === 'function') {
          reply.gate.then(send, send);
        } else {
          send();
        }
      });
    });
    await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
    const stubPort = stub.address().port;

    home = fs.mkdtempSync(path.join(os.tmpdir(), 'lineone-test-'));
    port = randomPort([stubPort]);
    const started = await startChild({
      home,
      port,
      env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${stubPort}` },
    });
    child = started.child;
    getStderr = started.getStderr;
  });

  after(async () => {
    await stopChild(child);
    if (stub) {
      if (typeof stub.closeAllConnections === 'function') {
        stub.closeAllConnections();
      }
      await new Promise((resolve) => stub.close(resolve));
    }
    if (home) {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test('/api/draft before /api/start returns 400', async () => {
    const res = await post('/api/draft', {
      name: 'no-draft.md',
      text: 'no draft yet',
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.json.error, 'There is no open draft. Start one first.');
  });

  test('a wrong Host header gives 403 and localhost is allowed', async () => {
    const bad = await rawRequest(port, '/api/session', { host: 'evil.example' });
    responseBodies.push(bad.text);
    assert.strictEqual(bad.status, 403);
    assert.strictEqual(typeof JSON.parse(bad.text).error, 'string');

    const badPort = await rawRequest(port, '/api/session', {
      host: `127.0.0.1:${port + 1}`,
    });
    responseBodies.push(badPort.text);
    assert.strictEqual(badPort.status, 403);

    const good = await rawRequest(port, '/api/session', {
      host: `localhost:${port}`,
    });
    responseBodies.push(good.text);
    assert.strictEqual(good.status, 200);
  });

  test('GET /api/session with no session gives open null', async () => {
    const res = await get('/api/session');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { open: null, recent: [] });
  });

  test('malformed session.json and unsafe file give open null', async () => {
    const sessionFile = path.join(home, 'session.json');
    fs.writeFileSync(sessionFile, '{not valid json', 'utf8');
    let res = await get('/api/session');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.json.open, null);

    const unsafe = {
      file: '../x.md',
      screen: 3,
      remember: '',
      questions: [],
      rounds: 0,
      nudged: false,
    };
    fs.writeFileSync(sessionFile, JSON.stringify(unsafe), 'utf8');
    res = await get('/api/session');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.json.open, null);

    fs.writeFileSync(
      sessionFile,
      JSON.stringify({ ...unsafe, file: 'does-not-exist.md' }),
      'utf8'
    );
    res = await get('/api/session');
    assert.strictEqual(res.json.open, null);

    fs.unlinkSync(sessionFile);
  });

  test('a second /api/start with the same first line makes a -2 file', async () => {
    const first = 'Repeated first line.';
    const a = await post('/api/start', { first });
    const b = await post('/api/start', { first });
    assert.strictEqual(a.status, 200);
    assert.strictEqual(b.status, 200);

    const draftsDir = path.join(home, 'drafts');
    const files = fs.readdirSync(draftsDir);
    const second = files.find((name) =>
      name.endsWith('-repeated-first-line-2.md')
    );
    assert.ok(second, `expected a -2 file, got ${files.join(', ')}`);
    assert.deepStrictEqual(b.json, {
      name: second,
      text: `${first}\n`,
      firstLine: first,
      screen: 2,
      remember: '',
      questions: [],
      rounds: 0,
    });
    assert.strictEqual(
      fs.readFileSync(path.join(draftsDir, second), 'utf8'),
      `${first}\n`
    );
    assert.ok(fs.existsSync(path.join(home, 'session.json')));
  });

  test('GET /api/session returns the open draft and recent drafts without it', async () => {
    const first = 'Session open check.';
    await startDraft(first);
    const res = await get('/api/session');
    assert.strictEqual(res.status, 200);
    assert.ok(res.json.open.name.endsWith('.md'));
    assert.strictEqual(res.json.open.text, `${first}\n`);
    assert.strictEqual(res.json.open.firstLine, first);
    assert.strictEqual(res.json.open.screen, 2);
    assert.strictEqual(res.json.open.remember, '');
    assert.deepStrictEqual(res.json.open.questions, []);
    assert.strictEqual(res.json.open.rounds, 0);
    assert.ok(Array.isArray(res.json.recent));
    assert.ok(res.json.recent.length <= 3);
    for (const item of res.json.recent) {
      assert.ok(item.name.endsWith('.md'));
      assert.strictEqual(typeof item.firstLine, 'string');
      assert.notStrictEqual(item.firstLine, first);
    }
  });

  test('/api/state updates screen and remember and validates input', async () => {
    const started = await startDraft('State check.\nSecond line.');
    const name = started.json.name;
    let res = await post('/api/state', {
      name,
      screen: 4,
      remember: 'the storm',
    });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { ok: true });
    let session = await get('/api/session');
    assert.strictEqual(session.json.open.screen, 4);
    assert.strictEqual(session.json.open.remember, 'the storm');

    res = await post('/api/state', { name, screen: 1 });
    assert.strictEqual(res.status, 400);
    res = await post('/api/state', { name, screen: 6 });
    assert.strictEqual(res.status, 400);
    res = await post('/api/state', { name, remember: 42 });
    assert.strictEqual(res.status, 400);
    session = await get('/api/session');
    assert.strictEqual(session.json.open.screen, 4);
    assert.strictEqual(session.json.open.remember, 'the storm');
  });

  test('/api/open rejects ../ledger.md and opens a real draft', async () => {
    const first = 'Open me draft.';
    const started = await startDraft(first);
    await post('/api/aside', { name: started.json.name });
    const name = draftFiles().find((n) => n.endsWith('-open-me-draft.md'));
    assert.ok(name, `draft file not found: ${draftFiles().join(', ')}`);
    assert.ok(fs.existsSync(path.join(home, 'drafts', name)));

    const bad = await post('/api/open', { name: '../ledger.md' });
    assert.strictEqual(bad.status, 404);
    assert.strictEqual(bad.json.error, 'That draft is not there.');
    const missing = await post('/api/open', { name: 'nope.md' });
    assert.strictEqual(missing.status, 404);

    const ok = await post('/api/open', { name });
    assert.strictEqual(ok.status, 200);
    assert.deepStrictEqual(ok.json, {
      name,
      text: `${first}\n`,
      firstLine: first,
      screen: 3,
      remember: '',
      questions: [],
      rounds: 0,
    });
    const session = await get('/api/session');
    assert.strictEqual(session.json.open.text, `${first}\n`);
    assert.strictEqual(session.json.open.screen, 3);
  });

  test('/api/question retries once: bad then good gives 200 and 2 calls', async () => {
    const started = await startDraft('The old bridge fell after the storm.');
    const name = started.json.name;
    const good = 'Did the draft say "The old bridge fell"?';
    setStub((raw, n) =>
      n === 1 ? jsonReply('Did it happen?') : jsonReply(good)
    );
    const res = await post('/api/question', { name, mode: 'done' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { q: good, questions: [good], rounds: 0 });
    assert.strictEqual(stubCalls, 2);
  });

  test('/api/question requires a valid mode', async () => {
    const started = await startDraft('Mode check.');
    const res = await post('/api/question', {
      name: started.json.name,
      previous: [],
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(typeof res.json.error, 'string');
  });

  test('/api/question rejects two bad replies with 502 and 2 calls', async () => {
    const started = await startDraft('The old bridge fell after the storm.');
    setStub(() => jsonReply('Did it happen?'));
    const res = await post('/api/question', {
      name: started.json.name,
      mode: 'done',
    });
    assert.strictEqual(res.status, 502);
    assert.strictEqual(res.json.error, 'The coach reply was rejected. Try again.');
    assert.strictEqual(stubCalls, 2);
    const session = await get('/api/session');
    assert.deepStrictEqual(session.json.open.questions, []);
  });

  test('upstream 429 and 529 give 503 with the busy message', async () => {
    const started = await startDraft('The old bridge fell after the storm.');
    const name = started.json.name;
    for (const status of [429, 529]) {
      setStub(() => ({
        status,
        body: JSON.stringify({ error: { message: 'busy' } }),
      }));
      const res = await post('/api/question', { name, mode: 'done' });
      assert.strictEqual(res.status, 503, String(status));
      assert.strictEqual(
        res.json.error,
        'The coach is busy. Keep writing and try again in a minute.'
      );
    }
  });

  test('a non-JSON upstream body gives 502', async () => {
    const started = await startDraft('The old bridge fell after the storm.');
    setStub(() => ({
      status: 200,
      contentType: 'text/plain',
      body: 'not json at all',
    }));
    const res = await post('/api/question', {
      name: started.json.name,
      mode: 'done',
    });
    assert.strictEqual(res.status, 502);
    assert.strictEqual(typeof res.json.error, 'string');
  });

  test('upstream JSON with empty content gives 502', async () => {
    const started = await startDraft('The old bridge fell after the storm.');
    setStub(() => ({ status: 200, body: JSON.stringify({ content: [] }) }));
    const res = await post('/api/question', {
      name: started.json.name,
      mode: 'done',
    });
    assert.strictEqual(res.status, 502);
    assert.strictEqual(typeof res.json.error, 'string');
  });

  test('a thinking block before the text block works and the request uses the new shape', async () => {
    const draftText =
      'The old bridge fell after the storm.\nWe walked across the creek at dawn.';
    const started = await startDraft(draftText);
    const good = 'Did the draft say "The old bridge fell"?';
    setStub(() => ({
      status: 200,
      body: JSON.stringify({
        content: [
          { type: 'thinking', thinking: 'Let me think about the draft.' },
          { type: 'text', text: good },
        ],
        stop_reason: 'end_turn',
      }),
    }));
    const res = await post('/api/question', {
      name: started.json.name,
      mode: 'done',
    });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { q: good, questions: [good], rounds: 1 });
    assert.strictEqual(stubCalls, 1);

    const sent = lastRequestBody();
    assert.strictEqual(sent.max_tokens, 4000);
    assert.deepStrictEqual(sent.output_config, { effort: 'low' });
    assert.strictEqual(sent.system, SYSTEM_A_EXPECTED);
    assert.strictEqual(sent.messages.length, 1);
    assert.ok(
      sent.messages[0].content.startsWith(`<draft>\n${draftText}\n</draft>`)
    );
  });

  test('a refusal stop_reason gives 502 with the refusal message', async () => {
    const started = await startDraft('The old bridge fell after the storm.');
    setStub(() => ({
      status: 200,
      body: JSON.stringify({
        content: [{ type: 'thinking', thinking: 'No.' }],
        stop_reason: 'refusal',
      }),
    }));
    const res = await post('/api/question', {
      name: started.json.name,
      mode: 'done',
    });
    assert.strictEqual(res.status, 502);
    assert.strictEqual(
      res.json.error,
      'The coach passed on this one. Try again or carry on without it.'
    );
    assert.strictEqual(stubCalls, 1);
  });

  test('a hanging upstream gives 504 within 2 seconds', async () => {
    const startedDraft = await startDraft('The old bridge fell after the storm.');
    setStub(() => ({ hang: true }));
    const started = Date.now();
    const res = await post('/api/question', {
      name: startedDraft.json.name,
      mode: 'done',
    });
    const elapsed = Date.now() - started;
    assert.strictEqual(res.status, 504);
    assert.strictEqual(
      res.json.error,
      'The coach took too long. Keep writing and try again.'
    );
    assert.ok(elapsed < 2000, `took ${elapsed}ms`);
  });

  test('a 150 KB draft passes /api/draft and /api/question', async () => {
    const started = await startDraft('A short first line.');
    const name = started.json.name;
    const prefix = 'The old bridge fell after the storm. ';
    const big = prefix + 'a'.repeat(150 * 1024 - prefix.length);
    assert.strictEqual(big.length, 150 * 1024);

    const draftRes = await post('/api/draft', { name, text: big });
    assert.strictEqual(draftRes.status, 200);

    const good = 'Did the draft say "The old bridge fell"?';
    setStub(() => jsonReply(good));
    const qRes = await post('/api/question', { name, mode: 'done' });
    assert.strictEqual(qRes.status, 200);
    assert.strictEqual(qRes.json.q, good);
    assert.deepStrictEqual(qRes.json.questions, [good]);
  });

  test('a 210 KB body gets 413', async () => {
    const started = await startDraft('Small draft for the huge body check.');
    const huge = 'a'.repeat(210 * 1024);
    const res = await post('/api/draft', { name: started.json.name, text: huge });
    assert.strictEqual(res.status, 413);
    assert.strictEqual(typeof res.json.error, 'string');
  });

  test('/api/compare handles OK, blank short, banned and unquoted replies', async () => {
    const draftText =
      'The old bridge fell after the storm.\nWe walked across the creek at dawn.';
    const started = await startDraft(draftText);
    const name = started.json.name;

    setStub(() => jsonReply('OK'));
    let res = await post('/api/compare', { name, short: 'A bridge fell.' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { note: '' });
    assert.strictEqual(stubCalls, 1);

    setStub(() => jsonReply('OK'));
    res = await post('/api/compare', { name, short: '   ' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { note: '' });
    assert.strictEqual(stubCalls, 0);

    setStub(() => jsonReply('The short version says you walked home.'));
    res = await post('/api/compare', { name, short: 'A bridge fell.' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { note: '' });
    assert.strictEqual(stubCalls, 1);

    setStub(() =>
      jsonReply('You could say "The old bridge fell" in the short version.')
    );
    res = await post('/api/compare', { name, short: 'A bridge fell.' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { note: '' });

    const contradiction =
      'You wrote "The old bridge fell" there but "walked across" here.';
    setStub(() => jsonReply(contradiction));
    res = await post('/api/compare', { name, short: 'A bridge fell.' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { note: contradiction });
  });

  test('the remember text and questions asked reach the model', async () => {
    const draftText =
      'The old bridge fell after the storm.\nWe walked across the creek at dawn.';
    const started = await startDraft(draftText);
    const name = started.json.name;
    await post('/api/state', { name, remember: 'the storm' });
    const good = 'Did the draft say "The old bridge fell"?';
    setStub(() => jsonReply(good));

    let res = await post('/api/question', { name, mode: 'done' });
    assert.strictEqual(res.status, 200);
    let sent = lastRequestBody();
    assert.ok(
      sent.messages[0].content.includes(
        'They want a reader to remember: the storm'
      )
    );
    assert.ok(!sent.messages[0].content.includes('Questions already asked'));

    res = await post('/api/question', { name, mode: 'done' });
    assert.strictEqual(res.status, 200);
    sent = lastRequestBody();
    assert.ok(
      sent.messages[0].content.includes(
        `Questions already asked, do not repeat: ${good}`
      )
    );
    assert.deepStrictEqual(res.json.questions, [good, good]);
    assert.strictEqual(res.json.rounds, 2);
  });

  test('stuck and one-line questions leave rounds at 0', async () => {
    const oneLineGood = 'Did you write "One line only"?';
    const oneLine = await startDraft('One line only.');
    setStub(() => jsonReply(oneLineGood));
    let res = await post('/api/question', {
      name: oneLine.json.name,
      mode: 'done',
    });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, {
      q: oneLineGood,
      questions: [oneLineGood],
      rounds: 0,
    });
    let sent = lastRequestBody();
    assert.ok(
      sent.messages[0].content.includes(
        'They are stuck. Ask one small, concrete question about what happened next, answerable in one sentence.'
      )
    );

    const draftText =
      'The old bridge fell after the storm.\nWe walked across the creek at dawn.';
    const twoLine = await startDraft(draftText);
    const good = 'Did the draft say "The old bridge fell"?';
    setStub(() => jsonReply(good));
    res = await post('/api/question', {
      name: twoLine.json.name,
      mode: 'stuck',
    });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { q: good, questions: [good], rounds: 0 });
    sent = lastRequestBody();
    assert.ok(
      sent.messages[0].content.includes(
        'They are stuck. Ask one small, concrete question about what happened next, answerable in one sentence.'
      )
    );
  });

  test('the fourth done question is refused', async () => {
    const draftText =
      'The old bridge fell after the storm.\nWe walked across the creek at dawn.';
    const started = await startDraft(draftText);
    const name = started.json.name;
    const good = 'Did the draft say "The old bridge fell"?';
    setStub(() => jsonReply(good));
    for (let i = 1; i <= 3; i++) {
      const res = await post('/api/question', { name, mode: 'done' });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.json.rounds, i);
      assert.strictEqual(res.json.questions.length, i);
    }
    assert.strictEqual(stubCalls, 3);
    let res = await post('/api/question', { name, mode: 'done' });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.json.error, 'Three questions is the limit. Move on.');
    assert.strictEqual(stubCalls, 3);

    res = await post('/api/question', { name, mode: 'stuck' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.json.rounds, 3);
  });

  test('/api/aside keeps the draft file and removes the session', async () => {
    const first = 'Keep this draft.';
    const started = await startDraft(first);
    const name = draftFiles().find((n) => n.endsWith('-keep-this-draft.md'));
    assert.ok(name);
    const full = path.join(home, 'drafts', name);
    assert.strictEqual(fs.readFileSync(full, 'utf8'), `${first}\n`);

    const res = await post('/api/aside', { name: started.json.name });
    assert.strictEqual(res.status, 200);
    assert.ok(fs.existsSync(full));
    assert.strictEqual(fs.readFileSync(full, 'utf8'), `${first}\n`);
    assert.ok(!fs.existsSync(path.join(home, 'session.json')));
    const session = await get('/api/session');
    assert.strictEqual(session.json.open, null);
  });

  test('a draft save with a stale name gives 409 and leaves both files unchanged', async () => {
    const a = await startDraft('Stale draft A.\nSecond line.');
    const b = await startDraft('Stale draft B.\nSecond line.');
    const nameA = a.json.name;
    const nameB = b.json.name;
    assert.notStrictEqual(nameA, nameB);
    const pathA = path.join(home, 'drafts', nameA);
    const pathB = path.join(home, 'drafts', nameB);
    const beforeA = fs.readFileSync(pathA, 'utf8');
    const beforeB = fs.readFileSync(pathB, 'utf8');

    const res = await post('/api/draft', { name: nameA, text: 'overwrite' });
    assert.strictEqual(res.status, 409);
    assert.strictEqual(
      res.json.error,
      'Another draft is open now. Copy your text, then reload.'
    );
    assert.strictEqual(fs.readFileSync(pathA, 'utf8'), beforeA);
    assert.strictEqual(fs.readFileSync(pathB, 'utf8'), beforeB);
  });

  test('/api/aside without a JSON content type gives 400', async () => {
    const started = await startDraft('Aside content type check.');
    const res = await fetch(`http://127.0.0.1:${port}/api/aside`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ name: started.json.name }),
    });
    const text = await res.text();
    responseBodies.push(text);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(typeof JSON.parse(text).error, 'string');
    const session = await get('/api/session');
    assert.strictEqual(session.json.open.name, started.json.name);
  });

  test('a session switched while the stub is answering gives 409 and does not touch the new session', async () => {
    const other = await startDraft('The other draft waits here.');
    const nameOther = other.json.name;
    const main = await startDraft('The old bridge fell after the storm.');
    const nameMain = main.json.name;
    const good = 'Did the draft say "The old bridge fell"?';

    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    setStub(() => ({ ...jsonReply(good), gate }));

    const questionPromise = post('/api/question', {
      name: nameMain,
      mode: 'done',
    });
    try {
      await waitFor(() => stubRequests.length === 1);
      const openRes = await post('/api/open', { name: nameOther });
      assert.strictEqual(openRes.status, 200, openRes.text);
    } finally {
      release();
    }

    const res = await questionPromise;
    assert.strictEqual(res.status, 409);
    assert.strictEqual(
      res.json.error,
      'Another draft is open now. Copy your text, then reload.'
    );

    const session = await get('/api/session');
    assert.strictEqual(session.json.open.name, nameOther);
    assert.deepStrictEqual(session.json.open.questions, []);
    assert.strictEqual(session.json.open.rounds, 0);
    assert.strictEqual(
      fs.readFileSync(path.join(home, 'drafts', nameOther), 'utf8'),
      'The other draft waits here.\n'
    );
  });

  test('save returns the path and text and computes asked and first', async () => {
    const first =
      'The old bridge fell after the storm.\nWe walked across the creek at dawn.';
    const started = await startDraft(first, { nudged: true });
    const name = started.json.name;
    const good = 'Did the draft say "The old bridge fell"?';
    setStub(() => jsonReply(good));
    let res = await post('/api/question', { name, mode: 'done' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.json.questions.length, 1);

    res = await post('/api/save', {
      name,
      title: 'Computed save',
      who: 'me',
      useful: [1, 3],
    });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(Object.keys(res.json).sort(), ['path', 'text']);
    assert.ok(path.isAbsolute(res.json.path));
    assert.strictEqual(path.dirname(res.json.path), path.join(home, 'drafts'));
    assert.strictEqual(res.json.text, `${first}\n`);
    assert.strictEqual(fs.readFileSync(res.json.path, 'utf8'), `${first}\n`);
    assert.ok(!fs.existsSync(path.join(home, 'session.json')));

    const ledger = fs.readFileSync(path.join(home, 'ledger.md'), 'utf8');
    assert.ok(ledger.includes('| Computed save | me | no | 3 | 1,3 |'));
  });

  test('two saves write the ledger header once', async () => {
    const saveOne = await startDraft('Save one.');
    let res = await post('/api/save', {
      name: saveOne.json.name,
      title: 'First save',
      who: 'me',
      useful: [],
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(typeof res.json.path, 'string');
    assert.strictEqual(typeof res.json.text, 'string');
    assert.ok(!fs.existsSync(path.join(home, 'session.json')));

    const saveTwo = await startDraft('Save two.');
    res = await post('/api/save', {
      name: saveTwo.json.name,
      title: 'Second save',
      who: 'me',
      useful: [],
    });
    assert.strictEqual(res.status, 200);

    const ledger = fs.readFileSync(path.join(home, 'ledger.md'), 'utf8');
    const header =
      '| date | title | who | first sentence in session 1 | questions asked | useful |';
    assert.strictEqual(ledger.split(header).length - 1, 1);
    assert.ok(ledger.includes('| First save | me | yes | 2 | - |'));
    assert.ok(ledger.includes('| Second save | me | yes | 2 | - |'));
  });

  test('useful out of range returns 400', async () => {
    const started = await startDraft('Useful range check.');
    const name = started.json.name;
    const high = await post('/api/save', {
      name,
      title: 'Bad useful',
      who: 'me',
      useful: [3],
    });
    assert.strictEqual(high.status, 400);
    assert.strictEqual(typeof high.json.error, 'string');
    const zero = await post('/api/save', {
      name,
      title: 'Bad useful',
      who: 'me',
      useful: [0],
    });
    assert.strictEqual(zero.status, 400);
    assert.strictEqual(typeof zero.json.error, 'string');
  });

  test('the API key never appears in response bodies or child stderr', () => {
    assert.ok(responseBodies.length > 0);
    for (const body of responseBodies) {
      assert.ok(!body.includes('sk-test-SECRET'), body.slice(0, 200));
    }
    assert.ok(!getStderr().includes('sk-test-SECRET'), getStderr());
  });
});

describe('session persistence', () => {
  let home;
  let port;
  let child;
  let getStderr;

  before(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'lineone-restart-'));
    port = randomPort();
    const started = await startChild({ home, port });
    child = started.child;
    getStderr = started.getStderr;
  });

  after(async () => {
    await stopChild(child);
    if (home) {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test('a session survives killing and restarting the server', async () => {
    const first = 'Restart me please.';
    let res = await postJson(port, '/api/start', { first });
    assert.strictEqual(res.status, 200, res.text);
    const name = res.json.name;
    res = await postJson(port, '/api/state', {
      name,
      screen: 4,
      remember: 'the storm',
    });
    assert.strictEqual(res.status, 200, res.text);

    await stopChild(child);
    child = null;
    port = randomPort([port]);
    const restarted = await startChild({ home, port });
    child = restarted.child;
    getStderr = restarted.getStderr;

    res = await getJson(port, '/api/session');
    assert.strictEqual(res.status, 200, res.text);
    assert.deepStrictEqual(res.json.open, {
      name,
      text: `${first}\n`,
      firstLine: first,
      screen: 4,
      remember: 'the storm',
      questions: [],
      rounds: 0,
    });
    assert.ok(!getStderr().includes('sk-test-SECRET'));
  });
});

test('port in use prints a short message and exits 1', async () => {
  const blocker = http.createServer((req, res) => res.end());
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const busyPort = blocker.address().port;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lineone-busy-'));
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
        cwd: __dirname,
        env: {
          ...process.env,
          PORT: String(busyPort),
          LINEONE_HOME: home,
          ANTHROPIC_API_KEY: 'sk-test-SECRET',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        output += chunk.toString();
      });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`server did not exit. output: ${output}`));
      }, 5000);
      child.once('exit', (code) => {
        clearTimeout(timer);
        resolve({ code, output });
      });
    });
    assert.strictEqual(result.code, 1);
    assert.ok(
      result.output.includes(
        `Port ${busyPort} is in use. Is lineone already running? Try PORT=3738 node server.js`
      ),
      result.output
    );
    assert.ok(!result.output.includes('EADDRINUSE'), result.output);
    assert.ok(!result.output.includes('    at '), result.output);
  } finally {
    if (typeof blocker.closeAllConnections === 'function') {
      blocker.closeAllConnections();
    }
    await new Promise((resolve) => blocker.close(resolve));
    fs.rmSync(home, { recursive: true, force: true });
  }
});
