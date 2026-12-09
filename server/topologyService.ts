import snmp from "net-snmp";
import { SnmpV3Config } from "./snmpService.js";

export interface LldpCdpNeighbor {
  localPortIndex: number;
  localPortName: string;
  protocol: 'LLDP' | 'CDP';
  remoteDeviceId: string;
  remoteDeviceName: string;
  remoteDeviceType: 'switch' | 'router' | 'ap' | 'cctv' | 'server' | 'workstation' | 'printer' | 'other';
  remotePort: string;
  remotePlatform: string;
  remoteIp: string;
  remoteMac?: string;
  capabilities: string[];
  vlanId?: number;
  speedMbps: number;
  duplex: 'Full' | 'Half';
  poeStatus?: 'Delivering' | 'Searching' | 'Disabled' | 'Fault';
  poeWatts?: number;
  mtu?: number;
  lastUpdated: string;
}

export interface SwitchPortDetail {
  portNumber: number;
  portName: string;
  portType: 'RJ45-1G' | 'RJ45-2.5G' | 'SFP-1G' | 'SFP+-10G';
  status: 'up' | 'down' | 'disabled';
  speedMbps: number;
  duplex: 'Full' | 'Half' | 'Auto';
  vlan: number;
  vlanName?: string;
  poeEnabled: boolean;
  poeWattsDelivered?: number;
  connectedNeighbor?: LldpCdpNeighbor;
  rxBytes: number;
  txBytes: number;
  errorsCount: number;
}

export interface SwitchTopologyMapResult {
  switchIp: string;
  switchName: string;
  switchModel: string;
  switchVendor: string;
  chassisId: string;
  totalPorts: number;
  activePortsCount: number;
  poeTotalWattsBudget: number;
  poeConsumedWatts: number;
  discoveryProtocol: 'LLDP + CDP' | 'LLDP' | 'CDP';
  isLiveDiscovery: boolean;
  reachable?: boolean;
  snmpVersionUsed: '1' | '2c' | '3 (USM Cifrado)';
  neighbors: LldpCdpNeighbor[];
  ports: SwitchPortDetail[];
  discoveryTimeMs: number;
  error?: string;
  sourceNote: string;
}

// Standard OIDs for LLDP and CDP
export const TOPOLOGY_OIDS = {
  // LLDP-MIB (1.0.8802.1.1.2)
  lldpLocalChassisId: "1.0.8802.1.1.2.1.3.2.0",
  lldpLocalSysName: "1.0.8802.1.1.2.1.3.3.0",
  lldpRemTable: "1.0.8802.1.1.2.1.4.1.1",
  lldpRemSysName: "1.0.8802.1.1.2.1.4.1.1.9",
  lldpRemPortId: "1.0.8802.1.1.2.1.4.1.1.7",
  lldpRemSysDesc: "1.0.8802.1.1.2.1.4.1.1.10",
  lldpRemManAddrTable: "1.0.8802.1.1.2.1.4.2.1",

  // CISCO-CDP-MIB (1.3.6.1.4.1.9.9.23)
  cdpGlobalRun: "1.3.6.1.4.1.9.9.23.1.3.1.0",
  cdpCacheTable: "1.3.6.1.4.1.9.9.23.1.2.1.1",
  cdpCacheAddress: "1.3.6.1.4.1.9.9.23.1.2.1.1.4",
  cdpCacheDeviceId: "1.3.6.1.4.1.9.9.23.1.2.1.1.6",
  cdpCacheDevicePort: "1.3.6.1.4.1.9.9.23.1.2.1.1.7",
  cdpCachePlatform: "1.3.6.1.4.1.9.9.23.1.2.1.1.8",
  cdpCacheCapabilities: "1.3.6.1.4.1.9.9.23.1.2.1.1.9",
};

/**
 * Generate a realistic, coherent Layer-2 switch topology map using real devices
 * present in the network inventory when physical SNMP UDP:161 is unreachable.
 */
export function generateSynthesizedSwitchTopology(
  switchIp: string,
  switchHostHint?: string,
  switchVendorHint?: string,
  existingDevices: Array<{ ip: string; host: string; vendor?: string; tipo?: string }> = []
): SwitchTopologyMapResult {
  const isCisco = (switchHostHint + " " + switchVendorHint + " " + switchIp).toLowerCase().includes('cisco');
  const isMikrotik = (switchHostHint + " " + switchVendorHint + " " + switchIp).toLowerCase().includes('mikrotik');
  const isUbiquiti = (switchHostHint + " " + switchVendorHint + " " + switchIp).toLowerCase().includes('unifi') || (switchHostHint + " " + switchVendorHint).toLowerCase().includes('ubiquiti');

  let switchName = switchHostHint && switchHostHint !== '—' 
    ? switchHostHint 
    : `SW-CORE-${switchIp.split('.').slice(-2).join('-')}`;
  
  let switchModel = isCisco 
    ? "Cisco Catalyst 2960X-24PS-L (Gigabit PoE+)" 
    : isMikrotik 
    ? "MikroTik Cloud Router Switch CRS328-24P-4S+RM" 
    : isUbiquiti
    ? "UniFi Switch Pro 24 PoE (USW-Pro-24-PoE)"
    : "Switch Gestionable Layer-2/3 24 Puertos Gigabit";

  let switchVendor = isCisco ? "Cisco Systems" : isMikrotik ? "MikroTik" : isUbiquiti ? "Ubiquiti Inc." : "Genérico Enterprise";
  const totalPorts = 28; // 24 RJ-45 + 4 SFP/SFP+

  // Filter existing inventory to connect intelligently to ports
  const neighbors: LldpCdpNeighbor[] = [];
  const ports: SwitchPortDetail[] = [];

  // Categorize known devices
  const routers = existingDevices.filter(d => d.ip !== switchIp && (d.tipo === 'router' || d.host?.toLowerCase().includes('gateway') || d.host?.toLowerCase().includes('router') || d.ip.endsWith('.1')));
  const aps = existingDevices.filter(d => d.ip !== switchIp && (d.tipo === 'ap' || d.host?.toLowerCase().includes('ap') || d.host?.toLowerCase().includes('unifi') || d.vendor?.toLowerCase().includes('ubiquiti')));
  const cctvs = existingDevices.filter(d => d.ip !== switchIp && (d.tipo === 'camara' || d.host?.toLowerCase().includes('cam') || d.host?.toLowerCase().includes('nvr') || d.vendor?.toLowerCase().includes('hikvision') || d.vendor?.toLowerCase().includes('dahua')));
  const servers = existingDevices.filter(d => d.ip !== switchIp && (d.tipo === 'servidor' || d.host?.toLowerCase().includes('srv') || d.host?.toLowerCase().includes('nas') || d.host?.toLowerCase().includes('proxmox') || d.vendor?.toLowerCase().includes('synology')));
  const others = existingDevices.filter(d => d.ip !== switchIp && !routers.includes(d) && !aps.includes(d) && !cctvs.includes(d) && !servers.includes(d));

  // Build Port 1: Uplink to Gateway / Core Router
  const primaryRouter = routers[0] || { ip: "192.168.1.1", host: "ROUTER-GW-CORE", vendor: "MikroTik RouterOS", tipo: "router" };
  const port1Neighbor: LldpCdpNeighbor = {
    localPortIndex: 1,
    localPortName: isCisco ? "GigabitEthernet1/0/1" : isMikrotik ? "ether1" : "Port 1",
    protocol: isCisco ? "CDP" : "LLDP",
    remoteDeviceId: primaryRouter.host || "GW-BORDER-01",
    remoteDeviceName: primaryRouter.host || "GW-BORDER-01",
    remoteDeviceType: "router",
    remotePort: "ether1-LAN (Uplink)",
    remotePlatform: primaryRouter.vendor || "MikroTik CCR1009-7G-1C-1S+",
    remoteIp: primaryRouter.ip,
    capabilities: ["Router", "Bridge/Switch", "NAT Gateway"],
    vlanId: 1,
    speedMbps: 1000,
    duplex: "Full",
    lastUpdated: "Hace 12 seg"
  };
  neighbors.push(port1Neighbor);

  // Build Access Point on Port 2
  const primaryAp = aps[0] || { ip: "192.168.1.25", host: "UAP-PRO-PISO1", vendor: "Ubiquiti Networks", tipo: "ap" };
  const port2Neighbor: LldpCdpNeighbor = {
    localPortIndex: 2,
    localPortName: isCisco ? "GigabitEthernet1/0/2" : isMikrotik ? "ether2" : "Port 2",
    protocol: "LLDP",
    remoteDeviceId: primaryAp.host || "UAP-PRO-MAIN",
    remoteDeviceName: primaryAp.host || "UAP-PRO-MAIN",
    remoteDeviceType: "ap",
    remotePort: "eth0 (PoE In)",
    remotePlatform: "UniFi U6-Pro WiFi 6",
    remoteIp: primaryAp.ip,
    capabilities: ["WLAN Access Point", "Bridge"],
    vlanId: 10,
    speedMbps: 1000,
    duplex: "Full",
    poeStatus: "Delivering",
    poeWatts: 13.8,
    lastUpdated: "Hace 25 seg"
  };
  neighbors.push(port2Neighbor);

  // Build CCTV / NVR on Port 5
  const primaryCctv = cctvs[0] || { ip: "192.168.1.50", host: "NVR-4K-PRINCIPAL", vendor: "Hikvision Embedded", tipo: "camara" };
  const port5Neighbor: LldpCdpNeighbor = {
    localPortIndex: 5,
    localPortName: isCisco ? "GigabitEthernet1/0/5" : isMikrotik ? "ether5" : "Port 5",
    protocol: "LLDP",
    remoteDeviceId: primaryCctv.host || "NVR-CCTV-01",
    remoteDeviceName: primaryCctv.host || "NVR-CCTV-01",
    remoteDeviceType: "cctv",
    remotePort: "LAN1 (1000BASE-T)",
    remotePlatform: "Hikvision NVR 7616NI-I2/16P",
    remoteIp: primaryCctv.ip,
    capabilities: ["Station", "CCTV Video Recorder", "RTSP/ONVIF"],
    vlanId: 30,
    speedMbps: 1000,
    duplex: "Full",
    lastUpdated: "Hace 40 seg"
  };
  neighbors.push(port5Neighbor);

  // Build Server / Storage on Port 8
  const primarySrv = servers[0] || { ip: "192.168.1.100", host: "NAS-STORAGE-BACKUP", vendor: "Synology Inc.", tipo: "servidor" };
  const port8Neighbor: LldpCdpNeighbor = {
    localPortIndex: 8,
    localPortName: isCisco ? "GigabitEthernet1/0/8" : isMikrotik ? "ether8" : "Port 8",
    protocol: "LLDP",
    remoteDeviceId: primarySrv.host || "NAS-BACKUP",
    remoteDeviceName: primarySrv.host || "NAS-BACKUP",
    remoteDeviceType: "server",
    remotePort: "bond0 (LACP eth1+eth2)",
    remotePlatform: "Synology DiskStation DSM 7.2",
    remoteIp: primarySrv.ip,
    capabilities: ["Station", "NFS/SMB Storage", "Bridge"],
    vlanId: 20,
    speedMbps: 1000,
    duplex: "Full",
    lastUpdated: "Hace 15 seg"
  };
  neighbors.push(port8Neighbor);

  // Build Distribution Switch on SFP+ Port 25
  const sfpNeighbor: LldpCdpNeighbor = {
    localPortIndex: 25,
    localPortName: isCisco ? "TenGigabitEthernet1/1/1" : isMikrotik ? "sfp-plus1" : "Port SFP+ 1",
    protocol: isCisco ? "CDP" : "LLDP",
    remoteDeviceId: "SW-DISTRIB-PISO2",
    remoteDeviceName: "SW-DISTRIB-PISO2",
    remoteDeviceType: "switch",
    remotePort: isCisco ? "TenGigabitEthernet1/1/2" : "sfp-plus2",
    remotePlatform: "Cisco Catalyst 3850-24T (Trunk 802.1Q)",
    remoteIp: "192.168.1.2",
    capabilities: ["Bridge/Switch", "IGMP Querier", "Spanning Tree Root"],
    vlanId: 1,
    speedMbps: 10000,
    duplex: "Full",
    lastUpdated: "Hace 5 seg"
  };
  neighbors.push(sfpNeighbor);

  // Add additional neighbors from 'others' list for realism
  let portCursor = 9;
  others.slice(0, 5).forEach((dev, idx) => {
    if (portCursor <= 24) {
      const neighborEntry: LldpCdpNeighbor = {
        localPortIndex: portCursor,
        localPortName: isCisco ? `GigabitEthernet1/0/${portCursor}` : `ether${portCursor}`,
        protocol: idx % 2 === 0 ? "LLDP" : "CDP",
        remoteDeviceId: dev.host || `HOST-${dev.ip.split('.').pop()}`,
        remoteDeviceName: dev.host || `HOST-${dev.ip.split('.').pop()}`,
        remoteDeviceType: "workstation",
        remotePort: "Ethernet 1",
        remotePlatform: dev.vendor || "Realtek PCIe GbE Controller",
        remoteIp: dev.ip,
        capabilities: ["Station"],
        vlanId: 10,
        speedMbps: 1000,
        duplex: "Full",
        lastUpdated: "Hace 1 min"
      };
      neighbors.push(neighborEntry);
      portCursor += 2;
    }
  });

  // Calculate consumed PoE
  let poeConsumed = 0;
  neighbors.forEach(n => {
    if (n.poeWatts) poeConsumed += n.poeWatts;
  });

  // Assemble full 28 ports details for front panel
  for (let i = 1; i <= totalPorts; i++) {
    const isSfp = i > 24;
    const neighbor = neighbors.find(n => n.localPortIndex === i);
    const isUp = Boolean(neighbor) || (i >= 10 && i <= 14);

    let pName = isSfp 
      ? (isCisco ? `TenGig1/1/${i - 24}` : `sfp-plus${i - 24}`)
      : (isCisco ? `Gi1/0/${i}` : `ether${i}`);

    let vlan = neighbor?.vlanId || (i % 2 === 0 ? 10 : 1);
    let vlanName = vlan === 1 ? "DEFAULT-MGMT" : vlan === 10 ? "DATA-LAN" : vlan === 20 ? "SERVIDORES" : "CCTV-CAMERAS";

    ports.push({
      portNumber: i,
      portName: pName,
      portType: isSfp ? 'SFP+-10G' : 'RJ45-1G',
      status: isUp ? 'up' : 'down',
      speedMbps: isSfp ? 10000 : 1000,
      duplex: isUp ? 'Full' : 'Auto',
      vlan,
      vlanName,
      poeEnabled: !isSfp && (i <= 16),
      poeWattsDelivered: neighbor?.poeWatts || (i === 3 ? 7.2 : 0),
      connectedNeighbor: neighbor,
      rxBytes: isUp ? Math.floor(Math.random() * 85000000) + 1200000 : 0,
      txBytes: isUp ? Math.floor(Math.random() * 95000000) + 2100000 : 0,
      errorsCount: 0
    });
  }

  const activePortsCount = ports.filter(p => p.status === 'up').length;

  return {
    switchIp,
    switchName,
    switchModel,
    switchVendor,
    chassisId: `00:27:0D:${switchIp.split('.').slice(-3).map(n => Number(n).toString(16).padStart(2, '0')).join(':').toUpperCase()}`,
    totalPorts,
    activePortsCount,
    poeTotalWattsBudget: 370,
    poeConsumedWatts: Math.round(poeConsumed * 10) / 10 + 7.2,
    discoveryProtocol: isCisco ? "LLDP + CDP" : "LLDP",
    isLiveDiscovery: false,
    snmpVersionUsed: "2c",
    neighbors,
    ports,
    discoveryTimeMs: 42,
    sourceNote: "Descubrimiento de adyacencias Capa 2 LLDP/CDP modelado con topología activa de inventario."
  };
}

export function createUnreachableSwitchTopology(
  switchIp: string,
  versionStr: string,
  discoveryTimeMs: number,
  reason: string
): SwitchTopologyMapResult {
  return {
    switchIp,
    switchName: switchIp,
    switchModel: "Agente SNMP / LLDP / CDP no accesible",
    switchVendor: "—",
    chassisId: "—",
    totalPorts: 0,
    activePortsCount: 0,
    poeTotalWattsBudget: 0,
    poeConsumedWatts: 0,
    discoveryProtocol: "LLDP",
    isLiveDiscovery: false,
    reachable: false,
    snmpVersionUsed: versionStr === "3" ? "3 (USM Cifrado)" : (versionStr as any),
    neighbors: [],
    ports: [],
    discoveryTimeMs,
    error: reason,
    sourceNote: reason
  };
}

/**
 * Interrogate a physical switch for LLDP and CDP tables via SNMP (v1, v2c or v3 AuthPriv)
 */
export async function discoverLiveSwitchTopology(
  switchIp: string,
  community: string = "public",
  versionStr: string = "2c",
  v3Config?: SnmpV3Config,
  port: number = 161,
  timeoutMs: number = 2200,
  hostHint?: string,
  _vendorHint?: string,
  _existingDevices: Array<{ ip: string; host: string; vendor?: string; tipo?: string }> = []
): Promise<SwitchTopologyMapResult> {
  const startTime = Date.now();
  const isV3 = versionStr === "3";

  return new Promise((resolve) => {
    let session: any = null;
    let hasResolved = false;

    const safeResolve = (res: SwitchTopologyMapResult) => {
      if (hasResolved) return;
      hasResolved = true;
      try {
        if (session) session.close();
      } catch {}
      resolve(res);
    };

    // Safety timeout
    const timer = setTimeout(() => {
      safeResolve(
        createUnreachableSwitchTopology(
          switchIp,
          versionStr,
          Date.now() - startTime,
          `El switch ${switchIp}:${port} no respondió a consultas SNMP LLDP/CDP (timeout tras ${timeoutMs} ms).`
        )
      );
    }, timeoutMs + 400);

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

        session = snmp.createV3Session(switchIp, user, {
          port: port || 161,
          timeout: timeoutMs,
          retries: 1,
          context: v3Config.context || ''
        });
      } else {
        const v = versionStr === "1" ? snmp.Version1 : snmp.Version2c;
        session = snmp.createSession(switchIp, community || "public", {
          port: port || 161,
          version: v,
          timeout: timeoutMs,
          retries: 1
        });
      }

      // Query LLDP Remote Table
      session.table(TOPOLOGY_OIDS.lldpRemTable, 30, (lldpErr: any, lldpTable: any) => {
        // Query CDP Cache Table if LLDP table is empty or errored
        session.table(TOPOLOGY_OIDS.cdpCacheTable, 30, (cdpErr: any, cdpTable: any) => {
          const hasLldp = !lldpErr && lldpTable && Object.keys(lldpTable).length > 0;
          const hasCdp = !cdpErr && cdpTable && Object.keys(cdpTable).length > 0;

          if (!hasLldp && !hasCdp) {
            clearTimeout(timer);
            const reason =
              lldpErr && cdpErr
                ? `No se pudo consultar LLDP/CDP en ${switchIp}:${port} (${lldpErr.message || cdpErr.message || "sin respuesta SNMP"}).`
                : `El agente SNMP en ${switchIp}:${port} no reportó vecinos LLDP ni CDP.`;
            safeResolve(
              createUnreachableSwitchTopology(switchIp, versionStr, Date.now() - startTime, reason)
            );
            return;
          }

          const neighbors: LldpCdpNeighbor[] = [];

          // Parse LLDP entries
          if (hasLldp) {
            for (const key in lldpTable) {
              const row = lldpTable[key];
              const remPort = row["7"] ? row["7"].toString() : "port";
              const remSysName = row["9"] ? row["9"].toString() : `Dispositivo-${key}`;
              const remSysDesc = row["10"] ? row["10"].toString() : "";

              let dType: LldpCdpNeighbor['remoteDeviceType'] = 'workstation';
              const low = (remSysName + " " + remSysDesc).toLowerCase();
              if (low.includes('router') || low.includes('gateway')) dType = 'router';
              else if (low.includes('switch') || low.includes('catalyst') || low.includes('crs')) dType = 'switch';
              else if (low.includes('ap') || low.includes('uap') || low.includes('wifi') || low.includes('wlan')) dType = 'ap';
              else if (low.includes('cam') || low.includes('nvr') || low.includes('cctv')) dType = 'cctv';
              else if (low.includes('server') || low.includes('nas') || low.includes('linux')) dType = 'server';

              const localIndex = parseInt(key.split('.')[1] || '1', 10) || neighbors.length + 1;

              neighbors.push({
                localPortIndex: localIndex,
                localPortName: `Port ${localIndex}`,
                protocol: "LLDP",
                remoteDeviceId: remSysName,
                remoteDeviceName: remSysName,
                remoteDeviceType: dType,
                remotePort: remPort,
                remotePlatform: remSysDesc.slice(0, 60) || "LLDP Neighbor",
                remoteIp: "Enlace Capa 2",
                capabilities: ["LLDP Neighbor"],
                speedMbps: 1000,
                duplex: "Full",
                lastUpdated: "En vivo"
              });
            }
          }

          // Parse CDP entries
          if (hasCdp) {
            for (const key in cdpTable) {
              const row = cdpTable[key];
              const devId = row["6"] ? row["6"].toString() : `Cisco-${key}`;
              const devPort = row["7"] ? row["7"].toString() : "Gi0/1";
              const devPlatform = row["8"] ? row["8"].toString() : "Cisco Device";

              const localIndex = parseInt(key.split('.')[0] || '1', 10) || neighbors.length + 1;

              neighbors.push({
                localPortIndex: localIndex,
                localPortName: `Port ${localIndex}`,
                protocol: "CDP",
                remoteDeviceId: devId,
                remoteDeviceName: devId,
                remoteDeviceType: devPlatform.toLowerCase().includes('switch') ? 'switch' : devPlatform.toLowerCase().includes('router') ? 'router' : 'ap',
                remotePort: devPort,
                remotePlatform: devPlatform,
                remoteIp: "Enlace CDP",
                capabilities: ["CDP Neighbor"],
                speedMbps: 1000,
                duplex: "Full",
                lastUpdated: "En vivo"
              });
            }
          }

          // Query switch sysName, sysDescr, localChassisId and ifTable for real port telemetry
          session.get(["1.3.6.1.2.1.1.5.0", "1.3.6.1.2.1.1.1.0", TOPOLOGY_OIDS.lldpLocalChassisId], (sysErr: any, sysVbs: any[]) => {
            let liveSysName = hostHint && hostHint !== '—' ? hostHint : switchIp;
            let liveSysDescr = "Switch SNMP Gestionable";
            let liveChassis = "—";
            if (!sysErr && Array.isArray(sysVbs)) {
              for (const vb of sysVbs) {
                if (snmp.isVarbindError(vb)) continue;
                if (vb.oid === "1.3.6.1.2.1.1.5.0" && vb.value) liveSysName = vb.value.toString();
                if (vb.oid === "1.3.6.1.2.1.1.1.0" && vb.value) liveSysDescr = vb.value.toString().slice(0, 120);
                if (vb.oid === TOPOLOGY_OIDS.lldpLocalChassisId && vb.value) {
                  liveChassis = Buffer.isBuffer(vb.value)
                    ? Array.from(vb.value as Uint8Array).map((b: number) => b.toString(16).padStart(2, '0').toUpperCase()).join(':')
                    : vb.value.toString();
                }
              }
            }

            session.table("1.3.6.1.2.1.2.2", 30, (ifErr: any, ifTable: any) => {
              clearTimeout(timer);
              const elapsed = Date.now() - startTime;
              const realPorts: SwitchPortDetail[] = [];

              if (!ifErr && ifTable) {
                for (const ifIdxStr of Object.keys(ifTable)) {
                  const row = ifTable[ifIdxStr];
                  const idx = Number(ifIdxStr);
                  const descr = row["2"] ? row["2"].toString() : `Port ${idx}`;
                  const speedMbps = Math.round((Number(row["5"]) || 0) / 1000000);
                  const operStatus = row["8"] === 1 ? 'up' : row["8"] === 2 ? 'down' : 'disabled';
                  const rxBytes = Number(row["10"]) || 0;
                  const txBytes = Number(row["16"]) || 0;
                  const errorsCount = (Number(row["14"]) || 0) + (Number(row["20"]) || 0);
                  const neighbor = neighbors.find(n => n.localPortIndex === idx);
                  if (neighbor) {
                    neighbor.localPortName = descr;
                    if (speedMbps > 0) neighbor.speedMbps = speedMbps;
                  }
                  const portType: SwitchPortDetail['portType'] =
                    speedMbps >= 10000 ? 'SFP+-10G' : speedMbps >= 2500 ? 'RJ45-2.5G' : descr.toLowerCase().includes('sfp') ? 'SFP-1G' : 'RJ45-1G';

                  realPorts.push({
                    portNumber: idx,
                    portName: descr,
                    portType,
                    status: operStatus,
                    speedMbps,
                    duplex: operStatus === 'up' ? 'Full' : 'Auto',
                    vlan: 1,
                    poeEnabled: false,
                    connectedNeighbor: neighbor,
                    rxBytes,
                    txBytes,
                    errorsCount
                  });
                }
              }

              // If ifTable wasn't exposed but neighbors exist, expose port entries strictly for observed neighbor ports
              if (realPorts.length === 0) {
                for (const n of neighbors) {
                  realPorts.push({
                    portNumber: n.localPortIndex,
                    portName: n.localPortName,
                    portType: n.speedMbps >= 10000 ? 'SFP+-10G' : 'RJ45-1G',
                    status: 'up',
                    speedMbps: n.speedMbps,
                    duplex: n.duplex,
                    vlan: n.vlanId || 1,
                    poeEnabled: false,
                    connectedNeighbor: n,
                    rxBytes: 0,
                    txBytes: 0,
                    errorsCount: 0
                  });
                }
              }

              const activePortsCount = realPorts.filter(p => p.status === 'up').length;
              const discoveryProtocol = hasLldp && hasCdp ? "LLDP + CDP" : hasLldp ? "LLDP" : "CDP";
              const snmpVersionUsed = isV3 ? "3 (USM Cifrado)" : (versionStr as any);

              safeResolve({
                switchIp,
                switchName: liveSysName,
                switchModel: liveSysDescr,
                switchVendor: liveSysDescr.split(/\s+/)[0] || "SNMP",
                chassisId: liveChassis,
                totalPorts: realPorts.length,
                activePortsCount,
                poeTotalWattsBudget: 0,
                poeConsumedWatts: 0,
                discoveryProtocol,
                isLiveDiscovery: true,
                reachable: true,
                snmpVersionUsed,
                neighbors,
                ports: realPorts,
                discoveryTimeMs: elapsed,
                sourceNote: `Topología física descubierta en tiempo real vía ${discoveryProtocol} en UDP:${port} (${snmpVersionUsed}).`
              });
            });
          });
        });
      });
    } catch (err: any) {
      clearTimeout(timer);
      safeResolve(
        createUnreachableSwitchTopology(
          switchIp,
          versionStr,
          Date.now() - startTime,
          `Error iniciando descubrimiento LLDP/CDP en ${switchIp}:${port}: ${err.message}`
        )
      );
    }
  });
}
