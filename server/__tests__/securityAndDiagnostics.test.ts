import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import type { Server } from 'http';
import {
  isValidIpv4,
  isValidHostnameOrIp,
  isValidMacAddress,
  extractSubnetBase,
  isBlockedLoopbackOrMetadata
} from '../utils/networkValidators';

describe('Server Security, Persistence & Network Diagnostics', () => {
  let testTempDir = '';
  let server: Server;
  let baseUrl = '';
  let validToken = '';

  let createSession: typeof import('../authMiddleware').createSession;
  let getSession: typeof import('../authMiddleware').getSession;
  let reloadSessionsFromDisk: typeof import('../authMiddleware').reloadSessionsFromDisk;
  let invalidateUserSessions: typeof import('../authMiddleware').invalidateUserSessions;
  let getUserPreferences: typeof import('../services/preferencesService').getUserPreferences;
  let updateUserPreferences: typeof import('../services/preferencesService').updateUserPreferences;

  beforeAll(async () => {
    testTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'redmonitor-test-'));
    process.env.REDMONITOR_DATA_DIR = testTempDir;

    const authMod = await import('../authMiddleware');
    createSession = authMod.createSession;
    getSession = authMod.getSession;
    reloadSessionsFromDisk = authMod.reloadSessionsFromDisk;
    invalidateUserSessions = authMod.invalidateUserSessions;

    const prefsMod = await import('../services/preferencesService');
    getUserPreferences = prefsMod.getUserPreferences;
    updateUserPreferences = prefsMod.updateUserPreferences;

    const { default: networkToolsRoutes } = await import('../routes/networkToolsRoutes');
    const { default: preferencesRoutes } = await import('../routes/preferencesRoutes');
    const { default: snmpRoutes } = await import('../routes/snmpRoutes');
    const { default: securityComplianceRoutes } = await import('../routes/securityComplianceRoutes');
    const { default: systemUpdatesRoutes } = await import('../routes/systemUpdatesRoutes');
    const { resetSlaObservationsCacheForTests } = await import('../slaReportService');
    resetSlaObservationsCacheForTests();

    validToken = createSession({
      userId: 'user-test-1',
      username: 'tester',
      fullName: 'Test Engineer',
      role: 'admin'
    });

    const app = express();
    app.use(express.json());
    app.use(networkToolsRoutes);
    app.use(preferencesRoutes);
    app.use(snmpRoutes);
    app.use(securityComplianceRoutes);
    app.use(systemUpdatesRoutes);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    delete process.env.REDMONITOR_DATA_DIR;
    if (testTempDir) {
      fs.rmSync(testTempDir, { recursive: true, force: true });
    }
  });

  describe('networkValidators', () => {
    it('validates IPv4, hostnames, MAC addresses, and subnets strictly', () => {
      expect(isValidIpv4('192.168.1.1')).toBe(true);
      expect(isValidIpv4('256.1.1.1')).toBe(false);
      expect(isValidIpv4('192.168.1.1; rm -rf /')).toBe(false);

      expect(isValidHostnameOrIp('router.local')).toBe(true);
      expect(isValidHostnameOrIp('8.8.8.8')).toBe(true);
      expect(isValidHostnameOrIp('8.8.8.8 && id')).toBe(false);
      expect(isValidHostnameOrIp('-flag')).toBe(false);

      expect(isValidMacAddress('AA:BB:CC:DD:EE:FF')).toBe(true);
      expect(isValidMacAddress('aa-bb-cc-dd-ee-ff')).toBe(true);
      expect(isValidMacAddress('ZZ:BB:CC:DD:EE:FF')).toBe(false);

      expect(extractSubnetBase('192.168.10.0/24')).toBe('192.168.10');
      expect(extractSubnetBase('10.0.5')).toBe('10.0.5');
      expect(extractSubnetBase('192.168.1.0; whoami')).toBeNull();
    });

    it('blocks loopback and cloud metadata targets on web probe', () => {
      expect(isBlockedLoopbackOrMetadata('127.0.0.1')).toBe(true);
      expect(isBlockedLoopbackOrMetadata('localhost')).toBe(true);
      expect(isBlockedLoopbackOrMetadata('169.254.169.254')).toBe(true);
      expect(isBlockedLoopbackOrMetadata('metadata.google.internal')).toBe(true);
      expect(isBlockedLoopbackOrMetadata('192.168.1.1')).toBe(false);
    });
  });

  describe('Session Disk Persistence & Invalidation', () => {
    it('persists sessions to disk across reloads and invalidates all tokens for a user', () => {
      const tokenA = createSession({
        userId: 'user-persist-test',
        username: 'admin2',
        fullName: 'Admin Two',
        role: 'admin'
      });

      reloadSessionsFromDisk();
      const restored = getSession(tokenA);
      expect(restored).not.toBeNull();
      expect(restored?.username).toBe('admin2');

      invalidateUserSessions('user-persist-test');
      reloadSessionsFromDisk();
      expect(getSession(tokenA)).toBeNull();
    });
  });

  describe('Authenticated API Enforcement & Validation', () => {
    it('rejects unauthenticated requests to operational and preference endpoints with 401', async () => {
      const checks = [
        fetch(`${baseUrl}/api/interfaces`),
        fetch(`${baseUrl}/api/preferences`),
        fetch(`${baseUrl}/api/scan-real-arp?subnet=192.168.1.0/24`),
        fetch(`${baseUrl}/api/portscan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ip: '192.168.1.1' })
        }),
        fetch(`${baseUrl}/api/tools/ping`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ip: '192.168.1.1' })
        }),
        fetch(`${baseUrl}/api/tools/nslookup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: 'localhost' })
        }),
        fetch(`${baseUrl}/api/tools/tracert`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: '127.0.0.1' })
        }),
        fetch(`${baseUrl}/api/tools/sysinfo?cmd=ipconfig`),
        fetch(`${baseUrl}/api/tools/webprobe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ip: '192.168.1.1' })
        })
      ];

      const responses = await Promise.all(checks);
      for (const res of responses) {
        expect(res.status).toBe(401);
      }
    });

    it('blocks shell metacharacters in ping, nslookup, tracert, and loopback/metadata hosts in webprobe', async () => {
      const badPing = await fetch(`${baseUrl}/api/tools/ping`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ ip: '8.8.8.8; ls' })
      });
      expect(badPing.status).toBe(400);

      const badDns = await fetch(`${baseUrl}/api/tools/nslookup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ target: 'bad host; id' })
      });
      expect(badDns.status).toBe(400);

      const badTrace = await fetch(`${baseUrl}/api/tools/tracert`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ target: '8.8.8.8 && cat /etc/passwd' })
      });
      expect(badTrace.status).toBe(400);

      const badSysinfo = await fetch(`${baseUrl}/api/tools/sysinfo?cmd=unknowncmd`, {
        headers: { Authorization: `Bearer ${validToken}` }
      });
      expect(badSysinfo.status).toBe(400);

      for (const blockedTarget of ['127.0.0.1', '169.254.169.254', 'localhost']) {
        const res = await fetch(`${baseUrl}/api/tools/webprobe`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${validToken}`
          },
          body: JSON.stringify({ ip: blockedTarget })
        });
        expect(res.status).toBe(400);
      }
    });

    it('returns detailed real ping, dns, and OS sysinfo diagnostics for authenticated requests', async () => {
      const pingRes = await fetch(`${baseUrl}/api/tools/ping`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ ip: '127.0.0.1', count: 2, size: 32 })
      });
      expect(pingRes.status).toBe(200);
      const pingData = await pingRes.json();
      expect(pingData.packetsSent).toBe(2);
      expect(pingData.resolvedIp).toBe('127.0.0.1');
      expect(Array.isArray(pingData.packetResults)).toBe(true);
      expect(pingData.packetResults.length).toBe(2);

      const dnsRes = await fetch(`${baseUrl}/api/tools/nslookup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ target: 'localhost' })
      });
      expect(dnsRes.status).toBe(200);
      const dnsData = await dnsRes.json();
      expect(dnsData.target).toBe('localhost');
      expect(Array.isArray(dnsData.dnsServers)).toBe(true);
      expect(Array.isArray(dnsData.ipv4)).toBe(true);
      expect(dnsData.ipv4.every((ip: string) => !ip.startsWith('198.51.100.'))).toBe(true);

      for (const cmd of ['ipconfig', 'arp', 'route', 'netstat']) {
        const sysRes = await fetch(`${baseUrl}/api/tools/sysinfo?cmd=${cmd}`, {
          headers: { Authorization: `Bearer ${validToken}` }
        });
        expect(sysRes.status).toBe(200);
        const sysData = await sysRes.json();
        expect(sysData.cmd).toBe(cmd);
        expect(sysData.data).toBeDefined();
      }
    });

    it('persists and retrieves per-user workspace preferences via /api/preferences', async () => {
      const saveRes = await fetch(`${baseUrl}/api/preferences`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({
          theme: 'light',
          interfaceMode: 'advanced',
          scanSpeed: 'ultra',
          locationName: 'Datacenter Norte'
        })
      });
      expect(saveRes.status).toBe(200);
      const savedData = await saveRes.json();
      expect(savedData.preferences.theme).toBe('light');
      expect(savedData.preferences.interfaceMode).toBe('advanced');

      const getRes = await fetch(`${baseUrl}/api/preferences`, {
        headers: { Authorization: `Bearer ${validToken}` }
      });
      expect(getRes.status).toBe(200);
      const fetched = await getRes.json();
      expect(fetched.preferences.scanSpeed).toBe('ultra');
      expect(fetched.preferences.locationName).toBe('Datacenter Norte');

      // Direct service helper check
      updateUserPreferences('user-direct', { theme: 'dark', locationName: 'Bodega 2' });
      expect(getUserPreferences('user-direct').locationName).toBe('Bodega 2');
    });
  });

  describe('Real Hardware Telemetry, Portscan, Speedtest, SNMP, SLA & Updates', () => {
    it('returns real OS interfaces and net-stats byte counters without fake fallbacks', async () => {
      const ifRes = await fetch(`${baseUrl}/api/interfaces`, {
        headers: { Authorization: `Bearer ${validToken}` }
      });
      expect(ifRes.status).toBe(200);
      const ifData = await ifRes.json();
      expect(Array.isArray(ifData)).toBe(true);

      const statsRes = await fetch(`${baseUrl}/api/tools/net-stats`, {
        headers: { Authorization: `Bearer ${validToken}` }
      });
      expect(statsRes.status).toBe(200);
      const statsData = await statsRes.json();
      expect(typeof statsData.timestamp).toBe('number');
      expect(typeof statsData.totalRxBytes).toBe('number');
      expect(typeof statsData.totalTxBytes).toBe('number');
      expect(Array.isArray(statsData.interfaces)).toBe(true);
    });

    it('performs genuine TCP socket portscan with isSimulated: false', async () => {
      const addr = server.address();
      const listenPort = typeof addr === 'object' && addr ? addr.port : 3000;
      const closedPort = listenPort === 65430 ? 65431 : 65430;

      const scanRes = await fetch(`${baseUrl}/api/portscan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({
          ip: '127.0.0.1',
          customPorts: [listenPort, closedPort]
        })
      });

      expect(scanRes.status).toBe(200);
      const scanData = await scanRes.json();
      expect(scanData.isSimulated).toBe(false);
      expect(Array.isArray(scanData.results)).toBe(true);

      const openEntry = scanData.results.find((r: any) => r.port === listenPort);
      const closedEntry = scanData.results.find((r: any) => r.port === closedPort);
      expect(openEntry?.status).toBe('open');
      expect(closedEntry?.status).toBe('closed');
    });

    it('serves real speedtest ping, download stream, and binary upload measurements', async () => {
      const pingRes = await fetch(`${baseUrl}/api/tools/speedtest/ping`, {
        headers: { Authorization: `Bearer ${validToken}` }
      });
      expect(pingRes.status).toBe(200);
      const pingJson = await pingRes.json();
      expect(pingJson.ok).toBe(true);

      const dlRes = await fetch(`${baseUrl}/api/tools/speedtest/download?bytes=65536`, {
        headers: { Authorization: `Bearer ${validToken}` }
      });
      expect(dlRes.status).toBe(200);
      const dlBuf = await dlRes.arrayBuffer();
      expect(dlBuf.byteLength).toBe(65536);

      const uploadPayload = new Uint8Array(65536).fill(0x5a);
      const ulRes = await fetch(`${baseUrl}/api/tools/speedtest/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          Authorization: `Bearer ${validToken}`
        },
        body: uploadPayload
      });
      expect(ulRes.status).toBe(200);
      const ulJson = await ulRes.json();
      expect(ulJson.ok).toBe(true);
      expect(ulJson.receivedBytes).toBe(65536);
      expect(typeof ulJson.mbps).toBe('number');
    });

    it('validates SNMP/OID inputs and reports unreachable state without fake data', async () => {
      const badPortRes = await fetch(`${baseUrl}/api/snmp/telemetry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ ip: '127.0.0.1', port: 99999 })
      });
      expect(badPortRes.status).toBe(400);

      const badOidRes = await fetch(`${baseUrl}/api/snmp/query-oid`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ ip: '127.0.0.1', oids: ['invalid-oid'] })
      });
      expect(badOidRes.status).toBe(400);

      const fullMapRes = await fetch(`${baseUrl}/api/topology/full-map`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ switches: [] })
      });
      expect(fullMapRes.status).toBe(200);
      const fullMapData = await fullMapRes.json();
      expect(fullMapData.switches).toEqual([]);

      const snmpUnreachRes = await fetch(`${baseUrl}/api/snmp/telemetry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ ip: '127.0.0.1', port: 65432, forceSimulate: false })
      });
      expect(snmpUnreachRes.status).toBe(200);
      const snmpJson = await snmpUnreachRes.json();
      expect(snmpJson.isLiveSnmp).toBe(false);
      expect(snmpJson.reachable).toBe(false);
      expect(snmpJson.interfaces).toEqual([]);

      const topoUnreachRes = await fetch(`${baseUrl}/api/topology/discover`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ switchIp: '127.0.0.1', port: 65432 })
      });
      expect(topoUnreachRes.status).toBe(200);
      const topoJson = await topoUnreachRes.json();
      expect(topoJson.isLiveDiscovery).toBe(false);
      expect(topoJson.reachable).toBe(false);
      expect(topoJson.ports).toEqual([]);
      expect(topoJson.neighbors).toEqual([]);
    }, 15000);

    it('records persistent real SLA observations and avoids hardcoded fake uptimes', async () => {
      const { resetSlaObservationsCacheForTests } = await import('../slaReportService');
      resetSlaObservationsCacheForTests();

      const emptyRes = await fetch(`${baseUrl}/api/sla/report`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ devices: [] })
      });
      expect(emptyRes.status).toBe(200);
      const emptyReport = await emptyRes.json();
      expect(emptyReport.observationMode).toBe('real_samples');
      expect(emptyReport.services).toEqual([]);

      const sample1 = await fetch(`${baseUrl}/api/sla/report`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({
          devices: [
            { ip: '10.0.0.1', host: 'Core GW', tipo: 'Router', estado: 'OK', ping: 2 },
            { ip: '10.0.0.2', host: 'Backup NAS', tipo: 'NAS', estado: 'Caído', ping: null }
          ]
        })
      });
      expect(sample1.status).toBe(200);
      const report1 = await sample1.json();
      expect(report1.observationMode).toBe('real_samples');
      expect(report1.services.length).toBe(2);
      const gw = report1.services.find((s: any) => s.ip === '10.0.0.1');
      const nas = report1.services.find((s: any) => s.ip === '10.0.0.2');
      expect(gw.uptime30d).toBe(100);
      expect(gw.samplesCount).toBe(1);
      expect(nas.uptime30d).toBe(0);
      expect(nas.outagesCount30d).toBe(1);
    });

    it('returns real system diagnostics, rejects OTA updates without remote repo (501), and validates SSL hosts', async () => {
      const verRes = await fetch(`${baseUrl}/api/system/version`, {
        headers: { Authorization: `Bearer ${validToken}` }
      });
      expect(verRes.status).toBe(200);
      const verJson = await verRes.json();
      expect(typeof verJson.version).toBe('string');
      expect(typeof verJson.checks?.expressListening).toBe('boolean');

      const updRes = await fetch(`${baseUrl}/api/system/check-updates`, {
        headers: { Authorization: `Bearer ${validToken}` }
      });
      expect(updRes.status).toBe(200);
      const updJson = await updRes.json();
      expect(updJson.updateSource).toBe('local');
      expect(updJson.available).toBe(false);

      const triggerRes = await fetch(`${baseUrl}/api/system/trigger-update`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ version: '9.9.9', channel: 'stable' })
      });
      expect(triggerRes.status).toBe(501);

      const badSslHost = await fetch(`${baseUrl}/api/ssl/audit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ host: '169.254.169.254', port: 443 })
      });
      expect(badSslHost.status).toBe(400);

      const badSslPort = await fetch(`${baseUrl}/api/ssl/audit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`
        },
        body: JSON.stringify({ host: 'example.com', port: 70000 })
      });
      expect(badSslPort.status).toBe(400);
    });
  });
});
