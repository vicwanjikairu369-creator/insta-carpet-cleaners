const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const envPath = path.join(__dirname, '.env');

try {
  fs.writeFileSync(
    envPath,
    [
      'PORT=3000',
      'HOST=127.0.0.1',
      `JWT_SECRET=${crypto.randomBytes(48).toString('base64url')}`,
      `ADMIN_PASSWORD=${crypto.randomBytes(24).toString('base64url')}`,
      ''
    ].join('\n'),
    { flag: 'wx', mode: 0o600 }
  );
  console.log('Created a private .env file with a random JWT secret and administrator password.');
  console.log('Open .env locally to view the generated administrator password. Do not share or commit this file.');
} catch (error) {
  if (error.code === 'EEXIST') {
    console.log('.env already exists; it was left unchanged.');
  } else {
    throw error;
  }
}
