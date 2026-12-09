import React, { useState, useEffect, useRef } from 'react';
import { 
  RefreshCw, DownloadCloud, CheckCircle2, AlertTriangle, 
  History, Server, Activity, Terminal, ArrowRight, 
  Clock, ShieldCheck, Check, Layers, Cpu, HelpCircle, AlertCircle
} from 'lucide-react';
import { apiFetch } from '../utils/apiAuthInterceptor';

interface SystemUpdatesPanelProps {
  onAddLog: (msg: string, type: 'success' | 'info' | 'warning' | 'error') => void;
  onVersionUpdate?: (newVersion: string) => void;
}

interface UpdateHistoryItem {
  id: string;
  version: string;
  channel: string;
  status: 'completed' | 'failed' | 'pending';
  date: string;
  changelog: string[];
  notes: string;
}

interface EnvironmentInfo {
  nodeVersion: string;
  platform: string;
  arch: string;
  uptime: number;
  cpuCount: number;
  totalMemoryGB: string;
  freeMemoryGB: string;
}

interface SystemChecks {
  usersDbWritable: boolean;
  updatesHistoryWritable: boolean;
  expressPort: number;
  expressListening: boolean;
  pingBinaryAvailable: boolean;
  socketStatsBinaryAvailable: boolean;
  nmapBinaryAvailable: boolean;
}

interface UpdateTask {
  status: 'idle' | 'downloading' | 'verifying' | 'extracting' | 'applying' | 'restarting' | 'completed' | 'failed';
  progress: number;
  targetVersion: string;
  channel: string;
  error?: string;
  logs: string[];
}

export default function SystemUpdatesPanel({ onAddLog, onVersionUpdate }: SystemUpdatesPanelProps) {
  const [activeTab, setActiveTab] = useState<'panel' | 'historial' | 'diagnostico_entorno'>('panel');
  const [currentVersion, setCurrentVersion] = useState<string>('1.3.2');
  const [releaseDate, setReleaseDate] = useState<string | null>(null);
  const [gitInfo, setGitInfo] = useState<{ branch: string | null; commit: string | null }>({ branch: null, commit: null });
  const [systemChecks, setSystemChecks] = useState<SystemChecks | null>(null);
  const [envInfo, setEnvInfo] = useState<EnvironmentInfo | null>(null);
  const [updateHistory, setUpdateHistory] = useState<UpdateHistoryItem[]>([]);
  
  const [selectedChannel, setSelectedChannel] = useState<'stable' | 'beta' | 'developer'>(() => {
    return (localStorage.getItem('redmonitor_update_channel') as 'stable' | 'beta' | 'developer') || 'stable';
  });

  const [checking, setChecking] = useState<boolean>(false);
  const [updateAvailable, setUpdateAvailable] = useState<boolean>(false);
  const [latestUpdateInfo, setLatestUpdateInfo] = useState<any | null>(null);
  const [updateChecked, setUpdateChecked] = useState<boolean>(false);

  const [updating, setUpdating] = useState<boolean>(false);
  const [updateTask, setUpdateTask] = useState<UpdateTask>({
    status: 'idle',
    progress: 0,
    targetVersion: '',
    channel: '',
    logs: []
  });

  const terminalEndRef = useRef<HTMLDivElement>(null);
  const pollingIntervalRef = useRef<any>(null);

  // Load current version and stats
  const fetchVersionAndStats = async () => {
    try {
      const res = await apiFetch('/api/system/version');
      const data = await res.json();
      if (data) {
        if (data.version) {
          setCurrentVersion(data.version);
          if (onVersionUpdate) {
            onVersionUpdate(data.version);
          }
        }
        if ('releaseDate' in data) setReleaseDate(data.releaseDate);
        if (data.git) setGitInfo(data.git);
        if (data.checks) setSystemChecks(data.checks);
        if (data.environment) {
          setEnvInfo(data.environment);
        }
        if (data.history) {
          setUpdateHistory(data.history);
        }
      }
    } catch (err) {
      console.error("Error loading system version details:", err);
    }
  };

  useEffect(() => {
    fetchVersionAndStats();
    const timer = setInterval(fetchVersionAndStats, 10000);
    return () => {
      clearInterval(timer);
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
      }
    };
  }, []);

  // Scroll to bottom of install console logs
  useEffect(() => {
    if (terminalEndRef.current) {
      terminalEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [updateTask.logs]);

  // Check for updates
  const handleCheckUpdates = async (channelOverride?: 'stable' | 'beta' | 'developer') => {
    setChecking(true);
    setUpdateChecked(false);
    const targetChannel = channelOverride || selectedChannel;
    localStorage.setItem('redmonitor_update_channel', targetChannel);

    try {
      const res = await apiFetch(`/api/system/check-updates?channel=${targetChannel}`);
      const data = await res.json();
      setChecking(false);
      setUpdateChecked(true);
      if (data) {
        setUpdateAvailable(!!data.available);
        setLatestUpdateInfo(data);
        if (data.available) {
          onAddLog(`✨ Nueva actualización detectada: versión v${data.latestVersion} disponible en el canal ${targetChannel}`, 'info');
        } else {
          onAddLog(data.notes || `✅ Sistema en v${currentVersion} (${targetChannel}).`, 'success');
        }
      }
    } catch {
      setChecking(false);
      onAddLog('Error al consultar estado de actualizaciones', 'error');
    }
  };

  // Start polling update status
  const startStatusPolling = () => {
    if (pollingIntervalRef.current) clearInterval(pollingIntervalRef.current);

    pollingIntervalRef.current = setInterval(async () => {
      try {
        const res = await apiFetch('/api/system/update-status');
        const task: UpdateTask = await res.json();
        setUpdateTask(task);

        if (task.status === 'completed') {
          clearInterval(pollingIntervalRef.current);
          setUpdating(false);
          setUpdateAvailable(false);
          onAddLog(`🎉 ¡Actualización instalada con éxito! Nueva versión v${task.targetVersion} activa.`, 'success');
          fetchVersionAndStats();
        } else if (task.status === 'failed' || task.status === 'idle') {
          clearInterval(pollingIntervalRef.current);
          setUpdating(false);
          if (task.error) {
            onAddLog(`❌ Error durante el proceso de actualización: ${task.error}`, 'error');
          }
        }
      } catch (err) {
        console.error("Error polling update status:", err);
      }
    }, 500);
  };

  // Trigger system update
  const handleInstallUpdate = async () => {
    if (!latestUpdateInfo) return;
    
    setUpdating(true);
    try {
      const res = await apiFetch('/api/system/trigger-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: latestUpdateInfo.latestVersion,
          channel: latestUpdateInfo.channel
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setUpdating(false);
        onAddLog(data.error || `Actualización remota no disponible (HTTP ${res.status}).`, 'warning');
        return;
      }
      if (data && (data.status === 'started' || data.status === 'busy')) {
        setUpdateTask(data.task);
        startStatusPolling();
      } else {
        setUpdating(false);
      }
    } catch {
      setUpdating(false);
      onAddLog('Error al enviar solicitud de actualización al servidor', 'error');
    }
  };

  // Format uptime
  const formatUptime = (seconds: number) => {
    const days = Math.floor(seconds / (3600 * 24));
    const hrs = Math.floor((seconds % (3600 * 24)) / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hrs > 0) parts.push(`${hrs}h`);
    if (mins > 0) parts.push(`${mins}m`);
    parts.push(`${secs}s`);
    return parts.join(' ');
  };

  return (
    <div className="space-y-6" id="system-updates-module">
      
      {/* Mini top tabs */}
      <div className="flex border-b border-slate-800/80 bg-slate-950/30 p-1 rounded-lg max-w-md">
        <button
          onClick={() => setActiveTab('panel')}
          className={`flex-1 py-1.5 text-center rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            activeTab === 'panel'
              ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 shadow-xs'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${updating ? 'animate-spin' : ''}`} />
          <span>Actualización</span>
        </button>

        <button
          onClick={() => setActiveTab('historial')}
          className={`flex-1 py-1.5 text-center rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            activeTab === 'historial'
              ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 shadow-xs'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <History className="h-3.5 w-3.5" />
          <span>Historial ({updateHistory.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('diagnostico_entorno')}
          className={`flex-1 py-1.5 text-center rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            activeTab === 'diagnostico_entorno'
              ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 shadow-xs'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Server className="h-3.5 w-3.5" />
          <span>Entorno</span>
        </button>
      </div>

      {/* VIEW PANEL */}
      {activeTab === 'panel' && (
        <div className="space-y-5 animate-fade-in">
          
          {/* Main Version status banner */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            
            {/* Version Card */}
            <div className="glass-panel p-5 rounded-lg border border-slate-800/80 relative overflow-hidden flex flex-col justify-between">
              <div className="absolute top-0 right-0 p-4 text-cyan-500/5">
                <Layers className="h-16 w-16" />
              </div>
              <div className="space-y-1">
                <span className="text-[9px] uppercase tracking-wider font-mono text-slate-500 block">VERSIÓN DEL SISTEMA</span>
                <div className="flex items-baseline gap-2">
                  <h3 className="text-3xl font-black text-white font-mono tracking-tight">v{currentVersion}</h3>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[9px] font-bold font-mono uppercase tracking-wide">
                    Estable
                  </span>
                </div>
              </div>
              <div className="pt-4 border-t border-slate-850 flex items-center justify-between text-[11px] text-slate-400">
                <span className="flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 text-slate-500" />
                  Paquete: {releaseDate || 'Actual'}
                </span>
                <span className="text-[10px] bg-slate-900 border border-slate-800 px-1.5 py-0.5 rounded font-mono text-slate-400">
                  {gitInfo.commit ? `GIT ${gitInfo.commit}` : 'LOCAL'}
                </span>
              </div>
            </div>

            {/* Selected Channel Card */}
            <div className="glass-panel p-5 rounded-lg border border-slate-800/80 relative overflow-hidden flex flex-col justify-between">
              <div className="space-y-2">
                <span className="text-[9px] uppercase tracking-wider font-mono text-slate-500 block">CANAL DE ACTUALIZACIÓN</span>
                
                <div className="flex flex-col gap-1">
                  <select
                    disabled={checking || updating}
                    value={selectedChannel}
                    onChange={(e) => {
                      const chan = e.target.value as 'stable' | 'beta' | 'developer';
                      setSelectedChannel(chan);
                      handleCheckUpdates(chan);
                    }}
                    className="bg-slate-950 text-slate-200 border border-slate-800 rounded px-2.5 py-1.5 text-xs font-bold focus:outline-hidden focus:border-cyan-500 cursor-pointer w-full"
                  >
                    <option value="stable">🚀 Estable (Producción Recomendado)</option>
                    <option value="beta">⚡ Beta (Acceso Anticipado / Pruebas)</option>
                    <option value="developer">🛠️ Developer (Experimental / Alphas)</option>
                  </select>
                  <p className="text-[10px] text-slate-400 italic">
                    {selectedChannel === 'stable' && "Canal seguro. Lanzamientos estables."}
                    {selectedChannel === 'beta' && "Canal de pruebas para laboratorio."}
                    {selectedChannel === 'developer' && "Canal de compilación directa."}
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-850 flex items-center justify-end">
                <button
                  disabled={checking || updating}
                  onClick={() => handleCheckUpdates()}
                  className="bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 font-bold border border-cyan-500/30 text-xs py-1 px-3.5 rounded transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
                  {checking ? 'Consultando...' : 'Verificar estado'}
                </button>
              </div>
            </div>

            {/* Integration check banner */}
            <div className="glass-panel p-5 rounded-lg border border-slate-800/80 relative overflow-hidden flex flex-col justify-between">
              <div className="space-y-1">
                <span className="text-[9px] uppercase tracking-wider font-mono text-slate-500 block">ESTADO VERIFICADO DEL HOST</span>
                <div className="space-y-1.5 pt-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400 flex items-center gap-1"><ShieldCheck className={`h-3.5 w-3.5 ${systemChecks?.pingBinaryAvailable ? 'text-emerald-400' : 'text-amber-400'}`} /> Utilidad Ping ICMP</span>
                    <span className={`font-mono font-bold ${systemChecks?.pingBinaryAvailable ? 'text-emerald-400' : 'text-amber-400'}`}>
                      {systemChecks ? (systemChecks.pingBinaryAvailable ? 'Disponible' : 'Ausente') : '...'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400 flex items-center gap-1"><ShieldCheck className={`h-3.5 w-3.5 ${systemChecks?.socketStatsBinaryAvailable ? 'text-emerald-400' : 'text-amber-400'}`} /> Inspección Sockets</span>
                    <span className={`font-mono font-bold ${systemChecks?.socketStatsBinaryAvailable ? 'text-emerald-400' : 'text-amber-400'}`}>
                      {systemChecks ? (systemChecks.socketStatsBinaryAvailable ? 'Disponible' : 'Ausente') : '...'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400 flex items-center gap-1"><ShieldCheck className={`h-3.5 w-3.5 ${systemChecks?.usersDbWritable ? 'text-emerald-400' : 'text-rose-400'}`} /> Persistencia Local</span>
                    <span className={`font-mono font-bold ${systemChecks?.usersDbWritable ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {systemChecks ? (systemChecks.usersDbWritable ? 'Escribible' : 'Solo lectura') : '...'}
                    </span>
                  </div>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-850 text-[10px] text-slate-500 text-right font-mono">
                {gitInfo.branch ? `Rama: ${gitInfo.branch}` : `Puerto Express: ${systemChecks?.expressPort || 3000}`}
              </div>
            </div>

          </div>

          {/* ACTIVE UPDATING LOG PANEL (Only displayed when actively upgrading) */}
          {updating && (
            <div className="glass-panel p-5 rounded-lg border border-cyan-500/30 bg-slate-950/40 space-y-4 shadow-[0_0_20px_rgba(6,182,212,0.05)] animate-slide-up">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <RefreshCw className="h-4 w-4 text-cyan-400 animate-spin" />
                    <h4 className="text-sm font-bold text-white uppercase tracking-wider">INSTALANDO PARCHE EN CALIENTE</h4>
                  </div>
                  <p className="text-xs text-slate-400">
                    Sustituyendo binarios principales para la versión <span className="text-cyan-400 font-mono font-bold">v{updateTask.targetVersion}</span> ({updateTask.channel})
                  </p>
                </div>
                <div className="text-right font-mono">
                  <span className="text-xs text-slate-500">Estado:</span>{' '}
                  <span className="text-xs font-bold text-cyan-400 uppercase">
                    {updateTask.status === 'downloading' && 'Descargando'}
                    {updateTask.status === 'verifying' && 'Verificando firmas'}
                    {updateTask.status === 'extracting' && 'Extrayendo'}
                    {updateTask.status === 'applying' && 'Aplicando parches'}
                    {updateTask.status === 'restarting' && 'Reiniciando express'}
                    {updateTask.status === 'completed' && 'Completado'}
                  </span>
                </div>
              </div>

              {/* Progress bar container */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-mono">
                  <span className="text-slate-400">Procesando cola de instalación...</span>
                  <span className="text-cyan-400 font-bold">{updateTask.progress}%</span>
                </div>
                <div className="w-full bg-slate-900 rounded-full h-2.5 overflow-hidden border border-slate-800">
                  <div 
                    className="bg-cyan-500 h-full rounded-full transition-all duration-300 relative overflow-hidden"
                    style={{ width: `${updateTask.progress}%` }}
                  >
                    <div className="absolute inset-0 bg-linear-to-r from-transparent via-white/20 to-transparent animate-pulse" />
                  </div>
                </div>
              </div>

              {/* Terminal Logs Container */}
              <div className="space-y-1.5">
                <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                  <Terminal className="h-3 w-3 text-cyan-400" />
                  Consola de Instalación en tiempo real:
                </span>
                <div className="bg-slate-950 border border-slate-850 rounded-md p-3.5 font-mono text-[11px] text-slate-350 space-y-1.5 h-48 overflow-y-auto shadow-inner select-text">
                  {updateTask.logs.map((log, i) => (
                    <div key={i} className="leading-relaxed border-l-2 border-slate-800/40 pl-2">
                      {log.includes('error') || log.includes('Error') ? (
                        <span className="text-rose-400">{log}</span>
                      ) : log.includes('¡Actualización') || log.includes('éxito') ? (
                        <span className="text-emerald-400 font-bold">{log}</span>
                      ) : log.includes('Descargando') || log.includes('Sustituyendo') ? (
                        <span className="text-cyan-300">{log}</span>
                      ) : (
                        <span>{log}</span>
                      )}
                    </div>
                  ))}
                  <div ref={terminalEndRef} />
                </div>
              </div>
            </div>
          )}

          {/* UPDATE CHECKED RESULTS SCREEN */}
          {updateChecked && !updating && (
            <div className="animate-fade-in">
              {updateAvailable ? (
                /* UPDATE IS AVAILABLE VIEW */
                <div className="border border-cyan-500/30 bg-cyan-950/5 rounded-lg p-5 space-y-4">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-slate-850 pb-4">
                    <div className="flex items-start gap-3">
                      <div className="p-2.5 bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 rounded-lg">
                        <DownloadCloud className="h-6 w-6 animate-bounce" />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm font-bold text-white font-display">¡NUEVO PARCHE DEL SISTEMA DETECTADO!</h4>
                          <span className={`px-2 py-0.5 text-[9px] font-mono font-bold rounded uppercase ${
                            latestUpdateInfo.severity === 'critical' ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30' :
                            latestUpdateInfo.severity === 'high' ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' :
                            'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30'
                          }`}>
                            Prioridad: {latestUpdateInfo.severity === 'critical' ? 'Crítica' : latestUpdateInfo.severity === 'high' ? 'Alta' : 'Media'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400">
                          La versión <strong className="text-white font-mono">v{latestUpdateInfo.latestVersion}</strong> está disponible para descarga e instalación en caliente.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col text-left md:text-right text-xs text-slate-400 font-mono">
                      <span>Tamaño: <strong className="text-white">{latestUpdateInfo.size}</strong></span>
                      <span>Lanzamiento: <strong className="text-white">{latestUpdateInfo.releaseDate}</strong></span>
                    </div>
                  </div>

                  {/* Notes / description */}
                  <div className="bg-slate-950/60 p-4 rounded border border-slate-900 space-y-3.5">
                    <div className="space-y-1">
                      <h5 className="text-xs font-bold text-slate-300 font-sans uppercase tracking-wider">Notas de Lanzamiento:</h5>
                      <p className="text-xs text-slate-400 italic">"{latestUpdateInfo.notes}"</p>
                    </div>

                    <div className="space-y-2">
                      <h5 className="text-xs font-bold text-slate-300 font-sans uppercase tracking-wider">Lista de cambios y parches:</h5>
                      <ul className="space-y-1.5">
                        {latestUpdateInfo.changelog.map((change: string, idx: number) => (
                          <li key={idx} className="text-xs text-slate-400 flex items-start gap-2 leading-relaxed">
                            <span className="text-cyan-400 font-bold mt-0.5">•</span>
                            <span>{change}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Action CTA buttons */}
                  <div className="flex justify-end gap-3 pt-2">
                    <button
                      onClick={() => setUpdateChecked(false)}
                      className="bg-slate-900 hover:bg-slate-850 text-slate-400 hover:text-slate-200 border border-slate-800 text-xs font-bold py-2 px-4 rounded transition-all cursor-pointer"
                    >
                      Omitir por ahora
                    </button>
                    <button
                      onClick={handleInstallUpdate}
                      className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-xs py-2 px-5 rounded transition-all flex items-center gap-2 cursor-pointer shadow-md shadow-cyan-500/10 hover:shadow-cyan-400/20"
                    >
                      <DownloadCloud className="h-4 w-4" />
                      Descargar e Instalar en Caliente
                    </button>
                  </div>
                </div>
              ) : (
                /* NO UPDATE AVAILABLE VIEW */
                <div className="border border-emerald-500/20 bg-emerald-950/5 rounded-lg p-5 space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-emerald-500/15 border border-emerald-500/20 text-emerald-400 rounded-lg">
                      <CheckCircle2 className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <h4 className="text-sm font-bold text-white font-sans uppercase">
                        {latestUpdateInfo?.updateSource === 'remote_manifest' ? 'SISTEMA ACTUALIZADO' : 'COMPILACIÓN LOCAL VERIFICADA'}
                      </h4>
                      <p className="text-xs text-slate-400">
                        Canal consultado: <span className="text-white font-bold font-mono uppercase">{latestUpdateInfo?.channel}</span> • Versión activa: <strong className="font-mono text-slate-200">v{currentVersion}</strong>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {latestUpdateInfo?.notes || 'Sin servidor de manifiesto remoto configurado.'}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* GENERAL INFO BANNER */}
          {!updating && !updateChecked && (
            <div className="border border-slate-800/80 bg-slate-950/20 rounded-lg p-5 flex items-start gap-3.5">
              <div className="p-2 bg-slate-900 border border-slate-800 text-cyan-400 rounded-sm mt-0.5">
                <HelpCircle className="h-4 w-4" />
              </div>
              <div className="space-y-1">
                <h4 className="text-xs font-bold text-white uppercase tracking-wider font-sans">Control de Versión y Diagnóstico Real del Host</h4>
                <p className="text-[11px] text-slate-400 leading-relaxed max-w-4xl">
                  Este panel inspecciona la versión real de <code className="text-slate-300">package.json</code>, el estado de escritura del almacenamiento de sesión/usuarios y la disponibilidad de binarios de red en el sistema operativo anfitrión. Si se configura <code className="text-slate-300">REDMONITOR_UPDATE_MANIFEST_URL</code>, consulta el manifiesto HTTPS remoto.
                </p>
              </div>
            </div>
          )}

        </div>
      )}

      {/* VIEW HISTORIAL */}
      {activeTab === 'historial' && (
        <div className="space-y-5 animate-fade-in">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
              <History className="h-4 w-4 text-cyan-400" />
              Historial del Control de Versiones
            </h3>
            <p className="text-xs text-slate-400">
              Auditoría cronológica de parches de red, optimizaciones y compilaciones instaladas en este host local.
            </p>
          </div>

          {/* HISTORIAL TIMELINE */}
          <div className="relative border-l-2 border-slate-800 ml-4 pl-6 space-y-6 pt-2 pb-2">
            
            {updateHistory.length === 0 ? (
              <div className="text-center text-slate-500 text-xs italic py-6">
                No hay historial de versiones registrado en este sistema.
              </div>
            ) : (
              [...updateHistory].reverse().map((item, idx) => (
                <div key={item.id || idx} className="relative group">
                  
                  {/* Glowing marker indicator */}
                  <div className={`absolute -left-[31px] top-1 w-4 h-4 rounded-full border-2 ${
                    idx === 0 
                      ? 'bg-cyan-400 border-cyan-400 shadow-[0_0_8px_rgba(6,182,212,0.6)] animate-pulse' 
                      : 'bg-[#0B1120] border-slate-700'
                  }`} />

                  {/* Log body card */}
                  <div className="glass-panel p-4 rounded-lg border border-slate-800/80 space-y-3.5 hover:border-slate-700 transition-colors duration-200">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-850 pb-2.5">
                      <div className="flex items-center gap-2">
                        <strong className="text-sm font-mono text-white">v{item.version}</strong>
                        {idx === 0 && (
                          <span className="bg-cyan-500/10 text-cyan-400 text-[9px] font-bold px-1.5 py-0.5 rounded font-mono border border-cyan-500/20 uppercase tracking-wider">
                            Versión Activa
                          </span>
                        )}
                        <span className="bg-slate-900 border border-slate-800 text-slate-400 text-[9px] px-1.5 py-0.5 rounded font-mono uppercase tracking-wider">
                          Canal: {item.channel || 'stable'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        {item.date}
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <p className="text-xs text-slate-400 font-mono italic">
                        "{item.notes || 'Actualización realizada correctamente.'}"
                      </p>

                      {item.changelog && item.changelog.length > 0 && (
                        <div className="space-y-1.5 bg-slate-950/40 p-3 rounded border border-slate-900">
                          <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Registros del parche:</span>
                          <ul className="space-y-1">
                            {item.changelog.map((c, i) => (
                              <li key={i} className="text-xs text-slate-400 flex items-start gap-1.5">
                                <span className="text-emerald-400">✓</span>
                                <span>{c}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  </div>

                </div>
              ))
            )}
          </div>

        </div>
      )}

      {/* VIEW DIAGNOSTICO ENTORNO */}
      {activeTab === 'diagnostico_entorno' && (
        <div className="space-y-5 animate-fade-in">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
              <Server className="h-4 w-4 text-cyan-400" />
              Diagnóstico del Entorno Local (Host)
            </h3>
            <p className="text-xs text-slate-400">
              Datos de compilación física, uso de hardware, hilos de ejecución de Node.js y rendimiento de la CPU del servidor.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            
            {/* System Specs Column */}
            <div className="glass-panel p-5 rounded-lg border border-slate-800/80 space-y-4">
              <h4 className="text-xs font-bold text-white uppercase tracking-wider border-b border-slate-850 pb-2">Especificaciones del Host</h4>
              
              <div className="space-y-3.5">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 flex items-center gap-1.5"><Cpu className="h-3.5 w-3.5 text-slate-500" /> CPU Cores</span>
                  <span className="font-mono text-white font-bold">{envInfo?.cpuCount || 'Cargando...'} hilos virtuales</span>
                </div>
                
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 flex items-center gap-1.5"><Layers className="h-3.5 w-3.5 text-slate-500" /> Arquitectura</span>
                  <span className="font-mono text-white font-bold uppercase">{envInfo?.arch || 'Cargando...'}</span>
                </div>

                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 flex items-center gap-1.5"><Server className="h-3.5 w-3.5 text-slate-500" /> Plataforma Operativa</span>
                  <span className="font-mono text-white font-bold uppercase">{envInfo?.platform || 'Cargando...'}</span>
                </div>

                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 flex items-center gap-1.5"><Activity className="h-3.5 w-3.5 text-slate-500" /> Motor de Ejecución</span>
                  <span className="font-mono text-white font-bold">Node.js {envInfo?.nodeVersion || 'Cargando...'}</span>
                </div>

                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 flex items-center gap-1.5"><Clock className="h-3.5 w-3.5 text-slate-500" /> Tiempo de Actividad</span>
                  <span className="font-mono text-cyan-400 font-bold">{envInfo?.uptime ? formatUptime(envInfo.uptime) : 'Cargando...'}</span>
                </div>
              </div>
            </div>

            {/* Hardware Memory Specs */}
            <div className="glass-panel p-5 rounded-lg border border-slate-800/80 space-y-4">
              <h4 className="text-xs font-bold text-white uppercase tracking-wider border-b border-slate-850 pb-2">Memoria Física del Host</h4>
              
              <div className="space-y-4 pt-1.5">
                {envInfo ? (
                  <>
                    <div className="space-y-1.5">
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-slate-400">Memoria Usada / Total</span>
                        <span className="font-mono text-slate-300 font-bold">
                          {(Number(envInfo.totalMemoryGB) - Number(envInfo.freeMemoryGB)).toFixed(2)} GB / {envInfo.totalMemoryGB} GB
                        </span>
                      </div>
                      
                      {/* Bar graph */}
                      <div className="w-full bg-slate-900 rounded-full h-2 overflow-hidden border border-slate-800">
                        <div 
                          className="bg-emerald-500 h-full rounded-full transition-all duration-300"
                          style={{ 
                            width: `${Math.round(((Number(envInfo.totalMemoryGB) - Number(envInfo.freeMemoryGB)) / Number(envInfo.totalMemoryGB)) * 100)}%` 
                          }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3.5 pt-2">
                      <div className="bg-slate-950/50 p-2.5 rounded border border-slate-900/60 text-center">
                        <span className="text-[10px] text-slate-500 block uppercase">Memoria Disponible</span>
                        <strong className="text-sm font-mono text-emerald-400">{envInfo.freeMemoryGB} GB</strong>
                      </div>
                      <div className="bg-slate-950/50 p-2.5 rounded border border-slate-900/60 text-center">
                        <span className="text-[10px] text-slate-500 block uppercase">Porcentaje Libre</span>
                        <strong className="text-sm font-mono text-cyan-400">
                          {Math.round((Number(envInfo.freeMemoryGB) / Number(envInfo.totalMemoryGB)) * 100)}%
                        </strong>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-slate-500 italic text-center py-6">
                    Obteniendo telemetría del host físico...
                  </div>
                )}
              </div>
            </div>

          </div>

          {/* SYSTEM INTEGRITY LOGS */}
          <div className="glass-panel p-5 rounded-lg border border-slate-800/80 space-y-4">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider border-b border-slate-850 pb-2">Comprobaciones Reales del Entorno</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-slate-950/40 p-3 rounded border border-slate-900 flex items-center justify-between text-xs">
                <span className="text-slate-350">Acceso de Escritura (users.json)</span>
                <span className={`font-mono font-bold flex items-center gap-1 ${systemChecks?.usersDbWritable ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {systemChecks ? (systemChecks.usersDbWritable ? 'ESCRIBIBLE' : 'SIN PERMISO') : 'COMPROBANDO...'}
                </span>
              </div>
              <div className="bg-slate-950/40 p-3 rounded border border-slate-900 flex items-center justify-between text-xs">
                <span className="text-slate-350">Acceso de Escritura (updates-history.json)</span>
                <span className={`font-mono font-bold flex items-center gap-1 ${systemChecks?.updatesHistoryWritable ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {systemChecks ? (systemChecks.updatesHistoryWritable ? 'ESCRIBIBLE' : 'SIN PERMISO') : 'COMPROBANDO...'}
                </span>
              </div>
              <div className="bg-slate-950/40 p-3 rounded border border-slate-900 flex items-center justify-between text-xs">
                <span className="text-slate-350">Servidor Backend Express</span>
                <span className={`font-mono font-bold flex items-center gap-1 ${systemChecks?.expressListening ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {systemChecks ? `ESCUCHANDO (${systemChecks.expressPort})` : 'COMPROBANDO...'}
                </span>
              </div>
              <div className="bg-slate-950/40 p-3 rounded border border-slate-900 flex items-center justify-between text-xs">
                <span className="text-slate-350">Binarios OS (ping / ss / nmap)</span>
                <span className="font-mono font-bold text-cyan-400">
                  {systemChecks
                    ? `ping:${systemChecks.pingBinaryAvailable ? 'OK' : 'NO'} | net:${systemChecks.socketStatsBinaryAvailable ? 'OK' : 'NO'} | nmap:${systemChecks.nmapBinaryAvailable ? 'OK' : 'NO'}`
                    : 'COMPROBANDO...'}
                </span>
              </div>
            </div>
          </div>

        </div>
      )}

    </div>
  );
}
