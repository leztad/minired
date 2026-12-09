import os from "os";
import fs from "fs";
import dns from "dns";
import { execFile } from "child_process";
import { isValidHostnameOrIp, isValidIpv4 } from "../utils/networkValidators";

export interface PingPacketSample {
  seq: number;
  reachable: boolean;
  latencyMs: number | null;
  ttl: number | null;
  resolvedIp?: string;
}

export interface DnsLookupResult {
  target: string;
  dnsServers: string[];
  ipv4: string[];
  ipv6: string[];
  cnames: string[];
  ptr: string[];
  error?: string;
}

export interface TracerouteHop {
  hop: number;
  ip: string | null;
  rttMs: number | null;
  timedOut: boolean;
}

export interface TracerouteResult {
  target: string;
  resolvedIp: string | null;
  hops: TracerouteHop[];
  completed: boolean;
  method: string;
  error?: string;
}

export interface SystemInterfaceInfo {
  name: string;
  mac: string;
  ipv4: string;
  netmask: string;
  cidr: string;
  gateway: string | null;
  internal: boolean;
}

export interface SystemArpNeighbor {
  ip: string;
  mac: string;
  iface: string;
  state: string;
}

export interface SystemRouteRow {
  destination: string;
  gateway: string;
  iface: string;
  metric: string;
  raw: string;
}

export interface SystemSocketRow {
  proto: string;
  local: string;
  remote: string;
  state: string;
}

function execFilePromise(
  command: string,
  args: string[],
  timeoutMs = 2500
): Promise<{ ok: boolean; stdout: string; stderr: string; code?: string | number }> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) {
        return resolve({
          ok: false,
          stdout: stdout || "",
          stderr: stderr || err.message || "",
          code: (err as any).code
        });
      }
      resolve({ ok: true, stdout: stdout || "", stderr: stderr || "" });
    });
  });
}

export async function getDetailedPingSamples(
  target: string,
  count: number,
  packetSize: number
): Promise<{
  resolvedIp: string | null;
  ttl: number | null;
  packets: PingPacketSample[];
}> {
  if (!isValidHostnameOrIp(target)) {
    return { resolvedIp: null, ttl: null, packets: [] };
  }

  const safeCount = Math.min(10, Math.max(1, Math.round(count)));
  const safeSize = Math.min(1472, Math.max(32, Math.round(packetSize)));
  const isWindows = process.platform === "win32";

  let resolvedIp: string | null = isValidIpv4(target) ? target : null;
  if (!resolvedIp) {
    try {
      const lookupRes = await dns.promises.lookup(target, { family: 4 });
      if (lookupRes?.address) resolvedIp = lookupRes.address;
    } catch {
      // Leave null if unresolvable
    }
  }

  let detectedTtl: number | null = null;
  const packets: PingPacketSample[] = [];

  for (let seq = 1; seq <= safeCount; seq++) {
    const args = isWindows
      ? ["-n", "1", "-w", "900", "-l", String(safeSize), target]
      : ["-c", "1", "-W", "1", "-s", String(safeSize), target];

    const res = await execFilePromise("ping", args, 1600);
    const output = `${res.stdout}\n${res.stderr}`;

    const ipHeaderMatch =
      output.match(/PING\s+[^\s]+\s+\((\d{1,3}(?:\.\d{1,3}){3})\)/i) ||
      output.match(/\[(\d{1,3}(?:\.\d{1,3}){3})\]/) ||
      output.match(/bytes\s+(?:from|desde)\s+(\d{1,3}(?:\.\d{1,3}){3})/i) ||
      output.match(/Respuesta\s+desde\s+(\d{1,3}(?:\.\d{1,3}){3})/i);
    if (ipHeaderMatch?.[1]) {
      resolvedIp = ipHeaderMatch[1];
    }

    const ttlMatch = output.match(/ttl[=:](\d+)/i);
    const pktTtl = ttlMatch ? parseInt(ttlMatch[1], 10) : null;
    if (pktTtl !== null && detectedTtl === null) detectedTtl = pktTtl;

    const timeMatch =
      output.match(/time[=:<]\s*([\d.]+)\s*ms/i) ||
      output.match(/tiempo[=:<]\s*([\d.]+)\s*ms/i);

    if (res.ok && timeMatch) {
      const rtt = Math.max(1, Math.round(parseFloat(timeMatch[1])));
      packets.push({ seq, reachable: true, latencyMs: rtt, ttl: pktTtl, resolvedIp: resolvedIp || undefined });
    } else if (res.ok && /tiempo\s*<\s*1\s*ms|time\s*<\s*1\s*ms/i.test(output)) {
      packets.push({ seq, reachable: true, latencyMs: 1, ttl: pktTtl, resolvedIp: resolvedIp || undefined });
    } else {
      packets.push({ seq, reachable: false, latencyMs: null, ttl: null, resolvedIp: resolvedIp || undefined });
    }
  }

  return { resolvedIp, ttl: detectedTtl, packets };
}

export async function runRealDnsLookup(target: string): Promise<DnsLookupResult> {
  const clean = target.trim();
  const dnsServers = dns.getServers();

  if (!isValidHostnameOrIp(clean)) {
    return {
      target: clean,
      dnsServers,
      ipv4: [],
      ipv6: [],
      cnames: [],
      ptr: [],
      error: "Nombre de dominio o dirección IP inválido."
    };
  }

  if (isValidIpv4(clean)) {
    try {
      const ptr = await dns.promises.reverse(clean);
      return { target: clean, dnsServers, ipv4: [clean], ipv6: [], cnames: [], ptr };
    } catch (err: any) {
      return {
        target: clean,
        dnsServers,
        ipv4: [clean],
        ipv6: [],
        cnames: [],
        ptr: [],
        error: `No se encontró registro PTR para ${clean} (${err?.code || "NXDOMAIN"}).`
      };
    }
  }

  const [v4Res, v6Res, cnameRes, sysRes] = await Promise.allSettled([
    dns.promises.resolve4(clean),
    dns.promises.resolve6(clean),
    dns.promises.resolveCname(clean),
    dns.promises.lookup(clean, { all: true })
  ]);

  const ipv4Set = new Set<string>();
  const ipv6Set = new Set<string>();
  const cnames = cnameRes.status === "fulfilled" ? cnameRes.value : [];

  if (v4Res.status === "fulfilled") {
    v4Res.value.forEach((ip) => ipv4Set.add(ip));
  }
  if (v6Res.status === "fulfilled") {
    v6Res.value.forEach((ip) => ipv6Set.add(ip));
  }
  if (sysRes.status === "fulfilled") {
    for (const item of sysRes.value) {
      if (item.family === 4) ipv4Set.add(item.address);
      if (item.family === 6) ipv6Set.add(item.address);
    }
  }

  const ipv4 = Array.from(ipv4Set);
  const ipv6 = Array.from(ipv6Set);

  if (ipv4.length === 0 && ipv6.length === 0 && cnames.length === 0) {
    return {
      target: clean,
      dnsServers,
      ipv4,
      ipv6,
      cnames,
      ptr: [],
      error: `El servidor DNS no pudo resolver "${clean}" (NXDOMAIN / sin respuesta).`
    };
  }

  return { target: clean, dnsServers, ipv4, ipv6, cnames, ptr: [] };
}

export async function runRealTraceroute(target: string, maxHops = 12): Promise<TracerouteResult> {
  const clean = target.trim();
  if (!isValidHostnameOrIp(clean)) {
    return {
      target: clean,
      resolvedIp: null,
      hops: [],
      completed: false,
      method: "validation-error",
      error: "Destino inválido para traceroute."
    };
  }

  let resolvedIp: string | null = isValidIpv4(clean) ? clean : null;
  if (!resolvedIp) {
    try {
      const looked = await dns.promises.lookup(clean, { family: 4 });
      resolvedIp = looked.address;
    } catch {
      return {
        target: clean,
        resolvedIp: null,
        hops: [],
        completed: false,
        method: "dns-error",
        error: `No se pudo resolver el nombre de host "${clean}".`
      };
    }
  }

  const safeHops = Math.min(15, Math.max(1, maxHops));
  const isWindows = process.platform === "win32";

  if (isWindows) {
    const winRes = await execFilePromise("tracert", ["-d", "-h", String(safeHops), "-w", "700", resolvedIp], 9000);
    if (winRes.stdout) {
      const hops = parseTracerouteLines(winRes.stdout);
      const completed = hops.some((h) => h.ip === resolvedIp);
      return { target: clean, resolvedIp, hops, completed, method: "tracert" };
    }
  } else {
    const trRes = await execFilePromise("traceroute", ["-n", "-m", String(safeHops), "-w", "1", resolvedIp], 8000);
    if (trRes.code !== "ENOENT" && trRes.stdout) {
      const hops = parseTracerouteLines(trRes.stdout);
      const completed = hops.some((h) => h.ip === resolvedIp);
      return { target: clean, resolvedIp, hops, completed, method: "traceroute" };
    }

    const tpRes = await execFilePromise("tracepath", ["-n", "-m", String(safeHops), resolvedIp], 8000);
    if (tpRes.code !== "ENOENT" && tpRes.stdout) {
      const hops = parseTracerouteLines(tpRes.stdout);
      const completed = hops.some((h) => h.ip === resolvedIp);
      return { target: clean, resolvedIp, hops, completed, method: "tracepath" };
    }

    // Fallback using ping -t <ttl> when traceroute binary is absent
    const hops: TracerouteHop[] = [];
    let completed = false;
    let consecutiveTimeouts = 0;

    for (let ttl = 1; ttl <= safeHops; ttl++) {
      const started = Date.now();
      const pingHop = await execFilePromise(
        "ping",
        ["-c", "1", "-W", "1", "-t", String(ttl), resolvedIp],
        1400
      );
      const elapsed = Math.max(1, Date.now() - started);
      const out = `${pingHop.stdout}\n${pingHop.stderr}`;

      const exceededMatch = out.match(/From\s+(\d{1,3}(?:\.\d{1,3}){3})\s+.*Time to live exceeded/i);
      const replyMatch =
        out.match(/bytes from\s+(\d{1,3}(?:\.\d{1,3}){3}).*time[=:<]([\d.]+)\s*ms/i) ||
        out.match(/(\d{1,3}(?:\.\d{1,3}){3}).*ttl=\d+\s+time[=:<]([\d.]+)\s*ms/i);

      if (replyMatch) {
        const hopIp = replyMatch[1];
        const rtt = Math.max(1, Math.round(parseFloat(replyMatch[2])));
        hops.push({ hop: ttl, ip: hopIp, rttMs: rtt, timedOut: false });
        if (hopIp === resolvedIp) {
          completed = true;
          break;
        }
        consecutiveTimeouts = 0;
      } else if (exceededMatch) {
        hops.push({ hop: ttl, ip: exceededMatch[1], rttMs: elapsed, timedOut: false });
        consecutiveTimeouts = 0;
      } else {
        hops.push({ hop: ttl, ip: null, rttMs: null, timedOut: true });
        consecutiveTimeouts++;
        if (consecutiveTimeouts >= 3 && ttl >= 3) {
          break;
        }
      }
    }

    return {
      target: clean,
      resolvedIp,
      hops,
      completed,
      method: "ping-ttl"
    };
  }

  return {
    target: clean,
    resolvedIp,
    hops: [],
    completed: false,
    method: "unavailable",
    error: "La utilidad traceroute/tracert no devolvió saltos alcanzables."
  };
}

function parseTracerouteLines(stdout: string): TracerouteHop[] {
  const hops: TracerouteHop[] = [];
  for (const line of stdout.split("\n")) {
    const hopMatch = line.trim().match(/^(\d{1,2})\s+(.*)$/);
    if (!hopMatch) continue;
    const hopNum = parseInt(hopMatch[1], 10);
    const rest = hopMatch[2];
    const ipMatch = rest.match(/(\d{1,3}(?:\.\d{1,3}){3})/);
    const rttMatch = rest.match(/([\d.]+)\s*ms/i);
    if (!ipMatch && rest.includes("*")) {
      hops.push({ hop: hopNum, ip: null, rttMs: null, timedOut: true });
    } else {
      hops.push({
        hop: hopNum,
        ip: ipMatch ? ipMatch[1] : null,
        rttMs: rttMatch ? Math.max(1, Math.round(parseFloat(rttMatch[1]))) : null,
        timedOut: !ipMatch
      });
    }
  }
  return hops;
}

export async function getSystemIpConfigSnapshot(): Promise<{
  hostname: string;
  platform: string;
  dnsServers: string[];
  defaultGateway: string | null;
  interfaces: SystemInterfaceInfo[];
}> {
  const nets = os.networkInterfaces();
  const routes = await getSystemRoutesSnapshot();
  const defaultRoute = routes.find(
    (r) => r.destination === "default" || r.destination === "0.0.0.0"
  );
  const defaultGateway = defaultRoute?.gateway && defaultRoute.gateway !== "—" ? defaultRoute.gateway : null;

  const interfaces: SystemInterfaceInfo[] = [];
  for (const name of Object.keys(nets)) {
    const list = nets[name];
    if (!list) continue;
    for (const info of list) {
      if (info.family === "IPv4") {
        const ifaceRoute = routes.find((r) => r.iface === name && r.gateway !== "—" && r.gateway !== "En enlace");
        interfaces.push({
          name,
          mac: info.mac && info.mac !== "00:00:00:00:00:00" ? info.mac.toUpperCase() : "00:00:00:00:00:00",
          ipv4: info.address,
          netmask: info.netmask,
          cidr: info.cidr || `${info.address}/24`,
          gateway: info.internal ? null : ifaceRoute?.gateway || defaultGateway,
          internal: info.internal
        });
      }
    }
  }

  return {
    hostname: os.hostname(),
    platform: process.platform,
    dnsServers: dns.getServers(),
    defaultGateway,
    interfaces
  };
}

export async function getSystemArpSnapshot(): Promise<SystemArpNeighbor[]> {
  const map = new Map<string, SystemArpNeighbor>();

  if (fs.existsSync("/proc/net/arp")) {
    try {
      const raw = fs.readFileSync("/proc/net/arp", "utf8");
      for (const line of raw.split("\n").slice(1)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length >= 6) {
          const [ip, , flags, mac, , iface] = cols;
          if (mac && mac !== "00:00:00:00:00:00") {
            map.set(ip, {
              ip,
              mac: mac.toUpperCase(),
              iface: iface || "eth0",
              state: flags === "0x2" ? "REACHABLE" : flags === "0x0" ? "INCOMPLETE" : "STALE"
            });
          }
        }
      }
    } catch {
      // ignore
    }
  }

  if (process.platform === "win32") {
    const arpRes = await execFilePromise("arp", ["-a"], 2000);
    if (arpRes.stdout) {
      for (const line of arpRes.stdout.split("\n")) {
        const m = line.match(/(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-fA-F-]{17})\s+(\S+)/);
        if (m) {
          const ip = m[1];
          const mac = m[2].replace(/-/g, ":").toUpperCase();
          if (mac !== "FF:FF:FF:FF:FF:FF" && !ip.startsWith("224.") && !ip.startsWith("239.")) {
            map.set(ip, { ip, mac, iface: "LAN", state: m[3] || "DYNAMIC" });
          }
        }
      }
    }
  } else {
    const neighRes = await execFilePromise("ip", ["-4", "neigh", "show"], 2000);
    if (neighRes.stdout) {
      for (const line of neighRes.stdout.split("\n")) {
        const m = line.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+dev\s+(\S+)\s+lladdr\s+([0-9a-fA-F:]{17})\s+(\S+)/);
        if (m) {
          map.set(m[1], {
            ip: m[1],
            iface: m[2],
            mac: m[3].toUpperCase(),
            state: m[4]
          });
        }
      }
    }
  }

  return Array.from(map.values());
}

export async function getSystemRoutesSnapshot(): Promise<SystemRouteRow[]> {
  const rows: SystemRouteRow[] = [];

  if (process.platform === "win32") {
    const res = await execFilePromise("route", ["print", "-4"], 2000);
    for (const line of res.stdout.split("\n")) {
      const m = line
        .trim()
        .match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\S+)\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\d+)/);
      if (m) {
        rows.push({
          destination: `${m[1]}/${m[2]}`,
          gateway: m[3],
          iface: m[4],
          metric: m[5],
          raw: line.trim()
        });
      }
    }
    return rows;
  }

  const ipRoute = await execFilePromise("ip", ["-4", "route", "show"], 2000);
  if (ipRoute.stdout) {
    for (const line of ipRoute.stdout.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const dest = trimmed.split(/\s+/)[0] || "—";
      const viaMatch = trimmed.match(/\bvia\s+(\S+)/);
      const devMatch = trimmed.match(/\bdev\s+(\S+)/);
      const metricMatch = trimmed.match(/\bmetric\s+(\d+)/);
      rows.push({
        destination: dest,
        gateway: viaMatch ? viaMatch[1] : "En enlace",
        iface: devMatch ? devMatch[1] : "—",
        metric: metricMatch ? metricMatch[1] : "0",
        raw: trimmed
      });
    }
  }

  return rows;
}

export async function getSystemSocketsSnapshot(): Promise<SystemSocketRow[]> {
  const sockets: SystemSocketRow[] = [];

  if (process.platform === "win32") {
    const res = await execFilePromise("netstat", ["-an"], 2500);
    for (const line of res.stdout.split("\n")) {
      const cols = line.trim().split(/\s+/);
      if ((cols[0] === "TCP" || cols[0] === "UDP") && cols.length >= 3) {
        sockets.push({
          proto: cols[0],
          local: cols[1],
          remote: cols[2],
          state: cols[3] || "—"
        });
      }
    }
    return sockets.slice(0, 60);
  }

  const ssRes = await execFilePromise("ss", ["-tuna"], 2500);
  if (ssRes.stdout) {
    for (const line of ssRes.stdout.split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length >= 5) {
        sockets.push({
          proto: cols[0].toUpperCase(),
          state: cols[1],
          local: cols[4],
          remote: cols[5] || "*:*"
        });
      }
    }
    return sockets.slice(0, 60);
  }

  return sockets;
}
