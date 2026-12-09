import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Search, Server, ArrowRight, Command, X, Layers } from 'lucide-react';
import { Device } from '../types';
import { ActiveViewId, NAV_MODULES } from '../utils/navigationConfig';

interface QuickSearchPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  devices: Device[];
  enabledFeatures: Record<string, boolean>;
  onSelectView: (view: ActiveViewId, auditSubTab?: 'audit' | 'floorplan') => void;
  onSelectDevice: (device: Device) => void;
}

interface SearchCommandItem {
  kind: 'view';
  id: string;
  label: string;
  moduleLabel: string;
  view: ActiveViewId;
  auditSubTab?: 'audit' | 'floorplan';
}

export default function QuickSearchPalette({
  isOpen,
  onClose,
  devices,
  enabledFeatures,
  onSelectView,
  onSelectDevice
}: QuickSearchPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  const viewItems = useMemo<SearchCommandItem[]>(() => {
    const items: SearchCommandItem[] = [
      {
        kind: 'view',
        id: 'vista_general',
        label: 'Vista General y Escáner',
        moduleLabel: 'Resumen',
        view: 'vista_general'
      },
      {
        kind: 'view',
        id: 'syslog_traps',
        label: 'Receptor Syslog & Traps UDP',
        moduleLabel: 'Seguridad y Alertas',
        view: 'syslog_traps'
      }
    ];

    for (const mod of NAV_MODULES) {
      for (const tab of mod.tabs) {
        if (tab.featureKey && enabledFeatures[tab.featureKey] === false) continue;
        items.push({
          kind: 'view',
          id: tab.id,
          label: tab.label,
          moduleLabel: mod.label,
          view: tab.view,
          auditSubTab: tab.auditSubTab
        });
      }
    }
    return items;
  }, [enabledFeatures]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchedViews = viewItems.filter(
      (v) =>
        !q ||
        v.label.toLowerCase().includes(q) ||
        v.moduleLabel.toLowerCase().includes(q)
    );

    const matchedDevices = devices
      .filter((d) => {
        if (!q) return true;
        return (
          d.ip.toLowerCase().includes(q) ||
          (d.host || '').toLowerCase().includes(q) ||
          (d.ubicacion || '').toLowerCase().includes(q) ||
          (d.mac || '').toLowerCase().includes(q) ||
          (d.vendor || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 8)
      .map((d) => ({ kind: 'device' as const, device: d }));

    return [
      ...matchedViews.slice(0, 8),
      ...matchedDevices
    ];
  }, [query, viewItems, devices]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const triggerItem = (item: (typeof results)[number]) => {
    if (!item) return;
    if (item.kind === 'view') {
      onSelectView(item.view, item.auditSubTab);
    } else {
      onSelectDevice(item.device);
    }
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-start justify-center pt-[12vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-[#0B1120] border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden text-slate-200"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((prev) => (results.length ? (prev + 1) % results.length : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((prev) => (results.length ? (prev - 1 + results.length) % results.length : 0));
          } else if (e.key === 'Enter' && results[activeIndex]) {
            e.preventDefault();
            triggerItem(results[activeIndex]);
          }
        }}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-800">
          <Search className="h-4 w-4 text-cyan-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ir a módulo, herramienta, IP, MAC o equipo..."
            className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-hidden"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 cursor-pointer"
            aria-label="Cerrar búsqueda rápida"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-1">
          {results.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No se encontraron módulos ni equipos para "{query}".
            </div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === activeIndex;
              if (item.kind === 'view') {
                return (
                  <button
                    key={`view-${item.id}`}
                    type="button"
                    onClick={() => triggerItem(item)}
                    className={`w-full text-left px-3 py-2 rounded-lg flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      isSelected ? 'bg-cyan-500/15 text-white border border-cyan-500/30' : 'hover:bg-slate-900 text-slate-300 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Layers className="h-4 w-4 text-cyan-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{item.label}</div>
                        <div className="text-[11px] text-slate-500 truncate">{item.moduleLabel}</div>
                      </div>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                  </button>
                );
              }

              const dev = item.device;
              return (
                <button
                  key={`dev-${dev.id}`}
                  type="button"
                  onClick={() => triggerItem(item)}
                  className={`w-full text-left px-3 py-2 rounded-lg flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected ? 'bg-cyan-500/15 text-white border border-cyan-500/30' : 'hover:bg-slate-900 text-slate-300 border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Server className="h-4 w-4 text-emerald-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">
                        {dev.host !== '—' ? dev.host : dev.vendor || 'Equipo LAN'}{' '}
                        <span className="font-mono text-cyan-400 ml-1">{dev.ip}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {dev.vendor || 'Equipo LAN'} · {dev.estado}
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                    {typeof dev.ping === 'number' ? `${dev.ping} ms` : '—'}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-800/80 bg-slate-950/60 flex items-center justify-between text-[11px] text-slate-500">
          <span className="flex items-center gap-1.5">
            <Command className="h-3 w-3" /> Flechas para navegar · Enter para abrir
          </span>
          <span>ESC para cerrar</span>
        </div>
      </div>
    </div>
  );
}
