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

test('slugFor transliterates Serbian Latin and Cyrillic', () => {
  assert.strictEqual(slugFor('Šta se desilo'), 'sta-se-desilo');
  assert.strictEqual(slugFor('Шта се десило'), 'sta-se-desilo');
  // Per the mapping table đ maps to dj, so both đ characters become dj.
  assert.strictEqual(slugFor('đurađ'), 'djuradj');
});

describe('routes', () => {
  let home;
  let port;
  let child;
  let stub;
  let childStderr = '';
  let stubCalls = 0;
  let respond = () => jsonReply('OK');
  const responseBodies = [];

  function jsonReply(text, status = 200) {
    return { status, body: JSON.stringify({ content: [{ text }] }) };
  }

  function setStub(fn) {
    respond = fn;
    stubCalls = 0;
  }

  async function post(urlPath, payload) {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    responseBodies.push(text);
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (err) {
      json = null;
    }
    return { status: res.status, text, json };
  }

  async function startDraft(first) {
    const res = await post('/api/start', { first });
    assert.strictEqual(res.status, 200);
    return res;
  }

  before(async () => {
    stub = http.createServer((req, res) => {
      stubCalls += 1;
      const callNumber = stubCalls;
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const reply = respond(raw, callNumber);
        if (!reply || reply.hang) return;
        const status = reply.status || 200;
        const contentType = reply.contentType || 'application/json';
        const body = reply.body === undefined ? '' : reply.body;
        res.writeHead(status, { 'content-type': contentType });
        res.end(body);
      });
    });
    await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
    const stubPort = stub.address().port;

    home = fs.mkdtempSync(path.join(os.tmpdir(), 'lineone-test-'));
    do {
      port = 40000 + Math.floor(Math.random() * 10000);
    } while (port === stubPort);

    child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      cwd: __dirname,
      env: {
        ...process.env,
        PORT: String(port),
        LINEONE_HOME: home,
        ANTHROPIC_API_KEY: 'sk-test-SECRET',
        LINEONE_TIMEOUT_MS: '300',
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${stubPort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.stderr.on('data', (chunk) => {
      childStderr += chunk.toString();
    });

    await new Promise((resolve, reject) => {
      let stdout = '';
      const timer = setTimeout(() => {
        reject(new Error(`server did not start. stderr: ${childStderr}`));
      }, 5000);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        if (stdout.includes('listening')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`server exited early (${code}). stderr: ${childStderr}`));
      });
    });
  });

  after(async () => {
    if (child) {
      await new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolve();
          return;
        }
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
    const res = await post('/api/draft', { text: 'no draft yet' });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(typeof res.json.error, 'string');
  });

  test('a second /api/start with the same first line makes a -2 file', async () => {
    const first = 'Repeated first line.';
    const a = await post('/api/start', { first });
    const b = await post('/api/start', { first });
    assert.strictEqual(a.status, 200);
    assert.strictEqual(b.status, 200);
    assert.strictEqual(b.json.text, `${first}\n`);

    const draftsDir = path.join(home, 'drafts');
    const files = fs.readdirSync(draftsDir);
    const second = files.find((name) =>
      name.endsWith('-repeated-first-line-2.md')
    );
    assert.ok(second, `expected a -2 file, got ${files.join(', ')}`);
    assert.strictEqual(
      fs.readFileSync(path.join(draftsDir, second), 'utf8'),
      `${first}\n`
    );
  });

  test('two saves write the ledger header once', async () => {
    const base = { who: 'me', first: 'yes', asked: 2, useful: [] };
    const first = await post('/api/save', { title: 'First save', ...base });
    const second = await post('/api/save', { title: 'Second save', ...base });
    assert.strictEqual(first.status, 200);
    assert.deepStrictEqual(first.json, { ok: true });
    assert.strictEqual(second.status, 200);
    assert.deepStrictEqual(second.json, { ok: true });

    const ledger = fs.readFileSync(path.join(home, 'ledger.md'), 'utf8');
    const header =
      '| date | title | who | first sentence in session 1 | questions asked | useful |';
    assert.strictEqual(ledger.split(header).length - 1, 1);
    assert.ok(ledger.includes('| First save |'));
    assert.ok(ledger.includes('| Second save |'));
  });

  test('useful out of range returns 400', async () => {
    const base = { title: 'Bad useful', who: 'me', first: 'yes', asked: 2 };
    const high = await post('/api/save', { ...base, useful: [3] });
    assert.strictEqual(high.status, 400);
    assert.strictEqual(typeof high.json.error, 'string');
    const zero = await post('/api/save', { ...base, useful: [0] });
    assert.strictEqual(zero.status, 400);
    assert.strictEqual(typeof zero.json.error, 'string');
  });

  test('/api/question retries once: bad then good gives 200 and 2 calls', async () => {
    await startDraft('The old bridge fell after the storm.');
    const good = 'Did the draft say "The old bridge fell"?';
    setStub((raw, n) =>
      n === 1 ? jsonReply('Did it happen?') : jsonReply(good)
    );
    const res = await post('/api/question', { previous: [] });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { q: good });
    assert.strictEqual(stubCalls, 2);
  });

  test('/api/question rejects two bad replies with 502 and 2 calls', async () => {
    await startDraft('The old bridge fell after the storm.');
    setStub(() => jsonReply('Did it happen?'));
    const res = await post('/api/question', { previous: [] });
    assert.strictEqual(res.status, 502);
    assert.strictEqual(res.json.error, 'The coach reply was rejected. Try again.');
    assert.strictEqual(stubCalls, 2);
  });

  test('upstream 429 and 529 give 503 with the busy message', async () => {
    await startDraft('The old bridge fell after the storm.');
    for (const status of [429, 529]) {
      setStub(() => ({
        status,
        body: JSON.stringify({ error: { message: 'busy' } }),
      }));
      const res = await post('/api/question', { previous: [] });
      assert.strictEqual(res.status, 503, String(status));
      assert.strictEqual(
        res.json.error,
        'The coach is busy. Keep writing and try again in a minute.'
      );
    }
  });

  test('a non-JSON upstream body gives 502', async () => {
    await startDraft('The old bridge fell after the storm.');
    setStub(() => ({
      status: 200,
      contentType: 'text/plain',
      body: 'not json at all',
    }));
    const res = await post('/api/question', { previous: [] });
    assert.strictEqual(res.status, 502);
    assert.strictEqual(typeof res.json.error, 'string');
  });

  test('upstream JSON with empty content gives 502', async () => {
    await startDraft('The old bridge fell after the storm.');
    setStub(() => ({ status: 200, body: JSON.stringify({ content: [] }) }));
    const res = await post('/api/question', { previous: [] });
    assert.strictEqual(res.status, 502);
    assert.strictEqual(typeof res.json.error, 'string');
  });

  test('a hanging upstream gives 504 within 2 seconds', async () => {
    await startDraft('The old bridge fell after the storm.');
    setStub(() => ({ hang: true }));
    const started = Date.now();
    const res = await post('/api/question', { previous: [] });
    const elapsed = Date.now() - started;
    assert.strictEqual(res.status, 504);
    assert.strictEqual(
      res.json.error,
      'The coach took too long. Keep writing and try again.'
    );
    assert.ok(elapsed < 2000, `took ${elapsed}ms`);
  });

  test('a 150 KB draft passes /api/draft and /api/question', async () => {
    await startDraft('A short first line.');
    const prefix = 'The old bridge fell after the storm. ';
    const big = prefix + 'a'.repeat(150 * 1024 - prefix.length);
    assert.strictEqual(big.length, 150 * 1024);

    const draftRes = await post('/api/draft', { text: big });
    assert.strictEqual(draftRes.status, 200);

    const good = 'Did the draft say "The old bridge fell"?';
    setStub(() => jsonReply(good));
    const qRes = await post('/api/question', { previous: [] });
    assert.strictEqual(qRes.status, 200);
    assert.deepStrictEqual(qRes.json, { q: good });
  });

  test('a 210 KB body gets 413', async () => {
    const huge = 'a'.repeat(210 * 1024);
    const res = await post('/api/draft', { text: huge });
    assert.strictEqual(res.status, 413);
    assert.strictEqual(typeof res.json.error, 'string');
  });

  test('/api/compare with stub reply OK gives an empty note', async () => {
    await startDraft('The old bridge fell after the storm.');
    setStub(() => jsonReply('OK'));
    const res = await post('/api/compare', { short: 'A bridge fell.' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json, { note: '' });
  });

  test('the API key never appears in response bodies or child stderr', () => {
    assert.ok(responseBodies.length > 0);
    for (const body of responseBodies) {
      assert.ok(!body.includes('sk-test-SECRET'), body.slice(0, 200));
    }
    assert.ok(!childStderr.includes('sk-test-SECRET'), childStderr);
  });
});
