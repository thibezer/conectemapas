/* ==========================================================================
   ConecteMapas - PrintExportConfig
   Responsabilidade Única: normalização das opções de exportação, sanitização
   de nomes de arquivo (fonte única) e cálculo de métricas raster (limite GPU).
   Módulo puro, sem DOM.
   ========================================================================== */

export const EXPORT_FORMATS = ['pdf', 'png', 'jpeg'];
export const EXPORT_SCOPES = ['current', 'all', 'selected'];
export const EXPORT_DPIS = [150, 300];
export const MAX_CANVAS_DIM = 8192;

const EXT_BY_FORMAT = {
  pdf: '.pdf',
  png: '.png',
  jpeg: '.jpg'
};

const MIME_BY_FORMAT = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg'
};

export class PrintExportConfig {
  static extensionFor(format) {
    return EXT_BY_FORMAT[format] || '.pdf';
  }

  static mimeTypeFor(format) {
    return MIME_BY_FORMAT[format] || 'application/pdf';
  }

  /**
   * Sanitiza um texto para uso seguro como nome base de arquivo.
   */
  static sanitizeBaseName(raw, fallback = 'prancha') {
    const cleaned = String(raw ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[_-]+|[_-]+$/g, '');
    return cleaned || fallback;
  }

  /**
   * Gera o nome de arquivo padrão para a combinação escolhida.
   */
  static defaultFileName({
    projectName = 'prancha',
    paperSize = null,
    format = 'pdf',
    scope = 'current',
    sheetCount = 1,
    dpi = 300
  } = {}) {
    const safeFormat = EXPORT_FORMATS.includes(format) ? format : 'pdf';
    const baseProject = this.sanitizeBaseName(String(projectName || 'prancha').toLowerCase(), 'prancha');
    const ext = this.extensionFor(safeFormat);

    if (safeFormat === 'pdf') {
      if ((scope === 'all' || scope === 'selected') && sheetCount > 1) {
        return `${baseProject}_caderno_${sheetCount}_pranchas${ext}`;
      }
      const paperId = this.sanitizeBaseName(paperSize?.id || 'A4_L', 'prancha');
      return `${baseProject}_${paperId}${ext}`;
    }

    const safeDpi = Number(dpi) || 300;
    return `${baseProject}_prancha_${safeDpi}dpi${ext}`;
  }

  /**
   * Garante extensão correta sem duplicar e remove caracteres proibidos no sistema de arquivos.
   */
  static finalizeFileName(rawName, format = 'pdf', fallbackName = 'prancha.pdf') {
    const safeFormat = EXPORT_FORMATS.includes(format) ? format : 'pdf';
    const ext = this.extensionFor(safeFormat);
    const trimmed = String(rawName ?? '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
      .trim();

    if (!trimmed) {
      const fbWithoutExt = String(fallbackName || 'prancha').replace(/\.(pdf|png|jpe?g)$/i, '');
      return `${this.sanitizeBaseName(fbWithoutExt, 'prancha')}${ext}`;
    }

    const withoutExt = trimmed.replace(/\.(pdf|png|jpe?g)$/i, '').trim();
    const safeBase = withoutExt
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[._-]+|[._-]+$/g, '');
    return `${safeBase || 'prancha'}${ext}`;
  }

  /**
   * Calcula dimensões em pixels e DPI efetivo respeitando o teto de memória da GPU.
   */
  static computeRasterMetrics(paperSize, requestedDpi = 300, maxDim = MAX_CANVAS_DIM) {
    const wMm = Math.max(1, Number(paperSize?.width) || 297);
    const hMm = Math.max(1, Number(paperSize?.height) || 210);
    const dpi = Math.max(36, Number(requestedDpi) || 300);
    const limit = Math.max(256, Number(maxDim) || MAX_CANVAS_DIM);

    const rawScaleFactor = dpi / 25.4;
    const rawW = Math.round(wMm * rawScaleFactor);
    const rawH = Math.round(hMm * rawScaleFactor);

    if (rawW > limit || rawH > limit) {
      const downscale = Math.min(limit / rawW, limit / rawH);
      const scaleFactor = rawScaleFactor * downscale;
      const widthPx = Math.round(wMm * scaleFactor);
      const heightPx = Math.round(hMm * scaleFactor);
      const effectiveDpi = Math.round(scaleFactor * 25.4);
      return {
        requestedDpi: dpi,
        effectiveDpi,
        scaleFactor,
        widthPx,
        heightPx,
        widthMm: wMm,
        heightMm: hMm,
        downscaled: true,
        maxDim: limit
      };
    }

    return {
      requestedDpi: dpi,
      effectiveDpi: dpi,
      scaleFactor: rawScaleFactor,
      widthPx: rawW,
      heightPx: rawH,
      widthMm: wMm,
      heightMm: hMm,
      downscaled: false,
      maxDim: limit
    };
  }

  /**
   * Normaliza opções brutas vindas da UI, barra ou chamadas diretas.
   */
  static normalize(raw = {}, composer = null) {
    const format = EXPORT_FORMATS.includes(raw.format) ? raw.format : 'pdf';
    const rawScope = EXPORT_SCOPES.includes(raw.scope) ? raw.scope : 'current';
    const scope = format === 'pdf' ? rawScope : 'current';

    const rawDpi = Number(raw.dpi);
    const fallbackDpi = Number(composer?.exportDpi) || 300;
    const dpi = EXPORT_DPIS.includes(rawDpi) ? rawDpi : (EXPORT_DPIS.includes(fallbackDpi) ? fallbackDpi : 300);

    const rawQuality = Number(raw.jpegQuality);
    const jpegQuality = Number.isFinite(rawQuality)
      ? Math.min(1, Math.max(0.5, rawQuality))
      : 0.9;

    const sheetIds = Array.isArray(raw.sheetIds)
      ? [...new Set(raw.sheetIds.filter((id) => typeof id === 'string' && id.trim() !== ''))]
      : [];

    const fileName = typeof raw.fileName === 'string' ? raw.fileName.trim() : '';

    return {
      format,
      scope,
      dpi,
      jpegQuality,
      sheetIds,
      fileName
    };
  }
}
