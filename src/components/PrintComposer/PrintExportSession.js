/* ==========================================================================
   ConecteMapas - PrintExportSession
   Responsabilidade Única: orquestração segura da sessão de exportação:
   trava contra concorrência, cancelamento (AbortController), espera de tiles
   em prancha única, snapshot/restauração integral (itens, guias e seleção),
   progresso por página, notificações e download de arquivo.
   ========================================================================== */

import { jsPDF } from 'jspdf';
import { UIToast } from '@thibezer/ui-components-kit';
import { notifyProgress } from '../../utils/toastHelpers.js';
import { PrintDrawing } from './PrintDrawing.js';
import { PrintExportConfig } from './PrintExportConfig.js';
import { PrintExportSheetRenderer } from './PrintExportSheetRenderer.js';

function defaultSaveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function defaultCreatePdf(paperSize, title) {
  const wMm = paperSize.width;
  const hMm = paperSize.height;
  const isLandscape = wMm > hMm;
  const pdf = new jsPDF({
    orientation: isLandscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: [wMm, hMm],
    compress: true
  });
  pdf.setProperties?.({ title: title || 'Prancha', creator: 'ConecteMapas' });
  return pdf;
}

function cloneManualGuides(guides) {
  if (!guides) return { x: [], y: [] };
  return {
    x: Array.isArray(guides.x) ? guides.x.slice() : [],
    y: Array.isArray(guides.y) ? guides.y.slice() : []
  };
}

export class PrintExportSession {
  static _active = null;

  static isBusy() {
    return Boolean(this._active);
  }

  static cancelActive() {
    if (this._active) this._active.abort();
  }

  static captureComposerSnapshot(composer) {
    const selectedIds = composer?.selectedItemIds
      ? new Set(composer.selectedItemIds)
      : (composer?.selectedItemId ? new Set([composer.selectedItemId]) : new Set());

    return {
      paperSize: composer.paperSize,
      showAbntMargins: composer.showAbntMargins,
      items: PrintDrawing.cloneItems(composer.items || []),
      manualGuides: cloneManualGuides(composer.manualGuides),
      selectedItemIds: selectedIds,
      selectedItemId: composer.selectedItemId || null
    };
  }

  static restoreComposerSnapshot(composer, snapshot) {
    if (!composer || !snapshot) return;
    composer.paperSize = snapshot.paperSize;
    composer.showAbntMargins = snapshot.showAbntMargins;
    composer.items = PrintDrawing.cloneItems(snapshot.items || []);
    composer.manualGuides = cloneManualGuides(snapshot.manualGuides);
    if (composer.selectedItemIds instanceof Set) {
      composer.selectedItemIds = new Set(snapshot.selectedItemIds);
    } else if (snapshot.selectedItemIds) {
      composer.selectedItemIds = new Set(snapshot.selectedItemIds);
    }

    composer.updatePaperSheetDOM?.();
    composer.canvasEngine?.renderManualGuides?.();
    composer.renderAllItems?.();

    const ids = [...(snapshot.selectedItemIds || [])];
    if (typeof composer.selectItems === 'function' && ids.length > 1) {
      composer.selectItems(ids);
    } else if (ids.length === 1 && typeof composer.selectItem === 'function') {
      composer.selectItem(ids[0]);
    } else if (snapshot.selectedItemId && typeof composer.selectItem === 'function') {
      composer.selectItem(snapshot.selectedItemId);
    } else {
      composer.updatePropertiesPanel?.();
    }
  }

  static resolveTargetSheets(composer, config) {
    const sheets = composer?.sheetsManager?.sheets;
    if (!Array.isArray(sheets) || sheets.length <= 1 || config.format !== 'pdf' || config.scope === 'current') {
      return [];
    }
    if (config.scope === 'selected') {
      const allowed = new Set(config.sheetIds || []);
      return sheets.filter((sh) => allowed.has(sh.id));
    }
    return sheets.slice();
  }

  static async run(composer, rawConfig = {}, callbacks = {}) {
    const {
      onProgress = null,
      signal = null,
      createPdf = defaultCreatePdf,
      saveBlob = defaultSaveBlob,
      renderPdfPage = PrintExportSheetRenderer.renderSheetToPdfPage.bind(PrintExportSheetRenderer),
      renderRaster = PrintExportSheetRenderer.renderSheetWithFallback.bind(PrintExportSheetRenderer),
      silentToast = false
    } = callbacks;

    const notify = (payload) => {
      if (!silentToast) UIToast.notificar(payload);
    };

    if (this.isBusy() || composer?.exporting) {
      notify({
        tipo: 'info',
        titulo: 'Exportação em andamento',
        mensagem: 'Aguarde o término ou cancele a exportação atual.',
        duracao: 2500
      });
      return { ok: false, busy: true, cancelled: false };
    }

    const config = PrintExportConfig.normalize(rawConfig, composer);
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    this._active = controller;
    if (composer) composer.exporting = true;

    const multiCandidate = config.format === 'pdf' && (config.scope === 'all' || config.scope === 'selected');
    if (multiCandidate) {
      composer?.sheetsManager?.saveCurrentStateFromComposer?.();
    }

    const targetSheets = multiCandidate ? this.resolveTargetSheets(composer, config) : [];
    const isMulti = targetSheets.length > 1 || (config.scope === 'selected' && targetSheets.length === 1);

    if (config.scope === 'selected' && targetSheets.length === 0) {
      if (signal) signal.removeEventListener('abort', onExternalAbort);
      this._active = null;
      if (composer) composer.exporting = false;
      notify({
        tipo: 'alerta',
        titulo: 'Nenhuma prancha selecionada',
        mensagem: 'Selecione pelo menos uma prancha para exportar.',
        duracao: 3000
      });
      return { ok: false, cancelled: false, emptySelection: true };
    }

    const defaultName = PrintExportConfig.defaultFileName({
      projectName: composer?.projectName,
      paperSize: composer?.paperSize,
      format: config.format,
      scope: isMulti ? config.scope : 'current',
      sheetCount: isMulti ? targetSheets.length : 1,
      dpi: config.dpi
    });
    const fileName = PrintExportConfig.finalizeFileName(config.fileName, config.format, defaultName);

    let progressToast = null;
    if (!silentToast && !onProgress) {
      const label = config.format === 'pdf'
        ? (isMulti ? 'Gerando Caderno de Pranchas' : 'Gerando PDF técnico')
        : `Gerando imagem ${config.format.toUpperCase()}`;
      const msg = isMulti
        ? `Processando ${targetSheets.length} prancha(s) em PDF técnico...`
        : (config.format === 'pdf'
          ? `Processando prancha ${composer?.paperSize?.name || ''}...`
          : `Renderizando prancha em ${config.dpi} DPI...`);
      progressToast = notifyProgress({ titulo: label, mensagem: msg });
    }

    let snapshot = null;
    let shouldRestore = false;

    try {
      if (config.format === 'pdf' && isMulti) {
        snapshot = this.captureComposerSnapshot(composer);
        shouldRestore = true;
        composer.selectItem?.(null);

        let pdf = null;
        let usedFallback = false;
        let exported = 0;

        for (let i = 0; i < targetSheets.length; i++) {
          if (controller.signal.aborted) {
            notify({
              tipo: 'info',
              titulo: 'Exportação cancelada',
              mensagem: `Geração interrompida após ${exported} de ${targetSheets.length} prancha(s). Nenhum arquivo foi baixado.`,
              duracao: 4000
            });
            return { ok: false, cancelled: true, exported, total: targetSheets.length, usedFallback };
          }

          const sh = targetSheets[i];
          const sheetName = sh.name || `Prancha ${i + 1}`;
          onProgress?.({ current: i + 1, total: targetSheets.length, sheetName, phase: 'rendering' });

          await composer.mountSheetForExport(sh);
          if (controller.signal.aborted) {
            notify({
              tipo: 'info',
              titulo: 'Exportação cancelada',
              mensagem: `Geração interrompida antes de finalizar "${sheetName}". Nenhum arquivo foi baixado.`,
              duracao: 4000
            });
            return { ok: false, cancelled: true, exported, total: targetSheets.length, usedFallback };
          }

          const wMm = sh.paperSize.width;
          const hMm = sh.paperSize.height;
          const isLandscape = wMm > hMm;
          if (!pdf) {
            pdf = createPdf(sh.paperSize, composer?.projectName);
          } else {
            pdf.addPage([wMm, hMm], isLandscape ? 'landscape' : 'portrait');
          }

          const pageRes = await renderPdfPage(pdf, composer, config.dpi);
          if (pageRes?.usedFallback) usedFallback = true;
          exported++;
        }

        if (pdf) {
          pdf.save(fileName);
          notify(usedFallback
            ? {
                tipo: 'alerta',
                titulo: 'Caderno Gerado com Salvaguarda',
                mensagem: `PDF com ${exported} prancha(s) salvo como ${fileName}. Alguns fundos/imagens restringiram CORS.`,
                duracao: 6000
              }
            : {
                tipo: 'sucesso',
                titulo: 'Caderno de Pranchas Gerado',
                mensagem: `PDF com ${exported} prancha(s) salvo como ${fileName}.`,
                duracao: 4500
              });
        }

        return { ok: true, cancelled: false, fileName, exported, total: targetSheets.length, usedFallback };
      }

      // Prancha única (PDF, PNG ou JPEG) — sempre aguarda tiles prontos
      const sheetName = composer?.sheetsManager?.getCurrentSheet?.()?.name || composer?.paperSize?.name || 'Prancha atual';
      onProgress?.({ current: 1, total: 1, sheetName, phase: 'loading' });
      await composer?.waitForMapsReady?.(4000);
      if (controller.signal.aborted) {
        notify({ tipo: 'info', titulo: 'Exportação cancelada', mensagem: 'Nenhum arquivo foi baixado.', duracao: 3000 });
        return { ok: false, cancelled: true };
      }

      onProgress?.({ current: 1, total: 1, sheetName, phase: 'rendering' });

      if (config.format === 'pdf') {
        const pdf = createPdf(composer.paperSize, composer.projectName);
        const { usedFallback } = await renderPdfPage(pdf, composer, config.dpi);
        if (controller.signal.aborted) {
          notify({ tipo: 'info', titulo: 'Exportação cancelada', mensagem: 'Nenhum arquivo foi baixado.', duracao: 3000 });
          return { ok: false, cancelled: true, usedFallback };
        }
        pdf.save(fileName);
        notify(usedFallback
          ? {
              tipo: 'alerta',
              titulo: 'PDF Gerado com Salvaguarda',
              mensagem: 'O PDF técnico foi gerado com todos os vetores e memorial; fundos/imagens bloqueados por CORS foram omitidos.',
              duracao: 5500
            }
          : {
              tipo: 'sucesso',
              titulo: 'PDF Técnico Salvo',
              mensagem: `Arquivo ${fileName} gravado com dimensões milimétricas exatas.`,
              duracao: 4000
            });
        return { ok: true, cancelled: false, fileName, exported: 1, total: 1, usedFallback };
      }

      // PNG ou JPEG
      const rendered = await renderRaster(composer, config.dpi);
      if (controller.signal.aborted) {
        notify({ tipo: 'info', titulo: 'Exportação cancelada', mensagem: 'Nenhum arquivo foi baixado.', duracao: 3000 });
        return { ok: false, cancelled: true };
      }
      const { canvas, usedFallback, effectiveDpi, downscaled, widthPx, heightPx } = rendered;
      if (!canvas) return { ok: false, cancelled: false };

      const mime = PrintExportConfig.mimeTypeFor(config.format);
      const quality = config.format === 'jpeg' ? config.jpegQuality : undefined;
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob((b) => {
          if (!b) reject(new Error('Falha ao gerar arquivo de imagem.'));
          else resolve(b);
        }, mime, quality);
      });

      saveBlob(blob, fileName);

      const notes = [];
      if (usedFallback) notes.push('fundos/imagens bloqueados por CORS foram omitidos');
      if (downscaled) notes.push(`resolução ajustada para ~${effectiveDpi} DPI (limite de 8192 px)`);
      if (notes.length) {
        notify({
          tipo: 'alerta',
          titulo: 'Exportação Concluída com Avisos',
          mensagem: `${fileName} (${widthPx || canvas.width}×${heightPx || canvas.height} px) salva; ${notes.join(' e ')}.`,
          duracao: 6500
        });
      } else {
        notify({
          tipo: 'sucesso',
          titulo: 'Imagem Gerada',
          mensagem: `${fileName} (${canvas.width}×${canvas.height} px) baixada com sucesso!`,
          duracao: 4000
        });
      }

      return {
        ok: true,
        cancelled: false,
        fileName,
        exported: 1,
        total: 1,
        usedFallback,
        effectiveDpi,
        downscaled,
        widthPx: canvas.width,
        heightPx: canvas.height
      };
    } catch (err) {
      console.error('[PrintExportSession] Erro na exportação:', err);
      notify({
        tipo: 'erro',
        titulo: 'Falha na Exportação',
        mensagem: err?.message || 'Erro ao processar arquivo da prancha.',
        duracao: 4500
      });
      return { ok: false, cancelled: false, error: err };
    } finally {
      progressToast?.done?.();
      if (signal) signal.removeEventListener('abort', onExternalAbort);
      if (shouldRestore && snapshot) {
        this.restoreComposerSnapshot(composer, snapshot);
      }
      if (composer) composer.exporting = false;
      this._active = null;
    }
  }
}
