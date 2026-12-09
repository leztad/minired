import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";

export type AuditCategory =
  | "auth"
  | "credentials"
  | "security"
  | "export"
  | "backup"
  | "config"
  | "system";

export type AuditSeverity = "info" | "warning" | "critical";

export interface AuditTrailEvent {
  id: string;
  timestamp: string;
  username: string;
  role: string;
  category: AuditCategory;
  action: string;
  target?: string;
  details?: string;
  severity: AuditSeverity;
}

const MAX_AUDIT_EVENTS = 500;
const AUDIT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

function resolveAuditTrailFile(): string {
  const cwdFile = path.join(process.cwd(), "audit-trail.json");
  try {
    fs.accessSync(process.cwd(), fs.constants.W_OK);
    return cwdFile;
  } catch {
    const configDir = path.join(os.homedir(), ".redmonitor");
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true });
    }
    return path.join(configDir, "audit-trail.json");
  }
}

const AUDIT_TRAIL_FILE = resolveAuditTrailFile();

function pruneAuditEvents(events: AuditTrailEvent[]): AuditTrailEvent[] {
  const cutoff = Date.now() - AUDIT_RETENTION_MS;
  return events
    .filter((e) => {
      const ts = Date.parse(e.timestamp);
      return Number.isNaN(ts) || ts >= cutoff;
    })
    .slice(0, MAX_AUDIT_EVENTS);
}

function readEvents(): AuditTrailEvent[] {
  if (!fs.existsSync(AUDIT_TRAIL_FILE)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(AUDIT_TRAIL_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? pruneAuditEvents(parsed) : [];
  } catch {
    return [];
  }
}

function writeEvents(events: AuditTrailEvent[]): void {
  try {
    fs.writeFileSync(AUDIT_TRAIL_FILE, JSON.stringify(pruneAuditEvents(events), null, 2), "utf8");
  } catch (err) {
    console.error("Failed to write audit trail file:", err);
  }
}

export function recordAuditEvent(input: {
  username?: string;
  role?: string;
  category: AuditCategory;
  action: string;
  target?: string;
  details?: string;
  severity?: AuditSeverity;
}): AuditTrailEvent {
  const existing = readEvents();
  const event: AuditTrailEvent = {
    id: crypto.randomUUID ? crypto.randomUUID() : `aud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    username: (input.username || "system").trim(),
    role: input.role || "system",
    category: input.category,
    action: input.action.trim(),
    target: input.target ? input.target.trim().slice(0, 160) : undefined,
    details: input.details ? input.details.trim().slice(0, 400) : undefined,
    severity: input.severity || "info"
  };

  const next = pruneAuditEvents([event, ...existing]);
  writeEvents(next);
  return event;
}

export function getAuditEvents(filters?: {
  category?: string;
  search?: string;
  limit?: number;
}): AuditTrailEvent[] {
  let events = readEvents();
  if (filters?.category && filters.category !== "all") {
    events = events.filter((e) => e.category === filters.category);
  }
  if (filters?.search && filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    events = events.filter(
      (e) =>
        e.action.toLowerCase().includes(q) ||
        e.username.toLowerCase().includes(q) ||
        (e.target || "").toLowerCase().includes(q) ||
        (e.details || "").toLowerCase().includes(q)
    );
  }
  const limit = Math.min(MAX_AUDIT_EVENTS, Math.max(1, filters?.limit || 200));
  return events.slice(0, limit);
}

export function clearAuditEvents(): void {
  writeEvents([]);
}
