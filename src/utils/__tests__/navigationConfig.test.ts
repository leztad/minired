import { describe, it, expect } from 'vitest';
import {
  ActiveViewId,
  NAV_MODULES,
  resolveModuleForView,
  getViewDisplayTitle
} from '../navigationConfig';

import { AVAILABLE_FEATURES } from '../../components/UserManagement';

const ALL_ACTIVE_VIEWS: ActiveViewId[] = [
  'vista_general',
  'sensores',
  'dispositivos',
  'snmp_telemetry',
  'topologia_switches',
  'notificaciones',
  'ancho_banda',
  'testeo',
  'ai_diagnostic',
  'speed_test',
  'auditorias_red',
  'wiki_soporte',
  'event_logger',
  'diseno_red',
  'instalador_desktop',
  'configuracion',
  'syslog_traps',
  'mantenimiento',
  'auditoria_ssl',
  'seguridad_rogue',
  'reportes_sla',
  'respaldos_config',
  'informes_optimizacion',
  'estabilidad_red',
  'ubicaciones_offline'
];

describe('navigationConfig', () => {
  it('defines exactly 6 consolidated primary modules with unique IDs', () => {
    expect(NAV_MODULES).toHaveLength(6);
    const ids = NAV_MODULES.map((m) => m.id);
    expect(new Set(ids).size).toBe(6);
  });

  it('resolves every ActiveViewId to a valid module', () => {
    for (const view of ALL_ACTIVE_VIEWS) {
      const mod = resolveModuleForView(view);
      expect(mod).toBeDefined();
      expect(mod.id).toBeTruthy();
    }
  });

  it('groups event_logger and syslog_traps under seguridad', () => {
    expect(resolveModuleForView('event_logger').id).toBe('seguridad');
    expect(resolveModuleForView('syslog_traps').id).toBe('seguridad');
  });

  it('provides non-empty Spanish display titles for all views and audit subtabs', () => {
    for (const view of ALL_ACTIVE_VIEWS) {
      const title = getViewDisplayTitle(view);
      expect(title).toBeTruthy();
      expect(title).not.toBe('Consola');
    }
    expect(getViewDisplayTitle('auditorias_red', 'audit')).toBe('Inventario & Checklist');
    expect(getViewDisplayTitle('auditorias_red', 'floorplan')).toBe('Planos por Piso');
  });

  it('maps every NAV_MODULES featureKey to a registered AVAILABLE_FEATURES toggle', () => {
    const validKeys = new Set(AVAILABLE_FEATURES.map((f) => f.key));
    expect(validKeys.size).toBe(21);

    for (const mod of NAV_MODULES) {
      for (const tab of mod.tabs) {
        if (tab.featureKey) {
          expect(validKeys.has(tab.featureKey)).toBe(true);
        }
      }
    }
  });
});
