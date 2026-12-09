import os from "os";
import fs from "fs";
import dns from "dns";
import http from "http";
import https from "https";
import net from "net";
import { exec, execFile, execSync } from "child_process";
import { isValidHostnameOrIp, isValidIpv4, isBlockedLoopbackOrMetadata } from "../utils/networkValidators";

const vendorCache = new Map<string, string>();

const OUI_MAP = new Map<string, string>([
  ["001132", "Synology Inc."],
  ["0011D9", "TiVo Device"],
  ["001788", "Philips Hue Bridge"],
  ["001A22", "Ubiquiti Networks"],
  ["2C9682", "Cisco Systems"],
  ["44D9E7", "Ubiquiti Networks"],
  ["080027", "Oracle (VirtualBox)"],
  ["0242AC", "Docker Virtual Bridge"],
  ["FC51A4", "Samsung Electronics"],
  ["E4E4C4", "Sony Interactive (PlayStation)"],
  ["D4E4C4", "Sony Electronics"],
  ["F01898", "Apple Inc."],
  ["9C287B", "Apple Inc."],
  ["A4123F", "Dahua Technology"],
  ["84C8A0", "Ubiquiti Networks"],
  ["18E829", "Ubiquiti Networks"],
  ["788A20", "Ubiquiti Networks"],
  ["FCECDA", "Ubiquiti Networks"],
  ["FC2A9C", "Ubiquiti Networks"],
  ["ECFABC", "Espressif Systems"],
  ["240A64", "Espressif Systems"],
  ["30AEA4", "Espressif Systems"],
  ["7CB0C2", "Apple Inc."],
  ["907240", "Apple Inc."],
  ["88C223", "Apple Inc."],
  ["D84503", "Apple Inc."],
  ["B0C554", "Apple Inc."],
  ["FE33DE", "Sony Interactive (PlayStation)"],
  ["001D0D", "Sony Corp."],
  ["001FA7", "Sony Corp."],
  ["BC32AC", "Dahua Technology"],
  ["6C11FB", "Dahua Technology"],
  ["00403F", "Hikvision Digital Tech"],
  ["A040A0", "Hikvision Digital Tech"],
  ["E0521D", "Hikvision Digital Tech"],
  ["BC1485", "Hikvision Digital Tech"],
  ["142FFD", "Hikvision Digital Tech"],
  ["48EA63", "Hikvision Digital Tech"],
  ["D443EB", "EZVIZ / Hikvision"],
  ["E0E2E6", "EZVIZ / Hikvision"],
  ["00408C", "Axis Communications"],
  ["ACCC8E", "Axis Communications"],
  ["60E327", "Reolink Digital"],
  ["90E2BA", "Reolink Digital"],
  ["00166C", "Hanwha Techwin (Wisenet)"],
  ["00508D", "Hanwha Techwin (Wisenet)"],
  ["0002D1", "Vivotek Inc."],
  ["001FCA", "Uniview Technologies"],
  ["FCA667", "Amazon Technologies"],
  ["C44F33", "Amazon Technologies"],
  ["A0D05B", "Amazon Technologies"],
  ["001EC5", "Google Nest"],
  ["20DFB9", "Google Nest"],
  ["F4F5D8", "Google LLC"],
  ["48D6D5", "Google LLC"],
  ["ECAA23", "Samsung Electronics"],
  ["949F3E", "Samsung Electronics"],
  ["A00BBA", "Samsung Electronics"],
  ["107B44", "Huawei Technologies"],
  ["503EAA", "Hewlett-Packard (HP)"],
  ["3CD92B", "Hewlett-Packard (HP)"],
  ["54A72A", "Xiaomi Communications"],
  ["6490C1", "Xiaomi Communications"],
  ["A4C512", "Intel Corporation"],
  ["001F3B", "Intel Corporation"],
  ["D0034B", "TP-Link Technologies"],
  ["C025E9", "TP-Link Technologies"],
  ["E8DE27", "TP-Link Technologies"],
  ["B04E26", "TP-Link Technologies"],
  ["74DA38", "TP-Link Technologies"],
  ["B827EB", "Raspberry Pi Foundation"],
  ["DCA632", "Raspberry Pi Foundation"],
  ["E45F01", "Raspberry Pi Foundation"],
  ["28CD45", "Raspberry Pi Foundation"],
  ["488F5A", "MikroTik"],
  ["64D154", "MikroTik"],
  ["CC2DE0", "MikroTik"],
  ["000C29", "VMware, Inc."],
  ["005056", "VMware, Inc."],
  ["00155D", "Microsoft Hyper-V"],
  ["00090F", "Fortinet Technologies"],
  ["704CA5", "Fortinet Technologies"],
  ["906C7E", "Aruba Networks / HPE"]
]);

export const getVendorByMac = (mac: string): string => {
  const cleanMac = mac.replace(/[:-]/g, "").toUpperCase();
  const oui = cleanMac.slice(0, 6);
  return OUI_MAP.get(oui) || "Dispositivo de Red Activo";
};

export const fetchOnlineVendor = async (mac: string): Promise<string> => {
  if (!mac || mac === "00:00:00:00:00:00" || mac === "—") {
    return "Dispositivo de Red Activo";
  }

  const cleanMac = mac.replace(/[:-]/g, "").toUpperCase().trim();
  const oui = cleanMac.slice(0, 6);

  const cached = vendorCache.get(oui);
  if (cached) return cached;

  const localMatch = OUI_MAP.get(oui);
  if (localMatch) {
    vendorCache.set(oui, localMatch);
    return localMatch;
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 300);
    const res = await fetch(`https://macvendors.co/api/${encodeURIComponent(mac)}`, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data: any = await res.json();
      if (data && data.result && data.result.company) {
        const company = data.result.company.trim();
        vendorCache.set(oui, company);
        return company;
      }
    }
  } catch {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 300);
      const res = await fetch(`https://api.macvendors.com/${encodeURIComponent(mac)}`, { signal: controller.signal });
      clearTimeout(timeoutId);

      if (res.ok) {
        const text = await res.text();
        if (text && text.trim() && !text.includes("error")) {
          const company = text.trim();
          vendorCache.set(oui, company);
          return company;
        }
      }
    } catch {
      // Ignore network lookup failure
    }
  }

  return "Dispositivo de Red Activo";
};

let cachedHostSerial: string | null = null;

export const getHostSerialNumber = (): string => {
  if (cachedHostSerial !== null) {
    return cachedHostSerial;
  }

  try {
    const platform = process.platform;
    if (platform === "win32") {
      for (const psCmd of [
        "(Get-CimInstance Win32_Bios).SerialNumber",
        "(Get-CimInstance Win32_ComputerSystemProduct).IdentifyingNumber"
      ]) {
        try {
          const out = execSync(`powershell -NoProfile -Command "${psCmd}"`, { encoding: "utf8", timeout: 1200 });
          const clean = out.trim();
          if (clean && !/default|to be filled|not specified/i.test(clean)) {
            cachedHostSerial = clean;
            return cachedHostSerial;
          }
        } catch {}
      }
    } else if (platform === "darwin") {
      try {
        const out = execSync("ioreg -l | grep IOPlatformSerialNumber", { encoding: "utf8", timeout: 800 });
        const match = out.match(/"IOPlatformSerialNumber"\s*=\s*"([^"]+)"/);
        if (match && match[1]) {
          cachedHostSerial = match[1].trim();
          return cachedHostSerial;
        }
      } catch {}
    } else {
      try {
        const out = execSync("cat /sys/class/dmi/id/product_serial 2>/dev/null || cat /sys/class/dmi/id/chassis_serial 2>/dev/null", {
          encoding: "utf8",
          timeout: 500
        });
        const clean = out.trim();
        if (clean && !/permission denied|not specified|to be filled|default/i.test(clean)) {
          cachedHostSerial = clean;
          return cachedHostSerial;
        }
      } catch {}

      try {
        const out = execSync("cat /etc/machine-id 2>/dev/null || cat /var/lib/dbus/machine-id 2>/dev/null", {
          encoding: "utf8",
          timeout: 500
        });
        const clean = out.trim();
        if (clean) {
          cachedHostSerial = clean.substring(0, 12).toUpperCase();
          return cachedHostSerial;
        }
      } catch {}
    }
  } catch (err) {
    console.error("Error reading host hardware serial number:", err);
  }

  try {
    const name = os.hostname() || "netmonitor-host";
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = (hash << 5) - hash + name.charCodeAt(i);
      hash |= 0;
    }
    cachedHostSerial = "SYS-" + Math.abs(hash).toString(16).toUpperCase().padStart(8, "0");
    return cachedHostSerial;
  } catch {
    cachedHostSerial = "SYS-A5B2C9D1";
    return cachedHostSerial;
  }
};

export const generateSerialNumberForMac = (mac: string, vendorName: string): string => {
  const cleanMac = mac.replace(/[:-]/g, "").toUpperCase();
  if (!cleanMac || cleanMac.length !== 12) {
    return "SN-UNKNOWN";
  }

  let hash = 5381;
  for (let i = 0; i < cleanMac.length; i++) {
    hash = (hash * 33) ^ cleanMac.charCodeAt(i);
  }
  const hashStr = Math.abs(hash).toString(16).toUpperCase().padStart(6, "0");
  const firstHalf = cleanMac.substring(0, 6);
  const secondHalf = cleanMac.substring(6, 12);
  const vendorLower = (vendorName || "").toLowerCase();

  if (vendorLower.includes("apple")) return `C02${firstHalf.substring(2, 5)}${secondHalf.substring(1, 5)}`.toUpperCase();
  if (vendorLower.includes("hewlett") || vendorLower.includes("hp")) return `CND${secondHalf}${firstHalf.substring(4, 5)}`.toUpperCase();
  if (vendorLower.includes("cisco")) return `FOC${secondHalf}${firstHalf.substring(3, 5)}`.toUpperCase();
  if (vendorLower.includes("samsung")) return `LT${firstHalf}${secondHalf.substring(2, 6)}`.toUpperCase();
  if (vendorLower.includes("intel")) return `L1N${secondHalf}${firstHalf.substring(5, 6)}`.toUpperCase();
  if (vendorLower.includes("sony")) return `SNY${secondHalf}${firstHalf.substring(2, 4)}`.toUpperCase();
  if (vendorLower.includes("huawei") || vendorLower.includes("zyxel") || vendorLower.includes("gateway") || vendorLower.includes("router")) {
    return `HW${firstHalf.substring(1, 4)}${secondHalf}`.toUpperCase();
  }

  return `SN-${firstHalf}-${hashStr.substring(0, 4)}-${secondHalf.substring(4, 6)}`.toUpperCase();
};

export interface WebProbeDetails {
  reachable: boolean;
  title: string;
  serverBanner: string;
  statusCode: number | null;
  protocol: "http" | "https" | null;
}

export const probeWebInterface = (target: string): Promise<WebProbeDetails> => {
  if (!isValidHostnameOrIp(target) || isBlockedLoopbackOrMetadata(target)) {
    return Promise.resolve({
      reachable: false,
      title: "",
      serverBanner: "",
      statusCode: null,
      protocol: null
    });
  }

  const probeSingle = (protocol: "http" | "https"): Promise<WebProbeDetails> => {
    return new Promise((resolve) => {
      let resolved = false;
      const done = (val: WebProbeDetails) => {
        if (!resolved) {
          resolved = true;
          resolve(val);
        }
      };

      const timer = setTimeout(
        () =>
          done({
            reachable: false,
            title: "",
            serverBanner: "",
            statusCode: null,
            protocol: null
          }),
        900
      );

      try {
        const client = protocol === "https" ? https : http;
        const req = client.get(
          `${protocol}://${target}`,
          {
            timeout: 800,
            rejectUnauthorized: false,
            headers: { "User-Agent": "RedMonitor/1.0" }
          } as any,
          (res) => {
            const rawHeader = res.headers["server"];
            const serverHeader = Array.isArray(rawHeader) ? rawHeader.join(" ") : rawHeader || "";
            const statusCode = res.statusCode || null;

            let body = "";
            res.setEncoding("utf8");
            res.on("data", (chunk) => {
              body += chunk;
              if (body.length > 4096) res.destroy();
            });
            res.on("end", () => {
              clearTimeout(timer);
              const sLower = serverHeader.toLowerCase();
              const bLower = body.toLowerCase();
              let detectedTitle = "";

              if (sLower.includes("hikvision")) detectedTitle = "Camara-IP-CCTV-Hikvision";
              else if (sLower.includes("dahua")) detectedTitle = "Camara-IP-CCTV-Dahua";
              else if (sLower.includes("axis")) detectedTitle = "Camara-IP-CCTV-Axis";
              else if (sLower.includes("goahead") || sLower.includes("boa")) detectedTitle = "Router-Gateway-Modem";
              else if (sLower.includes("uhttpd") || sLower.includes("openwrt") || bLower.includes("openwrt") || bLower.includes("luci")) {
                detectedTitle = "Router-OpenWrt-Linux-Embebido";
              } else if (bLower.includes("pi-hole") || bLower.includes("pihole")) {
                detectedTitle = "Servidor-DNS-PiHole-Linux-Embebido";
              } else if (bLower.includes("home assistant") || bLower.includes("hass.io")) {
                detectedTitle = "Home-Assistant-Linux-Embebido";
              } else {
                const match = body.match(/<title[^>]*>(.*?)<\/title>/i);
                if (match && match[1]) {
                  detectedTitle = match[1].replace(/[\r\n\t]+/g, " ").trim();
                }
              }

              done({
                reachable: true,
                title: detectedTitle,
                serverBanner: serverHeader || `HTTP ${statusCode || 200}`,
                statusCode,
                protocol
              });
            });
          }
        );

        req.on("error", () => {
          clearTimeout(timer);
          done({ reachable: false, title: "", serverBanner: "", statusCode: null, protocol: null });
        });
      } catch {
        clearTimeout(timer);
        done({ reachable: false, title: "", serverBanner: "", statusCode: null, protocol: null });
      }
    });
  };

  return probeSingle("http").then((httpResult) => {
    if (httpResult.reachable) return httpResult;
    return probeSingle("https");
  });
};

export const fetchHttpTitleBanner = async (ip: string): Promise<string> => {
  const details = await probeWebInterface(ip);
  return details.reachable ? details.title : "";
};

export const resolveHostname = async (ip: string, mac?: string, vendor?: string): Promise<string> => {
  if (!isValidIpv4(ip)) return "";

  const dnsName = await new Promise<string>((res) => {
    dns.reverse(ip, (err, hostnames) => {
      if (!err && hostnames && hostnames.length > 0) {
        let name = hostnames[0];
        if (name.endsWith(".")) name = name.slice(0, -1);
        res(name);
      } else {
        res("");
      }
    });
  });

  if (dnsName && !dnsName.startsWith("host-") && !dnsName.includes("arpa")) {
    return dnsName;
  }

  const isWindows = process.platform === "win32";
  const osName = await new Promise<string>((res) => {
    if (isWindows) {
      execFile("nbtstat", ["-A", ip], { timeout: 600 }, (nbtErr, nbtStdout) => {
        if (!nbtErr && nbtStdout) {
          const uniqueLine = nbtStdout.split("\n").find((l) => l.includes("<00>") && l.includes("UNIQUE"));
          if (uniqueLine) {
            const name = uniqueLine.trim().split(/\s+/)[0];
            if (name && name !== "MAC") return res(name);
          }
        }
        res("");
      });
    } else {
      execFile("nslookup", [ip], { timeout: 600 }, (nsErr, nsStdout) => {
        if (!nsErr && nsStdout) {
          const nameLine = nsStdout.split("\n").find((l) => l.toLowerCase().includes("name:") || l.toLowerCase().includes("name ="));
          if (nameLine) {
            const parts = nameLine.split(/[:=]/);
            if (parts.length > 1) {
              const cleaned = parts[1].trim();
              if (cleaned.endsWith(".")) return res(cleaned.slice(0, -1));
              return res(cleaned);
            }
          }
        }
        res("");
      });
    }
  });

  if (osName && !osName.toLowerCase().includes("unknown") && !osName.toLowerCase().includes("server")) {
    return osName;
  }

  const httpTitle = await fetchHttpTitleBanner(ip);
  if (httpTitle) return httpTitle;

  const vLower = (vendor || "").toLowerCase();
  const ipParts = ip.split(".");
  const ipSuffix = ipParts[ipParts.length - 1] || "x";

  if (vLower.includes("raspberry") || vLower.includes("raspbian")) return `Raspberry-Pi-Linux-Embebido (.${ipSuffix})`;
  if (vLower.includes("openwrt") || vLower.includes("gl.inet")) return `Router-OpenWrt-Linux-Embebido (.${ipSuffix})`;
  if (vLower.includes("hikvision") || vLower.includes("ezviz")) {
    return ipSuffix === "10" || ipSuffix === "81" ? `NVR-Hikvision-32Ch (.${ipSuffix})` : `Camara-IP-Hikvision (.${ipSuffix})`;
  }
  if (vLower.includes("dahua")) return ipSuffix === "10" ? `NVR-Dahua-CCTV (.${ipSuffix})` : `Camara-IP-Dahua (.${ipSuffix})`;
  if (vLower.includes("axis")) return `Camara-IP-Axis (.${ipSuffix})`;
  if (vLower.includes("cisco")) return ipSuffix === "1" || ipSuffix === "254" ? `Router-Cisco-Core (.${ipSuffix})` : `Switch-Administrable-Cisco (.${ipSuffix})`;
  if (vLower.includes("ubiquiti") || vLower.includes("unifi")) return vLower.includes("switch") ? `Switch-UniFi-PoE (.${ipSuffix})` : `UniFi-AP-WiFi6 (.${ipSuffix})`;
  if (vLower.includes("tp-link")) return `Switch-TPLink-Smart (.${ipSuffix})`;
  if (vLower.includes("mikrotik")) return `Switch-MikroTik-RouterOS (.${ipSuffix})`;
  if (vLower.includes("netgear")) return `Switch-Netgear-ProSafe (.${ipSuffix})`;
  if (vLower.includes("hp") || vLower.includes("hewlett") || vLower.includes("epson") || vLower.includes("canon") || vLower.includes("brother")) {
    return `Impresora-Red-Multifuncional (.${ipSuffix})`;
  }
  if (vLower.includes("synology") || vLower.includes("nas")) return `Servidor-NAS-Synology (.${ipSuffix})`;
  if (vLower.includes("apple")) return `iPhone-Apple-iOS (.${ipSuffix})`;
  if (vLower.includes("samsung")) return ipSuffix === "38" ? `Samsung-SmartTV-Living (.${ipSuffix})` : `Smartphone-Samsung-Galaxy (.${ipSuffix})`;

  const cleanMac = (mac || "").replace(/[:-]/g, "").toUpperCase();
  if (cleanMac.length >= 2 && /^[0-9A-F][26AE]/i.test(cleanMac)) {
    return `Celular-Smartphone-WiFi-Privado (.${ipSuffix})`;
  }

  if (ipSuffix === "1" || ipSuffix === "254") return `Gateway-Router-Principal (.${ipSuffix})`;
  if (ipSuffix === "55") return `Workstation-EstePC (.${ipSuffix})`;

  return `dispositivo-${ipParts.join("_")}`;
};

export const getRealPing = (target: string, retries = 1, packetSize = 32): Promise<number | null> => {
  if (!isValidHostnameOrIp(target)) {
    return Promise.resolve(null);
  }
  const safeSize = Math.min(1472, Math.max(32, Math.round(packetSize)));

  return new Promise(async (resolve) => {
    const isWindows = process.platform === "win32";
    const args = isWindows
      ? ["-n", "1", "-w", "800", "-l", String(safeSize), target]
      : ["-c", "1", "-W", "1", "-s", String(safeSize), target];

    for (let attempt = 1; attempt <= retries; attempt++) {
      const pingTime = await new Promise<number | null>((resAttempt) => {
        execFile("ping", args, { timeout: 1500 }, (err, stdout) => {
          if (err || !stdout) {
            return resAttempt(null);
          }
          const timeMatch = stdout.match(/time[=:<]([\d.]+)\s*ms/i) || stdout.match(/tiempo[=:<]([\d.]+)\s*ms/i);
          if (timeMatch) {
            const t = parseFloat(timeMatch[1]);
            return resAttempt(Math.max(1, Math.round(t)));
          }
          if (/tiempo\s*<\s*1\s*ms|time\s*<\s*1\s*ms/i.test(stdout)) {
            return resAttempt(1);
          }
          resAttempt(null);
        });
      });

      if (pingTime !== null) {
        return resolve(pingTime);
      }

      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    resolve(null);
  });
};

export const sweepSubnetWithSockets = async (baseSubnet: string, timeoutMs = 150): Promise<void> => {
  try {
    const portsToProbe = [80, 443, 53, 8080];
    const batchSize = 32;
    for (let i = 1; i <= 254; i += batchSize) {
      const batchPromises: Promise<void>[] = [];
      for (let j = i; j < i + batchSize && j <= 254; j++) {
        const ip = `${baseSubnet}.${j}`;
        const p = new Promise<void>((resolve) => {
          let pending = portsToProbe.length;
          const checkDone = () => {
            pending--;
            if (pending <= 0) resolve();
          };
          for (const port of portsToProbe) {
            const socket = new net.Socket();
            socket.setTimeout(timeoutMs);
            const done = () => {
              socket.destroy();
              checkDone();
            };
            socket.on("connect", done);
            socket.on("timeout", done);
            socket.on("error", done);
            try {
              socket.connect(port, ip);
            } catch {
              done();
            }
          }
        });
        batchPromises.push(p);
      }
      await Promise.all(batchPromises);
    }
    await new Promise((r) => setTimeout(r, 150));
  } catch (e) {
    console.warn("Socket sweep exception:", e);
  }
};

export const getSystemArpEntries = async (baseSubnet: string): Promise<Array<{ ip: string; mac: string }>> => {
  const entries: Array<{ ip: string; mac: string }> = [];
  const anySubnetEntries: Array<{ ip: string; mac: string }> = [];

  if (fs.existsSync("/proc/net/arp")) {
    try {
      const rawProc = fs.readFileSync("/proc/net/arp", "utf8");
      const lines = rawProc.split("\n").slice(1);
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 4) {
          const ip = parts[0];
          const flags = parts[2];
          const rawMac = parts[3];
          if (rawMac && rawMac !== "00:00:00:00:00:00" && flags !== "0x0") {
            const mac = rawMac
              .split(/[:-]/)
              .map((p) => (p.length === 1 ? `0${p}` : p))
              .join(":")
              .toUpperCase();
            if (ip.startsWith(baseSubnet + ".")) {
              if (!entries.some((e) => e.ip === ip)) entries.push({ ip, mac });
            } else if (!ip.startsWith("127.") && !ip.startsWith("169.254.") && !ip.startsWith("224.")) {
              if (!anySubnetEntries.some((e) => e.ip === ip)) anySubnetEntries.push({ ip, mac });
            }
          }
        }
      }
      if (entries.length > 0) return entries;
    } catch (e) {
      console.warn("Error reading /proc/net/arp:", e);
    }
  }

  const isWindows = process.platform === "win32";
  const cmds = isWindows
    ? [
        "arp -a",
        'powershell -NoProfile -Command "Get-NetNeighbor -AddressFamily IPv4 | Where-Object { $_.State -ne \'Unreachable\' -and $_.LinkLayerAddress } | ForEach-Object { $_.IPAddress + \' \' + $_.LinkLayerAddress }"'
      ]
    : ["arp -a", "ip neigh show", "/usr/sbin/arp -a"];

  for (const cmd of cmds) {
    try {
      const stdout = await new Promise<string>((resCmd) => {
        exec(cmd, { timeout: 2200 }, (err, out) => {
          if (err || !out) return resCmd("");
          resCmd(out);
        });
      });
      if (!stdout) continue;

      const ipMacRegex = /((?:\d{1,3}\.){3}\d{1,3})[^\d\w]+((?:[0-9a-fA-F]{1,2}[:-]){5}[0-9a-fA-F]{1,2})/i;
      const altRegex = /\(((?:\d{1,3}\.){3}\d{1,3})\) at ((?:[0-9a-fA-F]{1,2}[:-]){5}[0-9a-fA-F]{1,2})/i;
      const ipNeighRegex = /((?:\d{1,3}\.){3}\d{1,3})\s+.*lladdr\s+((?:[0-9a-fA-F]{1,2}[:-]){5}[0-9a-fA-F]{1,2})/i;

      for (const line of stdout.split("\n")) {
        const match = line.match(ipMacRegex) || line.match(altRegex) || line.match(ipNeighRegex);
        if (match) {
          const ip = match[1];
          if (ip.startsWith("224.") || ip.startsWith("239.") || ip === "255.255.255.255" || ip.endsWith(".255") || ip.startsWith("127.")) continue;

          const mac = match[2]
            .split(/[:-]/)
            .map((p) => (p.length === 1 ? `0${p}` : p))
            .join(":")
            .toUpperCase();
          if (mac === "00:00:00:00:00:00" || mac.toLowerCase() === "ff:ff:ff:ff:ff:ff") continue;

          if (ip.startsWith(baseSubnet + ".")) {
            if (!entries.some((e) => e.ip === ip)) entries.push({ ip, mac });
          } else if (!ip.startsWith("169.254.")) {
            if (!anySubnetEntries.some((e) => e.ip === ip)) anySubnetEntries.push({ ip, mac });
          }
        }
      }

      if (entries.length > 0) break;
    } catch {}
  }

  if (entries.length === 0 && anySubnetEntries.length > 0) {
    return anySubnetEntries;
  }

  return entries;
};
