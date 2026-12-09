import { Router } from "express";
import { authenticate } from "../authMiddleware";
import { queryRealSnmpDevice, generateSynthesizedTelemetry } from "../snmpService";
import { discoverLiveSwitchTopology } from "../topologyService";
import { isValidHostnameOrIp } from "../utils/networkValidators";

const router = Router();
router.use(["/api/snmp", "/api/topology"], authenticate);

const isValidPort = (portVal: unknown): boolean => {
  const n = Number(portVal);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
};

const isValidOid = (oid: unknown): boolean => {
  return typeof oid === "string" && /^\.?(\d+\.)+\d+$/.test(oid.trim());
};

// ==========================================
// SNMP HARDWARE TELEMETRY API ENDPOINTS (v1, v2c & v3 Cifrado)
// ==========================================
router.post("/api/snmp/telemetry", async (req, res) => {
  try {
    const {
      ip,
      community = "public",
      version = "2c",
      port = 161,
      hostHint = "",
      vendorHint = "",
      forceSimulate = false,
      v3Config
    } = req.body || {};

    if (!ip || typeof ip !== "string" || !isValidHostnameOrIp(ip)) {
      return res.status(400).json({ error: "Dirección IP o hostname válido requerido para consulta SNMP." });
    }
    const targetPort = port !== undefined ? Number(port) : 161;
    if (!isValidPort(targetPort)) {
      return res.status(400).json({ error: "Puerto UDP inválido (debe estar entre 1 y 65535)." });
    }

    if (forceSimulate === true) {
      const simulated = generateSynthesizedTelemetry(ip, hostHint, vendorHint, String(version || "2c"), v3Config);
      return res.json(simulated);
    }

    const telemetry = await queryRealSnmpDevice(
      ip.trim(),
      String(community || "public"),
      String(version || "2c"),
      targetPort,
      2000,
      hostHint,
      vendorHint,
      v3Config
    );

    res.json(telemetry);
  } catch (err: any) {
    console.error("Error in /api/snmp/telemetry:", err);
    res.status(500).json({ error: err.message || "Error al procesar la telemetría SNMP." });
  }
});

// ==========================================
// LAYER-2 SWITCH TOPOLOGY & LLDP/CDP ENDPOINTS
// ==========================================
router.post("/api/topology/discover", async (req, res) => {
  try {
    const {
      switchIp,
      community = "public",
      version = "2c",
      port = 161,
      v3Config,
      hostHint = "",
      vendorHint = "",
      existingDevices = []
    } = req.body || {};

    if (!switchIp || typeof switchIp !== "string" || !isValidHostnameOrIp(switchIp)) {
      return res.status(400).json({ error: "Dirección IP o hostname válido del switch requerido." });
    }
    const targetPort = port !== undefined ? Number(port) : 161;
    if (!isValidPort(targetPort)) {
      return res.status(400).json({ error: "Puerto UDP inválido." });
    }

    const topology = await discoverLiveSwitchTopology(
      switchIp.trim(),
      String(community || "public"),
      String(version || "2c"),
      v3Config,
      targetPort,
      2200,
      hostHint,
      vendorHint,
      Array.isArray(existingDevices) ? existingDevices : []
    );

    res.json(topology);
  } catch (err: any) {
    console.error("Error in /api/topology/discover:", err);
    res.status(500).json({ error: err.message || "Error al descubrir adyacencias LLDP/CDP." });
  }
});

router.post("/api/topology/full-map", async (req, res) => {
  try {
    const { switches = [], existingDevices = [] } = req.body || {};
    if (!Array.isArray(switches)) {
      return res.status(400).json({ error: "El campo 'switches' debe ser un arreglo." });
    }

    const results = [];
    for (const sw of switches.slice(0, 32)) {
      if (!sw || typeof sw.ip !== "string" || !isValidHostnameOrIp(sw.ip)) continue;
      const targetPort = sw.port !== undefined ? Number(sw.port) : 161;
      if (!isValidPort(targetPort)) continue;

      const top = await discoverLiveSwitchTopology(
        sw.ip.trim(),
        sw.community || "public",
        sw.version || "2c",
        sw.v3Config,
        targetPort,
        1500,
        sw.host,
        sw.vendor,
        Array.isArray(existingDevices) ? existingDevices : []
      );
      results.push(top);
    }

    res.json({ success: true, switches: results });
  } catch (err: any) {
    console.error("Error in /api/topology/full-map:", err);
    res.status(500).json({ error: err.message || "Error al generar mapa de switches." });
  }
});

router.post("/api/snmp/query-oid", async (req, res) => {
  try {
    const { ip, community = "public", version = "2c", port = 161, oids = [] } = req.body || {};
    if (!ip || typeof ip !== "string" || !isValidHostnameOrIp(ip)) {
      return res.status(400).json({ error: "Dirección IP o hostname válido requerido." });
    }
    const targetPort = port !== undefined ? Number(port) : 161;
    if (!isValidPort(targetPort)) {
      return res.status(400).json({ error: "Puerto UDP inválido." });
    }
    if (!Array.isArray(oids) || oids.length === 0 || !oids.every(isValidOid)) {
      return res.status(400).json({ error: "Parámetros inválidos. Se requiere una lista válida de OIDs numéricos." });
    }

    const cleanOids = oids.slice(0, 32).map((o: string) => o.trim().replace(/^\./, ""));
    const snmpLib = await import("net-snmp");
    const v = version === "1" ? snmpLib.default.Version1 : snmpLib.default.Version2c;

    const session = snmpLib.default.createSession(ip.trim(), String(community || "public"), {
      port: targetPort,
      version: v,
      timeout: 1800,
      retries: 1
    });

    session.get(cleanOids, (err: any, varbinds: any[]) => {
      try {
        session.close();
      } catch {}

      if (err) {
        return res.json({
          success: false,
          isLive: false,
          results: [],
          message: err.message || `Timeout o sin respuesta del agente SNMP en ${ip}:${targetPort}.`
        });
      }

      const results = (varbinds || []).map((vb: any) => {
        const isErr = snmpLib.default.isVarbindError(vb);
        return {
          oid: vb.oid,
          type: snmpLib.default.ObjectType[vb.type] || String(vb.type),
          value: isErr ? `Error SNMP: ${snmpLib.default.varbindError(vb)}` : (vb.value ? vb.value.toString() : ""),
          isLive: !isErr
        };
      });

      res.json({ success: true, isLive: true, results });
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error al consultar OIDs." });
  }
});

export default router;
