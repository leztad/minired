import { Router } from "express";
import os from "os";
import fs from "fs";
import dns from "dns";
import net from "net";
import dgram from "dgram";
import { exec } from "child_process";
import { GoogleGenAI } from "@google/genai";
import { authenticate } from "../authMiddleware";
import {
  extractSubnetBase,
  isBlockedLoopbackOrMetadata,
  isValidHostnameOrIp,
  isValidIpv4,
  isValidMacAddress
} from "../utils/networkValidators";
import {
  fetchOnlineVendor,
  generateSerialNumberForMac,
  getHostSerialNumber,
  getRealPing,
  getSystemArpEntries,
  getVendorByMac,
  probeWebInterface,
  resolveHostname,
  sweepSubnetWithSockets
} from "../services/networkDiscoveryService";

let globalUploadedDevices: any[] = [];

const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY.trim() : "";
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY" || apiKey === "") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
};

const getCpuUsage = (): { idle: number; total: number } => {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  if (!cpus || cpus.length === 0) return { idle: 0, total: 0 };
  for (const cpu of cpus) {
    if (!cpu || !cpu.times) continue;
    for (const type in cpu.times) {
      total += (cpu.times as any)[type];
    }
    idle += cpu.times.idle;
  }
  return { idle, total };
};

const getPreciseCpuPercentage = (): Promise<number> => {
  return new Promise((resolve) => {
    try {
      const start = getCpuUsage();
      setTimeout(() => {
        try {
          const end = getCpuUsage();
          const idleDiff = end.idle - start.idle;
          const totalDiff = end.total - start.total;
          if (totalDiff <= 0) return resolve(0);
          const usage = 1 - idleDiff / totalDiff;
          resolve(Math.max(1, Math.min(99, Math.round(usage * 100))));
        } catch {
          resolve(0);
        }
      }, 100);
    } catch {
      resolve(0);
    }
  });
};

const getUnixDiskStats = (): Promise<{ sizeGB: number; freeGB: number; freePercent: number; display: string }> => {
  return new Promise((resolve) => {
    exec("df -kP /", { timeout: 1500 }, (err, stdout) => {
      if (!err && stdout) {
        const dataLines = stdout.trim().split("\n").filter((l) => l.trim().length > 0);
        if (dataLines.length >= 2) {
          const targetLine = dataLines.find((l) => l.endsWith(" /")) || dataLines[dataLines.length - 1];
          const parts = targetLine.split(/\s+/);
          if (parts.length >= 6) {
            const totalK = parseInt(parts[1], 10);
            const freeK = parseInt(parts[3], 10);
            if (!isNaN(totalK) && !isNaN(freeK) && totalK > 0) {
              const sizeGB = Math.round(totalK / (1024 * 1024));
              const freeGB = Math.round(freeK / (1024 * 1024));
              const freePercent = Math.round((freeK / totalK) * 100);
              return resolve({
                sizeGB,
                freeGB,
                freePercent,
                display: `${freeGB} GB (${freePercent}% libre de ${sizeGB} GB)`
              });
            }
          }
        }
      }
      resolve({ sizeGB: 0, freeGB: 0, freePercent: 0, display: "No disponible" });
    });
  });
};

const getWindowsDiskStats = (): Promise<{ sizeGB: number; freeGB: number; freePercent: number; display: string }> => {
  return new Promise((resolve) => {
    const cmd = 'powershell -NoProfile -Command "Get-Volume -DriveLetter C | Select-Object Size, SizeRemaining | ConvertTo-Json"';
    exec(cmd, { timeout: 2200 }, (err, stdout) => {
      if (!err && stdout && stdout.trim()) {
        try {
          const diskObj = JSON.parse(stdout.trim());
          const size = diskObj?.Size || diskObj?.size;
          const freeRemaining = diskObj?.SizeRemaining || diskObj?.sizeRemaining || diskObj?.FreeSpace || diskObj?.freeSpace;
          if (size && freeRemaining) {
            const sizeGB = Math.round(size / (1024 * 1024 * 1024));
            const freeGB = Math.round(freeRemaining / (1024 * 1024 * 1024));
            const freePercent = Math.round((freeRemaining / size) * 100);
            return resolve({
              sizeGB,
              freeGB,
              freePercent,
              display: `${freeGB} GB (${freePercent}% libre de ${sizeGB} GB)`
            });
          }
        } catch {}
      }
      resolve({ sizeGB: 0, freeGB: 0, freePercent: 0, display: "No disponible" });
    });
  });
};

const getLinuxCgroupMemory = (): { totalMem: number; freeMem: number; freePercent: number } | null => {
  try {
    let limit = 0;
    let usage = 0;
    if (fs.existsSync("/sys/fs/cgroup/memory.max")) {
      const maxStr = fs.readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim();
      if (maxStr && maxStr !== "max") limit = parseInt(maxStr, 10);
    }
    if (fs.existsSync("/sys/fs/cgroup/memory.current")) {
      usage = parseInt(fs.readFileSync("/sys/fs/cgroup/memory.current", "utf8").trim(), 10);
    }
    if (!limit && fs.existsSync("/sys/fs/cgroup/memory/memory.limit_in_bytes")) {
      limit = parseInt(fs.readFileSync("/sys/fs/cgroup/memory/memory.limit_in_bytes", "utf8").trim(), 10);
    }
    if (!usage && fs.existsSync("/sys/fs/cgroup/memory/memory.usage_in_bytes")) {
      usage = parseInt(fs.readFileSync("/sys/fs/cgroup/memory/memory.usage_in_bytes", "utf8").trim(), 10);
    }
    if (limit && usage && limit > 0 && limit < 16 * 1024 * 1024 * 1024) {
      const freeMem = limit - usage;
      const freePercent = Math.max(1, Math.min(100, Math.round((freeMem / limit) * 100)));
      return { totalMem: limit, freeMem, freePercent };
    }
  } catch {}
  return null;
};

const router = Router();

router.get("/api/check-internet", authenticate, async (_req, res) => {
  try {
    const dnsResolve = new Promise<boolean>((resolve) => {
      dns.lookup("cloudflare.com", (err) => {
        resolve(!err);
      });
    });
    const timeout = new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(false), 2000);
    });
    const hasInternet = await Promise.race([dnsResolve, timeout]);
    res.json({ online: hasInternet });
  } catch (e) {
    res.json({ online: false, error: String(e) });
  }
});

router.get("/api/stability-ping", authenticate, async (req, res) => {
  const targetRaw = String(req.query.target || "8.8.8.8").trim();
  const sizeRaw = parseInt(String(req.query.size || "32"), 10) || 32;

  if (!isValidHostnameOrIp(targetRaw)) {
    return res.status(400).json({ success: false, error: "Objetivo de ping inválido" });
  }

  const size = Math.min(1472, Math.max(32, sizeRaw));
  const latency = await getRealPing(targetRaw, 1, size);

  if (latency === null) {
    return res.json({
      success: false,
      latency: null,
      target: targetRaw,
      size,
      timestamp: Date.now(),
      error: "Sin respuesta ICMP / Timeout"
    });
  }

  return res.json({
    success: true,
    latency,
    target: targetRaw,
    size,
    timestamp: Date.now()
  });
});

router.get("/api/interfaces", authenticate, (_req, res) => {
  try {
    const nets = os.networkInterfaces();
    const results: any[] = [];

    for (const name of Object.getOwnPropertyNames(nets)) {
      const netIfaces = nets[name];
      if (!netIfaces) continue;

      for (const info of netIfaces) {
        if (info.family === "IPv4" && !info.internal) {
          const ip = info.address;
          const parts = ip.split(".");
          let subnet = "192.168.1.0/24";
          if (parts.length === 4) {
            subnet = parts[0] === "172" && parts[1] === "17" ? "172.17.0.0/16" : `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
          }

          let friendlyName = `PCIe Ethernet - ${name}`;
          let netType: "LAN" | "Wi-Fi" | "Virtual" = "LAN";
          const lowerName = name.toLowerCase();

          if (lowerName.includes("wi-fi") || lowerName.includes("wifi") || lowerName.includes("wireless") || lowerName.includes("wlan") || lowerName.includes("intel") || lowerName.includes("802.11")) {
            netType = "Wi-Fi";
            friendlyName = `Intel Wi-Fi - ${name}`;
          } else if (lowerName.includes("loopback") || lowerName.includes("docker") || lowerName.includes("virtual") || lowerName.includes("vbox") || lowerName.includes("vpn") || lowerName.includes("wsl")) {
            netType = "Virtual";
            friendlyName = `Virtual Adapter - ${name}`;
          }

          const baseName = friendlyName;
          let disambigCounter = 1;
          while (results.some((r) => r.name === friendlyName)) {
            friendlyName = `${baseName} (${ip})`;
            if (results.some((r) => r.name === friendlyName)) {
              friendlyName = `${baseName} (${ip}) #${disambigCounter++}`;
            }
          }

          results.push({
            name: friendlyName,
            originalName: name,
            type: netType,
            ip,
            netmask: info.netmask,
            mac: info.mac && info.mac !== "00:00:00:00:00:00" ? info.mac.toUpperCase() : "—",
            segments: [subnet],
            subnet
          });
        }
      }
    }

    res.json(results);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/api/upload-probe-devices", authenticate, (req, res) => {
  const { devices } = req.body || {};
  if (!Array.isArray(devices)) {
    return res.status(400).json({ error: "Formato inválido. Se requiere un array de 'devices'." });
  }
  globalUploadedDevices = devices.slice(0, 512).map((d: any, index: number) => ({
    ip: typeof d.ip === "string" && isValidIpv4(d.ip) ? d.ip : `192.168.1.${100 + (index % 150)}`,
    mac:
      typeof d.mac === "string" && d.mac !== "00:00:00:00:00:00" && isValidMacAddress(d.mac)
        ? d.mac.replace(/-/g, ":").toUpperCase()
        : "00:00:00:00:00:00",
    estado: d.estado || "OK",
    ping: Number(d.ping) || 4,
    vendor: d.vendor || d.brand || d.fabricante || "Dispositivo LAN Genérico",
    hostname: d.hostname || d.host || "host-sonda"
  }));
  return res.json({ success: true, count: globalUploadedDevices.length });
});

router.post("/api/clear-probe-devices", authenticate, (_req, res) => {
  globalUploadedDevices = [];
  res.json({ success: true });
});

router.post("/api/portscan", authenticate, async (req, res) => {
  const { ip, mac, vendor, host, customPorts } = req.body || {};
  if (!ip || typeof ip !== "string" || !isValidIpv4(ip)) {
    return res.status(400).json({ error: "Se requiere una dirección IPv4 válida." });
  }

  const defaultPortsToScan = [
    { port: 21, service: "FTP", desc: "Servicio de Transferencia de Archivos (Texto Plano)", risk: "high", webConfig: false },
    { port: 22, service: "SSH", desc: "Consola Remota Segura (Linux / RouterOS)", risk: "low", webConfig: false },
    { port: 23, service: "Telnet", desc: "Consola de Administración sin Cifrado (Vulnerable)", risk: "high", webConfig: false },
    { port: 53, service: "DNS", desc: "Servidor de Nombres de Dominio / Resolver", risk: "low", webConfig: false },
    { port: 80, service: "HTTP Web Admin", desc: "Interfaz Web de Configuración HTTP", risk: "medium", webConfig: true },
    { port: 443, service: "HTTPS Web Admin", desc: "Interfaz Web de Configuración Cifrada SSL/TLS", risk: "low", webConfig: true },
    { port: 554, service: "RTSP Stream", desc: "Transmisión de Video en Vivo (Cámara IP / NVR)", risk: "medium", webConfig: false },
    { port: 631, service: "IPP (CUPS)", desc: "Protocolo de Impresión en Red", risk: "low", webConfig: false },
    { port: 1883, service: "MQTT", desc: "Broker IoT Domótico / Sensores", risk: "medium", webConfig: false },
    { port: 3306, service: "MySQL / MariaDB", desc: "Puerto de Base de Datos SQL", risk: "high", webConfig: false },
    { port: 3389, service: "RDP", desc: "Escritorio Remoto de Windows", risk: "medium", webConfig: false },
    { port: 5432, service: "PostgreSQL", desc: "Puerto de Base de Datos PostgreSQL", risk: "high", webConfig: false },
    { port: 5900, service: "VNC", desc: "Control de Pantalla Gráfica Remota", risk: "medium", webConfig: false },
    { port: 8080, service: "HTTP-ALT / Web Proxy", desc: "Panel Web Alternativo / Contenedor / Gateway", risk: "medium", webConfig: true },
    { port: 8443, service: "HTTPS-ALT / UniFi", desc: "Panel Web Seguro Alternativo / Dashboard", risk: "low", webConfig: true },
    { port: 9100, service: "RAW Print JetDirect", desc: "Puerto de Impresora Directo", risk: "low", webConfig: false }
  ];

  const defaultPortsMap = new Map(defaultPortsToScan.map((p) => [p.port, p]));

  const ports =
    Array.isArray(customPorts) && customPorts.length > 0
      ? customPorts
          .map((item: any) => {
            const portNum = typeof item === "number" || typeof item === "string" ? Number(item) : Number(item?.port);
            if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
            const known = defaultPortsMap.get(portNum);
            return {
              port: portNum,
              service: (typeof item === "object" && item?.service) || known?.service || `TCP-${portNum}`,
              desc: (typeof item === "object" && item?.desc) || known?.desc || `Puerto TCP ${portNum}`,
              risk: (typeof item === "object" && item?.risk) || known?.risk || "low",
              webConfig: typeof item === "object" && typeof item?.webConfig === "boolean" ? item.webConfig : known?.webConfig || [80, 443, 8080, 8443].includes(portNum)
            };
          })
          .filter(Boolean)
          .slice(0, 64)
      : defaultPortsToScan;

  const testPort = (targetIp: string, portObj: any): Promise<any> => {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      let status: "open" | "closed" = "closed";
      let banner = "";
      socket.setTimeout(350);

      socket.on("connect", () => {
        status = "open";
        if (portObj.port === 80 || portObj.port === 8080) {
          socket.write("HEAD / HTTP/1.0\r\nHost: " + targetIp + "\r\n\r\n");
        } else if (portObj.port === 21 || portObj.port === 22 || portObj.port === 23) {
          setTimeout(() => socket.destroy(), 180);
        } else {
          socket.destroy();
        }
      });

      socket.on("data", (data) => {
        banner = data.toString("utf8").substring(0, 120).replace(/[\r\n]+/g, " ");
        socket.destroy();
      });

      socket.on("timeout", () => socket.destroy());
      socket.on("error", () => socket.destroy());

      socket.on("close", () => {
        resolve({
          ...portObj,
          webConfigurable: !!portObj.webConfig,
          status,
          banner: banner.trim() || (status === "open" ? "Servicio TCP Activo" : "")
        });
      });

      try {
        socket.connect(Number(portObj.port), targetIp);
      } catch {
        resolve({ ...portObj, webConfigurable: !!portObj.webConfig, status: "closed", banner: "" });
      }
    });
  };

  try {
    const startTime = Date.now();
    const results = await Promise.all(ports.map((p: any) => testPort(ip, p)));
    const elapsedMs = Date.now() - startTime;
    const realOpenPorts = results.filter((r) => r.status === "open");
    const hasHighRisk = realOpenPorts.some((r) => r.risk === "high");
    const hasMediumRisk = realOpenPorts.some((r) => r.risk === "medium");
    const securityLevel = hasHighRisk ? "high_risk" : hasMediumRisk ? "medium_risk" : "safe";
    const webPort = realOpenPorts.find((r) => r.webConfig || r.webConfigurable);
    const hasWebInterface = !!webPort;
    const recommendedWebUrl = webPort
      ? `${webPort.port === 443 || webPort.port === 8443 ? "https" : "http"}://${ip}${webPort.port === 80 || webPort.port === 443 ? "" : `:${webPort.port}`}`
      : null;

    return res.json({
      ip,
      mac: mac || "—",
      vendor: vendor || "Dispositivo Local",
      scanTimeMs: elapsedMs,
      openCount: realOpenPorts.length,
      totalScanned: results.length,
      securityLevel,
      hasWebInterface,
      recommendedWebUrl,
      ports: results,
      results,
      isSimulated: false
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Error durante el escaneo de puertos: " + err.message });
  }
});

router.post("/api/tools/wol", authenticate, (req, res) => {
  const { mac, ip } = req.body || {};
  if (!mac || typeof mac !== "string" || !isValidMacAddress(mac)) {
    return res.status(400).json({ error: "Dirección MAC inválida. Debe contener 12 caracteres hexadecimales." });
  }

  const cleanMac = mac.replace(/[:-]/g, "").toUpperCase();
  try {
    const magicBuffer = Buffer.alloc(102);
    for (let i = 0; i < 6; i++) magicBuffer[i] = 0xff;
    const macBytes = Buffer.from(cleanMac, "hex");
    for (let i = 0; i < 16; i++) macBytes.copy(magicBuffer, 6 + i * 6);

    const client = dgram.createSocket("udp4");
    client.bind(() => {
      client.setBroadcast(true);
      client.send(magicBuffer, 0, magicBuffer.length, 9, "255.255.255.255", () => {
        client.send(magicBuffer, 0, magicBuffer.length, 7, "255.255.255.255", () => {
          client.close();
        });
      });
    });

    res.json({
      success: true,
      targetMac: mac,
      targetIp: ip && isValidIpv4(String(ip)) ? ip : "Broadcast 255.255.255.255",
      sentAt: new Date().toLocaleTimeString(),
      message: `Paquete Mágico Wake-on-LAN (102 bytes) enviado a ${mac}.`
    });
  } catch (err: any) {
    res.status(500).json({ error: "Error al enviar el paquete WoL: " + err.message });
  }
});

// Honest Ping Tool (No fabricated latencies or fake 0% loss when ICMP fails!)
router.post("/api/tools/ping", authenticate, async (req, res) => {
  const { ip, count, size } = req.body || {};
  if (!ip || typeof ip !== "string" || !isValidHostnameOrIp(ip)) {
    return res.status(400).json({ error: "Se requiere una dirección IP o hostname válido." });
  }

  const pingsCount = Math.min(10, Math.max(1, Number(count) || 4));
  const packetSize = Math.min(1472, Math.max(32, Number(size) || 32));
  const { getDetailedPingSamples } = await import("../services/networkCmdService");
  const details = await getDetailedPingSamples(ip, pingsCount, packetSize);

  const samples = details.packets
    .filter((p) => p.reachable && typeof p.latencyMs === "number")
    .map((p) => p.latencyMs as number);
  const lost = pingsCount - samples.length;

  const packetLossPercent = Math.round((lost / pingsCount) * 100);
  const minPing = samples.length > 0 ? Math.min(...samples) : null;
  const maxPing = samples.length > 0 ? Math.max(...samples) : null;
  const avgPing = samples.length > 0 ? Math.round(samples.reduce((a, b) => a + b, 0) / samples.length) : null;
  const jitter = minPing !== null && maxPing !== null ? Math.abs(maxPing - minPing) : null;
  const reachable = samples.length > 0;

  let status = "Sin Respuesta ICMP";
  if (reachable && avgPing !== null) {
    if (lost > 0) status = "Pérdida Parcial de Paquetes";
    else status = avgPing < 100 ? "Óptimo" : "Latencia Degradada";
  }

  res.json({
    ip,
    resolvedIp: details.resolvedIp,
    ttl: details.ttl,
    packetSize,
    reachable,
    packetsSent: pingsCount,
    packetsReceived: samples.length,
    packetLossPercent,
    minPing,
    maxPing,
    avgPing,
    jitter,
    samples,
    packetResults: details.packets,
    status
  });
});

router.post("/api/tools/nslookup", authenticate, async (req, res) => {
  const { target } = req.body || {};
  if (!target || typeof target !== "string" || !isValidHostnameOrIp(target)) {
    return res.status(400).json({ error: "Se requiere un dominio o IPv4 válido." });
  }
  const { runRealDnsLookup } = await import("../services/networkCmdService");
  const result = await runRealDnsLookup(target);
  return res.json(result);
});

router.post("/api/tools/tracert", authenticate, async (req, res) => {
  const { target, maxHops } = req.body || {};
  if (!target || typeof target !== "string" || !isValidHostnameOrIp(target)) {
    return res.status(400).json({ error: "Se requiere un dominio o dirección IP válida." });
  }
  const { runRealTraceroute } = await import("../services/networkCmdService");
  const result = await runRealTraceroute(target, Number(maxHops) || 12);
  return res.json(result);
});

router.get("/api/tools/sysinfo", authenticate, async (req, res) => {
  const cmd = String(req.query.cmd || "ipconfig").toLowerCase();
  const {
    getSystemIpConfigSnapshot,
    getSystemArpSnapshot,
    getSystemRoutesSnapshot,
    getSystemSocketsSnapshot
  } = await import("../services/networkCmdService");

  if (cmd === "ipconfig" || cmd === "ifconfig") {
    return res.json({ cmd, data: await getSystemIpConfigSnapshot() });
  }
  if (cmd === "arp") {
    return res.json({ cmd, data: await getSystemArpSnapshot() });
  }
  if (cmd === "route") {
    return res.json({ cmd, data: await getSystemRoutesSnapshot() });
  }
  if (cmd === "netstat") {
    return res.json({ cmd, data: await getSystemSocketsSnapshot() });
  }
  return res.status(400).json({ error: "Subcomando sysinfo no soportado. Use ipconfig, arp, route o netstat." });
});

// Honest Web Probe (No hardcoded 200 OK when unreachable, and blocks loopback/metadata targets)
router.post("/api/tools/webprobe", authenticate, async (req, res) => {
  const { ip } = req.body || {};
  if (!ip || typeof ip !== "string" || !isValidHostnameOrIp(ip)) {
    return res.status(400).json({ error: "Se requiere una dirección IP o hostname válido." });
  }
  if (isBlockedLoopbackOrMetadata(ip)) {
    return res.status(400).json({ error: "Destino restringido por seguridad (loopback o metadata)." });
  }

  const probe = await probeWebInterface(ip);
  if (!probe.reachable) {
    return res.json({
      ip,
      reachable: false,
      httpUrl: `http://${ip}`,
      httpsUrl: `https://${ip}`,
      hasHttpAdmin: false,
      title: `Sin respuesta HTTP/HTTPS en ${ip}`,
      statusCode: null,
      serverBanner: "Puerto 80/443 inaccesible o cerrado"
    });
  }

  res.json({
    ip,
    reachable: true,
    httpUrl: `http://${ip}`,
    httpsUrl: `https://${ip}`,
    hasHttpAdmin: true,
    title: probe.title || `Panel de Configuración Web (${ip})`,
    statusCode: probe.statusCode,
    serverBanner: probe.serverBanner
  });
});

router.get("/api/host-telemetry", authenticate, async (_req, res) => {
  try {
    const isWindows = process.platform === "win32";
    const cgroupMem = getLinuxCgroupMemory();
    let totalMem = os.totalmem();
    let freeMem = os.freemem();
    let memoryFreePercent = Math.round((freeMem / totalMem) * 100);

    if (cgroupMem) {
      totalMem = cgroupMem.totalMem;
      freeMem = cgroupMem.freeMem;
      memoryFreePercent = cgroupMem.freePercent;
    }

    const cpuLoadPercent = await getPreciseCpuPercentage();
    const diskStats = isWindows ? await getWindowsDiskStats() : await getUnixDiskStats();

    let processCount = 0;
    const procCmd = isWindows ? 'powershell -NoProfile -Command "(Get-Process).Count"' : "ps -ax | wc -l";
    await new Promise<void>((resolve) => {
      exec(procCmd, { timeout: 1200 }, (err, stdout) => {
        if (!err && stdout) {
          const count = parseInt(stdout.trim(), 10);
          if (!isNaN(count)) processCount = count;
        }
        resolve();
      });
    });

    let coreHealth = 100;
    if (cpuLoadPercent > 85) coreHealth -= 20;
    if (memoryFreePercent < 15) coreHealth -= 25;
    if (diskStats.freePercent < 10) coreHealth -= 30;

    const formatBytesToGB = (bytes: number): string => (bytes / (1024 * 1024 * 1024)).toFixed(1) + " GB";
    const memoryDisplay = `${memoryFreePercent} % (${formatBytesToGB(freeMem)} libre de ${formatBytesToGB(totalMem)})`;

    res.json({
      cpuLoad: `${cpuLoadPercent} %`,
      memoryFree: memoryDisplay,
      diskFree: diskStats.display,
      processCount: String(processCount),
      health: `${Math.max(15, coreHealth)} %`,
      platform: process.platform,
      hostname: os.hostname(),
      uptime: os.uptime()
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/api/auto-detect-subnet", authenticate, (_req, res) => {
  const nets = os.networkInterfaces();
  const subnets: Array<{ subnet: string; base: string; ip: string; iface: string }> = [];
  for (const name of Object.keys(nets)) {
    const netIfaces = nets[name];
    if (!netIfaces) continue;
    for (const info of netIfaces) {
      if (info.family === "IPv4" && !info.internal && !info.address.startsWith("127.") && !info.address.startsWith("169.254.")) {
        const parts = info.address.split(".");
        if (parts.length === 4) {
          subnets.push({
            subnet: `${parts[0]}.${parts[1]}.${parts[2]}.0/24`,
            base: `${parts[0]}.${parts[1]}.${parts[2]}`,
            ip: info.address,
            iface: name
          });
        }
      }
    }
  }
  res.json({ subnets });
});

router.get("/api/tools/net-stats", authenticate, async (_req, res) => {
  try {
    const interfaces: Array<{ name: string; rxBytes: number; txBytes: number }> = [];
    if (process.platform === "win32") {
      await new Promise<void>((resolve) => {
        exec(
          'powershell -NoProfile -Command "Get-NetAdapterStatistics | Select-Object Name, ReceivedBytes, SentBytes | ConvertTo-Json"',
          { timeout: 1500 },
          (err, stdout) => {
            if (!err && stdout && stdout.trim()) {
              try {
                const parsed = JSON.parse(stdout.trim());
                const rows = Array.isArray(parsed) ? parsed : [parsed];
                for (const row of rows) {
                  if (!row || !row.Name) continue;
                  const rxBytes = Number(row.ReceivedBytes) || 0;
                  const txBytes = Number(row.SentBytes) || 0;
                  if (!String(row.Name).toLowerCase().includes("loopback")) {
                    interfaces.push({ name: String(row.Name), rxBytes, txBytes });
                  }
                }
              } catch {}
            }
            resolve();
          }
        );
      });
    } else if (fs.existsSync("/proc/net/dev")) {
      const raw = fs.readFileSync("/proc/net/dev", "utf8");
      const lines = raw.split("\n").slice(2);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.includes(":")) continue;
        const [ifaceRaw, rest] = trimmed.split(":");
        const name = ifaceRaw.trim();
        if (!name || name === "lo") continue;
        const cols = rest.trim().split(/\s+/);
        if (cols.length >= 9) {
          const rxBytes = Number(cols[0]) || 0;
          const txBytes = Number(cols[8]) || 0;
          interfaces.push({ name, rxBytes, txBytes });
        }
      }
    }

    const totalRxBytes = interfaces.reduce((acc, i) => acc + i.rxBytes, 0);
    const totalTxBytes = interfaces.reduce((acc, i) => acc + i.txBytes, 0);
    res.json({
      timestamp: Date.now(),
      totalRxBytes,
      totalTxBytes,
      interfaces
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error leyendo estadísticas de interfaz." });
  }
});

const SPEEDTEST_CHUNK_1MB = (() => {
  const buf = Buffer.allocUnsafe(1024 * 1024);
  for (let i = 0; i < buf.length; i += 4) {
    buf.writeUInt32BE((i * 2654435761) >>> 0, i);
  }
  return buf;
})();

router.get("/api/tools/speedtest/ping", authenticate, (_req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.json({ ok: true, serverTime: Date.now() });
});

router.get("/api/tools/speedtest/download", authenticate, (req, res) => {
  const requested = parseInt(String(req.query.bytes || "4194304"), 10);
  const totalBytes = Math.min(16 * 1024 * 1024, Math.max(65536, isNaN(requested) ? 4 * 1024 * 1024 : requested));
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Length", String(totalBytes));
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, no-transform");

  let remaining = totalBytes;
  const pushChunk = () => {
    while (remaining > 0) {
      const sliceLen = Math.min(remaining, SPEEDTEST_CHUNK_1MB.length);
      const chunk = sliceLen === SPEEDTEST_CHUNK_1MB.length ? SPEEDTEST_CHUNK_1MB : SPEEDTEST_CHUNK_1MB.subarray(0, sliceLen);
      remaining -= sliceLen;
      if (!res.write(chunk)) {
        res.once("drain", pushChunk);
        return;
      }
    }
    res.end();
  };
  pushChunk();
});

router.post("/api/tools/speedtest/upload", authenticate, (req, res) => {
  const maxBytes = 20 * 1024 * 1024;
  const startNs = process.hrtime.bigint();
  let receivedBytes = 0;
  let aborted = false;

  if (Buffer.isBuffer(req.body)) {
    receivedBytes = req.body.length;
    const elapsedMs = Math.max(1, Number(process.hrtime.bigint() - startNs) / 1e6);
    const mbps = Number(((receivedBytes * 8) / (elapsedMs / 1000) / 1_000_000).toFixed(2));
    return res.json({ ok: true, receivedBytes, elapsedMs: Math.round(elapsedMs), mbps });
  }

  req.on("data", (chunk: Buffer) => {
    receivedBytes += chunk.length;
    if (receivedBytes > maxBytes && !aborted) {
      aborted = true;
      req.destroy();
      if (!res.headersSent) {
        res.status(413).json({ error: "Payload de prueba excede el máximo permitido (20 MB)." });
      }
    }
  });

  req.on("end", () => {
    if (aborted || res.headersSent) return;
    const elapsedMs = Math.max(1, Number(process.hrtime.bigint() - startNs) / 1e6);
    const mbps = Number(((receivedBytes * 8) / (elapsedMs / 1000) / 1_000_000).toFixed(2));
    res.json({ ok: true, receivedBytes, elapsedMs: Math.round(elapsedMs), mbps });
  });

  req.on("error", (err) => {
    if (!aborted && !res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  });
});

router.get("/api/scan-real-arp", authenticate, async (req, res) => {
  const subnetParam = req.query.subnet as string;
  const speedParam = (req.query.speed as string) || "fast";

  let base = "192.168.1";
  if (subnetParam) {
    const parsedBase = extractSubnetBase(subnetParam);
    if (!parsedBase) {
      return res.status(400).json({ error: "Formato de subred inválido." });
    }
    base = parsedBase;
  }

  const isWindows = process.platform === "win32";
  let pingTimeout = 180;
  let winSleep = 350;
  let execTimeout = 1800;

  if (speedParam === "ultra") {
    pingTimeout = 100;
    winSleep = 180;
    execTimeout = 1000;
  } else if (speedParam === "normal") {
    pingTimeout = 300;
    winSleep = 800;
    execTimeout = 4000;
  }

  await sweepSubnetWithSockets(base, 80);

  // `base` is strictly validated as 3 numeric octets (0-255) by extractSubnetBase()
  const sweepCmd = isWindows
    ? `powershell -NoProfile -Command "1..254 | ForEach-Object { try { [System.Net.NetworkInformation.Ping]::new().SendAsync('${base}.' + $_, ${pingTimeout}) } catch {} }; Start-Sleep -Milliseconds ${winSleep}"`
    : `for i in {1..254}; do ping -c 1 -W 1 ${base}.$i >/dev/null 2>&1 & if [ $((i % 32)) -eq 0 ]; then wait; fi; done; wait; sleep 0.05`;

  exec(sweepCmd, { timeout: execTimeout }, async () => {
    try {
      const devices: any[] = [];
      const arpEntries = await getSystemArpEntries(base);

      let localPcIp = "";
      let localPcMac = "";
      try {
        const nets = os.networkInterfaces();
        for (const name of Object.keys(nets)) {
          const netIfaces = nets[name];
          if (!netIfaces) continue;
          for (const info of netIfaces) {
            if (info.family === "IPv4" && !info.internal) {
              if (info.address.startsWith(base + ".")) {
                localPcIp = info.address;
                localPcMac = info.mac;
                break;
              }
              if (!localPcIp && !info.address.startsWith("127.") && !info.address.startsWith("169.254.")) {
                localPcIp = info.address;
                localPcMac = info.mac;
              }
            }
          }
          if (localPcIp && localPcIp.startsWith(base + ".")) break;
        }
      } catch {}

      if (arpEntries.length > 0) {
        const firstEntryBase = arpEntries[0].ip.split(".").slice(0, 3).join(".");
        if (firstEntryBase && firstEntryBase !== base && !firstEntryBase.startsWith("127") && !firstEntryBase.startsWith("169.254")) {
          base = firstEntryBase;
        }
      }

      for (const entry of arpEntries) {
        const isRouterIp = entry.ip.endsWith(".1") || entry.ip.endsWith(".254");
        devices.push({
          ip: entry.ip,
          mac: entry.mac,
          estado: "OK",
          ping: null,
          vendor: isRouterIp ? "Gateway / Router" : getVendorByMac(entry.mac)
        });
      }

      if (globalUploadedDevices.length > 0) {
        for (const up of globalUploadedDevices) {
          if (!devices.some((d) => d.ip === up.ip)) {
            devices.push({
              ip: up.ip,
              mac: up.mac || "00:00:00:00:00:00",
              estado: "OK",
              ping: up.ping ?? null,
              vendor: up.vendor || getVendorByMac(up.mac),
              hostname: up.hostname
            });
          }
        }
      }

      if (localPcIp && !devices.some((d) => d.ip === localPcIp)) {
        devices.push({
          ip: localPcIp,
          mac: localPcMac && localPcMac !== "00:00:00:00:00:00" ? localPcMac.toUpperCase() : "—",
          estado: "OK",
          ping: 1,
          vendor: "Host Local (Este Servidor)",
          hostname: os.hostname() || localPcIp
        });
      }

      const resolvedDevices = await Promise.all(
        devices.map(async (device) => {
          const onlineVendor = await fetchOnlineVendor(device.mac);
          const finalVendor =
            onlineVendor && onlineVendor !== "Dispositivo de Red Activo" ? onlineVendor : device.vendor || "Dispositivo de Red Activo";
          const hostname = await resolveHostname(device.ip, device.mac, finalVendor);
          const isLocalHost = Boolean(localPcIp && device.ip === localPcIp);
          const serialNumber = isLocalHost ? getHostSerialNumber() : generateSerialNumberForMac(device.mac, finalVendor);
          const realPing = await getRealPing(device.ip, 1);
          return {
            ...device,
            hostname: hostname || device.hostname || "",
            vendor: finalVendor,
            serialNumber,
            ping: realPing !== null ? realPing : (isLocalHost ? 1 : device.ping)
          };
        })
      );

      if (resolvedDevices.length > 0) {
        try {
          const { recordSlaObservations } = await import("../slaReportService");
          recordSlaObservations(
            resolvedDevices.map((d: any) => ({
              ip: d.ip,
              host: d.hostname,
              tipo: d.vendor,
              estado: d.estado,
              ping: d.ping ?? null
            }))
          );
        } catch {}
      }

      res.json({ devices: resolvedDevices, detectedBase: base, isRealScan: true });
    } catch (err: any) {
      res.status(500).json({ devices: [], detectedBase: base, isRealScan: true, error: err?.message || "Error al ejecutar escaneo ARP." });
    }
  });
});

router.post("/api/diagnose", authenticate, async (req, res) => {
  const { devices, activeAnomaly, activeSensors, subnet, useLocalHeuristics } = req.body || {};
  const rawDevices = Array.isArray(devices) ? devices : [];
  const rawSensors = Array.isArray(activeSensors) ? activeSensors : [];
  const safeAnomaly = activeAnomaly || "Ninguna";
  const safeSubnet = subnet || "192.168.1.0/24";

  const ai = getGeminiClient();

  if (!ai || useLocalHeuristics) {
    const okDevices = rawDevices.filter((d: any) => d && d.estado === "OK");
    const downDevices = rawDevices.filter((d: any) => d && d.estado === "Caído" && d.mac !== "—");
    const activePings = okDevices.map((d: any) => d.ping).filter((p: any) => typeof p === "number") as number[];
    const avgPing = activePings.length > 0 ? (activePings.reduce((a, b) => a + b, 0) / activePings.length).toFixed(1) : "N/A";
    const maxPing = activePings.length > 0 ? Math.max(...activePings).toFixed(0) : "N/A";

    const heavyConsumers = rawDevices
      .filter((d: any) => d && ((d.consumoDownload || 0) > 1 || (d.totalConsumido || 0) > 10))
      .map((d: any) => `* **${d.name || d.host || "Dispositivo"}** (${d.ip}): ↓${(d.consumoDownload || 0).toFixed(1)} Mbps, Total Consumido: ${Math.round(d.totalConsumido || 0)} MB`)
      .join("\n");

    const macVendors = rawDevices
      .filter((d: any) => d && d.mac && d.mac !== "—")
      .map((d: any) => `* **${d.ip}** (${d.host || "Sin host"}): MAC \`${d.mac}\` → Fab. Estimado: *${d.vendor || "Dispositivo de Red Activo"}*`)
      .slice(0, 8)
      .join("\n");

    let anomalySection = "";
    if (safeAnomaly.toLowerCase().includes("gateway") || safeAnomaly.toLowerCase().includes("colapso") || safeAnomaly.toLowerCase().includes(".1")) {
      anomalySection = `### 🚨 ALERTA ACTIVA: Colapso del Gateway Principal (.1 Caído)
El router principal de la subred (\`${safeSubnet.replace(/\.\d+\/\d+$/, ".1")}\`) no responde a los paquetes de sondeo ICMP en estos momentos.`;
    } else if (safeAnomaly.toLowerCase().includes("latencia") || safeAnomaly.toLowerCase().includes("spike") || safeAnomaly.toLowerCase().includes("degradada")) {
      anomalySection = `### ⚠️ ADVERTENCIA ACTIVA: Latencia Degradada
La subred presenta retardos elevados en la entrega de tramas, alcanzando picos de **${maxPing} ms**.`;
    } else if (safeAnomaly.toLowerCase().includes("pérdida") || safeAnomaly.toLowerCase().includes("perdida") || safeAnomaly.toLowerCase().includes("loss")) {
      anomalySection = `### 🔴 ALERTA CRÍTICA: Pérdida de Paquetes
La tasa de descarte en el canal físico presenta timeouts periódicos que degradan la eficiencia de transporte TCP.`;
    } else {
      anomalySection = `### ✅ Estado de Anomalías: Nominal
No se han registrado fallas de simulación o colapsos activos en este ciclo de exploración.`;
    }

    const offlineReport = `# 📊 INFORME DE DIAGNÓSTICO HEURÍSTICO AUTÓNOMO

## 1. 🌡️ Estado General y Salud de la LAN
El segmento configurado en **${safeSubnet}** reporta:
* **Dispositivos Totales:** ${rawDevices.length} interfaces mapeadas.
* **Hosts en Línea:** **${okDevices.length} estables en red**.
* **Hosts Fuera de Línea:** ${downDevices.length} terminales inactivos.
* **Latencia Promedio:** \`${avgPing} ms\`.

${heavyConsumers.length > 0 ? `### 📈 Consumo Alto de Ancho de Banda Detectado:\n${heavyConsumers}` : "* **Consumo de Ancho de Banda:** Dentro del rango nominal."}

---

## 2. 🛡️ Análisis de Anomalías de Red Detectadas
${anomalySection}

---

## 3. 🔍 Escaneo y Descubrimiento Físico (Análisis MAC / Vendor)
${macVendors.length > 0 ? macVendors : "* No se han registrado direcciones MAC mapeadas para este informe."}

---

## 4. 🚀 Plan de Acción Recomendado
1. **Verificar Balance PoE** en switches con cámaras IP y puntos de acceso.
2. **Mitigar Loops L2 con RSTP (IEEE 802.1w)** en switches principales.
3. **Segmentar tráfico por VLAN** para aislar CCTV, IoT e invitados.
4. **Inspeccionar errores CRC / Input Errors** si persiste la pérdida de paquetes.`;

    return res.json({ report: offlineReport });
  }

  try {
    const systemInstruction =
      "Eres un Ingeniero de Ciberseguridad y Especialista de Conectividad de Redes con más de 15 años de experiencia. " +
      "Tu misión es analizar la estructura, latencias y anomalías de la red local escaneada para proveer informes legibles, informativos y útiles en Markdown limpio.";

    const prompt = `Analiza la siguiente configuración de red local:
Subred actual: ${safeSubnet}
Anomalía activa: ${safeAnomaly}
Total de sensores activos: ${rawSensors.length}

Dispositivos escaneados relevantes:
${JSON.stringify(rawDevices.filter((d: any) => d && (d.estado !== "Caído" || d.mac !== "—")), null, 2)}

Proporciona un informe detallado en Markdown con:
1. Estado General y Salud de la LAN
2. Análisis de Anomalías Detectadas
3. Descubrimiento Físico (MAC / Vendor)
4. Plan de Acción Recomendado (3 a 5 pasos técnicos concretos).`;

    let response;
    try {
      response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: { systemInstruction, temperature: 0.7 }
      });
    } catch {
      response = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: prompt,
        config: { systemInstruction, temperature: 0.7 }
      });
    }

    res.json({ report: response?.text || "No se pudo generar el texto de diagnóstico." });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Error al procesar el diagnóstico inteligente." });
  }
});

export default router;
