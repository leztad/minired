import { Router } from "express";
import { authenticate, type AuthenticatedRequest } from "../authMiddleware";
import { recordAuditEvent } from "../auditTrailService";
import { isBlockedLoopbackOrMetadata, isValidHostnameOrIp } from "../utils/networkValidators";
import {
  getMaintenanceWindows,
  saveMaintenanceWindow,
  deleteMaintenanceWindow,
  getQuickMutes,
  setQuickMute,
  removeQuickMute,
  isDeviceSilenced
} from "../maintenanceService";
import {
  auditCertificate,
  getMonitoredSslSites,
  addMonitoredSslSite,
  deleteMonitoredSslSite,
  runBatchSslAudit
} from "../sslAuditService";
import {
  getApprovedDevices,
  addApprovedDevice,
  removeApprovedDevice,
  analyzeRogueAndConflicts
} from "../rogueSecurityService";
import { generateSlaReport } from "../slaReportService";
import {
  getSwitchBackupDevices,
  registerSwitchDevice,
  addConfigRevision,
  computeConfigDiff
} from "../configBackupService";

const router = Router();
router.use(["/api/maintenance", "/api/ssl", "/api/security", "/api/sla", "/api/configs"], authenticate);

// ==========================================
// MAINTENANCE WINDOWS & QUICK MUTE API
// ==========================================
router.get("/api/maintenance/windows", (_req, res) => {
  res.json(getMaintenanceWindows());
});

router.post("/api/maintenance/windows", (req, res) => {
  try {
    const win = req.body;
    if (!win.name || !win.startTime || !win.endTime) {
      return res.status(400).json({ error: "Faltan campos requeridos (nombre, fecha inicio, fecha fin)." });
    }
    const updated = saveMaintenanceWindow(win);
    res.json({ success: true, windows: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/api/maintenance/windows/:id", (req, res) => {
  const updated = deleteMaintenanceWindow(req.params.id);
  res.json({ success: true, windows: updated });
});

router.get("/api/maintenance/quick-mutes", (_req, res) => {
  res.json(getQuickMutes());
});

router.post("/api/maintenance/quick-mute", (req, res) => {
  try {
    const { ip, durationMinutes, reason, hostName } = req.body;
    if (!ip || durationMinutes === undefined) {
      return res.status(400).json({ error: "IP y duración en minutos requeridos." });
    }
    const mutes = setQuickMute(ip, Number(durationMinutes), reason, hostName);
    res.json({ success: true, quickMutes: mutes });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/api/maintenance/quick-mute/:ip", (req, res) => {
  const mutes = removeQuickMute(req.params.ip);
  res.json({ success: true, quickMutes: mutes });
});

router.get("/api/maintenance/check/:ip", (req, res) => {
  const status = isDeviceSilenced(req.params.ip);
  res.json(status);
});

// ==========================================
// SSL / TLS AUDIT API
// ==========================================
router.post("/api/ssl/audit", async (req, res) => {
  try {
    const { host, port } = req.body || {};
    if (!host || typeof host !== "string") {
      return res.status(400).json({ error: "Host o dirección IP requerida para auditar SSL." });
    }
    const cleanHost = host.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").split(":")[0];
    if (!isValidHostnameOrIp(cleanHost)) {
      return res.status(400).json({ error: "Formato de host o IP inválido." });
    }
    if (isBlockedLoopbackOrMetadata(cleanHost)) {
      return res.status(400).json({ error: "Destino restringido por seguridad (loopback o metadata)." });
    }
    const targetPort = port !== undefined ? Number(port) : 443;
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      return res.status(400).json({ error: "Puerto TLS inválido." });
    }
    const result = await auditCertificate(cleanHost, targetPort);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error al auditar certificado TLS." });
  }
});

router.get("/api/ssl/monitored", (_req, res) => {
  res.json(getMonitoredSslSites());
});

router.post("/api/ssl/monitored", (req, res) => {
  try {
    const { host, port, label } = req.body || {};
    if (!host || typeof host !== "string") {
      return res.status(400).json({ error: "Host o dominio requerido." });
    }
    const cleanHost = host.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").split(":")[0];
    if (!isValidHostnameOrIp(cleanHost) || isBlockedLoopbackOrMetadata(cleanHost)) {
      return res.status(400).json({ error: "Host inválido o restringido por seguridad." });
    }
    const targetPort = port !== undefined ? Number(port) : 443;
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      return res.status(400).json({ error: "Puerto TLS inválido." });
    }
    const sites = addMonitoredSslSite(cleanHost, targetPort, label);
    res.json({ success: true, sites });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/api/ssl/monitored/:id", (req, res) => {
  const sites = deleteMonitoredSslSite(req.params.id);
  res.json({ success: true, sites });
});

router.post("/api/ssl/batch-audit", async (_req, res) => {
  try {
    const sites = await runBatchSslAudit();
    res.json({ success: true, sites });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error al ejecutar lote de auditoría SSL." });
  }
});

// ==========================================
// ROGUE DEVICES & ARP SECURITY API
// ==========================================
router.get("/api/security/approved", (_req, res) => {
  res.json(getApprovedDevices());
});

router.post("/api/security/approved", (req: AuthenticatedRequest, res) => {
  try {
    const device = req.body;
    if (!device.mac || !device.hostName) {
      return res.status(400).json({ error: "MAC y Nombre de equipo requeridos para lista blanca." });
    }
    const devices = addApprovedDevice(device);
    recordAuditEvent({
      username: req.user?.username,
      role: req.user?.role,
      category: "security",
      action: "Dispositivo aprobado en Lista Blanca MAC",
      target: `${device.hostName} (${device.mac})`,
      severity: "info"
    });
    res.json({ success: true, approvedDevices: devices });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/api/security/approved/:mac", (req: AuthenticatedRequest, res) => {
  const devices = removeApprovedDevice(req.params.mac);
  recordAuditEvent({
    username: req.user?.username,
    role: req.user?.role,
    category: "security",
    action: "Dispositivo eliminado de Lista Blanca MAC",
    target: req.params.mac,
    severity: "warning"
  });
  res.json({ success: true, approvedDevices: devices });
});

router.post("/api/security/analyze", (req, res) => {
  try {
    const { devices } = req.body;
    const analysis = analyzeRogueAndConflicts(Array.isArray(devices) ? devices : []);
    res.json(analysis);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error al analizar dispositivos de seguridad." });
  }
});

// ==========================================
// SLA & UPTIME REPORTS API
// ==========================================
router.post("/api/sla/report", (req, res) => {
  try {
    const { devices, organizationName, auditorName } = req.body;
    const report = generateSlaReport(
      Array.isArray(devices) ? devices : [],
      organizationName,
      auditorName
    );
    res.json(report);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error al generar informe SLA." });
  }
});

// ==========================================
// SWITCH CONFIG BACKUPS & DIFF API
// ==========================================
router.get("/api/configs/switches", (_req, res) => {
  res.json(getSwitchBackupDevices());
});

router.post("/api/configs/switches", (req, res) => {
  try {
    const { device, initialConfig } = req.body;
    if (!device || !device.name || !device.ip) {
      return res.status(400).json({ error: "Nombre e IP del switch requeridos." });
    }
    const updated = registerSwitchDevice(device, initialConfig);
    res.json({ success: true, devices: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/configs/revisions", (req: AuthenticatedRequest, res) => {
  try {
    const { deviceId, configText, author, changeSummary, versionLabel } = req.body;
    if (!deviceId || !configText) {
      return res.status(400).json({ error: "ID del dispositivo y texto de configuración requeridos." });
    }
    const updated = addConfigRevision(deviceId, configText, author || req.user?.username, changeSummary, versionLabel);
    recordAuditEvent({
      username: req.user?.username,
      role: req.user?.role,
      category: "backup",
      action: "Nueva revisión de configuración de switch guardada",
      target: deviceId,
      details: changeSummary || versionLabel || undefined,
      severity: "info"
    });
    res.json({ success: true, devices: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/configs/diff", (req, res) => {
  try {
    const { oldText, newText } = req.body;
    if (oldText === undefined || newText === undefined) {
      return res.status(400).json({ error: "Se requieren oldText y newText para comparar." });
    }
    const diff = computeConfigDiff(oldText, newText);
    res.json(diff);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error al calcular Diff de configuración." });
  }
});

export default router;
