export type GstSupplyType = 'INTRA_STATE' | 'INTER_STATE';

export interface GstLineInput {
  item_name?: string;
  description?: string;
  item_type?: string;
  hsn_code?: string;
  quantity: number;
  unit_price: number;
  discount_amount?: number;
  gst_rate?: number;
  tax_inclusive?: boolean;
}

export interface ComputedGstLine {
  item_name: string;
  hsn_code: string;
  quantity: number;
  unit_price: number;
  discount_amount: number;
  gst_rate: number;
  taxable_value: number;
  tax_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_price: number;
}

export interface GstSlabSummary {
  hsn_code: string;
  gst_rate: number;
  taxable_value: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_tax: number;
}

export interface ComputedGstInvoice {
  supply_type: GstSupplyType;
  subtotal: number;
  discount_amount: number;
  taxable_total: number;
  tax_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  effective_tax_rate: number;
  total_amount: number;
  lines: ComputedGstLine[];
  slabs: GstSlabSummary[];
}

export function roundCurrency(n: number): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

export function validateGstin(gstin: string | null | undefined): boolean {
  const clean = String(gstin || '').trim().toUpperCase();
  if (!clean) return true; // optional field when blank
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(clean);
}

export function splitGstAmount(
  taxAmount: number,
  supplyType: GstSupplyType = 'INTRA_STATE',
): { cgst: number; sgst: number; igst: number } {
  const tax = roundCurrency(Math.max(0, taxAmount));
  if (supplyType === 'INTER_STATE') {
    return { cgst: 0, sgst: 0, igst: tax };
  }
  const cgst = roundCurrency(tax / 2);
  const sgst = roundCurrency(tax - cgst);
  return { cgst, sgst, igst: 0 };
}

export function computeLineGst(
  input: GstLineInput,
  supplyType: GstSupplyType = 'INTRA_STATE',
): ComputedGstLine {
  const qty = Math.max(1, Math.floor(Number(input.quantity || 1)));
  const unitPrice = Math.max(0, Number(input.unit_price || 0));
  const disc = Math.max(0, Number(input.discount_amount || 0));
  const rate = Math.max(0, Number(input.gst_rate ?? 0));
  const gross = roundCurrency(Math.max(0, qty * unitPrice - disc));

  let taxable = gross;
  let taxAmount = 0;

  if (input.tax_inclusive && rate > 0) {
    taxable = roundCurrency(gross / (1 + rate / 100));
    taxAmount = roundCurrency(gross - taxable);
  } else {
    taxable = gross;
    taxAmount = roundCurrency((taxable * rate) / 100);
  }

  const split = splitGstAmount(taxAmount, supplyType);
  return {
    item_name: String(input.item_name || input.description || 'Clinic Service'),
    hsn_code: String(input.hsn_code || (input.item_type === 'MEDICINE' ? '3004' : '999312')),
    quantity: qty,
    unit_price: roundCurrency(unitPrice),
    discount_amount: roundCurrency(disc),
    gst_rate: rate,
    taxable_value: taxable,
    tax_amount: taxAmount,
    cgst_amount: split.cgst,
    sgst_amount: split.sgst,
    igst_amount: split.igst,
    total_price: roundCurrency(taxable + taxAmount),
  };
}

export function computeInvoiceGstTotals(
  items: GstLineInput[],
  options: {
    supplyType?: GstSupplyType;
    headerDiscount?: number;
    fallbackTaxRate?: number;
  } = {},
): ComputedGstInvoice {
  const supplyType: GstSupplyType =
    options.supplyType === 'INTER_STATE' ? 'INTER_STATE' : 'INTRA_STATE';
  const headerDiscount = roundCurrency(Math.max(0, Number(options.headerDiscount || 0)));

  const lines = (items || []).map((item) =>
    computeLineGst(
      {
        ...item,
        gst_rate:
          item.gst_rate !== undefined && item.gst_rate !== null
            ? item.gst_rate
            : options.fallbackTaxRate ?? 0,
      },
      supplyType,
    ),
  );

  const subtotal = roundCurrency(lines.reduce((s, l) => s + l.taxable_value, 0));
  const rawTax = roundCurrency(lines.reduce((s, l) => s + l.tax_amount, 0));
  const discountRatio = subtotal > 0 ? Math.max(0, subtotal - headerDiscount) / subtotal : 0;

  const adjustedTax =
    headerDiscount > 0 && subtotal > 0 ? roundCurrency(rawTax * discountRatio) : rawTax;

  const slabMap = new Map<string, GstSlabSummary>();
  lines.forEach((l) => {
    const key = `${l.hsn_code}::${l.gst_rate}`;
    const factor = headerDiscount > 0 && subtotal > 0 ? discountRatio : 1;
    const adjTaxable = roundCurrency(l.taxable_value * factor);
    const adjTax = roundCurrency((adjTaxable * l.gst_rate) / 100);
    const split = splitGstAmount(adjTax, supplyType);
    const prev = slabMap.get(key) || {
      hsn_code: l.hsn_code,
      gst_rate: l.gst_rate,
      taxable_value: 0,
      cgst_amount: 0,
      sgst_amount: 0,
      igst_amount: 0,
      total_tax: 0,
    };
    prev.taxable_value = roundCurrency(prev.taxable_value + adjTaxable);
    prev.cgst_amount = roundCurrency(prev.cgst_amount + split.cgst);
    prev.sgst_amount = roundCurrency(prev.sgst_amount + split.sgst);
    prev.igst_amount = roundCurrency(prev.igst_amount + split.igst);
    prev.total_tax = roundCurrency(prev.total_tax + adjTax);
    slabMap.set(key, prev);
  });

  const taxableTotal = roundCurrency(Math.max(0, subtotal - headerDiscount));
  const splitTotal = splitGstAmount(adjustedTax, supplyType);
  const totalAmount = roundCurrency(taxableTotal + adjustedTax);
  const effectiveTaxRate = taxableTotal > 0 ? roundCurrency((adjustedTax / taxableTotal) * 100) : 0;

  return {
    supply_type: supplyType,
    subtotal,
    discount_amount: headerDiscount,
    taxable_total: taxableTotal,
    tax_amount: adjustedTax,
    cgst_amount: splitTotal.cgst,
    sgst_amount: splitTotal.sgst,
    igst_amount: splitTotal.igst,
    effective_tax_rate: effectiveTaxRate,
    total_amount: totalAmount,
    lines,
    slabs: Array.from(slabMap.values()),
  };
}

export interface SupplierTransactionSummaryInput {
  transaction_type: string;
  amount: number;
}

export function computeSupplierBalance(
  openingBalance: number,
  transactions: SupplierTransactionSummaryInput[],
): {
  totalPurchases: number;
  totalPayments: number;
  totalCredits: number;
  payableBalance: number;
} {
  let totalPurchases = Math.max(0, Number(openingBalance || 0));
  let totalPayments = 0;
  let totalCredits = 0;

  for (const tx of transactions || []) {
    const type = String(tx.transaction_type || '').toUpperCase();
    const amt = Math.max(0, Number(tx.amount || 0));
    if (type === 'PURCHASE' || type === 'ADJUSTMENT') {
      totalPurchases += amt;
    } else if (type === 'PAYMENT') {
      totalPayments += amt;
    } else if (type === 'CREDIT_NOTE') {
      totalCredits += amt;
    }
  }

  return {
    totalPurchases: roundCurrency(totalPurchases),
    totalPayments: roundCurrency(totalPayments),
    totalCredits: roundCurrency(totalCredits),
    payableBalance: roundCurrency(totalPurchases - totalPayments - totalCredits),
  };
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function buildCsvContent(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...(rows || []).map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function triggerCsvDownload(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>,
): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return false;
  }
  const csv = buildCsvContent(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}
