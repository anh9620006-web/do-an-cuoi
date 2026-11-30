import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { createTokenService } from './token-service.js';

function createKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return { privateKey, publicKey };
}

test('issues RS256 JWTs with configured issuer, audience, identity, and expiration', () => {
  const now = 1_795_574_899;
  const tokens = createTokenService({
    ...createKeyPair(),
    issuer: 'https://api.example.test',
    audience: 'web-fe',
    now: () => now,
  });

  const token = tokens.issueAccessToken({
    sub: 'user-id',
    claims: { email: 'user@example.test', name: 'User', role: 'admin', agent_type: 'web-user' },
  });
  const payload = tokens.verifyAccessToken(token);

  assert.equal(payload.iss, 'https://api.example.test');
  assert.equal(payload.aud, 'web-fe');
  assert.equal(payload.sub, 'user-id');
  assert.equal(payload.iat, now);
  assert.equal(payload.exp, now + 3600);
  assert.equal(payload.role, 'admin');
  assert.ok(payload.jti);
});

test('rejects expired JWTs and tokens with another audience or signing key', () => {
  const keyPair = createKeyPair();
  let now = 1_795_574_899;
  const tokens = createTokenService({
    ...keyPair,
    issuer: 'https://api.example.test',
    audience: 'web-fe',
    now: () => now,
  });
  const token = tokens.issueAccessToken({
    sub: 'user-id',
    claims: { role: 'user', agent_type: 'web-user' },
  });

  assert.throws(() => tokens.verifyAccessToken(token, { tokenAudience: 'log-agent' }));
  assert.throws(() => createTokenService({
    privateKey: keyPair.privateKey,
    publicKey: createKeyPair().publicKey,
    issuer: 'https://api.example.test',
    now: () => now,
  }));
  now += 3601;
  assert.throws(() => tokens.verifyAccessToken(token), /expired/i);
});

test('requires RSA keys and rejects undersized keys', () => {
  assert.throws(() => createTokenService({
    privateKey: 'not a private key',
    publicKey: 'not a public key',
    issuer: 'https://api.example.test',
  }));

  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 1024,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  assert.throws(() => createTokenService({
    privateKey,
    publicKey,
    issuer: 'https://api.example.test',
  }), /2048 bits/);
});
