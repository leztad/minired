import { describe, it, expect } from 'vitest';
import { calculateSubnetDetails } from '../subnetMath';
import { resolveVendorByMac, isGenericVendor } from '../macUtils';
import { encryptCredentialsPayload, decryptCredentialsPayload } from '../cryptoStorage';
import { applyDeviceCustomizations, filterDevicesByChecklist } from '../deviceCustomizationUtils';
import type { Device } from '../../types';

describe('subnetMath utilities', () => {
  it('calculates valid /24 IPv4 subnet properties accurately', () => {
    const res = calculateSubnetDetails('192.168.10.42', 24);
    expect(res).not.toBeNull();
    expect(res!.netMask).toBe('255.255.255.0');
    expect(res!.wildcard).toBe('0.0.0.255');
    expect(res!.netAddr).toBe('192.168.10.0');
    expect(res!.broadAddr).toBe('192.168.10.255');
    expect(res!.usableRange).toBe('192.168.10.1 - 192.168.10.254');
    expect(res!.usableCount).toBe(254);
  });

  it('handles /31 point-to-point links and returns null for invalid IPs', () => {
    const p2p = calculateSubnetDetails('10.0.0.1', 31);
    expect(p2p).not.toBeNull();
    expect(p2p!.usableCount).toBe(0);
    expect(p2p!.usableRange).toBe('N/D (Punto a Punto)');

    expect(calculateSubnetDetails('999.168.1.1', 24)).toBeNull();
    expect(calculateSubnetDetails('not-an-ip', 24)).toBeNull();
  });
});

describe('macUtils vendor resolution', () => {
  it('resolves known OUI vendors and falls back cleanly', () => {
    expect(resolveVendorByMac('84:C8:A0:11:22:33')).toBe('Ubiquiti Networks');
    expect(resolveVendorByMac('B8:27:EB:AA:BB:CC')).toContain('Raspberry Pi');
    expect(resolveVendorByMac('AA:BB:CC:DD:EE:FF', 'NVR-HIKVISION-01', '192.168.1.40')).toContain('Hikvision');
    expect(resolveVendorByMac('00:00:00:00:00:01')).toBe('Open vSwitch SDN Controller');
    expect(resolveVendorByMac('AA:BB:CC:00:00:01', 'unknown-host', '192.168.1.1')).toBe('Gateway / Router Principal');
  });

  it('classifies generic vs specific vendors accurately', () => {
    expect(isGenericVendor(undefined)).toBe(true);
    expect(isGenericVendor('—')).toBe(true);
    expect(isGenericVendor('Dispositivo Genérico')).toBe(true);
    expect(isGenericVendor('Equipo Activo')).toBe(true);
    expect(isGenericVendor('Cisco Systems')).toBe(false);
  });
});

describe('cryptoStorage credential encryption & migration', () => {
  it('encrypts and decrypts device credentials without exposing plaintext in serialized output', async () => {
    const sample = {
      'AA:BB:CC:11:22:33': { usuario: 'admin_noc', clave: 'SuperSecretPassword!99' },
      '192.168.1.254': { usuario: 'root', clave: 'RouterKey#2026' }
    };

    const encoded = await encryptCredentialsPayload(sample);
    expect(encoded).not.toContain('SuperSecretPassword!99');
    expect(encoded).not.toContain('RouterKey#2026');

    const decoded = await decryptCredentialsPayload(encoded);
    expect(decoded).toEqual(sample);
  });

  it('transparently parses legacy plaintext JSON payloads', async () => {
    const legacy = JSON.stringify({
      '192.168.1.10': { usuario: 'operator', clave: 'legacy-password' }
    });
    const decoded = await decryptCredentialsPayload(legacy);
    expect(decoded['192.168.1.10']).toEqual({ usuario: 'operator', clave: 'legacy-password' });
    expect(await decryptCredentialsPayload(null)).toEqual({});
  });
});

describe('deviceCustomizationUtils & audit checklist filtering', () => {
  const baseDevices: Device[] = [
    {
      id: 'd1',
      ip: '192.168.1.10',
      host: 'Host-10',
      mac: '84:C8:A0:00:00:10',
      ping: 4,
      estado: 'OK',
      lastChecked: '2026-12-07',
      sensorPing: true,
      vendor: 'Dispositivo Genérico'
    },
    {
      id: 'd2',
      ip: '192.168.1.20',
      host: 'Switch-Piso2',
      mac: '—',
      ping: 15,
      estado: 'Advertencia',
      lastChecked: '2026-12-07',
      sensorPing: true,
      vendor: 'Cisco Systems'
    },
    {
      id: 'd3',
      ip: '192.168.1.30',
      host: 'Printer-Offline',
      mac: '50:3E:AA:00:00:30',
      ping: null,
      estado: 'Caído',
      lastChecked: '2026-12-07',
      sensorPing: false
    }
  ];

  it('prioritizes MAC customization over IP customization and merges credentials & locations', () => {
    const customized = applyDeviceCustomizations(baseDevices, {
      customNames: {
        '84:C8:A0:00:00:10': 'AP-Recepcion-MAC',
        '192.168.1.10': 'AP-Recepcion-IP',
        '192.168.1.20': 'Switch-Core-IP'
      },
      customVendors: {},
      customLocations: {
        '84:C8:A0:00:00:10': 'Recepción Piso 1'
      },
      customCredentials: {
        '84:C8:A0:00:00:10': { usuario: 'ubnt', clave: 'ubnt-pass' }
      },
      locationName: 'Oficina Central'
    });

    expect(customized[0].host).toBe('AP-Recepcion-MAC');
    expect(customized[0].vendor).toBe('Ubiquiti Networks');
    expect(customized[0].ubicacion).toBe('Recepción Piso 1');
    expect(customized[0].usuario).toBe('ubnt');
    expect(customized[0].clave).toBe('ubnt-pass');

    expect(customized[1].host).toBe('Switch-Core-IP');
    expect(customized[1].ubicacion).toBe('Oficina Central');
  });

  it('filters exported devices strictly by OK/Advertencia state and unchecked IDs', () => {
    const filtered = filterDevicesByChecklist(baseDevices, new Set(['d2']));
    expect(filtered.map(d => d.id)).toEqual(['d1']);
  });
});
