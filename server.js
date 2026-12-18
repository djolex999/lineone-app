'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 3737;
const MAX_BODY = 200 * 1024;

const PUBLIC_HTML = path.join(__dirname, 'public', 'index.html');

const SYSTEM_A =
  'You are a writing coach. The person wrote the draft in the user message. You never write, rewrite, polish or suggest wording, and you never give advice. Reply with exactly one question on one line. It must quote at least three consecutive words of the draft in straight double quotes, exactly as written, and end with a question mark. Choose one issue: a claim that goes further than what the draft shows, a buried main point, or a vague word. Ask something the person can answer by checking the facts. Reply in the language of the draft. No praise, no preamble.';

const SYSTEM_B =
  "You compare a draft with the short version its author wrote from memory. If the short version contradicts the draft, reply in one or two plain lines that quote the author's own words from both, exactly as written, with no correction and no suggested wording. If it does not contradict the draft, reply with exactly: OK";

const LEDGER_HEADER =
  '| date | title | who | first sentence in session 1 | questions asked | useful |\n' +
  '| --- | --- | --- | --- | --- | --- |\n';

const BANNED_PHRASES = [
  'you could say',
  'try:',
  'better version',
  'how about',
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
const ALLOWED_WHO = new Set(['me', 'assisted', 'AI-written']);
const ALLOWED_FIRST = new Set(['yes', 'no']);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// --- exports ---

function collapse(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function normalizeText(text) {
  return String(text)
    .normalize('NFC')
    .replace(/[„“”‟«»]/g, '"')
    .replace(/(?<!\p{L})[‘’]|[‘’](?!\p{L})/gu, '"');
}

function quoteOk(reply, draft) {
  if (typeof reply !== 'string' || typeof draft !== 'string') return false;

  const normalizedReply = normalizeText(reply);
  const normalizedDraft = normalizeText(draft);

  const trimmed = normalizedReply.trim();
  if (trimmed === '') return false;
  if (/[\r\n]/.test(trimmed)) return false;
  if (!trimmed.replace(/"+$/, '').endsWith('?')) return false;

  const lower = trimmed.toLocaleLowerCase();
  for (const phrase of BANNED_PHRASES) {
    if (lower.includes(phrase)) return false;
  }

  const collapsedDraft = collapse(normalizedDraft).toLocaleLowerCase();
  const quoteRe = /"([^"]*)"/g;
  let match;
  while ((match = quoteRe.exec(trimmed)) !== null) {
    const quoted = collapse(match[1]);
    if (quoted === '') continue;
    if (quoted.split(' ').length < 3) continue;
    if (collapsedDraft.includes(quoted.toLocaleLowerCase())) return true;
  }
  return false;
}

function ledgerRow(date, title, who, first, asked, useful) {
  const safeTitle = String(title == null ? '' : title)
    .replace(/\|/g, ' ')
    .replace(/[\r\n]/g, ' ');
  const usefulText =
    Array.isArray(useful) && useful.length > 0 ? useful.join(',') : '-';
  return `| ${date} | ${safeTitle} | ${who} | ${first} | ${asked} | ${usefulText} |`;
}

const CYRILLIC_TO_LATIN = (() => {
  const pairs = [
    ['а', 'a'],
    ['б', 'b'],
    ['в', 'v'],
    ['г', 'g'],
    ['д', 'd'],
    ['ђ', 'dj'],
    ['е', 'e'],
    ['ж', 'z'],
    ['з', 'z'],
    ['и', 'i'],
    ['ј', 'j'],
    ['к', 'k'],
    ['л', 'l'],
    ['љ', 'lj'],
    ['м', 'm'],
    ['н', 'n'],
    ['њ', 'nj'],
    ['о', 'o'],
    ['п', 'p'],
    ['р', 'r'],
    ['с', 's'],
    ['т', 't'],
    ['ћ', 'c'],
    ['у', 'u'],
    ['ф', 'f'],
    ['х', 'h'],
    ['ц', 'c'],
    ['ч', 'c'],
    ['џ', 'dz'],
    ['ш', 's'],
  ];
  const map = Object.create(null);
  for (const [cyrillic, latin] of pairs) {
    map[cyrillic] = latin;
    map[cyrillic.toUpperCase()] = latin;
  }
  return map;
})();

function transliterate(text) {
  let out = '';
  for (const ch of String(text == null ? '' : text)) {
    if (CYRILLIC_TO_LATIN[ch] !== undefined) {
      out += CYRILLIC_TO_LATIN[ch];
    } else if (ch === 'đ' || ch === 'Đ') {
      out += 'dj';
    } else {
      out += ch;
    }
  }
  return out;
}

function slugFor(firstLine) {
  const slug = transliterate(firstLine)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug === '' ? 'untitled' : slug;
}

module.exports = { quoteOk, ledgerRow, slugFor };

// --- helpers ---

function dataDir() {
  const home = process.env.LINEONE_HOME;
  if (typeof home === 'string' && home.trim() !== '') {
    return path.resolve(home);
  }
  return path.join(os.homedir(), '.lineone');
}

function draftsDir() {
  return path.join(dataDir(), 'drafts');
}

function ledgerFile() {
  return path.join(dataDir(), 'ledger.md');
}

function today() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function singleNonBlankLine(text) {
  const lines = String(text)
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '');
  return lines.length === 1;
}

let currentDraftPath = null;

// --- HTTP plumbing ---

function sendJson(res, status, obj) {
  if (res.headersSent) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (contentType !== 'application/json') {
      req.resume();
      reject(new HttpError(400, 'Send JSON with content-type application/json.'));
      return;
    }

    const chunks = [];
    let size = 0;
    let done = false;

    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        done = true;
        reject(new HttpError(413, 'The request body is too large.'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (done) return;
      done = true;
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch (err) {
        reject(new HttpError(400, 'Invalid JSON.'));
        return;
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        reject(new HttpError(400, 'Send a JSON object.'));
        return;
      }
      resolve(parsed);
    });

    req.on('error', () => {
      if (done) return;
      done = true;
      reject(new HttpError(400, 'Could not read the request body.'));
    });
  });
}

function modelTimeoutMs() {
  const raw = process.env.LINEONE_TIMEOUT_MS;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 20000;
}

function isTimeoutError(err, signal) {
  if (signal && signal.aborted) return true;
  return Boolean(err && (err.name === 'TimeoutError' || err.name === 'AbortError'));
}

async function callModel(system, userMessage) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new HttpError(400, 'Set ANTHROPIC_API_KEY and restart.');

  const base = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(
    /\/+$/,
    ''
  );
  const model = process.env.LINEONE_MODEL || 'claude-sonnet-5-5';
  const signal = AbortSignal.timeout(modelTimeoutMs());

  let response;
  try {
    response = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: 300,
        system,
        messages: [{ role: 'user', content: userMessage }],
      }),
      signal,
    });
  } catch (err) {
    if (isTimeoutError(err, signal)) {
      throw new HttpError(504, 'The coach took too long. Keep writing and try again.');
    }
    throw new HttpError(502, 'Could not reach the model API.');
  }

  let data = null;
  try {
    data = await response.json();
  } catch (err) {
    if (isTimeoutError(err, signal)) {
      throw new HttpError(504, 'The coach took too long. Keep writing and try again.');
    }
    data = null;
  }

  if (!response.ok) {
    if (response.status === 429 || response.status === 529) {
      throw new HttpError(
        503,
        'The coach is busy. Keep writing and try again in a minute.'
      );
    }
    throw new HttpError(502, `The model API returned ${response.status}.`);
  }

  const text =
    data &&
    Array.isArray(data.content) &&
    data.content[0] &&
    typeof data.content[0].text === 'string'
      ? data.content[0].text
      : null;
  if (text === null) {
    throw new HttpError(502, 'The model API returned an unexpected reply.');
  }
  return text;
}

// --- routes ---

async function serveIndex(req, res) {
  let html;
  try {
    html = await fsp.readFile(PUBLIC_HTML, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      sendJson(res, 404, { error: 'The UI has not been built yet.' });
      return;
    }
    throw err;
  }
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(html),
    'cache-control': 'no-store',
  });
  res.end(html);
}

async function handleStart(req, res) {
  const body = await readJson(req);
  const first = body.first;
  if (!isNonEmptyString(first)) {
    throw new HttpError(400, 'Send a first sentence.');
  }

  const dir = draftsDir();
  await fsp.mkdir(dir, { recursive: true });

  const firstLine = first.split(/\r?\n/)[0];
  const base = `${today()}-${slugFor(firstLine)}`;
  const content = `${first}\n`;

  for (let n = 1; n <= 1000; n++) {
    const name = n === 1 ? `${base}.md` : `${base}-${n}.md`;
    const file = path.join(dir, name);
    try {
      await fsp.writeFile(file, content, { encoding: 'utf8', flag: 'wx' });
      currentDraftPath = file;
      sendJson(res, 200, { text: content });
      return;
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      throw err;
    }
  }
  throw new HttpError(500, 'Could not create a draft file.');
}

async function handleDraft(req, res) {
  const body = await readJson(req);
  if (!currentDraftPath) {
    throw new HttpError(400, 'There is no open draft. Start one first.');
  }
  if (typeof body.text !== 'string') {
    throw new HttpError(400, 'Send the draft text.');
  }
  await fsp.writeFile(currentDraftPath, body.text, 'utf8');
  sendJson(res, 200, { ok: true });
}

async function handleQuestion(req, res) {
  const body = await readJson(req);
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new HttpError(400, 'Set ANTHROPIC_API_KEY and restart.');
  }
  if (!currentDraftPath) {
    throw new HttpError(400, 'There is no open draft. Start one first.');
  }

  let previous = body.previous;
  if (previous === undefined || previous === null) previous = [];
  if (
    !Array.isArray(previous) ||
    !previous.every((item) => typeof item === 'string')
  ) {
    throw new HttpError(400, 'previous must be a list of questions.');
  }

  const draft = await fsp.readFile(currentDraftPath, 'utf8');

  const parts = [`<draft>\n${draft.trimEnd()}\n</draft>`];
  if (previous.length > 0) {
    parts.push(`Questions already asked, do not repeat: ${previous.join(' / ')}`);
  }
  if (singleNonBlankLine(draft)) {
    parts.push('The draft is only one line so far. Ask what happened next.');
  }
  const userMessage = parts.join('\n\n');

  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await callModel(SYSTEM_A, userMessage);
    if (quoteOk(reply, draft)) {
      sendJson(res, 200, { q: reply.trim() });
      return;
    }
  }
  throw new HttpError(502, 'The coach reply was rejected. Try again.');
}

async function handleCompare(req, res) {
  const body = await readJson(req);
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new HttpError(400, 'Set ANTHROPIC_API_KEY and restart.');
  }
  if (!currentDraftPath) {
    throw new HttpError(400, 'There is no open draft. Start one first.');
  }
  if (typeof body.short !== 'string') {
    throw new HttpError(400, 'Send the short version.');
  }

  const draft = await fsp.readFile(currentDraftPath, 'utf8');
  const userMessage = `DRAFT:\n${draft.trimEnd()}\n\nSHORT VERSION:\n${body.short}`;
  const reply = await callModel(SYSTEM_B, userMessage);
  if (reply.trim() === 'OK') {
    sendJson(res, 200, { note: '' });
  } else {
    sendJson(res, 200, { note: reply });
  }
}

async function handleSave(req, res) {
  const body = await readJson(req);
  const { title, who, useful, asked, first } = body;

  if (!isNonEmptyString(title)) {
    throw new HttpError(400, 'Add a title.');
  }
  if (!ALLOWED_WHO.has(who)) {
    throw new HttpError(400, 'who must be me, assisted or AI-written.');
  }
  if (!ALLOWED_FIRST.has(first)) {
    throw new HttpError(400, 'first must be yes or no.');
  }
  if (!Number.isInteger(asked) || asked < 0) {
    throw new HttpError(400, 'asked must be a whole number.');
  }
  if (!Array.isArray(useful)) {
    throw new HttpError(400, 'useful must be a list of question numbers.');
  }
  for (const n of useful) {
    if (!Number.isInteger(n) || n < 1 || n > asked) {
      throw new HttpError(400, 'useful must list question numbers from 1 to asked.');
    }
  }

  const row = ledgerRow(today(), title, who, first, asked, useful);
  const file = ledgerFile();
  await fsp.mkdir(dataDir(), { recursive: true });

  let exists = true;
  try {
    await fsp.access(file);
  } catch (err) {
    exists = false;
  }

  await fsp.appendFile(file, exists ? `${row}\n` : `${LEDGER_HEADER}${row}\n`, 'utf8');
  currentDraftPath = null;
  sendJson(res, 200, { ok: true });
}

const ROUTES = new Map([
  ['/api/start', new Map([['POST', handleStart]])],
  ['/api/draft', new Map([['POST', handleDraft]])],
  ['/api/question', new Map([['POST', handleQuestion]])],
  ['/api/compare', new Map([['POST', handleCompare]])],
  ['/api/save', new Map([['POST', handleSave]])],
]);

async function handleRequest(req, res) {
  let pathname;
  try {
    pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
  } catch (err) {
    sendJson(res, 400, { error: 'Bad request.' });
    return;
  }

  const method = req.method || 'GET';

  if (pathname === '/') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed.' });
      return;
    }
    await serveIndex(req, res);
    return;
  }

  const route = ROUTES.get(pathname);
  if (!route) {
    sendJson(res, 404, { error: 'Not found.' });
    return;
  }

  const handler = route.get(method);
  if (!handler) {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  await handler(req, res);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    if (err instanceof HttpError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    console.error('lineone: ', err && err.message ? err.message : err);
    sendJson(res, 500, { error: 'Something went wrong on the server.' });
  });
});

if (require.main === module) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  server.listen(port, HOST, () => {
    console.log(`lineone listening on http://${HOST}:${port}`);
  });
}
