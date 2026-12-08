import { loadEncryptedCredentials, saveEncryptedCredentials, type EncryptedCredentialEntry } from './cryptoStorage';
import { asyncGetItem, asyncSetItem } from './storageUtils';
import type { FloorPlanData, LocationProfile } from '../types';

export interface PortableVaultPayload {
  format: 'REDMONITOR_PORTABLE_VAULT_V1';
  exportedAt: string;
  localSettings: Record<string, string>;
  indexedDbData: {
    customNames: Record<string, string>;
    customVendors: Record<string, string>;
    customLocations: Record<string, string>;
    savedLocations: LocationProfile[];
    floorPlans: FloorPlanData[];
    auditHistory: any[];
    uncheckedIds: string[];
    speedtests: any[];
  };
  decryptedCredentials: Record<string, EncryptedCredentialEntry>;
}

export interface EncryptedVaultEnvelope {
  format: 'RM_VAULT_BACKUP_V1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-GCM-256';
  salt: string;
  iv: string;
  ciphertext: string;
  exportedAt: string;
}

const SETTINGS_KEYS = [
  'netmonitor_manual_devices',
  'netmonitor_api_vendors',
  'netmonitor_configured_features',
  'netmonitor_theme',
  'netmonitor_manual_ip',
  'netmonitor_current_location'
];

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function derivePassphraseKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: 100_000,
      hash: 'SHA-256'
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function buildPortableVaultPayload(): Promise<PortableVaultPayload> {
  const localSettings: Record<string, string> = {};
  for (const key of SETTINGS_KEYS) {
    const val = localStorage.getItem(key);
    if (val !== null) {
      localSettings[key] = val;
    }
  }

  const [
    customNames,
    customVendors,
    customLocations,
    savedLocations,
    floorPlans,
    auditHistory,
    uncheckedIds,
    speedtests,
    decryptedCredentials
  ] = await Promise.all([
    asyncGetItem<Record<string, string>>('netmonitor_custom_names', {}),
    asyncGetItem<Record<string, string>>('netmonitor_custom_vendors', {}),
    asyncGetItem<Record<string, string>>('netmonitor_custom_locations', {}),
    asyncGetItem<LocationProfile[]>('netmonitor_saved_locations', []),
    asyncGetItem<FloorPlanData[]>('redmonitor_architectural_floor_plans_v1', []),
    asyncGetItem<any[]>('redmonitor_audit_history', []),
    asyncGetItem<string[]>('redmonitor_audit_unchecked_ids', []),
    asyncGetItem<any[]>('redmonitor_speedtests', []),
    loadEncryptedCredentials()
  ]);

  return {
    format: 'REDMONITOR_PORTABLE_VAULT_V1',
    exportedAt: new Date().toISOString(),
    localSettings,
    indexedDbData: {
      customNames: customNames || {},
      customVendors: customVendors || {},
      customLocations: customLocations || {},
      savedLocations: Array.isArray(savedLocations) ? savedLocations : [],
      floorPlans: Array.isArray(floorPlans) ? floorPlans : [],
      auditHistory: Array.isArray(auditHistory) ? auditHistory : [],
      uncheckedIds: Array.isArray(uncheckedIds) ? uncheckedIds : [],
      speedtests: Array.isArray(speedtests) ? speedtests : []
    },
    decryptedCredentials: decryptedCredentials || {}
  };
}

export async function encryptPortableVault(
  payload: PortableVaultPayload,
  passphrase: string
): Promise<EncryptedVaultEnvelope> {
  if (!passphrase || passphrase.trim().length < 6) {
    throw new Error('La frase de cifrado debe tener al menos 6 caracteres.');
  }

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await derivePassphraseKey(passphrase, salt);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    encoded
  );

  return {
    format: 'RM_VAULT_BACKUP_V1',
    kdf: 'PBKDF2-SHA256',
    iterations: 100_000,
    cipher: 'AES-GCM-256',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
    exportedAt: payload.exportedAt
  };
}

export async function decryptPortableVault(
  envelope: EncryptedVaultEnvelope,
  passphrase: string
): Promise<PortableVaultPayload> {
  if (!envelope || envelope.format !== 'RM_VAULT_BACKUP_V1') {
    throw new Error('El archivo no tiene el formato cifrado .rmbackup esperado.');
  }
  if (!passphrase) {
    throw new Error('Ingrese la contraseña con la que protegió este respaldo.');
  }

  try {
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const cipherBytes = base64ToBytes(envelope.ciphertext);
    const key = await derivePassphraseKey(passphrase, salt);
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      cipherBytes as unknown as BufferSource
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf));
    if (!parsed || parsed.format !== 'REDMONITOR_PORTABLE_VAULT_V1') {
      throw new Error('Contenido descifrado inválido.');
    }
    return parsed as PortableVaultPayload;
  } catch {
    throw new Error('Contraseña incorrecta o archivo de respaldo dañado.');
  }
}

export async function applyPortableVaultPayload(payload: PortableVaultPayload): Promise<void> {
  if (payload.localSettings) {
    for (const [k, v] of Object.entries(payload.localSettings)) {
      if (typeof v === 'string') {
        localStorage.setItem(k, v);
      }
    }
  }

  const idb = payload.indexedDbData;
  await Promise.all([
    asyncSetItem('netmonitor_custom_names', idb?.customNames || {}),
    asyncSetItem('netmonitor_custom_vendors', idb?.customVendors || {}),
    asyncSetItem('netmonitor_custom_locations', idb?.customLocations || {}),
    asyncSetItem('netmonitor_saved_locations', idb?.savedLocations || []),
    asyncSetItem('redmonitor_architectural_floor_plans_v1', idb?.floorPlans || []),
    asyncSetItem('redmonitor_audit_history', idb?.auditHistory || []),
    asyncSetItem('redmonitor_audit_unchecked_ids', idb?.uncheckedIds || []),
    asyncSetItem('redmonitor_speedtests', idb?.speedtests || []),
    saveEncryptedCredentials(payload.decryptedCredentials || {})
  ]);
}
