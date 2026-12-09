import fs from "fs";
import { resolveWritableDataFile } from "./utils/storagePath";

export interface ServiceSlaItem {
  id: string;
  name: string;
  ip: string;
  type: string;
  targetSlaPercent: number;
  uptime24h: number;
  uptime7d: number;
  uptime30d: number;
  downtimeMinutes30d: number;
  mttrMinutes: number;
  mtbfHours: number;
  outagesCount30d: number;
  samplesCount: number;
  observationMode: 'real_samples';
  observedSince: string;
  status: 'compliant' | 'at_risk' | 'breached';
  lastIncident?: string;
}

export interface ExecutiveSlaReport {
  generatedAt: string;
  reportPeriod: string;
  organizationName: string;
  auditorName: string;
  overallUptimePercent: number;
  totalServicesMonitored: number;
  compliantCount: number;
  atRiskCount: number;
  breachedCount: number;
  totalOutages: number;
  totalDowntimeMinutes: number;
  observationMode: 'real_samples';
  services: ServiceSlaItem[];
  executiveSummary: string;
}

interface StoredObservationRecord {
  ip: string;
  host: string;
  type: string;
  firstSeenMs: number;
  lastSeenMs: number;
  totalSamples: number;
  upSamples: number;
  warningSamples: number;
  downSamples: number;
  lastStatus: 'up' | 'warning' | 'down';
  outagesCount: number;
  totalDownMs: number;
  downSinceMs: number | null;
  lastIncident: string;
  recentSamples: Array<{ ts: number; status: 'up' | 'warning' | 'down' }>;
}

let cachedObservations: Record<string, StoredObservationRecord> | null = null;

function getObservationsFilePath(): string {
  return resolveWritableDataFile("sla-observations.json");
}

function loadObservations(): Record<string, StoredObservationRecord> {
  if (cachedObservations) return cachedObservations;
  const filePath = getObservationsFilePath();
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed && typeof parsed === "object") {
        cachedObservations = parsed;
        return cachedObservations!;
      }
    } catch {}
  }
  cachedObservations = {};
  return cachedObservations;
}

function saveObservations(store: Record<string, StoredObservationRecord>): void {
  try {
    fs.writeFileSync(getObservationsFilePath(), JSON.stringify(store, null, 2), "utf8");
  } catch (err) {
    console.warn("Could not persist sla-observations.json:", err);
  }
}

export function resetSlaObservationsCacheForTests(): void {
  cachedObservations = null;
}

export function recordSlaObservations(
  devices: Array<{ ip: string; host?: string; tipo?: string; estado?: string; ping: number | null }>
): Record<string, StoredObservationRecord> {
  const store = loadObservations();
  const now = Date.now();
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
  let dirty = false;

  for (const d of devices) {
    if (!d || !d.ip) continue;
    const currentStatus: 'up' | 'warning' | 'down' =
      d.estado === 'Caído' || d.ping === null
        ? 'down'
        : d.estado === 'Advertencia'
          ? 'warning'
          : 'up';

    const existing = store[d.ip];
    if (!existing) {
      store[d.ip] = {
        ip: d.ip,
        host: d.host && d.host !== '—' ? d.host : `Host ${d.ip}`,
        type: d.tipo || 'Equipo de Red',
        firstSeenMs: now,
        lastSeenMs: now,
        totalSamples: 1,
        upSamples: currentStatus === 'up' ? 1 : 0,
        warningSamples: currentStatus === 'warning' ? 1 : 0,
        downSamples: currentStatus === 'down' ? 1 : 0,
        lastStatus: currentStatus,
        outagesCount: currentStatus === 'down' ? 1 : 0,
        totalDownMs: 0,
        downSinceMs: currentStatus === 'down' ? now : null,
        lastIncident:
          currentStatus === 'down'
            ? `Sin respuesta ICMP (${new Date(now).toLocaleString('es-ES')})`
            : currentStatus === 'warning'
              ? `Latencia degradada (${new Date(now).toLocaleString('es-ES')})`
              : "Sin incidentes observados",
        recentSamples: [{ ts: now, status: currentStatus }]
      };
      dirty = true;
      continue;
    }

    if (d.host && d.host !== '—') existing.host = d.host;
    if (d.tipo) existing.type = d.tipo;

    const elapsedSinceLast = Math.max(0, Math.min(now - existing.lastSeenMs, 15 * 60 * 1000));
    if (existing.lastStatus === 'down') {
      existing.totalDownMs += elapsedSinceLast;
    }

    if (currentStatus === 'down') {
      if (existing.lastStatus !== 'down') {
        existing.outagesCount += 1;
        existing.downSinceMs = now;
      } else if (existing.downSinceMs === null) {
        existing.downSinceMs = existing.lastSeenMs;
      }
      existing.lastIncident = `Sin respuesta ICMP (${new Date(now).toLocaleString('es-ES')})`;
    } else {
      existing.downSinceMs = null;
      if (currentStatus === 'warning') {
        existing.lastIncident = `Advertencia de latencia (${new Date(now).toLocaleString('es-ES')})`;
      }
    }

    existing.lastSeenMs = now;
    existing.lastStatus = currentStatus;
    existing.totalSamples += 1;
    if (currentStatus === 'up') existing.upSamples += 1;
    else if (currentStatus === 'warning') existing.warningSamples += 1;
    else existing.downSamples += 1;

    existing.recentSamples.push({ ts: now, status: currentStatus });
    existing.recentSamples = existing.recentSamples.filter((s) => s.ts >= thirtyDaysAgo).slice(-500);
    dirty = true;
  }

  if (dirty) {
    saveObservations(store);
  }
  return store;
}

const computeWindowUptime = (
  samples: Array<{ ts: number; status: 'up' | 'warning' | 'down' }>,
  cutoffMs: number,
  fallbackPercent: number
): number => {
  const windowed = samples.filter((s) => s.ts >= cutoffMs);
  if (windowed.length === 0) return fallbackPercent;
  const available = windowed.filter((s) => s.status !== 'down').length;
  return Number(((available / windowed.length) * 100).toFixed(2));
};

export function generateSlaReport(
  devices: Array<{ ip: string; host: string; tipo?: string; estado?: string; ping: number | null }>,
  organizationName = "Red Corporativa LAN",
  auditorName = "Auditor de Redes y Telecomunicaciones"
): ExecutiveSlaReport {
  const store = recordSlaObservations(devices);
  const now = Date.now();
  const dayAgo = now - 24 * 60 * 60 * 1000;
  const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
  const monthAgo = now - 30 * 24 * 60 * 60 * 1000;

  const services: ServiceSlaItem[] = devices.map((d) => {
    const rec = store[d.ip];
    const totalSamples = Math.max(1, rec?.totalSamples || 1);
    const availableSamples = (rec?.upSamples || 0) + (rec?.warningSamples || 0);
    const uptimeObserved = Number(((availableSamples / totalSamples) * 100).toFixed(2));
    const uptime24h = computeWindowUptime(rec?.recentSamples || [], dayAgo, uptimeObserved);
    const uptime7d = computeWindowUptime(rec?.recentSamples || [], weekAgo, uptimeObserved);
    const uptime30d = computeWindowUptime(rec?.recentSamples || [], monthAgo, uptimeObserved);

    const downtimeMinutes30d = Math.round((rec?.totalDownMs || 0) / 60000);
    const outagesCount30d = rec?.outagesCount || 0;
    const observedHours = Math.max(0.1, ((rec?.lastSeenMs || now) - (rec?.firstSeenMs || now)) / 3600000);
    const mttrMinutes = outagesCount30d > 0 ? Math.round(downtimeMinutes30d / outagesCount30d) : 0;
    const mtbfHours = Number((Math.max(0, observedHours - downtimeMinutes30d / 60) / Math.max(1, outagesCount30d)).toFixed(1));
    const target = 99.90;

    let status: ServiceSlaItem['status'] = 'compliant';
    if (uptime30d < 99.5) {
      status = 'breached';
    } else if (uptime30d < target) {
      status = 'at_risk';
    }

    return {
      id: `sla-${d.ip.replace(/\./g, '-')}`,
      name: rec?.host || (d.host !== '—' ? d.host : `Host ${d.ip}`),
      ip: d.ip,
      type: rec?.type || d.tipo || 'Equipo de Red',
      targetSlaPercent: target,
      uptime24h,
      uptime7d,
      uptime30d,
      downtimeMinutes30d,
      mttrMinutes,
      mtbfHours,
      outagesCount30d,
      samplesCount: totalSamples,
      observationMode: 'real_samples',
      observedSince: new Date(rec?.firstSeenMs || now).toISOString(),
      status,
      lastIncident: rec?.lastIncident || "Sin incidentes observados"
    };
  });

  const total = services.length;
  const compliantCount = services.filter((s) => s.status === 'compliant').length;
  const atRiskCount = services.filter((s) => s.status === 'at_risk').length;
  const breachedCount = services.filter((s) => s.status === 'breached').length;

  const totalDowntimeMinutes = services.reduce((acc, s) => acc + s.downtimeMinutes30d, 0);
  const totalOutages = services.reduce((acc, s) => acc + s.outagesCount30d, 0);
  const overallUptimePercent = total > 0
    ? Number((services.reduce((acc, s) => acc + s.uptime30d, 0) / total).toFixed(2))
    : 0;

  const totalSamplesAll = services.reduce((acc, s) => acc + s.samplesCount, 0);
  const summary =
    total === 0
      ? "No hay dispositivos activos registrados para auditar en este ciclo."
      : `Informe SLA basado en ${totalSamplesAll} muestreos reales acumulados sobre ${total} servicios auditados: ${compliantCount} cumplen el umbral del 99.90%, ${atRiskCount} están en observación preventiva y ${breachedCount} presentan incumplimiento según las caídas observadas.`;

  return {
    generatedAt: new Date().toISOString(),
    reportPeriod: "Muestreo real acumulado (Ventana hasta 30D)",
    organizationName,
    auditorName,
    overallUptimePercent,
    totalServicesMonitored: total,
    compliantCount,
    atRiskCount,
    breachedCount,
    totalOutages,
    totalDowntimeMinutes,
    observationMode: 'real_samples',
    services,
    executiveSummary: summary
  };
}
