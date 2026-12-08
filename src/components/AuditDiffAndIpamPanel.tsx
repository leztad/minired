import React, { useEffect, useMemo, useState } from 'react';
import {
  GitCompare,
  Network,
  AlertTriangle,
  CheckCircle2,
  PlusCircle,
  MinusCircle,
  Copy,
  Check,
  Download,
  RefreshCw,
  Server,
  ShieldAlert,
  ArrowUpDown,
  MapPin
} from 'lucide-react';
import { Device, LocationProfile } from '../types';
import { asyncGetItem } from '../utils/storageUtils';
import {
  computeAuditDiff,
  exportDhcpReservations,
  generateIpamSubnetEntries,
  type IpamEntry,
  type IpamStatus
} from '../utils/auditDiffUtils';

export interface HistoricalSnapshotItem {
  id: string;
  timestamp: string;
  location: string;
  totalDevices: number;
  avgLatency: number;
  score: number;
  devicesSnapshot: Device[];
}

interface AuditDiffAndIpamPanelProps {
  mode: 'diff' | 'ipam';
  devices: Device[];
  locationName: string;
  auditHistory: HistoricalSnapshotItem[];
  onAddLog: (msg: string, type: 'info' | 'success' | 'warning' | 'error') => void;
}

const STATUS_STYLE: Record<IpamStatus, { bg: string; label: string; dot: string }> = {
  occupied_ok: {
    bg: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30',
    label: 'Ocupado OK',
    dot: 'bg-emerald-400'
  },
  warning: {
    bg: 'bg-amber-500/20 border-amber-500/40 text-amber-300 hover:bg-amber-500/30',
    label: 'Advertencia',
    dot: 'bg-amber-400'
  },
  down: {
    bg: 'bg-rose-500/20 border-rose-500/40 text-rose-300 hover:bg-rose-500/30',
    label: 'Caído',
    dot: 'bg-rose-400'
  },
  conflict: {
    bg: 'bg-fuchsia-500/25 border-fuchsia-500/60 text-fuchsia-300 hover:bg-fuchsia-500/35',
    label: 'Conflicto MAC',
    dot: 'bg-fuchsia-400'
  },
  available: {
    bg: 'bg-slate-900/60 border-slate-800/70 text-slate-500 hover:bg-slate-800/70 hover:text-slate-300',
    label: 'Disponible',
    dot: 'bg-slate-600'
  }
};

function AuditDiffAndIpamPanel({
  mode,
  devices,
  locationName,
  auditHistory,
  onAddLog
}: AuditDiffAndIpamPanelProps) {
  const [savedLocations, setSavedLocations] = useState<LocationProfile[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('');

  // IPAM state
  const detectedSubnets = useMemo(() => {
    const set = new Set<string>();
    devices.forEach((d) => {
      if (d.segmento) set.add(d.segmento);
      else if (d.ip) {
        const parts = d.ip.split('.');
        if (parts.length === 4) set.add(`${parts[0]}.${parts[1]}.${parts[2]}.0/24`);
      }
    });
    if (set.size === 0) set.add('192.168.1.0/24');
    return Array.from(set);
  }, [devices]);

  const [selectedSubnet, setSelectedSubnet] = useState<string>(detectedSubnets[0] || '192.168.1.0/24');
  const [ipamFilter, setIpamFilter] = useState<'all' | IpamStatus>('all');
  const [selectedEntry, setSelectedEntry] = useState<IpamEntry | null>(null);
  const [dhcpFormat, setDhcpFormat] = useState<'mikrotik' | 'cisco' | 'csv'>('mikrotik');
  const [copiedDhcp, setCopiedDhcp] = useState(false);

  useEffect(() => {
    if (!detectedSubnets.includes(selectedSubnet) && detectedSubnets.length > 0) {
      setSelectedSubnet(detectedSubnets[0]);
    }
  }, [detectedSubnets, selectedSubnet]);

  useEffect(() => {
    let mounted = true;
    asyncGetItem<LocationProfile[]>('netmonitor_saved_locations', []).then((locs) => {
      if (mounted && Array.isArray(locs)) {
        setSavedLocations(locs);
      }
    });
    return () => {
      mounted = false;
    };
  }, [mode]);

  const baselineOptions = useMemo(() => {
    const opts: Array<{ id: string; label: string; kind: 'history' | 'offline'; devices: Device[] }> = [];
    auditHistory.forEach((h) => {
      opts.push({
        id: `hist:${h.id}`,
        label: `[Historial] ${h.location} (${h.timestamp} • ${h.devicesSnapshot.length} eq.)`,
        kind: 'history',
        devices: h.devicesSnapshot || []
      });
    });
    savedLocations.forEach((loc) => {
      opts.push({
        id: `loc:${loc.id}`,
        label: `[Ubicación Offline] ${loc.name} (${loc.createdAt} • ${loc.devices.length} eq.)`,
        kind: 'offline',
        devices: loc.devices || []
      });
    });
    return opts;
  }, [auditHistory, savedLocations]);

  useEffect(() => {
    if (!selectedSourceId && baselineOptions.length > 0) {
      setSelectedSourceId(baselineOptions[0].id);
    }
  }, [baselineOptions, selectedSourceId]);

  const activeBaseline = useMemo(
    () => baselineOptions.find((o) => o.id === selectedSourceId) || null,
    [baselineOptions, selectedSourceId]
  );

  const diffResult = useMemo(() => {
    if (!activeBaseline) return null;
    return computeAuditDiff(
      activeBaseline.devices,
      devices,
      activeBaseline.label,
      `Escaneo Actual (${locationName || 'Sede Local'})`
    );
  }, [activeBaseline, devices, locationName]);

  const ipamReport = useMemo(
    () => generateIpamSubnetEntries(selectedSubnet, devices),
    [selectedSubnet, devices]
  );

  const visibleIpamEntries = useMemo(() => {
    if (ipamFilter === 'all') return ipamReport.entries;
    return ipamReport.entries.filter((e) => e.status === ipamFilter);
  }, [ipamReport.entries, ipamFilter]);

  const dhcpScript = useMemo(
    () => exportDhcpReservations(ipamReport.entries, dhcpFormat),
    [ipamReport.entries, dhcpFormat]
  );

  const handleExportDiffJson = () => {
    if (!diffResult) return;
    const blob = new Blob([JSON.stringify(diffResult, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `comparativa_auditoria_${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onAddLog('📊 Comparativa Diff entre auditorías exportada en formato JSON.', 'success');
  };

  const handleCopyDhcp = async () => {
    try {
      await navigator.clipboard.writeText(dhcpScript);
      setCopiedDhcp(true);
      setTimeout(() => setCopiedDhcp(false), 2000);
      onAddLog(`📋 Script de reservas DHCP (${dhcpFormat.toUpperCase()}) copiado al portapapeles.`, 'info');
    } catch {
      onAddLog('No se pudo copiar automáticamente al portapapeles.', 'warning');
    }
  };

  const handleDownloadDhcp = () => {
    const ext = dhcpFormat === 'csv' ? 'csv' : dhcpFormat === 'mikrotik' ? 'rsc' : 'txt';
    const mime = dhcpFormat === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
    const blob = new Blob([dhcpScript], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reservas_dhcp_${dhcpFormat}_${ipamReport.networkPrefix}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onAddLog(`💾 Archivo de reservas DHCP (${dhcpFormat.toUpperCase()}) descargado.`, 'success');
  };

  if (mode === 'diff') {
    return (
      <div className="space-y-4 animate-fade-in">
        <div className="bg-[#0B1120]/70 border border-slate-800 rounded-md p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-cyan-400 font-mono font-bold uppercase tracking-wider">
              <GitCompare className="h-4 w-4" />
              <span>Comparador de Auditorías (Diff Baseline vs Escaneo Actual)</span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Detecta equipos nuevos, desconectados, cambios de dirección MAC en la misma IP (posible spoofing), cambios de metadatos y saltos de latencia.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedSourceId}
              onChange={(e) => setSelectedSourceId(e.target.value)}
              className="bg-slate-950 border border-slate-700 text-slate-200 rounded px-3 py-1.5 text-xs font-mono max-w-md focus:outline-hidden focus:border-cyan-500"
            >
              {baselineOptions.length === 0 ? (
                <option value="">Sin auditorías o ubicaciones guardadas</option>
              ) : (
                baselineOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              onClick={handleExportDiffJson}
              disabled={!diffResult}
              className="bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 font-bold px-3 py-1.5 rounded text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Exportar Diff JSON</span>
            </button>
          </div>
        </div>

        {!diffResult ? (
          <div className="bg-slate-900/40 border border-slate-800 rounded-md p-10 text-center space-y-2">
            <GitCompare className="h-8 w-8 text-slate-600 mx-auto" />
            <p className="text-xs font-semibold text-slate-300">
              No hay una auditoría base o ubicación offline guardada para comparar.
            </p>
            <p className="text-xs text-slate-500 max-w-lg mx-auto">
              Use "Guardar Reporte" en la pestaña de Auditoría o guarde una sede en "Ubicaciones Offline" para generar un punto de referencia histórico.
            </p>
          </div>
        ) : (
          <>
            {/* Diff Summary Bar */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="bg-slate-900/60 border border-slate-800 rounded-md p-3">
                <span className="text-[10px] font-mono uppercase text-slate-400 block">Nuevos en Red</span>
                <span className={`text-xl font-bold font-mono tabular-nums mt-1 block ${diffResult.summary.addedCount > 0 ? 'text-cyan-400' : 'text-slate-300'}`}>
                  +{diffResult.summary.addedCount}
                </span>
              </div>
              <div className="bg-slate-900/60 border border-slate-800 rounded-md p-3">
                <span className="text-[10px] font-mono uppercase text-slate-400 block">Ausentes / Caídos</span>
                <span className={`text-xl font-bold font-mono tabular-nums mt-1 block ${diffResult.summary.removedCount > 0 ? 'text-amber-400' : 'text-slate-300'}`}>
                  -{diffResult.summary.removedCount}
                </span>
              </div>
              <div className="bg-slate-900/60 border border-slate-800 rounded-md p-3">
                <span className="text-[10px] font-mono uppercase text-slate-400 block">Cambios de MAC</span>
                <span className={`text-xl font-bold font-mono tabular-nums mt-1 block ${diffResult.summary.macChangedCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {diffResult.summary.macChangedCount}
                </span>
              </div>
              <div className="bg-slate-900/60 border border-slate-800 rounded-md p-3">
                <span className="text-[10px] font-mono uppercase text-slate-400 block">Cambios Host / Ubicación</span>
                <span className="text-xl font-bold font-mono tabular-nums mt-1 block text-slate-200">
                  {diffResult.summary.metadataChangedCount}
                </span>
              </div>
              <div className="bg-slate-900/60 border border-slate-800 rounded-md p-3">
                <span className="text-[10px] font-mono uppercase text-slate-400 block">Saltos Latencia (±25ms)</span>
                <span className="text-xl font-bold font-mono tabular-nums mt-1 block text-amber-300">
                  {diffResult.summary.latencyShiftCount}
                </span>
              </div>
            </div>

            {/* MAC Spoofing / Replacement Critical Alert */}
            {diffResult.macChanged.length > 0 && (
              <div className="bg-rose-950/25 border border-rose-500/40 rounded-md p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-rose-300 uppercase font-mono">
                  <ShieldAlert className="h-4 w-4 text-rose-400" />
                  <span>Alerta Crítica: Cambio de MAC detectado en la misma IP ({diffResult.macChanged.length})</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono">
                    <thead>
                      <tr className="text-[10px] text-rose-300/80 border-b border-rose-900/40 uppercase">
                        <th className="py-1.5 pr-3">IP</th>
                        <th className="py-1.5 pr-3">MAC Anterior</th>
                        <th className="py-1.5 pr-3">MAC Actual</th>
                        <th className="py-1.5">Host Anterior → Actual</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rose-900/30">
                      {diffResult.macChanged.map((c) => (
                        <tr key={`${c.ip}-${c.currentMac}`}>
                          <td className="py-1.5 pr-3 text-cyan-300 font-bold">{c.ip}</td>
                          <td className="py-1.5 pr-3 text-slate-400">{c.previousMac}</td>
                          <td className="py-1.5 pr-3 text-rose-300 font-bold">{c.currentMac}</td>
                          <td className="py-1.5 text-slate-200 font-sans">
                            {c.previousHost} → {c.currentHost}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Added & Removed Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Added */}
              <div className="bg-slate-900/50 border border-slate-800 rounded-md p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
                    <PlusCircle className="h-4 w-4 text-cyan-400" />
                    Dispositivos Nuevos ({diffResult.added.length})
                  </span>
                </div>
                {diffResult.added.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No aparecieron equipos nuevos respecto a la referencia.</p>
                ) : (
                  <div className="max-h-60 overflow-y-auto divide-y divide-slate-800/50 text-xs">
                    {diffResult.added.map((d) => (
                      <div key={`${d.id}-${d.ip}`} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-cyan-300 font-semibold">{d.ip}</div>
                          <div className="text-slate-300 truncate">{d.host}</div>
                        </div>
                        <div className="text-right font-mono text-[11px] text-slate-400 shrink-0">
                          <div>{d.mac}</div>
                          <div className="text-slate-500 font-sans">{d.vendor || 'Activo'}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Removed or Down */}
              <div className="bg-slate-900/50 border border-slate-800 rounded-md p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <MinusCircle className="h-4 w-4 text-amber-400" />
                    Equipos Ausentes o Desconectados ({diffResult.removedOrDown.length})
                  </span>
                </div>
                {diffResult.removedOrDown.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">Todos los equipos de la referencia siguen activos.</p>
                ) : (
                  <div className="max-h-60 overflow-y-auto divide-y divide-slate-800/50 text-xs">
                    {diffResult.removedOrDown.map((d) => (
                      <div key={`${d.id}-${d.ip}`} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-amber-300 font-semibold">{d.ip}</div>
                          <div className="text-slate-300 truncate">{d.host}</div>
                        </div>
                        <div className="text-right font-mono text-[11px] text-slate-400 shrink-0">
                          <div>{d.mac}</div>
                          <div className="text-slate-500 font-sans">{d.ubicacion || '—'}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Metadata & Latency Shifts */}
            {(diffResult.metadataChanged.length > 0 || diffResult.latencyDelta.length > 0) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {diffResult.metadataChanged.length > 0 && (
                  <div className="bg-slate-900/50 border border-slate-800 rounded-md p-4 space-y-2">
                    <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5 border-b border-slate-800 pb-2">
                      <RefreshCw className="h-3.5 w-3.5 text-cyan-400" />
                      Cambios de Nombre, Fabricante o Ubicación ({diffResult.metadataChanged.length})
                    </div>
                    <div className="max-h-52 overflow-y-auto space-y-2 text-xs">
                      {diffResult.metadataChanged.map((item) => (
                        <div key={`${item.ip}-${item.mac}`} className="p-2 rounded bg-slate-950/60 border border-slate-800/70">
                          <div className="font-mono text-cyan-300 font-bold mb-1">{item.ip} ({item.mac})</div>
                          {item.changes.map((ch, idx) => (
                            <div key={idx} className="text-[11px] text-slate-300">
                              <span className="uppercase font-mono text-slate-500 mr-1.5">{ch.field}:</span>
                              <span className="text-slate-400 line-through mr-1.5">{ch.before}</span>
                              <span className="text-emerald-300">→ {ch.after}</span>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {diffResult.latencyDelta.length > 0 && (
                  <div className="bg-slate-900/50 border border-slate-800 rounded-md p-4 space-y-2">
                    <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5 border-b border-slate-800 pb-2">
                      <ArrowUpDown className="h-3.5 w-3.5 text-amber-400" />
                      Variaciones Significativas de Latencia ({diffResult.latencyDelta.length})
                    </div>
                    <div className="max-h-52 overflow-y-auto divide-y divide-slate-800/50 text-xs font-mono">
                      {diffResult.latencyDelta.map((l) => (
                        <div key={l.ip} className="py-1.5 flex items-center justify-between">
                          <span className="text-slate-200 truncate">{l.ip} — {l.host}</span>
                          <span className={l.deltaMs > 0 ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
                            {l.previousPing}ms → {l.currentPing}ms ({l.deltaMs > 0 ? `+${l.deltaMs}` : l.deltaMs}ms)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  // IPAM & DHCP MODE
  return (
    <div className="space-y-4 animate-fade-in">
      <div className="bg-[#0B1120]/70 border border-slate-800 rounded-md p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-cyan-400 font-mono font-bold uppercase tracking-wider">
            <Network className="h-4 w-4" />
            <span>Gestión IPAM de Subred y Exportador de Reservas DHCP</span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Visualiza las IPs ocupadas, disponibles y conflictos MAC en la subred y genera comandos de reservas DHCP estáticas para MikroTik o Cisco IOS.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSubnet}
            onChange={(e) => {
              setSelectedSubnet(e.target.value);
              setSelectedEntry(null);
            }}
            className="bg-slate-950 border border-slate-700 text-cyan-300 rounded px-3 py-1.5 text-xs font-mono focus:outline-hidden focus:border-cyan-500"
          >
            {detectedSubnets.map((sub) => (
              <option key={sub} value={sub}>
                Subred {sub}
              </option>
            ))}
          </select>

          <select
            value={ipamFilter}
            onChange={(e) => setIpamFilter(e.target.value as any)}
            className="bg-slate-950 border border-slate-700 text-slate-200 rounded px-2.5 py-1.5 text-xs font-mono focus:outline-hidden focus:border-cyan-500"
          >
            <option value="all">Todas las IPs ({ipamReport.totalHosts})</option>
            <option value="occupied_ok">Ocupadas OK ({ipamReport.occupiedCount - ipamReport.warningCount - ipamReport.conflictCount})</option>
            <option value="available">Disponibles ({ipamReport.availableCount})</option>
            <option value="warning">Advertencia ({ipamReport.warningCount})</option>
            <option value="down">Caídas ({ipamReport.downCount})</option>
            <option value="conflict">Conflictos ({ipamReport.conflictCount})</option>
          </select>
        </div>
      </div>

      {/* IPAM Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-slate-900/60 border border-slate-800 rounded-md p-3">
          <span className="text-[10px] font-mono uppercase text-slate-400 block">IPs Ocupadas</span>
          <span className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1 block">
            {ipamReport.occupiedCount}
          </span>
        </div>
        <div className="bg-slate-900/60 border border-slate-800 rounded-md p-3">
          <span className="text-[10px] font-mono uppercase text-slate-400 block">IPs Disponibles</span>
          <span className="text-xl font-bold font-mono tabular-nums text-slate-200 mt-1 block">
            {ipamReport.availableCount}
          </span>
        </div>
        <div className="bg-slate-900/60 border border-slate-800 rounded-md p-3">
          <span className="text-[10px] font-mono uppercase text-slate-400 block">Advertencia / Caídas</span>
          <span className="text-xl font-bold font-mono tabular-nums text-amber-400 mt-1 block">
            {ipamReport.warningCount + ipamReport.downCount}
          </span>
        </div>
        <div className="bg-slate-900/60 border border-slate-800 rounded-md p-3">
          <span className="text-[10px] font-mono uppercase text-slate-400 block">Conflictos IP/MAC</span>
          <span className={`text-xl font-bold font-mono tabular-nums mt-1 block ${ipamReport.conflictCount > 0 ? 'text-fuchsia-400' : 'text-emerald-400'}`}>
            {ipamReport.conflictCount}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* IP Matrix Grid */}
        <div className="xl:col-span-8 bg-slate-900/50 border border-slate-800 rounded-md p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2 text-xs">
            <span className="font-bold text-slate-200 font-mono">
              Mapa de Direcciones ({ipamReport.cidr})
            </span>
            <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
              {Object.entries(STATUS_STYLE).map(([key, st]) => (
                <span key={key} className="inline-flex items-center gap-1">
                  <span className={`w-2 h-2 rounded-full ${st.dot}`} />
                  {st.label}
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-8 sm:grid-cols-12 md:grid-cols-16 gap-1.5">
            {visibleIpamEntries.map((entry) => {
              const st = STATUS_STYLE[entry.status];
              const isSelected = selectedEntry?.ip === entry.ip;
              return (
                <button
                  key={entry.ip}
                  type="button"
                  onClick={() => setSelectedEntry(entry)}
                  title={`${entry.ip} — ${entry.host || st.label}`}
                  className={`py-1.5 px-1 rounded border text-[10px] font-mono tabular-nums font-bold transition-all cursor-pointer ${st.bg} ${
                    isSelected ? 'ring-2 ring-cyan-400 scale-105' : ''
                  }`}
                >
                  .{entry.hostOctet}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Side: Inspector + DHCP Generator */}
        <div className="xl:col-span-4 space-y-4">
          {/* Selected IP Inspector */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-md p-4 space-y-2 text-xs">
            <div className="font-bold text-slate-200 flex items-center gap-1.5 border-b border-slate-800 pb-2">
              <Server className="h-4 w-4 text-cyan-400" />
              <span>Inspector de Dirección IP</span>
            </div>
            {!selectedEntry ? (
              <p className="text-slate-500 py-4 text-center">
                Haga clic sobre cualquier celda (.1 - .254) en la matriz para ver detalles o asignarla.
              </p>
            ) : (
              <div className="space-y-1.5 font-mono text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-400">IP:</span>
                  <span className="text-cyan-300 font-bold">{selectedEntry.ip}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Estado:</span>
                  <span className="text-slate-200">{STATUS_STYLE[selectedEntry.status].label}</span>
                </div>
                {selectedEntry.status !== 'available' ? (
                  <>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Host:</span>
                      <span className="text-slate-200 truncate font-sans">{selectedEntry.host || '—'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">MAC:</span>
                      <span className="text-slate-200">{selectedEntry.mac || '—'}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Fabricante:</span>
                      <span className="text-slate-300 truncate font-sans">{selectedEntry.vendor || '—'}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Ubicación:</span>
                      <span className="text-amber-300 truncate font-sans flex items-center gap-1">
                        <MapPin className="h-3 w-3 shrink-0" />
                        {selectedEntry.ubicacion || locationName || 'Sede Local'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Latencia:</span>
                      <span className="text-emerald-400">{selectedEntry.ping !== null && selectedEntry.ping !== undefined ? `${selectedEntry.ping} ms` : '—'}</span>
                    </div>
                  </>
                ) : (
                  <p className="text-emerald-400/90 font-sans pt-1">
                    Dirección libre en este segmento. Lista para asignación estática o reserva DHCP.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* DHCP Reservation Exporter */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-md p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="font-bold text-slate-200">Reservas DHCP Automáticas</span>
              <select
                value={dhcpFormat}
                onChange={(e) => setDhcpFormat(e.target.value as any)}
                className="bg-slate-950 border border-slate-700 text-cyan-300 rounded px-2 py-1 text-[11px] font-mono"
              >
                <option value="mikrotik">MikroTik RouterOS (.rsc)</option>
                <option value="cisco">Cisco IOS Pool (.txt)</option>
                <option value="csv">Tabla CSV (.csv)</option>
              </select>
            </div>

            <pre className="bg-slate-950 border border-slate-800 rounded p-2.5 text-[10px] font-mono text-emerald-300/90 max-h-48 overflow-auto whitespace-pre">
              {dhcpScript}
            </pre>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyDhcp}
                className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold py-1.5 px-3 rounded text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedDhcp ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5 text-cyan-400" />}
                <span>{copiedDhcp ? 'Copiado' : 'Copiar Script'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadDhcp}
                className="flex-1 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold py-1.5 px-3 rounded text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Descargar</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default React.memo(AuditDiffAndIpamPanel);
