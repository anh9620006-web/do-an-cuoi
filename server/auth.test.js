import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import test from 'node:test';
import { hashPassword, passwordMatches } from './auth.js';

test('new passwords use bcrypt without the 72-byte input truncation problem', async () => {
  const password = 'a'.repeat(80);
  const credentials = await hashPassword(password);

  assert.match(credentials.hash, /^\$bcrypt-sha256\$\$2[aby]\$/);
  assert.equal(credentials.salt, '');
  assert.equal(await passwordMatches(password, '', credentials.hash), true);
  assert.equal(await passwordMatches(`${password}x`, '', credentials.hash), false);
});

test('legacy scrypt passwords remain verifiable for migration at login', async () => {
  const password = 'existing-password';
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');

  assert.equal(await passwordMatches(password, salt, hash), true);
  assert.equal(await passwordMatches('wrong-password', salt, hash), false);
});
