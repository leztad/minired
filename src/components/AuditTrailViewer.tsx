import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Download,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  AlertTriangle
} from 'lucide-react';
import { useConfirmDialog } from './ConfirmDialogModal';
import { apiFetch } from '../utils/apiAuthInterceptor';

export interface AuditTrailItem {
  id: string;
  timestamp: string;
  username: string;
  role: string;
  category: 'auth' | 'credentials' | 'security' | 'export' | 'backup' | 'config' | 'system';
  action: string;
  target?: string;
  details?: string;
  severity: 'info' | 'warning' | 'critical';
}

interface AuditTrailViewerProps {
  currentUserRole: 'admin' | 'auditor';
  onAddLog: (msg: string, type: 'success' | 'info' | 'warning' | 'error') => void;
}

const CATEGORY_BADGES: Record<string, string> = {
  auth: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  credentials: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  security: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  export: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  backup: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  config: 'bg-slate-700/40 text-slate-300 border-slate-600/40',
  system: 'bg-purple-500/15 text-purple-300 border-purple-500/30'
};

function AuditTrailViewer({ currentUserRole, onAddLog }: AuditTrailViewerProps) {
  const [events, setEvents] = useState<AuditTrailItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const { confirmAction, dialogElement } = useConfirmDialog();

  const fetchEvents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (categoryFilter !== 'all') params.set('category', categoryFilter);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      params.set('limit', '200');
      const res = await apiFetch(`/api/audit-trail?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`Error ${res.status}`);
      }
      const data = await res.json();
      setEvents(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err.message || 'No se pudo cargar el registro de auditoría.');
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, searchQuery]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const handleExportCsv = () => {
    const header = 'Timestamp,Username,Role,Category,Severity,Action,Target,Details';
    const rows = events.map((ev) =>
      [
        ev.timestamp,
        ev.username,
        ev.role,
        ev.category,
        ev.severity,
        `"${(ev.action || '').replace(/"/g, '""')}"`,
        `"${(ev.target || '').replace(/"/g, '""')}"`,
        `"${(ev.details || '').replace(/"/g, '""')}"`
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit_trail_redmonitor_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onAddLog('📋 Registro de auditoría exportado en CSV.', 'success');
  };

  const handleClear = async () => {
    const confirmed = await confirmAction({
      title: 'Limpiar Registro de Auditoría',
      message:
        '¿Desea borrar los eventos históricos del Audit Trail del servidor? Esta acción quedará registrada como evento administrativo.',
      confirmText: 'Limpiar Registro',
      cancelText: 'Cancelar',
      variant: 'danger'
    });
    if (!confirmed) return;

    try {
      const res = await apiFetch('/api/audit-trail', { method: 'DELETE' });
      if (!res.ok) throw new Error('Error al limpiar eventos');
      onAddLog('Registro histórico de auditoría limpiado por el administrador.', 'info');
      fetchEvents();
    } catch (err: any) {
      onAddLog(`No se pudo limpiar el registro: ${err.message}`, 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar operador, acción o IP..."
              className="w-full bg-slate-950 border border-slate-800 rounded pl-8 pr-3 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-cyan-500"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="bg-slate-950 border border-slate-800 text-slate-200 rounded px-2.5 py-1.5 text-xs font-mono"
          >
            <option value="all">Todas las categorías</option>
            <option value="auth">Autenticación</option>
            <option value="credentials">Credenciales</option>
            <option value="export">Exportaciones</option>
            <option value="backup">Respaldos</option>
            <option value="security">Seguridad / Rogue</option>
            <option value="config">Configuración</option>
            <option value="system">Sistema</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchEvents}
            disabled={loading}
            className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-cyan-400 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={events.length === 0}
            className="px-3 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV ({events.length})</span>
          </button>

          {currentUserRole === 'admin' && (
            <button
              type="button"
              onClick={handleClear}
              className="px-3 py-1.5 rounded bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/40 text-rose-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Limpiar</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded bg-rose-950/30 border border-rose-500/40 text-rose-300 text-xs flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Table */}
      <div className="bg-slate-950/70 border border-slate-800 rounded-md overflow-hidden">
        <div className="overflow-x-auto max-h-[520px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#0B1120] text-slate-400 text-[10px] font-mono uppercase border-b border-slate-800 sticky top-0">
                <th className="p-2.5">Fecha / Hora</th>
                <th className="p-2.5">Operador</th>
                <th className="p-2.5">Categoría</th>
                <th className="p-2.5">Acción Realizada</th>
                <th className="p-2.5">Objetivo / Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/40 text-slate-300">
              {events.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-slate-500">
                    {loading ? 'Cargando eventos de auditoría...' : 'No hay eventos registrados con el filtro actual.'}
                  </td>
                </tr>
              ) : (
                events.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-900/50">
                    <td className="p-2.5 font-mono text-[11px] text-slate-400 whitespace-nowrap tabular-nums">
                      {new Date(ev.timestamp).toLocaleString('es-ES')}
                    </td>
                    <td className="p-2.5 font-mono whitespace-nowrap">
                      <span className="text-cyan-300 font-semibold">{ev.username}</span>
                      <span className="ml-1.5 text-[10px] text-slate-500 uppercase">({ev.role})</span>
                    </td>
                    <td className="p-2.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-mono uppercase font-semibold ${
                          CATEGORY_BADGES[ev.category] || CATEGORY_BADGES.system
                        }`}
                      >
                        {ev.category}
                      </span>
                    </td>
                    <td className="p-2.5">
                      <span
                        className={
                          ev.severity === 'critical'
                            ? 'text-rose-300 font-semibold'
                            : ev.severity === 'warning'
                            ? 'text-amber-300 font-medium'
                            : 'text-slate-200'
                        }
                      >
                        {ev.action}
                      </span>
                    </td>
                    <td className="p-2.5 text-[11px] text-slate-400 font-mono">
                      {ev.target && <span className="text-slate-200 mr-2">{ev.target}</span>}
                      {ev.details && <span className="text-slate-500 font-sans">{ev.details}</span>}
                      {!ev.target && !ev.details && '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
        <Shield className="h-3.5 w-3.5 text-cyan-500" />
        <span>
          Registro persistente en el servidor (últimos 500 eventos de autenticación, credenciales, exportaciones y seguridad).
        </span>
      </div>

      {dialogElement}
    </div>
  );
}

export default React.memo(AuditTrailViewer);
