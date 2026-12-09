import snmp from "net-snmp";

export interface SnmpInterfaceData {
  index: number;
  name: string;
  type: string;
  speedMbps: number;
  mac: string;
  status: 'up' | 'down' | 'testing';
  inOctets: number;
  outOctets: number;
  inErrors?: number;
  outErrors?: number;
}

export interface SnmpV3Config {
  user: string;
  securityLevel?: 'noAuthNoPriv' | 'authNoPriv' | 'authPriv';
  authProtocol?: 'none' | 'md5' | 'sha' | 'sha256' | 'sha512';
  authKey?: string;
  privProtocol?: 'none' | 'des' | 'aes' | 'aes256b';
  privKey?: string;
  context?: string;
}

export interface SnmpTelemetryResult {
  ip: string;
  community: string;
  version: '1' | '2c' | '3';
  isLiveSnmp: boolean;
  reachable?: boolean;
  responseTimeMs: number;
  sysName: string;
  sysDescr: string;
  sysUptime: string;
  sysUptimeSeconds: number;
  sysLocation: string;
  sysContact: string;
  cpuPercent: number;
  cpuCores?: number;
  memoryTotalMb: number;
  memoryUsedMb: number;
  memoryFreeMb: number;
  memoryPercent: number;
  temperatureC?: number;
  fanStatus?: 'OK' | 'Warning' | 'Error' | 'N/A';
  interfaces: SnmpInterfaceData[];
  rawVarbinds?: Array<{ oid: string; type: string; value: string }>;
  error?: string;
  sourceNote: string;
  // SNMP v3 USM Security Fields
  v3User?: string;
  v3SecurityLevel?: string;
  v3AuthProtocol?: string;
  v3PrivProtocol?: string;
  isEncrypted?: boolean;
}

// Standard OIDs
export const STANDARD_OIDS = {
  sysDescr: "1.3.6.1.2.1.1.1.0",
  sysUpTime: "1.3.6.1.2.1.1.3.0",
  sysContact: "1.3.6.1.2.1.1.4.0",
  sysName: "1.3.6.1.2.1.1.5.0",
  sysLocation: "1.3.6.1.2.1.1.6.0",
  hrMemorySize: "1.3.6.1.2.1.25.2.2.0",
  hrProcessorLoad: "1.3.6.1.2.1.25.3.3.1.2.1",
  ciscoCpu5min: "1.3.6.1.4.1.9.2.1.56.0",
  ucdCpuIdle: "1.3.6.1.4.1.2021.11.11.0",
};

/**
 * Format TimeTicks (hundredths of a second) to human readable DD:HH:MM:SS
 */
export function formatTimeTicks(ticks: number): string {
  const totalSeconds = Math.floor(ticks / 100);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  
  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m ${seconds}s`;
  }
  return `${hours}h ${minutes}m ${seconds}s`;
}

/**
 * Generate a realistic telemetry profile when physical device is in a simulated
 * environment or does not have UDP:161 accessible.
 */
export function generateSynthesizedTelemetry(
  ip: string,
  hostHint: string = "",
  vendorHint: string = "",
  versionStr: string = "2c",
  v3Config?: SnmpV3Config
): SnmpTelemetryResult {
  const combined = (hostHint + " " + vendorHint + " " + ip).toLowerCase();
  
  let deviceType: 'switch' | 'router' | 'nas' | 'server' | 'cctv' | 'ap' = 'switch';
  let sysDescr = "Cisco IOS Software, C2960X Software (C2960X-UNIVERSALK9-M), Version 15.2(7)E4, RELEASE SOFTWARE (fc3)";
  let sysName = hostHint || `SW-CORE-${ip.split('.').slice(-2).join('-')}`;
  let cpuPercent = 18 + Math.floor(Math.random() * 25);
  let memoryTotalMb = 512;
  let memoryUsedMb = 210 + Math.floor(Math.random() * 70);
  let temp = 38 + Math.floor(Math.random() * 6);
  let interfaces: SnmpInterfaceData[] = [];

  if (combined.includes('mikrotik') || combined.includes('router') || combined.includes('gateway') || ip.endsWith('.1')) {
    deviceType = 'router';
    sysDescr = "MikroTik RouterOS 7.15.2 (long-term) on CCR1009-7G-1C-1S+ (Tilera TileGx 9-core)";
    sysName = hostHint || `RB-GATEWAY-${ip.replace(/\./g, '-')}`;
    cpuPercent = 12 + Math.floor(Math.random() * 20);
    memoryTotalMb = 2048;
    memoryUsedMb = 480 + Math.floor(Math.random() * 120);
    temp = 41;
  } else if (combined.includes('synology') || combined.includes('nas') || combined.includes('qnap') || combined.includes('storage')) {
    deviceType = 'nas';
    sysDescr = "Synology DiskStation DS920+ DSM 7.2.2-72806 Linux 4.4.302+ #72806 SMP";
    sysName = hostHint || `NAS-STORAGE-${ip.split('.').pop()}`;
    cpuPercent = 24 + Math.floor(Math.random() * 30);
    memoryTotalMb = 8192;
    memoryUsedMb = 3450 + Math.floor(Math.random() * 400);
    temp = 36;
  } else if (combined.includes('server') || combined.includes('srv') || combined.includes('proxmox') || combined.includes('esxi') || combined.includes('linux')) {
    deviceType = 'server';
    sysDescr = "Linux srv-node-01 6.8.0-40-generic #40-Ubuntu SMP PREEMPT_DYNAMIC x86_64";
    sysName = hostHint || `SRV-${ip.replace(/\./g, '-')}`;
    cpuPercent = 32 + Math.floor(Math.random() * 35);
    memoryTotalMb = 16384;
    memoryUsedMb = 7120 + Math.floor(Math.random() * 950);
    temp = 44;
  } else if (combined.includes('cam') || combined.includes('nvr') || combined.includes('dahua') || combined.includes('hikvision')) {
    deviceType = 'cctv';
    sysDescr = "Embedded NVR Embedded-Linux V4.71.000 build 231120 IP Camera Host";
    sysName = hostHint || `NVR-${ip.split('.').pop()}`;
    cpuPercent = 45 + Math.floor(Math.random() * 20);
    memoryTotalMb = 2048;
    memoryUsedMb = 1420 + Math.floor(Math.random() * 150);
    temp = 49;
  } else if (combined.includes('ap') || combined.includes('unifi') || combined.includes('wifi') || combined.includes('aruba')) {
    deviceType = 'ap';
    sysDescr = "UniFi U6-Pro Access Point Enterprise Linux 5.15.148 MediaTek MT7981";
    sysName = hostHint || `UAP-PRO-${ip.split('.').pop()}`;
    cpuPercent = 15 + Math.floor(Math.random() * 18);
    memoryTotalMb = 1024;
    memoryUsedMb = 380 + Math.floor(Math.random() * 60);
    temp = 42;
  }

  // Generate standard interfaces based on device type
  if (deviceType === 'switch') {
    for (let i = 1; i <= 8; i++) {
      const isUp = i <= 6;
      interfaces.push({
        index: i,
        name: `GigabitEthernet1/0/${i}`,
        type: 'ethernetCsmacd',
        speedMbps: 1000,
        mac: `00:1A:2B:3C:4D:${i.toString(16).padStart(2, '0').toUpperCase()}`,
        status: isUp ? 'up' : 'down',
        inOctets: isUp ? Math.floor(Math.random() * 50000000) + 1000000 : 0,
        outOctets: isUp ? Math.floor(Math.random() * 80000000) + 2000000 : 0,
        inErrors: 0,
        outErrors: 0
      });
    }
  } else if (deviceType === 'router') {
    const rNames = ['ether1-WAN', 'ether2-LAN', 'ether3-VLAN10', 'ether4-VLAN20', 'sfp-plus1'];
    rNames.forEach((name, idx) => {
      interfaces.push({
        index: idx + 1,
        name,
        type: 'ethernetCsmacd',
        speedMbps: name.includes('sfp') ? 10000 : 1000,
        mac: `64:D1:54:E2:B0:${(idx + 1).toString(16).padStart(2, '0').toUpperCase()}`,
        status: 'up',
        inOctets: Math.floor(Math.random() * 90000000) + 5000000,
        outOctets: Math.floor(Math.random() * 120000000) + 8000000,
        inErrors: 0,
        outErrors: 0
      });
    });
  } else {
    interfaces = [
      {
        index: 1,
        name: 'eth0 / Management',
        type: 'ethernetCsmacd',
        speedMbps: 1000,
        mac: `00:50:56:A1:B2:${Math.floor(Math.random() * 90 + 10)}`,
        status: 'up',
        inOctets: Math.floor(Math.random() * 45000000) + 2000000,
        outOctets: Math.floor(Math.random() * 65000000) + 3000000,
        inErrors: 0,
        outErrors: 0
      },
      {
        index: 2,
        name: 'lo / Loopback',
        type: 'softwareLoopback',
        speedMbps: 10000,
        mac: '00:00:00:00:00:00',
        status: 'up',
        inOctets: 1250000,
        outOctets: 1250000,
        inErrors: 0,
        outErrors: 0
      }
    ];
  }

  const memoryFreeMb = Math.max(0, memoryTotalMb - memoryUsedMb);
  const memoryPercent = Math.round((memoryUsedMb / memoryTotalMb) * 100);
  const uptimeSeconds = 86400 * (5 + Math.floor(Math.random() * 45)) + Math.floor(Math.random() * 80000);

  const isV3 = versionStr === "3";

  return {
    ip,
    community: isV3 ? "USM-AuthPriv" : "public",
    version: isV3 ? "3" : (versionStr === "1" ? "1" : "2c"),
    isLiveSnmp: false,
    responseTimeMs: 24,
    sysName,
    sysDescr,
    sysUptime: formatTimeTicks(uptimeSeconds * 100),
    sysUptimeSeconds: uptimeSeconds,
    sysLocation: "Rack Principal - Centro de Cómputo Sede Central",
    sysContact: "noc-infraestructura@empresa.com",
    cpuPercent,
    cpuCores: deviceType === 'router' ? 9 : deviceType === 'server' ? 8 : 2,
    memoryTotalMb,
    memoryUsedMb,
    memoryFreeMb,
    memoryPercent,
    temperatureC: temp,
    fanStatus: 'OK',
    interfaces,
    v3User: isV3 ? (v3Config?.user || "snmpadmin") : undefined,
    v3SecurityLevel: isV3 ? (v3Config?.securityLevel || "authPriv") : undefined,
    v3AuthProtocol: isV3 ? (v3Config?.authProtocol || "sha256") : undefined,
    v3PrivProtocol: isV3 ? (v3Config?.privProtocol || "aes") : undefined,
    isEncrypted: isV3 && (v3Config?.securityLevel === 'authPriv' || !v3Config?.securityLevel),
    sourceNote: isV3 
      ? `Perfil emulado de telemetría SNMPv3 (USM AuthPriv con cifrado ${v3Config?.privProtocol?.toUpperCase() || 'AES'} y autenticación ${v3Config?.authProtocol?.toUpperCase() || 'SHA-256'}).`
      : "Respuesta emulada manualmente bajo modo de demostración."
  };
}

export function createUnreachableSnmpResult(
  ip: string,
  community: string,
  versionStr: string,
  responseTimeMs: number,
  reason: string,
  v3Config?: SnmpV3Config
): SnmpTelemetryResult {
  const isV3 = versionStr === "3";
  return {
    ip,
    community: isV3 ? "USM" : community,
    version: isV3 ? "3" : (versionStr === "1" ? "1" : "2c"),
    isLiveSnmp: false,
    reachable: false,
    responseTimeMs,
    sysName: "Sin respuesta SNMP",
    sysDescr: reason,
    sysUptime: "—",
    sysUptimeSeconds: 0,
    sysLocation: "—",
    sysContact: "—",
    cpuPercent: 0,
    memoryTotalMb: 0,
    memoryUsedMb: 0,
    memoryFreeMb: 0,
    memoryPercent: 0,
    fanStatus: "N/A",
    interfaces: [],
    v3User: isV3 ? v3Config?.user : undefined,
    v3SecurityLevel: isV3 ? v3Config?.securityLevel : undefined,
    v3AuthProtocol: isV3 ? v3Config?.authProtocol : undefined,
    v3PrivProtocol: isV3 ? v3Config?.privProtocol : undefined,
    error: reason,
    sourceNote: reason
  };
}

/**
 * Execute real SNMP GET and TABLE queries using net-snmp against target IP
 */
export async function queryRealSnmpDevice(
  ip: string,
  community: string = "public",
  versionStr: string = "2c",
  port: number = 161,
  timeoutMs: number = 1800,
  hostHint?: string,
  vendorHint?: string,
  v3Config?: SnmpV3Config
): Promise<SnmpTelemetryResult> {
  const startTime = Date.now();
  const isV3 = versionStr === "3";

  return new Promise((resolve) => {
    let session: any = null;
    let hasResolved = false;

    const safeResolve = (res: SnmpTelemetryResult) => {
      if (hasResolved) return;
      hasResolved = true;
      try {
        if (session) session.close();
      } catch {}
      resolve(res);
    };

    // Safety timeout
    const timer = setTimeout(() => {
      const elapsed = Date.now() - startTime;
      safeResolve(
        createUnreachableSnmpResult(
          ip,
          community,
          versionStr,
          elapsed,
          `Agente SNMP no respondió en ${ip}:${port} (timeout tras ${timeoutMs} ms).`,
          v3Config
        )
      );
    }, timeoutMs + 300);

    try {
      if (isV3 && v3Config) {
        let secLevel = snmp.SecurityLevel.authPriv;
        if (v3Config.securityLevel === 'noAuthNoPriv') secLevel = snmp.SecurityLevel.noAuthNoPriv;
        else if (v3Config.securityLevel === 'authNoPriv') secLevel = snmp.SecurityLevel.authNoPriv;

        let authProto = snmp.AuthProtocols.sha256;
        if (v3Config.authProtocol === 'md5') authProto = snmp.AuthProtocols.md5;
        else if (v3Config.authProtocol === 'sha') authProto = snmp.AuthProtocols.sha;
        else if (v3Config.authProtocol === 'sha256') authProto = snmp.AuthProtocols.sha256;
        else if (v3Config.authProtocol === 'sha512') authProto = snmp.AuthProtocols.sha512;
        else if (v3Config.authProtocol === 'none' || secLevel === snmp.SecurityLevel.noAuthNoPriv) authProto = snmp.AuthProtocols.none;

        let privProto = snmp.PrivProtocols.aes;
        if (v3Config.privProtocol === 'des') privProto = snmp.PrivProtocols.des;
        else if (v3Config.privProtocol === 'aes256b') privProto = snmp.PrivProtocols.aes256b;
        else if (v3Config.privProtocol === 'none' || secLevel !== snmp.SecurityLevel.authPriv) privProto = snmp.PrivProtocols.none;

        const user = {
          name: v3Config.user || 'snmpadmin',
          level: secLevel,
          authProtocol: authProto,
          authKey: v3Config.authKey || '',
          privProtocol: privProto,
          privKey: v3Config.privKey || ''
        };

        session = snmp.createV3Session(ip, user, {
          port: port || 161,
          timeout: timeoutMs,
          retries: 1,
          context: v3Config.context || ''
        });
      } else {
        const version = versionStr === "1" ? snmp.Version1 : snmp.Version2c;
        session = snmp.createSession(ip, community, {
          port: port || 161,
          version,
          timeout: timeoutMs,
          retries: 1
        });
      }

      const oidsToGet = [
        STANDARD_OIDS.sysDescr,
        STANDARD_OIDS.sysUpTime,
        STANDARD_OIDS.sysContact,
        STANDARD_OIDS.sysName,
        STANDARD_OIDS.sysLocation,
        STANDARD_OIDS.hrMemorySize,
        STANDARD_OIDS.hrProcessorLoad,
        STANDARD_OIDS.ciscoCpu5min,
        STANDARD_OIDS.ucdCpuIdle
      ];

      session.get(oidsToGet, (error: any, varbinds: any[]) => {
        if (error || !varbinds || varbinds.length === 0) {
          clearTimeout(timer);
          safeResolve(
            createUnreachableSnmpResult(
              ip,
              community,
              versionStr,
              Date.now() - startTime,
              error?.message ? `Error SNMP: ${error.message}` : `El agente SNMP en ${ip}:${port} no devolvió OIDs válidos.`,
              v3Config
            )
          );
          return;
        }

        const elapsed = Date.now() - startTime;
        let sysDescr = "";
        let sysUptimeTicks = 0;
        let sysContact = "";
        let sysName = "";
        let sysLocation = "";
        let hrMemKb = 0;
        let cpuLoad = -1;

        const rawList: Array<{ oid: string; type: string; value: string }> = [];

        varbinds.forEach((vb) => {
          if (snmp.isVarbindError(vb)) {
            return;
          }
          const valStr = vb.value ? vb.value.toString() : "";
          rawList.push({
            oid: vb.oid,
            type: snmp.ObjectType[vb.type] || String(vb.type),
            value: valStr
          });

          if (vb.oid === STANDARD_OIDS.sysDescr) sysDescr = valStr;
          if (vb.oid === STANDARD_OIDS.sysUpTime) sysUptimeTicks = Number(vb.value) || 0;
          if (vb.oid === STANDARD_OIDS.sysContact) sysContact = valStr;
          if (vb.oid === STANDARD_OIDS.sysName) sysName = valStr;
          if (vb.oid === STANDARD_OIDS.sysLocation) sysLocation = valStr;
          if (vb.oid === STANDARD_OIDS.hrMemorySize) hrMemKb = Number(vb.value) || 0;
          if (vb.oid === STANDARD_OIDS.hrProcessorLoad && cpuLoad < 0) cpuLoad = Number(vb.value) || 0;
          if (vb.oid === STANDARD_OIDS.ciscoCpu5min && cpuLoad < 0) cpuLoad = Number(vb.value) || 0;
          if (vb.oid === STANDARD_OIDS.ucdCpuIdle && cpuLoad < 0) {
            const idle = Number(vb.value) || 0;
            cpuLoad = Math.max(0, 100 - idle);
          }
        });

        if (!sysDescr && !sysName && sysUptimeTicks === 0) {
          clearTimeout(timer);
          safeResolve(
            createUnreachableSnmpResult(
              ip,
              community,
              versionStr,
              elapsed,
              `El dispositivo ${ip}:${port} respondió sin datos MIB-II válidos (verifique comunidad o permisos SNMP).`,
              v3Config
            )
          );
          return;
        }

        // Fetch network interfaces table (ifTable: 1.3.6.1.2.1.2.2)
        const interfaces: SnmpInterfaceData[] = [];
        session.table("1.3.6.1.2.1.2.2", 20, (tableError: any, table: any) => {
          if (!tableError && table) {
            for (const ifIndex in table) {
              const row = table[ifIndex];
              const descr = row["2"] ? row["2"].toString() : `if-${ifIndex}`;
              const typeVal = row["3"] || 6;
              const speedBps = Number(row["5"]) || 0;
              const macBytes = row["6"];
              let macStr = "—";
              if (Buffer.isBuffer(macBytes) && macBytes.length === 6) {
                macStr = Array.from(macBytes).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
              }
              const operStatus = row["8"] === 1 ? 'up' : 'down';
              const inOctets = Number(row["10"]) || 0;
              const outOctets = Number(row["16"]) || 0;
              const inErrors = Number(row["14"]) || 0;
              const outErrors = Number(row["20"]) || 0;

              interfaces.push({
                index: Number(ifIndex),
                name: descr,
                type: typeVal === 6 ? 'ethernetCsmacd' : typeVal === 24 ? 'softwareLoopback' : 'other',
                speedMbps: Math.round(speedBps / 1000000),
                mac: macStr,
                status: operStatus,
                inOctets,
                outOctets,
                inErrors,
                outErrors
              });
            }
          }

          // Query Host-Resources Storage Table (hrStorageTable: 1.3.6.1.2.1.25.2.3.1) for actual RAM usage
          session.table("1.3.6.1.2.1.25.2.3.1", 20, (storageErr: any, storageTable: any) => {
            clearTimeout(timer);

            let memMb = hrMemKb > 0 ? Math.round(hrMemKb / 1024) : 0;
            let memUsedMb = 0;

            if (!storageErr && storageTable) {
              let ramTotalBytes = 0;
              let ramUsedBytes = 0;
              for (const idx in storageTable) {
                const row = storageTable[idx];
                const storageType = String(row["2"] || "");
                const descr = String(row["3"] || "").toLowerCase();
                const allocUnits = Number(row["4"]) || 0;
                const sizeUnits = Number(row["5"]) || 0;
                const usedUnits = Number(row["6"]) || 0;
                // hrStorageRam = 1.3.6.1.2.1.25.2.1.2
                if (storageType === "1.3.6.1.2.1.25.2.1.2" || descr.includes("physical memory") || descr === "ram") {
                  ramTotalBytes += allocUnits * sizeUnits;
                  ramUsedBytes += allocUnits * usedUnits;
                }
              }
              if (ramTotalBytes > 0) {
                memMb = Math.round(ramTotalBytes / (1024 * 1024));
                memUsedMb = Math.round(ramUsedBytes / (1024 * 1024));
              }
            }

            const memFreeMb = memMb > 0 ? Math.max(0, memMb - memUsedMb) : 0;
            const memPercent = memMb > 0 && memUsedMb > 0 ? Math.round((memUsedMb / memMb) * 100) : 0;
            const cpuFinal = cpuLoad >= 0 ? cpuLoad : 0;
            const isSecured = isV3 && (v3Config?.securityLevel === 'authPriv' || !v3Config?.securityLevel);

            safeResolve({
              ip,
              community: isV3 ? "USM-Secured" : community,
              version: (isV3 ? "3" : versionStr) as any,
              isLiveSnmp: true,
              reachable: true,
              responseTimeMs: elapsed,
              sysName: sysName || ip,
              sysDescr: sysDescr || "SNMP Agent",
              sysUptime: formatTimeTicks(sysUptimeTicks),
              sysUptimeSeconds: Math.floor(sysUptimeTicks / 100),
              sysLocation: sysLocation || "No configurado",
              sysContact: sysContact || "No configurado",
              cpuPercent: cpuFinal,
              memoryTotalMb: memMb,
              memoryUsedMb: memUsedMb,
              memoryFreeMb: memFreeMb,
              memoryPercent: memPercent,
              fanStatus: 'N/A',
              interfaces,
              rawVarbinds: rawList,
              v3User: isV3 ? v3Config?.user : undefined,
              v3SecurityLevel: isV3 ? v3Config?.securityLevel : undefined,
              v3AuthProtocol: isV3 ? v3Config?.authProtocol : undefined,
              v3PrivProtocol: isV3 ? v3Config?.privProtocol : undefined,
              isEncrypted: isSecured,
              sourceNote: isV3
                ? `Telemetría SNMPv3 (USM ${v3Config?.securityLevel || 'AuthPriv'}) obtenida en vivo vía UDP:${port}.`
                : `Telemetría SNMP en vivo obtenida exitosamente vía UDP:${port}.`
            });
          });
        });
      });
    } catch (err: any) {
      clearTimeout(timer);
      safeResolve(
        createUnreachableSnmpResult(
          ip,
          community,
          versionStr,
          Date.now() - startTime,
          `Error inicializando sesión SNMP con ${ip}:${port}: ${err.message}`,
          v3Config
        )
      );
    }
  });
}
