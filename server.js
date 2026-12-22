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

const SYSTEM_A = [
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
const STALE_SESSION_MESSAGE =
  'Another draft is open now. Copy your text, then reload.';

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

function hasBannedPhrase(lowerText) {
  for (const phrase of BANNED_PHRASES) {
    if (lowerText.includes(phrase)) return true;
  }
  return false;
}

function hasMatchingQuote(replyText, collapsedDraftLower, neededWords) {
  if (collapsedDraftLower === '') return false;
  const quoteRe = /"([^"]*)"/g;
  let match;
  while ((match = quoteRe.exec(replyText)) !== null) {
    const quoted = collapse(match[1]);
    if (quoted === '') continue;
    if (quoted.split(' ').length < neededWords) continue;
    if (collapsedDraftLower.includes(quoted.toLocaleLowerCase())) return true;
  }
  return false;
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
  if (hasBannedPhrase(lower)) return false;

  const collapsedDraft = collapse(normalizedDraft).toLocaleLowerCase();
  if (collapsedDraft === '') return false;
  const draftWords = collapsedDraft.split(' ').length;
  const neededWords = Math.min(3, draftWords);
  return hasMatchingQuote(trimmed, collapsedDraft, neededWords);
}

function compareReplyIsUsable(reply, draft) {
  const normalizedReply = normalizeText(reply);
  const normalizedDraft = normalizeText(draft);
  const collapsedDraft = collapse(normalizedDraft).toLocaleLowerCase();
  if (collapsedDraft === '') return false;
  if (hasBannedPhrase(normalizedReply.toLocaleLowerCase())) return false;
  return hasMatchingQuote(normalizedReply, collapsedDraft, 3);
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

// --- session ---

const SESSION_FILE = 'session.json';
let tmpCounter = 0;

function sessionFile() {
  return path.join(dataDir(), SESSION_FILE);
}

function isPlainDraftName(name) {
  if (typeof name !== 'string' || name === '') return false;
  if (name === '.' || name === '..') return false;
  if (name.includes('/') || name.includes('\\') || name.includes('\0')) return false;
  if (path.basename(name) !== name) return false;
  if (!name.endsWith('.md')) return false;
  return true;
}

async function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  await fsp.mkdir(dir, { recursive: true });
  tmpCounter += 1;
  const tmp = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${tmpCounter}.tmp`
  );
  try {
    await fsp.writeFile(tmp, content, 'utf8');
    await fsp.rename(tmp, filePath);
  } catch (err) {
    try {
      await fsp.unlink(tmp);
    } catch (cleanupErr) {
      // ignore cleanup failure
    }
    throw err;
  }
}

async function fileExists(filePath) {
  try {
    await fsp.access(filePath);
    return true;
  } catch (err) {
    return false;
  }
}

async function deleteSession() {
  try {
    await fsp.unlink(sessionFile());
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
}

function isValidSessionData(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return false;
  if (!isPlainDraftName(data.file)) return false;
  if (!Number.isInteger(data.screen) || data.screen < 2 || data.screen > 5) {
    return false;
  }
  if (typeof data.remember !== 'string') return false;
  if (
    !Array.isArray(data.questions) ||
    !data.questions.every((q) => typeof q === 'string')
  ) {
    return false;
  }
  if (!Number.isInteger(data.rounds) || data.rounds < 0) return false;
  if (typeof data.nudged !== 'boolean') return false;
  return true;
}

async function readSession() {
  let raw;
  try {
    raw = await fsp.readFile(sessionFile(), 'utf8');
  } catch (err) {
    return null;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    return null;
  }
  if (!isValidSessionData(data)) return null;

  const draftPath = path.join(draftsDir(), data.file);
  try {
    const info = await fsp.stat(draftPath);
    if (!info.isFile()) return null;
  } catch (err) {
    return null;
  }

  return {
    file: data.file,
    screen: data.screen,
    remember: data.remember,
    questions: data.questions.slice(),
    rounds: data.rounds,
    nudged: data.nudged,
  };
}

async function writeSession(session) {
  const data = {
    file: session.file,
    screen: session.screen,
    remember: session.remember,
    questions: session.questions,
    rounds: session.rounds,
    nudged: session.nudged,
  };
  await writeFileAtomic(sessionFile(), JSON.stringify(data));
}

async function loadOpenSession() {
  const session = await readSession();
  if (!session) return null;
  const draftPath = path.join(draftsDir(), session.file);
  let text;
  try {
    text = await fsp.readFile(draftPath, 'utf8');
  } catch (err) {
    return null;
  }
  return { session, text, path: draftPath };
}

function firstLineOf(text) {
  return String(text).split(/\r?\n/)[0];
}

function openFromSession(session, text) {
  return {
    name: session.file,
    text,
    firstLine: firstLineOf(text),
    screen: session.screen,
    remember: session.remember,
    questions: session.questions.slice(),
    rounds: session.rounds,
  };
}

function requireSessionName(session, name) {
  if (name !== session.file) {
    throw new HttpError(409, STALE_SESSION_MESSAGE);
  }
}

async function listDraftNames() {
  let entries;
  try {
    entries = await fsp.readdir(draftsDir());
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  const names = [];
  for (const name of entries) {
    if (!isPlainDraftName(name)) continue;
    try {
      const info = await fsp.stat(path.join(draftsDir(), name));
      if (info.isFile()) names.push(name);
    } catch (err) {
      // skip entries that vanished or cannot be read
    }
  }
  return names;
}

async function listRecent(excludeName) {
  let entries;
  try {
    entries = await fsp.readdir(draftsDir());
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  const items = [];
  for (const name of entries) {
    if (!isPlainDraftName(name)) continue;
    if (excludeName && name === excludeName) continue;
    const full = path.join(draftsDir(), name);
    let info;
    try {
      info = await fsp.stat(full);
    } catch (err) {
      continue;
    }
    if (!info.isFile()) continue;
    items.push({ name, mtimeMs: info.mtimeMs });
  }
  items.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
  const recent = [];
  for (const item of items.slice(0, 3)) {
    let text;
    try {
      text = await fsp.readFile(path.join(draftsDir(), item.name), 'utf8');
    } catch (err) {
      continue;
    }
    recent.push({ name: item.name, firstLine: firstLineOf(text) });
  }
  return recent;
}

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
  return 30000;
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
        max_tokens: 4000,
        output_config: { effort: 'low' },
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

  if (data && data.stop_reason === 'refusal') {
    throw new HttpError(
      502,
      'The coach passed on this one. Try again or carry on without it.'
    );
  }

  let text = null;
  if (data && Array.isArray(data.content)) {
    const block = data.content.find(
      (item) => item && item.type === 'text' && typeof item.text === 'string'
    );
    if (block) text = block.text;
  }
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
  let nudged = false;
  if (body.nudged !== undefined) {
    if (typeof body.nudged !== 'boolean') {
      throw new HttpError(400, 'nudged must be true or false.');
    }
    nudged = body.nudged;
  }

  const dir = draftsDir();
  await fsp.mkdir(dir, { recursive: true });

  const firstLine = first.split(/\r?\n/)[0];
  const base = `${today()}-${slugFor(firstLine)}`;
  const content = `${first}\n`;

  let name = null;
  let targetFile = null;
  for (let n = 1; n <= 1000; n++) {
    const candidate = n === 1 ? `${base}.md` : `${base}-${n}.md`;
    const file = path.join(dir, candidate);
    try {
      const handle = await fsp.open(file, 'wx');
      await handle.close();
      name = candidate;
      targetFile = file;
      break;
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      throw err;
    }
  }
  if (!name) {
    throw new HttpError(500, 'Could not create a draft file.');
  }

  try {
    await writeFileAtomic(targetFile, content);
  } catch (err) {
    try {
      await fsp.unlink(targetFile);
    } catch (cleanupErr) {
      // ignore cleanup failure
    }
    throw err;
  }
  const session = {
    file: name,
    screen: 2,
    remember: '',
    questions: [],
    rounds: 0,
    nudged,
  };
  await writeSession(session);
  sendJson(res, 200, openFromSession(session, content));
}

async function handleDraft(req, res) {
  const body = await readJson(req);
  const loaded = await loadOpenSession();
  if (!loaded) {
    throw new HttpError(400, 'There is no open draft. Start one first.');
  }
  requireSessionName(loaded.session, body.name);
  if (typeof body.text !== 'string') {
    throw new HttpError(400, 'Send the draft text.');
  }
  await writeFileAtomic(loaded.path, body.text);
  sendJson(res, 200, { ok: true });
}

async function handleSession(req, res) {
  const loaded = await loadOpenSession();
  const open = loaded ? openFromSession(loaded.session, loaded.text) : null;
  const recent = await listRecent(loaded ? loaded.session.file : null);
  sendJson(res, 200, { open, recent });
}

async function handleOpen(req, res) {
  const body = await readJson(req);
  const name = body.name;
  const names = await listDraftNames();
  if (typeof name !== 'string' || !names.includes(name)) {
    throw new HttpError(404, 'That draft is not there.');
  }
  const draftPath = path.join(draftsDir(), name);
  let text;
  try {
    text = await fsp.readFile(draftPath, 'utf8');
  } catch (err) {
    throw new HttpError(404, 'That draft is not there.');
  }
  const session = {
    file: name,
    screen: 3,
    remember: '',
    questions: [],
    rounds: 0,
    nudged: false,
  };
  await writeSession(session);
  sendJson(res, 200, openFromSession(session, text));
}

async function handleState(req, res) {
  const body = await readJson(req);
  const session = await readSession();
  if (!session) {
    throw new HttpError(400, 'There is no open draft. Start one first.');
  }
  requireSessionName(session, body.name);
  if (body.screen !== undefined) {
    if (!Number.isInteger(body.screen) || body.screen < 2 || body.screen > 5) {
      throw new HttpError(400, 'screen must be a whole number from 2 to 5.');
    }
    session.screen = body.screen;
  }
  if (body.remember !== undefined) {
    if (typeof body.remember !== 'string') {
      throw new HttpError(400, 'remember must be text.');
    }
    session.remember = body.remember;
  }
  await writeSession(session);
  sendJson(res, 200, { ok: true });
}

async function handleAside(req, res) {
  const body = await readJson(req);
  const session = await readSession();
  if (!session) {
    throw new HttpError(400, 'There is no open draft. Start one first.');
  }
  requireSessionName(session, body.name);
  await deleteSession();
  sendJson(res, 200, { ok: true });
}

async function handleQuestion(req, res) {
  const body = await readJson(req);
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new HttpError(400, 'Set ANTHROPIC_API_KEY and restart.');
  }
  const loaded = await loadOpenSession();
  if (!loaded) {
    throw new HttpError(400, 'There is no open draft. Start one first.');
  }
  const { session, text: draft } = loaded;
  requireSessionName(session, body.name);
  const mode = body.mode;
  if (mode !== 'done' && mode !== 'stuck') {
    throw new HttpError(400, 'mode must be done or stuck.');
  }
  if (mode === 'done' && session.rounds >= 3) {
    throw new HttpError(400, 'Three questions is the limit. Move on.');
  }

  const parts = [`<draft>\n${draft.trimEnd()}\n</draft>`];
  if (session.remember !== '') {
    parts.push(`They want a reader to remember: ${session.remember}`);
  }
  if (session.questions.length > 0) {
    parts.push(
      `Questions already asked, do not repeat: ${session.questions.join(' / ')}`
    );
  }
  const stuck = mode === 'stuck' || singleNonBlankLine(draft);
  if (stuck) {
    parts.push(
      'They are stuck. Ask one small, concrete question about what happened next, answerable in one sentence.'
    );
  }
  const userMessage = parts.join('\n\n');

  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await callModel(SYSTEM_A, userMessage);
    if (quoteOk(reply, draft)) {
      const fresh = await loadOpenSession();
      if (!fresh || fresh.session.file !== session.file) {
        throw new HttpError(409, STALE_SESSION_MESSAGE);
      }
      const q = reply.trim();
      const current = fresh.session;
      current.questions.push(q);
      if (!stuck) current.rounds += 1;
      await writeSession(current);
      sendJson(res, 200, {
        q,
        questions: current.questions.slice(),
        rounds: current.rounds,
      });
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
  const loaded = await loadOpenSession();
  if (!loaded) {
    throw new HttpError(400, 'There is no open draft. Start one first.');
  }
  requireSessionName(loaded.session, body.name);
  if (typeof body.short !== 'string') {
    throw new HttpError(400, 'Send the short version.');
  }
  if (body.short.trim() === '') {
    sendJson(res, 200, { note: '' });
    return;
  }

  const draft = loaded.text;
  const userMessage = `DRAFT:\n${draft.trimEnd()}\n\nSHORT VERSION:\n${body.short}`;
  const reply = await callModel(SYSTEM_B, userMessage);
  if (/^ok[.!]?$/i.test(reply.trim())) {
    sendJson(res, 200, { note: '' });
    return;
  }
  if (!compareReplyIsUsable(reply, draft)) {
    sendJson(res, 200, { note: '' });
    return;
  }
  sendJson(res, 200, { note: reply });
}

async function handleSave(req, res) {
  const body = await readJson(req);
  const loaded = await loadOpenSession();
  if (!loaded) {
    throw new HttpError(400, 'There is no open draft. Start one first.');
  }
  const { session, text, path: draftPath } = loaded;
  requireSessionName(session, body.name);
  const { title, who, useful } = body;

  if (!isNonEmptyString(title)) {
    throw new HttpError(400, 'Add a title.');
  }
  if (!ALLOWED_WHO.has(who)) {
    throw new HttpError(400, 'who must be me, assisted or AI-written.');
  }
  const asked = 2 + session.questions.length;
  if (!Array.isArray(useful)) {
    throw new HttpError(400, 'useful must be a list of question numbers.');
  }
  for (const n of useful) {
    if (!Number.isInteger(n) || n < 1 || n > asked) {
      throw new HttpError(400, 'useful must list question numbers from 1 to asked.');
    }
  }

  const first = session.nudged ? 'no' : 'yes';
  const row = ledgerRow(today(), title, who, first, asked, useful);
  const file = ledgerFile();
  await fsp.mkdir(dataDir(), { recursive: true });

  const exists = await fileExists(file);
  await fsp.appendFile(file, exists ? `${row}\n` : `${LEDGER_HEADER}${row}\n`, 'utf8');
  await deleteSession();
  sendJson(res, 200, { path: draftPath, text });
}

const ROUTES = new Map([
  ['/api/start', new Map([['POST', handleStart]])],
  ['/api/draft', new Map([['POST', handleDraft]])],
  ['/api/session', new Map([['GET', handleSession]])],
  ['/api/open', new Map([['POST', handleOpen]])],
  ['/api/state', new Map([['POST', handleState]])],
  ['/api/aside', new Map([['POST', handleAside]])],
  ['/api/question', new Map([['POST', handleQuestion]])],
  ['/api/compare', new Map([['POST', handleCompare]])],
  ['/api/save', new Map([['POST', handleSave]])],
]);

function hostAllowed(req) {
  const address = server.address();
  if (!address || typeof address !== 'object') return false;
  const port = address.port;
  const host = String(req.headers.host || '')
    .trim()
    .toLowerCase();
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

async function handleRequest(req, res) {
  if (!hostAllowed(req)) {
    sendJson(res, 403, { error: 'Forbidden.' });
    return;
  }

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
  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      fs.writeSync(
        2,
        `Port ${port} is in use. Is lineone already running? Try PORT=3738 node server.js\n`
      );
      process.exit(1);
    }
    fs.writeSync(
      2,
      `lineone: ${err && err.message ? err.message : String(err)}\n`
    );
    process.exit(1);
  });
  server.listen(port, HOST, () => {
    console.log(`lineone listening on http://${HOST}:${port}`);
  });
}
