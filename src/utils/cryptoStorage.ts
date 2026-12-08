import { asyncGetItem, asyncSetItem } from './storageUtils';

export interface EncryptedCredentialEntry {
  usuario?: string;
  clave?: string;
}

export type CredentialsMap = Record<string, EncryptedCredentialEntry>;

const CRYPTO_KEY_STORAGE_KEY = 'redmonitor_vault_key_jwk_v1';
const CREDENTIALS_STORAGE_KEY = 'netmonitor_custom_credentials';
const ENVELOPE_PREFIX = 'RM_ENC_V1:';
const FALLBACK_PREFIX = 'RM_OBF_V1:';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function obfuscateXor(plain: string, secret = 'RedMonitor-LocalVault-Key-v1'): string {
  const textBytes = new TextEncoder().encode(plain);
  const keyBytes = new TextEncoder().encode(secret);
  const out = new Uint8Array(textBytes.length);
  for (let i = 0; i < textBytes.length; i++) {
    out[i] = textBytes[i] ^ keyBytes[i % keyBytes.length];
  }
  return FALLBACK_PREFIX + toBase64(out);
}

function deobfuscateXor(cipher: string, secret = 'RedMonitor-LocalVault-Key-v1'): string {
  const payload = cipher.slice(FALLBACK_PREFIX.length);
  const bytes = fromBase64(payload);
  const keyBytes = new TextEncoder().encode(secret);
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[i] = bytes[i] ^ keyBytes[i % keyBytes.length];
  }
  return new TextDecoder().decode(out);
}

async function getOrCreateAesKey(): Promise<CryptoKey | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    return null;
  }

  try {
    const storedJwk = await asyncGetItem<JsonWebKey | null>(CRYPTO_KEY_STORAGE_KEY, null);
    if (storedJwk) {
      return await window.crypto.subtle.importKey(
        'jwk',
        storedJwk,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    }

    const generated = await window.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    );
    const exported = await window.crypto.subtle.exportKey('jwk', generated);
    await asyncSetItem(CRYPTO_KEY_STORAGE_KEY, exported);
    return generated;
  } catch {
    return null;
  }
}

export async function encryptCredentialsPayload(data: CredentialsMap): Promise<string> {
  const json = JSON.stringify(data);
  const key = await getOrCreateAesKey();

  if (key && typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    try {
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const encoded = new TextEncoder().encode(json);
      const cipherBuf = await window.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        encoded
      );
      const cipherBytes = new Uint8Array(cipherBuf);
      const combined = new Uint8Array(iv.length + cipherBytes.length);
      combined.set(iv, 0);
      combined.set(cipherBytes, iv.length);
      return ENVELOPE_PREFIX + toBase64(combined);
    } catch {
      // Fallback to deterministic obfuscation when SubtleCrypto fails
    }
  }

  return obfuscateXor(json);
}

export async function decryptCredentialsPayload(raw: string | null): Promise<CredentialsMap> {
  if (!raw) return {};

  try {
    if (raw.startsWith(ENVELOPE_PREFIX)) {
      const key = await getOrCreateAesKey();
      if (!key) return {};
      const combined = fromBase64(raw.slice(ENVELOPE_PREFIX.length));
      const iv = combined.slice(0, 12);
      const cipherBytes = combined.slice(12);
      const plainBuf = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        key,
        cipherBytes
      );
      const decoded = new TextDecoder().decode(plainBuf);
      return JSON.parse(decoded) as CredentialsMap;
    }

    if (raw.startsWith(FALLBACK_PREFIX)) {
      const decoded = deobfuscateXor(raw);
      return JSON.parse(decoded) as CredentialsMap;
    }

    // Legacy plaintext JSON format: parse transparently so caller can re-encrypt on next save
    return JSON.parse(raw) as CredentialsMap;
  } catch {
    return {};
  }
}

export async function loadEncryptedCredentials(): Promise<CredentialsMap> {
  const idbVal = await asyncGetItem<string | CredentialsMap | null>(CREDENTIALS_STORAGE_KEY, null);
  if (idbVal) {
    if (typeof idbVal === 'string') {
      const parsed = await decryptCredentialsPayload(idbVal);
      if (!idbVal.startsWith(ENVELOPE_PREFIX) && !idbVal.startsWith(FALLBACK_PREFIX)) {
        await saveEncryptedCredentials(parsed);
      }
      return parsed;
    }
    // Migrate legacy plaintext object stored directly
    await saveEncryptedCredentials(idbVal);
    return idbVal;
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    const lsRaw = window.localStorage.getItem(CREDENTIALS_STORAGE_KEY);
    if (lsRaw) {
      const parsed = await decryptCredentialsPayload(lsRaw);
      if (Object.keys(parsed).length > 0 && !lsRaw.startsWith(ENVELOPE_PREFIX)) {
        await saveEncryptedCredentials(parsed);
      }
      return parsed;
    }
  }

  return {};
}

export async function saveEncryptedCredentials(map: CredentialsMap): Promise<void> {
  const encryptedEnvelope = await encryptCredentialsPayload(map);
  await asyncSetItem(CREDENTIALS_STORAGE_KEY, encryptedEnvelope);
}

export async function clearAllEncryptedCredentials(): Promise<void> {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(CREDENTIALS_STORAGE_KEY);
  }
  const { asyncRemoveItem } = await import('./storageUtils');
  await asyncRemoveItem(CREDENTIALS_STORAGE_KEY);
}
