'use strict';

const test = require('node:test');
const assert = require('node:assert');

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
