/* ==========================================================================
   ConecteMapas - PrintSheetsManager
   Responsabilidade Única: Gestão de Múltiplas Pranchas no Projeto de Impressão,
   criação, duplicação, exclusão, alternância, numeração ABNT e persistência local/IndexedDB.
   ========================================================================== */

import { PrintItemsManager } from './PrintItemsManager.js';
import { PrintDrawing } from './PrintDrawing.js';
import { PrintToolbar } from './PrintToolbar.js';
import { UIToast, solicitarTexto, confirmarAcao } from '@thibezer/ui-components-kit';

export class PrintSheetsManager {
  static STORAGE_PREFIX = 'cm_print_sheets_';
  static ACTIVE_PREFIX = 'cm_print_active_sheet_';
  static PRESETS_PREFIX = 'cm_print_presets_';
  static LIBRARY_PREFIX = 'cm_print_library_';
  static AUTOSAVE_DELAY_MS = 400;
  static FILE_FORMAT = 'conectemapas-prancha';

  constructor(composer) {
    this.composer = composer;
    this.projectId = 'projeto_padrao';
    this.sheets = [];
    this.activeSheetId = null;
    this._saveTimer = null;
  }

  /**
   * Inicializa as pranchas do projeto carregando do armazenamento local ou criando a prancha inicial
   */
  init(projectId, projectName, paperSizes) {
    this.projectId = projectId || 'projeto_padrao';
    const loaded = this.loadSheetsFromStorage();

    if (loaded && Array.isArray(loaded) && loaded.length > 0) {
      this.sheets = loaded;
      // Garante que o paperSize referenciado tenha as dimensões corretas do dicionário
      this.sheets.forEach(sh => {
        if (sh.paperSize && sh.paperSize.id && paperSizes[sh.paperSize.id]) {
          sh.paperSize = { ...paperSizes[sh.paperSize.id], ...sh.paperSize };
        }
      });
      // Reabre na última prancha usada (ou na primeira, se ela não existir mais)
      const lastActive = this.loadActiveSheetId();
      this.activeSheetId = this.sheets.some(s => s.id === lastActive) ? lastActive : this.sheets[0].id;
    } else {
      // Primeira prancha padrão com itens ABNT
      const defaultPaper = paperSizes.A4_L || { id: 'A4_L', name: 'A4 Paisagem', width: 297, height: 210, marginL: 25, marginO: 7 };
      const firstSheet = {
        id: `sheet-${Date.now()}-1`,
        name: 'Prancha 01 - Planta Geral',
        paperSize: defaultPaper,
        showAbntMargins: true,
        items: PrintItemsManager.createDefaultItems(projectName, defaultPaper),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      this.sheets = [firstSheet];
      this.activeSheetId = firstSheet.id;
      this.saveToStorage();
    }

    this.updateSheetNumbersInTitleBlocks();
    const cur = this.getCurrentSheet();
    if (cur) {
      if (!this.composer.items || this.composer.items.length === 0) {
        this.composer.items = PrintDrawing.cloneItems(cur.items);
      }
      this.composer.manualGuides = cur.manualGuides ? JSON.parse(JSON.stringify(cur.manualGuides)) : { x: [], y: [] };
      this.composer.atlas?.loadFromSheet?.(cur);
    }
    return cur;
  }

  /**
   * Retorna a prancha atualmente ativa
   */
  getCurrentSheet() {
    return this.sheets.find(s => s.id === this.activeSheetId) || this.sheets[0] || null;
  }

  /**
   * Sincroniza o estado atual do compositor para a prancha ativa
   */
  saveCurrentStateFromComposer() {
    this.cancelScheduledSave();
    const cur = this.getCurrentSheet();
    if (!cur) return;
    // Só visualizando (outro operador edita) ou montando outra prancha para exportar:
    // a tela não pode sobrescrever a prancha ativa
    if (this.composer.readOnly || this.composer.exporting) return;

    cur.paperSize = { ...this.composer.paperSize };
    cur.showAbntMargins = this.composer.showAbntMargins;
    const rawItems = this.composer.items || [];
    const cleanItems = this.composer.atlas?.getCleanItemsForSave?.(rawItems) || rawItems;
    cur.items = JSON.parse(JSON.stringify(cleanItems));
    cur.manualGuides = JSON.parse(JSON.stringify(this.composer.manualGuides || { x: [], y: [] }));
    if (this.composer.atlas?.getPersistedConfig) {
      cur.atlasConfig = this.composer.atlas.getPersistedConfig();
    }
    cur.updatedAt = new Date().toISOString();
    this.updateSheetNumbersInTitleBlocks();
    this.saveToStorage();
  }

  /** Grava apenas a configuração do Atlas na prancha ativa (com debounce) */
  saveAtlasConfig(atlasConfig) {
    if (this.composer.readOnly || this.composer.exporting) return;
    const cur = this.getCurrentSheet();
    if (!cur) return;
    cur.atlasConfig = atlasConfig ? JSON.parse(JSON.stringify(atlasConfig)) : null;
    cur.updatedAt = new Date().toISOString();
    this.scheduleSave();
  }

  /**
   * Salvamento automático: agrupa edições em rajada (digitação, setas, pan do mapa) em uma gravação
   */
  scheduleSave() {
    this.cancelScheduledSave();
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.saveCurrentStateFromComposer();
    }, PrintSheetsManager.AUTOSAVE_DELAY_MS);
  }

  cancelScheduledSave() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
  }

  /** Grava imediatamente uma edição ainda pendente (ex.: ao fechar ou sair da página) */
  flushPendingSave() {
    if (this._saveTimer) this.saveCurrentStateFromComposer();
  }

  /**
   * Alterna para outra prancha do projeto
   */
  switchToSheet(sheetId) {
    if (this.activeSheetId === sheetId) return;

    // Salva a prancha atual antes de trocar (desativando Atlas para preservar o enquadramento original)
    if (this.composer.atlas?.enabled) this.composer.atlas.setEnabled(false);
    this.saveCurrentStateFromComposer();

    const target = this.sheets.find(s => s.id === sheetId);
    if (!target) return;

    const previousId = this.activeSheetId;
    this.composer.clearTempStates?.();
    this.activeSheetId = target.id;
    this.saveToStorage();

    // Carrega na UI do compositor
    this.composer.paperSize = JSON.parse(JSON.stringify(target.paperSize));
    this.composer.showAbntMargins = target.showAbntMargins !== false;
    this.composer.items = PrintDrawing.cloneItems(target.items);
    this.composer.manualGuides = target.manualGuides ? JSON.parse(JSON.stringify(target.manualGuides)) : { x: [], y: [] };
    this.composer.atlas?.loadFromSheet?.(target);
    this.composer.selectedItemId = (this.composer.items.find(i => i.type === 'map') || this.composer.items[0])?.id || null;
    // O histórico é de cada prancha: desfazer não pode trazer itens da prancha anterior
    this.composer.resetHistory?.();

    this.composer.updatePaperSheetDOM();
    this.composer.renderAllItems();
    this.composer.updatePropertiesPanel();
    this.composer.visibilityDialog?.syncToSheet();
    this.renderSheetsSelectorDOM();
    // Nuvem: solta a trava da prancha anterior e tenta pegar a desta
    this.composer.cloud?.onActiveSheetChanged(previousId);

    setTimeout(() => {
      this.composer.canvasEngine.zoomFit();
      this.composer.canvasEngine.renderRulers();
      this.composer.updateInsetMapExtent();
    }, 100);

    UIToast.notificar({
      tipo: 'informativo',
      titulo: 'Prancha Carregada',
      mensagem: `${target.name} (${target.paperSize.name})`,
      duracao: 2000
    });
  }

  /**
   * Cria uma nova prancha no projeto
   */
  createSheet(name, paperSizeKey = 'A4_L', template = 'abnt') {
    this.saveCurrentStateFromComposer();

    // Mesma folha da prancha atual: herda também as margens personalizadas
    const curPaper = this.composer.paperSize;
    const basePaper = curPaper && curPaper.id === paperSizeKey
      ? curPaper
      : (this.composer.paperSizes[paperSizeKey] || this.composer.paperSizes.A4_L);
    const paperSize = JSON.parse(JSON.stringify(basePaper));
    const margins = PrintItemsManager.sheetMargins(paperSize);
    const count = this.sheets.length + 1;
    const sheetNum = String(count).padStart(2, '0');
    const finalName = (name && name.trim()) || `Prancha ${sheetNum} - Detalhe`;

    let items = [];
    if (template === 'abnt') {
      items = PrintItemsManager.createDefaultItems(this.composer.projectName, paperSize);
    } else {
      // Prancha com mapa básico
      items = [
        {
          id: `item-map-${Date.now()}`,
          type: 'map',
          name: 'Mapa da Prancha',
          x: margins.left,
          y: margins.top,
          width: paperSize.width - margins.left - margins.right,
          height: paperSize.height - margins.top - margins.bottom,
          locked: false,
          visible: true,
          scale: 10000,
          rotation: 0,
          showGrid: true,
          gridType: 'dms',
          basemap: this.composer.currentBasemap || 'satelite'
        }
      ];
    }

    const newSheet = {
      id: `sheet-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      name: finalName,
      paperSize,
      showAbntMargins: true,
      items,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    this.sheets.push(newSheet);
    this.saveToStorage();
    this.switchToSheet(newSheet.id);

    UIToast.notificar({
      tipo: 'sucesso',
      titulo: 'Nova Prancha Criada',
      mensagem: `${finalName} adicionada ao projeto.`,
      duracao: 2500
    });
  }

  /**
   * Duplica a prancha ativa com todos os seus elementos
   */
  duplicateCurrentSheet() {
    this.saveCurrentStateFromComposer();
    const cur = this.getCurrentSheet();
    if (!cur) return;

    const count = this.sheets.length + 1;
    const sheetNum = String(count).padStart(2, '0');
    const newName = `${cur.name} (Cópia)`;

    // Clona os itens gerando novos IDs para evitar colisão de elementos Leaflet
    const clonedItems = (cur.items || []).map(it => {
      const uniqueSuffix = Date.now() + '-' + Math.random().toString(36).substr(2, 4);
      return {
        ...JSON.parse(JSON.stringify(it)),
        id: `item-${it.type}-${uniqueSuffix}`
      };
    });

    const newSheet = {
      id: `sheet-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      name: newName,
      paperSize: JSON.parse(JSON.stringify(cur.paperSize)),
      showAbntMargins: cur.showAbntMargins,
      items: clonedItems,
      manualGuides: cur.manualGuides ? JSON.parse(JSON.stringify(cur.manualGuides)) : { x: [], y: [] },
      ...(cur.atlasConfig ? { atlasConfig: JSON.parse(JSON.stringify(cur.atlasConfig)) } : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    this.sheets.push(newSheet);
    this.saveToStorage();
    this.switchToSheet(newSheet.id);

    UIToast.notificar({
      tipo: 'sucesso',
      titulo: 'Prancha Duplicada',
      mensagem: `${newName} criada com sucesso.`,
      duracao: 2500
    });
  }

  /** Prancha ativa como objeto portátil (arquivo .json): serve para levar a prancha a outro projeto */
  exportCurrentSheet() {
    this.saveCurrentStateFromComposer();
    const cur = this.getCurrentSheet();
    if (!cur) return null;
    return {
      formato: PrintSheetsManager.FILE_FORMAT,
      versao: 1,
      name: cur.name,
      paperSize: JSON.parse(JSON.stringify(cur.paperSize)),
      showAbntMargins: cur.showAbntMargins !== false,
      items: JSON.parse(JSON.stringify(cur.items || [])),
      manualGuides: cur.manualGuides ? JSON.parse(JSON.stringify(cur.manualGuides)) : { x: [], y: [] },
      ...(cur.atlasConfig ? { atlasConfig: JSON.parse(JSON.stringify(cur.atlasConfig)) } : {})
    };
  }

  /** Confere um arquivo de prancha; devolve a mensagem do problema ou null se estiver ok */
  static validateSheetFile(d) {
    if (!d || typeof d !== 'object') return 'Arquivo vazio ou inválido.';
    if (d.formato !== PrintSheetsManager.FILE_FORMAT) return 'Este arquivo não é uma prancha do ConecteMapas.';
    if (!Array.isArray(d.items)) return 'A prancha não tem a lista de itens.';
    if (d.items.length > 500) return 'A prancha tem itens demais (máximo 500).';
    const ps = d.paperSize;
    if (!ps || !(ps.width > 0 && ps.height > 0 && ps.width <= 5000 && ps.height <= 5000)) return 'Tamanho de folha inválido.';
    if (d.items.some(it => !it || typeof it.type !== 'string' || !Number.isFinite(it.x) || !Number.isFinite(it.y) || !(it.width > 0) || !(it.height > 0))) {
      return 'Há itens com tipo ou posição inválidos.';
    }
    return null;
  }

  /** Cria uma prancha nova a partir de um arquivo exportado (ids novos; nada existente é alterado) */
  importSheet(data) {
    const problem = PrintSheetsManager.validateSheetFile(data);
    if (problem) throw new Error(problem);
    this.saveCurrentStateFromComposer();
    const stamp = Date.now();
    const items = JSON.parse(JSON.stringify(data.items)).map(it => ({
      ...it,
      id: `item-${it.type}-${stamp}-${Math.random().toString(36).slice(2, 6)}`
    }));
    const name = String(data.name || 'Prancha importada').slice(0, 120);
    const sheet = {
      id: `sheet-${stamp}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      paperSize: JSON.parse(JSON.stringify(data.paperSize)),
      showAbntMargins: data.showAbntMargins !== false,
      items,
      manualGuides: data.manualGuides && Array.isArray(data.manualGuides.x) && Array.isArray(data.manualGuides.y)
        ? JSON.parse(JSON.stringify(data.manualGuides)) : { x: [], y: [] },
      ...(data.atlasConfig && typeof data.atlasConfig === 'object' ? { atlasConfig: JSON.parse(JSON.stringify(data.atlasConfig)) } : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    this.sheets.push(sheet);
    this.saveToStorage();
    this.switchToSheet(sheet.id);
    UIToast.notificar({ tipo: 'sucesso', titulo: 'Prancha Importada', mensagem: `"${name}" adicionada ao projeto.`, duracao: 2500 });
    return sheet;
  }

  /** Abre o seletor de arquivo .json e importa a prancha escolhida */
  pickAndImportSheet() {
    if (this.composer.readOnly) { this.blockedWhileReadOnly(this.activeSheetId); return; }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        this.importSheet(JSON.parse(await file.text()));
      } catch (e) {
        UIToast.notificar({ tipo: 'erro', titulo: 'Não foi possível importar', mensagem: e.message || String(e), duracao: 4000 });
      }
    });
    input.click();
  }

  /** Baixa a prancha ativa como arquivo .json */
  downloadCurrentSheet() {
    const data = this.exportCurrentSheet();
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(data.name || 'prancha').replace(/[^\w\-]+/g, '_')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /**
   * Renomeia uma prancha
   */
  renameSheet(sheetId, newName) {
    const target = this.sheets.find(s => s.id === sheetId);
    if (!target || !newName || !newName.trim()) return;
    if (this.blockedWhileReadOnly(sheetId)) return;

    target.name = newName.trim();
    target.updatedAt = new Date().toISOString();
    this.saveToStorage();
    this.renderSheetsSelectorDOM();

    UIToast.notificar({
      tipo: 'sucesso',
      titulo: 'Prancha Renomeada',
      mensagem: `Nome alterado para "${target.name}".`,
      duracao: 2000
    });
  }

  /**
   * Exclui uma prancha
   */
  deleteSheet(sheetId) {
    if (this.sheets.length <= 1) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Ação Não Permitida',
        mensagem: 'O projeto precisa conter pelo menos uma prancha de impressão.',
        duracao: 3000
      });
      return;
    }

    const index = this.sheets.findIndex(s => s.id === sheetId);
    if (index === -1) return;
    if (this.blockedWhileReadOnly(sheetId)) return;

    const wasActive = (this.activeSheetId === sheetId);
    const [deleted] = this.sheets.splice(index, 1);
    const delPromise = this.composer.cloud?.onSheetDeleted(sheetId);
    this.saveToStorage();

    // Se a excluída for a ativa, vai para a anterior ou primeira
    const applySheetToComposer = (target) => {
      this.composer.paperSize = JSON.parse(JSON.stringify(target.paperSize));
      this.composer.showAbntMargins = target.showAbntMargins !== false;
      this.composer.items = PrintDrawing.cloneItems(target.items);
      this.composer.manualGuides = target.manualGuides ? JSON.parse(JSON.stringify(target.manualGuides)) : { x: [], y: [] };
      this.composer.selectedItemId = this.composer.items[0]?.id || null;
      this.composer.resetHistory?.();
      this.composer.updatePaperSheetDOM();
      this.composer.canvasEngine?.renderManualGuides?.();
      this.composer.renderAllItems();
      this.composer.updatePropertiesPanel();
      this.composer.visibilityDialog?.syncToSheet();
      setTimeout(() => this.composer.canvasEngine.zoomFit(), 50);
      this.composer.cloud?.onActiveSheetChanged(null);
    };

    if (wasActive) {
      const nextIndex = Math.max(0, index - 1);
      this.activeSheetId = this.sheets[nextIndex].id;
      this.saveToStorage();
      applySheetToComposer(this.sheets[nextIndex]);
    }

    this.updateSheetNumbersInTitleBlocks();
    this.renderSheetsSelectorDOM();

    const showDeletedToast = () => {
      UIToast.notificar({
        tipo: 'sucesso',
        titulo: 'Prancha Removida',
        mensagem: `A prancha "${deleted.name}" foi excluída.`,
        duracao: 2500
      });
    };

    if (delPromise && typeof delPromise.then === 'function') {
      delPromise.then((allowed) => {
        if (allowed === false) {
          // Prancha estava travada por outro operador na nuvem: restaura localmente
          if (!this.sheets.some(s => s.id === deleted.id)) {
            const restoreIdx = Math.min(index, this.sheets.length);
            this.sheets.splice(restoreIdx, 0, deleted);
            if (wasActive) {
              this.activeSheetId = deleted.id;
              applySheetToComposer(deleted);
            }
            this.updateSheetNumbersInTitleBlocks();
            this.saveToStorage({ skipCloud: true });
            this.renderSheetsSelectorDOM();
          }
        } else {
          showDeletedToast();
        }
      }).catch(() => {});
    } else {
      showDeletedToast();
    }
  }

  /**
   * Atualiza automaticamente a numeração da prancha no carimbo ABNT (ex: "01/03", "02/03")
   */
  updateSheetNumbersInTitleBlocks() {
    const total = this.sheets.length;
    this.sheets.forEach((sheet, idx) => {
      const numStr = String(idx + 1).padStart(2, '0');
      const totStr = String(total).padStart(2, '0');

      if (Array.isArray(sheet.items)) {
        sheet.items.forEach(it => {
          if (it.type === 'title_block' && it.properties) {
            // O número fica só em sheetNumber; a data guarda só a data (o carimbo junta os dois)
            const curDate = it.properties.date || new Date().toLocaleDateString('pt-BR');
            it.properties.sheetNumber = `${numStr}/${totStr}`;
            it.properties.date = String(curDate).split('(')[0].trim();
          }
        });
      }
    });
  }

  /**
   * Renderiza o menu de Pranchas na barra superior do compositor (os cliques são tratados
   * pela PrintToolbar, que chama runMenuAction)
   */
  renderSheetsSelectorDOM() {
    if (typeof document === 'undefined') return;
    const container = document.getElementById('cm-print-sheets-controls');
    if (!container) return;

    const cur = this.getCurrentSheet();
    const curIndex = this.sheets.findIndex(s => s.id === this.activeSheetId) + 1;
    const total = this.sheets.length;
    const esc = PrintItemsManager.escapeHtml;

    container.innerHTML = PrintToolbar.dropdown(
      'sheets',
      `<span class="cm-ptb-sheet-name">${esc(cur?.name || 'Prancha')}</span><span class="cm-ptb-count">${curIndex}/${total}</span>`,
      PrintToolbar.renderSheetsMenu(this.sheets, this.activeSheetId),
      { triggerClass: 'cm-ptb-outline', title: 'Trocar, criar, renomear ou excluir pranchas' }
    );
  }

  /** Ações do menu de Pranchas: `switch=<id>`, `new`, `duplicate`, `import`, `export`, `rename`, `delete` */
  runMenuAction(action) {
    if (action.startsWith('switch=')) {
      this.switchToSheet(action.slice('switch='.length));
      return;
    }
    const curSheet = this.getCurrentSheet();
    if (action === 'new') {
      const nextNum = String(this.sheets.length + 1).padStart(2, '0');
      solicitarTexto({ titulo: 'Nova prancha', rotuloCampo: 'Nome da prancha', valorInicial: `Prancha ${nextNum} - Planta`, rotuloConfirmar: 'Criar prancha' }).then((name) => {
        if (name) this.createSheet(name, this.composer.paperSize.id, 'abnt');
      });
    } else if (action === 'duplicate') {
      this.duplicateCurrentSheet();
    } else if (action === 'import') {
      this.pickAndImportSheet();
    } else if (action === 'export') {
      this.downloadCurrentSheet();
    } else if (action === 'rename' && curSheet) {
      solicitarTexto({ titulo: 'Renomear prancha', rotuloCampo: 'Nome da prancha', valorInicial: curSheet.name, rotuloConfirmar: 'Renomear prancha' }).then((name) => {
        if (name) this.renameSheet(curSheet.id, name);
      });
    } else if (action === 'delete' && curSheet) {
      // Com uma prancha só, deleteSheet avisa que não é possível (sem pedir confirmação à toa)
      if (this.sheets.length <= 1) {
        this.deleteSheet(curSheet.id);
      } else {
        confirmarAcao({ titulo: 'Excluir prancha', mensagem: `Tem certeza que deseja excluir a "${curSheet.name}"?`, rotuloConfirmar: 'Excluir prancha', destrutivo: true }).then((ok) => {
          if (ok) this.deleteSheet(curSheet.id);
        });
      }
    }
  }

  /** A prancha aberta está só para visualização: renomear/excluir ficam bloqueados */
  blockedWhileReadOnly(sheetId) {
    if (!this.composer.readOnly || sheetId !== this.activeSheetId) return false;
    UIToast.notificar({
      tipo: 'alerta',
      titulo: 'Prancha em edição por outro operador',
      mensagem: 'Só quem está editando pode renomear ou excluir esta prancha.',
      duracao: 3500
    });
    return true;
  }

  /**
   * Persiste as pranchas no LocalStorage (cópia local) e avisa a nuvem.
   * `skipCloud`: gravação que veio da própria nuvem.
   */
  saveToStorage({ skipCloud = false } = {}) {
    if (typeof localStorage === 'undefined') return;
    try {
      const key = PrintSheetsManager.STORAGE_PREFIX + this.projectId;
      localStorage.setItem(key, JSON.stringify(this.sheets));
      if (this.activeSheetId) {
        localStorage.setItem(PrintSheetsManager.ACTIVE_PREFIX + this.projectId, this.activeSheetId);
      }
      this.saveFailed = false;
      if (!skipCloud) this.composer.cloud?.onLocalChange();
      return true;
    } catch (e) {
      console.warn('[PrintSheetsManager] Falha ao persistir pranchas no LocalStorage:', e);
      // Avisa uma vez por sequência de falhas (o salvamento automático tenta a cada edição)
      if (!this.saveFailed) {
        UIToast.notificar({
          tipo: 'erro',
          titulo: 'Prancha não salva',
          mensagem: 'O espaço de armazenamento do navegador acabou. Remova ou troque imagens grandes da prancha; as próximas edições não serão gravadas até lá.',
          duracao: 8000
        });
      }
      this.saveFailed = true;
      // A nuvem continua recebendo a prancha mesmo sem espaço no navegador
      if (!skipCloud) this.composer.cloud?.onLocalChange();
      return false;
    }
  }

  /**
   * Pré-definições de folha do projeto: { id, name, paperSizeId, margins (null = ABNT), showFrame }
   */
  loadPresets() {
    if (typeof localStorage === 'undefined') return [];
    try {
      const parsed = JSON.parse(localStorage.getItem(PrintSheetsManager.PRESETS_PREFIX + this.projectId) || '[]');
      return Array.isArray(parsed) ? parsed.filter(p => p && p.id && p.paperSizeId) : [];
    } catch (e) {
      return [];
    }
  }

  savePresets(presets) {
    if (typeof localStorage === 'undefined') return false;
    try {
      localStorage.setItem(PrintSheetsManager.PRESETS_PREFIX + this.projectId, JSON.stringify(presets));
      return true;
    } catch (e) {
      console.warn('[PrintSheetsManager] Falha ao salvar pré-definições:', e);
      UIToast.notificar({
        tipo: 'erro',
        titulo: 'Pré-definições não salvas',
        mensagem: e?.name === 'QuotaExceededError'
          ? 'O espaço de armazenamento do navegador acabou. Libere espaço para salvar novas pré-definições.'
          : 'Não foi possível salvar as pré-definições no navegador.',
        duracao: 6000
      });
      return false;
    }
  }

  /** Grava a folha atual (papel, margens e moldura) como pré-definição; mesmo nome substitui */
  addPreset(name, paperSize, showFrame) {
    const cleanName = String(name || '').trim().slice(0, 60);
    if (!cleanName || !paperSize?.id) return null;
    const preset = {
      id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      paperSizeId: paperSize.id,
      width: paperSize.width,
      height: paperSize.height,
      margins: paperSize.margins ? { ...PrintItemsManager.sheetMargins(paperSize) } : null,
      showFrame: showFrame !== false
    };
    const presets = this.loadPresets().filter(p => p.name.toLowerCase() !== cleanName.toLowerCase());
    presets.push(preset);
    return this.savePresets(presets) ? preset : null;
  }

  deletePreset(presetId) {
    const presets = this.loadPresets();
    const next = presets.filter(p => p.id !== presetId);
    if (next.length === presets.length) return false;
    return this.savePresets(next);
  }

  /** Biblioteca de impressão do projeto: { filters: [], viewTemplates: [] } */
  loadLibrary(projectId = this.projectId) {
    const empty = { filters: [], viewTemplates: [] };
    if (typeof localStorage === 'undefined') return empty;
    try {
      const parsed = JSON.parse(localStorage.getItem(PrintSheetsManager.LIBRARY_PREFIX + projectId) || 'null');
      if (!parsed || typeof parsed !== 'object') return empty;
      return {
        filters: Array.isArray(parsed.filters) ? parsed.filters.filter(f => f && f.id) : [],
        viewTemplates: Array.isArray(parsed.viewTemplates) ? parsed.viewTemplates.filter(t => t && t.id) : []
      };
    } catch (e) {
      return empty;
    }
  }

  saveLibrary(library) {
    if (typeof localStorage === 'undefined') return false;
    try {
      localStorage.setItem(PrintSheetsManager.LIBRARY_PREFIX + this.projectId, JSON.stringify({
        filters: library?.filters || [],
        viewTemplates: library?.viewTemplates || []
      }));
      return true;
    } catch (e) {
      console.warn('[PrintSheetsManager] Biblioteca não salva:', e);
      UIToast.notificar({
        tipo: 'erro',
        titulo: 'Biblioteca não salva',
        mensagem: e?.name === 'QuotaExceededError'
          ? 'O espaço de armazenamento do navegador acabou. Libere espaço para salvar a biblioteca de impressão.'
          : 'Não foi possível salvar a biblioteca de impressão no navegador.',
        duracao: 6000
      });
      return false;
    }
  }

  /** Pré-definição idêntica à folha atual (para mostrá-la selecionada), ou null */
  findMatchingPreset(paperSize, showFrame) {
    const cur = PrintItemsManager.sheetMargins(paperSize);
    return this.loadPresets().find(p => {
      if (p.paperSizeId !== paperSize.id || (p.showFrame !== false) !== (showFrame !== false)) return false;
      if (paperSize.id === 'CUSTOM' && (p.width !== paperSize.width || p.height !== paperSize.height)) return false;
      const m = PrintItemsManager.sheetMargins({ ...paperSize, margins: p.margins || undefined });
      return ['top', 'right', 'bottom', 'left'].every(k => m[k] === cur[k]);
    }) || null;
  }

  loadActiveSheetId() {
    if (typeof localStorage === 'undefined') return null;
    try {
      return localStorage.getItem(PrintSheetsManager.ACTIVE_PREFIX + this.projectId);
    } catch (e) {
      return null;
    }
  }

  /**
   * Carrega as pranchas do LocalStorage
   */
  loadSheetsFromStorage() {
    if (typeof localStorage === 'undefined') return null;
    try {
      const key = PrintSheetsManager.STORAGE_PREFIX + this.projectId;
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
    } catch (e) {
      console.warn('[PrintSheetsManager] Falha ao carregar pranchas:', e);
      return null;
    }
  }
}
