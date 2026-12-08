import { describe, expect, it, beforeEach } from 'vitest';
import { Device } from '../../types';
import {
  computeAuditDiff,
  exportDhcpReservations,
  generateIpamSubnetEntries
} from '../auditDiffUtils';
import {
  decryptPortableVault,
  encryptPortableVault,
  type PortableVaultPayload
} from '../vaultBackupUtils';
import { installApiAuthFetchInterceptor } from '../apiAuthInterceptor';

const makeDevice = (overrides: Partial<Device>): Device => ({
  id: overrides.id || 'dev-1',
  estado: overrides.estado || 'OK',
  mac: overrides.mac || 'AA:BB:CC:DD:EE:01',
  ip: overrides.ip || '192.168.1.10',
  ping: overrides.ping !== undefined ? overrides.ping : 5,
  ttl: 64,
  host: overrides.host || 'HOST-01',
  vendor: overrides.vendor || 'Ubiquiti Networks',
  ubicacion: overrides.ubicacion || 'Piso 1',
  consumoDownload: 10,
  consumoUpload: 2,
  lastChecked: '0s',
  sensorPing: true,
  segmento: overrides.segmento || '192.168.1.0/24',
  ...overrides
});

describe('computeAuditDiff', () => {
  it('detects added, removed, MAC changes, metadata changes and latency shifts', () => {
    const baseline: Device[] = [
      makeDevice({ id: '1', ip: '192.168.1.1', mac: '00:11:22:33:44:01', host: 'GW-OLD', ping: 2 }),
      makeDevice({ id: '2', ip: '192.168.1.20', mac: '00:11:22:33:44:20', host: 'PRINTER-01', ping: 8 }),
      makeDevice({ id: '3', ip: '192.168.1.50', mac: '00:11:22:33:44:50', host: 'CAM-01', ping: 4 })
    ];

    const current: Device[] = [
      // Same IP, different MAC -> possible spoofing / hardware swap
      makeDevice({ id: '1', ip: '192.168.1.1', mac: '99:88:77:66:55:01', host: 'GW-NEW', ping: 35 }),
      // Removed 192.168.1.20 (PRINTER-01)
      // Same MAC as baseline .50, moved IP and changed location + high latency
      makeDevice({ id: '3', ip: '192.168.1.50', mac: '00:11:22:33:44:50', host: 'CAM-01', ubicacion: 'Piso 2', ping: 50 }),
      // Newly added host
      makeDevice({ id: '4', ip: '192.168.1.99', mac: '00:11:22:33:44:99', host: 'ROGUE-PC', ping: 4 })
    ];

    const diff = computeAuditDiff(baseline, current, 'Base', 'Actual');
    expect(diff.summary.addedCount).toBe(1);
    expect(diff.added[0].ip).toBe('192.168.1.99');

    expect(diff.summary.removedCount).toBe(1);
    expect(diff.removedOrDown[0].ip).toBe('192.168.1.20');

    expect(diff.summary.macChangedCount).toBe(1);
    expect(diff.macChanged[0].ip).toBe('192.168.1.1');
    expect(diff.macChanged[0].previousMac).toBe('00:11:22:33:44:01');
    expect(diff.macChanged[0].currentMac).toBe('99:88:77:66:55:01');

    expect(diff.summary.metadataChangedCount).toBeGreaterThanOrEqual(2);
    expect(diff.summary.latencyShiftCount).toBe(2);
  });
});

describe('IPAM & DHCP reservation export', () => {
  it('generates /24 subnet occupancy matrix including conflicts and exports MikroTik & Cisco scripts', () => {
    const devices: Device[] = [
      makeDevice({ id: '1', ip: '192.168.10.1', mac: 'AA:BB:CC:00:00:01', host: 'ROUTER-CORE', ubicacion: 'Rack 1' }),
      makeDevice({ id: '2', ip: '192.168.10.25', mac: 'AA:BB:CC:00:00:25', host: 'AP-OFICINA', estado: 'Advertencia' }),
      makeDevice({ id: '3a', ip: '192.168.10.50', mac: 'AA:BB:CC:00:00:50', host: 'PC-A' }),
      makeDevice({ id: '3b', ip: '192.168.10.50', mac: 'AA:BB:CC:00:00:51', host: 'PC-B' })
    ];

    const report = generateIpamSubnetEntries('192.168.10.0/24', devices);
    expect(report.totalHosts).toBe(254);
    expect(report.occupiedCount).toBe(3);
    expect(report.warningCount).toBe(1);
    expect(report.conflictCount).toBe(1);
    expect(report.availableCount).toBe(251);

    const mikrotik = exportDhcpReservations(report.entries, 'mikrotik');
    expect(mikrotik).toContain('/ip dhcp-server lease add address=192.168.10.1 mac-address=AA:BB:CC:00:00:01');

    const cisco = exportDhcpReservations(report.entries, 'cisco');
    expect(cisco).toContain('ip dhcp pool RM_ROUTER-CORE');
    expect(cisco).toContain('hardware-address aabb.cc00.0001');

    const csv = exportDhcpReservations(report.entries, 'csv');
    expect(csv).toContain('192.168.10.1,AA:BB:CC:00:00:01');
  });
});

describe('Portable Encrypted Vault Backup (.rmbackup)', () => {
  beforeEach(() => {
    if (typeof window === 'undefined') {
      (globalThis as any).window = globalThis;
    }
  });

  it('encrypts and decrypts payload with PBKDF2 + AES-GCM and rejects wrong passphrase', async () => {
    const payload: PortableVaultPayload = {
      format: 'REDMONITOR_PORTABLE_VAULT_V1',
      exportedAt: '2026-12-07T00:00:00.000Z',
      localSettings: { netmonitor_theme: 'dark' },
      indexedDbData: {
        customNames: { 'AA:BB:CC:DD:EE:FF': 'Core Switch' },
        customVendors: {},
        customLocations: { '192.168.1.1': 'Datacenter' },
        savedLocations: [],
        floorPlans: [],
        auditHistory: [],
        uncheckedIds: [],
        speedtests: []
      },
      decryptedCredentials: {
        '192.168.1.1': { usuario: 'admin', clave: 'SuperSecretPassword!' }
      }
    };

    const envelope = await encryptPortableVault(payload, 'MiClaveFuerte123');
    expect(envelope.format).toBe('RM_VAULT_BACKUP_V1');
    expect(envelope.cipher).toBe('AES-GCM-256');
    expect(envelope.ciphertext).not.toContain('SuperSecretPassword!');

    const restored = await decryptPortableVault(envelope, 'MiClaveFuerte123');
    expect(restored.decryptedCredentials['192.168.1.1'].clave).toBe('SuperSecretPassword!');
    expect(restored.indexedDbData.customNames['AA:BB:CC:DD:EE:FF']).toBe('Core Switch');

    await expect(decryptPortableVault(envelope, 'ClaveIncorrecta')).rejects.toThrow();
  });
});

describe('installApiAuthFetchInterceptor', () => {
  it('safely replaces getter-only configurable fetch property without throwing TypeError', async () => {
    const calls: Array<{ url: string; auth: string | null }> = [];
    const baseFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({ url: String(input), auth: headers.get('Authorization') });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const mockWin: any = {};
    Object.defineProperty(mockWin, 'fetch', {
      get: () => baseFetch,
      configurable: true
    });

    const originalStorage = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      getItem: (k: string) => (k === 'netmonitor_auth_token' ? 'tok-123' : null)
    };

    try {
      const patched = installApiAuthFetchInterceptor(mockWin);
      expect(patched).toBe(true);
      await mockWin.fetch('/api/audit-trail');
      expect(calls).toEqual([{ url: '/api/audit-trail', auth: 'Bearer tok-123' }]);
    } finally {
      (globalThis as any).localStorage = originalStorage;
    }
  });

  it('returns false gracefully without throwing when fetch is non-configurable getter-only', () => {
    const baseFetch = async () => new Response('ok');
    const mockWin: any = {};
    Object.defineProperty(mockWin, 'fetch', {
      get: () => baseFetch,
      configurable: false
    });

    expect(() => installApiAuthFetchInterceptor(mockWin)).not.toThrow();
    expect(installApiAuthFetchInterceptor(mockWin)).toBe(false);
  });
});

