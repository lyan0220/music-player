const fs = require('fs');
const path = require('path');
const {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand
} = require('@aws-sdk/client-s3');
const { Upload } = require('@aws-sdk/lib-storage');

const MUSIC_EXTENSIONS = new Set(['.mp3', '.wav', '.flac', '.m4a']);
const SEED_MARKER = '_system/seeded-v1';

function isNotFound(error) {
  return error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404;
}

function createMusicStorage({ client, bucketName, seedDirectory }) {
  async function head(filename) {
    try {
      return await client.send(new HeadObjectCommand({
        Bucket: bucketName,
        Key: filename
      }));
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      throw error;
    }
  }

  return {
    async list() {
      const files = [];
      let continuationToken;

      do {
        const response = await client.send(new ListObjectsV2Command({
          Bucket: bucketName,
          ContinuationToken: continuationToken
        }));

        for (const object of response.Contents ?? []) {
          const filename = object.Key;
          if (filename && MUSIC_EXTENSIONS.has(path.extname(filename).toLowerCase())) {
            files.push({
              filename,
              size: object.Size,
              lastModified: object.LastModified
            });
          }
        }

        continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
      } while (continuationToken);

      return files;
    },

    async head(filename) {
      return head(filename);
    },

    async get(filename, range) {
      return client.send(new GetObjectCommand({
        Bucket: bucketName,
        Key: filename,
        ...(range ? { Range: range } : {})
      }));
    },

    async exists(filename) {
      return (await head(filename)) !== null;
    },

    async put(filename, body, contentType) {
      const upload = new Upload({
        client,
        params: {
          Bucket: bucketName,
          Key: filename,
          Body: body,
          ContentType: contentType
        }
      });
      await upload.done();
    },

    async delete(filename) {
      return client.send(new DeleteObjectCommand({
        Bucket: bucketName,
        Key: filename
      }));
    },

    async initialize() {
      if (await head(SEED_MARKER)) {
        return;
      }

      const files = await fs.promises.readdir(seedDirectory);
      for (const filename of files) {
        if (MUSIC_EXTENSIONS.has(path.extname(filename).toLowerCase())) {
          await this.put(
            filename,
            fs.createReadStream(path.join(seedDirectory, filename)),
            'application/octet-stream'
          );
        }
      }

      await client.send(new PutObjectCommand({
        Bucket: bucketName,
        Key: SEED_MARKER,
        Body: 'initialized'
      }));
    }
  };
}

module.exports = { createMusicStorage };
