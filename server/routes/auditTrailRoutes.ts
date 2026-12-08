import { Router } from "express";
import { authenticate, requireAdmin, type AuthenticatedRequest } from "../authMiddleware";
import {
  clearAuditEvents,
  getAuditEvents,
  recordAuditEvent,
  type AuditCategory,
  type AuditSeverity
} from "../auditTrailService";

const router = Router();

const VALID_CATEGORIES = new Set<AuditCategory>([
  "auth",
  "credentials",
  "security",
  "export",
  "backup",
  "config",
  "system"
]);

const VALID_SEVERITIES = new Set<AuditSeverity>(["info", "warning", "critical"]);

router.get("/api/audit-trail", authenticate, (req: AuthenticatedRequest, res) => {
  const category = typeof req.query.category === "string" ? req.query.category : undefined;
  const search = typeof req.query.search === "string" ? req.query.search : undefined;
  const limit = req.query.limit ? Number(req.query.limit) : 200;
  const events = getAuditEvents({ category, search, limit });
  res.json(events);
});

router.post("/api/audit-trail", authenticate, (req: AuthenticatedRequest, res) => {
  const { category, action, target, details, severity } = req.body || {};
  if (!action || typeof action !== "string") {
    return res.status(400).json({ error: "El campo 'action' es obligatorio." });
  }

  const safeCategory: AuditCategory = VALID_CATEGORIES.has(category) ? category : "system";
  const safeSeverity: AuditSeverity = VALID_SEVERITIES.has(severity) ? severity : "info";

  const event = recordAuditEvent({
    username: req.user?.username || "operator",
    role: req.user?.role || "auditor",
    category: safeCategory,
    action,
    target: typeof target === "string" ? target : undefined,
    details: typeof details === "string" ? details : undefined,
    severity: safeSeverity
  });

  res.json({ success: true, event });
});

router.delete("/api/audit-trail", authenticate, requireAdmin, (req: AuthenticatedRequest, res) => {
  clearAuditEvents();
  recordAuditEvent({
    username: req.user?.username,
    role: req.user?.role,
    category: "system",
    action: "Limpieza del registro histórico de auditoría",
    severity: "warning"
  });
  res.json({ success: true, message: "Registro de auditoría reiniciado." });
});

export default router;
