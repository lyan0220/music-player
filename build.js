const fs = require('fs');
const path = require('path');

const outputDirectory = path.join(__dirname, 'dist');
fs.rmSync(outputDirectory, { recursive: true, force: true });
fs.mkdirSync(outputDirectory, { recursive: true });

for (const filename of ['app.js', 'music-storage.js', 'service.mjs']) {
  fs.copyFileSync(path.join(__dirname, filename), path.join(outputDirectory, filename));
}

for (const directory of ['public', 'music']) {
  fs.cpSync(
    path.join(__dirname, directory),
    path.join(outputDirectory, directory),
    { recursive: true }
  );
}
