import { Router } from "express";
import { authenticate, type AuthenticatedRequest } from "../authMiddleware";
import { recordAuditEvent } from "../auditTrailService";
import {
  getNotificationChannels,
  saveNotificationChannels,
  sendToChannel,
  dispatchAlertToAllChannels,
  getDeliveryHistory,
  clearDeliveryHistory,
  type AlertPayload
} from "../notificationService";
import {
  getSyslogEvents,
  getTrapEvents,
  clearSyslogEvents,
  clearTrapEvents,
  parseSyslogMessage,
  recordTrapEvent
} from "../syslogTrapService";

const router = Router();
router.use(["/api/notifications", "/api/syslog", "/api/traps"], authenticate);

// ==========================================
// EXTERNAL NOTIFICATION CHANNELS API
// ==========================================
router.get("/api/notifications/channels", (_req, res) => {
  try {
    const channels = getNotificationChannels();
    res.json(channels);
  } catch (e: any) {
    res.status(500).json({ error: e.message || "Error al obtener canales." });
  }
});

router.post("/api/notifications/channels", (req: AuthenticatedRequest, res) => {
  try {
    const { channels } = req.body;
    if (!Array.isArray(channels)) {
      return res.status(400).json({ error: "Se esperaba un array de canales de notificación." });
    }
    saveNotificationChannels(channels);
    recordAuditEvent({
      username: req.user?.username,
      role: req.user?.role,
      category: "config",
      action: "Actualización de canales de notificación externos",
      details: `${channels.length} canal(es) configurados`,
      severity: "info"
    });
    res.json({ success: true, channels });
  } catch (e: any) {
    res.status(500).json({ error: e.message || "Error al guardar canales." });
  }
});

router.post("/api/notifications/test", async (req, res) => {
  try {
    const { channelId, customTitle, customMessage } = req.body;
    const channels = getNotificationChannels();
    const channel = channels.find(c => c.id === channelId);

    if (!channel) {
      return res.status(404).json({ error: "Canal de notificación no encontrado." });
    }

    const testAlert: AlertPayload = {
      title: customTitle || "Prueba de Canal de Alerta",
      message: customMessage || "Este es un mensaje de verificación transmitido desde RedMonitor PRO para confirmar la conectividad y entrega de alertas en tiempo real.",
      severity: "info",
      eventType: "test",
      deviceIp: "192.168.1.1",
      deviceHost: "ROUTER-PRINCIPAL",
      metric: "Latencia ICMP",
      value: "1.4 ms",
      location: "Centro de Cómputo Principal",
      timestamp: new Date().toLocaleTimeString("es-ES")
    };

    const deliveryLog = await sendToChannel(channel, testAlert);
    res.json(deliveryLog);
  } catch (e: any) {
    res.status(500).json({ error: e.message || "Error al enviar notificación de prueba." });
  }
});

router.post("/api/notifications/dispatch", async (req, res) => {
  try {
    const { alert } = req.body;
    if (!alert || !alert.title || !alert.message) {
      return res.status(400).json({ error: "Faltan datos de la alerta (título y mensaje requeridos)." });
    }

    const results = await dispatchAlertToAllChannels(alert);
    res.json({ success: true, deliveredCount: results.length, results });
  } catch (e: any) {
    res.status(500).json({ error: e.message || "Error al despachar alertas." });
  }
});

router.get("/api/notifications/history", (_req, res) => {
  res.json(getDeliveryHistory());
});

router.delete("/api/notifications/history", (_req, res) => {
  clearDeliveryHistory();
  res.json({ success: true, message: "Historial de entregas limpiado." });
});

// ==========================================
// SYSLOG & SNMP TRAPS API (PASSIVE RECEIVER)
// ==========================================
router.get("/api/syslog", (_req, res) => {
  res.json(getSyslogEvents());
});

router.post("/api/syslog/clear", (_req, res) => {
  clearSyslogEvents();
  res.json({ success: true, message: "Búfer de eventos Syslog vaciado." });
});

router.post("/api/syslog/simulate", async (req, res) => {
  try {
    const { message, severity, hostname, sourceIp } = req.body;
    const priMap: Record<string, number> = {
      Emergency: 0, Alert: 1, Critical: 2, Error: 3, Warning: 4, Notice: 5, Informational: 6, Debug: 7
    };
    const sev = severity || 'Critical';
    const pri = (23 * 8) + (priMap[sev] !== undefined ? priMap[sev] : 2);
    const rawMsg = `<${pri}>${new Date().toLocaleDateString('en-US', { month: 'short', day: '2-digit' })} ${new Date().toLocaleTimeString()} ${hostname || 'SW-SIMULADO-01'} %NET-SYS: ${message || 'Evento simulado de hardware'}`;

    const event = parseSyslogMessage(rawMsg, sourceIp || '192.168.1.1');

    if (sev === 'Critical' || sev === 'Alert' || sev === 'Emergency') {
      await dispatchAlertToAllChannels({
        title: `🚨 Syslog ${sev}: ${event.hostname}`,
        message: `${event.tag}: ${event.message}`,
        severity: 'critical',
        eventType: 'syslog_alert',
        deviceIp: event.sourceIp,
        deviceHost: event.hostname,
        metric: 'Syslog Event',
        value: sev,
        timestamp: new Date().toLocaleTimeString()
      });
    }

    res.json({ success: true, event });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error al simular Syslog." });
  }
});

router.get("/api/traps", (_req, res) => {
  res.json(getTrapEvents());
});

router.post("/api/traps/clear", (_req, res) => {
  clearTrapEvents();
  res.json({ success: true, message: "Búfer de SNMP Traps vaciado." });
});

router.post("/api/traps/simulate", async (req, res) => {
  try {
    const { sourceIp, trapType, description, severity } = req.body;
    const trap = recordTrapEvent({
      sourceIp: sourceIp || "192.168.1.1",
      trapType: trapType || "linkDown",
      enterpriseOid: "1.3.6.1.6.3.1.1.5.3",
      uptime: "32 days, 14:10:02",
      varbinds: [
        { oid: "1.3.6.1.2.1.2.2.1.1.12", type: "Integer", value: "12" },
        { oid: "1.3.6.1.2.1.2.2.1.2.12", type: "OctetString", value: "GigabitEthernet1/0/12" },
        { oid: "1.3.6.1.2.1.2.2.1.8.12", type: "Integer", value: "2 (down)" }
      ],
      severity: severity || "Critical",
      description: description || "Trap linkDown: Pérdida abrupta de enlace físico en puerto GigabitEthernet1/0/12"
    });

    if (trap.severity === 'Critical') {
      await dispatchAlertToAllChannels({
        title: `⚡ SNMP Trap Crítico: ${trap.trapType} en ${trap.sourceIp}`,
        message: trap.description,
        severity: 'critical',
        eventType: 'trap_alert',
        deviceIp: trap.sourceIp,
        metric: 'SNMP Trap',
        value: trap.trapType,
        timestamp: new Date().toLocaleTimeString()
      });
    }

    res.json({ success: true, trap });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error al simular trampa SNMP." });
  }
});

export default router;
