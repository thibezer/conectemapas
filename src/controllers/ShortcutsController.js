/* ==========================================================================
   ConecteMapas - ShortcutsController
   Responsabilidade Única: Gerenciamento de atalhos globais de teclado (CAD,
   Undo/Redo, Salvar, Navegação Master-Detail Workbench).
   O motor de histórico (snapshots, reconciliação colaborativa e execução)
   reside em HistoryController.js.
   ========================================================================== */

import { UIToast } from '@thibezer/ui-components-kit';
import { HistoryController } from './HistoryController.js';
import { RibbonViewController } from './RibbonViewController.js';
import { SaveController } from './SaveController.js';

export class ShortcutsController {
  // Fachada fina mantida para compatibilidade com chamadores existentes e testes.
  static pushHistory(app, description = '') { return HistoryController.pushHistory(app, description); }
  static takeSnapshot(app) { return HistoryController.takeSnapshot(app); }
  static restoreSnapshot(snapshot, current) { return HistoryController.restoreSnapshot(snapshot, current); }
  static markRemoteTouched(app, ids) { return HistoryController.markRemoteTouched(app, ids); }
  static reconcileSnapshot(app, snapshot, current) { return HistoryController.reconcileSnapshot(app, snapshot, current); }
  static undo(app) { return HistoryController.undo(app); }
  static redo(app) { return HistoryController.redo(app); }

  static navigateFeature(app, direction = 1) {
    if (!app.features || app.features.length === 0) return;
    const currentId = app.layerPanel?.selectedFeature?.id;
    let currentIdx = app.features.findIndex(f => f.id === currentId);
    if (currentIdx === -1) {
      currentIdx = direction > 0 ? -1 : app.features.length;
    }
    let nextIdx = currentIdx + direction;
    if (nextIdx < 0) nextIdx = app.features.length - 1;
    if (nextIdx >= app.features.length) nextIdx = 0;

    const nextFeature = app.features[nextIdx];
    if (nextFeature) {
      app.layerPanel.setSelectedFeature(nextFeature);
      app.mapEngine.revealFeature(nextFeature.id);
    }
  }

  /** Tecla vinda de um campo de digitação: os atalhos globais não devem interceptá-la. */
  static isTypingTarget(e) {
    const path = e.composedPath ? e.composedPath() : [e.target];
    return path.some(el =>
      el && el.tagName && (
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        el.tagName.toLowerCase().includes('campo-texto') ||
        el.tagName.toLowerCase().includes('lista-flutuante') ||
        el.isContentEditable
      )
    );
  }

  /** Esc: fecha o menu de contexto, sai da régua (se sem desenho ativo) e desfaz a seleção. */
  static clearSelectionOnEscape(app) {
    if (app.contextMenu) {
      app.contextMenu.close();
    }
    const tool = app.mapEngine?.activeTool;
    if ((tool === 'measure' || tool === 'measure-area') && !app.mapEngine?.isDrawing) {
      app.mapEngine.clearMeasurement();
      app.setDrawingTool?.('select');
    } else if (app._urbanMode && !app.mapEngine?.isDrawing) {
      app.setDrawingTool?.('select');
    }
    if (app.mapEngine) {
      app.mapEngine.clearSelection();
    }
    if (app.layerPanel) {
      // Passa pelo painel para a árvore de camadas também desmarcar as linhas
      app.layerPanel.setSelectedFeatures([]);
      app.layerPanel.updateContent();
    }
    app.selectionHUD?.hide();
  }

  /** Seleciona todas as feições visíveis (feição e camada não ocultas). Ctrl+A e botão da ribbon. */
  static selectAll(app) {
    const features = app.features || [];
    const layers = app.layers || [];
    const layerMap = new Map(layers.map(l => [l.id, l]));
    const visibleFeats = features.filter(f => {
      if (f.visible === false) return false;
      const layer = layerMap.get(f.layerId);
      return !layer || layer.visible !== false;
    });
    const ids = visibleFeats.map(f => f.id);
    if (app.mapEngine) {
      app.mapEngine.selectFeatures(ids);
    }
    if (app.layerPanel) {
      app.layerPanel.setSelectedFeatures(visibleFeats, false);
    }
  }

  static bindGlobalShortcuts(app) {
    // O Leaflet escuta o teclado no document e engole o Esc (stopPropagation) quando o mapa tem
    // um popup registrado, o que acontece ao selecionar uma única feição. Por isso o Esc é
    // tratado na fase de captura, antes de chegar ao Leaflet.
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (app.printComposerModal?.isOpen) return; // o Layout de Impressão trata as próprias teclas
      if (this.isTypingTarget(e)) return;
      // Menu suspenso do HUD de seleção aberto: o Esc só o fecha (tratado pelo próprio HUD)
      if (e.target?.closest?.('.cm-sel-menu')) return;
      this.clearSelectionOnEscape(app);
    }, true);

    // Espaço finaliza a forma em andamento: repassa como Enter, que o componente já trata
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (this.isTypingTarget(e) || !app.mapEngine?.isDrawing) return;
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    }, true);

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented) return;
      if (this.isTypingTarget(e)) return;
      // Com o Layout de Impressão aberto, as teclas são dele (atalhos configuráveis, Ctrl+Z da prancha);
      // só o salvar do projeto continua valendo
      if (app.printComposerModal?.isOpen && !((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) return;

      // Undo: Ctrl+Z / Cmd+Z
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (HistoryController.isDrawing(app)) {
          return;
        }
        e.preventDefault();
        HistoryController.undo(app);
      }
      // Redo: Ctrl+Y / Ctrl+Shift+Z / Cmd+Shift+Z
      else if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') || 
               ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && e.shiftKey)) {
        if (HistoryController.isDrawing(app)) {
          return;
        }
        e.preventDefault();
        HistoryController.redo(app);
      }
      // Save: Ctrl+S / Cmd+S
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        SaveController.save(app);
      }
      // Selecionar Tudo: Ctrl+A / Cmd+A
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        this.selectAll(app);
      }
      // Copiar / Colar feições: Ctrl+C copia a seleção; Ctrl+V cola na camada ativa
      else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c') {
        if (window.getSelection?.().toString()) return; // texto selecionado na página: cópia nativa
        if (app.batchActions?.copySelection?.() > 0) e.preventDefault();
      }
      else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v') {
        if (app.mapEngine?.isDrawing) return;
        if (app.batchActions?.pasteToActiveLayer?.()) e.preventDefault();
      }
      // Busca Avançada: Ctrl+Shift+F / Cmd+Shift+F
      else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        app.advancedSearch?.toggle();
      }
      // Busca na Tabela de Atributos: Ctrl+K / Cmd+K
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (app.attributeTable) {
          if (app.attributeTable.isCollapsed) {
            app.attributeTable.toggleCollapse();
          }
          const searchInput = document.getElementById('cm-table-search-input');
          if (searchInput) {
            setTimeout(() => {
              if (searchInput.shadowRoot) {
                const inner = searchInput.shadowRoot.querySelector('input');
                if (inner) inner.focus();
              } else {
                searchInput.focus();
              }
            }, 60);
          }
        }
      }
      // Atalhos Simples de Ferramentas CAD e Navegação (Sem modificadores)
      else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === '?' || e.key === 'F1') {
          e.preventDefault();
          const modal = document.getElementById('modal-shortcuts');
          if (modal) {
            if (typeof modal.abrir === 'function') modal.abrir();
            else modal.setAttribute('aberto', '');
          }
          return;
        }

        const key = e.key.toLowerCase();
        const toolMap = {
          v: 'select',
          q: 'pen-select',
          p: 'point',
          l: 'line',
          a: 'polygon',
          c: 'circle',
          r: 'rectangle',
          m: 'measure',
          t: 'text',
          i: 'eyedropper',
          k: 'split',
          o: 'move',
          n: 'pen'
        };

        if (key === 'x') {
          e.preventDefault();
          if (app.drawingToolbar) {
            if (e.shiftKey) {
              app.drawingToolbar.swapColors?.();
            } else {
              app.drawingToolbar.toggleActiveColorTarget?.();
            }
          }
          return;
        }

        if (e.key === '/' || e.code === 'Slash') {
          e.preventDefault();
          if (app.drawingToolbar && typeof app.drawingToolbar.setNoneColor === 'function') {
            app.drawingToolbar.setNoneColor();
          }
          return;
        }

        if (key === 'd') {
          e.preventDefault();
          if (app.drawingToolbar && typeof app.drawingToolbar.resetDefaultColors === 'function') {
            app.drawingToolbar.resetDefaultColors();
          }
          return;
        }

        if (key === 'z') {
          e.preventDefault();
          RibbonViewController.fitAll(app);
          return;
        }

        if (key === 's') {
          e.preventDefault();
          if (app.mapEngine) {
            const isEnabled = app.mapEngine.toggleSnapping();
            if (app.drawingToolbar) {
              app.drawingToolbar.setSnappingEnabled(isEnabled);
            }
            UIToast.notificar({
              tipo: 'info',
              titulo: isEnabled ? 'Ímã / Snap Ativado' : 'Ímã / Snap Desativado',
              mensagem: isEnabled ? 'Atração magnética a vértices ligada [S].' : 'Cursor livre de atração magnética [S].',
              duracao: 1500
            });
          }
          return;
        }

        if (key === 'j') {
          e.preventDefault();
          if (app.drawingToolbar && typeof app.drawingToolbar.onAction === 'function') {
            app.drawingToolbar.onAction(e.shiftKey ? 'join-bridge' : 'join');
          }
          return;
        }

        if (toolMap[key]) {
          e.preventDefault();
          if (typeof app.setDrawingTool === 'function') {
            app.setDrawingTool(toolMap[key]);
          }
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          this.navigateFeature(app, 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          this.navigateFeature(app, -1);
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          // Com uma figura em andamento, Backspace desfaz o último vértice (tratado pelo mapa)
          if (app.mapEngine?.isDrawing) return;
          // Exclusão rápida pelo teclado
          const hudFeats = app.selectionHUD?.selectedFeatures || [];
          const panelSelectedIds = app.layerPanel?.selectedFeatureIds ? Array.from(app.layerPanel.selectedFeatureIds) : [];
          
          if (hudFeats.length > 1) {
            e.preventDefault();
            const ids = hudFeats.map(f => f.id);
            if (app.layerPanel && typeof app.layerPanel.onBulkDelete === 'function') {
              app.layerPanel.onBulkDelete(ids);
            }
          } else if (panelSelectedIds.length > 1) {
            e.preventDefault();
            if (app.layerPanel && typeof app.layerPanel.onBulkDelete === 'function') {
              app.layerPanel.onBulkDelete(panelSelectedIds);
            }
          } else {
            const singleFeat = hudFeats[0] || app.layerPanel?.selectedFeature || (panelSelectedIds.length === 1 ? app.features.find(f => f.id === panelSelectedIds[0]) : null);
            if (singleFeat && typeof app.deleteFeature === 'function') {
              e.preventDefault();
              app.deleteFeature(singleFeat.id);
            }
          }
        }
      }
    });
  }
}
