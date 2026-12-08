import type { jsPDF as JsPDFType } from 'jspdf';

let cachedJsPDF: typeof JsPDFType | null = null;

/**
 * Dynamically imports jsPDF only when the user actually exports a PDF.
 * Prevents jsPDF (~350KB+) from bloating the initial application bundle.
 */
export async function loadJsPDF(): Promise<typeof JsPDFType> {
  if (cachedJsPDF) return cachedJsPDF;
  const mod = await import('jspdf');
  cachedJsPDF = mod.jsPDF;
  return cachedJsPDF;
}

export const REPORT_THEME = {
  primaryColor: [11, 17, 32] as const,
  accentColor: [6, 182, 212] as const,
  successColor: [16, 185, 129] as const,
  warningColor: [245, 158, 11] as const,
  dangerColor: [225, 29, 72] as const,
  textPrimary: [15, 23, 42] as const,
  textSecondary: [71, 85, 105] as const,
  lightBg: [248, 250, 252] as const
};

export function drawReportHeader(
  doc: JsPDFType,
  options: { leftLabel?: string; rightLabel?: string; pageWidth?: number } = {}
) {
  const pageW = options.pageWidth ?? doc.internal.pageSize.getWidth();
  doc.setFillColor(...REPORT_THEME.accentColor);
  doc.rect(0, 0, pageW, 4, 'F');

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(options.leftLabel || 'SISTEMA DE MONITOREO DE RED - REDMONITOR', 10, 10);
  doc.text(options.rightLabel || 'AUDITORÍA DE INFRAESTRUCTURA LAN', pageW - 10, 10, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(10, 12, pageW - 10, 12);
}

export function drawReportFooter(
  doc: JsPDFType,
  pageNo: number,
  options: { pageWidth?: number; pageHeight?: number } = {}
) {
  const pageW = options.pageWidth ?? doc.internal.pageSize.getWidth();
  const pageH = options.pageHeight ?? doc.internal.pageSize.getHeight();
  const lineY = pageH - 12;

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.2);
  doc.line(10, lineY, pageW - 10, lineY);

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('RedMonitor — Reporte de Auditoría LAN', 10, lineY + 4.5);
  doc.text(`Generación: ${new Date().toLocaleString('es-ES')}`, 10, lineY + 8);

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(51, 65, 85);
  doc.text('Diseñado y programado por ASNEIDER ZAPATA', pageW / 2, lineY + 6, { align: 'center' });

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text(`Página ${pageNo}`, pageW - 10, lineY + 6, { align: 'right' });
}
