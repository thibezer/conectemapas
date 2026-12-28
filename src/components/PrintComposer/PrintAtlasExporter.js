/* ==========================================================================
   ConecteMapas - PrintAtlasExporter
   Responsabilidade Única: exportação sequencial do caderno do Atlas em PDF
   multipáginas com progresso vivo, cancelamento (AbortController), salvaguarda
   de CORS e restauração garantida do estado da prancha.
   ========================================================================== */

import { jsPDF } from 'jspdf';
import { UIToast } from '@thibezer/ui-components-kit';
import { PrintExporter } from './PrintExporter.js';
import { PrintExportSession } from './PrintExportSession.js';
import { PrintAtlasExpressions } from './PrintAtlasExpressions.js';

export class PrintAtlasExporter {
  static async exportPDF(engine, { dpi = 300, onProgress = null, signal = null, createPdf = null } = {}) {
    const composer = engine.composer;
    const features = engine.getCoverageFeatures();
    if (!features.length) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Atlas Vazio',
        mensagem: 'Nenhuma feição encontrada na camada de cobertura para exportar.',
        duracao: 3500
      });
      return { exported: 0, total: 0, cancelled: false, usedFallback: false };
    }

    if (engine._exportingSession || PrintExportSession.isBusy()) {
      UIToast.notificar({
        tipo: 'info',
        titulo: 'Exportação em andamento',
        mensagem: 'Aguarde o término ou cancele a geração atual do Atlas.',
        duracao: 2500
      });
      return { exported: 0, total: features.length, cancelled: false, usedFallback: false };
    }

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    engine._exportAbort = controller;

    const wasEnabled = engine.enabled;
    const originalIndex = engine.currentIndex;
    if (!wasEnabled) engine._captureMapStates();

    composer.exporting = true;
    engine._exportingSession = true;

    let exported = 0;
    let cancelled = false;
    let usedFallback = false;

    engine.setExportProgress({ current: 0, total: features.length, featureName: '', active: true });

    try {
      const wMm = composer.paperSize.width;
      const hMm = composer.paperSize.height;
      const isLandscape = wMm > hMm;

      const pdf = createPdf
        ? createPdf({ orientation: isLandscape ? 'landscape' : 'portrait', unit: 'mm', format: [wMm, hMm], compress: true })
        : new jsPDF({
          orientation: isLandscape ? 'landscape' : 'portrait',
          unit: 'mm',
          format: [wMm, hMm],
          compress: true
        });
      pdf.setProperties?.({ title: `Atlas — ${composer.projectName || 'Projeto'}`, creator: 'ConecteMapas' });

      for (let i = 0; i < features.length; i++) {
        if (controller.signal.aborted) {
          cancelled = true;
          break;
        }
        const feat = features[i];
        const featName = feat.name || feat.id || '';
        engine.setExportProgress({ current: i + 1, total: features.length, featureName: featName, active: true });
        onProgress?.({ current: i + 1, total: features.length, feature: feat });

        engine.currentIndex = i;
        engine.applyCurrentFeature();

        await composer.waitForMapsReady?.(3000);
        if (controller.signal.aborted) {
          cancelled = true;
          break;
        }

        if (i > 0) {
          pdf.addPage([wMm, hMm], isLandscape ? 'landscape' : 'portrait');
        }
        const pageRes = await PrintExporter.renderSheetToPdfPage(pdf, composer, dpi);
        if (pageRes?.usedFallback) usedFallback = true;
        exported++;
      }

      if (cancelled) {
        UIToast.notificar({
          tipo: 'info',
          titulo: 'Exportação cancelada',
          mensagem: `Geração do Atlas interrompida após ${exported} de ${features.length} página(s). Nenhum arquivo foi baixado.`,
          duracao: 4000
        });
      } else {
        const cleanProject = PrintAtlasExpressions.sanitizeFileName(
          String(composer.projectName || 'projeto').toLowerCase(),
          'projeto'
        );
        let fileBase = `atlas_${cleanProject}_${features.length}_pranchas`;
        if (engine.config?.pagePattern) {
          const evaluated = engine.evaluateExpressions(engine.config.pagePattern);
          const custom = PrintAtlasExpressions.sanitizeFileName(evaluated, '');
          if (custom) fileBase = custom;
        }
        const fileName = fileBase.toLowerCase().endsWith('.pdf') ? fileBase : `${fileBase}.pdf`;
        pdf.save(fileName);

        if (usedFallback) {
          UIToast.notificar({
            tipo: 'alerta',
            titulo: 'Atlas Gerado com Salvaguarda',
            mensagem: `${exported} prancha(s) salvas em ${fileName}. O fundo de satélite foi dispensado em parte das páginas por restrição CORS.`,
            duracao: 6500
          });
        } else {
          UIToast.notificar({
            tipo: 'sucesso',
            titulo: 'Atlas Concluído com Sucesso',
            mensagem: `${exported} prancha(s) exportada(s) no arquivo ${fileName}.`,
            duracao: 5000
          });
        }
      }
      return { exported, total: features.length, cancelled, usedFallback };
    } catch (err) {
      console.error('[PrintAtlasExporter] Erro na exportação do Atlas:', err);
      UIToast.notificar({
        tipo: 'erro',
        titulo: 'Falha no Atlas',
        mensagem: err.message || 'Erro ao processar as pranchas do Atlas.',
        duracao: 4500
      });
      return { exported, total: features.length, cancelled, usedFallback, error: err };
    } finally {
      if (signal) signal.removeEventListener('abort', onExternalAbort);
      composer.exporting = false;
      engine._exportingSession = false;
      engine._exportAbort = null;
      engine.currentIndex = originalIndex;
      engine.exportProgress = null;
      if (!wasEnabled) {
        engine._restoreMapStates();
        engine.refreshComposerVisuals();
      } else {
        engine.applyCurrentFeature();
      }
      engine.updateAtlasUI();
    }
  }
}
