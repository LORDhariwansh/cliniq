import { jsPDF } from 'jspdf';
import { uploadPrivateDocument, getSignedDocumentUrl } from './storageHelper';

function formatInr(amount: number): string {
  const n = Number(amount || 0);
  return `INR ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Renders multilingual UTF-8 text (including Hindi Devanagari) onto an offscreen canvas
 * so jsPDF embeds sharp legible Unicode without Helvetica font glyph clipping.
 */
function renderUnicodeTextStrip(
  lines: string[],
  widthPx = 1100,
  fontSizePx = 22
): { dataUrl: string; heightMm: number; widthMm: number } | null {
  try {
    const canvas = document.createElement('canvas');
    const lineHeight = Math.round(fontSizePx * 1.45);
    const padY = 16;
    const padX = 20;
    canvas.width = widthPx;
    canvas.height = padY * 2 + lines.length * lineHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#F7F9FC';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#DCE4F0';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);

    ctx.fillStyle = '#1E293B';
    ctx.font = `500 ${fontSizePx}px "Segoe UI", "Noto Sans Devanagari", "Mangal", Arial, sans-serif`;
    lines.forEach((line, idx) => {
      if (idx === 0) ctx.font = `700 ${fontSizePx}px "Segoe UI", "Noto Sans Devanagari", "Mangal", Arial, sans-serif`;
      else ctx.font = `500 ${fontSizePx - 1}px "Segoe UI", "Noto Sans Devanagari", "Mangal", Arial, sans-serif`;
      ctx.fillText(line, padX, padY + (idx + 1) * lineHeight - 6, widthPx - padX * 2);
    });

    const targetWidthMm = 180;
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
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 14;

  // Brand top bar
  doc.setFillColor(15, 157, 145);
  doc.rect(0, 0, pageWidth, 4, 'F');

  const logoAdded = tryAddImage(doc, data.clinic_logo_data_url, 15, y, 16, 16);
  const textX = logoAdded ? 35 : 15;

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(15, 157, 145);
  doc.text(data.clinic_name || 'CLINIQ Dermatology & Hair Clinic', textX, y + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90, 102, 122);
  doc.text(data.clinic_address || 'CLINIQ – Clinic Management System', textX, y + 10);
  doc.text(
    `Phone: ${data.clinic_phone || '-'}   |   Email: ${data.clinic_email || '-'}`,
    textX,
    y + 15
  );

  // Right Rx Badge
  doc.setFillColor(240, 253, 250);
  doc.roundedRect(140, y - 2, 55, 20, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 118, 110);
  doc.text(`Rx: ${data.prescription_number}`, 144, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Date: ${data.prescription_date}`, 144, y + 11);
  doc.text('CLINIQ – CMS', 144, y + 16);

  y += 24;
  doc.setDrawColor(218, 226, 238);
  doc.line(15, y, pageWidth - 15, y);
  y += 6;

  // Patient & Doctor Strip
  doc.setFillColor(247, 249, 252);
  doc.roundedRect(15, y, pageWidth - 30, 20, 2, 2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(32, 36, 58);
  doc.text(`Patient: ${data.patient_name}`, 19, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Patient ID: ${data.patient_code || '-'}   |   Age/Gender: ${data.patient_age ?? '-'} Y / ${data.patient_gender || '-'}`,
    19,
    y + 14
  );

  doc.setFont('helvetica', 'bold');
  doc.text(data.doctor_name, 125, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `${data.doctor_qualification || 'Dermatologist'} (${data.doctor_registration || 'MMC Reg.'})`,
    125,
    y + 14
  );

  y += 26;

  if (data.diagnosis_summary) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(32, 36, 58);
    doc.text('Provisional / Confirmed Diagnosis:', 15, y);
    doc.setFont('helvetica', 'normal');
    const diagLines = doc.splitTextToSize(data.diagnosis_summary, pageWidth - 30);
    doc.text(diagLines, 15, y + 5);
    y += 5 + diagLines.length * 4.5 + 3;
  }

  // Rx Symbol & Table Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 157, 145);
  doc.text('Rx', 15, y + 2);
  y += 6;

  doc.setFillColor(32, 36, 58);
  doc.rect(15, y, pageWidth - 30, 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(8.5);
  doc.text('#', 18, y + 5.5);
  doc.text('Medication & Strength', 26, y + 5.5);
  doc.text('Frequency / Timing', 98, y + 5.5);
  doc.text('Duration', 142, y + 5.5);
  doc.text('Instructions', 165, y + 5.5);
  y += 10;

  doc.setTextColor(32, 36, 58);
  doc.setFont('helvetica', 'normal');

  (data.items || []).forEach((item, idx) => {
    if (y > 240) {
      doc.addPage();
      y = 18;
    }
    const medTitle = `${item.medicine_name}${item.strength ? ` (${item.strength})` : ''}${
      item.dosage_form ? ` [${item.dosage_form}]` : ''
    }`;
    const medWrapped = doc.splitTextToSize(medTitle, 68);
    const freqText = `${item.frequency || 'Once daily'}${item.timing ? `\n${item.timing}` : ''}`;
    const freqWrapped = doc.splitTextToSize(freqText, 40);
    const instrWrapped = doc.splitTextToSize(item.instructions || 'As directed', 30);

    const rowHeight = Math.max(medWrapped.length, freqWrapped.length, instrWrapped.length) * 4.5 + 4;

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(15, y - 2, pageWidth - 30, rowHeight, 'F');
    }

    doc.setFont('helvetica', 'bold');
    doc.text(String(idx + 1), 18, y + 3);
    doc.text(medWrapped, 26, y + 3);
    doc.setFont('helvetica', 'normal');
    doc.text(freqWrapped, 98, y + 3);
    doc.text(item.duration || '14 days', 142, y + 3);
    doc.text(instrWrapped, 165, y + 3);

    y += rowHeight;
    doc.setDrawColor(235, 240, 248);
    doc.line(15, y - 1, pageWidth - 15, y - 1);
  });

  y += 5;

  if (data.investigations_advised) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('Investigations Advised:', 15, y);
    doc.setFont('helvetica', 'normal');
    const invLines = doc.splitTextToSize(data.investigations_advised, pageWidth - 30);
    doc.text(invLines, 15, y + 4.5);
    y += 5 + invLines.length * 4.2 + 2;
  }

  if (data.general_advice) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('Clinical Advice & Skincare Plan:', 15, y);
    doc.setFont('helvetica', 'normal');
    const advLines = doc.splitTextToSize(data.general_advice, pageWidth - 30);
    doc.text(advLines, 15, y + 4.5);
    y += 5 + advLines.length * 4.2 + 3;
  }

  // Bilingual Hindi + English Precaution Strip rendered cleanly on Canvas
  if (y < 248) {
    const strip = renderUnicodeTextStrip([
      'PRECAUTION / सावधानी:',
      'Use topical creams gently as directed and apply sunscreen every morning. Discontinue if severe irritation occurs.',
      'कृपया केवल निर्धारित दवाइयों का ही उपयोग करें और रोज़ सुबह सनस्क्रीन लगाएँ। जलन होने पर डॉक्टर से संपर्क करें।',
    ]);
    if (strip && y + strip.heightMm < 268) {
      doc.addImage(strip.dataUrl, 'PNG', 15, y + 2, strip.widthMm, strip.heightMm);
      y += strip.heightMm + 6;
    }
  }

  // Follow-up & Signature Footer
  const footerY = Math.max(y + 6, 266);
  doc.setDrawColor(218, 226, 238);
  doc.line(15, footerY - 4, pageWidth - 15, footerY - 4);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 118, 110);
  const followLabel =
    data.follow_up_date
      ? `Scheduled on ${data.follow_up_date}`
      : data.follow_up_days && data.follow_up_days > 0
      ? `After ${data.follow_up_days} days`
      : 'No follow-up required';
  doc.text(`Recommended Review Follow-Up: ${followLabel}`, 15, footerY + 2);

  tryAddImage(doc, data.doctor_signature_data_url, 146, footerY - 14, 38, 12);
  doc.setTextColor(32, 36, 58);
  const sigBadge = data.is_signed === false ? 'Draft — Unsigned' : 'Digitally Signed';
  doc.text(`${data.doctor_name} (${sigBadge})`, 128, footerY + 2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(120, 130, 145);
  doc.text(
    data.footer || 'CLINIQ – Clinic Management System • Generated via verified clinician session.',
    15,
    290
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
  subtotal: number;
  discount_amount: number;
  tax_rate: number;
  tax_amount: number;
  total_amount: number;
  amount_paid: number;
  balance_amount: number;
  status: string;
  items: Array<{
    item_name: string;
    item_type?: string;
    quantity: number;
    unit_price: number;
    discount_amount?: number;
    total_price: number;
  }>;
  clinic_name?: string;
  clinic_address?: string;
  clinic_phone?: string;
  clinic_tax_id?: string;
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
  doc.text(inv.clinic_name || 'CLINIQ Dermatology & Hair Clinic', 15, y + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90, 102, 122);
  doc.text(inv.clinic_address || 'CLINIQ – Clinic Management System', 15, y + 10);
  doc.text(
    `Phone: ${inv.clinic_phone || '-'}${inv.clinic_tax_id ? `   |   GSTIN: ${inv.clinic_tax_id}` : ''}`,
    15,
    y + 15
  );

  doc.setFillColor(239, 246, 255);
  doc.roundedRect(138, y - 2, 57, 20, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(37, 99, 235);
  doc.text('TAX INVOICE / RECEIPT', 141, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`${inv.invoice_number}   (${inv.status})`, 141, y + 11);
  doc.text(`Date: ${inv.invoice_date}`, 141, y + 16);

  y += 26;
  doc.setFillColor(247, 249, 252);
  doc.roundedRect(15, y, pageWidth - 30, 16, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(32, 36, 58);
  doc.text(`Billed To: ${inv.patient_name}`, 19, y + 6.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Patient ID: ${inv.patient_code || '-'}   |   Phone: ${inv.patient_phone || '-'}`, 19, y + 12.5);

  y += 22;

  doc.setFillColor(32, 36, 58);
  doc.rect(15, y, pageWidth - 30, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text('#', 18, y + 5.5);
  doc.text('Service / Item Description', 26, y + 5.5);
  doc.text('Qty', 118, y + 5.5);
  doc.text('Rate', 135, y + 5.5);
  doc.text('Amount', 168, y + 5.5);
  y += 10;

  doc.setTextColor(32, 36, 58);
  doc.setFont('helvetica', 'normal');

  (inv.items || []).forEach((it, idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(15, y - 2, pageWidth - 30, 8, 'F');
    }
    doc.text(String(idx + 1), 18, y + 3.5);
    doc.text(doc.splitTextToSize(it.item_name || 'Service', 86)[0], 26, y + 3.5);
    doc.text(String(it.quantity || 1), 118, y + 3.5);
    doc.text(formatInr(it.unit_price), 135, y + 3.5);
    doc.setFont('helvetica', 'bold');
    doc.text(formatInr(it.total_price), 168, y + 3.5);
    doc.setFont('helvetica', 'normal');
    y += 8.5;
  });

  y += 6;
  doc.setDrawColor(218, 226, 238);
  doc.line(120, y, pageWidth - 15, y);
  y += 6;

  doc.setFontSize(9);
  doc.text('Subtotal:', 125, y);
  doc.text(formatInr(inv.subtotal), 165, y);
  y += 6;

  if (Number(inv.discount_amount) > 0) {
    doc.text('Discount:', 125, y);
    doc.text(`- ${formatInr(inv.discount_amount)}`, 165, y);
    y += 6;
  }

  doc.text(`Tax (${inv.tax_rate || 0}%):`, 125, y);
  doc.text(formatInr(inv.tax_amount), 165, y);
  y += 7;

  doc.setFillColor(240, 249, 255);
  doc.roundedRect(120, y - 4, 75, 10, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Grand Total:', 125, y + 2.5);
  doc.text(formatInr(inv.total_amount), 162, y + 2.5);
  y += 12;

  doc.setFontSize(9.5);
  doc.setTextColor(22, 163, 74);
  doc.text(`Amount Paid: ${formatInr(inv.amount_paid)}`, 125, y);
  y += 6;
  doc.setTextColor(inv.balance_amount > 0 ? 220 : 71, inv.balance_amount > 0 ? 38 : 85, inv.balance_amount > 0 ? 38 : 105);
  doc.text(`Balance Due: ${formatInr(inv.balance_amount)}`, 125, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(120, 130, 145);
  doc.text(inv.footer || 'Thank you for choosing CLINIQ Dermatology & Hair Clinic.', 15, 286);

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
