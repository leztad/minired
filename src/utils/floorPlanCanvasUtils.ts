import type { jsPDF as JsPDFType } from 'jspdf';
import { Device, FloorPlanConvention, FloorPlanData, FloorPlanSymbol } from '../types';
import { loadJsPDF } from './pdfLoader';

export function drawSymbolOnCanvas(
  ctx: CanvasRenderingContext2D,
  symbol: FloorPlanSymbol,
  cx: number,
  cy: number,
  s: number,
  strokeWidth: number
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (symbol) {
    case 'router': {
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
}

export function renderConventionBadgeDataUrl(symbol: FloorPlanSymbol, color: string): string {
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
}

export async function renderAnnotatedFloorPlanToCanvas(
  plan: FloorPlanData,
  conventions: FloorPlanConvention[],
  options: { includeDeviceLabels?: boolean } = {}
): Promise<HTMLCanvasElement | null> {
  if (!plan?.imageDataUrl) return null;
  const { includeDeviceLabels = false } = options;
  const markers = plan.markers || [];

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || 1200;
      const h = img.naturalHeight || 800;
      const scale = Math.max(0.85, Math.min(2.2, w / 1000));
      const legendRows = Math.ceil(conventions.length / 2);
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

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, w, h);

      const radius = Math.round(16 * scale);

      markers.forEach((m, idx) => {
        const conv = conventions.find((c) => c.id === m.conventionId) || conventions[0];
        const color = conv?.color || '#06b6d4';
        const symbol = conv?.symbol || 'pin';
        const cx = (m.xPercent / 100) * w;
        const cy = (m.yPercent / 100) * h;

        ctx.beginPath();
        ctx.arc(cx, cy, radius + 3 * scale, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 2 * scale;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        drawSymbolOnCanvas(ctx, symbol, cx, cy, radius * 0.58, Math.max(1.8, 2.2 * scale));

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

      ctx.fillStyle = '#0b1120';
      ctx.fillRect(0, h, w, legendHeight);
      ctx.fillStyle = '#38bdf8';
      ctx.font = `bold ${Math.round(13 * scale)}px Helvetica, Arial, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`CONVENCIONES DEL PLANO: ${plan.name}`, 20, h + 14);

      const colW = (w - 40) / 2;
      const iconR = Math.round(11 * scale);
      conventions.forEach((conv, i) => {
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
        const desc =
          conv.description.length > 68 ? conv.description.slice(0, 65) + '...' : conv.description;
        ctx.fillText(desc, textX, ly + Math.round(15 * scale));
      });

      resolve(canvas);
    };
    img.onerror = () => resolve(null);
    img.src = plan.imageDataUrl!;
  });
}

/**
 * Appends a landscape Floor Plan + Conventions + Numbered Inventory section
 * to an existing jsPDF document (used for both standalone Floor Plan PDF and Unified Audit PDF).
 */
export async function appendFloorPlanPagesToPdf(
  doc: JsPDFType,
  plan: FloorPlanData,
  devices: Device[],
  locationName: string,
  options: { startOnNewPage?: boolean } = {}
): Promise<boolean> {
  if (!plan?.imageDataUrl) return false;
  const conventions = plan.conventions || [];
  const markers = plan.markers || [];

  const canvas = await renderAnnotatedFloorPlanToCanvas(plan, conventions, {
    includeDeviceLabels: false
  });
  if (!canvas) return false;

  if (options.startOnNewPage) {
    doc.addPage();
  }

  const pageW = 297;
  const pageH = 210;

  doc.setFillColor(6, 182, 212);
  doc.rect(0, 0, pageW, 3.5, 'F');

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text('PLANO ARQUITECTÓNICO DE RED Y CONVENCIONES', 12, 13);

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Plano: ${plan.name}   |   Sede: ${locationName || 'Sede Local'}   |   Puntos numerados: ${markers.length} (solo símbolos y números)`,
    12,
    18.5
  );
  doc.text(`Fecha: ${new Date().toLocaleString('es-ES')}`, pageW - 12, 13, { align: 'right' });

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

  // Page: Detailed Conventions + Numbered Inventory Table (# -> IP/Host)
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

  conventions.forEach((conv, i) => {
    const count = markers.filter((m) => m.conventionId === conv.id).length;
    if (i % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(12, y, pageW - 24, 8, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(12, y + 8, pageW - 12, y + 8);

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

  markers.forEach((m, idx) => {
    if (y > 192) {
      doc.addPage();
      y = 18;
    }
    const conv = conventions.find((c) => c.id === m.conventionId);
    const linkedDev = devices.find((d) => d.id === m.deviceId || d.ip === m.ip);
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

  return true;
}

export async function exportStandaloneFloorPlanPdf(
  plan: FloorPlanData,
  devices: Device[],
  locationName: string
): Promise<boolean> {
  const JsPDF = await loadJsPDF();
  const doc = new JsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const ok = await appendFloorPlanPagesToPdf(doc, plan, devices, locationName, {
    startOnNewPage: false
  });
  if (!ok) return false;
  doc.save(`plano_arquitectonico_auditoria_${new Date().toISOString().split('T')[0]}.pdf`);
  return true;
}
