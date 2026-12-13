import { deriveDeviceIdFromSigningKey, signBytes, verifyBytes, type SynqIdentity } from './identity.js';

const encoder = new TextEncoder();
const MAX_CHALLENGE_AGE_MS = 2 * 60_000;

export type SynqAuthChallenge = {
  version: 1;
  nonce: string;
  audience: string;
  issuedAt: number;
  expiresAt: number;
};
export type SynqAuthProof = {
  version: 1;
  accountId: string;
  deviceId: string;
  signingPublicKey: JsonWebKey;
  challenge: SynqAuthChallenge;
  signature: string;
};

/** Creates a short-lived challenge. The relying party must issue a fresh nonce for every sign-in attempt. */
export function createSynqAuthChallenge(audience: string, now = Date.now()): SynqAuthChallenge {
  if (!audience.trim() || audience.length > 512) throw new Error('A valid sign-in audience is required');
  const nonce = new Uint8Array(32);
  crypto.getRandomValues(nonce);
  return { version: 1, nonce: toBase64Url(nonce), audience, issuedAt: now, expiresAt: now + MAX_CHALLENGE_AGE_MS };
}

/** Signs a challenge with the user's Synq Identity. No password or private key leaves the device. */
export async function createSynqAuthProof(identity: SynqIdentity, challenge: SynqAuthChallenge): Promise<SynqAuthProof> {
  validateChallenge(challenge);
  const accountId = await getSynqAccountId(identity.signingPublicKey);
  const body = {
    version: 1 as const,
    accountId,
    deviceId: identity.deviceId,
    signingPublicKey: identity.signingPublicKey,
    challenge
  };
  const signature = await signBytes(identity, encoder.encode(canonicalJson(body)));
  return { ...body, signature: toBase64Url(signature) };
}

/** Verifies proof authenticity, audience, expiry and expected account binding. The caller must atomically consume nonce after success. */
export async function verifySynqAuthProof(
  proof: SynqAuthProof,
  expected: { audience: string; accountId?: string; now?: number }
): Promise<boolean> {
  try {
    validateChallenge(proof.challenge, expected.now ?? Date.now());
    if (proof.challenge.audience !== expected.audience) return false;
    if (await deriveDeviceIdFromSigningKey(proof.signingPublicKey) !== proof.deviceId) return false;\n    const accountId = await getSynqAccountId(proof.signingPublicKey);
    if (accountId !== proof.accountId || (expected.accountId && expected.accountId !== accountId)) return false;
    const { signature, ...body } = proof;
    return await verifyBytes(proof.signingPublicKey, encoder.encode(canonicalJson(body)), fromBase64Url(signature));
  } catch {
    return false;
  }
}

export async function getSynqAccountId(signingPublicKey: JsonWebKey): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(canonicalJson(signingPublicKey))));
  return 'synq-account:' + toBase64Url(digest).slice(0, 32);
}

function validateChallenge(challenge: SynqAuthChallenge, now = Date.now()): void {
  if (!challenge || challenge.version !== 1 || typeof challenge.nonce !== 'string' || challenge.nonce.length < 32 ||
      typeof challenge.audience !== 'string' || !challenge.audience.trim() ||
      !Number.isFinite(challenge.issuedAt) || !Number.isFinite(challenge.expiresAt) ||
      challenge.expiresAt <= now || challenge.expiresAt - challenge.issuedAt > MAX_CHALLENGE_AGE_MS ||
      challenge.issuedAt > now + 30_000) throw new Error('Invalid or expired Synq sign-in challenge');
}
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const object = value as Record<string, unknown>;
  return '{' + Object.keys(object).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(object[key])).join(',') + '}';
}
function toBase64Url(bytes: Uint8Array): string {
  let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function fromBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid base64url');
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
