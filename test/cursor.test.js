const assert = require('assert');
const { encodeCursor, decodeCursor } = require('../src/cursor');

const row = {
  id: 123456789,
  created_at: new Date('2026-06-22T10:20:30.456Z'),
};

const token = encodeCursor(row);
const decoded = decodeCursor(token);

assert.strictEqual(decoded.id, row.id);
assert.strictEqual(new Date(decoded.created_at).toISOString(), row.created_at.toISOString());
assert.strictEqual(decodeCursor(null), null);

assert.throws(() => decodeCursor('not-a-valid-cursor'), /Invalid cursor/);
assert.throws(
  () => decodeCursor(Buffer.from(JSON.stringify({ created_at: 'nope', id: 'x' })).toString('base64url')),
  /Invalid cursor/
);

const exactTimestampRow = {
  id: '99',
  created_at: '2026-06-22T10:20:30.456789Z',
};
const exactTimestampCursor = decodeCursor(encodeCursor(exactTimestampRow));
assert.strictEqual(exactTimestampCursor.created_at, exactTimestampRow.created_at);
assert.strictEqual(exactTimestampCursor.id, 99);

console.log('cursor tests passed');
