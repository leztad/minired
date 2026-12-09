import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Terminal,
  Trash2,
  ArrowRight,
  CornerDownLeft,
  Info,
  Command,
  Loader2,
  Activity
} from 'lucide-react';
import { Device } from '../types';
import { apiFetch } from '../utils/apiAuthInterceptor';

interface NetworkCMDConsoleProps {
  devices: Device[];
  subnetSegment: string;
}

interface CommandPreset {
  cmd: string;
  description: string;
  category: 'básicos' | 'diagnóstico' | 'avanzados';
  explanation: string;
}

interface TerminalLine {
  text: string;
  type: 'input' | 'output' | 'error' | 'success' | 'info';
}

function normalizeSubnet(rawSegment: string): { base: string; cidr: string } {
  const clean = (rawSegment || '192.168.1.0/24').trim();
  const ipWithoutMask = clean.split('/')[0];
  const parts = ipWithoutMask.split('.');
  const base =
    parts.length >= 3 && parts[0] && parts[1] && parts[2]
      ? `${parts[0]}.${parts[1]}.${parts[2]}`
      : '192.168.1';
  const cidr = clean.includes('/') ? clean : `${base}.0/24`;
  return { base, cidr };
}

function isIpv4Literal(val: string): boolean {
  const parts = val.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

export default function NetworkCMDConsole({ devices, subnetSegment }: NetworkCMDConsoleProps) {
  const { base: subnetBase, cidr: subnetCidr } = useMemo(
    () => normalizeSubnet(subnetSegment),
    [subnetSegment]
  );

  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [inputVal, setInputVal] = useState<string>('');
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [terminalLines, setTerminalLines] = useState<TerminalLine[]>([
    { text: 'RedMonitor Diagnostic Shell [Motor Real ICMP / DNS / OS]', type: 'info' },
    { text: `Subred LAN configurada: ${subnetCidr} (Gateway estimado: ${subnetBase}.1)`, type: 'info' },
    {
      text: 'Todos los comandos ejecutan pruebas reales desde el host del servidor RedMonitor.',
      type: 'success'
    },
    { text: 'Escribe "help" o selecciona un comando preestablecido para iniciar.', type: 'info' },
    { text: '', type: 'info' }
  ]);

  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const commandPresets: CommandPreset[] = useMemo(
    () => [
      {
        cmd: `ping ${subnetBase}.1`,
        description: 'Prueba ICMP real hacia el Gateway de la subred.',
        category: 'diagnóstico',
        explanation:
          'Envía paquetes ICMP Echo Request reales desde el servidor RedMonitor y reporta TTL, IP resuelta y pérdida real de paquetes.'
      },
      {
        cmd: 'ipconfig /all',
        description: 'Muestra las interfaces reales IPv4, MAC, Gateway y DNS del host.',
        category: 'básicos',
        explanation:
          'Consulta el sistema operativo del servidor RedMonitor para listar adaptadores activos, direcciones físicas, máscaras y servidores DNS.'
      },
      {
        cmd: 'arp -a',
        description: 'Lista la caché ARP real del kernel y hosts detectados en LAN.',
        category: 'básicos',
        explanation:
          'Lee la tabla de vecinos ARP del kernel del sistema (/proc/net/arp / ip neigh / arp -a) y muestra adicionalmente los hosts activos en el inventario.'
      },
      {
        cmd: `nmap -sP ${subnetCidr}`,
        description: 'Barrido real de hosts activos en el rango de subred.',
        category: 'diagnóstico',
        explanation:
          'Ejecuta descubrimiento activo sobre la subred sin datos demo forzados, midiendo latencia y resolviendo fabricantes por MAC.'
      },
      {
        cmd: `nmap ${subnetBase}.1`,
        description: 'Escaneo TCP de puertos abiertos en un host específico.',
        category: 'diagnóstico',
        explanation:
          'Comprueba puertos TCP reales (21, 22, 53, 80, 443, 554, 3389, 8080, etc.) y captura banners HTTP/FTP/SSH activos.'
      },
      {
        cmd: 'netstat -an',
        description: 'Muestra sockets TCP/UDP reales y puertos en escucha del servidor.',
        category: 'diagnóstico',
        explanation:
          'Inspecciona en vivo las sesiones de red activas y puertos abiertos en el sistema operativo (vía ss / netstat).'
      },
      {
        cmd: 'tracert 8.8.8.8',
        description: 'Traza saltos reales de capa 3 hasta el destino especificado.',
        category: 'diagnóstico',
        explanation:
          'Ejecuta traceroute/tracert real (o sondeo incremental por TTL) para listar cada router intermedio que responde en ruta.'
      },
      {
        cmd: 'nslookup google.com',
        description: 'Consulta DNS real usando los resolvers activos del sistema.',
        category: 'básicos',
        explanation:
          'Resuelve registros A (IPv4), AAAA (IPv6), CNAME o PTR inversos consultando directamente el DNS configurado en el host.'
      },
      {
        cmd: 'route print',
        description: 'Imprime la tabla real de enrutamiento IPv4 del sistema.',
        category: 'avanzados',
        explanation:
          'Consulta las rutas del kernel (ip -4 route / route print) mostrando destinos, puertas de enlace e interfaces de salida.'
      }
    ],
    [subnetBase, subnetCidr]
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [terminalLines]);

  const appendOutput = (lines: TerminalLine[]) => {
    setTerminalLines((prev) => [...prev, ...lines, { text: '', type: 'output' }]);
  };

  const handleCommandSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isExecuting) return;
    const cleanCmd = inputVal.trim();
    if (!cleanCmd) return;

    setTerminalLines((prev) => [
      ...prev,
      { text: `RedMonitor@${subnetBase}> ${cleanCmd}`, type: 'input' }
    ]);
    setHistory((prev) => [cleanCmd, ...prev.filter((c) => c !== cleanCmd)].slice(0, 50));
    setHistoryIndex(-1);
    setInputVal('');

    void processCommand(cleanCmd);
  };

  const selectCommand = (cmd: string) => {
    setInputVal(cmd);
    setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
  };

  const fetchJsonWithAuth = async (url: string, options?: RequestInit) => {
    const res = await apiFetch(url, options);
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      throw new Error(data?.error || `Error HTTP ${res.status} al ejecutar diagnóstico.`);
    }
    return data;
  };

  const processCommand = async (cmdText: string) => {
    const parts = cmdText.split(/\s+/).filter((p) => p.length > 0);
    const baseCmd = (parts[0] || '').toLowerCase();
    const args = parts.slice(1);
    const arg1 = args[0] || '';

    if (baseCmd === 'cls' || baseCmd === 'clear') {
      setTerminalLines([]);
      return;
    }

    if (baseCmd === 'help') {
      appendOutput([
        { text: '--- COMANDOS REALES SOPORTADOS POR REDMONITOR CMD ---', type: 'info' },
        { text: '  ipconfig [/all] | ifconfig  - Interfaces IPv4 reales, MAC, gateway y DNS del host.', type: 'output' },
        { text: '  ping <IP/Host> [-n N]       - Sonda ICMP real (muestra TTL, pérdidas y latencia).', type: 'output' },
        { text: '  nslookup <Host/IP>          - Resolución DNS real (A, AAAA, CNAME, PTR).', type: 'output' },
        { text: '  tracert <Host/IP>           - Traza real de saltos hacia el destino.', type: 'output' },
        { text: '  arp -a                      - Tabla ARP real del kernel + caché activa LAN.', type: 'output' },
        { text: '  nmap -sP <Subred_CIDR>      - Descubrimiento real de hosts activos en la subred.', type: 'output' },
        { text: '  nmap <IP/Host>              - Escaneo TCP real de puertos abiertos y banners.', type: 'output' },
        { text: '  netstat -an | ss            - Sockets TCP/UDP reales en escucha/conexión.', type: 'output' },
        { text: '  route print                 - Tabla real de enrutamiento IPv4 del sistema.', type: 'output' },
        { text: '  cls / clear                 - Limpia la consola.', type: 'output' },
        { text: '-------------------------------------------------------', type: 'info' }
      ]);
      return;
    }

    setIsExecuting(true);
    try {
      switch (baseCmd) {
        case 'ipconfig':
        case 'ifconfig': {
          const data = await fetchJsonWithAuth('/api/tools/sysinfo?cmd=ipconfig');
          const info = data.data;
          const showAll = baseCmd === 'ipconfig' && args.some((a) => a.toLowerCase() === '/all');
          const outputs: TerminalLine[] = [];

          if (baseCmd === 'ifconfig') {
            outputs.push({
              text: `Host del Sistema: ${info.hostname} (${info.platform})`,
              type: 'info'
            });
            for (const iface of info.interfaces || []) {
              outputs.push(
                {
                  text: `${iface.name}: ${iface.internal ? 'LOOPBACK' : 'UP,RUNNING,BROADCAST'}`,
                  type: iface.internal ? 'output' : 'info'
                },
                {
                  text: `        inet ${iface.ipv4}  netmask ${iface.netmask}  cidr ${iface.cidr}`,
                  type: iface.internal ? 'output' : 'success'
                },
                {
                  text: `        ether ${String(iface.mac || '00:00:00:00:00:00').toLowerCase()}  gateway ${iface.gateway || '—'}`,
                  type: 'output'
                }
              );
            }
            outputs.push({
              text: `DNS activos: ${(info.dnsServers || []).join(', ') || 'No reportados'}`,
              type: 'info'
            });
          } else {
            outputs.push(
              { text: `Configuración IP Real del Host (${info.hostname} / ${info.platform})`, type: 'info' },
              { text: '', type: 'output' }
            );
            const list = (info.interfaces || []).filter((i: any) => showAll || !i.internal);
            for (const iface of list) {
              outputs.push({ text: `Adaptador: ${iface.name}`, type: 'info' });
              if (showAll) {
                outputs.push({ text: `   Dirección física (MAC) . . . . . . . : ${iface.mac}`, type: 'output' });
                outputs.push({ text: `   CIDR . . . . . . . . . . . . . . . . : ${iface.cidr}`, type: 'output' });
              }
              outputs.push(
                { text: `   Dirección IPv4 . . . . . . . . . . . : ${iface.ipv4}`, type: 'success' },
                { text: `   Máscara de subred . . . . . . . . . . : ${iface.netmask}`, type: 'output' },
                {
                  text: `   Puerta de enlace predeterminada . . . : ${iface.gateway || 'Sin gateway'}`,
                  type: iface.gateway ? 'success' : 'output'
                }
              );
              if (showAll) {
                outputs.push({
                  text: `   Servidores DNS configurados . . . . . : ${(info.dnsServers || []).join(', ') || 'No disponibles'}`,
                  type: 'output'
                });
              }
              outputs.push({ text: '', type: 'output' });
            }
          }

          appendOutput(outputs);
          break;
        }

        case 'ping': {
          let target = '';
          let count = 4;
          let size = 32;

          for (let i = 0; i < args.length; i++) {
            const token = args[i];
            if ((token === '-n' || token === '-c') && args[i + 1]) {
              count = Math.min(10, Math.max(1, parseInt(args[i + 1], 10) || 4));
              i++;
            } else if ((token === '-l' || token === '-s') && args[i + 1]) {
              size = Math.min(1472, Math.max(32, parseInt(args[i + 1], 10) || 32));
              i++;
            } else if (!token.startsWith('-') && !target) {
              target = token;
            }
          }

          if (!target) {
            appendOutput([
              { text: 'Uso: ping <IP_o_Host> [-n cantidad] [-l bytes]', type: 'error' },
              { text: `Ejemplo: ping ${subnetBase}.1`, type: 'info' }
            ]);
            break;
          }

          const res = await fetchJsonWithAuth('/api/tools/ping', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ip: target, count, size })
          });

          const outputs: TerminalLine[] = [
            {
              text: `Haciendo ping a ${target}${res.resolvedIp && res.resolvedIp !== target ? ` [${res.resolvedIp}]` : ''} con ${res.packetSize || size} bytes de datos:`,
              type: 'info'
            }
          ];

          const packetList = Array.isArray(res.packetResults) ? res.packetResults : [];
          for (const pkt of packetList) {
            if (pkt.reachable) {
              const pktIp = pkt.resolvedIp || res.resolvedIp || target;
              const ttlSuffix = pkt.ttl ? ` TTL=${pkt.ttl}` : '';
              outputs.push({
                text: `Respuesta desde ${pktIp}: bytes=${res.packetSize || size} tiempo=${pkt.latencyMs}ms${ttlSuffix}`,
                type: 'success'
              });
            } else {
              outputs.push({
                text: 'Tiempo de espera agotado para esta solicitud (sin respuesta ICMP).',
                type: 'error'
              });
            }
          }

          outputs.push(
            { text: '', type: 'output' },
            { text: `Estadísticas de ping para ${res.resolvedIp || target}:`, type: 'info' },
            {
              text: `    Paquetes: enviados = ${res.packetsSent}, recibidos = ${res.packetsReceived}, perdidos = ${res.packetsSent - res.packetsReceived} (${res.packetLossPercent}% de pérdida),`,
              type: res.packetLossPercent === 100 ? 'error' : 'output'
            }
          );

          if (res.reachable && res.minPing !== null) {
            outputs.push(
              { text: 'Tiempos aproximados de ida y vuelta en milisegundos:', type: 'info' },
              {
                text: `    Mínimo = ${res.minPing}ms, Máximo = ${res.maxPing}ms, Media = ${res.avgPing}ms (Jitter = ${res.jitter ?? 0}ms)`,
                type: 'success'
              }
            );
          }

          appendOutput(outputs);
          break;
        }

        case 'nslookup': {
          const target = args.find((a) => !a.startsWith('-')) || '';
          if (!target) {
            appendOutput([
              { text: 'Uso: nslookup <nombre_de_dominio_o_IP>', type: 'error' },
              { text: 'Ejemplo: nslookup google.com', type: 'info' }
            ]);
            break;
          }

          const res = await fetchJsonWithAuth('/api/tools/nslookup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ target })
          });

          const servers = Array.isArray(res.dnsServers) && res.dnsServers.length > 0 ? res.dnsServers : ['Resolver local del SO'];
          const outputs: TerminalLine[] = [
            { text: `Servidor DNS: ${servers[0]}`, type: 'info' },
            { text: `Lista de resolvers: ${servers.join(', ')}`, type: 'output' },
            { text: '', type: 'output' }
          ];

          if (res.error && (!res.ipv4?.length && !res.ipv6?.length && !res.ptr?.length && !res.cnames?.length)) {
            outputs.push({ text: `*** ${res.error}`, type: 'error' });
          } else {
            outputs.push({ text: `Respuesta DNS real para ${res.target}:`, type: 'info' });
            if (Array.isArray(res.ptr) && res.ptr.length > 0) {
              res.ptr.forEach((p: string) => outputs.push({ text: `  PTR (Nombre): ${p}`, type: 'success' }));
            }
            if (Array.isArray(res.cnames) && res.cnames.length > 0) {
              res.cnames.forEach((c: string) => outputs.push({ text: `  CNAME Alias:  ${c}`, type: 'output' }));
            }
            if (Array.isArray(res.ipv4) && res.ipv4.length > 0) {
              res.ipv4.forEach((ip: string) => outputs.push({ text: `  Address (IPv4): ${ip}`, type: 'success' }));
            }
            if (Array.isArray(res.ipv6) && res.ipv6.length > 0) {
              res.ipv6.forEach((ip6: string) => outputs.push({ text: `  Address (IPv6): ${ip6}`, type: 'output' }));
            }
            if (res.error) {
              outputs.push({ text: `  Aviso: ${res.error}`, type: 'error' });
            }
          }

          appendOutput(outputs);
          break;
        }

        case 'tracert':
        case 'traceroute': {
          const target = args.find((a) => !a.startsWith('-')) || '';
          if (!target) {
            appendOutput([
              { text: 'Uso: tracert <IP_o_Dominio>', type: 'error' },
              { text: 'Ejemplo: tracert 8.8.8.8', type: 'info' }
            ]);
            break;
          }

          const res = await fetchJsonWithAuth('/api/tools/tracert', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ target, maxHops: 12 })
          });

          const outputs: TerminalLine[] = [
            {
              text: `Traza real hacia ${res.target}${res.resolvedIp ? ` [${res.resolvedIp}]` : ''} (método: ${res.method}):`,
              type: 'info'
            },
            { text: '', type: 'output' }
          ];

          if (res.error && (!res.hops || res.hops.length === 0)) {
            outputs.push({ text: res.error, type: 'error' });
          } else {
            for (const hop of res.hops || []) {
              const hopStr = String(hop.hop).padStart(3, ' ');
              if (hop.timedOut || !hop.ip) {
                outputs.push({
                  text: `${hopStr}     *        *        *     Tiempo de espera agotado / ICMP filtrado.`,
                  type: 'error'
                });
              } else {
                const rttText = hop.rttMs !== null ? `${String(hop.rttMs).padStart(4, ' ')} ms` : '   — ms';
                outputs.push({
                  text: `${hopStr}   ${rttText}    ${hop.ip}`,
                  type: hop.ip === res.resolvedIp ? 'success' : 'output'
                });
              }
            }
            outputs.push(
              { text: '', type: 'output' },
              {
                text: res.completed
                  ? 'Traza completa hasta el destino.'
                  : 'Traza finalizada (algunos saltos intermedios o firewalls bloquean ICMP TTL Exceeded).',
                type: res.completed ? 'success' : 'info'
              }
            );
          }

          appendOutput(outputs);
          break;
        }

        case 'arp':
        case 'ip': {
          if (baseCmd === 'ip' && arg1 === 'route') {
            const routeData = await fetchJsonWithAuth('/api/tools/sysinfo?cmd=route');
            const rows = routeData.data || [];
            const outputs: TerminalLine[] = [
              { text: 'Tabla de enrutamiento IPv4 real del kernel:', type: 'info' }
            ];
            for (const r of rows) {
              outputs.push({
                text: `  ${r.raw || `${r.destination} via ${r.gateway} dev ${r.iface} metric ${r.metric}`}`,
                type: r.destination === 'default' || r.destination.startsWith('0.0.0.0') ? 'success' : 'output'
              });
            }
            appendOutput(outputs);
            break;
          }

          if (baseCmd === 'arp' && arg1 && arg1 !== '-a') {
            appendOutput([
              { text: 'Uso soportado: "arp -a" para consultar la tabla ARP del sistema.', type: 'error' }
            ]);
            break;
          }

          const data = await fetchJsonWithAuth('/api/tools/sysinfo?cmd=arp');
          const entries = Array.isArray(data.data) ? data.data : [];
          const outputs: TerminalLine[] = [
            { text: 'Tabla ARP / Neighbor Cache real del Sistema Operativo:', type: 'info' },
            { text: '  Dirección IP        Dirección MAC       Interfaz     Estado', type: 'info' }
          ];

          if (entries.length === 0) {
            outputs.push({
              text: '  (El kernel no reporta vecinos ARP en este momento o el entorno está aislado)',
              type: 'output'
            });
          } else {
            for (const entry of entries) {
              outputs.push({
                text: `  ${String(entry.ip).padEnd(20, ' ')}${String(entry.mac).padEnd(18, ' ')}${String(entry.iface).padEnd(13, ' ')}${entry.state}`,
                type: 'success'
              });
            }
          }

          const verifiedScanHosts = devices.filter(
            (d) =>
              d.estado !== 'Caído' &&
              d.estado !== 'No_Escaneado' &&
              d.mac &&
              d.mac !== '—' &&
              !entries.some((e: any) => e.ip === d.ip)
          );

          if (verifiedScanHosts.length > 0) {
            outputs.push(
              { text: '', type: 'output' },
              {
                text: 'Hosts activos detectados por el inventario/sonda RedMonitor (fuera del caché local del kernel):',
                type: 'info'
              }
            );
            for (const d of verifiedScanHosts) {
              outputs.push({
                text: `  ${d.ip.padEnd(20, ' ')}${d.mac.toUpperCase().padEnd(18, ' ')}${d.host || d.vendor || 'LAN'}`,
                type: 'output'
              });
            }
          }

          appendOutput(outputs);
          break;
        }

        case 'netstat':
        case 'ss': {
          const data = await fetchJsonWithAuth('/api/tools/sysinfo?cmd=netstat');
          const sockets = Array.isArray(data.data) ? data.data : [];
          const outputs: TerminalLine[] = [
            { text: 'Sockets y Conexiones TCP/UDP reales del Sistema:', type: 'info' },
            { text: '  Proto   Estado         Dirección Local            Dirección Remota', type: 'info' }
          ];

          if (sockets.length === 0) {
            outputs.push({ text: '  No se detectaron sockets activos.', type: 'output' });
          } else {
            for (const s of sockets) {
              outputs.push({
                text: `  ${String(s.proto).padEnd(8, ' ')}${String(s.state).padEnd(15, ' ')}${String(s.local).padEnd(27, ' ')}${s.remote}`,
                type: s.state === 'ESTAB' || s.state === 'ESTABLISHED' ? 'success' : 'output'
              });
            }
          }

          appendOutput(outputs);
          break;
        }

        case 'route': {
          if (arg1 && arg1.toLowerCase() !== 'print') {
            appendOutput([
              { text: 'Sintaxis no soportada. Use "route print".', type: 'error' }
            ]);
            break;
          }

          const data = await fetchJsonWithAuth('/api/tools/sysinfo?cmd=route');
          const rows = Array.isArray(data.data) ? data.data : [];
          const outputs: TerminalLine[] = [
            { text: '===========================================================================', type: 'info' },
            { text: 'Rutas IPv4 activas reales del Sistema Operativo:', type: 'info' },
            { text: '  Destino                 Puerta de enlace       Interfaz       Métrica', type: 'info' }
          ];

          if (rows.length === 0) {
            outputs.push({ text: '  No se reportaron rutas IPv4.', type: 'output' });
          } else {
            for (const r of rows) {
              outputs.push({
                text: `  ${String(r.destination).padEnd(24, ' ')}${String(r.gateway).padEnd(23, ' ')}${String(r.iface).padEnd(15, ' ')}${r.metric}`,
                type: r.destination === 'default' || r.destination.startsWith('0.0.0.0') ? 'success' : 'output'
              });
            }
          }
          outputs.push({
            text: '===========================================================================',
            type: 'info'
          });
          appendOutput(outputs);
          break;
        }

        case 'nmap': {
          const isSubnetSweepFlag = args.some((a) => a === '-sP' || a === '-sn');
          const rawTarget = args.find((a) => !a.startsWith('-')) || '';

          if (!rawTarget) {
            appendOutput([
              { text: `Uso: nmap -sP ${subnetCidr}   (escaneo de subred)`, type: 'error' },
              { text: `     nmap ${subnetBase}.1       (escaneo TCP de puertos en un host)`, type: 'info' }
            ]);
            break;
          }

          const isCidrTarget = rawTarget.includes('/');
          if (isSubnetSweepFlag || isCidrTarget) {
            const sweepTarget = isCidrTarget ? rawTarget : `${rawTarget.split('.').slice(0, 3).join('.')}.0/24`;
            const data = await fetchJsonWithAuth(
              `/api/scan-real-arp?subnet=${encodeURIComponent(sweepTarget)}&demo=false&speed=fast`
            );
            const foundDevices: any[] = Array.isArray(data.devices) ? data.devices : [];
            const maskBits = parseInt(sweepTarget.split('/')[1] || '24', 10);
            const hostCapacity = maskBits >= 24 && maskBits <= 30 ? Math.max(1, Math.pow(2, 32 - maskBits) - 2) : 254;

            const outputs: TerminalLine[] = [
              { text: `Iniciando barrido real RedMonitor sobre ${sweepTarget}...`, type: 'info' },
              { text: '', type: 'output' }
            ];

            for (const d of foundDevices) {
              const pingMs = typeof d.ping === 'number' && d.ping > 0 ? d.ping : 1;
              const latSec = (pingMs / 1000).toFixed(3);
              outputs.push({
                text: `Host activo: ${d.hostname ? `${d.hostname} (${d.ip})` : d.ip}`,
                type: 'success'
              });
              outputs.push({
                text: `   Host is up (${latSec}s latency). MAC: ${d.mac || '—'} (${d.vendor || 'Dispositivo LAN'})`,
                type: 'output'
              });
            }

            outputs.push(
              { text: '', type: 'output' },
              {
                text: `Escaneo finalizado: rango ${sweepTarget} (${hostCapacity} direcciones útiles). ${foundDevices.length} hosts activos reportados por ARP/ICMP.`,
                type: 'success'
              }
            );
            appendOutput(outputs);
            break;
          }

          // Single host TCP port scan
          let targetIp = rawTarget;
          if (!isIpv4Literal(rawTarget)) {
            const dnsRes = await fetchJsonWithAuth('/api/tools/nslookup', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ target: rawTarget })
            });
            if (!dnsRes.ipv4 || dnsRes.ipv4.length === 0) {
              appendOutput([
                { text: `No se pudo resolver "${rawTarget}" a una dirección IPv4 para escanear puertos.`, type: 'error' }
              ]);
              break;
            }
            targetIp = dnsRes.ipv4[0];
          }

          const knownDevice = devices.find((d) => d.ip === targetIp);
          const scan = await fetchJsonWithAuth('/api/portscan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ip: targetIp,
              mac: knownDevice?.mac,
              vendor: knownDevice?.vendor,
              host: knownDevice?.host || rawTarget
            })
          });

          const outputs: TerminalLine[] = [
            {
              text: `Reporte TCP de puertos para ${rawTarget}${targetIp !== rawTarget ? ` (${targetIp})` : ''} (${((scan.scanTimeMs || 0) / 1000).toFixed(3)}s):`,
              type: 'info'
            }
          ];

          if (scan.isSimulated) {
            outputs.push({
              text: '[Aviso] Entorno Cloud detectado sin acceso directo a la LAN; mostrando perfil estimado de puertos.',
              type: 'error'
            });
          }

          outputs.push({ text: '  PORT       STATE     SERVICE                 BANNER / DETALLE', type: 'info' });
          const openPorts = (scan.ports || []).filter((p: any) => p.status === 'open');
          if (openPorts.length === 0) {
            outputs.push({
              text: `  Ninguno de los ${scan.totalScanned || 16} puertos TCP comunes respondió como abierto (cerrados o filtrados).`,
              type: 'output'
            });
          } else {
            for (const p of openPorts) {
              outputs.push({
                text: `  ${`${p.port}/tcp`.padEnd(11, ' ')}${'open'.padEnd(10, ' ')}${String(p.service).padEnd(24, ' ')}${p.banner || ''}`,
                type: 'success'
              });
            }
          }

          outputs.push({
            text: `Resumen: ${openPorts.length} abiertos de ${scan.totalScanned || 16} puertos TCP verificados.`,
            type: openPorts.length > 0 ? 'success' : 'info'
          });
          appendOutput(outputs);
          break;
        }

        default:
          appendOutput([
            { text: `"${baseCmd}" no se reconoce como un comando de diagnóstico soportado.`, type: 'error' },
            { text: 'Escribe "help" para ver los comandos reales disponibles.', type: 'info' }
          ]);
          break;
      }
    } catch (err: any) {
      appendOutput([
        {
          text: `Error ejecutando "${cmdText}": ${err?.message || 'Error inesperado de comunicación'}`,
          type: 'error'
        }
      ]);
    } finally {
      setIsExecuting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length > 0 && historyIndex < history.length - 1) {
        const nextIndex = historyIndex + 1;
        setHistoryIndex(nextIndex);
        setInputVal(history[nextIndex]);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex > 0) {
        const nextIndex = historyIndex - 1;
        setHistoryIndex(nextIndex);
        setInputVal(history[nextIndex]);
      } else if (historyIndex === 0) {
        setHistoryIndex(-1);
        setInputVal('');
      }
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-md overflow-hidden grid grid-cols-1 lg:grid-cols-12" id="cmd-console-area">
      {/* SIDEBAR: SELECTABLE COMMAND PRESETS */}
      <div className="lg:col-span-4 bg-slate-950 p-4 border-r border-slate-800 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2 mb-3 border-b border-slate-800 pb-2">
            <Command className="h-4 w-4 text-cyan-400" />
            <h3 className="text-xs font-bold text-slate-300 font-display uppercase tracking-wider">
              Comandos de Red LAN
            </h3>
          </div>

          <p className="text-[10px] text-slate-500 font-sans leading-tight mb-4">
            Selecciona un comando para cargarlo en la consola. Ejecuta pruebas reales de ICMP, DNS, ARP, sockets y puertos desde el backend.
          </p>

          <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
            {/* Category: Básicos */}
            <div>
              <span className="text-[9px] font-mono font-bold text-slate-500 uppercase tracking-widest block mb-1">
                Básicos de Configuración
              </span>
              <div className="space-y-1">
                {commandPresets.filter((p) => p.category === 'básicos').map((p, idx) => (
                  <button
                    key={idx}
                    onClick={() => selectCommand(p.cmd)}
                    className="w-full text-left p-2 rounded-xs bg-slate-900/60 border border-slate-800/40 hover:border-cyan-500/30 hover:bg-slate-900 transition-all flex flex-col gap-0.5 cursor-pointer group"
                  >
                    <div className="flex justify-between items-center w-full">
                      <span className="font-mono text-xs text-cyan-400 group-hover:text-cyan-300 transition-colors font-bold">
                        {p.cmd}
                      </span>
                      <ArrowRight className="h-2.5 w-2.5 text-slate-600 group-hover:text-cyan-400 transform group-hover:translate-x-0.5 transition-all" />
                    </div>
                    <span className="text-[9.5px] text-slate-400 font-sans leading-tight">
                      {p.description}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Category: Diagnóstico */}
            <div className="pt-2">
              <span className="text-[9px] font-mono font-bold text-emerald-500 uppercase tracking-widest block mb-1">
                Diagnóstico de Capa 3 y Puertos
              </span>
              <div className="space-y-1">
                {commandPresets.filter((p) => p.category === 'diagnóstico').map((p, idx) => (
                  <button
                    key={idx}
                    onClick={() => selectCommand(p.cmd)}
                    className="w-full text-left p-2 rounded-xs bg-slate-900/60 border border-slate-800/40 hover:border-emerald-500/30 hover:bg-slate-900 transition-all flex flex-col gap-0.5 cursor-pointer group"
                  >
                    <div className="flex justify-between items-center w-full">
                      <span className="font-mono text-xs text-emerald-400 group-hover:text-emerald-300 transition-colors font-bold">
                        {p.cmd}
                      </span>
                      <ArrowRight className="h-2.5 w-2.5 text-slate-600 group-hover:text-emerald-400 transform group-hover:translate-x-0.5 transition-all" />
                    </div>
                    <span className="text-[9.5px] text-slate-400 font-sans leading-tight">
                      {p.description}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Category: Avanzados */}
            <div className="pt-2">
              <span className="text-[9px] font-mono font-bold text-amber-500 uppercase tracking-widest block mb-1">
                Avanzados / Enrutamiento
              </span>
              <div className="space-y-1">
                {commandPresets.filter((p) => p.category === 'avanzados').map((p, idx) => (
                  <button
                    key={idx}
                    onClick={() => selectCommand(p.cmd)}
                    className="w-full text-left p-2 rounded-xs bg-slate-900/60 border border-slate-800/40 hover:border-amber-500/30 hover:bg-slate-900 transition-all flex flex-col gap-0.5 cursor-pointer group"
                  >
                    <div className="flex justify-between items-center w-full">
                      <span className="font-mono text-xs text-amber-400 group-hover:text-amber-300 transition-colors font-bold">
                        {p.cmd}
                      </span>
                      <ArrowRight className="h-2.5 w-2.5 text-slate-600 group-hover:text-amber-400 transform group-hover:translate-x-0.5 transition-all" />
                    </div>
                    <span className="text-[9.5px] text-slate-400 font-sans leading-tight">
                      {p.description}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* BOTTOM EXPLANATORY CARD */}
        <div className="bg-[#0b1329] p-3 rounded-xs border border-cyan-950/40 mt-4 text-[10px] space-y-1.5">
          <div className="flex items-center gap-1.5 text-cyan-400 font-bold uppercase tracking-wider text-[9px]">
            <Info className="h-3 w-3" />
            Explicador Técnico en Vivo
          </div>
          {(() => {
            const activeMatch = commandPresets.find(
              (p) => p.cmd === inputVal || (inputVal.trim() && inputVal.trim().startsWith(p.cmd.split(' ')[0]))
            );
            if (activeMatch) {
              return (
                <div className="text-slate-400 font-sans leading-relaxed">
                  <span className="text-slate-200 font-semibold">{activeMatch.cmd}:</span> {activeMatch.explanation}
                </div>
              );
            }
            return (
              <p className="text-slate-500 font-sans leading-relaxed">
                Escribe un comando o haz clic en uno de la lista superior para consultar su propósito real antes de ejecutarlo.
              </p>
            );
          })()}
        </div>
      </div>

      {/* TERMINAL EMULATOR */}
      <div className="lg:col-span-8 bg-[#02050b] p-5 flex flex-col justify-between min-h-[460px]">
        {/* Terminal Header */}
        <div className="flex items-center justify-between border-b border-slate-900 pb-2 mb-4 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Terminal className="h-4 w-4 text-emerald-400 shrink-0" />
            <span className="font-mono text-xs font-semibold text-slate-300 truncate">
              RedMonitor CLI • Motor Real Backend (ICMP/DNS/OS)
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isExecuting ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono text-amber-400">
                <Loader2 className="h-3 w-3 animate-spin" />
                Ejecutando...
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-400/80">
                <Activity className="h-3 w-3" />
                Listo
              </span>
            )}
            <button
              onClick={() => setTerminalLines([])}
              title="Limpiar consola"
              className="p-1 hover:bg-slate-900 rounded-sm text-slate-500 hover:text-slate-300 transition-colors cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Lines display */}
        <div className="flex-1 font-mono text-xs text-slate-300 overflow-y-auto space-y-1 pr-2 max-h-[350px]">
          {terminalLines.map((line, idx) => (
            <div
              key={idx}
              className={`leading-relaxed whitespace-pre-wrap ${
                line.type === 'input'
                  ? 'text-white font-semibold'
                  : line.type === 'error'
                  ? 'text-red-400'
                  : line.type === 'success'
                  ? 'text-emerald-400'
                  : line.type === 'info'
                  ? 'text-cyan-400'
                  : 'text-slate-300'
              }`}
            >
              {line.text}
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        {/* Interactive input line */}
        <form
          onSubmit={handleCommandSubmit}
          className="mt-4 pt-3 border-t border-slate-900 flex items-center gap-2 font-mono text-xs"
        >
          <span className="text-emerald-400 font-bold shrink-0">RedMonitor@{subnetBase}&gt;</span>
          <input
            ref={inputRef}
            type="text"
            disabled={isExecuting}
            className="flex-1 bg-transparent border-none outline-none text-white font-mono placeholder-slate-700 caret-cyan-400 text-xs py-1 disabled:opacity-60"
            placeholder={`Escribe un comando... (ej. ping ${subnetBase}.1)`}
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            onKeyDown={handleKeyDown}
            autoFocus
          />
          <button
            type="submit"
            disabled={isExecuting}
            className="p-1 px-2.5 rounded-xs bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/20 active:scale-95 transition-all cursor-pointer flex items-center gap-1 text-[10px] disabled:opacity-50"
          >
            {isExecuting ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <>
                <span>Run</span>
                <CornerDownLeft className="h-3 w-3" />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
