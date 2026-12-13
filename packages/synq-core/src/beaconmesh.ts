import { deriveDeviceIdFromSigningKey, signBytes, verifyBytes, type SynqIdentity } from './identity.js';

export const BEACONMESH_VERSION = 1 as const;
export const BEACONMESH_RECORD_TTL_MS = 5 * 60_000;
const encoder = new TextEncoder();
const MAX_ENDPOINTS = 8;
const MAX_RECORD_BYTES = 16 * 1024;

export type BeaconTransport = 'ipv6-tcp' | 'ipv6-udp' | 'udp-hole-punch' | 'tcp-direct' | 'socm' | 'browser-websocket';
export type BeaconEndpoint = { transport: BeaconTransport; address: string; port: number; priority: number };
export type BeaconRecordBody = {
  version: 1;
  accountId: string;
  deviceId: string;
  signingPublicKey: JsonWebKey;
  agreementPublicKey: JsonWebKey;
  sequence: number;
  createdAt: number;
  expiresAt: number;
  capabilities: BeaconTransport[];
  endpoints: BeaconEndpoint[];
};
export type SignedBeaconRecord = BeaconRecordBody & { signature: string };
export type BeaconVerification = { signatureValid: boolean; identityTrusted: boolean; reason?: string };

export interface BeaconDirectory {
  publish(lookupToken: string, record: SignedBeaconRecord): Promise<void>;
  resolve(lookupToken: string): Promise<SignedBeaconRecord[]>;
  withdraw?(lookupToken: string, deviceId: string): Promise<void>;
}
export interface BeaconSequenceStore {
  next(deviceId: string): Promise<number>;
}
export class MemoryBeaconSequenceStore implements BeaconSequenceStore {
  private values = new Map<string, number>();
  async next(deviceId: string): Promise<number> {
    const value = (this.values.get(deviceId) ?? 0) + 1;
    this.values.set(deviceId, value);
    return value;
  }
}

/** A distributed directory client. Directory nodes exchange signed metadata only; they never carry chat or media frames. */
export class BeaconMesh {
  constructor(
    private readonly identity: SynqIdentity,
    private readonly directory: BeaconDirectory,
    private readonly sequences: BeaconSequenceStore = new MemoryBeaconSequenceStore(),
    private readonly recordTtlMs = BEACONMESH_RECORD_TTL_MS
  ) {
    if (!Number.isFinite(recordTtlMs) || recordTtlMs < 30_000 || recordTtlMs > 15 * 60_000) {
      throw new Error('BeaconMesh record TTL must be between 30 seconds and 15 minutes');
    }
  }

  /** Lookup tokens are deterministic and contain no raw email, but plain hashes are enumerable; do not treat them as private identifiers. */
  static async emailLookupToken(email: string): Promise<string> {
    const normalized = email.trim().normalize('NFKC').toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 254) throw new Error('A valid email address is required');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode('synq-beacon-email-v1\0' + normalized)));
    return toBase64Url(digest);
  }

  static async identityLookupToken(accountId: string): Promise<string> {
    if (!accountId.startsWith('synq-account:')) throw new Error('Invalid Synq account identifier');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode('synq-beacon-account-v1\0' + accountId)));
    return toBase64Url(digest);
  }

  async publish(lookupTokens: string[], endpoints: BeaconEndpoint[], capabilities: BeaconTransport[]): Promise<SignedBeaconRecord> {
    const tokens = [...new Set(lookupTokens)];
    if (!tokens.length || tokens.length > 16 || tokens.some(t => !/^[A-Za-z0-9_-]{20,128}$/.test(t))) throw new Error('BeaconMesh requires 1–16 valid opaque lookup tokens');
    if (endpoints.length > MAX_ENDPOINTS) throw new Error('Too many BeaconMesh endpoints');
    for (const endpoint of endpoints) validateEndpoint(endpoint);
    const now = Date.now();
    const accountDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(canonicalJson(this.identity.signingPublicKey))));
    const body: BeaconRecordBody = {
      version: 1,
      accountId: 'synq-account:' + toBase64Url(accountDigest).slice(0, 32),
      deviceId: this.identity.deviceId,
      signingPublicKey: this.identity.signingPublicKey,
      agreementPublicKey: this.identity.agreementPublicKey,
      sequence: await this.sequences.next(this.identity.deviceId),
      createdAt: now,
      expiresAt: now + this.recordTtlMs,
      capabilities: [...new Set(capabilities)],
      endpoints: endpoints.map(e => ({ ...e }))
    };
    const signature = toBase64Url(await signBytes(this.identity, encoder.encode(canonicalJson(body))));
    const record: SignedBeaconRecord = { ...body, signature };
    if (encoder.encode(canonicalJson(record)).length > MAX_RECORD_BYTES) throw new Error('BeaconMesh record exceeds size limit');
    await Promise.all(tokens.map(token => this.directory.publish(token, record)));
    return record;
  }

  async lookup(lookupToken: string, trustedSigningKeys: ReadonlyMap<string, JsonWebKey> = new Map()): Promise<Array<{ record: SignedBeaconRecord; verification: BeaconVerification }>> {
    if (!/^[A-Za-z0-9_-]{20,128}$/.test(lookupToken)) throw new Error('Invalid BeaconMesh lookup token');
    const records = await this.directory.resolve(lookupToken);
    const unique = new Map<string, SignedBeaconRecord>();
    for (const record of records) {
      const key = record.deviceId + ':' + record.sequence;
      if (!unique.has(key)) unique.set(key, record);
    }
    const verified = await Promise.all([...unique.values()].map(async record => ({
      record,
      verification: await verifyBeaconRecord(record, trustedSigningKeys.get(record.deviceId))
    })));
    return verified.filter(item => item.verification.signatureValid && item.record.expiresAt > Date.now())
      .sort((a, b) => b.record.createdAt - a.record.createdAt);
  }
}

export async function verifyBeaconRecord(record: SignedBeaconRecord, trustedSigningKey?: JsonWebKey): Promise<BeaconVerification> {
  try {
    if (!record || record.version !== 1 || !record.deviceId || !record.accountId.startsWith('synq-account:')) return { signatureValid: false, identityTrusted: false, reason: 'Malformed record' };
    if (!Number.isSafeInteger(record.sequence) || record.sequence < 1 || !Number.isFinite(record.createdAt) || !Number.isFinite(record.expiresAt)) return { signatureValid: false, identityTrusted: false, reason: 'Invalid sequence or timestamps' };
    if (record.expiresAt <= record.createdAt || record.expiresAt - record.createdAt > 15 * 60_000 || record.createdAt > Date.now() + 30_000) return { signatureValid: false, identityTrusted: false, reason: 'Invalid record lifetime' };
    if (record.endpoints.length > MAX_ENDPOINTS || record.capabilities.length > 16) return { signatureValid: false, identityTrusted: false, reason: 'Record limits exceeded' };
    record.endpoints.forEach(validateEndpoint);
    const { signature, ...body } = record;
    const valid = await verifyBytes(record.signingPublicKey, encoder.encode(canonicalJson(body)), fromBase64Url(signature));
    if (!valid) return { signatureValid: false, identityTrusted: false, reason: 'Invalid signature' };
    if (await deriveDeviceIdFromSigningKey(record.signingPublicKey) !== record.deviceId) return { signatureValid: false, identityTrusted: false, reason: 'Device identifier does not match signing key' };\n    const trusted = trustedSigningKey ? canonicalJson(trustedSigningKey) === canonicalJson(record.signingPublicKey) : false;
    return { signatureValid: true, identityTrusted: trusted, reason: trusted ? undefined : 'Identity key is not pinned as a trusted contact' };
  } catch {
    return { signatureValid: false, identityTrusted: false, reason: 'Malformed or unverifiable record' };
  }
}

function validateEndpoint(endpoint: BeaconEndpoint): void {
  if (!endpoint || !['ipv6-tcp','ipv6-udp','udp-hole-punch','tcp-direct','socm','browser-websocket'].includes(endpoint.transport)) throw new Error('Unsupported BeaconMesh transport');
  if (typeof endpoint.address !== 'string' || endpoint.address.length > 512 || /[\r\n]/.test(endpoint.address)) throw new Error('Invalid endpoint address');
  if (!Number.isInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > 65535) throw new Error('Invalid endpoint port');
  if (!Number.isInteger(endpoint.priority) || endpoint.priority < 0 || endpoint.priority > 255) throw new Error('Invalid endpoint priority');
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
