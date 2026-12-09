export type ActiveViewId =
  | 'vista_general'
  | 'sensores'
  | 'dispositivos'
  | 'snmp_telemetry'
  | 'topologia_switches'
  | 'notificaciones'
  | 'ancho_banda'
  | 'testeo'
  | 'ai_diagnostic'
  | 'speed_test'
  | 'auditorias_red'
  | 'wiki_soporte'
  | 'event_logger'
  | 'diseno_red'
  | 'instalador_desktop'
  | 'configuracion'
  | 'syslog_traps'
  | 'mantenimiento'
  | 'auditoria_ssl'
  | 'seguridad_rogue'
  | 'reportes_sla'
  | 'respaldos_config'
  | 'informes_optimizacion'
  | 'estabilidad_red'
  | 'ubicaciones_offline';

export type NavModuleId =
  | 'resumen'
  | 'red'
  | 'diagnostico'
  | 'auditoria'
  | 'seguridad'
  | 'sistema';

export interface ModuleTabItem {
  id: string;
  view: ActiveViewId;
  auditSubTab?: 'audit' | 'floorplan';
  label: string;
  featureKey?: string;
}

export interface NavModuleDefinition {
  id: NavModuleId;
  label: string;
  subtitle: string;
  defaultView: ActiveViewId;
  tabs: ModuleTabItem[];
}

export const NAV_MODULES: NavModuleDefinition[] = [
  {
    id: 'resumen',
    label: 'Resumen',
    subtitle: 'Estado general y escáner',
    defaultView: 'vista_general',
    tabs: []
  },
  {
    id: 'red',
    label: 'Red y Equipos',
    subtitle: 'Hosts, sensores, SNMP y L2',
    defaultView: 'dispositivos',
    tabs: [
      { id: 'dispositivos', view: 'dispositivos', label: 'Dispositivos', featureKey: 'dispositivos' },
      { id: 'sensores', view: 'sensores', label: 'Sensores', featureKey: 'sensores' },
      { id: 'ancho_banda', view: 'ancho_banda', label: 'Ancho de Banda', featureKey: 'ancho_banda' },
      { id: 'snmp_telemetry', view: 'snmp_telemetry', label: 'Telemetría SNMP', featureKey: 'snmp_telemetry' },
      { id: 'topologia_switches', view: 'topologia_switches', label: 'Topología Switches', featureKey: 'topologia_switches' },
      { id: 'diseno_red', view: 'diseno_red', label: 'Herramientas L2/L3', featureKey: 'diseno_red' }
    ]
  },
  {
    id: 'diagnostico',
    label: 'Diagnóstico',
    subtitle: 'Ping, velocidad, SSL e IA',
    defaultView: 'testeo',
    tabs: [
      { id: 'testeo', view: 'testeo', label: 'Consola de Pruebas', featureKey: 'testeo' },
      { id: 'speed_test', view: 'speed_test', label: 'Velocidad WAN', featureKey: 'speed_test' },
      { id: 'estabilidad_red', view: 'estabilidad_red', label: 'Estabilidad & Jitter', featureKey: 'estabilidad_red' },
      { id: 'auditoria_ssl', view: 'auditoria_ssl', label: 'Auditor SSL / TLS', featureKey: 'auditoria_ssl' },
      { id: 'ai_diagnostic', view: 'ai_diagnostic', label: 'Copiloto AI', featureKey: 'ai_diagnostic' }
    ]
  },
  {
    id: 'auditoria',
    label: 'Auditoría y Reportes',
    subtitle: 'Checklist, planos, PDF y SLA',
    defaultView: 'auditorias_red',
    tabs: [
      { id: 'auditorias_red_audit', view: 'auditorias_red', auditSubTab: 'audit', label: '1. Inventario & Checklist', featureKey: 'auditorias_red' },
      { id: 'auditorias_red_floorplan', view: 'auditorias_red', auditSubTab: 'floorplan', label: '2. Planos por Piso', featureKey: 'auditorias_red' },
      { id: 'informes_optimizacion', view: 'informes_optimizacion', label: '3. Informes PDF / Excel', featureKey: 'informes_optimizacion' },
      { id: 'reportes_sla', view: 'reportes_sla', label: 'Cumplimiento SLA', featureKey: 'reportes_sla' },
      { id: 'ubicaciones_offline', view: 'ubicaciones_offline', label: 'Sedes Offline', featureKey: 'ubicaciones_offline' }
    ]
  },
  {
    id: 'seguridad',
    label: 'Seguridad y Alertas',
    subtitle: 'Rogue ARP, eventos y avisos',
    defaultView: 'seguridad_rogue',
    tabs: [
      { id: 'seguridad_rogue', view: 'seguridad_rogue', label: 'Detección Rogue & ARP', featureKey: 'seguridad_rogue' },
      { id: 'eventos_syslog', view: 'event_logger', label: 'Eventos y Syslog', featureKey: 'event_logger' },
      { id: 'notificaciones', view: 'notificaciones', label: 'Canales de Alerta', featureKey: 'notificaciones' },
      { id: 'mantenimiento', view: 'mantenimiento', label: 'Mantenimiento', featureKey: 'mantenimiento' }
    ]
  },
  {
    id: 'sistema',
    label: 'Sistema',
    subtitle: 'Ajustes, respaldos y ayuda',
    defaultView: 'configuracion',
    tabs: [
      { id: 'configuracion', view: 'configuracion', label: 'Configuración y Usuarios' },
      { id: 'respaldos_config', view: 'respaldos_config', label: 'Respaldos Switches & Diff', featureKey: 'respaldos_config' },
      { id: 'wiki_soporte', view: 'wiki_soporte', label: 'Wiki y Ayuda', featureKey: 'wiki_soporte' }
    ]
  }
];

export function resolveModuleForView(view: ActiveViewId): NavModuleDefinition {
  if (view === 'syslog_traps') {
    return NAV_MODULES.find((m) => m.id === 'seguridad')!;
  }
  if (view === 'instalador_desktop') {
    return NAV_MODULES.find((m) => m.id === 'sistema')!;
  }
  for (const mod of NAV_MODULES) {
    if (mod.defaultView === view || mod.tabs.some((t) => t.view === view)) {
      return mod;
    }
  }
  return NAV_MODULES[0];
}

export function getViewDisplayTitle(view: ActiveViewId, auditSubTab?: 'audit' | 'floorplan'): string {
  switch (view) {
    case 'vista_general': return 'Vista general';
    case 'dispositivos': return 'Dispositivos';
    case 'sensores': return 'Sensores';
    case 'ancho_banda': return 'Ancho de Banda';
    case 'snmp_telemetry': return 'Telemetría SNMP';
    case 'topologia_switches': return 'Topología Switches';
    case 'diseno_red': return 'Herramientas L2/L3';
    case 'testeo': return 'Consola de Pruebas';
    case 'speed_test': return 'Velocidad WAN';
    case 'estabilidad_red': return 'Estabilidad & Jitter';
    case 'auditoria_ssl': return 'Auditor SSL / TLS';
    case 'ai_diagnostic': return 'Copiloto AI';
    case 'auditorias_red': return auditSubTab === 'floorplan' ? 'Planos por Piso' : 'Inventario & Checklist';
    case 'informes_optimizacion': return 'Informes PDF / Excel';
    case 'reportes_sla': return 'Cumplimiento SLA';
    case 'ubicaciones_offline': return 'Sedes Offline';
    case 'seguridad_rogue': return 'Detección Rogue & ARP';
    case 'event_logger': return 'Eventos en Vivo';
    case 'syslog_traps': return 'Syslog & Traps UDP';
    case 'notificaciones': return 'Canales de Alerta';
    case 'mantenimiento': return 'Ventanas de Mantenimiento';
    case 'configuracion': return 'Configuración y Usuarios';
    case 'respaldos_config': return 'Respaldos Switches & Diff';
    case 'wiki_soporte': return 'Wiki y Ayuda';
    case 'instalador_desktop': return 'Instalador Desktop';
    default: return 'Consola';
  }
}
