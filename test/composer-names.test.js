const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

test('Composer bucket resource IDs use only ASCII letters and digits', () => {
  const moduleSource = fs.readFileSync(require.resolve('../module.mjs'), 'utf8');
  const bucketNames = [...moduleSource.matchAll(/provision\(bucket\(\{\s*name:\s*["']([^"']+)["']/g)]
    .map((match) => match[1]);

  assert.notEqual(bucketNames.length, 0, 'expected at least one provisioned bucket');
  for (const name of bucketNames) {
    assert.match(name, /^[A-Za-z0-9]+$/, `invalid Composer bucket resource ID: ${name}`);
  }
});
