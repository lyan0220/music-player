const assert = require('node:assert/strict');
const test = require('node:test');
const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { createMusicStorage } = require('../music-storage');

test('deletes a song from the configured object-store bucket', async () => {
  const requests = [];
  const storage = createMusicStorage({
    client: {
      send: async (request) => {
        requests.push(request);
        return {};
      }
    },
    bucketName: 'music-files'
  });

  await storage.delete('撤退-承恒.mp3');

  assert.equal(requests.length, 1);
  assert.ok(requests[0] instanceof DeleteObjectCommand);
  assert.deepEqual(requests[0].input, {
    Bucket: 'music-files',
    Key: '撤退-承恒.mp3'
  });
});
