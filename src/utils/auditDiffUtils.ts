import { Device } from '../types';

export interface AuditDiffMacChange {
  ip: string;
  previousMac: string;
  currentMac: string;
  previousHost: string;
  currentHost: string;
}

export interface AuditDiffMetadataChange {
  ip: string;
  mac: string;
  changes: Array<{ field: 'host' | 'vendor' | 'ubicacion' | 'estado'; before: string; after: string }>;
}

export interface AuditDiffLatencyShift {
  ip: string;
  host: string;
  previousPing: number;
  currentPing: number;
  deltaMs: number;
}

export interface AuditDiffResult {
  baselineLabel: string;
  currentLabel: string;
  generatedAt: string;
  summary: {
    baselineCount: number;
    currentCount: number;
    addedCount: number;
    removedCount: number;
    macChangedCount: number;
    metadataChangedCount: number;
    latencyShiftCount: number;
  };
  added: Device[];
  removedOrDown: Device[];
  macChanged: AuditDiffMacChange[];
  metadataChanged: AuditDiffMetadataChange[];
  latencyDelta: AuditDiffLatencyShift[];
}

const isRealMac = (mac?: string): boolean => {
  if (!mac) return false;
  const clean = mac.trim().toUpperCase();
  return Boolean(clean && clean !== '—' && clean !== '00:00:00:00:00:00');
};

export function computeAuditDiff(
  baselineDevices: Device[],
  currentDevices: Device[],
  baselineLabel: string,
  currentLabel: string
): AuditDiffResult {
  const safeBaseline = Array.isArray(baselineDevices) ? baselineDevices : [];
  const safeCurrent = Array.isArray(currentDevices) ? currentDevices : [];

  const baselineActive = safeBaseline.filter((d) => d.estado !== 'Caído');
  const currentActive = safeCurrent.filter((d) => d.estado !== 'Caído');

  const baselineByIp = new Map<string, Device>();
  const baselineByMac = new Map<string, Device>();
  for (const dev of baselineActive) {
    baselineByIp.set(dev.ip, dev);
    if (isRealMac(dev.mac)) {
      baselineByMac.set(dev.mac.toUpperCase(), dev);
    }
  }

  const currentByIp = new Map<string, Device>();
  const currentByMac = new Map<string, Device>();
  for (const dev of currentActive) {
    currentByIp.set(dev.ip, dev);
    if (isRealMac(dev.mac)) {
      currentByMac.set(dev.mac.toUpperCase(), dev);
    }
  }

  const added: Device[] = [];
  const removedOrDown: Device[] = [];
  const macChanged: AuditDiffMacChange[] = [];
  const metadataChanged: AuditDiffMetadataChange[] = [];
  const latencyDelta: AuditDiffLatencyShift[] = [];

  for (const cur of currentActive) {
    const macUpper = isRealMac(cur.mac) ? cur.mac.toUpperCase() : '';
    const prevByMac = macUpper ? baselineByMac.get(macUpper) : undefined;
    const prevByIp = baselineByIp.get(cur.ip);

    if (!prevByMac && !prevByIp) {
      added.push(cur);
      continue;
    }

    if (prevByIp && isRealMac(prevByIp.mac) && isRealMac(cur.mac)) {
      if (prevByIp.mac.toUpperCase() !== cur.mac.toUpperCase()) {
        macChanged.push({
          ip: cur.ip,
          previousMac: prevByIp.mac,
          currentMac: cur.mac,
          previousHost: prevByIp.host || '—',
          currentHost: cur.host || '—'
        });
      }
    }

    const baseRef = prevByMac || prevByIp;
    if (baseRef) {
      const changes: AuditDiffMetadataChange['changes'] = [];
      const prevHost = (baseRef.host || '—').trim();
      const curHost = (cur.host || '—').trim();
      if (prevHost !== curHost) {
        changes.push({ field: 'host', before: prevHost, after: curHost });
      }
      const prevVendor = (baseRef.vendor || '—').trim();
      const curVendor = (cur.vendor || '—').trim();
      if (prevVendor !== curVendor) {
        changes.push({ field: 'vendor', before: prevVendor, after: curVendor });
      }
      const prevLoc = (baseRef.ubicacion || '').trim();
      const curLoc = (cur.ubicacion || '').trim();
      if (prevLoc !== curLoc && (prevLoc || curLoc)) {
        changes.push({ field: 'ubicacion', before: prevLoc || 'Sin asignar', after: curLoc || 'Sin asignar' });
      }
      if (baseRef.estado !== cur.estado) {
        changes.push({ field: 'estado', before: baseRef.estado, after: cur.estado });
      }
      if (changes.length > 0) {
        metadataChanged.push({
          ip: cur.ip,
          mac: cur.mac,
          changes
        });
      }

      if (typeof baseRef.ping === 'number' && typeof cur.ping === 'number') {
        const deltaMs = cur.ping - baseRef.ping;
        if (Math.abs(deltaMs) >= 25) {
          latencyDelta.push({
            ip: cur.ip,
            host: cur.host || cur.ip,
            previousPing: baseRef.ping,
            currentPing: cur.ping,
            deltaMs
          });
        }
      }
    }
  }

  for (const prev of baselineActive) {
    const macUpper = isRealMac(prev.mac) ? prev.mac.toUpperCase() : '';
    const stillByMac = macUpper ? currentByMac.has(macUpper) : false;
    const stillByIp = currentByIp.has(prev.ip);
    if (!stillByMac && !stillByIp) {
      removedOrDown.push(prev);
    }
  }

  return {
    baselineLabel,
    currentLabel,
    generatedAt: new Date().toISOString(),
    summary: {
      baselineCount: baselineActive.length,
      currentCount: currentActive.length,
      addedCount: added.length,
      removedCount: removedOrDown.length,
      macChangedCount: macChanged.length,
      metadataChangedCount: metadataChanged.length,
      latencyShiftCount: latencyDelta.length
    },
    added,
    removedOrDown,
    macChanged,
    metadataChanged,
    latencyDelta
  };
}

export type IpamStatus = 'occupied_ok' | 'warning' | 'down' | 'conflict' | 'available';

export interface IpamEntry {
  ip: string;
  hostOctet: number;
  status: IpamStatus;
  device?: Device;
  mac?: string;
  host?: string;
  vendor?: string;
  ubicacion?: string;
  ping?: number | null;
}

export interface IpamSubnetReport {
  cidr: string;
  networkPrefix: string;
  totalHosts: number;
  occupiedCount: number;
  availableCount: number;
  warningCount: number;
  downCount: number;
  conflictCount: number;
  entries: IpamEntry[];
}

function ipToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return 0;
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function intToIp(num: number): string {
  return `${(num >>> 24) & 255}.${(num >>> 16) & 255}.${(num >>> 8) & 255}.${num & 255}`;
}

export function generateIpamSubnetEntries(subnetCidr: string, devices: Device[]): IpamSubnetReport {
  const safeDevices = Array.isArray(devices) ? devices : [];
  const cleaned = (subnetCidr || '192.168.1.0/24').trim();
  const [rawIp, rawPrefix] = cleaned.split('/');
  const prefix = Math.min(30, Math.max(16, Number(rawPrefix) || 24));

  const ipParts = (rawIp || '192.168.1.0').split('.').map(Number);
  const validIp =
    ipParts.length === 4 && !ipParts.some((n) => Number.isNaN(n) || n < 0 || n > 255)
      ? rawIp
      : '192.168.1.0';

  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const baseInt = (ipToInt(validIp) & mask) >>> 0;
  const hostBits = 32 - prefix;
  const rawTotal = Math.pow(2, hostBits);

  // For grids wider than /24, display the active /24 block (or first /24) so the UI renders 254 host cells smoothly
  let startInt = baseInt + 1;
  let endInt = baseInt + rawTotal - 2;
  if (rawTotal > 256) {
    const firstActiveInSubnet = safeDevices.find((d) => ((ipToInt(d.ip) & mask) >>> 0) === baseInt);
    const anchor24 = firstActiveInSubnet
      ? (ipToInt(firstActiveInSubnet.ip) & 0xffffff00) >>> 0
      : baseInt;
    startInt = anchor24 + 1;
    endInt = anchor24 + 254;
  }

  const byIp = new Map<string, Device[]>();
  for (const dev of safeDevices) {
    const arr = byIp.get(dev.ip) || [];
    arr.push(dev);
    byIp.set(dev.ip, arr);
  }

  const entries: IpamEntry[] = [];
  let occupiedCount = 0;
  let availableCount = 0;
  let warningCount = 0;
  let downCount = 0;
  let conflictCount = 0;

  for (let cur = startInt; cur <= endInt; cur++) {
    const ip = intToIp(cur);
    const matches = byIp.get(ip) || [];
    const hostOctet = cur & 255;

    if (matches.length === 0) {
      availableCount++;
      entries.push({ ip, hostOctet, status: 'available' });
      continue;
    }

    const primary = matches[0];
    const hasMacConflict =
      matches.length > 1 &&
      new Set(matches.map((m) => (m.mac || '').toUpperCase()).filter(isRealMac)).size > 1;

    let status: IpamStatus = 'occupied_ok';
    if (hasMacConflict) {
      status = 'conflict';
      conflictCount++;
      occupiedCount++;
    } else if (primary.estado === 'Caído') {
      status = 'down';
      downCount++;
    } else if (primary.estado === 'Advertencia') {
      status = 'warning';
      warningCount++;
      occupiedCount++;
    } else {
      status = 'occupied_ok';
      occupiedCount++;
    }

    entries.push({
      ip,
      hostOctet,
      status,
      device: primary,
      mac: primary.mac,
      host: primary.host,
      vendor: primary.vendor,
      ubicacion: primary.ubicacion,
      ping: primary.ping
    });
  }

  return {
    cidr: `${intToIp(baseInt)}/${prefix}`,
    networkPrefix: intToIp(baseInt),
    totalHosts: entries.length,
    occupiedCount,
    availableCount,
    warningCount,
    downCount,
    conflictCount,
    entries
  };
}

export function exportDhcpReservations(
  entries: IpamEntry[],
  format: 'mikrotik' | 'cisco' | 'csv'
): string {
  const activeWithMac = entries.filter(
    (e) => e.status !== 'available' && isRealMac(e.mac)
  );

  if (format === 'mikrotik') {
    const header = [
      '# RedMonitor PRO - Reservas DHCP para MikroTik RouterOS',
      `# Generado: ${new Date().toISOString()}`,
      `# Total equipos con MAC válida: ${activeWithMac.length}`,
      ''
    ];
    const lines = activeWithMac.map((e) => {
      const comment = `${e.host || 'Host'}${e.ubicacion ? ` | ${e.ubicacion}` : ''}`.replace(/"/g, "'");
      return `/ip dhcp-server lease add address=${e.ip} mac-address=${e.mac} comment="${comment}"`;
    });
    return [...header, ...lines].join('\n');
  }

  if (format === 'cisco') {
    const header = [
      '! RedMonitor PRO - Reservas DHCP Static Bindings para Cisco IOS',
      `! Generado: ${new Date().toISOString()}`,
      ''
    ];
    const blocks = activeWithMac.map((e, idx) => {
      const cleanMac = (e.mac || '').replace(/[:-]/g, '').toLowerCase();
      const ciscoMac =
        cleanMac.length === 12
          ? `${cleanMac.slice(0, 4)}.${cleanMac.slice(4, 8)}.${cleanMac.slice(8, 12)}`
          : e.mac;
      const poolName = `RM_${(e.host || `HOST_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24)}`;
      return [
        `ip dhcp pool ${poolName}`,
        ` host ${e.ip} 255.255.255.0`,
        ` hardware-address ${ciscoMac}`,
        ` client-name ${poolName}`,
        '!'
      ].join('\n');
    });
    return [...header, ...blocks].join('\n');
  }

  const csvRows = ['IP_Address,MAC_Address,Host,Vendor,Location,Status'];
  for (const e of activeWithMac) {
    csvRows.push(
      [
        e.ip,
        e.mac || '',
        `"${(e.host || '').replace(/"/g, '""')}"`,
        `"${(e.vendor || '').replace(/"/g, '""')}"`,
        `"${(e.ubicacion || '').replace(/"/g, '""')}"`,
        e.status
      ].join(',')
    );
  }
  return csvRows.join('\n');
}
