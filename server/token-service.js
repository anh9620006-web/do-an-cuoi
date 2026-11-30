import { createPrivateKey, createPublicKey, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';

const DEFAULT_ACCESS_TOKEN_SECONDS = 60 * 60;
const durationUnits = { s: 1, m: 60, h: 60 * 60, d: 24 * 60 * 60 };

export function parseTokenLifetime(value, fallbackSeconds) {
  if (!value) return fallbackSeconds;
  const match = /^([1-9]\d*)(s|m|h|d)$/.exec(String(value));
  if (!match) throw new Error('JWT token lifetime must use a positive s, m, h, or d duration.');
  const seconds = Number(match[1]) * durationUnits[match[2]];
  if (!Number.isSafeInteger(seconds)) throw new Error('JWT token lifetime is too large.');
  return seconds;
}

function readKey(pathValue, label, cwd) {
  const keyPath = path.resolve(cwd, pathValue);
  try {
    return fs.readFileSync(keyPath, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read JWT ${label} key at "${keyPath}": ${error.message}`);
  }
}

export function createTokenService({
  privateKey,
  publicKey,
  issuer,
  audience = 'web-fe',
  accessTokenSeconds = DEFAULT_ACCESS_TOKEN_SECONDS,
  now = () => Math.floor(Date.now() / 1000),
}) {
  if (!issuer || !audience || !privateKey || !publicKey ||
    !Number.isSafeInteger(accessTokenSeconds) || accessTokenSeconds < 1) {
    throw new Error('JWT issuer, audience, private key, and public key are required.');
  }

  const signingKey = createPrivateKey(privateKey);
  const verificationKey = createPublicKey(publicKey);
  if (signingKey.asymmetricKeyType !== 'rsa' || verificationKey.asymmetricKeyType !== 'rsa') {
    throw new Error('JWT RS256 requires RSA private and public keys.');
  }
  const modulusLength = signingKey.asymmetricKeyDetails?.modulusLength;
  if (modulusLength && modulusLength < 2048) {
    throw new Error('JWT RSA keys must be at least 2048 bits.');
  }
  const keyPairProbe = jwt.sign(
    { iat: now() },
    signingKey,
    { algorithm: 'RS256', issuer, audience, jwtid: randomUUID(), expiresIn: 60 },
  );
  jwt.verify(keyPairProbe, verificationKey, {
    algorithms: ['RS256'],
    issuer,
    audience,
    clockTimestamp: now(),
  });

  return {
    issueAccessToken({ sub, claims, tokenAudience = audience, expiresInSeconds = accessTokenSeconds }) {
      if (!sub || !tokenAudience || !Number.isInteger(expiresInSeconds) || expiresInSeconds < 1) {
        throw new Error('JWT subject, audience, and expiration are required.');
      }
      const issuedAt = now();
      return jwt.sign(
        { ...claims, iat: issuedAt },
        signingKey,
        {
          algorithm: 'RS256',
          issuer,
          audience: tokenAudience,
          subject: String(sub),
          jwtid: randomUUID(),
          expiresIn: expiresInSeconds,
        },
      );
    },
    verifyAccessToken(token, { tokenAudience = audience } = {}) {
      const claims = jwt.verify(token, verificationKey, {
        algorithms: ['RS256'],
        issuer,
        audience: tokenAudience,
        clockTimestamp: now(),
      });
      if (typeof claims === 'string') throw new Error('JWT payload must be an object.');
      return claims;
    },
    issuer,
    audience,
    accessTokenSeconds,
  };
}

export function createTokenServiceFromEnv(env = process.env, cwd = process.cwd()) {
  const privatePath = env.JWT_PRIVATE_KEY_PATH || path.join('keys', 'private.pem');
  const publicPath = env.JWT_PUBLIC_KEY_PATH || path.join('keys', 'public.pem');
  const issuer = env.JWT_ISSUER || `http://localhost:${env.PORT || 4000}`;
  const audience = env.JWT_AUDIENCE || 'web-fe';
  const accessTokenSeconds = parseTokenLifetime(
    env.JWT_ACCESS_EXPIRES_IN || '1h',
    DEFAULT_ACCESS_TOKEN_SECONDS,
  );
  return createTokenService({
    privateKey: readKey(privatePath, 'private', cwd),
    publicKey: readKey(publicPath, 'public', cwd),
    issuer,
    audience,
    accessTokenSeconds,
  });
}
