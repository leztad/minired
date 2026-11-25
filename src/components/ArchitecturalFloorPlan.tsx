import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Device,
  FloorPlanConvention,
  FloorPlanData,
  FloorPlanMarker,
  FloorPlanSymbol
} from '../types';
import {
  Upload,
  MapPin,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  Download,
  FileText,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Eye,
  EyeOff,
  Search,
  Router,
  Network,
  Wifi,
  Video,
  Server,
  Monitor,
  Printer,
  ShieldAlert,
  Circle,
  Square,
  Triangle,
  Layers,
  Image as ImageIcon,
  Move,
  CheckCircle2,
  BookOpen
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { asyncGetItem, asyncSetItem } from '../utils/storageUtils';

interface ArchitecturalFloorPlanProps {
  devices: Device[];
  locationName: string;
  onAddLog: (msg: string, type: 'info' | 'success' | 'warning' | 'error') => void;
  onUpdateDeviceLocation?: (deviceId: string, newLocation: string) => void;
}

const STORAGE_KEY_FLOOR_PLANS = 'redmonitor_architectural_floor_plans_v1';

const DEFAULT_CONVENTIONS: FloorPlanConvention[] = [
  {
    id: 'conv-router',
    symbol: 'router',
    color: '#06b6d4',
    label: 'Router / Firewall Principal',
    description: 'Equipo de enrutamiento perimetral o puerta de enlace principal con salida WAN.'
  },
  {
    id: 'conv-switch',
    symbol: 'switch',
    color: '#6366f1',
    label: 'Switch de Red / PoE',
    description: 'Conmutador de distribución o acceso cableado Ethernet / alimentación PoE.'
  },
  {
    id: 'conv-wifi',
    symbol: 'wifi',
    color: '#10b981',
    label: 'Access Point (Wi-Fi)',
    description: 'Punto de acceso inalámbrico instalado en techo o pared para cobertura Wi-Fi.'
  },
  {
    id: 'conv-camera',
    symbol: 'camera',
    color: '#f59e0b',
    label: 'Cámara CCTV / NVR',
    description: 'Cámara de videovigilancia IP o grabador NVR de seguridad física.'
  },
  {
    id: 'conv-server',
    symbol: 'server',
    color: '#8b5cf6',
    label: 'Rack / Servidor Local',
    description: 'Gabinete de telecomunicaciones, servidor físico o almacenamiento NAS.'
  },
  {
    id: 'conv-pc',
    symbol: 'pc',
    color: '#3b82f6',
    label: 'Estación de Trabajo / PC',
    description: 'Computador de escritorio, portátil o terminal operativo conectado a punto de red.'
  },
  {
    id: 'conv-alert',
    symbol: 'shield',
    color: '#ef4444',
    label: 'Punto Crítico / Incidencia',
    description: 'Equipo fuera de línea, alerta de conectividad o punto pendiente de revisión física.'
  }
];

const SYMBOL_OPTIONS: { id: FloorPlanSymbol; label: string }[] = [
  { id: 'router', label: 'Router' },
  { id: 'switch', label: 'Switch' },
  { id: 'wifi', label: 'Wi-Fi AP' },
  { id: 'camera', label: 'Cámara' },
  { id: 'server', label: 'Servidor' },
  { id: 'pc', label: 'PC / Host' },
  { id: 'printer', label: 'Impresora' },
  { id: 'shield', label: 'Alerta' },
  { id: 'pin', label: 'Pin' },
  { id: 'circle', label: 'Círculo' },
  { id: 'square', label: 'Cuadro' },
  { id: 'triangle', label: 'Triángulo' }
];

const COLOR_SWATCHES = [
  '#06b6d4',
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#ec4899',
  '#14b8a6',
  '#64748b'
];

function SymbolIcon({
  symbol,
  className = 'h-4 w-4'
}: {
  symbol: FloorPlanSymbol;
  className?: string;
}) {
  switch (symbol) {
    case 'router':
      return <Router className={className} />;
    case 'switch':
      return <Network className={className} />;
    case 'wifi':
      return <Wifi className={className} />;
    case 'camera':
      return <Video className={className} />;
    case 'server':
      return <Server className={className} />;
    case 'pc':
      return <Monitor className={className} />;
    case 'printer':
      return <Printer className={className} />;
    case 'shield':
      return <ShieldAlert className={className} />;
    case 'circle':
      return <Circle className={className} />;
    case 'square':
      return <Square className={className} />;
    case 'triangle':
      return <Triangle className={className} />;
    case 'pin':
    default:
      return <MapPin className={className} />;
  }
}

function suggestConventionForDevice(device: Device, conventions: FloorPlanConvention[]): string {
  const text = `${device.host} ${device.vendor || ''} ${device.tipo || ''} ${device.osDeducido || ''}`.toLowerCase();
  const findId = (prefix: string) => conventions.find(c => c.id === prefix || c.symbol === prefix.replace('conv-', ''))?.id;

  if (device.estado === 'Caído') {
    return findId('conv-alert') || conventions[0]?.id || 'conv-pc';
  }
  if (text.includes('router') || text.includes('gateway') || device.ip.endsWith('.1') || device.ip.endsWith('.254')) {
    return findId('conv-router') || conventions[0]?.id || 'conv-router';
  }
  if (text.includes('switch') || text.includes('catalyst') || text.includes('mikrotik')) {
    return findId('conv-switch') || conventions[0]?.id || 'conv-switch';
  }
  if (text.includes('ap') || text.includes('wifi') || text.includes('unifi') || text.includes('access point') || text.includes('aruba')) {
    return findId('conv-wifi') || conventions[0]?.id || 'conv-wifi';
  }
  if (text.includes('cam') || text.includes('cctv') || text.includes('hikvision') || text.includes('dahua') || text.includes('nvr') || text.includes('dvr')) {
    return findId('conv-camera') || conventions[0]?.id || 'conv-camera';
  }
  if (text.includes('server') || text.includes('servidor') || text.includes('nas') || text.includes('synology') || text.includes('rack')) {
    return findId('conv-server') || conventions[0]?.id || 'conv-server';
  }
  return findId('conv-pc') || conventions[0]?.id || 'conv-pc';
}

export default function ArchitecturalFloorPlan({
  devices,
  locationName,
  onAddLog,
  onUpdateDeviceLocation
}: ArchitecturalFloorPlanProps) {
  const [plans, setPlans] = useState<FloorPlanData[]>([]);
  const [activePlanId, setActivePlanId] = useState<string>('');
  const [isLoaded, setIsLoaded] = useState(false);

  // Canvas interaction state
  const [zoom, setZoom] = useState<number>(1);
  const [showMarkerLabels, setShowMarkerLabels] = useState<boolean>(true);
  const [placingDevice, setPlacingDevice] = useState<Device | null>(null);
  const [placingCustomMode, setPlacingCustomMode] = useState<boolean>(false);
  const [activeConventionId, setActiveConventionId] = useState<string>('conv-pc');
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [draggingMarkerId, setDraggingMarkerId] = useState<string | null>(null);
  const [deviceSearch, setDeviceSearch] = useState('');

  // Floor Plan rename / creation
  const [isRenamingPlan, setIsRenamingPlan] = useState(false);
  const [planNameDraft, setPlanNameDraft] = useState('');
  const [isCreatingPlan, setIsCreatingPlan] = useState(false);
  const [newPlanName, setNewPlanName] = useState('');

  // Convention modal/editor state
  const [showConventionForm, setShowConventionForm] = useState(false);
  const [editingConventionId, setEditingConventionId] = useState<string | null>(null);
  const [convForm, setConvForm] = useState<{
    label: string;
    description: string;
    symbol: FloorPlanSymbol;
    color: string;
  }>({
    label: '',
    description: '',
    symbol: 'pin',
    color: '#06b6d4'
  });

  // Custom marker form modal (when placing point without linked scanned device)
  const [pendingCustomCoords, setPendingCustomCoords] = useState<{ x: number; y: number } | null>(null);
  const [customMarkerForm, setCustomMarkerForm] = useState({
    ip: '',
    host: '',
    note: '',
    conventionId: 'conv-rack'
  });

  const [isExporting, setIsExporting] = useState<'png' | 'pdf' | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageContainerRef = useRef<HTMLDivElement>(null);

  // Load saved floor plans from IndexedDB/localStorage
  useEffect(() => {
    let mounted = true;
    asyncGetItem<FloorPlanData[]>(STORAGE_KEY_FLOOR_PLANS, []).then((stored) => {
      if (!mounted) return;
      if (Array.isArray(stored) && stored.length > 0) {
        setPlans(stored);
        setActivePlanId(stored[0].id);
      } else {
        const initialPlan: FloorPlanData = {
          id: 'plan-principal',
          name: locationName ? `Plano: ${locationName}` : 'Plano Arquitectónico Principal - Planta 1',
          imageDataUrl: null,
          markers: [],
          conventions: DEFAULT_CONVENTIONS,
          updatedAt: new Date().toLocaleString('es-ES')
        };
        setPlans([initialPlan]);
        setActivePlanId(initialPlan.id);
      }
      setIsLoaded(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const persistPlans = (updatedPlans: FloorPlanData[]) => {
    setPlans(updatedPlans);
    asyncSetItem(STORAGE_KEY_FLOOR_PLANS, updatedPlans);
  };

  const activePlan = useMemo(() => {
    return plans.find(p => p.id === activePlanId) || plans[0] || null;
  }, [plans, activePlanId]);

  const activeConventions = activePlan?.conventions || DEFAULT_CONVENTIONS;
  const activeMarkers = activePlan?.markers || [];

  const updateActivePlan = (updater: (plan: FloorPlanData) => FloorPlanData) => {
    if (!activePlan) return;
    const updatedList = plans.map(p =>
      p.id === activePlan.id
        ? { ...updater(p), updatedAt: new Date().toLocaleString('es-ES') }
        : p
    );
    persistPlans(updatedList);
  };

  // Devices list filtered for placement panel
  const availableDevices = useMemo(() => {
    const active = devices.filter(d => d.estado !== 'No_Escaneado');
    const term = deviceSearch.trim().toLowerCase();
    if (!term) return active;
    return active.filter(
      d =>
        d.ip.toLowerCase().includes(term) ||
        d.host.toLowerCase().includes(term) ||
        (d.ubicacion || '').toLowerCase().includes(term)
    );
  }, [devices, deviceSearch]);

  const placedDeviceKeys = useMemo(() => {
    const set = new Set<string>();
    activeMarkers.forEach(m => {
      if (m.deviceId) set.add(m.deviceId);
      if (m.ip) set.add(m.ip);
    });
    return set;
  }, [activeMarkers]);

  // Upload & optimize architectural floor plan image
  const handleImageFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      onAddLog('Por favor seleccione un archivo de imagen válido (PNG, JPG, WEBP o SVG).', 'warning');
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const rawDataUrl = ev.target?.result as string;
      if (!rawDataUrl) return;

      // SVG or compact image: store directly; large raster images: scale gracefully up to 2200px
      if (file.type === 'image/svg+xml' || rawDataUrl.length < 1_500_000) {
        updateActivePlan(plan => ({ ...plan, imageDataUrl: rawDataUrl }));
        onAddLog(`📐 Plano arquitectónico cargado: "${file.name}". Ahora puede ubicar los dispositivos sobre el plano.`, 'success');
        return;
      }

      const img = new Image();
      img.onload = () => {
        const maxDim = 2200;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL('image/jpeg', 0.88);
          updateActivePlan(plan => ({ ...plan, imageDataUrl: compressed }));
          onAddLog(`📐 Plano arquitectónico optimizado y cargado: "${file.name}".`, 'success');
        } else {
          updateActivePlan(plan => ({ ...plan, imageDataUrl: rawDataUrl }));
        }
      };
      img.onerror = () => {
        updateActivePlan(plan => ({ ...plan, imageDataUrl: rawDataUrl }));
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleImageFile(file);
    }
    e.target.value = '';
  };

  // Compute clamped % coordinates inside image container
  const getPercentCoordinates = (clientX: number, clientY: number) => {
    const el = imageContainerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const xPercent = Math.max(1.5, Math.min(98.5, ((clientX - rect.left) / rect.width) * 100));
    const yPercent = Math.max(1.5, Math.min(98.5, ((clientY - rect.top) / rect.height) * 100));
    return {
      xPercent: Number(xPercent.toFixed(2)),
      yPercent: Number(yPercent.toFixed(2))
    };
  };

  // Place a device marker on canvas click
  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (draggingMarkerId) return;
    if (!activePlan?.imageDataUrl) return;

    const coords = getPercentCoordinates(e.clientX, e.clientY);
    if (!coords) return;

    if (placingDevice) {
      const existingIdx = activeMarkers.findIndex(
        m => m.deviceId === placingDevice.id || (m.ip && m.ip === placingDevice.ip)
      );
      const convId = activeConventionId || suggestConventionForDevice(placingDevice, activeConventions);

      const newMarker: FloorPlanMarker = {
        id: existingIdx >= 0 ? activeMarkers[existingIdx].id : `mk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        deviceId: placingDevice.id,
        ip: placingDevice.ip,
        host: placingDevice.host,
        conventionId: convId,
        xPercent: coords.xPercent,
        yPercent: coords.yPercent,
        note: existingIdx >= 0 ? activeMarkers[existingIdx].note : (placingDevice.ubicacion || '')
      };

      updateActivePlan(plan => {
        const nextMarkers = existingIdx >= 0
          ? plan.markers.map((m, i) => (i === existingIdx ? newMarker : m))
          : [...plan.markers, newMarker];
        return { ...plan, markers: nextMarkers };
      });

      setSelectedMarkerId(newMarker.id);
      setPlacingDevice(null);
      onAddLog(`📍 Dispositivo ${placingDevice.ip} (${placingDevice.host}) ubicado en el plano arquitectónico.`, 'success');
      return;
    }

    if (placingCustomMode) {
      setPendingCustomCoords({ x: coords.xPercent, y: coords.yPercent });
      setCustomMarkerForm({
        ip: '',
        host: '',
        note: '',
        conventionId: activeConventionId || activeConventions[0]?.id || 'conv-pc'
      });
      setPlacingCustomMode(false);
    }
  };

  // Handle HTML5 drag-drop from device list onto the floor plan
  const handleDropOnCanvas = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!activePlan?.imageDataUrl) {
      const files = e.dataTransfer.files;
      if (files && files.length > 0) {
        handleImageFile(files[0]);
      }
      return;
    }

    const deviceId = e.dataTransfer.getData('text/redmonitor-device-id');
    if (!deviceId) {
      const files = e.dataTransfer.files;
      if (files && files.length > 0) {
        handleImageFile(files[0]);
      }
      return;
    }

    const dev = devices.find(d => d.id === deviceId);
    if (!dev) return;

    const coords = getPercentCoordinates(e.clientX, e.clientY);
    if (!coords) return;

    const existingIdx = activeMarkers.findIndex(m => m.deviceId === dev.id || m.ip === dev.ip);
    const convId = suggestConventionForDevice(dev, activeConventions);
    const marker: FloorPlanMarker = {
      id: existingIdx >= 0 ? activeMarkers[existingIdx].id : `mk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      deviceId: dev.id,
      ip: dev.ip,
      host: dev.host,
      conventionId: convId,
      xPercent: coords.xPercent,
      yPercent: coords.yPercent,
      note: existingIdx >= 0 ? activeMarkers[existingIdx].note : (dev.ubicacion || '')
    };

    updateActivePlan(plan => ({
      ...plan,
      markers: existingIdx >= 0
        ? plan.markers.map((m, i) => (i === existingIdx ? marker : m))
        : [...plan.markers, marker]
    }));
    setSelectedMarkerId(marker.id);
    onAddLog(`📍 Dispositivo ${dev.ip} ubicado mediante arrastre en el plano.`, 'success');
  };

  // Pointer dragging for existing markers
  useEffect(() => {
    if (!draggingMarkerId) return;

    const handlePointerMove = (e: PointerEvent) => {
      const coords = getPercentCoordinates(e.clientX, e.clientY);
      if (!coords) return;
      setPlans(prev =>
        prev.map(p =>
          p.id === activePlanId
            ? {
                ...p,
                markers: p.markers.map(m =>
                  m.id === draggingMarkerId
                    ? { ...m, xPercent: coords.xPercent, yPercent: coords.yPercent }
                    : m
                )
              }
            : p
        )
      );
    };

    const handlePointerUp = () => {
      setPlans(prev => {
        asyncSetItem(STORAGE_KEY_FLOOR_PLANS, prev);
        return prev;
      });
      setDraggingMarkerId(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [draggingMarkerId, activePlanId]);

  const selectedMarker = useMemo(
    () => activeMarkers.find(m => m.id === selectedMarkerId) || null,
    [activeMarkers, selectedMarkerId]
  );

  // Convention CRUD
  const handleOpenNewConvention = () => {
    setEditingConventionId(null);
    setConvForm({
      label: '',
      description: '',
      symbol: 'pin',
      color: '#06b6d4'
    });
    setShowConventionForm(true);
  };

  const handleOpenEditConvention = (conv: FloorPlanConvention) => {
    setEditingConventionId(conv.id);
    setConvForm({
      label: conv.label,
      description: conv.description,
      symbol: conv.symbol,
      color: conv.color
    });
    setShowConventionForm(true);
  };

  const handleSaveConvention = (e: React.FormEvent) => {
    e.preventDefault();
    if (!convForm.label.trim() || !convForm.description.trim()) {
      onAddLog('Complete el nombre de la convención y qué significa cada símbolo.', 'warning');
      return;
    }

    if (editingConventionId) {
      updateActivePlan(plan => ({
        ...plan,
        conventions: plan.conventions.map(c =>
          c.id === editingConventionId
            ? {
                ...c,
                label: convForm.label.trim(),
                description: convForm.description.trim(),
                symbol: convForm.symbol,
                color: convForm.color
              }
            : c
        )
      }));
      onAddLog(`🎨 Convención "${convForm.label.trim()}" actualizada.`, 'success');
    } else {
      const newConv: FloorPlanConvention = {
        id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        label: convForm.label.trim(),
        description: convForm.description.trim(),
        symbol: convForm.symbol,
        color: convForm.color
      };
      updateActivePlan(plan => ({
        ...plan,
        conventions: [...plan.conventions, newConv]
      }));
      setActiveConventionId(newConv.id);
      onAddLog(`🎨 Nueva convención agregada: "${newConv.label}".`, 'success');
    }

    setShowConventionForm(false);
    setEditingConventionId(null);
  };

  const handleDeleteConvention = (convId: string) => {
    if (activeConventions.length <= 1) {
      onAddLog('Debe existir al menos una convención en el plano.', 'warning');
      return;
    }
    const fallbackId = activeConventions.find(c => c.id !== convId)?.id || '';
    updateActivePlan(plan => ({
      ...plan,
      conventions: plan.conventions.filter(c => c.id !== convId),
      markers: plan.markers.map(m => (m.conventionId === convId ? { ...m, conventionId: fallbackId } : m))
    }));
    if (activeConventionId === convId) {
      setActiveConventionId(fallbackId);
    }
    onAddLog('Convención eliminada de la leyenda del plano.', 'info');
  };

  // Create new floor plan tab
  const handleCreateFloorPlan = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newPlanName.trim();
    if (!title) return;
    const created: FloorPlanData = {
      id: `plan-${Date.now()}`,
      name: title,
      imageDataUrl: null,
      markers: [],
      conventions: activePlan ? [...activePlan.conventions] : DEFAULT_CONVENTIONS,
      updatedAt: new Date().toLocaleString('es-ES')
    };
    const next = [...plans, created];
    persistPlans(next);
    setActivePlanId(created.id);
    setSelectedMarkerId(null);
    setNewPlanName('');
    setIsCreatingPlan(false);
    onAddLog(`📐 Nuevo plano arquitectónico creado: "${title}".`, 'success');
  };

  // Delete floor plan
  const handleDeleteFloorPlan = () => {
    if (!activePlan || plans.length <= 1) return;
    if (!confirm(`¿Desea eliminar el plano "${activePlan.name}" y sus marcadores?`)) return;
    const remaining = plans.filter(p => p.id !== activePlan.id);
    persistPlans(remaining);
    setActivePlanId(remaining[0].id);
    setSelectedMarkerId(null);
    onAddLog(`Plano "${activePlan.name}" eliminado.`, 'info');
  };

  // Save custom marker
  const handleSaveCustomMarker = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingCustomCoords) return;
    const hostVal = customMarkerForm.host.trim() || 'Punto de Red';
    const ipVal = customMarkerForm.ip.trim() || 'Manual';
    const marker: FloorPlanMarker = {
      id: `mk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ip: ipVal,
      host: hostVal,
      conventionId: customMarkerForm.conventionId || activeConventions[0]?.id || 'conv-pc',
      xPercent: pendingCustomCoords.x,
      yPercent: pendingCustomCoords.y,
      note: customMarkerForm.note.trim() || undefined
    };
    updateActivePlan(plan => ({
      ...plan,
      markers: [...plan.markers, marker]
    }));
    setPendingCustomCoords(null);
    setSelectedMarkerId(marker.id);
    onAddLog(`📍 Punto personalizado "${hostVal}" ubicado en el plano.`, 'success');
  };

  // Draw vector convention symbol onto any CanvasRenderingContext2D
  const drawSymbolOnCanvas = (
    ctx: CanvasRenderingContext2D,
    symbol: FloorPlanSymbol,
    cx: number,
    cy: number,
    s: number,
    strokeWidth: number
  ) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    switch (symbol) {
      case 'router': {
        // Router box + dual antennas + status dots
        ctx.strokeRect(-s * 0.85, -s * 0.1, s * 1.7, s * 0.75);
        ctx.beginPath();
        ctx.moveTo(-s * 0.45, -s * 0.1);
        ctx.lineTo(-s * 0.65, -s * 0.8);
        ctx.moveTo(s * 0.45, -s * 0.1);
        ctx.lineTo(s * 0.65, -s * 0.8);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(-s * 0.4, s * 0.28, s * 0.12, 0, Math.PI * 2);
        ctx.arc(0, s * 0.28, s * 0.12, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'switch': {
        // Hierarchical network switch icon
        ctx.strokeRect(-s * 0.28, -s * 0.8, s * 0.56, s * 0.38);
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.42);
        ctx.lineTo(0, 0);
        ctx.moveTo(-s * 0.65, 0);
        ctx.lineTo(s * 0.65, 0);
        ctx.moveTo(-s * 0.65, 0);
        ctx.lineTo(-s * 0.65, s * 0.38);
        ctx.moveTo(0, 0);
        ctx.lineTo(0, s * 0.38);
        ctx.moveTo(s * 0.65, 0);
        ctx.lineTo(s * 0.65, s * 0.38);
        ctx.stroke();
        ctx.strokeRect(-s * 0.88, s * 0.38, s * 0.46, s * 0.38);
        ctx.strokeRect(-s * 0.23, s * 0.38, s * 0.46, s * 0.38);
        ctx.strokeRect(s * 0.42, s * 0.38, s * 0.46, s * 0.38);
        break;
      }
      case 'wifi': {
        const originY = s * 0.55;
        ctx.beginPath();
        ctx.arc(0, originY, s * 0.14, 0, Math.PI * 2);
        ctx.fill();
        [0.52, 0.92, 1.32].forEach((rMult) => {
          ctx.beginPath();
          ctx.arc(0, originY, s * rMult, -Math.PI * 0.78, -Math.PI * 0.22);
          ctx.stroke();
        });
        break;
      }
      case 'camera': {
        ctx.strokeRect(-s * 0.85, -s * 0.48, s * 1.1, s * 0.96);
        ctx.beginPath();
        ctx.moveTo(s * 0.25, -s * 0.18);
        ctx.lineTo(s * 0.85, -s * 0.48);
        ctx.lineTo(s * 0.85, s * 0.48);
        ctx.lineTo(s * 0.25, s * 0.18);
        ctx.closePath();
        ctx.stroke();
        break;
      }
      case 'server': {
        ctx.strokeRect(-s * 0.8, -s * 0.72, s * 1.6, s * 0.56);
        ctx.strokeRect(-s * 0.8, s * 0.14, s * 1.6, s * 0.56);
        ctx.beginPath();
        ctx.arc(-s * 0.45, -s * 0.44, s * 0.1, 0, Math.PI * 2);
        ctx.arc(-s * 0.45, s * 0.42, s * 0.1, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'pc': {
        ctx.strokeRect(-s * 0.85, -s * 0.75, s * 1.7, s * 1.05);
        ctx.beginPath();
        ctx.moveTo(0, s * 0.3);
        ctx.lineTo(0, s * 0.72);
        ctx.moveTo(-s * 0.45, s * 0.72);
        ctx.lineTo(s * 0.45, s * 0.72);
        ctx.stroke();
        break;
      }
      case 'printer': {
        ctx.strokeRect(-s * 0.45, -s * 0.78, s * 0.9, s * 0.52);
        ctx.strokeRect(-s * 0.85, -s * 0.26, s * 1.7, s * 0.68);
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(-s * 0.45, s * 0.16, s * 0.9, s * 0.6);
        ctx.fillStyle = '#ffffff';
        ctx.strokeRect(-s * 0.45, s * 0.16, s * 0.9, s * 0.6);
        break;
      }
      case 'shield': {
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.85);
        ctx.lineTo(s * 0.72, -s * 0.55);
        ctx.lineTo(s * 0.72, s * 0.05);
        ctx.quadraticCurveTo(s * 0.72, s * 0.62, 0, s * 0.88);
        ctx.quadraticCurveTo(-s * 0.72, s * 0.62, -s * 0.72, s * 0.05);
        ctx.lineTo(-s * 0.72, -s * 0.55);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.32);
        ctx.lineTo(0, s * 0.18);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, s * 0.45, s * 0.09, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'circle': {
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.68, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'square': {
        ctx.strokeRect(-s * 0.62, -s * 0.62, s * 1.24, s * 1.24);
        break;
      }
      case 'triangle': {
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.78);
        ctx.lineTo(s * 0.76, s * 0.62);
        ctx.lineTo(-s * 0.76, s * 0.62);
        ctx.closePath();
        ctx.stroke();
        break;
      }
      case 'pin':
      default: {
        ctx.beginPath();
        ctx.arc(0, -s * 0.2, s * 0.55, Math.PI * 0.85, Math.PI * 0.15, false);
        ctx.lineTo(0, s * 0.85);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, -s * 0.2, s * 0.18, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
    }

    ctx.restore();
  };

  // Render small circular convention badge with symbol for PDF legend table
  const renderConventionBadgeDataUrl = (symbol: FloorPlanSymbol, color: string): string => {
    const size = 64;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, 28, 0, Math.PI * 2);
      ctx.fillStyle = color || '#06b6d4';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      drawSymbolOnCanvas(ctx, symbol, size / 2, size / 2, 16, 3.2);
    }
    return c.toDataURL('image/png');
  };

  // Render annotated canvas image (image + convention symbols with numbers + legend) for PNG & PDF export
  const renderAnnotatedFloorPlanToCanvas = async (
    options: { includeDeviceLabels?: boolean } = {}
  ): Promise<HTMLCanvasElement | null> => {
    if (!activePlan?.imageDataUrl) return null;
    const { includeDeviceLabels = false } = options;

    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || 1200;
        const h = img.naturalHeight || 800;
        const scale = Math.max(0.85, Math.min(2.2, w / 1000));
        const legendRows = Math.ceil(activeConventions.length / 2);
        const legendRowH = Math.round(38 * scale);
        const legendHeaderH = Math.round(46 * scale);
        const legendHeight = Math.max(100, legendHeaderH + legendRows * legendRowH + 14);

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h + legendHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }

        // Draw floor plan image
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, w, h);

        // Scale marker dimensions relative to image width
        const radius = Math.round(16 * scale);

        activeMarkers.forEach((m, idx) => {
          const conv = activeConventions.find(c => c.id === m.conventionId) || activeConventions[0];
          const color = conv?.color || '#06b6d4';
          const symbol = conv?.symbol || 'pin';
          const cx = (m.xPercent / 100) * w;
          const cy = (m.yPercent / 100) * h;

          // Outer dark ring for high contrast against bright architectural drawings
          ctx.beginPath();
          ctx.arc(cx, cy, radius + 3 * scale, 0, Math.PI * 2);
          ctx.fillStyle = '#0f172a';
          ctx.fill();

          // Colored circle body
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.lineWidth = 2 * scale;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();

          // Draw convention symbol inside circle
          drawSymbolOnCanvas(ctx, symbol, cx, cy, radius * 0.58, Math.max(1.8, 2.2 * scale));

          // Number badge at top-right of the symbol
          const numText = String(idx + 1);
          const badgeR = Math.max(9 * scale, numText.length > 1 ? 11 * scale : 9.5 * scale);
          const bx = cx + radius * 0.78;
          const by = cy - radius * 0.78;

          ctx.beginPath();
          ctx.arc(bx, by, badgeR, 0, Math.PI * 2);
          ctx.fillStyle = '#0f172a';
          ctx.fill();
          ctx.lineWidth = Math.max(1.5, 1.6 * scale);
          ctx.strokeStyle = '#f8fafc';
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.font = `bold ${Math.round(10.5 * scale)}px Helvetica, Arial, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(numText, bx, by + 0.5);

          // Optional IP/Host tag (omitted in PDF export so only symbols + numbers appear)
          if (includeDeviceLabels) {
            const labelText = `${m.ip}${m.host ? ` · ${m.host}` : ''}`.slice(0, 32);
            ctx.font = `bold ${Math.round(10 * scale)}px Helvetica, Arial, sans-serif`;
            const textWidth = ctx.measureText(labelText).width;
            const boxW = textWidth + 10 * scale;
            const boxH = 16 * scale;
            const boxX = Math.max(4, Math.min(w - boxW - 4, cx - boxW / 2));
            const boxY = Math.min(h - boxH - 4, cy + radius + 5 * scale);

            ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
            ctx.fillRect(boxX, boxY, boxW, boxH);
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5 * scale;
            ctx.strokeRect(boxX, boxY, boxW, boxH);

            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(labelText, boxX + boxW / 2, boxY + boxH / 2);
          }
        });

        // Legend bar at bottom with actual convention symbols
        ctx.fillStyle = '#0b1120';
        ctx.fillRect(0, h, w, legendHeight);
        ctx.fillStyle = '#38bdf8';
        ctx.font = `bold ${Math.round(13 * scale)}px Helvetica, Arial, sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(`CONVENCIONES DEL PLANO: ${activePlan.name}`, 20, h + 14);

        const colW = (w - 40) / 2;
        const iconR = Math.round(11 * scale);
        activeConventions.forEach((conv, i) => {
          const col = i % 2;
          const row = Math.floor(i / 2);
          const lx = 20 + col * colW;
          const ly = h + legendHeaderH + row * legendRowH;
          const iconCx = lx + iconR + 2;
          const iconCy = ly + iconR + 1;

          ctx.beginPath();
          ctx.arc(iconCx, iconCy, iconR, 0, Math.PI * 2);
          ctx.fillStyle = conv.color;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          drawSymbolOnCanvas(ctx, conv.symbol, iconCx, iconCy, iconR * 0.56, Math.max(1.5, 1.8 * scale));

          const textX = lx + iconR * 2 + 12;
          ctx.fillStyle = '#f8fafc';
          ctx.font = `bold ${Math.round(11 * scale)}px Helvetica, Arial, sans-serif`;
          ctx.fillText(conv.label, textX, ly);

          ctx.fillStyle = '#94a3b8';
          ctx.font = `normal ${Math.round(9.5 * scale)}px Helvetica, Arial, sans-serif`;
          const desc = conv.description.length > 68 ? conv.description.slice(0, 65) + '...' : conv.description;
          ctx.fillText(desc, textX, ly + Math.round(15 * scale));
        });

        resolve(canvas);
      };
      img.onerror = () => resolve(null);
      img.src = activePlan.imageDataUrl!;
    });
  };

  const handleExportPNG = async () => {
    if (!activePlan?.imageDataUrl) {
      onAddLog('Primero debe subir una imagen de plano arquitectónico.', 'warning');
      return;
    }
    setIsExporting('png');
    try {
      const canvas = await renderAnnotatedFloorPlanToCanvas({ includeDeviceLabels: showMarkerLabels });
      if (!canvas) throw new Error('No se pudo renderizar el plano');
      const url = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = url;
      link.download = `plano_arquitectonico_${new Date().toISOString().split('T')[0]}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      onAddLog('🖼️ Imagen PNG anotada del plano arquitectónico con convenciones descargada.', 'success');
    } catch (err: any) {
      onAddLog(`Error al exportar PNG: ${err.message || err}`, 'error');
    } finally {
      setIsExporting(null);
    }
  };

  const handleExportFloorPlanPDF = async () => {
    if (!activePlan?.imageDataUrl) {
      onAddLog('Primero debe subir una imagen de plano arquitectónico.', 'warning');
      return;
    }
    setIsExporting('pdf');
    try {
      // Export PDF floor plan with ONLY symbols and numbers (no IPs on the plan for cleaner visualization)
      const canvas = await renderAnnotatedFloorPlanToCanvas({ includeDeviceLabels: false });
      if (!canvas) throw new Error('No se pudo renderizar el plano');

      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pageW = 297;
      const pageH = 210;

      // Top accent bar
      doc.setFillColor(6, 182, 212);
      doc.rect(0, 0, pageW, 3.5, 'F');

      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(14);
      doc.setTextColor(15, 23, 42);
      doc.text(`PLANO ARQUITECTÓNICO DE RED Y CONVENCIONES`, 12, 13);

      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      doc.text(`Plano: ${activePlan.name}   |   Sede: ${locationName || 'Sede Local'}   |   Puntos numerados: ${activeMarkers.length} (solo símbolos y números)`, 12, 18.5);
      doc.text(`Fecha: ${new Date().toLocaleString('es-ES')}`, pageW - 12, 13, { align: 'right' });

      // Fit annotated image nicely
      const imgData = canvas.toDataURL('image/jpeg', 0.92);
      const maxImgW = pageW - 24;
      const maxImgH = pageH - 34;
      const ratio = Math.min(maxImgW / canvas.width, maxImgH / canvas.height);
      const drawW = canvas.width * ratio;
      const drawH = canvas.height * ratio;
      const offsetX = 12 + (maxImgW - drawW) / 2;

      doc.setDrawColor(203, 213, 225);
      doc.rect(offsetX - 0.5, 22.5, drawW + 1, drawH + 1, 'S');
      doc.addImage(imgData, 'JPEG', offsetX, 23, drawW, drawH);

      // Page 2: Detailed Conventions + Placed Devices Reference Table (# -> IP/Host)
      doc.addPage();
      doc.setFillColor(6, 182, 212);
      doc.rect(0, 0, pageW, 3.5, 'F');

      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(15, 23, 42);
      doc.text('CONVENCIONES Y SIGNIFICADO DE SÍMBOLOS', 12, 14);

      let y = 20;
      doc.setFillColor(11, 17, 32);
      doc.rect(12, y, pageW - 24, 7.5, 'F');
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      doc.text('SÍMBOLO', 15, y + 5);
      doc.text('CONVENCIÓN', 35, y + 5);
      doc.text('QUÉ QUIERE DECIR / SIGNIFICADO', 100, y + 5);
      doc.text('EQUIPOS', 265, y + 5);
      y += 7.5;

      activeConventions.forEach((conv, i) => {
        const count = activeMarkers.filter(m => m.conventionId === conv.id).length;
        if (i % 2 === 1) {
          doc.setFillColor(248, 250, 252);
          doc.rect(12, y, pageW - 24, 8, 'F');
        }
        doc.setDrawColor(226, 232, 240);
        doc.line(12, y + 8, pageW - 12, y + 8);

        // Symbol badge with actual convention icon
        const badgeImg = renderConventionBadgeDataUrl(conv.symbol, conv.color);
        doc.addImage(badgeImg, 'PNG', 18, y + 1.2, 5.6, 5.6);

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(15, 23, 42);
        doc.text(conv.label.slice(0, 34), 35, y + 5.2);

        doc.setFont('Helvetica', 'normal');
        doc.setTextColor(71, 85, 105);
        doc.text(conv.description.slice(0, 95), 100, y + 5.2);

        doc.setFont('Helvetica', 'bold');
        doc.text(String(count), 270, y + 5.2);
        y += 8;
      });

      y += 10;
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(15, 23, 42);
      doc.text('INVENTARIO NUMERADO DE DISPOSITIVOS EN EL PLANO', 12, y);
      y += 5;

      doc.setFillColor(11, 17, 32);
      doc.rect(12, y, pageW - 24, 7.5, 'F');
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      doc.text('#', 15, y + 5);
      doc.text('DIRECCIÓN IP', 25, y + 5);
      doc.text('HOST / EQUIPO', 62, y + 5);
      doc.text('CONVENCIÓN ASIGNADA', 120, y + 5);
      doc.text('USUARIO / ACCESO', 178, y + 5);
      doc.text('NOTA / UBICACIÓN EN PLANO', 222, y + 5);
      y += 7.5;

      activeMarkers.forEach((m, idx) => {
        if (y > 192) {
          doc.addPage();
          y = 18;
        }
        const conv = activeConventions.find(c => c.id === m.conventionId);
        const linkedDev = devices.find(d => d.id === m.deviceId || d.ip === m.ip);
        if (idx % 2 === 1) {
          doc.setFillColor(248, 250, 252);
          doc.rect(12, y, pageW - 24, 7.5, 'F');
        }
        doc.setDrawColor(226, 232, 240);
        doc.line(12, y + 7.5, pageW - 12, y + 7.5);

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(15, 23, 42);
        doc.text(String(idx + 1), 15, y + 5);
        doc.setTextColor(0, 102, 153);
        doc.text(m.ip, 25, y + 5);
        doc.setTextColor(15, 23, 42);
        doc.text((m.host || '—').slice(0, 30), 62, y + 5);
        doc.setFont('Helvetica', 'normal');
        doc.text((conv?.label || '—').slice(0, 28), 120, y + 5);
        doc.text((linkedDev?.usuario ? `${linkedDev.usuario}` : '—').slice(0, 20), 178, y + 5);
        doc.text((m.note || linkedDev?.ubicacion || '—').slice(0, 38), 222, y + 5);
        y += 7.5;
      });

      doc.save(`plano_arquitectonico_auditoria_${new Date().toISOString().split('T')[0]}.pdf`);
      onAddLog('📄 PDF del Plano Arquitectónico guardado solo con símbolos y números sobre el plano.', 'success');
    } catch (err: any) {
      onAddLog(`Error al exportar PDF del plano: ${err.message || err}`, 'error');
    } finally {
      setIsExporting(null);
    }
  };

  if (!isLoaded || !activePlan) {
    return (
      <div className="p-8 text-center text-xs text-slate-400 font-mono">
        Cargando módulo de planos arquitectónicos...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* TOP BAR: FLOOR PLAN SELECTOR & PRIMARY ACTIONS */}
      <div className="bg-[#0B1120]/70 border border-slate-800 rounded-md p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-cyan-400 font-mono font-bold uppercase tracking-wider">
            <Layers className="h-4 w-4" />
            <span>Plano Arquitectónico y Convenciones de Red</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Suba la imagen del plano arquitectónico de la sede, ubique cada dispositivo sobre el mapa y defina qué significa cada convención.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileInputChange}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold py-2 px-4 rounded-xs text-xs flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{activePlan.imageDataUrl ? 'Cambiar Imagen del Plano' : 'Subir Imagen del Plano'}</span>
          </button>

          <button
            onClick={handleExportPNG}
            disabled={!activePlan.imageDataUrl || isExporting !== null}
            className="bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-slate-200 font-semibold py-2 px-3.5 rounded-xs border border-slate-800 text-xs flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5 text-cyan-400" />
            <span>{isExporting === 'png' ? 'Generando PNG...' : 'Descargar PNG'}</span>
          </button>

          <button
            onClick={handleExportFloorPlanPDF}
            disabled={!activePlan.imageDataUrl || isExporting !== null}
            className="bg-rose-900/40 hover:bg-rose-800 disabled:opacity-40 text-rose-200 hover:text-white font-bold py-2 px-3.5 rounded-xs border border-rose-850 text-xs flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <FileText className="h-3.5 w-3.5 text-rose-400" />
            <span>{isExporting === 'pdf' ? 'Generando PDF...' : 'Exportar Plano PDF'}</span>
          </button>
        </div>
      </div>

      {/* FLOOR PLAN TABS BAR */}
      <div className="bg-slate-900/50 border border-slate-800 rounded-md p-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {plans.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                setActivePlanId(p.id);
                setSelectedMarkerId(null);
                setPlacingDevice(null);
                setIsRenamingPlan(false);
              }}
              className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                p.id === activePlan.id
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'bg-slate-950/60 text-slate-400 hover:text-slate-200 border border-slate-800/70'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>{p.name}</span>
              <span className="text-[10px] text-slate-500 font-mono tabular-nums">({p.markers.length})</span>
            </button>
          ))}

          {isCreatingPlan ? (
            <form onSubmit={handleCreateFloorPlan} className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={newPlanName}
                onChange={(e) => setNewPlanName(e.target.value)}
                placeholder="Ej: Piso 2 - Oficinas"
                className="bg-slate-950 border border-cyan-500/50 rounded px-2.5 py-1 text-xs text-slate-100 focus:outline-hidden"
              />
              <button
                type="submit"
                className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-2.5 py-1 rounded text-xs cursor-pointer"
              >
                Crear
              </button>
              <button
                type="button"
                onClick={() => setIsCreatingPlan(false)}
                className="bg-slate-800 text-slate-300 px-2 py-1 rounded text-xs cursor-pointer"
              >
                Cancelar
              </button>
            </form>
          ) : (
            <button
              onClick={() => setIsCreatingPlan(true)}
              className="px-2.5 py-1.5 rounded text-xs font-semibold text-cyan-400 hover:bg-slate-800/60 border border-dashed border-slate-700 cursor-pointer flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Agregar Piso / Plano</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          {isRenamingPlan ? (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={planNameDraft}
                onChange={(e) => setPlanNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && planNameDraft.trim()) {
                    updateActivePlan(p => ({ ...p, name: planNameDraft.trim() }));
                    setIsRenamingPlan(false);
                  } else if (e.key === 'Escape') {
                    setIsRenamingPlan(false);
                  }
                }}
                className="bg-slate-950 border border-cyan-500/60 rounded px-2 py-1 text-xs text-slate-100 focus:outline-hidden"
              />
              <button
                onClick={() => {
                  if (planNameDraft.trim()) {
                    updateActivePlan(p => ({ ...p, name: planNameDraft.trim() }));
                    setIsRenamingPlan(false);
                  }
                }}
                className="p-1 bg-emerald-500 text-slate-950 rounded cursor-pointer"
                title="Guardar nombre"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setIsRenamingPlan(false)}
                className="p-1 bg-slate-800 text-slate-300 rounded cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => {
                setPlanNameDraft(activePlan.name);
                setIsRenamingPlan(true);
              }}
              className="text-slate-400 hover:text-cyan-400 px-2 py-1 rounded hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              title="Renombrar plano actual"
            >
              <Pencil className="h-3 w-3" />
              <span>Renombrar</span>
            </button>
          )}

          {plans.length > 1 && (
            <button
              onClick={handleDeleteFloorPlan}
              className="text-slate-400 hover:text-rose-400 px-2 py-1 rounded hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              title="Eliminar este plano"
            >
              <Trash2 className="h-3 w-3" />
              <span>Eliminar</span>
            </button>
          )}
        </div>
      </div>

      {/* MAIN WORKSPACE: LEFT DEVICES LIST + CENTER FLOOR PLAN CANVAS + RIGHT CONVENTIONS LEGEND */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN (3 cols): DEVICES TO PLACE ON PLAN */}
        <div className="xl:col-span-3 bg-slate-900/50 border border-slate-800 rounded-md p-3.5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider font-mono">
              Dispositivos ({availableDevices.length})
            </h3>
            <span className="text-[10px] text-emerald-400 font-mono tabular-nums">
              {activeMarkers.length} ubicados
            </span>
          </div>

          <div className="relative">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              value={deviceSearch}
              onChange={(e) => setDeviceSearch(e.target.value)}
              placeholder="Filtrar IP o Host..."
              className="w-full bg-slate-950 border border-slate-800 rounded pl-8 pr-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-cyan-500"
            />
          </div>

          {/* Add Custom Point (unlinked or manual IP) */}
          <button
            onClick={() => {
              if (!activePlan.imageDataUrl) {
                onAddLog('Suba primero la imagen del plano arquitectónico para poder ubicar puntos.', 'warning');
                return;
              }
              setPlacingDevice(null);
              setPlacingCustomMode(!placingCustomMode);
            }}
            className={`w-full py-2 px-3 rounded text-xs font-semibold border flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              placingCustomMode
                ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold'
                : 'bg-slate-950 hover:bg-slate-900 text-amber-300 border-amber-500/30'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{placingCustomMode ? 'Clic en el plano para colocar...' : 'Ubicar Punto / Equipo Manual'}</span>
          </button>

          <p className="text-[11px] text-slate-400 leading-snug">
            Seleccione o arrastre un dispositivo hacia la imagen del plano para marcar su ubicación exacta.
          </p>

          <div className="space-y-1.5 max-h-[430px] overflow-y-auto pr-1">
            {availableDevices.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-500 italic">
                No hay dispositivos activos detectados. Realice un escaneo de red o agregue un punto manual.
              </div>
            ) : (
              availableDevices.map(dev => {
                const isPlaced = placedDeviceKeys.has(dev.id) || placedDeviceKeys.has(dev.ip);
                const isPlacing = placingDevice?.id === dev.id;
                return (
                  <div
                    key={dev.id}
                    draggable={!!activePlan.imageDataUrl}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/redmonitor-device-id', dev.id);
                    }}
                    onClick={() => {
                      if (!activePlan.imageDataUrl) {
                        onAddLog('Suba primero una imagen del plano arquitectónico para ubicar este equipo.', 'warning');
                        return;
                      }
                      setPlacingCustomMode(false);
                      setPlacingDevice(isPlacing ? null : dev);
                      setActiveConventionId(suggestConventionForDevice(dev, activeConventions));
                    }}
                    className={`p-2.5 rounded border text-xs cursor-pointer transition-colors ${
                      isPlacing
                        ? 'bg-cyan-950/60 border-cyan-400 text-white'
                        : isPlaced
                        ? 'bg-emerald-950/20 border-emerald-800/40 hover:border-emerald-500/50 text-slate-200'
                        : 'bg-slate-950/60 border-slate-800/80 hover:border-cyan-500/40 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-cyan-400 tabular-nums">{dev.ip}</span>
                      {isPlaced ? (
                        <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-semibold">
                          <CheckCircle2 className="h-3 w-3" /> Ubicado
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-500">Sin ubicar</span>
                      )}
                    </div>
                    <div className="text-[11px] font-medium text-slate-200 truncate mt-0.5">
                      {dev.host}
                    </div>
                    {(dev.usuario || dev.ubicacion) && (
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">
                        {dev.ubicacion ? dev.ubicacion : ''}
                        {dev.ubicacion && dev.usuario ? ' · ' : ''}
                        {dev.usuario ? `Usr: ${dev.usuario}` : ''}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* CENTER COLUMN (6 cols): ARCHITECTURAL FLOOR PLAN VIEWPORT */}
        <div className="xl:col-span-6 bg-slate-900/50 border border-slate-800 rounded-md p-3.5 space-y-3">
          {/* Canvas Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setZoom(z => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                className="p-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded text-slate-300 cursor-pointer"
                title="Alejar zoom"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="font-mono text-slate-300 px-2 tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                onClick={() => setZoom(z => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
                className="p-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded text-slate-300 cursor-pointer"
                title="Acercar zoom"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setZoom(1)}
                className="p-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded text-slate-300 cursor-pointer flex items-center gap-1"
                title="Restablecer zoom 100%"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowMarkerLabels(!showMarkerLabels)}
                className="px-2.5 py-1 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded text-slate-300 flex items-center gap-1.5 cursor-pointer"
              >
                {showMarkerLabels ? <Eye className="h-3.5 w-3.5 text-cyan-400" /> : <EyeOff className="h-3.5 w-3.5" />}
                <span>{showMarkerLabels ? 'Ocultar Etiquetas' : 'Mostrar Etiquetas'}</span>
              </button>

              {activeMarkers.length > 0 && (
                <button
                  onClick={() => {
                    if (confirm('¿Limpiar todos los marcadores ubicados en este plano?')) {
                      updateActivePlan(p => ({ ...p, markers: [] }));
                      setSelectedMarkerId(null);
                    }
                  }}
                  className="px-2.5 py-1 bg-slate-950 hover:bg-rose-950/50 border border-slate-800 hover:border-rose-500/40 rounded text-slate-400 hover:text-rose-300 cursor-pointer"
                >
                  Limpiar Puntos
                </button>
              )}
            </div>
          </div>

          {/* Placement Prompt Banner */}
          {(placingDevice || placingCustomMode) && (
            <div className="bg-cyan-950/50 border border-cyan-500/50 rounded p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-cyan-200">
                <MapPin className="h-4 w-4 text-cyan-400 shrink-0" />
                <span>
                  {placingDevice
                    ? `Haga clic en el plano para ubicar: ${placingDevice.ip} (${placingDevice.host})`
                    : 'Haga clic en cualquier lugar del plano para agregar un punto nuevo'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={activeConventionId}
                  onChange={(e) => setActiveConventionId(e.target.value)}
                  className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200"
                >
                  {activeConventions.map(c => (
                    <option key={c.id} value={c.id}>
                      Convención: {c.label}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => {
                    setPlacingDevice(null);
                    setPlacingCustomMode(false);
                  }}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1 rounded cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {/* Floor Plan Image Viewport */}
          {!activePlan.imageDataUrl ? (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDropOnCanvas}
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-slate-700 hover:border-cyan-500/60 bg-slate-950/60 rounded-lg min-h-[440px] flex flex-col items-center justify-center p-8 text-center cursor-pointer transition-colors"
            >
              <div className="w-14 h-14 rounded-full bg-cyan-950/60 border border-cyan-500/30 flex items-center justify-center mb-4">
                <Upload className="h-7 w-7 text-cyan-400" />
              </div>
              <h4 className="text-sm font-bold text-slate-100 mb-1.5">
                Suba la imagen del Plano Arquitectónico
              </h4>
              <p className="text-xs text-slate-400 max-w-md leading-relaxed mb-4">
                Arrastre aquí el plano de la oficina, edificio o planta (formatos PNG, JPG, WEBP o SVG) o haga clic para seleccionar un archivo desde su equipo.
              </p>
              <span className="bg-cyan-500 text-slate-950 font-bold text-xs px-4 py-2 rounded-xs">
                Seleccionar Archivo de Plano
              </span>
            </div>
          ) : (
            <div className="overflow-auto bg-slate-950 border border-slate-800 rounded-lg max-h-[560px] p-2">
              <div
                ref={imageContainerRef}
                onClick={handleCanvasClick}
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDropOnCanvas}
                style={{ width: `${zoom * 100}%` }}
                className={`relative mx-auto select-none ${
                  placingDevice || placingCustomMode ? 'cursor-crosshair' : 'cursor-default'
                }`}
              >
                <img
                  src={activePlan.imageDataUrl}
                  alt={activePlan.name}
                  draggable={false}
                  className="w-full h-auto block rounded"
                />

                {/* Device Markers Layer */}
                {activeMarkers.map((marker, idx) => {
                  const conv =
                    activeConventions.find(c => c.id === marker.conventionId) ||
                    activeConventions[0];
                  const markerColor = conv?.color || '#06b6d4';
                  const isSelected = selectedMarkerId === marker.id;

                  return (
                    <div
                      key={marker.id}
                      style={{
                        left: `${marker.xPercent}%`,
                        top: `${marker.yPercent}%`
                      }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedMarkerId(marker.id);
                        setDraggingMarkerId(marker.id);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedMarkerId(marker.id);
                      }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 z-10 group cursor-grab active:cursor-grabbing"
                      title={`${marker.ip} · ${marker.host} (${conv?.label || 'Equipo'}) — Arrastra para mover`}
                    >
                      <div
                        style={{
                          backgroundColor: markerColor,
                          boxShadow: isSelected
                            ? `0 0 0 3px #0f172a, 0 0 0 5px #f8fafc`
                            : `0 0 0 2px #0f172a, 0 2px 6px rgba(0,0,0,0.65)`
                        }}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-white transition-transform group-hover:scale-110 relative"
                      >
                        <SymbolIcon symbol={conv?.symbol || 'pin'} className="h-3.5 w-3.5" />
                        <span className="absolute -top-1.5 -right-1.5 bg-slate-950 text-white border border-slate-600 text-[9px] font-mono font-bold w-4 h-4 rounded-full flex items-center justify-center tabular-nums">
                          {idx + 1}
                        </span>
                      </div>

                      {showMarkerLabels && (
                        <div
                          style={{ borderColor: markerColor }}
                          className="mt-1 px-1.5 py-0.5 rounded bg-slate-950/90 border text-[10px] font-mono text-slate-100 whitespace-nowrap shadow-md text-center"
                        >
                          <span className="font-bold text-cyan-300">{marker.ip}</span>
                          {marker.host && (
                            <span className="text-slate-300"> · {marker.host.slice(0, 16)}</span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Selected Marker Inspector Panel */}
          {selectedMarker && (
            <div className="bg-slate-950/90 border border-cyan-500/40 rounded-md p-3.5 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div className="flex items-center gap-2 font-bold text-cyan-300">
                  <Move className="h-4 w-4 text-cyan-400" />
                  <span>Dispositivo en Plano: {selectedMarker.ip} · {selectedMarker.host}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      updateActivePlan(p => ({
                        ...p,
                        markers: p.markers.filter(m => m.id !== selectedMarker.id)
                      }));
                      setSelectedMarkerId(null);
                      onAddLog(`Marcador ${selectedMarker.ip} retirado del plano.`, 'info');
                    }}
                    className="text-rose-400 hover:text-rose-300 text-xs flex items-center gap-1 px-2 py-1 rounded bg-rose-950/30 border border-rose-900/50 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Quitar del plano</span>
                  </button>
                  <button
                    onClick={() => setSelectedMarkerId(null)}
                    className="text-slate-400 hover:text-white p-1 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Convención Asignada
                  </label>
                  <select
                    value={selectedMarker.conventionId}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateActivePlan(p => ({
                        ...p,
                        markers: p.markers.map(m =>
                          m.id === selectedMarker.id ? { ...m, conventionId: val } : m
                        )
                      }));
                    }}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100 focus:outline-hidden focus:border-cyan-500"
                  >
                    {activeConventions.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Nota / Ubicación Exacta en el Plano
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={selectedMarker.note || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateActivePlan(p => ({
                          ...p,
                          markers: p.markers.map(m =>
                            m.id === selectedMarker.id ? { ...m, note: val } : m
                          )
                        }));
                      }}
                      placeholder="Ej: Columna B3, Pared Norte, Altura 2.5m"
                      className="flex-1 bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100 focus:outline-hidden focus:border-cyan-500"
                    />
                    {selectedMarker.deviceId && onUpdateDeviceLocation && (
                      <button
                        onClick={() => {
                          if (selectedMarker.note?.trim()) {
                            onUpdateDeviceLocation(selectedMarker.deviceId!, selectedMarker.note.trim());
                          }
                        }}
                        disabled={!selectedMarker.note?.trim()}
                        className="bg-cyan-500/20 hover:bg-cyan-500/30 disabled:opacity-40 text-cyan-300 border border-cyan-500/40 px-2.5 py-1.5 rounded text-[11px] font-semibold cursor-pointer shrink-0"
                        title="Guardar esta nota también como ubicación física del dispositivo en la tabla de auditoría"
                      >
                        Sincronizar
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (3 cols): CONVENTIONS LEGEND (WHAT EACH SYMBOL MEANS) */}
        <div className="xl:col-span-3 bg-slate-900/50 border border-slate-800 rounded-md p-3.5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider font-mono flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-amber-400" />
              <span>Convenciones ({activeConventions.length})</span>
            </h3>
            <button
              onClick={handleOpenNewConvention}
              className="bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 px-2 py-1 rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>Nueva</span>
            </button>
          </div>

          <p className="text-[11px] text-slate-400 leading-snug">
            Defina cada convención visual y escriba qué significa para que quede documentado en el plano y en los reportes PDF.
          </p>

          <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
            {activeConventions.map((conv) => {
              const usageCount = activeMarkers.filter(m => m.conventionId === conv.id).length;
              const isActiveForPlacement = activeConventionId === conv.id;
              return (
                <div
                  key={conv.id}
                  onClick={() => setActiveConventionId(conv.id)}
                  className={`p-2.5 rounded border text-xs cursor-pointer transition-colors ${
                    isActiveForPlacement
                      ? 'bg-slate-950 border-amber-500/50'
                      : 'bg-slate-950/60 border-slate-800/80 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        style={{ backgroundColor: conv.color }}
                        className="w-6 h-6 rounded-full flex items-center justify-center text-white shrink-0 border border-white/20"
                      >
                        <SymbolIcon symbol={conv.symbol} className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-slate-100 truncate">{conv.label}</div>
                        <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                          {usageCount} {usageCount === 1 ? 'equipo' : 'equipos'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => handleOpenEditConvention(conv)}
                        className="p-1 text-slate-400 hover:text-cyan-400 rounded hover:bg-slate-800 cursor-pointer"
                        title="Editar convención y significado"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => handleDeleteConvention(conv.id)}
                        className="p-1 text-slate-500 hover:text-rose-400 rounded hover:bg-slate-800 cursor-pointer"
                        title="Eliminar convención"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                    {conv.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* PLACED DEVICES SUMMARY TABLE */}
      {activeMarkers.length > 0 && (
        <div className="bg-slate-900/50 border border-slate-800 rounded-md overflow-hidden">
          <div className="px-4 py-3 bg-[#0B1120] border-b border-slate-800 flex items-center justify-between">
            <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider font-mono">
              Resumen de Dispositivos Ubicados en "{activePlan.name}" ({activeMarkers.length})
            </h4>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0B1120]/60 text-slate-400 text-[10px] font-mono border-b border-slate-800 uppercase">
                  <th className="p-2.5">#</th>
                  <th className="p-2.5">Convención</th>
                  <th className="p-2.5">Dirección IP</th>
                  <th className="p-2.5">Host / Equipo</th>
                  <th className="p-2.5">Significado de Convención</th>
                  <th className="p-2.5">Nota / Ubicación Exacta</th>
                  <th className="p-2.5 text-center">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40 text-slate-300">
                {activeMarkers.map((m, idx) => {
                  const conv = activeConventions.find(c => c.id === m.conventionId) || activeConventions[0];
                  return (
                    <tr
                      key={m.id}
                      onClick={() => setSelectedMarkerId(m.id)}
                      className={`hover:bg-slate-800/30 cursor-pointer ${
                        selectedMarkerId === m.id ? 'bg-cyan-950/20' : ''
                      }`}
                    >
                      <td className="p-2.5 font-mono font-bold text-slate-400 tabular-nums">{idx + 1}</td>
                      <td className="p-2.5">
                        <div className="flex items-center gap-2">
                          <span
                            style={{ backgroundColor: conv?.color || '#06b6d4' }}
                            className="w-5 h-5 rounded-full flex items-center justify-center text-white shrink-0"
                          >
                            <SymbolIcon symbol={conv?.symbol || 'pin'} className="h-3 w-3" />
                          </span>
                          <span className="font-semibold text-slate-200">{conv?.label || 'Equipo'}</span>
                        </div>
                      </td>
                      <td className="p-2.5 font-mono text-cyan-400 font-bold tabular-nums">{m.ip}</td>
                      <td className="p-2.5 font-medium text-slate-200">{m.host}</td>
                      <td className="p-2.5 text-slate-400 max-w-xs truncate" title={conv?.description}>
                        {conv?.description || '—'}
                      </td>
                      <td className="p-2.5 text-amber-300 font-mono text-[11px]">{m.note || '—'}</td>
                      <td className="p-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => {
                            updateActivePlan(p => ({
                              ...p,
                              markers: p.markers.filter(mk => mk.id !== m.id)
                            }));
                            if (selectedMarkerId === m.id) setSelectedMarkerId(null);
                          }}
                          className="p-1 text-slate-500 hover:text-rose-400 rounded cursor-pointer"
                          title="Eliminar marcador del plano"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: CREATE / EDIT CONVENTION */}
      {showConventionForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <form
            onSubmit={handleSaveConvention}
            className="bg-[#0b1120] border border-amber-500/40 rounded-lg max-w-md w-full p-5 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <h4 className="text-sm font-bold text-amber-300 flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-amber-400" />
                <span>{editingConventionId ? 'Editar Convención del Plano' : 'Nueva Convención del Plano'}</span>
              </h4>
              <button
                type="button"
                onClick={() => setShowConventionForm(false)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Nombre de la Convención *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={convForm.label}
                  onChange={(e) => setConvForm({ ...convForm, label: e.target.value })}
                  placeholder="Ej: Switch PoE 24 Puertos / Toma RJ45 Doble"
                  className="w-full bg-slate-950 border border-slate-800 focus:border-amber-400 rounded px-3 py-2 text-slate-100 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Qué quiere decir / Significado *
                </label>
                <textarea
                  required
                  rows={3}
                  value={convForm.description}
                  onChange={(e) => setConvForm({ ...convForm, description: e.target.value })}
                  placeholder="Explique qué representa este símbolo en el plano arquitectónico..."
                  className="w-full bg-slate-950 border border-slate-800 focus:border-amber-400 rounded px-3 py-2 text-slate-100 focus:outline-hidden resize-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1.5">
                  Símbolo / Icono en el Plano
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {SYMBOL_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setConvForm({ ...convForm, symbol: opt.id })}
                      className={`p-2 rounded border flex flex-col items-center gap-1 cursor-pointer transition-colors ${
                        convForm.symbol === opt.id
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <SymbolIcon symbol={opt.id} className="h-4 w-4" />
                      <span className="text-[10px]">{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1.5">
                  Color Identificativo
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {COLOR_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setConvForm({ ...convForm, color: hex })}
                      style={{ backgroundColor: hex }}
                      className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                        convForm.color === hex ? 'ring-2 ring-white scale-110' : 'opacity-80 hover:opacity-100'
                      }`}
                    />
                  ))}
                  <input
                    type="color"
                    value={convForm.color}
                    onChange={(e) => setConvForm({ ...convForm, color: e.target.value })}
                    className="w-7 h-7 bg-transparent border-0 cursor-pointer"
                    title="Elegir color personalizado"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setShowConventionForm(false)}
                className="bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold px-3.5 py-2 rounded cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-4 py-2 rounded cursor-pointer"
              >
                Guardar Convención
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: ADD CUSTOM POINT / DEVICE ON FLOOR PLAN */}
      {pendingCustomCoords && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <form
            onSubmit={handleSaveCustomMarker}
            className="bg-[#0b1120] border border-cyan-500/40 rounded-lg max-w-md w-full p-5 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <h4 className="text-sm font-bold text-cyan-300 flex items-center gap-2">
                <MapPin className="h-4 w-4 text-cyan-400" />
                <span>Ubicar Punto / Equipo Manual en el Plano</span>
              </h4>
              <button
                type="button"
                onClick={() => setPendingCustomCoords(null)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Nombre del Equipo o Punto *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={customMarkerForm.host}
                  onChange={(e) => setCustomMarkerForm({ ...customMarkerForm, host: e.target.value })}
                  placeholder="Ej: Switch Piso 2 / Cámara Entrada Principal"
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded px-3 py-2 text-slate-100 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Dirección IP (Opcional)
                </label>
                <input
                  type="text"
                  value={customMarkerForm.ip}
                  onChange={(e) => setCustomMarkerForm({ ...customMarkerForm, ip: e.target.value })}
                  placeholder="Ej: 192.168.1.20"
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded px-3 py-2 text-slate-100 font-mono focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Convención
                </label>
                <select
                  value={customMarkerForm.conventionId}
                  onChange={(e) => setCustomMarkerForm({ ...customMarkerForm, conventionId: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded px-3 py-2 text-slate-100 focus:outline-hidden"
                >
                  {activeConventions.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Nota de Ubicación Física
                </label>
                <input
                  type="text"
                  value={customMarkerForm.note}
                  onChange={(e) => setCustomMarkerForm({ ...customMarkerForm, note: e.target.value })}
                  placeholder="Ej: Rack Norte, Puerto 12"
                  className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded px-3 py-2 text-slate-100 focus:outline-hidden"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setPendingCustomCoords(null)}
                className="bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold px-3.5 py-2 rounded cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold px-4 py-2 rounded cursor-pointer"
              >
                Colocar en Plano
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
