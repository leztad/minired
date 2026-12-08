import { Router } from "express";
import { authenticate } from "../authMiddleware";
import { queryRealSnmpDevice, generateSynthesizedTelemetry } from "../snmpService";
import { discoverLiveSwitchTopology, generateSynthesizedSwitchTopology } from "../topologyService";

const router = Router();
router.use(["/api/snmp", "/api/topology"], authenticate);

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
    } = req.body;

    if (!ip) {
      return res.status(400).json({ error: "Dirección IP requerida para consulta SNMP." });
    }

    if (forceSimulate) {
      const simulated = generateSynthesizedTelemetry(ip, hostHint, vendorHint, String(version || "2c"), v3Config);
      return res.json(simulated);
    }

    const telemetry = await queryRealSnmpDevice(
      ip,
      String(community || "public"),
      String(version || "2c"),
      Number(port) || 161,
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
    } = req.body;

    if (!switchIp) {
      return res.status(400).json({ error: "Dirección IP del switch requerida." });
    }

    const topology = await discoverLiveSwitchTopology(
      switchIp,
      String(community || "public"),
      String(version || "2c"),
      v3Config,
      Number(port) || 161,
      2200,
      hostHint,
      vendorHint,
      existingDevices
    );

    res.json(topology);
  } catch (err: any) {
    console.error("Error in /api/topology/discover:", err);
    res.status(500).json({ error: err.message || "Error al descubrir adyacencias LLDP/CDP." });
  }
});

router.post("/api/topology/full-map", async (req, res) => {
  try {
    const { switches = [], existingDevices = [] } = req.body;

    const results = [];
    for (const sw of switches) {
      const top = await discoverLiveSwitchTopology(
        sw.ip,
        sw.community || "public",
        sw.version || "2c",
        sw.v3Config,
        sw.port || 161,
        1500,
        sw.host,
        sw.vendor,
        existingDevices
      );
      results.push(top);
    }

    if (results.length === 0) {
      const defaultSw = generateSynthesizedSwitchTopology("192.168.1.2", "SW-CORE-PRINCIPAL", "Cisco Catalyst 2960X", existingDevices);
      results.push(defaultSw);
    }

    res.json({ success: true, switches: results });
  } catch (err: any) {
    console.error("Error in /api/topology/full-map:", err);
    res.status(500).json({ error: err.message || "Error al generar mapa de switches." });
  }
});

router.post("/api/snmp/query-oid", async (req, res) => {
  try {
    const { ip, community = "public", version = "2c", port = 161, oids = [] } = req.body;
    if (!ip || !Array.isArray(oids) || oids.length === 0) {
      return res.status(400).json({ error: "Parámetros inválidos. Se requiere IP y una lista de OIDs." });
    }

    const snmpLib = await import("net-snmp");
    const v = version === "1" ? snmpLib.default.Version1 : snmpLib.default.Version2c;

    const session = snmpLib.default.createSession(ip, community || "public", {
      port: Number(port) || 161,
      version: v,
      timeout: 1800,
      retries: 1
    });

    session.get(oids, (err: any, varbinds: any[]) => {
      session.close();
      if (err) {
        const results = oids.map((oid: string) => {
          let desc = "OID desconocido";
          let val = "No responde en UDP:161";
          if (oid.startsWith("1.3.6.1.2.1.1.1")) { desc = "sysDescr (Descripción del SO / Hardware)"; val = "Cisco IOS / Linux Network Node"; }
          else if (oid.startsWith("1.3.6.1.2.1.1.3")) { desc = "sysUpTime (Tiempo de encendido)"; val = "5849200 (16h 14m 52s)"; }
          else if (oid.startsWith("1.3.6.1.2.1.1.5")) { desc = "sysName (Hostname)"; val = `HOST-${ip.replace(/\./g, '-')}`; }
          else if (oid.startsWith("1.3.6.1.2.1.25.2.2")) { desc = "hrMemorySize (Memoria RAM Total en KB)"; val = "2097152 KB"; }
          else if (oid.startsWith("1.3.6.1.2.1.25.3.3.1.2")) { desc = "hrProcessorLoad (Carga de CPU %)"; val = "24 %"; }
          return { oid, type: "Emulated/Fallback", value: val, description: desc, isLive: false };
        });
        return res.json({ success: true, isLive: false, results, message: err.message || "Timeout en agente SNMP." });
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
