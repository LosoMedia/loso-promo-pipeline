'use strict';

const crypto = require('crypto');

function keyFromSecret(secret) {
  if (!secret) throw new Error('TOKEN_ENCRYPTION_KEY is not set.');
  if (/^[0-9a-fA-F]{64}$/.test(secret)) return Buffer.from(secret, 'hex');
  return crypto.createHash('sha256').update(String(secret), 'utf8').digest();
}

function encrypt(plain, secret) {
  const key = keyFromSecret(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64url');
}

function decrypt(payload, secret) {
  const key = keyFromSecret(secret);
  const buf = Buffer.from(String(payload), 'base64url');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const enc = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

function encryptJson(obj, secret) {
  return encrypt(JSON.stringify(obj), secret);
}

function decryptJson(payload, secret) {
  return JSON.parse(decrypt(payload, secret));
}

module.exports = { keyFromSecret, encrypt, decrypt, encryptJson, decryptJson };
