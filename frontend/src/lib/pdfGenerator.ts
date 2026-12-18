import { jsPDF } from 'jspdf';
import { uploadPrivateDocument, getSignedDocumentUrl } from './storageHelper';
import {
  normalizeRxLanguage,
  PrescriptionLanguage,
  RX_UI_LABELS,
  translateClinicalPhrase,
} from './prescriptionTranslations';

function formatInr(amount: number): string {
  const n = Number(amount || 0);
  return `INR ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function hasNonAscii(text: string): boolean {
  return /[^\x00-\x7F]/.test(text);
}

/**
 * Renders multilingual UTF-8 text (including Hindi & Marathi Devanagari) onto an offscreen canvas
 * so jsPDF embeds sharp legible Unicode without Helvetica font glyph clipping.
 */
function renderUnicodeTextStrip(
  lines: string[],
  widthPx = 1100,
  fontSizePx = 22,
  targetWidthMm = 180,
  options?: {
    background?: string | null;
    border?: string | null;
    color?: string;
    padX?: number;
    padY?: number;
    boldFirstLine?: boolean;
    boldAll?: boolean;
  }
): { dataUrl: string; heightMm: number; widthMm: number } | null {
  try {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    const padY = options?.padY ?? 14;
    const padX = options?.padX ?? 18;
    const lineHeight = Math.round(fontSizePx * 1.45);
    const measureCtx = canvas.getContext('2d');
    if (!measureCtx) return null;

    const maxTextWidth = widthPx - padX * 2;
    const wrappedLines: Array<{ text: string; bold: boolean }> = [];
    lines.forEach((rawLine, idx) => {
      const isBold = Boolean(options?.boldAll || (idx === 0 && (options?.boldFirstLine ?? true)));
      measureCtx.font = `${isBold ? 700 : 500} ${fontSizePx}px "Noto Sans Devanagari", "Nirmala UI", "Mangal", "Segoe UI", Arial, sans-serif`;
      const words = String(rawLine || '').split(/\s+/);
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (measureCtx.measureText(candidate).width > maxTextWidth && current) {
          wrappedLines.push({ text: current, bold: isBold });
          current = word;
        } else {
          current = candidate;
        }
      }
      if (current || words.length === 0) {
        wrappedLines.push({ text: current, bold: isBold });
      }
    });

    canvas.width = widthPx;
    canvas.height = Math.max(lineHeight + padY * 2, padY * 2 + wrappedLines.length * lineHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    if (options?.background !== null) {
      ctx.fillStyle = options?.background || '#F7F9FC';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    if (options?.border !== null) {
      ctx.strokeStyle = options?.border || '#DCE4F0';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);
    }

    ctx.fillStyle = options?.color || '#1E293B';
    wrappedLines.forEach((item, idx) => {
      ctx.font = `${item.bold ? 700 : 500} ${fontSizePx}px "Noto Sans Devanagari", "Nirmala UI", "Mangal", "Segoe UI", Arial, sans-serif`;
      ctx.fillText(item.text, padX, padY + (idx + 1) * lineHeight - 6);
    });

    const targetHeightMm = (canvas.height / canvas.width) * targetWidthMm;
    return {
      dataUrl: canvas.toDataURL('image/png'),
      widthMm: targetWidthMm,
      heightMm: targetHeightMm,
    };
  } catch {
    return null;
  }
}

function drawSmartText(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidthMm: number,
  fontSizePt = 9,
  opts?: { bold?: boolean; color?: string; lineStepMm?: number }
): number {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  const lineStep = opts?.lineStepMm ?? Math.max(3.6, fontSizePt * 0.48);

  if (!hasNonAscii(clean)) {
    doc.setFont('helvetica', opts?.bold ? 'bold' : 'normal');
    doc.setFontSize(fontSizePt);
    const lines = doc.splitTextToSize(clean, maxWidthMm);
    doc.text(lines, x, y);
    return lines.length * lineStep;
  }

  const widthPx = Math.max(240, Math.round(maxWidthMm * 6.2));
  const fontSizePx = Math.max(18, Math.round(fontSizePt * 2.4));
  const strip = renderUnicodeTextStrip([clean], widthPx, fontSizePx, maxWidthMm, {
    background: null,
    border: null,
    color: opts?.color || '#1E293B',
    padX: 0,
    padY: 4,
    boldFirstLine: Boolean(opts?.bold),
    boldAll: Boolean(opts?.bold),
  });
  if (strip) {
    doc.addImage(strip.dataUrl, 'PNG', x, y - Math.max(3.2, fontSizePt * 0.36), strip.widthMm, strip.heightMm);
    return Math.max(lineStep, strip.heightMm - 0.5);
  }
  doc.setFont('helvetica', opts?.bold ? 'bold' : 'normal');
  doc.setFontSize(fontSizePt);
  const asciiFallback = clean.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim() || clean;
  const lines = doc.splitTextToSize(asciiFallback, maxWidthMm);
  doc.text(lines, x, y);
  return lines.length * lineStep;
}

export interface PrescriptionPdfInput {
  id?: string;
  prescription_number: string;
  prescription_date: string;
  patient_id: string;
  patient_name: string;
  patient_code?: string;
  patient_age?: number | string | null;
  patient_gender?: string;
  doctor_name: string;
  doctor_qualification?: string;
  doctor_registration?: string;
  diagnosis_summary?: string;
  general_advice?: string;
  investigations_advised?: string;
  follow_up_days?: number;
  language?: PrescriptionLanguage | string;
  paper_format?: 'A4' | 'A5' | string;
  custom_header?: string | null;
  custom_footer?: string | null;
  items: Array<{
    medicine_name: string;
    brand_name?: string;
    dosage_form?: string;
    strength?: string;
    frequency?: string;
    timing?: string;
    duration?: string;
    quantity?: string;
    instructions?: string;
  }>;
  clinic_name?: string;
  clinic_address?: string;
  clinic_phone?: string;
  clinic_email?: string;
  clinic_logo_data_url?: string;
  doctor_signature_data_url?: string;
  follow_up_date?: string;
  is_signed?: boolean;
  footer?: string;
}

function tryAddImage(doc: jsPDF, dataUrl: string | undefined | null, x: number, y: number, w: number, h: number): boolean {
  if (!dataUrl || typeof dataUrl !== 'string') return false;
  if (!dataUrl.startsWith('data:image/')) return false;
  try {
    const fmt = dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
    doc.addImage(dataUrl, fmt, x, y, w, h);
    return true;
  } catch {
    return false;
  }
}

export async function imageUrlToDataUrl(url?: string | null): Promise<string | undefined> {
  if (!url) return undefined;
  if (url.startsWith('data:image/')) return url;
  if (!/^https?:\/\//i.test(url)) return undefined;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return undefined;
    const blob = await resp.blob();
    return await new Promise<string | undefined>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  }
}

export function buildPrescriptionPdfBlob(data: PrescriptionPdfInput): Blob {
  const isA5 = String(data.paper_format || 'A4').toUpperCase() === 'A5';
  const lang = normalizeRxLanguage(data.language);
  const L = RX_UI_LABELS[lang];
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: isA5 ? 'a5' : 'a4',
  });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = isA5 ? 10 : 15;
  const contentWidth = pageWidth - margin * 2;
  const fsScale = isA5 ? 0.82 : 1;
  let y = isA5 ? 10 : 14;

  // Brand top bar
  doc.setFillColor(15, 157, 145);
  doc.rect(0, 0, pageWidth, isA5 ? 3 : 4, 'F');

  const logoSize = isA5 ? 11 : 16;
  const logoAdded = tryAddImage(doc, data.clinic_logo_data_url, margin, y, logoSize, logoSize);
  const textX = logoAdded ? margin + logoSize + 3 : margin;
  const badgeW = isA5 ? 40 : 55;
  const badgeX = pageWidth - margin - badgeW;

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(Math.round(17 * fsScale));
  doc.setTextColor(15, 157, 145);
  doc.text(data.clinic_name || 'CLINIQ Dermatology & Hair Clinic', textX, y + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(Math.round(8.5 * fsScale));
  doc.setTextColor(90, 102, 122);
  doc.text(
    doc.splitTextToSize(data.clinic_address || 'CLINIQ – Clinic Management System', Math.max(45, badgeX - textX - 4))[0] || '',
    textX,
    y + (isA5 ? 8.5 : 10)
  );
  doc.text(
    `Ph: ${data.clinic_phone || '-'}${!isA5 && data.clinic_email ? `   |   Email: ${data.clinic_email}` : ''}`,
    textX,
    y + (isA5 ? 12.5 : 15)
  );

  // Right Rx Badge
  doc.setFillColor(240, 253, 250);
  doc.roundedRect(badgeX, y - 2, badgeW, isA5 ? 16 : 20, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(Math.round(10 * fsScale));
  doc.setTextColor(15, 118, 110);
  doc.text(`Rx: ${data.prescription_number}`, badgeX + 3, y + (isA5 ? 3.5 : 5));
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(Math.round(8.5 * fsScale));
  doc.text(`${data.prescription_date}`, badgeX + 3, y + (isA5 ? 8 : 11));
  doc.text(`${isA5 ? 'A5' : 'A4'} • ${lang.toUpperCase()}`, badgeX + 3, y + (isA5 ? 12.5 : 16));

  y += isA5 ? 18 : 24;
  if (data.custom_header && data.custom_header.trim()) {
    const chHeight = drawSmartText(doc, data.custom_header.trim(), margin, y + 1, contentWidth, isA5 ? 7.5 : 8.5, {
      bold: true,
      color: '#0F766E',
    });
    y += chHeight + 2;
  }

  doc.setDrawColor(218, 226, 238);
  doc.line(margin, y, pageWidth - margin, y);
  y += isA5 ? 4 : 6;

  // Patient & Doctor Strip
  const boxH = isA5 ? 17 : 20;
  doc.setFillColor(247, 249, 252);
  doc.roundedRect(margin, y, contentWidth, boxH, 2, 2, 'F');

  const splitX = margin + contentWidth * 0.56;
  doc.setTextColor(32, 36, 58);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(Math.round(9.5 * fsScale));
  doc.text(`Patient: ${data.patient_name}`, margin + 3, y + (isA5 ? 5.5 : 7));
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(Math.round(8.5 * fsScale));
  doc.text(
    `ID: ${data.patient_code || '-'} | ${data.patient_age ?? '-'}Y / ${data.patient_gender || '-'}`,
    margin + 3,
    y + (isA5 ? 11.5 : 14)
  );

  doc.setFont('helvetica', 'bold');
  doc.text(data.doctor_name, splitX, y + (isA5 ? 5.5 : 7));
  doc.setFont('helvetica', 'normal');
  doc.text(
    `${data.doctor_qualification || 'Consultant'} (${data.doctor_registration || 'Reg.'})`,
    splitX,
    y + (isA5 ? 11.5 : 14)
  );

  y += boxH + (isA5 ? 4 : 6);

  if (data.diagnosis_summary) {
    doc.setTextColor(32, 36, 58);
    y += drawSmartText(doc, L.diagnosisHeading, margin, y, contentWidth, isA5 ? 8 : 9.5, { bold: true }) + 0.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA5 ? 8 : 9.5);
    const diagLines = doc.splitTextToSize(data.diagnosis_summary, contentWidth);
    doc.text(diagLines, margin, y + 1);
    y += diagLines.length * (isA5 ? 3.8 : 4.5) + (isA5 ? 2 : 3);
  }

  // Rx Symbol & Table Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 11 : 13);
  doc.setTextColor(15, 157, 145);
  doc.text('Rx', margin, y + 2);
  if (lang !== 'en') {
    drawSmartText(doc, L.rxTitle, margin + (isA5 ? 8 : 10), y + 2, contentWidth - 12, isA5 ? 8.5 : 10, {
      bold: true,
      color: '#0F766E',
    });
  }
  y += isA5 ? 5 : 6;

  // Dynamic column geometry for A4 vs A5
  const colIdxX = margin + 2;
  const colMedX = margin + (isA5 ? 8 : 11);
  const colFreqX = margin + contentWidth * 0.45;
  const colDurX = margin + contentWidth * 0.70;
  const colInstX = margin + contentWidth * 0.82;
  const wMed = colFreqX - colMedX - 2;
  const wFreq = colDurX - colFreqX - 2;
  const wDur = colInstX - colDurX - 2;
  const wInst = pageWidth - margin - colInstX - 1;

  doc.setFillColor(32, 36, 58);
  doc.rect(margin, y, contentWidth, isA5 ? 6.5 : 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 7 : 8.5);
  doc.text(L.colIndex, colIdxX, y + (isA5 ? 4.5 : 5.5));
  doc.text(lang === 'en' ? L.colMedicine : 'Medication & Strength', colMedX, y + (isA5 ? 4.5 : 5.5));
  doc.text(lang === 'en' ? L.colFrequency : 'Frequency / Timing', colFreqX, y + (isA5 ? 4.5 : 5.5));
  doc.text(lang === 'en' ? L.colDuration : 'Duration', colDurX, y + (isA5 ? 4.5 : 5.5));
  doc.text(lang === 'en' ? L.colInstructions : 'Instructions', colInstX, y + (isA5 ? 4.5 : 5.5));
  y += isA5 ? 8.5 : 10;

  const rowPageBreakY = pageHeight - (isA5 ? 40 : 57);
  const bodyFontPt = isA5 ? 7.5 : 8.5;

  (data.items || []).forEach((item, idx) => {
    if (y > rowPageBreakY) {
      doc.addPage();
      y = isA5 ? 12 : 18;
    }
    const medTitle = `${item.medicine_name}${item.strength ? ` (${item.strength})` : ''}${
      item.dosage_form ? ` [${item.dosage_form}]` : ''
    }`;
    const rawFreq = `${item.frequency || 'Once daily'}${item.timing ? ` • ${item.timing}` : ''}`;
    const freqDisplay =
      lang === 'en'
        ? `${item.frequency || 'Once daily'}${item.timing ? `\n${item.timing}` : ''}`
        : [
            translateClinicalPhrase(item.frequency || 'Once daily', lang),
            item.timing ? translateClinicalPhrase(item.timing, lang) : '',
          ]
            .filter(Boolean)
            .join(' | ');
    const durDisplay = translateClinicalPhrase(item.duration || '14 days', lang);
    const instrDisplay = translateClinicalPhrase(item.instructions || 'As directed', lang);

    const medWrapped = doc.splitTextToSize(medTitle, wMed);
    const estLineCount = Math.max(
      medWrapped.length,
      Math.ceil(freqDisplay.length / Math.max(12, Math.floor(wFreq * 0.55))),
      Math.ceil(durDisplay.length / Math.max(8, Math.floor(wDur * 0.55))),
      Math.ceil(instrDisplay.length / Math.max(10, Math.floor(wInst * 0.55))),
      1
    );
    const rowHeight = Math.max(7.5, estLineCount * (isA5 ? 3.8 : 4.5) + 3.5);

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y - 2, contentWidth, rowHeight, 'F');
    }

    doc.setTextColor(32, 36, 58);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(bodyFontPt);
    doc.text(String(idx + 1), colIdxX, y + 2.5);
    doc.text(medWrapped, colMedX, y + 2.5);

    const fH = drawSmartText(doc, lang === 'en' ? rawFreq : freqDisplay, colFreqX, y + 2.5, wFreq, bodyFontPt);
    const dH = drawSmartText(doc, durDisplay, colDurX, y + 2.5, wDur, bodyFontPt);
    const iH = drawSmartText(doc, instrDisplay, colInstX, y + 2.5, wInst, bodyFontPt);

    const actualH = Math.max(rowHeight, medWrapped.length * (isA5 ? 3.8 : 4.5) + 3, fH + 3, dH + 3, iH + 3);
    y += actualH;
    doc.setDrawColor(235, 240, 248);
    doc.line(margin, y - 1, pageWidth - margin, y - 1);
  });

  y += isA5 ? 3 : 5;

  if (data.investigations_advised) {
    if (y > pageHeight - 48) {
      doc.addPage();
      y = isA5 ? 12 : 18;
    }
    doc.setTextColor(32, 36, 58);
    y += drawSmartText(doc, L.investigationsHeading, margin, y, contentWidth, isA5 ? 8 : 9, { bold: true }) + 0.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA5 ? 7.8 : 9);
    const invLines = doc.splitTextToSize(data.investigations_advised, contentWidth);
    doc.text(invLines, margin, y + 1);
    y += invLines.length * (isA5 ? 3.6 : 4.2) + 2;
  }

  if (data.general_advice) {
    if (y > pageHeight - 44) {
      doc.addPage();
      y = isA5 ? 12 : 18;
    }
    doc.setTextColor(32, 36, 58);
    y += drawSmartText(doc, L.adviceHeading, margin, y, contentWidth, isA5 ? 8 : 9, { bold: true }) + 0.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA5 ? 7.8 : 9);
    const advLines = doc.splitTextToSize(data.general_advice, contentWidth);
    doc.text(advLines, margin, y + 1);
    y += advLines.length * (isA5 ? 3.6 : 4.2) + 2.5;
  }

  // Localized Hindi / Marathi / English Precaution Strip rendered cleanly on Canvas
  if (y < pageHeight - (isA5 ? 32 : 42)) {
    const strip = renderUnicodeTextStrip(
      [L.precautionTitle, ...L.precautionLines],
      isA5 ? 900 : 1100,
      isA5 ? 20 : 22,
      contentWidth
    );
    if (strip && y + strip.heightMm < pageHeight - (isA5 ? 18 : 26)) {
      doc.addImage(strip.dataUrl, 'PNG', margin, y + 1, strip.widthMm, strip.heightMm);
      y += strip.heightMm + 4;
    }
  }

  // Follow-up & Signature Footer
  const footerY = Math.max(y + (isA5 ? 4 : 6), pageHeight - (isA5 ? 22 : 31));
  doc.setDrawColor(218, 226, 238);
  doc.line(margin, footerY - 3, pageWidth - margin, footerY - 3);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 7.8 : 9);
  doc.setTextColor(15, 118, 110);
  const followLabel =
    data.follow_up_date
      ? `Scheduled on ${data.follow_up_date}`
      : data.follow_up_days && data.follow_up_days > 0
      ? `After ${data.follow_up_days} days`
      : 'No follow-up required';
  doc.text(`Recommended Review Follow-Up: ${followLabel}`, margin, footerY + 2);

  tryAddImage(doc, data.doctor_signature_data_url, pageWidth - margin - (isA5 ? 30 : 38), footerY - (isA5 ? 10 : 14), isA5 ? 28 : 38, isA5 ? 9 : 12);
  doc.setTextColor(32, 36, 58);
  const sigBadge = data.is_signed === false ? 'Draft — Unsigned' : 'Digitally Signed';
  doc.text(`${data.doctor_name} (${sigBadge})`, pageWidth - margin - (isA5 ? 56 : 68), footerY + 2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA5 ? 6.5 : 7.5);
  doc.setTextColor(120, 130, 145);
  doc.text(
    data.custom_footer || data.footer || 'CLINIQ – Clinic Management System • Generated via verified clinician session.',
    margin,
    pageHeight - (isA5 ? 5 : 7)
  );

  return doc.output('blob');
}

export async function persistPrescriptionPdfToStorage(
  data: PrescriptionPdfInput
): Promise<{ storagePath: string; quotaWarning?: string }> {
  const blob = buildPrescriptionPdfBlob(data);
  const path = `clinic/patients/${data.patient_id}/prescriptions/${data.prescription_number}.pdf`;
  const uploaded = await uploadPrivateDocument(path, blob, 'application/pdf', true);
  return { storagePath: uploaded.storagePath, quotaWarning: uploaded.quotaWarning };
}

export async function generateAndOpenPrescriptionPdf(
  data: PrescriptionPdfInput
): Promise<{ storagePath: string; signedUrl: string; quotaWarning?: string }> {
  const blob = buildPrescriptionPdfBlob(data);
  const path = `clinic/patients/${data.patient_id}/prescriptions/${data.prescription_number}.pdf`;
  let quotaWarning: string | undefined;

  try {
    const uploaded = await uploadPrivateDocument(path, blob, 'application/pdf', true);
    quotaWarning = uploaded.quotaWarning;
    const signedUrl = await getSignedDocumentUrl(uploaded.storagePath, 120);
    window.open(signedUrl, '_blank', 'noopener,noreferrer');
    return { storagePath: uploaded.storagePath, signedUrl, quotaWarning };
  } catch {
    // Fallback cleanly to local Blob preview if Storage quota or network blocks upload
    const localUrl = URL.createObjectURL(blob);
    window.open(localUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(localUrl), 60000);
    return { storagePath: path, signedUrl: localUrl, quotaWarning };
  }
}

export interface InvoicePdfInput {
  id?: string;
  invoice_number: string;
  invoice_date: string;
  patient_id: string;
  patient_name: string;
  patient_code?: string;
  patient_phone?: string;
  patient_gstin?: string;
  place_of_supply?: string;
  supply_type?: 'INTRA_STATE' | 'INTER_STATE' | string;
  subtotal: number;
  discount_amount: number;
  tax_rate: number;
  tax_amount: number;
  cgst_amount?: number;
  sgst_amount?: number;
  igst_amount?: number;
  refund_amount?: number;
  total_amount: number;
  amount_paid: number;
  balance_amount: number;
  status: string;
  items: Array<{
    item_name: string;
    item_type?: string;
    hsn_code?: string;
    gst_rate?: number;
    quantity: number;
    unit_price: number;
    discount_amount?: number;
    tax_amount?: number;
    total_price: number;
  }>;
  clinic_name?: string;
  clinic_address?: string;
  clinic_phone?: string;
  clinic_tax_id?: string;
  clinic_state?: string;
  footer?: string;
}

export function buildInvoicePdfBlob(inv: InvoicePdfInput): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 14;

  doc.setFillColor(71, 118, 230);
  doc.rect(0, 0, pageWidth, 4, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(32, 36, 58);
  doc.text(inv.clinic_name || 'CLINIQ Clinic', 15, y + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90, 102, 122);
  doc.text(
    [inv.clinic_address || 'CLINIQ – Clinic Management System', inv.clinic_state].filter(Boolean).join(', '),
    15,
    y + 10
  );
  doc.text(
    `Phone: ${inv.clinic_phone || '-'}${inv.clinic_tax_id ? `   |   GSTIN: ${inv.clinic_tax_id}` : ''}`,
    15,
    y + 15
  );

  doc.setFillColor(239, 246, 255);
  doc.roundedRect(136, y - 2, 59, 21, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(37, 99, 235);
  doc.text(inv.clinic_tax_id || Number(inv.tax_amount) > 0 ? 'TAX INVOICE' : 'INVOICE / RECEIPT', 139, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.text(`${inv.invoice_number}  (${inv.status})`, 139, y + 11);
  doc.text(`Date: ${inv.invoice_date}`, 139, y + 16);

  y += 26;
  const hasB2bMeta = Boolean(inv.patient_gstin || inv.place_of_supply);
  doc.setFillColor(247, 249, 252);
  doc.roundedRect(15, y, pageWidth - 30, hasB2bMeta ? 21 : 16, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(32, 36, 58);
  doc.text(`Billed To: ${inv.patient_name}`, 19, y + 6.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Patient ID: ${inv.patient_code || '-'}   |   Phone: ${inv.patient_phone || '-'}`, 19, y + 12.5);
  if (hasB2bMeta) {
    doc.text(
      `GSTIN: ${inv.patient_gstin || 'Unregistered'}   |   Place of Supply: ${inv.place_of_supply || inv.clinic_state || '-'} (${inv.supply_type === 'INTER_STATE' ? 'IGST' : 'CGST+SGST'})`,
      19,
      y + 18
    );
  }

  y += hasB2bMeta ? 27 : 22;

  doc.setFillColor(32, 36, 58);
  doc.rect(15, y, pageWidth - 30, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  doc.text('#', 17, y + 5.5);
  doc.text('Service / Item Description', 24, y + 5.5);
  doc.text('HSN/SAC', 98, y + 5.5);
  doc.text('Qty', 120, y + 5.5);
  doc.text('Rate', 132, y + 5.5);
  doc.text('GST%', 154, y + 5.5);
  doc.text('Total', 172, y + 5.5);
  y += 10;

  doc.setTextColor(32, 36, 58);
  doc.setFont('helvetica', 'normal');

  (inv.items || []).forEach((it, idx) => {
    if (y > 235) {
      doc.addPage();
      y = 18;
    }
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(15, y - 2, pageWidth - 30, 8, 'F');
    }
    doc.text(String(idx + 1), 17, y + 3.5);
    doc.text(doc.splitTextToSize(it.item_name || 'Service', 70)[0], 24, y + 3.5);
    doc.text(String(it.hsn_code || (it.item_type === 'MEDICINE' ? '3004' : '999312')), 98, y + 3.5);
    doc.text(String(it.quantity || 1), 120, y + 3.5);
    doc.text(formatInr(it.unit_price), 132, y + 3.5);
    doc.text(`${Number(it.gst_rate ?? inv.tax_rate ?? 0)}%`, 154, y + 3.5);
    doc.setFont('helvetica', 'bold');
    doc.text(formatInr(it.total_price), 172, y + 3.5);
    doc.setFont('helvetica', 'normal');
    y += 8.5;
  });

  y += 6;
  doc.setDrawColor(218, 226, 238);
  doc.line(115, y, pageWidth - 15, y);
  y += 6;

  doc.setFontSize(9);
  doc.text('Taxable Subtotal:', 120, y);
  doc.text(formatInr(inv.subtotal), 165, y);
  y += 5.5;

  if (Number(inv.discount_amount) > 0) {
    doc.text('Discount:', 120, y);
    doc.text(`- ${formatInr(inv.discount_amount)}`, 165, y);
    y += 5.5;
  }

  const cgst = Number(inv.cgst_amount || 0);
  const sgst = Number(inv.sgst_amount || 0);
  const igst = Number(inv.igst_amount || 0);

  if (igst > 0) {
    doc.text(`IGST (${inv.tax_rate || 0}%):`, 120, y);
    doc.text(formatInr(igst), 165, y);
    y += 5.5;
  } else if (cgst > 0 || sgst > 0) {
    doc.text('CGST:', 120, y);
    doc.text(formatInr(cgst), 165, y);
    y += 5.5;
    doc.text('SGST:', 120, y);
    doc.text(formatInr(sgst), 165, y);
    y += 5.5;
  } else {
    doc.text(`GST (${inv.tax_rate || 0}%):`, 120, y);
    doc.text(formatInr(inv.tax_amount), 165, y);
    y += 5.5;
  }

  if (Number(inv.refund_amount) > 0) {
    doc.setTextColor(180, 83, 9);
    doc.text('Credit Note / Refund:', 120, y);
    doc.text(`- ${formatInr(Number(inv.refund_amount || 0))}`, 165, y);
    doc.setTextColor(32, 36, 58);
    y += 5.5;
  }

  y += 1.5;
  doc.setFillColor(240, 249, 255);
  doc.roundedRect(115, y - 4, 80, 10, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Grand Total:', 120, y + 2.5);
  doc.text(formatInr(inv.total_amount), 163, y + 2.5);
  y += 12;

  doc.setFontSize(9.5);
  doc.setTextColor(22, 163, 74);
  doc.text(`Amount Paid: ${formatInr(inv.amount_paid)}`, 120, y);
  y += 6;
  doc.setTextColor(inv.balance_amount > 0 ? 220 : 71, inv.balance_amount > 0 ? 38 : 85, inv.balance_amount > 0 ? 38 : 105);
  doc.text(`Balance Due: ${formatInr(inv.balance_amount)}`, 120, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(120, 130, 145);
  doc.text(inv.footer || 'Thank you for choosing CLINIQ Clinic • Computer-generated Tax Invoice.', 15, 286);

  return doc.output('blob');
}

export async function generateAndOpenInvoicePdf(
  inv: InvoicePdfInput
): Promise<{ storagePath: string; signedUrl: string }> {
  const blob = buildInvoicePdfBlob(inv);
  const path = `clinic/patients/${inv.patient_id}/reports/${inv.invoice_number}.pdf`;
  try {
    await uploadPrivateDocument(path, blob, 'application/pdf', true);
    const signedUrl = await getSignedDocumentUrl(path, 120);
    window.open(signedUrl, '_blank', 'noopener,noreferrer');
    return { storagePath: path, signedUrl };
  } catch {
    const localUrl = URL.createObjectURL(blob);
    window.open(localUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(localUrl), 60000);
    return { storagePath: path, signedUrl: localUrl };
  }
}

export interface PaymentReceiptPdfInput {
  id?: string;
  payment_number: string;
  payment_date: string;
  invoice_number: string;
  invoice_total: number;
  amount_paid_now: number;
  total_paid_to_date: number;
  balance_due: number;
  payment_method: string;
  transaction_reference?: string;
  notes?: string;
  is_refund?: boolean;
  patient_id: string;
  patient_name: string;
  patient_code?: string;
  patient_phone?: string;
  clinic_name?: string;
  clinic_address?: string;
  clinic_phone?: string;
  clinic_tax_id?: string;
  footer?: string;
}

export function buildPaymentReceiptPdfBlob(rec: PaymentReceiptPdfInput): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 14;

  doc.setFillColor(32, 178, 107);
  doc.rect(0, 0, pageWidth, 4, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(32, 36, 58);
  doc.text(rec.clinic_name || 'CLINIQ Dermatology & Hair Clinic', 15, y + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90, 102, 122);
  doc.text(rec.clinic_address || 'CLINIQ – Clinic Management System', 15, y + 10);
  doc.text(
    `Phone: ${rec.clinic_phone || '-'}${rec.clinic_tax_id ? `   |   GSTIN: ${rec.clinic_tax_id}` : ''}`,
    15,
    y + 15
  );

  doc.setFillColor(236, 253, 245);
  doc.roundedRect(136, y - 2, 59, 20, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(5, 150, 105);
  doc.text(rec.is_refund ? 'REFUND RECEIPT' : 'PAYMENT RECEIPT', 140, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`${rec.payment_number}`, 140, y + 11);
  doc.text(`Date: ${rec.payment_date}`, 140, y + 16);

  y += 26;
  doc.setFillColor(247, 249, 252);
  doc.roundedRect(15, y, pageWidth - 30, 20, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(32, 36, 58);
  doc.text(`Received From: ${rec.patient_name}`, 19, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Patient ID: ${rec.patient_code || '-'}   |   Phone: ${rec.patient_phone || '-'}`, 19, y + 13);

  y += 28;
  doc.setDrawColor(220, 228, 240);
  doc.roundedRect(15, y, pageWidth - 30, 56, 3, 3, 'S');

  const lines: Array<[string, string, boolean?]> = [
    ['Reference Invoice #', rec.invoice_number],
    ['Payment Mode', rec.payment_method || 'Cash'],
    ['Transaction Reference', rec.transaction_reference || 'Front-desk settlement'],
    ['Invoice Grand Total', formatInr(rec.invoice_total)],
    [rec.is_refund ? 'Refund Amount' : 'Amount Received Now', formatInr(rec.amount_paid_now), true],
    ['Total Paid To Date', formatInr(rec.total_paid_to_date)],
    ['Remaining Balance Due', formatInr(rec.balance_due)],
  ];

  let lineY = y + 9;
  lines.forEach(([lbl, val, highlight]) => {
    doc.setFont('helvetica', highlight ? 'bold' : 'normal');
    doc.setFontSize(highlight ? 10.5 : 9.5);
    doc.setTextColor(highlight ? 5 : 51, highlight ? 150 : 65, highlight ? 105 : 85);
    doc.text(lbl, 22, lineY);
    doc.setFont('helvetica', 'bold');
    doc.text(val, 145, lineY);
    lineY += 7;
  });

  if (rec.notes) {
    y += 66;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Notes: ${rec.notes}`, 15, y);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(120, 130, 145);
  doc.text(rec.footer || 'CLINIQ – Authorized Clinic Payment Receipt. Computer generated.', 15, 286);

  return doc.output('blob');
}

export async function persistPaymentReceiptPdfToStorage(
  rec: PaymentReceiptPdfInput
): Promise<{ storagePath: string }> {
  const blob = buildPaymentReceiptPdfBlob(rec);
  const path = `clinic/patients/${rec.patient_id}/receipts/${rec.payment_number}.pdf`;
  await uploadPrivateDocument(path, blob, 'application/pdf', true);
  return { storagePath: path };
}

export async function generateAndOpenPaymentReceiptPdf(
  rec: PaymentReceiptPdfInput
): Promise<{ storagePath: string; signedUrl: string }> {
  const blob = buildPaymentReceiptPdfBlob(rec);
  const path = `clinic/patients/${rec.patient_id}/receipts/${rec.payment_number}.pdf`;
  try {
    await uploadPrivateDocument(path, blob, 'application/pdf', true);
    const signedUrl = await getSignedDocumentUrl(path, 120);
    window.open(signedUrl, '_blank', 'noopener,noreferrer');
    return { storagePath: path, signedUrl };
  } catch {
    const localUrl = URL.createObjectURL(blob);
    window.open(localUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(localUrl), 60000);
    return { storagePath: path, signedUrl: localUrl };
  }
}

export interface ConsultationSummaryPdfInput {
  encounter_date: string;
  patient_name: string;
  patient_code?: string;
  doctor_name: string;
  chief_complaint?: string;
  assessment?: string;
  treatment_plan?: string;
  follow_up_instructions?: string;
  follow_up_date?: string;
  clinic_name?: string;
}

export function buildConsultationSummaryPdfBlob(c: ConsultationSummaryPdfInput): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 16;

  doc.setFillColor(15, 157, 145);
  doc.rect(0, 0, pageWidth, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(c.clinic_name || 'CLINIQ Clinic — Consultation Summary', 15, y);
  y += 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Patient: ${c.patient_name} (${c.patient_code || '-'})   |   Doctor: ${c.doctor_name}   |   Date: ${c.encounter_date}`, 15, y);
  y += 10;

  const sections: Array<[string, string | undefined]> = [
    ['Chief Complaint', c.chief_complaint],
    ['Clinical Assessment / Diagnosis', c.assessment],
    ['Treatment & Care Plan', c.treatment_plan],
    ['Follow-Up Instructions', c.follow_up_instructions || (c.follow_up_date ? `Review on ${c.follow_up_date}` : 'As advised')],
  ];
  sections.forEach(([title, body]) => {
    if (!body) return;
    doc.setFont('helvetica', 'bold');
    doc.text(title, 15, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    const wrapped = doc.splitTextToSize(body, pageWidth - 30);
    doc.text(wrapped, 15, y);
    y += wrapped.length * 5 + 5;
  });

  return doc.output('blob');
}

export interface OwnerReportPdfInput {
  clinic_name: string;
  report_date: string;
  timezone: string;
  appointments_total: number;
  appointments_completed: number;
  appointments_cancelled: number;
  appointments_no_show: number;
  consultations_count: number;
  new_patients_count: number;
  total_billed: number;
  total_collected: number;
  cash_collected: number;
  upi_collected: number;
  card_collected: number;
  pending_payments_total: number;
  overdue_invoices_count: number;
  low_stock_count: number;
  expiring_batches_count: number;
  whatsapp_conversations_count: number;
  human_handoffs_count: number;
  feedback_avg_rating?: number | null;
  feedback_count?: number;
}

export function buildOwnerReportPdfBlob(r: OwnerReportPdfInput): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 16;

  doc.setFillColor(32, 36, 58);
  doc.rect(0, 0, pageWidth, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(32, 36, 58);
  doc.text(`${r.clinic_name || 'CLINIQ'} — Daily Owner Report`, 15, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(`Date: ${r.report_date}   |   Timezone: ${r.timezone || 'Asia/Kolkata'}`, 15, y);
  y += 10;

  const metrics: Array<[string, string]> = [
    ['Total Appointments Scheduled', String(r.appointments_total)],
    ['Completed Consultations', `${r.appointments_completed} appts / ${r.consultations_count} EMRs`],
    ['Cancelled / No-Show', `${r.appointments_cancelled} cancelled / ${r.appointments_no_show} no-show`],
    ['New Patients Registered', String(r.new_patients_count)],
    ['Total Billed Today', formatInr(r.total_billed)],
    ['Total Collected Today', formatInr(r.total_collected)],
    ['Collection Split (Cash / UPI / Card)', `${formatInr(r.cash_collected)} / ${formatInr(r.upi_collected)} / ${formatInr(r.card_collected)}`],
    ['Total Pending Receivables', `${formatInr(r.pending_payments_total)} (${r.overdue_invoices_count} overdue)`],
    ['Inventory Alerts (Low / Expiring 30d)', `${r.low_stock_count} low stock / ${r.expiring_batches_count} expiring`],
    ['WhatsApp Conversations & Handoffs', `${r.whatsapp_conversations_count} chats (${r.human_handoffs_count} waiting human)`],
    ['Patient Feedback Rating', r.feedback_count ? `${r.feedback_avg_rating ?? '-'}/5 (${r.feedback_count} responses)` : 'No ratings submitted'],
  ];

  doc.setTextColor(32, 36, 58);
  metrics.forEach(([k, v], idx) => {
    if (idx % 2 === 0) {
      doc.setFillColor(248, 250, 252);
      doc.rect(15, y - 4, pageWidth - 30, 8, 'F');
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(k, 19, y + 1);
    doc.setFont('helvetica', 'normal');
    doc.text(v, 118, y + 1);
    y += 9;
  });

  doc.setFontSize(7.5);
  doc.setTextColor(120, 130, 145);
  doc.text('Executive non-PHI summary generated by CLINIQ Automation Engine.', 15, 286);
  return doc.output('blob');
}

export function downloadOwnerReportPdf(r: OwnerReportPdfInput) {
  const blob = buildOwnerReportPdfBlob(r);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `CLINIQ_Owner_Report_${r.report_date}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export interface LabReportPdfInput {
  order_id?: string;
  order_number: string;
  order_date: string;
  priority?: string;
  status: string;
  patient_id: string;
  patient_name: string;
  patient_code?: string;
  patient_age?: number | string | null;
  patient_gender?: string;
  doctor_name?: string;
  clinic_name?: string;
  clinic_address?: string;
  clinic_phone?: string;
  clinic_logo_data_url?: string;
  doctor_signature_data_url?: string;
  clinical_notes?: string;
  requisition_notes?: string;
  review_notes?: string;
  reviewed_at?: string;
  results: Array<{
    test_name: string;
    abnormal_flag?: string;
    summary_interpretation?: string;
    result_values?: Array<{
      parameter: string;
      value: string;
      unit?: string;
      reference_range?: string;
      flag?: string;
    }>;
  }>;
}

export function buildLabRequisitionPdfBlob(data: LabReportPdfInput): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 14;

  doc.setFillColor(37, 99, 235);
  doc.rect(0, 0, pageWidth, 4, 'F');

  const logoAdded = tryAddImage(doc, data.clinic_logo_data_url, 15, y, 14, 14);
  const textX = logoAdded ? 33 : 15;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(37, 99, 235);
  doc.text(data.clinic_name || 'CLINIQ Clinic', textX, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90, 102, 122);
  doc.text(data.clinic_address || 'Laboratory Test Requisition Form', textX, y + 10);
  doc.text(`Ph: ${data.clinic_phone || '-'}`, textX, y + 14.5);

  doc.setFillColor(239, 246, 255);
  doc.roundedRect(138, y - 2, 57, 20, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(30, 64, 175);
  doc.text(`REQ: ${data.order_number}`, 142, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Date: ${data.order_date}`, 142, y + 11);
  doc.text(`Priority: ${data.priority || 'ROUTINE'}`, 142, y + 16);

  y += 24;
  doc.setDrawColor(218, 226, 238);
  doc.line(15, y, pageWidth - 15, y);
  y += 6;

  doc.setFillColor(248, 250, 252);
  doc.roundedRect(15, y, pageWidth - 30, 18, 2, 2, 'F');
  doc.setTextColor(32, 36, 58);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`Patient: ${data.patient_name}`, 19, y + 6.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`ID: ${data.patient_code || '-'} | Age/Gender: ${data.patient_age ?? '-'}Y / ${data.patient_gender || '-'}`, 19, y + 12.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`Ordering Doctor: ${data.doctor_name || 'Consulting Doctor'}`, 118, y + 6.5);

  y += 24;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Ordered Laboratory Investigations:', 15, y);
  y += 6;

  (data.results || []).forEach((r, idx) => {
    doc.setFillColor(idx % 2 === 0 ? 248 : 255, 250, 252);
    doc.rect(15, y - 3.5, pageWidth - 30, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(`${idx + 1}. ${r.test_name}`, 19, y + 1.5);
    y += 9;
  });

  if (data.clinical_notes || data.requisition_notes) {
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('Clinical / Sample Instructions:', 15, y);
    doc.setFont('helvetica', 'normal');
    const noteLines = doc.splitTextToSize([data.clinical_notes, data.requisition_notes].filter(Boolean).join(' • '), pageWidth - 30);
    doc.text(noteLines, 15, y + 5);
  }

  tryAddImage(doc, data.doctor_signature_data_url, 150, 255, 38, 12);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(`${data.doctor_name || 'Authorized Physician'}`, 145, 271);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(120, 130, 145);
  doc.text('CLINIQ Laboratory Requisition • Present this slip at sample collection.', 15, 287);

  return doc.output('blob');
}

export function buildLabReportPdfBlob(data: LabReportPdfInput): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 14;

  doc.setFillColor(15, 118, 110);
  doc.rect(0, 0, pageWidth, 4, 'F');

  const logoAdded = tryAddImage(doc, data.clinic_logo_data_url, 15, y, 14, 14);
  const textX = logoAdded ? 33 : 15;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 118, 110);
  doc.text(data.clinic_name || 'CLINIQ Clinical Diagnostics', textX, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90, 102, 122);
  doc.text(data.clinic_address || 'Structured Laboratory Report', textX, y + 10);
  doc.text(`Ph: ${data.clinic_phone || '-'}`, textX, y + 14.5);

  doc.setFillColor(240, 253, 250);
  doc.roundedRect(138, y - 2, 57, 20, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 118, 110);
  doc.text(`LAB: ${data.order_number}`, 142, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Date: ${data.order_date}`, 142, y + 11);
  doc.text(`Status: ${data.status}`, 142, y + 16);

  y += 24;
  doc.setFillColor(247, 249, 252);
  doc.roundedRect(15, y, pageWidth - 30, 18, 2, 2, 'F');
  doc.setTextColor(32, 36, 58);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`Patient: ${data.patient_name}`, 19, y + 6.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`ID: ${data.patient_code || '-'} | Age/Gender: ${data.patient_age ?? '-'}Y / ${data.patient_gender || '-'}`, 19, y + 12.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`Referred By: ${data.doctor_name || 'Clinic Physician'}`, 118, y + 6.5);

  y += 24;

  for (const res of data.results || []) {
    if (y > 240) {
      doc.addPage();
      y = 18;
    }
    doc.setFillColor(32, 36, 58);
    doc.rect(15, y, pageWidth - 30, 7.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(`${res.test_name}`, 18, y + 5);
    doc.text(`Status: ${res.abnormal_flag || 'NORMAL'}`, pageWidth - 48, y + 5);
    y += 9;

    const params = Array.isArray(res.result_values) ? res.result_values : [];
    if (params.length > 0) {
      doc.setFillColor(241, 245, 249);
      doc.rect(15, y - 1, pageWidth - 30, 6.5, 'F');
      doc.setTextColor(51, 65, 85);
      doc.setFontSize(8);
      doc.text('Parameter', 18, y + 3.5);
      doc.text('Observed Value', 88, y + 3.5);
      doc.text('Unit', 124, y + 3.5);
      doc.text('Reference Range', 146, y + 3.5);
      doc.text('Flag', 182, y + 3.5);
      y += 7;

      for (const p of params) {
        if (y > 258) {
          doc.addPage();
          y = 18;
        }
        const flag = String(p.flag || 'NORMAL').toUpperCase();
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(32, 36, 58);
        doc.text(doc.splitTextToSize(String(p.parameter || '-'), 66), 18, y + 3.5);
        doc.setFont('helvetica', flag === 'NORMAL' ? 'normal' : 'bold');
        if (flag === 'CRITICAL' || flag === 'HIGH') doc.setTextColor(185, 28, 28);
        else if (flag === 'LOW') doc.setTextColor(180, 83, 9);
        doc.text(String(p.value || '-'), 88, y + 3.5);
        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'normal');
        doc.text(String(p.unit || '-'), 124, y + 3.5);
        doc.text(String(p.reference_range || '-'), 146, y + 3.5);
        doc.setFont('helvetica', 'bold');
        doc.text(flag, 182, y + 3.5);
        y += 6.5;
      }
    }

    if (res.summary_interpretation) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      const interp = doc.splitTextToSize(`Note: ${res.summary_interpretation}`, pageWidth - 34);
      doc.text(interp, 18, y + 3);
      y += interp.length * 4 + 3;
    }
    y += 5;
  }

  if (data.review_notes) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 118, 110);
    doc.text('Doctor Review & Clinical Sign-off:', 15, y + 2);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(32, 36, 58);
    const revLines = doc.splitTextToSize(data.review_notes, pageWidth - 30);
    doc.text(revLines, 15, y + 7);
    y += revLines.length * 4.5 + 8;
  }

  const sigY = Math.max(y + 4, 258);
  tryAddImage(doc, data.doctor_signature_data_url, 150, sigY - 12, 38, 11);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(32, 36, 58);
  const signState = data.status === 'REVIEWED' ? 'Reviewed & Approved' : 'Provisional Report';
  doc.text(`${data.doctor_name || 'Physician'} (${signState})`, 132, sigY + 3);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(120, 130, 145);
  doc.text('CLINIQ Structured Diagnostic Report • Confidential Patient Medical Record.', 15, 288);

  return doc.output('blob');
}

export async function generateAndOpenLabRequisitionPdf(data: LabReportPdfInput): Promise<void> {
  const blob = buildLabRequisitionPdfBlob(data);
  const path = `clinic/patients/${data.patient_id}/reports/REQ_${data.order_number}.pdf`;
  try {
    await uploadPrivateDocument(path, blob, 'application/pdf', true);
    const signedUrl = await getSignedDocumentUrl(path, 120);
    window.open(signedUrl, '_blank', 'noopener,noreferrer');
  } catch {
    const localUrl = URL.createObjectURL(blob);
    window.open(localUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(localUrl), 60000);
  }
}

export async function generateAndOpenLabReportPdf(data: LabReportPdfInput): Promise<void> {
  const blob = buildLabReportPdfBlob(data);
  const path = `clinic/patients/${data.patient_id}/reports/REPORT_${data.order_number}.pdf`;
  try {
    await uploadPrivateDocument(path, blob, 'application/pdf', true);
    const signedUrl = await getSignedDocumentUrl(path, 120);
    window.open(signedUrl, '_blank', 'noopener,noreferrer');
  } catch {
    const localUrl = URL.createObjectURL(blob);
    window.open(localUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(localUrl), 60000);
  }
}

// ============================================================================
// PHASE 3: Pharmacy Tax Bill, Credit Note & Advanced Financial Report PDFs
// ============================================================================

export interface PharmacyBillPdfInput {
  id?: string;
  sale_number: string;
  sale_date: string;
  patient_id?: string | null;
  patient_name: string;
  patient_code?: string;
  patient_phone?: string;
  payment_method: string;
  supply_type?: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  cgst_amount?: number;
  sgst_amount?: number;
  igst_amount?: number;
  total_amount: number;
  status?: string;
  items: Array<{
    medicine_name: string;
    batch_number: string;
    expiry_date: string;
    hsn_code?: string;
    gst_rate?: number;
    quantity: number;
    unit_price: number;
    total_price: number;
  }>;
  clinic_name?: string;
  clinic_address?: string;
  clinic_phone?: string;
  clinic_tax_id?: string;
}

export function buildPharmacyBillPdfBlob(sale: PharmacyBillPdfInput): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 14;

  doc.setFillColor(13, 148, 136);
  doc.rect(0, 0, pageWidth, 4, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(sale.clinic_name || 'CLINIQ Pharmacy', 15, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(sale.clinic_address || 'Retail & Dispensing Pharmacy', 15, y + 10);
  doc.text(
    `Phone: ${sale.clinic_phone || '-'}${sale.clinic_tax_id ? `  |  GSTIN: ${sale.clinic_tax_id}` : ''}`,
    15,
    y + 15
  );

  doc.setFillColor(240, 253, 250);
  doc.roundedRect(138, y - 2, 57, 20, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 118, 110);
  doc.text('PHARMACY TAX BILL', 141, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.text(`${sale.sale_number} (${sale.status || 'COMPLETED'})`, 141, y + 11);
  doc.text(`Date: ${sale.sale_date}`, 141, y + 16);

  y += 25;
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(15, y, pageWidth - 30, 14, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(`Customer: ${sale.patient_name || 'Walk-in Patient'}`, 19, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `ID: ${sale.patient_code || 'WALK-IN'}  |  Phone: ${sale.patient_phone || '-'}  |  Mode: ${sale.payment_method}`,
    19,
    y + 11.5
  );
  y += 20;

  doc.setFillColor(15, 23, 42);
  doc.rect(15, y, pageWidth - 30, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(255, 255, 255);
  doc.text('Medicine', 18, y + 5.3);
  doc.text('Batch / Exp', 82, y + 5.3);
  doc.text('HSN', 118, y + 5.3);
  doc.text('Qty', 136, y + 5.3);
  doc.text('GST%', 150, y + 5.3);
  doc.text('Amount', 172, y + 5.3);
  y += 10;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  (sale.items || []).forEach((it, idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(15, y - 2, pageWidth - 30, 8, 'F');
    }
    doc.text(doc.splitTextToSize(it.medicine_name, 60)[0], 18, y + 3.5);
    doc.text(`${it.batch_number} (${it.expiry_date})`, 82, y + 3.5);
    doc.text(it.hsn_code || '3004', 118, y + 3.5);
    doc.text(String(it.quantity), 136, y + 3.5);
    doc.text(`${it.gst_rate ?? 0}%`, 150, y + 3.5);
    doc.setFont('helvetica', 'bold');
    doc.text(formatInr(it.total_price), 172, y + 3.5);
    doc.setFont('helvetica', 'normal');
    y += 8.5;
  });

  y += 6;
  doc.setDrawColor(203, 213, 225);
  doc.line(120, y, pageWidth - 15, y);
  y += 6;
  doc.setFontSize(9);
  doc.text('Subtotal (Excl. GST):', 120, y);
  doc.text(formatInr(sale.subtotal), 165, y);
  y += 5.5;
  if (Number(sale.discount_amount) > 0) {
    doc.text('Discount:', 120, y);
    doc.text(`- ${formatInr(sale.discount_amount)}`, 165, y);
    y += 5.5;
  }
  const cgst = Number(sale.cgst_amount || 0);
  const sgst = Number(sale.sgst_amount || 0);
  const igst = Number(sale.igst_amount || 0);
  if (igst > 0) {
    doc.text('IGST:', 120, y);
    doc.text(formatInr(igst), 165, y);
    y += 5.5;
  } else {
    doc.text('CGST:', 120, y);
    doc.text(formatInr(cgst), 165, y);
    y += 5.5;
    doc.text('SGST:', 120, y);
    doc.text(formatInr(sgst), 165, y);
    y += 5.5;
  }
  y += 2;
  doc.setFillColor(240, 253, 250);
  doc.roundedRect(118, y - 4, 77, 10, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Net Paid:', 122, y + 2.5);
  doc.text(formatInr(sale.total_amount), 163, y + 2.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Dispensed by verified clinic pharmacy counter • Keep out of reach of children.', 15, 286);
  return doc.output('blob');
}

export async function generateAndOpenPharmacyBillPdf(sale: PharmacyBillPdfInput): Promise<void> {
  const blob = buildPharmacyBillPdfBlob(sale);
  const localUrl = URL.createObjectURL(blob);
  window.open(localUrl, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(localUrl), 60000);
}

export interface CreditNotePdfInput {
  credit_note_number: string;
  credit_date: string;
  invoice_number: string;
  patient_name: string;
  patient_code?: string;
  reason: string;
  subtotal: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  tax_amount: number;
  total_amount: number;
  refund_mode: string;
  status: string;
  clinic_name?: string;
  clinic_address?: string;
  clinic_phone?: string;
  clinic_tax_id?: string;
}

export function buildCreditNotePdfBlob(cn: CreditNotePdfInput): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 16;

  doc.setFillColor(217, 119, 6);
  doc.rect(0, 0, pageWidth, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(32, 36, 58);
  doc.text(cn.clinic_name || 'CLINIQ Clinic', 15, y + 3);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(cn.clinic_address || '', 15, y + 9);
  doc.text(`GSTIN: ${cn.clinic_tax_id || '-'} | Phone: ${cn.clinic_phone || '-'}`, 15, y + 14);

  doc.setFillColor(255, 251, 235);
  doc.roundedRect(136, y - 2, 59, 19, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(180, 83, 9);
  doc.text('GST CREDIT NOTE', 140, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`${cn.credit_note_number} (${cn.status})`, 140, y + 10.5);
  doc.text(`Date: ${cn.credit_date}`, 140, y + 15.5);

  y += 28;
  doc.setTextColor(32, 36, 58);
  doc.setFontSize(9.5);
  doc.text(`Patient: ${cn.patient_name} (${cn.patient_code || '-'})`, 15, y);
  doc.text(`Original Invoice #: ${cn.invoice_number}`, 15, y + 6);
  doc.text(`Reason: ${cn.reason}`, 15, y + 12);
  doc.text(`Refund Mode: ${cn.refund_mode}`, 15, y + 18);

  y += 28;
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(15, y, pageWidth - 30, 38, 2, 2, 'F');
  doc.setFontSize(9.5);
  doc.text('Taxable Credit:', 22, y + 9);
  doc.text(formatInr(cn.subtotal), 160, y + 9);
  doc.text('CGST Reversal:', 22, y + 16);
  doc.text(formatInr(cn.cgst_amount), 160, y + 16);
  doc.text('SGST Reversal:', 22, y + 22);
  doc.text(formatInr(cn.sgst_amount), 160, y + 22);
  if (Number(cn.igst_amount) > 0) {
    doc.text('IGST Reversal:', 22, y + 28);
    doc.text(formatInr(cn.igst_amount), 160, y + 28);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Total Credit / Refund Amount:', 22, y + 34);
  doc.text(formatInr(cn.total_amount), 160, y + 34);

  return doc.output('blob');
}

export async function generateAndOpenCreditNotePdf(cn: CreditNotePdfInput): Promise<void> {
  const blob = buildCreditNotePdfBlob(cn);
  const localUrl = URL.createObjectURL(blob);
  window.open(localUrl, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(localUrl), 60000);
}

export interface FinancialReportPdfInput {
  clinic_name?: string;
  start_date: string;
  end_date: string;
  summary: Record<string, any>;
  gst_breakdown?: Array<any>;
  doctor_revenue?: Array<any>;
  payment_modes?: Array<any>;
}

export function buildFinancialReportPdfBlob(rep: FinancialReportPdfInput): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 16;

  doc.setFillColor(37, 99, 235);
  doc.rect(0, 0, pageWidth, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(`${rep.clinic_name || 'CLINIQ'} — Financial & GST Statement`, 15, y + 3);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`Reporting Period: ${rep.start_date} to ${rep.end_date}`, 15, y + 10);

  y += 18;
  const s = rep.summary || {};
  const kpis: Array<[string, string]> = [
    ['Total Gross Revenue (Billed + Pharmacy - Credits)', formatInr(Number(s.total_gross_revenue || 0))],
    ['Total Cash Inflow (Collections + Pharmacy - Refunds)', formatInr(Number(s.total_cash_inflow || 0))],
    ['Operating Expenses & Supplier Payments', formatInr(Number(s.expenses_total || 0))],
    ['Net Profit (Cash Basis)', formatInr(Number(s.net_profit_cash || 0))],
    ['Total GST Collected (CGST + SGST + IGST)', `${formatInr(Number(s.total_gst_collected || 0))} (CGST ${formatInr(Number(s.cgst_total || 0))} / SGST ${formatInr(Number(s.sgst_total || 0))} / IGST ${formatInr(Number(s.igst_total || 0))})`],
    ['Outstanding Receivables', formatInr(Number(s.outstanding_receivables || 0))],
  ];

  doc.setFillColor(248, 250, 252);
  doc.roundedRect(15, y, pageWidth - 30, kpis.length * 7 + 8, 2, 2, 'F');
  y += 7;
  kpis.forEach(([label, val]) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(label, 19, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(val, 112, y);
    y += 7;
  });

  y += 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('GST HSN/SAC Tax Summary', 15, y);
  y += 5;
  doc.setFontSize(8);
  const slabs = rep.gst_breakdown || [];
  if (slabs.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.text('No itemized GST entries recorded in this period.', 15, y + 4);
    y += 10;
  } else {
    doc.setFillColor(15, 23, 42);
    doc.rect(15, y, pageWidth - 30, 7, 'F');
    doc.setTextColor(255, 255, 255);
    doc.text('HSN/SAC', 18, y + 4.8);
    doc.text('Rate', 45, y + 4.8);
    doc.text('Taxable', 68, y + 4.8);
    doc.text('CGST', 102, y + 4.8);
    doc.text('SGST', 132, y + 4.8);
    doc.text('IGST', 162, y + 4.8);
    y += 9;
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'normal');
    slabs.slice(0, 12).forEach((g: any) => {
      doc.text(String(g.hsn_code || '-'), 18, y + 3);
      doc.text(`${g.gst_rate ?? 0}%`, 45, y + 3);
      doc.text(formatInr(Number(g.taxable_value || 0)), 68, y + 3);
      doc.text(formatInr(Number(g.cgst_amount || 0)), 102, y + 3);
      doc.text(formatInr(Number(g.sgst_amount || 0)), 132, y + 3);
      doc.text(formatInr(Number(g.igst_amount || 0)), 162, y + 3);
      y += 6.5;
    });
  }

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Doctor-wise Revenue Breakdown', 15, y);
  y += 6;
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  (rep.doctor_revenue || []).slice(0, 10).forEach((d: any) => {
    doc.text(
      `${d.doctor_name}: ${d.invoice_count} inv | Billed ${formatInr(Number(d.billed_total || 0))} | Collected ${formatInr(Number(d.collected_total || 0))}`,
      18,
      y
    );
    y += 6;
  });

  doc.setFontSize(7.5);
  doc.setTextColor(120, 130, 145);
  doc.text('CLINIQ Financial & Accounting Export • Verify with your Chartered Accountant for GSTR filing.', 15, 286);
  return doc.output('blob');
}

export function downloadFinancialReportPdf(rep: FinancialReportPdfInput): void {
  const blob = buildFinancialReportPdfBlob(rep);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `CLINIQ_Financial_Report_${rep.start_date}_to_${rep.end_date}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
