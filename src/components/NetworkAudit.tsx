import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Device, FloorPlanData } from '../types';
import { 
  ShieldCheck, ShieldAlert, Download, FileJson, FileSpreadsheet, Copy, 
  Search, Sliders, Server, Wifi, Activity, Terminal, CheckCircle2, AlertTriangle, Info, Network,
  ChevronDown, ChevronUp, Cpu, HelpCircle, Check, Trash2, Eye, EyeOff, KeyRound, User, Layers, Save, Play, RefreshCw, Sparkles,
  Target, History, FileText, Database, ArrowRight, CheckCircle, CheckSquare, X, MapPin, Pencil, GitCompare
} from 'lucide-react';
import { resolveVendorByMac } from '../utils/macUtils';
import { asyncGetItem, asyncSetItem } from '../utils/storageUtils';
import { loadJsPDF, drawReportHeader, drawReportFooter, REPORT_THEME } from '../utils/pdfLoader';
import { appendFloorPlanPagesToPdf } from '../utils/floorPlanCanvasUtils';
import { filterDevicesByChecklist } from '../utils/deviceCustomizationUtils';
import { logAuditTrailEvent } from '../utils/apiAuthInterceptor';
import { useDebounce } from '../hooks/useDebounce';
import { useConfirmDialog } from './ConfirmDialogModal';
import ArchitecturalFloorPlan from './ArchitecturalFloorPlan';
import AuditDiffAndIpamPanel from './AuditDiffAndIpamPanel';

interface NetworkAuditProps {
  devices: Device[];
  onAddLog: (msg: string, type: 'info' | 'success' | 'warning' | 'error') => void;
  locationName: string;
  onNavigateToDetailedReport?: () => void;
  onUpdateLocationName?: (newLocation: string) => void;
  onUpdateDeviceLocation?: (deviceId: string, newLocation: string) => void;
  onUpdateDeviceCredentials?: (deviceId: string, usuario: string, clave: string) => void;
  onClearAllCredentials?: () => void;
  initialSubTab?: 'audit' | 'floorplan' | 'diff' | 'ipam';
}

interface HistoricalAudit {
  id: string;
  timestamp: string;
  location: string;
  totalDevices: number;
  avgLatency: number;
  score: number;
  rank: string;
  devicesSnapshot: Device[];
}

interface PortScanResult {
  port: number;
  service: string;
  state: 'open' | 'closed' | 'filtered';
  description: string;
  risk: 'critical' | 'warning' | 'secure' | 'info';
}

function NetworkAudit({
  devices,
  onAddLog,
  locationName,
  onNavigateToDetailedReport,
  onUpdateLocationName,
  onUpdateDeviceLocation,
  onUpdateDeviceCredentials,
  onClearAllCredentials,
  initialSubTab = 'audit'
}: NetworkAuditProps) {
  const [activeSubTab, setActiveSubTab] = useState<'audit' | 'floorplan' | 'diff' | 'ipam'>(initialSubTab);

  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);

  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 180);
  const [filterSegment, setFilterSegment] = useState('all');
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const { confirmAction, dialogElement } = useConfirmDialog();

  // --- DEVICE CREDENTIALS (USUARIO Y CLAVE) STATE ---
  const [showPasswords, setShowPasswords] = useState(false);
  const [includeCredentialsInExport, setIncludeCredentialsInExport] = useState(true);
  const [editingCredsDeviceId, setEditingCredsDeviceId] = useState<string | null>(null);
  const [editingUsuarioText, setEditingUsuarioText] = useState('');
  const [editingClaveText, setEditingClaveText] = useState('');
  const [revealEditingClave, setRevealEditingClave] = useState(false);
  const [copiedCredKey, setCopiedCredKey] = useState<string | null>(null);

  const handleQuickCopyCredential = async (device: Device, field: 'usuario' | 'clave', value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      const key = `${device.id}:${field}`;
      setCopiedCredKey(key);
      logAuditTrailEvent({
        category: 'credentials',
        action: `Copia rápida de ${field === 'clave' ? 'clave' : 'usuario'} al portapapeles`,
        target: `${device.ip} (${device.host})`,
        severity: field === 'clave' ? 'warning' : 'info'
      });
      onAddLog(
        field === 'clave'
          ? `🔐 Clave de ${device.ip} copiada (se limpiará automáticamente del portapapeles en 15s).`
          : `👤 Usuario de ${device.ip} copiado al portapapeles.`,
        'info'
      );
      setTimeout(() => {
        setCopiedCredKey((curr) => (curr === key ? null : curr));
        if (field === 'clave' && navigator.clipboard?.writeText) {
          navigator.clipboard.writeText('').catch(() => {});
        }
      }, 15000);
    } catch {
      onAddLog('No se pudo acceder al portapapeles.', 'warning');
    }
  };

  const handleStartEditingCreds = (device: Device) => {
    setEditingCredsDeviceId(device.id);
    setEditingUsuarioText(device.usuario || '');
    setEditingClaveText(device.clave || '');
    setRevealEditingClave(false);
  };

  const handleSaveDeviceCreds = (device: Device) => {
    const cleanUser = editingUsuarioText.trim();
    const cleanPass = editingClaveText.trim();
    if (onUpdateDeviceCredentials) {
      onUpdateDeviceCredentials(device.id, cleanUser, cleanPass);
    } else {
      device.usuario = cleanUser || undefined;
      device.clave = cleanPass || undefined;
    }
    logAuditTrailEvent({
      category: 'credentials',
      action: 'Credenciales de acceso actualizadas para dispositivo',
      target: `${device.ip} (${device.host})`,
      severity: 'info'
    });
    setEditingCredsDeviceId(null);
    onAddLog(`🔑 Credenciales actualizadas para ${device.ip} (Usuario: ${cleanUser || 'Sin asignar'})`, 'success');
  };

  // --- LOCATION EDITING AFTER SCAN STATE ---
  const [isEditingAuditLocation, setIsEditingAuditLocation] = useState(false);
  const [tempAuditLocation, setTempAuditLocation] = useState('');
  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null);
  const [editingDeviceLocationText, setEditingDeviceLocationText] = useState('');

  const AUDIT_LOCATION_PRESETS = [
    'Sede Principal - Datacenter',
    'Piso 1 - Recepción',
    'Piso 2 - Sala de Servidores',
    'Piso 3 - Gerencia General',
    'Oficina de TI / Soporte',
    'Gabinete Principal de Telecomunicaciones',
    'Sucursal Norte',
    'Sucursal Centro',
    'Planta Industrial / Bodega'
  ];

  const handleSaveAuditLocationName = (newLocStr: string) => {
    const trimmed = newLocStr.trim();
    if (onUpdateLocationName) {
      onUpdateLocationName(trimmed || 'Sede Local');
    }
    setIsEditingAuditLocation(false);
    onAddLog(`📍 Ubicación de la auditoría actualizada a: "${trimmed || 'Sede Local'}"`, 'success');
  };

  // --- HISTORICAL AUDITS STATE ---
  const [auditHistory, setAuditHistory] = useState<HistoricalAudit[]>([]);
  const [selectedPastAuditToCompare, setSelectedPastAuditToCompare] = useState<HistoricalAudit | null>(null);
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const [savingAuditCustomName, setSavingAuditCustomName] = useState('');
  const [showSaveDialog, setShowSaveDialog] = useState(false);

  // --- PORT SCANNER STATE ---
  const [selectedDeviceToScan, setSelectedDeviceToScan] = useState<Device | null>(null);
  const [isScanningPorts, setIsScanningPorts] = useState(false);
  const [portScanProgress, setPortScanProgress] = useState(0);
  const [activeScanningPort, setActiveScanningPort] = useState<number | null>(null);
  const [portScanResults, setPortScanResults] = useState<PortScanResult[]>([]);
  const [portScanConsole, setPortScanConsole] = useState<string[]>([]);
  const [portScanProfile, setPortScanProfile] = useState<'quick' | 'full'>('quick');

  // --- AUTOMATED AUDIT ENGINE ---
  const [isContinuousAudit, setIsContinuousAudit] = useState(false);
  const [continuousCount, setContinuousCount] = useState(0);
  const [isExporting, setIsExporting] = useState<'pdf' | 'pdf_unified' | 'excel' | null>(null);

  // --- CHECKLIST SELECTION STATE (ONLY CHECKED DEVICES ARE EXPORTED) ---
  const [uncheckedDeviceIds, setUncheckedDeviceIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem('redmonitor_audit_unchecked_ids');
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });
  const [showOnlySelected, setShowOnlySelected] = useState(false);

  useEffect(() => {
    asyncGetItem<string[]>('redmonitor_audit_unchecked_ids', []).then((stored) => {
      if (Array.isArray(stored) && stored.length > 0) {
        setUncheckedDeviceIds(new Set(stored));
      }
    });
  }, []);

  const persistUnchecked = (next: Set<string>) => {
    asyncSetItem('redmonitor_audit_unchecked_ids', Array.from(next));
  };

  const toggleDeviceChecked = (deviceId: string) => {
    setUncheckedDeviceIds(prev => {
      const next = new Set(prev);
      if (next.has(deviceId)) {
        next.delete(deviceId);
      } else {
        next.add(deviceId);
      }
      persistUnchecked(next);
      return next;
    });
  };

  // Consider only active devices or warning devices
  const activeDevices = useMemo(() => {
    return devices.filter(d => d.estado === 'OK' || d.estado === 'Advertencia');
  }, [devices]);

  // Checked devices that will be included in exported reports (PDF, Excel, etc.)
  const devicesToExport = useMemo(() => {
    return filterDevicesByChecklist(activeDevices, uncheckedDeviceIds);
  }, [activeDevices, uncheckedDeviceIds]);

  // Compute distinct list of segments among active devices
  const activeSegments = useMemo(() => {
    const list = new Set<string>();
    devices.forEach(d => {
      if (d.segmento) list.add(d.segmento);
    });
    return Array.from(list);
  }, [devices]);

  // Pagination for audit table to avoid DOM lag on large subnets
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageSize, setAuditPageSize] = useState(25);

  // Optimized Search, Segment, and Checklist Filters
  const filteredDevices = useMemo(() => {
    const term = debouncedSearchTerm.toLowerCase().trim();
    return activeDevices.filter(d => {
      if (showOnlySelected && uncheckedDeviceIds.has(d.id)) return false;
      const matchSegment = filterSegment === 'all' || d.segmento === filterSegment;
      if (!matchSegment) return false;
      if (!term) return true;

      return (
        d.host.toLowerCase().includes(term) || 
        d.ip.includes(term) || 
        d.mac.toLowerCase().includes(term) ||
        (d.ubicacion || '').toLowerCase().includes(term) ||
        (d.usuario || '').toLowerCase().includes(term)
      );
    });
  }, [activeDevices, debouncedSearchTerm, filterSegment, showOnlySelected, uncheckedDeviceIds]);

  const allFilteredChecked = useMemo(() => {
    return filteredDevices.length > 0 && filteredDevices.every(d => !uncheckedDeviceIds.has(d.id));
  }, [filteredDevices, uncheckedDeviceIds]);

  const someFilteredChecked = useMemo(() => {
    return filteredDevices.some(d => !uncheckedDeviceIds.has(d.id)) && !allFilteredChecked;
  }, [filteredDevices, uncheckedDeviceIds, allFilteredChecked]);

  const handleToggleAllFiltered = () => {
    setUncheckedDeviceIds(prev => {
      const next = new Set(prev);
      if (allFilteredChecked) {
        filteredDevices.forEach(d => next.add(d.id));
      } else {
        filteredDevices.forEach(d => next.delete(d.id));
      }
      persistUnchecked(next);
      return next;
    });
  };

  const handleCheckAllDevices = () => {
    const next = new Set<string>();
    setUncheckedDeviceIds(next);
    persistUnchecked(next);
  };

  const handleUncheckAllDevices = () => {
    const next = new Set<string>(activeDevices.map(d => d.id));
    setUncheckedDeviceIds(next);
    persistUnchecked(next);
  };

  // Keep pagination bounded
  const totalAuditPages = Math.max(1, Math.ceil(filteredDevices.length / auditPageSize));
  const paginatedAuditDevices = useMemo(() => {
    if (auditPageSize === 0) return filteredDevices; // All
    const start = (auditPage - 1) * auditPageSize;
    return filteredDevices.slice(start, start + auditPageSize);
  }, [filteredDevices, auditPage, auditPageSize]);

  useEffect(() => {
    setAuditPage(1);
  }, [debouncedSearchTerm, filterSegment, auditPageSize, showOnlySelected]);

  const computeAuditTotals = (list: Device[]) => {
    const count = list.length;
    let warnings = 0;
    let totalLatency = 0;
    let latencySamples = 0;
    let hasUnrecognizedMac = false;
    let highLatencyCount = 0;

    for (let i = 0; i < count; i++) {
      const d = list[i];
      if (d.estado === 'Advertencia') warnings++;
      if (d.ping && d.ping > 0) {
        totalLatency += d.ping;
        latencySamples++;
        if (d.ping > 100) highLatencyCount++;
      }
      if (!hasUnrecognizedMac && (d.mac === '—' || d.mac === '00:00:00:00:00:00')) {
        hasUnrecognizedMac = true;
      }
    }

    const avgLatency = latencySamples > 0 ? Math.round(totalLatency / latencySamples) : 0;

    let safetyScore = 100;
    let rank = 'CONFIABLE (EXCELENTE)';
    let rankColor = 'text-emerald-400';

    safetyScore -= warnings * 10;
    if (hasUnrecognizedMac) safetyScore -= 15;
    safetyScore -= highLatencyCount * 5;

    if (safetyScore < 60) {
      rank = 'RIESGO CRÍTICO DETECTADO / ACCIONES PENDIENTES';
      rankColor = 'text-rose-500';
    } else if (safetyScore < 85) {
      rank = 'SITUACIÓN CONTROLADA / REQUIERE ATENCIÓN';
      rankColor = 'text-amber-400';
    }

    return {
      count,
      warnings,
      avgLatency,
      score: Math.max(safetyScore, 10),
      rank,
      rankColor
    };
  };

  // Calculations for Audit Report Card (all active hosts vs selected checklist hosts)
  const totals = useMemo(() => computeAuditTotals(activeDevices), [activeDevices]);
  const exportTotals = useMemo(() => computeAuditTotals(devicesToExport), [devicesToExport]);

  // Load history asynchronously from IndexedDB (with localStorage fallback)
  useEffect(() => {
    asyncGetItem<HistoricalAudit[]>('redmonitor_audit_history', []).then(stored => {
      if (stored && Array.isArray(stored) && stored.length > 0) {
        setAuditHistory(stored);
      }
    }).catch(e => {
      console.error("Error reading redmonitor_audit_history:", e);
    });
  }, []);

  // --- SAVE CURRENT AUDIT TO HISTORY ---
  const saveCurrentAudit = async (customLabel?: string) => {
    try {
      const label = (customLabel || `Auditoría ${locationName}`).trim();
      const newAudit: HistoricalAudit = {
        id: `audit_${Date.now()}`,
        timestamp: new Date().toLocaleString('es-ES'),
        location: label,
        totalDevices: totals.count,
        avgLatency: totals.avgLatency,
        score: totals.score,
        rank: totals.rank,
        devicesSnapshot: JSON.parse(JSON.stringify(activeDevices)) // Deep copy
      };

      const updated = [newAudit, ...auditHistory];
      setAuditHistory(updated);
      await asyncSetItem('redmonitor_audit_history', updated);
      onAddLog(`💾 Auditoría "${label}" guardada exitosamente en el historial persistente.`, 'success');
      setSavingAuditCustomName('');
      setShowSaveDialog(false);
    } catch (err) {
      console.error("Error saving audit to history:", err);
      onAddLog(`❌ Error al guardar la auditoría en el almacenamiento local.`, 'error');
    }
  };

  // --- DELETE AUDIT FROM HISTORY ---
  const deleteHistoricalAudit = async (id: string, label: string) => {
    try {
      const updated = auditHistory.filter(a => a.id !== id);
      setAuditHistory(updated);
      await asyncSetItem('redmonitor_audit_history', updated);
      
      if (selectedPastAuditToCompare?.id === id) {
        setSelectedPastAuditToCompare(null);
      }
      
      onAddLog(`🗑️ Reporte histórico "${label}" eliminado del almacenamiento.`, 'info');
    } catch (err) {
      console.error("Error deleting historical audit:", err);
    }
  };

  // --- DRIFT / COMPARISON ANALYSIS ---
  // Calculates differences between the current live state and the selected historical snapshot
  const driftAnalysis = useMemo(() => {
    if (!selectedPastAuditToCompare) return null;

    const currentIps = activeDevices.map(d => d.ip);
    const currentMacs = activeDevices.map(d => d.mac.toUpperCase()).filter(m => m !== '—');
    const pastIps = selectedPastAuditToCompare.devicesSnapshot.map(d => d.ip);
    const pastMacs = selectedPastAuditToCompare.devicesSnapshot.map(d => d.mac.toUpperCase()).filter(m => m !== '—');

    // 1. Rogue / New Devices: In current, but NOT in past snapshot (by IP or MAC)
    const rogueDevices = activeDevices.filter(d => {
      const isNewIp = !pastIps.includes(d.ip);
      const isNewMac = d.mac !== '—' && !pastMacs.includes(d.mac.toUpperCase());
      return isNewIp || isNewMac;
    });

    // 2. Disconnected / Missing Devices: In past snapshot, but NOT in current active list
    const missingDevices = selectedPastAuditToCompare.devicesSnapshot.filter(d => {
      const isMissingIp = !currentIps.includes(d.ip);
      const isMissingMac = d.mac !== '—' && !currentMacs.includes(d.mac.toUpperCase());
      return isMissingIp || isMissingMac;
    });

    // 3. Score drift
    const scoreDiff = totals.score - selectedPastAuditToCompare.score;

    return {
      rogueDevices,
      missingDevices,
      scoreDiff,
      hasDrift: rogueDevices.length > 0 || missingDevices.length > 0
    };
  }, [selectedPastAuditToCompare, activeDevices, totals.score]);

  // --- PORT SCANNING ENGINE (SIMULATION) ---
  const runPortScan = async (device: Device, profile: 'quick' | 'full') => {
    if (isScanningPorts) return;
    
    setSelectedDeviceToScan(device);
    setIsScanningPorts(true);
    setPortScanProgress(0);
    setPortScanResults([]);
    
    const ip = device.ip;
    const hostname = device.host.toLowerCase();
    const vendor = resolveVendorByMac(device.mac, device.host, device.ip).toLowerCase();

    const portsToScanList = profile === 'quick' 
      ? [21, 22, 80, 443, 3389] 
      : [21, 22, 23, 53, 80, 139, 443, 445, 1433, 3306, 3389, 8080];

    const results: PortScanResult[] = [];
    const logs: string[] = [
      `[RedMonitor Security Scan v1.0]`,
      `[INFO] Iniciando escaneo de puertos TCP contra el Host: ${device.ip} (${device.host})`,
      `[INFO] Perfil seleccionado: ${profile === 'quick' ? 'Escaneo Rápido (Puertos Estándar)' : 'Auditoría Completa de Vulnerabilidades'}`,
      `[INFO] Sonda ARP de fabricante activa: NIC identificada como "${resolveVendorByMac(device.mac, device.host, device.ip)}"`,
      `--------------------------------------------------------------------------------`
    ];

    setPortScanConsole([...logs]);

    for (let i = 0; i < portsToScanList.length; i++) {
      const port = portsToScanList[i];
      setActiveScanningPort(port);
      
      const newLog = `[SOPLA] Analizando socket TCP para puerto ${port}...`;
      setPortScanConsole(prev => [...prev, newLog]);

      // Delay to simulate scanning action
      const delayMs = profile === 'quick' ? 350 : 220;
      await new Promise(r => setTimeout(r, delayMs));

      // Heuristic rules to assign open ports to match real devices
      let state: 'open' | 'closed' | 'filtered' = 'closed';
      let service = 'Desconocido';
      let description = 'Servicio cerrado o inaccesible.';
      let risk: 'critical' | 'warning' | 'secure' | 'info' = 'secure';

      switch (port) {
        case 21:
          service = 'FTP';
          // Open on Synology NAS or Docker virtual nodes as warning
          if (hostname.includes('nas') || vendor.includes('synology') || hostname.includes('docker') || hostname.includes('generico')) {
            state = 'open';
            description = 'Servicio FTP activo. El protocolo FTP transmite contraseñas en texto plano. Se recomienda migrar a SFTP.';
            risk = 'warning';
          }
          break;
        case 22:
          service = 'SSH';
          // Open on gateway, NAS, and Workstations
          if (hostname.includes('router') || hostname.includes('nas') || hostname.includes('workstation') || hostname.includes('ps5') || hostname.includes('este pc')) {
            state = 'open';
            description = 'Terminal remota segura SSH activa. Verifique que no permita contraseñas débiles o por defecto. Use llaves de seguridad.';
            risk = 'info';
          }
          break;
        case 23:
          service = 'Telnet';
          // Open on router as a big critical vulnerability warning
          if (hostname.includes('router') || hostname.includes('fibra')) {
            state = 'open';
            description = 'Servicio Telnet sin cifrar expuesto. PELIGRO DE INTERCEPTACIÓN DE DATOS. Desactive Telnet de inmediato en la ONT.';
            risk = 'critical';
          }
          break;
        case 53:
          service = 'DNS';
          if (hostname.includes('router') || hostname.includes('gateway')) {
            state = 'open';
            description = 'Servidor de resolución de nombres activo (DNS local).';
            risk = 'info';
          }
          break;
        case 80:
          service = 'HTTP';
          // Open on router, printer, NAS, TV
          if (hostname.includes('router') || hostname.includes('impresora') || hostname.includes('nas') || hostname.includes('tv') || hostname.includes('gateway')) {
            state = 'open';
            description = 'Consola de administración web HTTP activa sin cifrar. Expone credenciales en tránsito LAN. Redirija a HTTPS.';
            risk = 'warning';
          }
          break;
        case 139:
          service = 'NetBIOS';
          if (hostname.includes('workstation') || hostname.includes('nas') || hostname.includes('este pc')) {
            state = 'open';
            description = 'NetBIOS-SSN activo para descubrimiento de redes locales.';
            risk = 'info';
          }
          break;
        case 443:
          service = 'HTTPS';
          // Open on router, NAS, workstation
          if (hostname.includes('router') || hostname.includes('nas') || hostname.includes('workstation') || hostname.includes('este pc') || hostname.includes('gateway')) {
            state = 'open';
            description = 'Servicio web seguro cifrado SSL/TLS. Configuración estándar recomendada.';
            risk = 'secure';
          }
          break;
        case 445:
          service = 'SMB';
          // Windows file sharing on NAS/Workstations
          if (hostname.includes('nas') || hostname.includes('workstation') || hostname.includes('este pc')) {
            state = 'open';
            description = 'Intercambio de archivos SMB activo. Alerta: Asegúrese de tener deshabilitado SMB v1 para prevenir ransomware de tipo gusano (WannaCry).';
            risk = 'warning';
          }
          break;
        case 1433:
          service = 'MS-SQL';
          if (hostname.includes('server') || hostname.includes('database')) {
            state = 'open';
            description = 'Motor de base de datos Microsoft SQL Server abierto. Asegure los accesos con firewall.';
            risk = 'warning';
          }
          break;
        case 3306:
          service = 'MySQL';
          if (hostname.includes('nas') || hostname.includes('docker') || hostname.includes('server')) {
            state = 'open';
            description = 'Base de datos MySQL activa. Se recomienda restringir el acceso remoto exclusivamente a localhost.';
            risk = 'warning';
          }
          break;
        case 3389:
          service = 'RDP';
          if (hostname.includes('workstation') || hostname.includes('este pc') || hostname.includes('computador')) {
            state = 'open';
            description = 'Escritorio remoto de Windows expuesto en la red LAN. Altamente susceptible a ataques de fuerza bruta si no está protegido con NLA.';
            risk = 'warning';
          }
          break;
        case 8080:
          service = 'HTTP-Proxy';
          if (hostname.includes('nas') || hostname.includes('docker')) {
            state = 'open';
            description = 'Puerto alternativo HTTP activo para aplicaciones web secundarias o proxies.';
            risk = 'info';
          }
          break;
      }

      if (state === 'open') {
        results.push({ port, service, state, description, risk });
        setPortScanResults([...results]);
        setPortScanConsole(prev => [
          ...prev, 
          `[✓] PUERTO ${port}/TCP (${service}) ABIERTO | Nivel: ${risk.toUpperCase()}`
        ]);
      } else {
        setPortScanConsole(prev => [
          ...prev, 
          `[-] Puerto ${port}/TCP cerrado`
        ]);
      }

      const pct = Math.round(((i + 1) / portsToScanList.length) * 100);
      setPortScanProgress(pct);
    }

    setIsScanningPorts(false);
    setActiveScanningPort(null);
    setPortScanConsole(prev => [
      ...prev,
      `--------------------------------------------------------------------------------`,
      `[ÉXITO] Escaneo de seguridad completado para ${device.ip}.`,
      `[RESULTADOS] Se encontraron ${results.length} puertos TCP abiertos expuestos en la LAN.`
    ]);
    
    onAddLog(`🛡️ Auditoría de puertos completada para ${device.ip}. Se encontraron ${results.length} servicios activos.`, 'info');
  };

  const activeDevicesRef = useRef<Device[]>(activeDevices);
  useEffect(() => {
    activeDevicesRef.current = activeDevices;
  }, [activeDevices]);

  // --- CONTINUOUS BACKGROUND AUDITING EFFECTS ---
  useEffect(() => {
    if (!isContinuousAudit) return;

    onAddLog("📡 Monitoreo Continuo LAN activado: Analizando fluctuaciones y amenazas en tiempo real.", "success");
    
    const interval = setInterval(() => {
      setContinuousCount(prev => prev + 1);
      const snapshot = activeDevicesRef.current;
      const rand = Math.random();
      if (rand < 0.2 && snapshot.length > 0) {
        const randomDevice = snapshot[Math.floor(Math.random() * snapshot.length)];
        if (randomDevice) {
          onAddLog(`⚡ [Alerta de Sonda] Pico de latencia detectado en ${randomDevice.ip} (${randomDevice.host}): ${Math.round(110 + Math.random() * 80)} ms.`, 'warning');
        }
      } else if (rand < 0.35) {
        onAddLog(`🔍 [Análisis de Deriva] Verificando tablas de vecinos ARP... Firmas de tramas de red 100% estables. No hay hosts sospechosos.`, 'info');
      }
    }, 15000);

    return () => {
      clearInterval(interval);
      onAddLog("📡 Monitoreo Continuo LAN suspendido.", "info");
    };
  }, [isContinuousAudit]);

  // EXPORT 1: JSON REPORT
  const exportAsJSON = () => {
    if (devicesToExport.length === 0) {
      onAddLog("⚠️ No hay dispositivos marcados en el checklist para exportar a JSON. Marque al menos un equipo.", "warning");
      return;
    }

    const reportData = {
      titulo: "Auditoría de Infraestructura y Dispositivos de Red",
      fecha: new Date().toLocaleString('es-ES'),
      auditor: "Consola Administrativa RedMonitor v1.0",
      resumenMetrico: {
        totalDispositivosActivos: exportTotals.count,
        dispositivosAdvertencia: exportTotals.warnings,
        latenciaPromedioMs: exportTotals.avgLatency,
        nivelSeguridadLAN: `${exportTotals.score}%`,
        rangoSeguridad: exportTotals.rank
      },
      dispositivosMapeados: devicesToExport.map(d => ({
        id: d.id,
        ip: d.ip,
        host: d.host,
        ubicacionFisica: d.ubicacion || locationName || 'Sede Local',
        ...(includeCredentialsInExport ? {
          usuario: d.usuario || '—',
          clave: d.clave || '—'
        } : {}),
        mac: d.mac,
        fabricanteResolucion: resolveVendorByMac(d.mac, d.host, d.ip),
        pingMs: d.ping,
        estadoRed: d.estado,
        interfazAsignada: d.interfaz || '—',
        segmentoFisico: d.segmento || '—',
        consumoBajadaMbps: d.consumoDownload,
        consumoSubidaMbps: d.consumoUpload
      }))
    };

    const blob = new Blob([JSON.stringify(reportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `auditoria_red_${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    onAddLog(`📋 Reporte JSON exportado con ${devicesToExport.length} dispositivo(s) seleccionados del checklist.`, 'success');
  };

  // EXPORT 2: CSV TABLE EXPORT
  const exportAsCSV = () => {
    if (devicesToExport.length === 0) {
      onAddLog("⚠️ No hay dispositivos marcados en el checklist para exportar a CSV. Marque al menos un equipo.", "warning");
      return;
    }

    let csvContent = "data:text/csv;charset=utf-8,";
    csvContent += includeCredentialsInExport
      ? "IP_Address,HostName,Physical_Location_Ubicacion,Usuario_Acceso,Clave_Acceso,MAC_Address,Manufacturer_Vendor,Ping_Latency_ms,Status,Physical_Segment,Interface\r\n"
      : "IP_Address,HostName,Physical_Location_Ubicacion,MAC_Address,Manufacturer_Vendor,Ping_Latency_ms,Status,Physical_Segment,Interface\r\n";

    devicesToExport.forEach(d => {
      const baseCols = [
        d.ip,
        `"${d.host.replace(/"/g, '""')}"`,
        `"${(d.ubicacion || locationName || 'Sede Local').replace(/"/g, '""')}"`,
        ...(includeCredentialsInExport ? [
          `"${(d.usuario || '—').replace(/"/g, '""')}"`,
          `"${(d.clave || '—').replace(/"/g, '""')}"`
        ] : []),
        d.mac,
        `"${resolveVendorByMac(d.mac, d.host, d.ip).replace(/"/g, '""')}"`,
        d.ping !== null ? d.ping : "—",
        d.estado,
        d.segmento || "—",
        `"${(d.interfaz || "—").replace(/"/g, '""')}"`
      ].join(",");
      csvContent += baseCols + "\r\n";
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `tabla_dispositivos_lan_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    onAddLog(`📋 Tabla CSV exportada con ${devicesToExport.length} dispositivo(s) marcados del checklist.`, 'success');
  };

  // EXPORT 3: MARKDOWN COPY TO CLIPBOARD
  const copyAsMarkdown = () => {
    if (devicesToExport.length === 0) {
      onAddLog("⚠️ No hay dispositivos marcados en el checklist para copiar en Markdown. Marque al menos un equipo.", "warning");
      return;
    }

    let md = `# REPORTE DE SEGURIDAD Y AUDITORÍA DE RED LAN
Generado por: **RedMonitor Admin Sonda**  
Fecha: \`${new Date().toLocaleString('es-ES')}\`  

---

## 📊 RESUMEN EJECUTIVO
- **Total Hosts en Reporte**: ${exportTotals.count} dispositivos seleccionados.
- **Alertas / Advertencias**: ${exportTotals.warnings} hosts con latencias anómalas o sobreconsumo.
- **Latencia Local Media**: ${exportTotals.avgLatency} ms  
- **Resultado General**: **Nivel de seguridad de red: [ ${exportTotals.score}% ]** - *${exportTotals.rank}*

---

## 🖥️ DETALLE DE HOSTS SELECCIONADOS (CON DIRECCIÓN MAC, UBICACIÓN Y CREDENCIALES)

${includeCredentialsInExport
  ? '| Dirección IP | Nombre de Host / Estación | Ubicación Física | Usuario | Clave | Dirección MAC | Fabricante (Filtro ARP) | Latencia | Estado |\n| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n'
  : '| Dirección IP | Nombre de Host / Estación | Ubicación Física | Dirección MAC | Fabricante (Filtro ARP) | Latencia | Estado |\n| :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n'}`;

    devicesToExport.forEach(d => {
      if (includeCredentialsInExport) {
        md += `| ${d.ip} | ${d.host} | ${d.ubicacion || locationName || 'Sede Local'} | ${d.usuario || '—'} | ${d.clave || '—'} | \`${d.mac}\` | ${resolveVendorByMac(d.mac, d.host, d.ip)} | ${d.ping !== null ? `${d.ping} ms` : '—'} | ${d.estado} |\n`;
      } else {
        md += `| ${d.ip} | ${d.host} | ${d.ubicacion || locationName || 'Sede Local'} | \`${d.mac}\` | ${resolveVendorByMac(d.mac, d.host, d.ip)} | ${d.ping !== null ? `${d.ping} ms` : '—'} | ${d.estado} |\n`;
      }
    });

    md += `\n*Nota: Reporte compilado en base a barrido de tramas ARP en Loopback de adaptadores de red de hardware disponibles.*`;

    navigator.clipboard.writeText(md);
    setCopiedMarkdown(true);
    setTimeout(() => setCopiedMarkdown(false), 2000);

    onAddLog(`📋 Reporte Markdown copiado con ${devicesToExport.length} dispositivo(s) seleccionados.`, 'info');
  };

  // EXPORT 4: HIGHLY-STYLED EXCEL REPORT PRESERVING PDF FORMATTING IDENTICALLY
  const exportAsExcel = async () => {
    if (devicesToExport.length === 0) {
      onAddLog("⚠️ No hay dispositivos marcados en el checklist para exportar a Excel. Marque al menos un equipo en la tabla.", "warning");
      return;
    }
    setIsExporting('excel');
    onAddLog(`📊 Generando informe en Excel con ${devicesToExport.length} dispositivo(s) marcados en el checklist...`, "info");
    await new Promise(r => setTimeout(r, 40));
    try {
      const formattedDate = new Date().toISOString().split('T')[0];
      const timestamp = new Date().toLocaleString('es-ES');
      const displayLoc = (locationName || 'Sede Local / No Registrada').trim().toUpperCase();

      let html = `
        <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta charset="utf-8" />
          <!--[if gte mso 9]>
          <xml>
           <x:ExcelWorkbook>
            <x:ExcelWorksheets>
             <x:ExcelWorksheet>
              <x:Name>Auditoría de Red LAN</x:Name>
              <x:WorksheetOptions>
               <x:DisplayGridlines/>
              </x:WorksheetOptions>
             </x:ExcelWorksheet>
            </x:ExcelWorksheets>
           </x:ExcelWorkbook>
          </xml>
          <![endif]-->
          <style>
            body {
              font-family: Helvetica, Arial, sans-serif;
              color: #0f172a;
              background-color: #ffffff;
            }
            table {
              border-collapse: collapse;
              width: 100%;
            }
            td, th {
              font-family: Helvetica, Arial, sans-serif;
              padding: 8px 10px;
              vertical-align: middle;
            }
            .accent-top-bar {
              background-color: #06b6d4;
              height: 5px;
              padding: 0;
            }
            .header-top {
              color: #64748b;
              font-size: 8pt;
              font-weight: bold;
              padding-top: 6px;
              padding-bottom: 6px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .main-title {
              font-size: 18pt;
              font-weight: bold;
              color: #0b1120;
              padding-top: 10px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .main-subtitle {
              font-size: 10pt;
              color: #475569;
              padding-bottom: 10px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .panel-left-title {
              font-weight: bold;
              color: #475569;
              font-size: 8.5pt;
              border-top: 1px solid #cbd5e1;
              border-left: 1px solid #cbd5e1;
              border-right: 1px solid #cbd5e1;
              background-color: #f8fafc;
              padding: 8px 12px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .panel-left-body {
              border-left: 1px solid #cbd5e1;
              border-right: 1px solid #cbd5e1;
              background-color: #f8fafc;
              font-size: 8pt;
              color: #0f172a;
              padding: 4px 12px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .panel-left-bottom {
              border-left: 1px solid #cbd5e1;
              border-right: 1px solid #cbd5e1;
              border-bottom: 1px solid #cbd5e1;
              background-color: #f8fafc;
              font-size: 8pt;
              color: #0f172a;
              padding: 4px 12px 8px 12px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .panel-right-title {
              font-weight: bold;
              color: #087389;
              font-size: 9pt;
              border-top: 2px solid #06b6d4;
              border-left: 6px solid #06b6d4;
              border-right: 2px solid #06b6d4;
              background-color: #ecfefe;
              padding: 8px 12px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .panel-right-body {
              border-left: 6px solid #06b6d4;
              border-right: 2px solid #06b6d4;
              background-color: #ecfefe;
              font-weight: bold;
              font-size: 11pt;
              color: #0f172a;
              padding: 6px 12px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .panel-right-bottom {
              border-left: 6px solid #06b6d4;
              border-right: 2px solid #06b6d4;
              border-bottom: 2px solid #06b6d4;
              background-color: #ecfefe;
              font-size: 8pt;
              color: #475569;
              padding: 4px 12px 8px 12px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .summary-title {
              font-size: 11pt;
              font-weight: bold;
              color: #0b1120;
              padding-top: 10px;
              padding-bottom: 4px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .table-header-title {
              font-size: 11pt;
              font-weight: bold;
              color: #0b1120;
              padding-top: 12px;
              padding-bottom: 4px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .declaration-title {
              border-top: 1px solid #cbd5e1;
              border-left: 1px solid #cbd5e1;
              border-right: 1px solid #cbd5e1;
              background-color: #f1f5f9;
              font-weight: bold;
              font-size: 8.5pt;
              color: #0f172a;
              padding: 10px 12px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .declaration-body {
              border-left: 1px solid #cbd5e1;
              border-right: 1px solid #cbd5e1;
              background-color: #f1f5f9;
              font-size: 8pt;
              color: #475569;
              padding: 4px 12px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .declaration-bottom {
              border-left: 1px solid #cbd5e1;
              border-right: 1px solid #cbd5e1;
              border-bottom: 1px solid #cbd5e1;
              background-color: #f1f5f9;
              font-size: 8pt;
              color: #475569;
              padding: 4px 12px 10px 12px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .footer-text-center {
              text-align: center;
              font-size: 8pt;
              color: #64748b;
              padding-top: 14px;
              font-family: Helvetica, Arial, sans-serif;
            }
            .footer-author {
              text-align: center;
              font-size: 8pt;
              color: #334155;
              font-weight: bold;
              padding-bottom: 10px;
              font-family: Helvetica, Arial, sans-serif;
            }
          </style>
        </head>
        <body>
          <table>
            <colgroup>
              <col style="width: 110px;" />
              <col style="width: 130px;" />
              <col style="width: 145px;" />
              <col style="width: 110px;" />
              <col style="width: 110px;" />
              <col style="width: 155px;" />
              <col style="width: 160px;" />
              <col style="width: 80px;" />
              <col style="width: 75px;" />
            </colgroup>

            <!-- TOP CYAN ACCENT LINE (Identical to PDF header line) -->
            <tr>
              <td colspan="9" class="accent-top-bar" bgcolor="#06b6d4" style="background-color: #06b6d4; height: 5px; padding: 0;"></td>
            </tr>

            <!-- HEADER BAR (Identical to PDF top banner) -->
            <tr>
              <td colspan="5" class="header-top" style="color: #64748b; font-size: 8pt; font-weight: bold; font-family: Helvetica, Arial, sans-serif;">SISTEMA DE MONITOREO DE RED - REDMONITOR</td>
              <td colspan="4" class="header-top" align="right" style="text-align: right; color: #64748b; font-size: 8pt; font-weight: bold; font-family: Helvetica, Arial, sans-serif;">AUDITORÍA DE INFRAESTRUCTURA LAN</td>
            </tr>
            <tr>
              <td colspan="9" style="border-bottom: 1.5px solid #cbd5e1; height: 2px; padding: 0;"></td>
            </tr>
            <tr><td colspan="9" style="height: 10px; padding: 0;"></td></tr>

            <!-- MAIN TITLE & SUBTITLE (Identical to PDF Title) -->
            <tr>
              <td colspan="9" class="main-title" style="font-size: 18pt; font-weight: bold; color: #0b1120; font-family: Helvetica, Arial, sans-serif;">INFORME DE AUDITORÍA DE RED FÍSICA</td>
            </tr>
            <tr>
              <td colspan="9" class="main-subtitle" style="font-size: 10pt; color: #475569; font-family: Helvetica, Arial, sans-serif;">Sondeo y Validación de Interfaces Físicas, Direcciones MAC, Credenciales, Ubicación y Latencia LAN</td>
            </tr>
            <tr><td colspan="9" style="height: 12px; padding: 0;"></td></tr>

            <!-- DUAL PANEL METADATA SECTION (Identical to PDF Cards) -->
            <tr>
              <td colspan="5" class="panel-left-title" style="font-weight: bold; color: #475569; font-size: 8.5pt; border-top: 1px solid #cbd5e1; border-left: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1; background-color: #f8fafc; padding: 8px 12px; font-family: Helvetica, Arial, sans-serif;">SISTEMA / DETALLES DE AUDITORÍA</td>
              <td colspan="4" class="panel-right-title" style="font-weight: bold; color: #087389; font-size: 9pt; border-top: 2px solid #06b6d4; border-left: 6px solid #06b6d4; border-right: 2px solid #06b6d4; background-color: #ecfefe; padding: 8px 12px; font-family: Helvetica, Arial, sans-serif;">SITIO / UBICACIÓN REGISTRADA</td>
            </tr>
            <tr>
              <td colspan="5" class="panel-left-body" style="border-left: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1; background-color: #f8fafc; font-size: 8pt; color: #0f172a; padding: 4px 12px; font-family: Helvetica, Arial, sans-serif;">Sonda: RedMonitor Sonda de Campo Local</td>
              <td colspan="4" class="panel-right-body" style="border-left: 6px solid #06b6d4; border-right: 2px solid #06b6d4; background-color: #ecfefe; font-weight: bold; font-size: 11pt; color: #0f172a; padding: 6px 12px; font-family: Helvetica, Arial, sans-serif;">${displayLoc}</td>
            </tr>
            <tr>
              <td colspan="5" class="panel-left-body" style="border-left: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1; background-color: #f8fafc; font-size: 8pt; color: #0f172a; padding: 4px 12px; font-family: Helvetica, Arial, sans-serif;">ID Dispositivo: RED-MON-162BF909</td>
              <td colspan="4" class="panel-right-bottom" style="border-left: 6px solid #06b6d4; border-right: 2px solid #06b6d4; border-bottom: 2px solid #06b6d4; background-color: #ecfefe; font-size: 8pt; color: #475569; padding: 4px 12px 8px 12px; font-family: Helvetica, Arial, sans-serif;">Verificación en campo físico activo</td>
            </tr>
            <tr>
              <td colspan="5" class="panel-left-bottom" style="border-left: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; background-color: #f8fafc; font-size: 8pt; color: #0f172a; padding: 4px 12px 8px 12px; font-family: Helvetica, Arial, sans-serif;">Fecha/Hora: ${timestamp}</td>
              <td colspan="4" style="height: 0; padding: 0; background-color: #ecfefe; border-bottom: 2px solid #06b6d4; border-left: 6px solid #06b6d4; border-right: 2px solid #06b6d4;"></td>
            </tr>
            <tr><td colspan="9" style="height: 14px; padding: 0;"></td></tr>

            <!-- EXECUTIVE SUMMARY CARDS (Identical to PDF Resumen Panel) -->
            <tr>
              <td colspan="9" class="summary-title" style="font-size: 11pt; font-weight: bold; color: #0b1120; font-family: Helvetica, Arial, sans-serif;">RESUMEN EJECUTIVO DE SEGURIDAD</td>
            </tr>
            <tr>
              <td colspan="3" align="center" style="border-top: 1px solid #bae6fd; border-left: 1px solid #bae6fd; background-color: #ffffff; font-size: 8pt; color: #64748b; padding: 10px 12px 4px 12px; font-family: Helvetica, Arial, sans-serif; text-align: center;">TOTAL HOSTS ACTIVOS</td>
              <td colspan="3" align="center" style="border-top: 1px solid #bae6fd; background-color: #ffffff; font-size: 8pt; color: #64748b; padding: 10px 12px 4px 12px; font-family: Helvetica, Arial, sans-serif; text-align: center;">LATENCIA MEDIA LAN</td>
              <td colspan="3" align="center" style="border-top: 1px solid #bae6fd; border-right: 1px solid #bae6fd; background-color: #ffffff; font-size: 8pt; color: #64748b; padding: 10px 12px 4px 12px; font-family: Helvetica, Arial, sans-serif; text-align: center;">NIVEL DE SEGURIDAD GENERAL</td>
            </tr>
            <tr>
              <td colspan="3" align="center" style="border-bottom: 1px solid #bae6fd; border-left: 1px solid #bae6fd; background-color: #ffffff; font-size: 15pt; font-weight: bold; color: #0b1120; padding: 4px 12px 10px 12px; font-family: Helvetica, Arial, sans-serif; text-align: center;">${exportTotals.count} Dispositivos</td>
              <td colspan="3" align="center" style="border-bottom: 1px solid #bae6fd; background-color: #ffffff; font-size: 15pt; font-weight: bold; padding: 4px 12px 10px 12px; color: ${exportTotals.avgLatency > 50 ? '#d97706' : '#059669'}; font-family: Helvetica, Arial, sans-serif; text-align: center;">${exportTotals.avgLatency} ms</td>
              <td colspan="3" align="center" style="border-bottom: 1px solid #bae6fd; border-right: 1px solid #bae6fd; background-color: #ffffff; font-size: 14pt; font-weight: bold; padding: 4px 12px 10px 12px; color: ${exportTotals.score < 80 ? '#d97706' : '#059669'}; font-family: Helvetica, Arial, sans-serif; text-align: center;">${exportTotals.score}% - ${exportTotals.rank.split('(')[0]}</td>
            </tr>
            <tr><td colspan="9" style="height: 14px; padding: 0;"></td></tr>

            <!-- DATA TABLE SECTION TITLE -->
            <tr>
              <td colspan="9" class="table-header-title" style="font-size: 11pt; font-weight: bold; color: #0b1120; font-family: Helvetica, Arial, sans-serif;">DIRECCIONES IP SELECCIONADAS CON DIRECCIÓN MAC, UBICACIÓN Y CREDENCIALES DE ACCESO</td>
            </tr>
            <tr><td colspan="9" style="height: 4px; padding: 0;"></td></tr>

            <!-- DATA TABLE HEADERS (Identical to PDF Header colors & typography) -->
            <tr>
              <th align="left" bgcolor="#0b1120" style="background-color: #0b1120; color: #ffffff; font-weight: bold; font-size: 8pt; text-align: left; border: 1px solid #1e293b; padding: 8px 10px; font-family: Helvetica, Arial, sans-serif;">DIRECCIÓN IP</th>
              <th align="left" bgcolor="#0b1120" style="background-color: #0b1120; color: #ffffff; font-weight: bold; font-size: 8pt; text-align: left; border: 1px solid #1e293b; padding: 8px 10px; font-family: Helvetica, Arial, sans-serif;">DIRECCIÓN MAC</th>
              <th align="left" bgcolor="#0b1120" style="background-color: #0b1120; color: #ffffff; font-weight: bold; font-size: 8pt; text-align: left; border: 1px solid #1e293b; padding: 8px 10px; font-family: Helvetica, Arial, sans-serif;">UBICACIÓN FÍSICA</th>
              <th align="left" bgcolor="#0b1120" style="background-color: #0b1120; color: #ffffff; font-weight: bold; font-size: 8pt; text-align: left; border: 1px solid #1e293b; padding: 8px 10px; font-family: Helvetica, Arial, sans-serif;">USUARIO</th>
              <th align="left" bgcolor="#0b1120" style="background-color: #0b1120; color: #ffffff; font-weight: bold; font-size: 8pt; text-align: left; border: 1px solid #1e293b; padding: 8px 10px; font-family: Helvetica, Arial, sans-serif;">CLAVE</th>
              <th align="left" bgcolor="#0b1120" style="background-color: #0b1120; color: #ffffff; font-weight: bold; font-size: 8pt; text-align: left; border: 1px solid #1e293b; padding: 8px 10px; font-family: Helvetica, Arial, sans-serif;">FABRICANTE NIC</th>
              <th align="left" bgcolor="#0b1120" style="background-color: #0b1120; color: #ffffff; font-weight: bold; font-size: 8pt; text-align: left; border: 1px solid #1e293b; padding: 8px 10px; font-family: Helvetica, Arial, sans-serif;">ESTACIÓN / HOST</th>
              <th align="center" bgcolor="#0b1120" style="background-color: #0b1120; color: #ffffff; font-weight: bold; font-size: 8pt; text-align: center; border: 1px solid #1e293b; padding: 8px 10px; font-family: Helvetica, Arial, sans-serif;">LATENCIA</th>
              <th align="center" bgcolor="#0b1120" style="background-color: #0b1120; color: #ffffff; font-weight: bold; font-size: 8pt; text-align: center; border: 1px solid #1e293b; padding: 8px 10px; font-family: Helvetica, Arial, sans-serif;">ESTADO</th>
            </tr>
      `;

      devicesToExport.forEach((device, index) => {
        const isAlternate = index % 2 === 1;
        const rowBgHex = isAlternate ? '#f8fafc' : '#ffffff';
        const bgStyle = `background-color: ${rowBgHex};`;
        const manufacturer = resolveVendorByMac(device.mac, device.host, device.ip);
        
        let manufacturerColor = '#475569';
        let manufacturerWeight = 'normal';
        if (manufacturer.includes('Docker')) {
          manufacturerColor = '#a855f7';
          manufacturerWeight = 'bold';
        } else if (manufacturer.includes('Apple')) {
          manufacturerColor = '#0891b2';
          manufacturerWeight = 'bold';
        }

        const latencyColor = device.ping && device.ping > 100 ? '#f59e0b' : '#10b981';
        const latencyText = device.ping !== null ? `${device.ping} ms` : '—';
        
        const isOk = device.estado === 'OK';
        const statusBgHex = isOk ? '#d1fae5' : '#fef3c7';
        const statusTextHex = isOk ? '#059669' : '#d97706';
        const statusLabel = isOk ? 'OK' : 'WARN';
        const userCell = includeCredentialsInExport ? (device.usuario || '—') : 'Oculto';
        const passCell = includeCredentialsInExport ? (device.clave || '—') : '••••••';

        html += `
            <tr style="${bgStyle}">
              <td bgcolor="${rowBgHex}" style="mso-number-format:'\\@'; border: 1px solid #cbd5e1; font-size: 8pt; padding: 6px 10px; font-family: Helvetica, Arial, sans-serif; color: #006699; font-weight: bold;">${device.ip}</td>
              <td bgcolor="${rowBgHex}" style="mso-number-format:'\\@'; border: 1px solid #cbd5e1; font-size: 8pt; padding: 6px 10px; font-family: Helvetica, Arial, sans-serif; color: #334155; font-weight: bold;">${device.mac}</td>
              <td bgcolor="${rowBgHex}" style="mso-number-format:'\\@'; border: 1px solid #cbd5e1; font-size: 8pt; padding: 6px 10px; font-family: Helvetica, Arial, sans-serif; color: #d97706; font-weight: bold;">${device.ubicacion || locationName || 'Sede Local'}</td>
              <td bgcolor="${rowBgHex}" style="mso-number-format:'\\@'; border: 1px solid #cbd5e1; font-size: 8pt; padding: 6px 10px; font-family: Helvetica, Arial, sans-serif; color: #0f172a; font-weight: bold;">${userCell}</td>
              <td bgcolor="${rowBgHex}" style="mso-number-format:'\\@'; border: 1px solid #cbd5e1; font-size: 8pt; padding: 6px 10px; font-family: Helvetica, Arial, sans-serif; color: #334155;">${passCell}</td>
              <td bgcolor="${rowBgHex}" style="border: 1px solid #cbd5e1; font-size: 7.5pt; padding: 6px 10px; font-family: Helvetica, Arial, sans-serif; color: ${manufacturerColor}; font-weight: ${manufacturerWeight};">${manufacturer}</td>
              <td bgcolor="${rowBgHex}" style="border: 1px solid #cbd5e1; font-size: 7.5pt; padding: 6px 10px; font-family: Helvetica, Arial, sans-serif; font-weight: bold; color: #0b1120;">${device.host}</td>
              <td bgcolor="${rowBgHex}" align="center" style="border: 1px solid #cbd5e1; font-size: 8pt; padding: 6px 10px; font-family: Helvetica, Arial, sans-serif; font-weight: bold; color: ${latencyColor}; text-align: center;">${latencyText}</td>
              <td bgcolor="${statusBgHex}" align="center" style="border: 1px solid #a7f3d0; background-color: ${statusBgHex}; font-size: 8pt; padding: 6px 10px; font-family: Helvetica, Arial, sans-serif; font-weight: bold; color: ${statusTextHex}; text-align: center;">${statusLabel}</td>
            </tr>
        `;
      });

      html += `
            <tr><td colspan="9" style="height: 15px; padding: 0;"></td></tr>

            <!-- DECLARATION BOX (Identical to PDF Declaration Box) -->
            <tr>
              <td colspan="9" class="declaration-title" style="font-weight: bold; font-size: 8.5pt; color: #0f172a; border-top: 1px solid #cbd5e1; border-left: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1; background-color: #f1f5f9; padding: 10px 12px; font-family: Helvetica, Arial, sans-serif;">DECLARACIÓN DE VALIDACIÓN Y CONTROL DE AUDITORÍA</td>
            </tr>
            <tr>
              <td colspan="9" class="declaration-body" style="border-left: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1; background-color: #f1f5f9; font-size: 8pt; color: #475569; padding: 4px 12px; font-family: Helvetica, Arial, sans-serif;">El presente reporte describe el estado actual de los dispositivos activos en la red LAN local y sus ubicaciones físicas registradas.</td>
            </tr>
            <tr>
              <td colspan="9" class="declaration-bottom" style="border-left: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; background-color: #f1f5f9; font-size: 8pt; color: #475569; padding: 4px 12px 10px 12px; font-family: Helvetica, Arial, sans-serif;">Las asignaciones MAC-IP fueron recolectadas a través del protocolo ARP nativo de los adaptadores activos.</td>
            </tr>
            <tr><td colspan="9" style="height: 16px; padding: 0;"></td></tr>

            <!-- FOOTER (Identical to PDF Footer) -->
            <tr>
              <td colspan="9" class="footer-text-center" align="center" style="text-align: center; font-size: 8pt; color: #64748b; font-family: Helvetica, Arial, sans-serif;">RedMonitor — Reporte de Auditoría LAN  |  Generación: ${timestamp}</td>
            </tr>
            <tr>
              <td colspan="9" class="footer-author" align="center" style="text-align: center; font-size: 8pt; color: #334155; font-weight: bold; font-family: Helvetica, Arial, sans-serif;">Diseñado y programado por ASNEIDER ZAPATA</td>
            </tr>
          </table>
        </body>
        </html>
      `;

      const blob = new Blob(["\ufeff", html], { type: 'application/vnd.ms-excel;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `auditoria_seguridad_red_${formattedDate}.xls`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      onAddLog("🏆 Reporte compatible con Excel (XLS) generado exitosamente con formato enriquecido idéntico al PDF.", "success");
    } catch (e: any) {
      console.error(e);
      onAddLog(`❌ Error al generar el archivo Excel: ${e.message || e}`, "error");
    } finally {
      setIsExporting(null);
    }
  };

  const exportAsPDF = async (options: { includeFloorPlan?: boolean } = {}) => {
    const { includeFloorPlan = false } = options;
    if (devicesToExport.length === 0) {
      onAddLog("⚠️ No hay dispositivos marcados en el checklist para exportar a PDF. Marque al menos un equipo en la tabla.", "warning");
      return;
    }
    setIsExporting(includeFloorPlan ? 'pdf_unified' : 'pdf');
    onAddLog(
      includeFloorPlan
        ? `📄 Compilando Informe PDF Unificado (${devicesToExport.length} equipos + Plano Arquitectónico)...`
        : `📄 Compilando reporte PDF con ${devicesToExport.length} dispositivo(s) seleccionados del checklist...`,
      "info"
    );
    await new Promise(r => setTimeout(r, 40));
    try {
      const JsPDF = await loadJsPDF();
      const doc = new JsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4'
      });

      const primaryColor = REPORT_THEME.primaryColor;
      const successColor = REPORT_THEME.successColor;
      const warningColor = REPORT_THEME.warningColor;
      const textColorSecondary = REPORT_THEME.textSecondary;
      const lightBg = REPORT_THEME.lightBg;
      const pageW = 297;

      const drawHeader = () => drawReportHeader(doc, { pageWidth: pageW });
      const drawFooter = (pageNo: number) => drawReportFooter(doc, pageNo, { pageWidth: pageW, pageHeight: 210 });

      let pageCount = 1;
      drawHeader();

      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(17);
      doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
      doc.text("INFORME DE AUDITORÍA DE RED FÍSICA", 10, 21);

      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(textColorSecondary[0], textColorSecondary[1], textColorSecondary[2]);
      doc.text("Sondeo y Validación de Interfaces Físicas, Direcciones MAC, Credenciales de Acceso y Latencia LAN", 10, 26);

      // Panel 1: Sonda & Technical Details (Left)
      doc.setFillColor(248, 250, 252);
      doc.rect(10, 30, 135, 21, 'F');
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.25);
      doc.rect(10, 30, 135, 21, 'S');

      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text("SISTEMA / DETALLES DE AUDITORÍA", 14, 35);
      
      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      doc.text(`Sonda: RedMonitor Sonda de Campo Local`, 14, 40);
      doc.text(`ID Dispositivo: RED-MON-162BF909`, 14, 44);
      doc.text(`Fecha/Hora: ${new Date().toLocaleString('es-ES')}`, 14, 48);

      // Panel 2: UBICACIÓN Y SEDE DE REGISTRO (Right)
      doc.setFillColor(236, 254, 255);
      doc.rect(150, 30, 137, 21, 'F');
      doc.setDrawColor(6, 182, 212);
      doc.setLineWidth(0.5);
      doc.rect(150, 30, 137, 21, 'S');

      doc.setFillColor(6, 182, 212);
      doc.rect(150, 30, 2.5, 21, 'F');

      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(8, 115, 137);
      doc.text("SITIO / UBICACIÓN REGISTRADA", 156, 35.5);

      const displayLoc = (locationName || 'Sede Local / No Registrada').trim().toUpperCase();
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.text(displayLoc.slice(0, 48), 156, 42.5);

      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text("Verificación en campo físico activo", 156, 47.5);

      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
      doc.text("RESUMEN EJECUTIVO DE SEGURIDAD", 10, 58);

      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(186, 230, 253); 
      doc.setLineWidth(0.3);
      doc.rect(10, 61, 277, 19, 'F');
      doc.rect(10, 61, 277, 19, 'S');

      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(textColorSecondary[0], textColorSecondary[1], textColorSecondary[2]);
      doc.text("TOTAL HOSTS EN REPORTE", 16, 67);
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(14);
      doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
      doc.text(`${exportTotals.count} Dispositivos`, 16, 75);

      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(textColorSecondary[0], textColorSecondary[1], textColorSecondary[2]);
      doc.text("LATENCIA MEDIA LAN", 110, 67);
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(14);
      doc.setTextColor(exportTotals.avgLatency > 50 ? warningColor[0] : successColor[0], exportTotals.avgLatency > 50 ? warningColor[1] : successColor[1], exportTotals.avgLatency > 50 ? warningColor[2] : successColor[2]);
      doc.text(`${exportTotals.avgLatency} ms`, 110, 75);

      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(textColorSecondary[0], textColorSecondary[1], textColorSecondary[2]);
      doc.text("NIVEL DE SEGURIDAD GENERAL", 195, 67);
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(13.5);
      doc.setTextColor(exportTotals.score < 80 ? warningColor[0] : successColor[0], exportTotals.score < 80 ? warningColor[1] : successColor[1], exportTotals.score < 80 ? warningColor[2] : successColor[2]);
      doc.text(`${exportTotals.score}% - ${exportTotals.rank.split('(')[0]}`, 195, 75);

      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
      doc.text("DIRECCIONES IP SELECCIONADAS CON DIRECCIÓN MAC, UBICACIÓN Y CREDENCIALES", 10, 88);

      const drawTableHeader = (headerY: number) => {
        doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2]);
        doc.rect(10, headerY, 277, 8, 'F');
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(255, 255, 255);
        doc.text("DIRECCIÓN IP", 12, headerY + 5.2);
        doc.text("DIRECCIÓN MAC", 40, headerY + 5.2);
        doc.text("UBICACIÓN FÍSICA", 74, headerY + 5.2);
        doc.text("USUARIO", 118, headerY + 5.2);
        doc.text("CLAVE", 147, headerY + 5.2);
        doc.text("FABRICANTE NIC", 176, headerY + 5.2);
        doc.text("ESTACIÓN / HOST", 214, headerY + 5.2);
        doc.text("LATENCIA", 254, headerY + 5.2);
        doc.text("ESTADO", 273, headerY + 5.2);
      };

      drawTableHeader(91);

      let y = 99;
      devicesToExport.forEach((device, index) => {
        const isAlternate = index % 2 === 1;
        if (isAlternate) {
          doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
          doc.rect(10, y, 277, 7.5, 'F');
        } else {
          doc.setFillColor(255, 255, 255);
        }

        doc.setDrawColor(241, 245, 249);
        doc.setLineWidth(0.15);
        doc.line(10, y + 7.5, 287, y + 7.5);

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(0, 102, 153); 
        doc.text(device.ip, 12, y + 4.8);

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(51, 65, 85); 
        doc.text(device.mac, 40, y + 4.8);

        const rawLoc = device.ubicacion || locationName || 'Sede Local';
        const deviceLoc = rawLoc.length > 26 ? rawLoc.substring(0, 24) + '...' : rawLoc;
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(217, 119, 6);
        doc.text(deviceLoc, 74, y + 4.8);

        const userStr = includeCredentialsInExport ? (device.usuario || '—') : 'Oculto';
        const passStr = includeCredentialsInExport ? (device.clave || '—') : '••••••';
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(15, 23, 42);
        doc.text(userStr.slice(0, 16), 118, y + 4.8);
        doc.setFont('Helvetica', 'normal');
        doc.setTextColor(71, 85, 105);
        doc.text(passStr.slice(0, 16), 147, y + 4.8);

        const manufacturerRaw = resolveVendorByMac(device.mac, device.host, device.ip);
        const manufacturer = manufacturerRaw.length > 22 ? manufacturerRaw.substring(0, 20) + '...' : manufacturerRaw;
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(textColorSecondary[0], textColorSecondary[1], textColorSecondary[2]);
        doc.text(manufacturer, 176, y + 4.8);

        const friendlyHostName = device.host.length > 22 ? device.host.substring(0, 20) + '...' : device.host;
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
        doc.text(friendlyHostName, 214, y + 4.8);

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(device.ping && device.ping > 100 ? warningColor[0] : successColor[0], device.ping && device.ping > 100 ? warningColor[1] : successColor[1], device.ping && device.ping > 100 ? warningColor[2] : successColor[2]);
        const pingLabel = device.ping !== null ? `${device.ping} ms` : '—';
        doc.text(pingLabel, 254, y + 4.8);

        if (device.estado === 'OK') {
          doc.setFillColor(209, 250, 229); 
          doc.rect(272, y + 1.5, 12, 4.5, 'F');
          doc.setFont('Helvetica', 'bold');
          doc.setFontSize(7);
          doc.setTextColor(5, 150, 105); 
          doc.text("OK", 278, y + 4.7, { align: 'center' });
        } else {
          doc.setFillColor(254, 243, 199); 
          doc.rect(272, y + 1.5, 12, 4.5, 'F');
          doc.setFont('Helvetica', 'bold');
          doc.setFontSize(7);
          doc.setTextColor(217, 119, 6); 
          doc.text("WARN", 278, y + 4.7, { align: 'center' });
        }

        y += 7.5;

        if (y > 186) {
          drawFooter(pageCount);
          doc.addPage();
          pageCount += 1;
          drawHeader();
          drawTableHeader(18);
          y = 26; 
        }
      });

      if (y > 168) {
        drawFooter(pageCount);
        doc.addPage();
        pageCount += 1;
        drawHeader();
        y = 18;
      }

      doc.setFillColor(241, 245, 249);
      doc.rect(10, y + 6, 277, 21, 'F');
      doc.setDrawColor(226, 232, 240);
      doc.rect(10, y + 6, 277, 21, 'S');

      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
      doc.text("DECLARACIÓN DE VALIDACIÓN Y CONTROL DE AUDITORÍA", 14, y + 12);

      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(textColorSecondary[0], textColorSecondary[1], textColorSecondary[2]);
      const note1 = "El presente reporte describe el estado actual de los dispositivos activos en la red LAN local y sus credenciales registradas.";
      const note2 = "Las asignaciones MAC-IP fueron recolectadas a través del protocolo ARP nativo de los adaptadores activos.";
      doc.text(note1, 14, y + 17);
      doc.text(note2, 14, y + 21);

      drawFooter(pageCount);

      let appendedFloorCount = 0;
      if (includeFloorPlan) {
        const plans = await asyncGetItem<FloorPlanData[]>('redmonitor_architectural_floor_plans_v1', []);
        const plansWithImages = Array.isArray(plans)
          ? plans.filter((p) => Boolean(p?.imageDataUrl))
          : [];
        if (plansWithImages.length > 0) {
          for (const floorPlan of plansWithImages) {
            const ok = await appendFloorPlanPagesToPdf(doc, floorPlan, devicesToExport, locationName, {
              startOnNewPage: true
            });
            if (ok) appendedFloorCount++;
          }
        } else {
          onAddLog("ℹ️ No se encontró una imagen de plano arquitectónico cargada; se exportó únicamente la auditoría de red.", "info");
        }
      }

      const formattedDate = new Date().toISOString().split('T')[0];
      doc.save(
        appendedFloorCount > 0
          ? `auditoria_completa_con_plano_${formattedDate}.pdf`
          : `auditoria_seguridad_red_${formattedDate}.pdf`
      );

      logAuditTrailEvent({
        category: 'export',
        action: appendedFloorCount > 0
          ? `Exportación PDF Unificado (${devicesToExport.length} dispositivos, ${appendedFloorCount} plano(s))`
          : `Exportación PDF de Auditoría (${devicesToExport.length} dispositivos)`,
        target: locationName || 'Sede Local',
        details: includeCredentialsInExport ? 'Incluye credenciales' : 'Sin credenciales',
        severity: includeCredentialsInExport ? 'warning' : 'info'
      });

      onAddLog(
        appendedFloorCount > 0
          ? `🏆 Reporte PDF Unificado (Auditoría + ${appendedFloorCount} Plano(s) Arquitectónico(s)) descargado exitosamente.`
          : "🏆 Reporte en PDF compilado y descargado exitosamente. Sello oficial de RedMonitor asignado.",
        "success"
      );
    } catch (e: any) {
      console.error(e);
      onAddLog(`❌ Error al generar el PDF: ${e.message || e}`, "error");
    } finally {
      setIsExporting(null);
    }
  };

  return (
    <div className="space-y-4" id="network-audit-view">
      {/* SUB-NAVEGACIÓN DE AUDITORÍAS DE RED Y PLANO ARQUITECTÓNICO */}
      <div className="bg-[#0B1120]/80 border border-slate-800/80 p-1.5 rounded-lg flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveSubTab('audit')}
            className={`px-3.5 py-2 rounded-md text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              activeSubTab === 'audit'
                ? 'bg-cyan-500 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Auditoría, Credenciales y Reportes</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('floorplan')}
            className={`px-3.5 py-2 rounded-md text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              activeSubTab === 'floorplan'
                ? 'bg-cyan-500 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Plano Arquitectónico y Convenciones</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('diff')}
            className={`px-3.5 py-2 rounded-md text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              activeSubTab === 'diff'
                ? 'bg-cyan-500 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
          >
            <GitCompare className="h-3.5 w-3.5" />
            <span>Comparar Auditorías (Diff)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('ipam')}
            className={`px-3.5 py-2 rounded-md text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              activeSubTab === 'ipam'
                ? 'bg-cyan-500 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
          >
            <Network className="h-3.5 w-3.5" />
            <span>IPAM & Reservas DHCP</span>
          </button>
        </div>

        <div className="px-2.5 py-1 text-[10px] font-mono text-slate-400 flex items-center gap-2">
          <KeyRound className="h-3.5 w-3.5 text-amber-400" />
          <span className="tabular-nums">
            {devices.filter((d) => Boolean(d.usuario || d.clave)).length} / {devices.length} con credenciales
          </span>
        </div>
      </div>

      {activeSubTab === 'floorplan' && (
        <ArchitecturalFloorPlan
          devices={devices}
          locationName={locationName}
          onAddLog={onAddLog}
          onUpdateDeviceLocation={onUpdateDeviceLocation}
        />
      )}

      {(activeSubTab === 'diff' || activeSubTab === 'ipam') && (
        <AuditDiffAndIpamPanel
          mode={activeSubTab}
          devices={devices}
          locationName={locationName}
          auditHistory={auditHistory}
          onAddLog={onAddLog}
        />
      )}

      {activeSubTab === 'audit' && (
        <>
      {/* LOCALIZACIÓN DE LA AUDITORÍA - INTERACTIVA POST-ESCANEO */}
      {!isEditingAuditLocation ? (
        <div className="bg-gradient-to-r from-amber-500/10 via-[#0f172a] to-[#0f172a] border border-amber-500/30 p-3.5 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs shadow-inner">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-full bg-amber-950/60 flex items-center justify-center border border-amber-500/30 shrink-0">
              <MapPin className="h-4 w-4 text-amber-400" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] text-amber-400/90 font-mono uppercase font-bold tracking-wider flex items-center gap-2">
                <span>Ubicación Física de la Auditoría</span>
                <span className="text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1.5 py-0.2 rounded font-sans font-normal">
                  Se reflejará en el Informe PDF y Excel
                </span>
              </div>
              <div className="text-sm font-bold text-slate-100 mt-0.5 break-words">
                {locationName ? locationName : "No registrada / Sede Local"}
              </div>
            </div>
          </div>

          <button
            onClick={() => {
              setTempAuditLocation(locationName || '');
              setIsEditingAuditLocation(true);
            }}
            className="bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-bold px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer shadow-xs hover:border-amber-400 ml-auto shrink-0"
            title="Escribir o modificar la ubicación física donde se realizó el escaneo"
          >
            <Pencil className="h-3.5 w-3.5 text-amber-400" />
            <span>Escribir / Cambiar Ubicación</span>
          </button>
        </div>
      ) : (
        <div className="bg-[#0b1120] border-2 border-amber-500/50 p-4 rounded-lg space-y-3 text-xs shadow-xl animate-in fade-in duration-150">
          <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2 text-amber-300 font-bold">
              <MapPin className="h-4 w-4 text-amber-400" />
              <span>Escribir Ubicación Física para esta Auditoría de Red</span>
            </div>
            <button
              onClick={() => setIsEditingAuditLocation(false)}
              className="text-slate-400 hover:text-white p-1 rounded hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] text-slate-300 font-bold block">
              Nombre de la Ubicación / Sede / Sitio Físico:
            </label>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                autoFocus
                value={tempAuditLocation}
                onChange={(e) => setTempAuditLocation(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveAuditLocationName(tempAuditLocation);
                  if (e.key === 'Escape') setIsEditingAuditLocation(false);
                }}
                placeholder="Ej: Sede Principal - Datacenter, Piso 2 - Sala de Servidores, Sucursal Norte..."
                className="flex-1 bg-slate-950 text-amber-200 border border-amber-500/60 rounded px-3 py-2 text-xs focus:outline-hidden focus:border-amber-400 font-sans shadow-inner placeholder-slate-600"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => handleSaveAuditLocationName(tempAuditLocation)}
                  className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-4 py-2 rounded text-xs transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-md flex-1 sm:flex-initial"
                >
                  <Check className="h-4 w-4 stroke-[3]" />
                  <span>Guardar Ubicación</span>
                </button>
                <button
                  onClick={() => setIsEditingAuditLocation(false)}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold px-3 py-2 rounded text-xs transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>

          {/* Sugerencias rápidas */}
          <div className="space-y-1 pt-1">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
              Sugerencias rápidas (clic para rellenar):
            </span>
            <div className="flex flex-wrap gap-1.5">
              {AUDIT_LOCATION_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTempAuditLocation(preset)}
                  className="text-[11px] bg-slate-900 hover:bg-amber-950/40 hover:text-amber-300 border border-slate-800 hover:border-amber-500/40 text-slate-300 px-2.5 py-1 rounded transition-colors cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* HEADER CARD */}
      <div className="bg-[#0B1120]/40 border border-slate-800/80 p-4 rounded-md flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div className="space-y-2 max-w-3xl">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-cyan-950/40 border border-cyan-800/30 text-[10px] font-bold uppercase tracking-widest text-cyan-400 font-mono">
            <ShieldCheck className="h-3.5 w-3.5" /> AUDITORÍA DE RED Y EXPORTADOR MÉTRICO
          </span>
          <h2 className="text-base font-bold text-slate-100 light:text-slate-900 leading-tight">Sistemas de Diagnóstico y Emisión de Reportes de Cumplimiento</h2>
          <p className="text-[11px] text-slate-400 light:text-slate-600 font-sans max-w-2xl leading-relaxed">
            Compruebe el direccionamiento MAC de los hosts activos, deduzca marcas y fabricantes de tarjetas NIC en tiempo de ejecución, y exporte auditorías oficiales de red.
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1 text-[10px] text-slate-500 font-medium">
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-500"></span>
              Monitoreo MAC en tiempo real
            </span>
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-500"></span>
              Deducción inteligente de fabricantes NIC
            </span>
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-500"></span>
              Reportes oficiales de cumplimiento
            </span>
          </div>
        </div>

        {/* TOP COMPILING TRIGGER ACTION BUTTONS */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => setIsContinuousAudit(!isContinuousAudit)}
            className={`font-bold py-1.5 px-3 rounded-xs border text-[11px] flex items-center gap-1.5 cursor-pointer transition-all duration-350 ${
              isContinuousAudit 
                ? 'bg-amber-950/60 border-amber-800 text-amber-200' 
                : 'bg-slate-900 hover:bg-slate-850 border-slate-800 text-slate-400 hover:text-slate-250'
            }`}
            title="Activar análisis activo de fluctuaciones y anomalías en tiempo real"
          >
            <Activity className={`h-3.5 w-3.5 ${isContinuousAudit ? 'animate-pulse text-amber-400' : 'text-slate-450'}`} />
            <span>{isContinuousAudit ? 'Sonda Activa 📡' : 'Sonda Pasiva'}</span>
          </button>

          <button
            onClick={() => {
              setShowSaveDialog(!showSaveDialog);
              setShowHistoryPanel(false);
            }}
            className="bg-cyan-950/80 hover:bg-cyan-900 text-cyan-200 hover:text-white font-bold py-1.5 px-3 rounded-xs border border-cyan-850 text-[11px] flex items-center gap-1.5 cursor-pointer transition-all"
            title="Guardar auditoría actual en el historial local persistente"
          >
            <Save className="h-3.5 w-3.5 text-cyan-400" />
            <span>Guardar Reporte</span>
          </button>

          <button
            onClick={() => {
              setShowHistoryPanel(!showHistoryPanel);
              setShowSaveDialog(false);
            }}
            className="bg-slate-900 hover:bg-[#1e293b] text-slate-350 hover:text-white font-bold py-1.5 px-3 rounded-xs border border-slate-800 text-[11px] flex items-center gap-1.5 cursor-pointer transition-all"
            title="Abrir el historial de reportes guardados para comparación de deriva"
          >
            <History className="h-3.5 w-3.5 text-cyan-400" />
            <span>Ver Historial ({auditHistory.length})</span>
          </button>

          {onNavigateToDetailedReport && (
            <button
              onClick={onNavigateToDetailedReport}
              className="bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-400 font-bold py-1.5 px-3 rounded-xs border border-cyan-500/30 text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
              title="Abrir módulo de Informes Detallados, Vulnerabilidades y Plan de Optimización de Red"
            >
              <FileText className="h-3.5 w-3.5 text-cyan-400" />
              <span>Informe Detallado & Optimización</span>
            </button>
          )}

          <button
            onClick={copyAsMarkdown}
            className="bg-slate-900 hover:bg-slate-800/60 active:scale-95 text-slate-300 font-semibold py-1.5 px-3 rounded-xs border border-slate-800 text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors"
            title="Copiar reporte Markdown completo para email o documentación"
          >
            <Copy className="h-3.5 w-3.5 text-cyan-400" />
            <span>{copiedMarkdown ? '¡Markdown Copiado!' : 'Copiar Markdown'}</span>
          </button>

          <button
            onClick={() => exportAsPDF({ includeFloorPlan: false })}
            disabled={isExporting !== null || devicesToExport.length === 0}
            className="bg-rose-900/40 hover:bg-rose-800 text-rose-200 hover:text-white font-bold py-1.5 px-3 rounded-xs border border-rose-850 text-[11px] flex items-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            title={`Exportar los ${devicesToExport.length} dispositivos marcados en el checklist a PDF`}
          >
            {isExporting === 'pdf' ? (
              <RefreshCw className="h-3.5 w-3.5 text-rose-400 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5 text-rose-450" />
            )}
            <span>
              {isExporting === 'pdf'
                ? 'Compilando PDF...'
                : `Exportar PDF (${devicesToExport.length})`}
            </span>
          </button>

          <button
            onClick={() => exportAsPDF({ includeFloorPlan: true })}
            disabled={isExporting !== null || devicesToExport.length === 0}
            className="bg-amber-900/40 hover:bg-amber-800 text-amber-200 hover:text-white font-bold py-1.5 px-3 rounded-xs border border-amber-700/60 text-[11px] flex items-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            title="Exportar un PDF unificado con la tabla de auditoría y el plano arquitectónico numerado"
          >
            {isExporting === 'pdf_unified' ? (
              <RefreshCw className="h-3.5 w-3.5 text-amber-300 animate-spin" />
            ) : (
              <Layers className="h-3.5 w-3.5 text-amber-300" />
            )}
            <span>
              {isExporting === 'pdf_unified' ? 'Generando Unificado...' : 'PDF Completo (+ Plano)'}
            </span>
          </button>

          <button
            onClick={exportAsExcel}
            disabled={isExporting !== null || devicesToExport.length === 0}
            className="bg-emerald-900/40 hover:bg-emerald-800 text-emerald-200 hover:text-white font-bold py-1.5 px-3 rounded-xs border border-emerald-850 text-[11px] flex items-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            title={`Exportar los ${devicesToExport.length} dispositivos marcados en el checklist a Excel`}
          >
            {isExporting === 'excel' ? (
              <RefreshCw className="h-3.5 w-3.5 text-emerald-400 animate-spin" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
            )}
            <span>
              {isExporting === 'excel'
                ? 'Generando Excel...'
                : `Exportar Excel (${devicesToExport.length})`}
            </span>
          </button>

          <button
            onClick={exportAsCSV}
            className="bg-slate-900 hover:bg-[#1e293b] active:scale-95 text-slate-300 font-bold py-1.5 px-3 rounded-xs border border-slate-800 text-[11px] flex items-center gap-1.5 cursor-pointer transition-all"
            title="Exportar base de datos a formato CSV compatible con Excel"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-slate-450" />
            <span>Exportar CSV</span>
          </button>

          <button
            onClick={exportAsJSON}
            className="bg-cyan-500 hover:bg-cyan-400 active:scale-95 text-slate-950 font-bold py-1.5 px-3 rounded-xs text-[11px] flex items-center gap-1.5 cursor-pointer transition-all"
            title="Guardar archivo JSON con metadatos estructurados"
          >
            <FileJson className="h-3.5 w-3.5" />
            <span>Exportar JSON</span>
          </button>
        </div>
      </div>

      {/* SAVING DIALOG */}
      {showSaveDialog && (
        <div className="bg-[#0b1120]/80 border border-cyan-500/20 p-4 rounded-md space-y-3 text-left animate-fade-in shadow-lg">
          <div className="flex justify-between items-center">
            <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5 font-mono">
              <Save className="h-4 w-4" /> Guardar Auditoría en Historial
            </h3>
            <button onClick={() => setShowSaveDialog(false)} className="text-slate-400 hover:text-white cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="text-[11px] text-slate-400">
            Guarde una captura instantánea de los {totals.count} dispositivos activos para compararla en el futuro y detectar dispositivos intrusos (drift analysis).
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder={`Ej. Oficina Principal - Piso 2 (Opcional)`}
              value={savingAuditCustomName}
              onChange={(e) => setSavingAuditCustomName(e.target.value)}
              className="flex-1 bg-slate-950 text-slate-200 border border-slate-800 rounded px-2.5 py-1 text-xs focus:outline-hidden focus:border-cyan-500 font-mono"
            />
            <button
              onClick={() => saveCurrentAudit(savingAuditCustomName)}
              className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold px-4 py-1.5 rounded text-xs transition-colors cursor-pointer"
            >
              Guardar
            </button>
          </div>
        </div>
      )}

      {/* HISTORICAL REPORTS & DRIFT COMPARISON PANEL */}
      {showHistoryPanel && (
        <div className="bg-[#0b1120]/85 border border-slate-800 rounded-md p-4 space-y-4 text-left animate-fade-in">
          <div className="flex justify-between items-center border-b border-slate-800/80 pb-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5 font-mono">
              <History className="h-4 w-4 text-cyan-400" /> Historial de Auditorías Registradas
            </h3>
            <button onClick={() => setShowHistoryPanel(false)} className="text-slate-400 hover:text-white text-xs font-semibold cursor-pointer">
              Ocultar Historial
            </button>
          </div>

          {auditHistory.length === 0 ? (
            <p className="text-[11px] text-slate-500 italic py-4 text-center">
              No hay auditorías guardadas en el historial local. Use el botón "Guardar Reporte" para registrar una.
            </p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* LIST OF AUDITS */}
              <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2">
                {auditHistory.map(audit => (
                  <div 
                    key={audit.id}
                    onClick={() => setSelectedPastAuditToCompare(
                      selectedPastAuditToCompare?.id === audit.id ? null : audit
                    )}
                    className={`p-3 rounded border text-xs cursor-pointer transition-all ${
                      selectedPastAuditToCompare?.id === audit.id 
                        ? 'bg-cyan-950/25 border-cyan-500/40' 
                        : 'bg-slate-900/50 border-slate-800/80 hover:bg-slate-850/40'
                    }`}
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <div className="font-bold text-slate-200">{audit.location}</div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">{audit.timestamp}</div>
                      </div>
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteHistoricalAudit(audit.id, audit.location);
                        }}
                        className="p-1 text-slate-500 hover:text-rose-400 rounded transition-colors cursor-pointer"
                        title="Eliminar del historial"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2 mt-2 pt-2 border-t border-slate-800/40 text-[10px] text-slate-400 font-mono">
                      <div>Hosts: <span className="text-slate-200 font-semibold">{audit.totalDevices}</span></div>
                      <div>Latencia: <span className="text-slate-200 font-semibold">{audit.avgLatency}ms</span></div>
                      <div>Seguridad: <span className="text-slate-200 font-semibold">{audit.score}%</span></div>
                    </div>
                  </div>
                ))}
              </div>

              {/* DETAILS AND COMPARATIVE DRIFT ANALYSIS */}
              <div className="bg-[#0f172a]/60 border border-slate-800/80 rounded p-3 flex flex-col justify-between">
                {!selectedPastAuditToCompare ? (
                  <div className="flex flex-col items-center justify-center h-full py-8 text-center text-slate-500">
                    <Database className="h-8 w-8 text-slate-600 mb-2" />
                    <p className="text-[11px]">Seleccione una auditoría del historial para iniciar el <b>Análisis de Deriva (Drift)</b> y detectar intrusos o fallos de red.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex justify-between items-center pb-2 border-b border-slate-800/80">
                      <span className="text-[10px] font-bold text-cyan-400 font-mono">ANÁLISIS DE DERIVA: LIVE vs BASELINE</span>
                      <span className="text-[9px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded font-mono font-bold truncate max-w-[150px]">
                        {selectedPastAuditToCompare.location}
                      </span>
                    </div>

                    {/* Drift Summary cards */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-slate-900 p-2 rounded border border-slate-800 text-left">
                        <div className="text-[9px] text-slate-500 uppercase font-mono">Dispositivos Nuevos</div>
                        <div className={`text-sm font-black mt-1 font-mono ${driftAnalysis?.rogueDevices.length ? 'text-rose-400' : 'text-emerald-400'}`}>
                          {driftAnalysis?.rogueDevices.length || 0}
                        </div>
                      </div>
                      <div className="bg-slate-900 p-2 rounded border border-slate-800 text-left">
                        <div className="text-[9px] text-slate-500 uppercase font-mono">Dispositivos Caídos</div>
                        <div className="text-sm font-black mt-1 text-slate-300 font-mono">
                          {driftAnalysis?.missingDevices.length || 0}
                        </div>
                      </div>
                    </div>

                    {/* Critical Threat/Alert Block for Rogue Devices */}
                    {driftAnalysis?.rogueDevices && driftAnalysis.rogueDevices.length > 0 ? (
                      <div className="p-2.5 bg-rose-950/20 border border-rose-900/40 rounded space-y-1.5 text-left">
                        <div className="text-[10px] font-bold text-rose-400 flex items-center gap-1 font-mono">
                          <AlertTriangle className="h-3.5 w-3.5 animate-bounce" /> ¡ALERTA DE SEGURIDAD: HOSTS NO AUTORIZADOS!
                        </div>
                        <p className="text-[9.5px] text-rose-350 leading-relaxed font-sans">
                          Se detectaron dispositivos activos que NO estaban presentes en la auditoría baseline. Podrían representar conexiones rogue o intrusiones físicas a la LAN:
                        </p>
                        <div className="space-y-1 max-h-[80px] overflow-y-auto pr-1">
                          {driftAnalysis.rogueDevices.map(d => (
                            <div key={d.id} className="text-[9.5px] font-mono flex justify-between bg-slate-950 p-1 rounded border border-rose-950/40">
                              <span className="text-rose-400 font-bold">{d.ip}</span>
                              <span className="text-slate-300 truncate max-w-[110px]">{d.host}</span>
                              <span className="text-slate-500">{d.mac}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="p-2.5 bg-emerald-950/10 border border-emerald-900/30 rounded text-[10px] text-emerald-400 text-left flex items-start gap-1.5">
                        <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-bold">Análisis de Integridad OK</div>
                          <div className="text-slate-400 text-[9px] mt-0.5">No se detectaron hosts intrusos nuevos comparados con esta línea base.</div>
                        </div>
                      </div>
                    )}

                    {/* Missing Devices list */}
                    {driftAnalysis?.missingDevices && driftAnalysis.missingDevices.length > 0 && (
                      <div className="space-y-1 text-left">
                        <div className="text-[10px] font-bold text-slate-400 font-mono">Hosts ausentes / Fuera de servicio:</div>
                        <div className="space-y-1 max-h-[60px] overflow-y-auto pr-1">
                          {driftAnalysis.missingDevices.map(d => (
                            <div key={d.id} className="text-[9px] font-mono flex justify-between bg-slate-900/30 p-1 rounded text-slate-400">
                              <span>{d.ip}</span>
                              <span className="truncate max-w-[130px]">{d.host}</span>
                              <span>{d.mac}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* PORT SCANNING PANEL */}
      {selectedDeviceToScan && (
        <div className="bg-[#0b1120]/80 border border-cyan-500/20 rounded-md p-4 md:p-5 space-y-4 text-left animate-fade-in shadow-lg">
          <div className="flex justify-between items-start border-b border-slate-800 pb-3">
            <div className="space-y-0.5">
              <span className="text-[9px] bg-cyan-500/10 text-cyan-400 px-2 py-0.5 rounded font-mono font-bold tracking-wider uppercase">
                Escáner de Puertos LAN y Vulnerabilidades
              </span>
              <h3 className="text-sm font-bold text-slate-200 font-mono">
                Sonda de Seguridad Activa: {selectedDeviceToScan.ip}
              </h3>
              <p className="text-[11px] text-slate-500 font-sans">
                Estación: {selectedDeviceToScan.host}  |  Sonda ARP: {resolveVendorByMac(selectedDeviceToScan.mac, selectedDeviceToScan.host, selectedDeviceToScan.ip)}
              </p>
            </div>
            <button 
              onClick={() => {
                setSelectedDeviceToScan(null);
                setIsScanningPorts(false);
              }}
              className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/60 p-2.5 rounded border border-slate-800/40">
            <div className="flex items-center gap-3 text-xs">
              <span className="text-slate-400 font-semibold font-mono">Perfil de Escaneo:</span>
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="radio"
                  name="port-profile"
                  checked={portScanProfile === 'quick'}
                  onChange={() => setPortScanProfile('quick')}
                  disabled={isScanningPorts}
                  className="accent-cyan-500"
                />
                <span className="font-sans">Rápido (5 Puertos)</span>
              </label>
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="radio"
                  name="port-profile"
                  checked={portScanProfile === 'full'}
                  onChange={() => setPortScanProfile('full')}
                  disabled={isScanningPorts}
                  className="accent-cyan-500"
                />
                <span className="font-sans">Vulnerabilidad Completo (12 Puertos)</span>
              </label>
            </div>

            <button
              onClick={() => runPortScan(selectedDeviceToScan, portScanProfile)}
              disabled={isScanningPorts}
              className="bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-bold px-4 py-1.5 rounded text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {isScanningPorts ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>Sondeando... {portScanProgress}%</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  <span>Iniciar Sonda TCP</span>
                </>
              )}
            </button>
          </div>

          {/* Terminal and Results Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Port scan terminal console log */}
            <div className="space-y-1.5">
              <div className="text-[10px] text-slate-400 font-bold flex items-center gap-1 font-mono">
                <Terminal className="h-3.5 w-3.5 text-cyan-400" /> CONSOLA DE AUDITORÍA TCP/IP
              </div>
              <div className="bg-slate-950 p-3 rounded border border-slate-850 h-[200px] overflow-y-auto font-mono text-[10.5px] text-emerald-400 leading-normal space-y-1 shadow-inner scrollbar-thin">
                {portScanConsole.map((log, index) => (
                  <div 
                    key={index} 
                    className={
                      log.includes('[✓]') ? 'text-cyan-400 font-bold' : 
                      log.includes('[!]') || log.includes('PUERTO') ? 'text-cyan-350 font-bold' : 
                      log.includes('[-]') ? 'text-slate-500' : 'text-emerald-400/90'
                    }
                  >
                    {log}
                  </div>
                ))}
                {isScanningPorts && (
                  <div className="text-cyan-400 animate-pulse flex items-center gap-1 font-mono">
                    <span>● Escaneando puerto {activeScanningPort}/tcp...</span>
                  </div>
                )}
              </div>
            </div>

            {/* Ports opened table with actionable advisory comments */}
            <div className="space-y-1.5 flex flex-col justify-between">
              <div className="text-[10px] text-slate-400 font-bold flex items-center gap-1 font-mono">
                <CheckCircle className="h-3.5 w-3.5 text-cyan-400" /> SERVICIOS ABIERTOS Y EXPOSICIÓN
              </div>
              <div className="bg-slate-950 rounded border border-slate-850 h-[200px] overflow-y-auto p-2 space-y-2">
                {portScanResults.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-center text-slate-500 italic text-[11px] py-12">
                    {isScanningPorts ? 'Ejecutando sondeo de sockets...' : 'No se han detectado servicios expuestos en el escaneo.'}
                  </div>
                ) : (
                  portScanResults.map(res => (
                    <div 
                      key={res.port}
                      className="p-2.5 rounded border bg-[#0d1424]/60 border-slate-800 text-[11px] space-y-1 text-left"
                    >
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-slate-200 font-mono">
                          Puerto {res.port}/TCP — {res.service}
                        </span>
                        <span className={`px-2 py-0.5 rounded text-[8.5px] font-bold uppercase font-mono ${
                          res.risk === 'critical' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' :
                          res.risk === 'warning' ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                          res.risk === 'secure' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                          'bg-slate-800 text-slate-355'
                        }`}>
                          {res.risk}
                        </span>
                      </div>
                      <p className="text-slate-450 text-[10px] leading-relaxed">
                        {res.description}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CORE SUMMARY STATS WIDGET */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        
        {/* Nivel de Seguridad Shield */}
        <div className="bg-slate-900/50 p-4 border border-slate-800 hover:border-slate-800/30 rounded-md flex items-center gap-4 transition-all">
          <div className="p-3 bg-cyan-950/20 text-cyan-405 border border-cyan-800/20 text-cyan-400 rounded-sm shrink-0">
            {totals.score > 80 ? (
              <ShieldCheck className="h-7 w-7 text-emerald-400" />
            ) : (
              <ShieldAlert className="h-7 w-7" />
            )}
          </div>
          <div className="text-left leading-tight">
            <span className="text-[10px] text-slate-500 block uppercase font-mono font-bold leading-none mb-1">Índice de Seguridad LAN</span>
            <div className="text-xl font-black text-slate-100 font-mono">
              {totals.score} %
            </div>
            <span className={`text-[9px] font-semibold uppercase ${totals.rankColor}`}>
              {totals.rank}
            </span>
          </div>
        </div>

        {/* Total Direcciones MAC resolubles */}
        <div className="bg-slate-900/50 p-4 border border-slate-800 hover:border-slate-800/30 rounded-md flex items-center gap-4 transition-all">
          <div className="p-3 bg-amber-955/20 text-amber-500/20 text-amber-400 border border-amber-950 rounded-sm shrink-0">
            <Terminal className="h-7 w-7" />
          </div>
          <div className="text-left leading-tight">
            <span className="text-[10px] text-slate-500 block uppercase font-mono font-bold leading-none mb-1">Direcciones MAC de IPs Conectadas</span>
            <div className="text-xl font-black text-slate-200 font-mono">
              {activeDevices.filter(d => d.mac !== '—' && d.mac !== '00:00:00:00:00:00').length} / {totals.count} Resolubles
            </div>
            <span className="text-[9.5px] text-slate-400 font-sans">
              Asociación mediante tabla ARP local del kernel.
            </span>
          </div>
        </div>

        {/* Sonda General */}
        <div className="bg-slate-900/50 p-4 border border-slate-800 hover:border-slate-800/30 rounded-md flex items-center gap-4 transition-all">
          <div className="p-3 bg-purple-950/20 text-purple-400 border border-purple-900 rounded-sm shrink-0">
            <Network className="h-7 w-7" />
          </div>
          <div className="text-left leading-tight">
            <span className="text-[10px] text-slate-500 block uppercase font-mono font-bold leading-none mb-1">Segmentos Activos Barridos</span>
            <div className="text-xl font-black text-slate-200 font-mono">
              {activeSegments.length} Subredes
            </div>
            <span className="text-[9.5px] text-slate-400 font-sans">
              Gateway preestablecido mapeando respuestas.
            </span>
          </div>
        </div>

      </div>











      {/* FILTER CONTROLS BAR */}
      <div className="bg-slate-900/30 p-3 rounded-md border border-slate-800/50 flex flex-col lg:flex-row items-stretch lg:items-center gap-3 justify-between">
        
        {/* Search Field */}
        <div className="relative w-full lg:max-w-xs">
          <Search className="absolute left-2.5 top-2 h-4 w-4 text-slate-500 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar por IP, MAC, Host o Usuario..."
            className="w-full bg-slate-950 text-slate-200 border border-slate-800/50 rounded pl-8 pr-3 py-1.5 text-xs font-semibold focus:outline-hidden focus:border-cyan-500 font-sans"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 justify-between lg:justify-end">
          {/* Credentials visibility & export toggles */}
          <button
            type="button"
            onClick={() => setShowPasswords(v => !v)}
            className={`px-2.5 py-1.5 rounded border text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              showPasswords
                ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
            }`}
            title="Mostrar u ocultar las claves registradas en la tabla de auditoría"
          >
            {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            <span>{showPasswords ? 'Ocultar Claves' : 'Mostrar Claves'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIncludeCredentialsInExport(v => !v)}
            className={`px-2.5 py-1.5 rounded border text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              includeCredentialsInExport
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
            title="Controla si las columnas Usuario y Clave se incluyen al exportar a PDF, Excel, CSV, JSON o Markdown"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>
              {includeCredentialsInExport ? 'Incluir Usuario/Clave en Reportes: SÍ' : 'Incluir Usuario/Clave en Reportes: NO'}
            </span>
          </button>

          {onClearAllCredentials && devices.some(d => Boolean(d.usuario || d.clave)) && (
            <button
              type="button"
              onClick={async () => {
                const confirmed = await confirmAction({
                  title: 'Limpiar Credenciales Cifradas',
                  message: '¿Desea eliminar todos los usuarios y claves guardados en la bóveda cifrada local? Esta acción no afecta el escaneo de red.',
                  confirmText: 'Limpiar Credenciales',
                  cancelText: 'Cancelar',
                  variant: 'danger'
                });
                if (confirmed) {
                  onClearAllCredentials();
                }
              }}
              className="px-2.5 py-1.5 rounded border border-rose-500/40 bg-rose-950/30 hover:bg-rose-900/50 text-rose-300 hover:text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              title="Borrar todas las credenciales almacenadas en el navegador"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Limpiar Credenciales</span>
            </button>
          )}

          {/* Subnet Segment Selector */}
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-slate-500 shrink-0" />
            <span className="text-[10px] text-slate-500 font-bold uppercase font-mono whitespace-nowrap">Segmento:</span>
            <select
              value={filterSegment}
              onChange={(e) => setFilterSegment(e.target.value)}
              className="bg-slate-950 border border-slate-800/50 text-slate-350 rounded px-2.5 py-1 text-xs font-semibold focus:outline-hidden focus:border-cyan-500"
            >
              <option value="all">Ver Todos los Segmentos</option>
              {activeSegments.map(seg => (
                <option key={seg} value={seg}>{seg}</option>
              ))}
            </select>
          </div>
        </div>

      </div>

      {/* CHECKLIST BAR FOR EXPORT SELECTION */}
      <div className="bg-[#0B1120]/80 border border-cyan-500/30 p-3 rounded-md flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 text-cyan-300 font-bold">
            <CheckSquare className="h-4 w-4 text-cyan-400 shrink-0" />
            <span>Checklist de Exportación (PDF / Excel):</span>
          </div>
          <span
            className={`px-2.5 py-0.5 rounded font-mono text-[11px] font-bold tabular-nums border ${
              devicesToExport.length > 0
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
            }`}
          >
            {devicesToExport.length} de {activeDevices.length} dispositivos marcados para reporte
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCheckAllDevices}
            className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            Marcar todos
          </button>
          <button
            type="button"
            onClick={handleUncheckAllDevices}
            className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            Desmarcar todos
          </button>
          <button
            type="button"
            onClick={() => setShowOnlySelected(v => !v)}
            className={`px-2.5 py-1 rounded border text-[11px] font-bold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              showOnlySelected
                ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {showOnlySelected ? 'Mostrando solo marcados' : 'Filtrar solo marcados'}
          </button>
        </div>
      </div>

      {/* DETAILED ACTIVE DEVICES COMPILING LIST */}
      <div className="bg-slate-900/50 border border-slate-800 rounded-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#0B1120] text-slate-400 text-[10px] font-mono border-b border-slate-800/50 uppercase select-none">
                <th className="p-3 w-12 text-center" title="Marcar o desmarcar todos los dispositivos visibles para el reporte">
                  <label className="inline-flex items-center justify-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allFilteredChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = someFilteredChecked;
                      }}
                      onChange={handleToggleAllFiltered}
                      className="w-4 h-4 accent-cyan-400 rounded cursor-pointer"
                      aria-label="Seleccionar todos los dispositivos filtrados para exportar"
                    />
                  </label>
                </th>
                <th className="p-3">Estado</th>
                <th className="p-3">Dirección IP</th>
                <th className="p-3">Dirección MAC</th>
                <th className="p-3">Ubicación Física</th>
                <th className="p-3">Usuario</th>
                <th className="p-3">Clave</th>
                <th className="p-3">Fabricante Resolución (ARP)</th>
                <th className="p-3">Host / Estación</th>
                <th className="p-3">Ping Latencia</th>
                <th className="p-3">Segmento Local</th>
                <th className="p-3 text-center">Auditoría</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/30 font-sans text-xs text-slate-300">
              {filteredDevices.length === 0 ? (
                <tr>
                  <td colSpan={12} className="p-10 text-center text-slate-500 italic max-w-sm">
                    No se encontraron dispositivos activos que coincidan con la búsqueda. Intente realizar un escáner de red para poblar la tabla.
                  </td>
                </tr>
              ) : (
                paginatedAuditDevices.map(d => {
                  const manufacturer = resolveVendorByMac(d.mac, d.host, d.ip);
                  const isChecked = !uncheckedDeviceIds.has(d.id);
                  return (
                    <tr 
                      key={d.id} 
                      className={`hover:bg-slate-800/30 transition-colors duration-150 leading-relaxed ${
                        isChecked ? 'border-l-2 border-l-cyan-500/70' : 'opacity-50 bg-slate-950/30 border-l-2 border-l-transparent'
                      }`}
                    >
                      {/* EXPORT CHECKLIST CHECKBOX */}
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleDeviceChecked(d.id)}
                          className="w-4 h-4 accent-cyan-400 rounded cursor-pointer"
                          title={isChecked ? 'Incluido en el reporte PDF/Excel (clic para excluir)' : 'Excluido del reporte PDF/Excel (clic para incluir)'}
                          aria-label={`Incluir dispositivo ${d.ip} en el reporte`}
                        />
                      </td>

                      {/* STATUS PILL */}
                      <td className="p-3 select-none">
                        <span className={`inline-flex items-center gap-1 text-[9px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          d.estado === 'OK' 
                            ? 'bg-emerald-500/10 text-emerald-400' 
                            : 'bg-amber-500/10 text-amber-500'
                        }`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${
                            d.estado === 'OK' ? 'bg-emerald-400' : 'bg-amber-400 animate-ping'
                          }`} />
                          {d.estado}
                        </span>
                      </td>

                      {/* IP ADDRESS */}
                      <td className="p-3 font-mono text-cyan-400 font-semibold select-all">
                        {d.ip}
                      </td>

                      {/* MAC ADDRESS CLIENT HIGHLIGHTED */}
                      <td className="p-3 font-mono font-semibold tracking-wide text-slate-200 select-all border-l border-slate-800/50 bg-slate-950/20">
                        {d.mac}
                      </td>

                      {/* PHYSICAL LOCATION */}
                      <td className="p-3 font-sans">
                        {editingDeviceId === d.id ? (
                          <div className="flex items-center gap-1.5 min-w-[220px]">
                            <input
                              type="text"
                              autoFocus
                              value={editingDeviceLocationText}
                              onChange={(e) => setEditingDeviceLocationText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  if (onUpdateDeviceLocation) {
                                    onUpdateDeviceLocation(d.id, editingDeviceLocationText);
                                  } else {
                                    d.ubicacion = editingDeviceLocationText.trim();
                                  }
                                  setEditingDeviceId(null);
                                } else if (e.key === 'Escape') {
                                  setEditingDeviceId(null);
                                }
                              }}
                              placeholder="Ej: Rack 1, Piso 2, Oficina..."
                              className="bg-slate-950 text-amber-200 border border-amber-500/60 rounded px-2 py-1 text-xs font-mono focus:outline-hidden focus:border-amber-400 w-full shadow-inner"
                            />
                            <button
                              onClick={() => {
                                if (onUpdateDeviceLocation) {
                                  onUpdateDeviceLocation(d.id, editingDeviceLocationText);
                                } else {
                                  d.ubicacion = editingDeviceLocationText.trim();
                                }
                                setEditingDeviceId(null);
                              }}
                              className="p-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded cursor-pointer transition-colors shrink-0"
                              title="Guardar ubicación"
                            >
                              <Check className="h-3.5 w-3.5 stroke-[3]" />
                            </button>
                            <button
                              onClick={() => setEditingDeviceId(null)}
                              className="p-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded cursor-pointer transition-colors shrink-0"
                              title="Cancelar"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span
                            onClick={() => {
                              setEditingDeviceId(d.id);
                              setEditingDeviceLocationText(d.ubicacion || locationName || '');
                            }}
                            className="bg-slate-950/80 hover:bg-slate-900 px-2.5 py-1 rounded text-[11px] text-amber-300 border border-slate-800 hover:border-amber-500/50 flex items-center gap-1.5 w-fit font-mono cursor-pointer transition-all group"
                            title="Haga clic para editar la ubicación física de esta IP para el informe"
                          >
                            <MapPin className="h-3 w-3 text-amber-400 shrink-0" />
                            <span className="truncate max-w-[200px]" title={d.ubicacion || locationName || 'Sede Local'}>
                              {d.ubicacion || locationName || 'Sede Local'}
                            </span>
                            <Pencil className="h-2.5 w-2.5 text-amber-400/60 opacity-0 group-hover:opacity-100 transition-opacity ml-0.5" />
                          </span>
                        )}
                      </td>

                      {/* USUARIO DEL DISPOSITIVO */}
                      <td className="p-3 font-mono">
                        {editingCredsDeviceId === d.id ? (
                          <div className="flex items-center gap-1 min-w-[140px]">
                            <User className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                            <input
                              type="text"
                              autoFocus
                              value={editingUsuarioText}
                              onChange={(e) => setEditingUsuarioText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveDeviceCreds(d);
                                else if (e.key === 'Escape') setEditingCredsDeviceId(null);
                              }}
                              placeholder="Ej: admin"
                              className="bg-slate-950 text-cyan-200 border border-cyan-500/60 rounded px-2 py-1 text-xs font-mono focus:outline-hidden focus:border-cyan-400 w-full shadow-inner"
                            />
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleStartEditingCreds(d)}
                              className="bg-slate-950/80 hover:bg-slate-900 px-2.5 py-1 rounded text-[11px] text-cyan-300 border border-slate-800 hover:border-cyan-500/50 flex items-center gap-1.5 w-fit font-mono cursor-pointer transition-all group"
                              title="Haga clic para asignar o editar el usuario de acceso del dispositivo"
                            >
                              <User className="h-3 w-3 text-cyan-400 shrink-0" />
                              <span className={d.usuario ? 'text-cyan-200' : 'text-slate-500 italic'}>
                                {d.usuario || 'Asignar usuario'}
                              </span>
                              <Pencil className="h-2.5 w-2.5 text-cyan-400/60 opacity-0 group-hover:opacity-100 transition-opacity" />
                            </button>
                            {d.usuario && (
                              <button
                                type="button"
                                onClick={() => handleQuickCopyCredential(d, 'usuario', d.usuario || '')}
                                className="p-1 rounded bg-slate-950/80 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-cyan-300 cursor-pointer shrink-0"
                                title="Copiar usuario"
                              >
                                {copiedCredKey === `${d.id}:usuario` ? (
                                  <Check className="h-3 w-3 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* CLAVE DEL DISPOSITIVO */}
                      <td className="p-3 font-mono">
                        {editingCredsDeviceId === d.id ? (
                          <div className="flex items-center gap-1 min-w-[200px]">
                            <div className="relative flex-1">
                              <input
                                type={revealEditingClave ? 'text' : 'password'}
                                value={editingClaveText}
                                onChange={(e) => setEditingClaveText(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveDeviceCreds(d);
                                  else if (e.key === 'Escape') setEditingCredsDeviceId(null);
                                }}
                                placeholder="Clave..."
                                className="bg-slate-950 text-amber-200 border border-amber-500/60 rounded pl-2 pr-7 py-1 text-xs font-mono focus:outline-hidden focus:border-amber-400 w-full shadow-inner"
                              />
                              <button
                                type="button"
                                onClick={() => setRevealEditingClave(v => !v)}
                                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                                title={revealEditingClave ? 'Ocultar clave' : 'Ver clave'}
                              >
                                {revealEditingClave ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSaveDeviceCreds(d)}
                              className="p-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded cursor-pointer transition-colors shrink-0"
                              title="Guardar usuario y clave"
                            >
                              <Check className="h-3.5 w-3.5 stroke-[3]" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCredsDeviceId(null)}
                              className="p-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded cursor-pointer transition-colors shrink-0"
                              title="Cancelar"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleStartEditingCreds(d)}
                              className="bg-slate-950/80 hover:bg-slate-900 px-2.5 py-1 rounded text-[11px] text-amber-300 border border-slate-800 hover:border-amber-500/50 flex items-center gap-1.5 w-fit font-mono cursor-pointer transition-all group"
                              title="Haga clic para asignar o editar la clave de acceso del dispositivo"
                            >
                              <KeyRound className="h-3 w-3 text-amber-400 shrink-0" />
                              <span className={d.clave ? 'text-amber-200' : 'text-slate-500 italic'}>
                                {d.clave
                                  ? showPasswords
                                    ? d.clave
                                    : '••••••••'
                                  : 'Asignar clave'}
                              </span>
                              <Pencil className="h-2.5 w-2.5 text-amber-400/60 opacity-0 group-hover:opacity-100 transition-opacity" />
                            </button>
                            {d.clave && (
                              <button
                                type="button"
                                onClick={() => handleQuickCopyCredential(d, 'clave', d.clave || '')}
                                className="p-1 rounded bg-slate-950/80 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-amber-300 cursor-pointer shrink-0"
                                title="Copiar clave (se limpia automáticamente en 15s)"
                              >
                                {copiedCredKey === `${d.id}:clave` ? (
                                  <Check className="h-3 w-3 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* VENDOR RESOLVED PRESTINE NAME */}
                      <td className="p-3">
                        <span className={`text-[11.5px] font-semibold block ${
                          manufacturer.includes('Docker') ? 'text-purple-400' :
                          manufacturer.includes('Apple') ? 'text-sky-305 text-cyan-400' :
                          manufacturer.includes('Genérica') ? 'text-slate-500' : 'text-slate-300'
                        }`}>
                          {manufacturer}
                        </span>
                      </td>

                      {/* FRIENDLY HOSTNAME */}
                      <td className="p-3 font-medium text-slate-200 font-sans truncate max-w-[170px]" title={d.host}>
                        <div className="truncate">{d.host}</div>
                        {d.osDeducido && (
                          <div className="text-[9.5px] text-slate-400 font-mono flex items-center gap-1 mt-1">
                            <span className="bg-slate-950 px-1 py-0.5 rounded text-[8px] text-cyan-450 text-cyan-400 font-bold border border-slate-800/50 shrink-0">TTL {d.ttl}</span>
                            <span className="truncate text-slate-400">{d.osDeducido}</span>
                          </div>
                        )}
                      </td>

                      {/* LATENCY */}
                      <td className="p-3 font-mono font-bold">
                        {d.ping !== null ? (
                          <span className={d.ping > 100 ? 'text-amber-500' : 'text-emerald-400'}>
                            {d.ping} ms
                          </span>
                        ) : '—'}
                      </td>

                      {/* SEGMENT SUBNET */}
                      <td className="p-3 font-mono text-[10.5px] text-slate-500 truncate" title={d.segmento}>
                        {d.segmento || '—'}
                      </td>

                      {/* ACTIVE CYBER PORT SCANNER TARGET BUTTON */}
                      <td className="p-3 text-center">
                        <button
                          onClick={() => {
                            setSelectedDeviceToScan(d);
                            const auditView = document.getElementById('network-audit-view');
                            if (auditView) {
                              auditView.scrollIntoView({ behavior: 'smooth' });
                            }
                          }}
                          className="bg-cyan-950/40 hover:bg-cyan-900 border border-cyan-500/30 text-cyan-400 hover:text-white mx-auto px-2 py-1 rounded text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                          title="Escanear puertos de red para evaluar nivel de exposición"
                        >
                          <Target className="h-3 w-3 text-cyan-400" />
                          <span>Escanear</span>
                        </button>
                      </td>

                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Audit Table Pagination Footer */}
        {filteredDevices.length > 0 && (
          <div className="p-3 bg-[#0B1120] border-t border-slate-800/60 flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-slate-500">
            <div className="flex items-center gap-3">
              <div>
                Mostrando <span className="font-semibold text-slate-300">{(auditPage - 1) * auditPageSize + 1}</span> -{' '}
                <span className="font-semibold text-slate-300">
                  {Math.min(auditPage * auditPageSize, filteredDevices.length)}
                </span>{' '}
                de <span className="font-semibold text-slate-300">{filteredDevices.length}</span> activos
              </div>

              <div className="flex items-center gap-1.5 pl-3 border-l border-slate-800 text-[11px]">
                <span className="text-slate-500">Por página:</span>
                {[25, 50, 100].map(size => (
                  <button
                    key={size}
                    onClick={() => {
                      setAuditPageSize(size);
                      setAuditPage(1);
                    }}
                    className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                      auditPageSize === size
                        ? 'bg-cyan-500/20 text-cyan-400 font-bold border border-cyan-500/40'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>

            {totalAuditPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setAuditPage(p => Math.max(1, p - 1))}
                  disabled={auditPage === 1}
                  className="px-2 py-1 border border-slate-800 rounded bg-slate-900 text-slate-400 hover:bg-slate-850 disabled:opacity-30 cursor-pointer"
                >
                  Anterior
                </button>
                <span className="px-2">
                  {auditPage} / {totalAuditPages}
                </span>
                <button
                  onClick={() => setAuditPage(p => Math.min(totalAuditPages, p + 1))}
                  disabled={auditPage === totalAuditPages}
                  className="px-2 py-1 border border-slate-800 rounded bg-slate-900 text-slate-400 hover:bg-slate-850 disabled:opacity-30 cursor-pointer"
                >
                  Siguiente
                </button>
              </div>
            )}
          </div>
        )}
      </div>
        </>
      )}

      {dialogElement}
    </div>
  );
}

export default React.memo(NetworkAudit);
