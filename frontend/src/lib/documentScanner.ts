export interface ScanTransformOptions {
  rotationDegrees: 0 | 90 | 180 | 270;
  cropTopPct: number;
  cropRightPct: number;
  cropBottomPct: number;
  cropLeftPct: number;
  highContrast: boolean;
}

export const DEFAULT_SCAN_TRANSFORM: ScanTransformOptions = {
  rotationDegrees: 0,
  cropTopPct: 0,
  cropRightPct: 0,
  cropBottomPct: 0,
  cropLeftPct: 0,
  highContrast: false,
};

export function clampCropBox(opts: ScanTransformOptions): {
  leftFrac: number;
  topFrac: number;
  widthFrac: number;
  heightFrac: number;
} {
  const left = Math.max(0, Math.min(45, Number(opts.cropLeftPct || 0))) / 100;
  const right = Math.max(0, Math.min(45, Number(opts.cropRightPct || 0))) / 100;
  const top = Math.max(0, Math.min(45, Number(opts.cropTopPct || 0))) / 100;
  const bottom = Math.max(0, Math.min(45, Number(opts.cropBottomPct || 0))) / 100;
  return {
    leftFrac: left,
    topFrac: top,
    widthFrac: Math.max(0.1, 1 - left - right),
    heightFrac: Math.max(0.1, 1 - top - bottom),
  };
}

export function normalizeExtractedOcrText(raw: string | null | undefined): string {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function renderTransformedScan(
  sourceFileOrBlob: Blob,
  options: ScanTransformOptions,
): Promise<{ blob: Blob; previewUrl: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(sourceFileOrBlob);
  try {
    const rot = ((options.rotationDegrees % 360) + 360) % 360;
    const swapDims = rot === 90 || rot === 270;
    const rotatedW = swapDims ? bitmap.height : bitmap.width;
    const rotatedH = swapDims ? bitmap.width : bitmap.height;

    const rotCanvas = document.createElement('canvas');
    rotCanvas.width = rotatedW;
    rotCanvas.height = rotatedH;
    const rCtx = rotCanvas.getContext('2d');
    if (!rCtx) throw new Error('Canvas 2D unavailable for rotation');

    rCtx.save();
    rCtx.translate(rotatedW / 2, rotatedH / 2);
    rCtx.rotate((rot * Math.PI) / 180);
    rCtx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    rCtx.restore();

    const crop = clampCropBox(options);
    const sx = Math.round(rotatedW * crop.leftFrac);
    const sy = Math.round(rotatedH * crop.topFrac);
    const sw = Math.max(10, Math.round(rotatedW * crop.widthFrac));
    const sh = Math.max(10, Math.round(rotatedH * crop.heightFrac));

    const maxSide = 2200;
    const scale = Math.min(1, maxSide / Math.max(sw, sh));
    const outW = Math.max(1, Math.round(sw * scale));
    const outH = Math.max(1, Math.round(sh * scale));

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Canvas 2D unavailable for scan crop');
    if (options.highContrast) {
      outCtx.filter = 'grayscale(100%) contrast(155%) brightness(106%)';
    }
    outCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, outW, outH);

    const blob = await new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode scanned image'))),
        'image/jpeg',
        0.9,
      );
    });
    const previewUrl = URL.createObjectURL(blob);
    return { blob, previewUrl, width: outW, height: outH };
  } finally {
    bitmap.close();
  }
}

export async function runClientSideOcr(
  imageBlob: Blob,
  onProgress?: (pct: number) => void,
): Promise<{ text: string; confidence: number; engine: string }> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    logger: (m: any) => {
      if (m?.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(Math.round(m.progress * 100));
      }
    },
  });
  try {
    const res = await worker.recognize(imageBlob);
    const text = normalizeExtractedOcrText(res?.data?.text);
    const confidence = Math.round(Number(res?.data?.confidence ?? 0) * 100) / 100;
    return { text, confidence, engine: 'tesseract.js' };
  } finally {
    await worker.terminate();
  }
}
