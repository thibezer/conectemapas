/* ==========================================================================
   ConecteMapas - PrintExportDialog
   Responsabilidade Única: janela de configuração de exportação (<ui-modal>)
   com formato (PDF/PNG/JPEG), escopo/seleção de pranchas, nome do arquivo,
   conferência pré-voo acionável e progresso cancelável.
   Não importa CSS diretamente para permanecer testável em Node.
   ========================================================================== */

import { PrintItemsManager } from './PrintItemsManager.js';
import { PrintExportConfig } from './PrintExportConfig.js';
import { PrintExportPreflight } from './PrintExportPreflight.js';
import { PrintExportSession } from './PrintExportSession.js';

const esc = (s) => PrintItemsManager.escapeHtml(s ?? '');

const FORMAT_LABELS = [
  { id: 'pdf', label: 'PDF vetorial', hint: 'Texto e traços nítidos' },
  { id: 'png', label: 'PNG', hint: 'Sem perda de imagem' },
  { id: 'jpeg', label: 'JPEG leve', hint: 'Ideal para envio rápido' }
];

const DPI_LABELS = [
  { value: 300, label: '300 DPI · plotagem' },
  { value: 150, label: '150 DPI · rápido' }
];

const PRIMARY_BTN_TEXT = {
  pdf: 'Exportar PDF',
  png: 'Exportar PNG',
  jpeg: 'Exportar JPEG'
};

export class PrintExportDialog {
  constructor(composer) {
    this.composer = composer;
    this.root = null;
    this.abortController = null;
    this.state = {
      format: 'pdf',
      scope: 'current',
      dpi: composer?.exportDpi || 300,
      jpegQuality: 0.9,
      sheetIds: [],
      fileName: '',
      fileNameDirty: false,
      exporting: false,
      progress: null
    };
  }

  isOpen() {
    return Boolean(this.root && this.root.isConnected && this.root.aberto);
  }

  open(initialOpts = {}) {
    if (!this.root || !this.root.isConnected) this.mount();
    const sheets = this.composer?.sheetsManager?.sheets || [];
    const activeId = this.composer?.sheetsManager?.activeSheetId || null;

    this.state = {
      format: initialOpts.format || 'pdf',
      scope: initialOpts.scope || 'current',
      dpi: initialOpts.dpi || this.composer?.exportDpi || 300,
      jpegQuality: initialOpts.jpegQuality || 0.9,
      sheetIds: Array.isArray(initialOpts.sheetIds) && initialOpts.sheetIds.length
        ? [...initialOpts.sheetIds]
        : sheets.map((s) => s.id),
      fileName: '',
      fileNameDirty: false,
      exporting: false,
      progress: null
    };

    if (!this.state.sheetIds.length && activeId) {
      this.state.sheetIds = [activeId];
    }

    this.syncDefaultFileName();
    this.root.aberto = true;
    this.paint();
    return true;
  }

  close() {
    if (this.root) this.root.aberto = false;
  }

  cancel() {
    if (this.abortController) {
      this.abortController.abort();
    }
    PrintExportSession.cancelActive();
  }

  syncDefaultFileName() {
    if (this.state.fileNameDirty) return;
    const sheets = this.composer?.sheetsManager?.sheets || [];
    const sheetCount = this.state.scope === 'selected'
      ? this.state.sheetIds.length
      : (this.state.scope === 'all' ? Math.max(1, sheets.length) : 1);
    const full = PrintExportConfig.defaultFileName({
      projectName: this.composer?.projectName,
      paperSize: this.composer?.paperSize,
      format: this.state.format,
      scope: this.state.scope,
      sheetCount,
      dpi: this.state.dpi
    });
    this.state.fileName = full.replace(/\.(pdf|png|jpe?g)$/i, '');
  }

  /**
   * Função pura de renderização HTML — testável diretamente no Node.
   */
  static renderHTML(composer, state = {}) {
    const cfg = PrintExportConfig.normalize(state, composer);
    const sheets = Array.isArray(composer?.sheetsManager?.sheets) ? composer.sheetsManager.sheets : [];
    const activeId = composer?.sheetsManager?.activeSheetId || null;
    const paper = composer?.paperSize || { name: 'A4 Paisagem', width: 297, height: 210 };
    const metrics = PrintExportConfig.computeRasterMetrics(paper, cfg.dpi);
    const selectedSet = new Set(state.sheetIds || []);
    const hasMultipleSheets = sheets.length > 1;
    const ext = PrintExportConfig.extensionFor(cfg.format);
    const sheetCount = cfg.scope === 'selected'
      ? sheets.filter((s) => selectedSet.has(s.id)).length
      : (cfg.scope === 'all' ? Math.max(1, sheets.length) : 1);

    const summaryText = cfg.format === 'pdf'
      ? `${paper.width} × ${paper.height} mm · Vetorial${hasMultipleSheets && sheetCount > 1 ? ` · ${sheetCount} pranchas` : ''}`
      : `${paper.width} × ${paper.height} mm · ${metrics.widthPx} × ${metrics.heightPx} px${metrics.downscaled ? ` (ajustado para ~${metrics.effectiveDpi} DPI)` : ''}`;

    const preflight = PrintExportPreflight.audit(composer, {
      ...cfg,
      sheetIds: [...selectedSet]
    });
    const warnings = preflight.warnings || [];
    const disableSubmit = Boolean(state.exporting) || (cfg.format === 'pdf' && cfg.scope === 'selected' && sheetCount === 0);
    const progress = state.progress || null;
    const pct = progress && progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;
    const dis = state.exporting ? 'disabled' : '';

    const sheetsSection = (cfg.format === 'pdf' && hasMultipleSheets) ? `
      <section class="cm-exp-section">
        <span class="cm-exp-label">Pranchas</span>
        <div class="cm-exp-pills" role="radiogroup" aria-label="Escopo das pranchas">
          <button type="button" class="cm-exp-pill${cfg.scope === 'current' ? ' is-active' : ''}" data-exp-scope="current" aria-pressed="${cfg.scope === 'current'}" ${dis}>Prancha atual</button>
          <button type="button" class="cm-exp-pill${cfg.scope === 'all' ? ' is-active' : ''}" data-exp-scope="all" aria-pressed="${cfg.scope === 'all'}" ${dis}>Todas (${sheets.length})</button>
          <button type="button" class="cm-exp-pill${cfg.scope === 'selected' ? ' is-active' : ''}" data-exp-scope="selected" aria-pressed="${cfg.scope === 'selected'}" ${dis}>Selecionar pranchas</button>
        </div>
        ${cfg.scope === 'selected' ? `
          <div class="cm-exp-sheet-list">
            ${sheets.map((s, idx) => {
              const checked = selectedSet.has(s.id);
              const cid = `cm-exp-sheet-${idx}`;
              return `
                <div class="cm-exp-sheet-row">
                  <input type="checkbox" id="${cid}" data-exp-sheet-id="${esc(s.id)}" ${checked ? 'checked' : ''} ${dis} />
                  <label for="${cid}">${String(idx + 1).padStart(2, '0')} · ${esc(s.name || 'Prancha')}${s.id === activeId ? ' <span class="cm-exp-muted">(atual)</span>' : ''}</label>
                </div>`;
            }).join('')}
          </div>` : ''}
      </section>` : '';

    const preflightHTML = warnings.length === 0
      ? '<p class="cm-exp-ok">Tudo pronto para exportar.</p>'
      : `<ul class="cm-exp-warnings">
          ${warnings.map((w) => `
            <li class="cm-exp-warning is-${esc(w.severity)}">
              <span class="cm-exp-warning-text">${esc(w.message)}</span>
              ${w.itemId ? `<button type="button" class="cm-exp-link-btn" data-exp-focus-item="${esc(w.itemId)}" data-exp-sheet="${esc(w.sheetId || '')}" ${dis}>Ir ao item</button>` : ''}
            </li>`).join('')}
        </ul>`;

    const progressHTML = state.exporting ? `
      <section class="cm-exp-progress" role="status" aria-live="polite">
        <div class="cm-exp-progress-head">
          <span>${esc(progress ? `Prancha ${progress.current} de ${progress.total} — ${progress.sheetName}` : 'Preparando exportação…')}</span>
          <span>${pct}%</span>
        </div>
        <div class="cm-exp-progress-track">
          <div class="cm-exp-progress-fill" style="width:${pct}%"></div>
        </div>
      </section>` : '';

    const fileBase = String(state.fileName ?? '');

    return `
      <div class="cm-exp-dialog">
        <section class="cm-exp-section">
          <span class="cm-exp-label">Formato</span>
          <div class="cm-exp-pills" role="radiogroup" aria-label="Formato de exportação">
            ${FORMAT_LABELS.map((f) => `
              <button type="button" class="cm-exp-pill${cfg.format === f.id ? ' is-active' : ''}" data-exp-format="${f.id}" aria-pressed="${cfg.format === f.id}" ${dis}>
                <span class="cm-exp-pill-title">${esc(f.label)}</span>
                <span class="cm-exp-pill-hint">${esc(f.hint)}</span>
              </button>`).join('')}
          </div>
        </section>

        <section class="cm-exp-section">
          <span class="cm-exp-label">Qualidade</span>
          <div class="cm-exp-inline-row">
            <div class="cm-exp-pills" role="radiogroup" aria-label="Resolução">
              ${DPI_LABELS.map((d) => `
                <button type="button" class="cm-exp-pill${cfg.dpi === d.value ? ' is-active' : ''}" data-exp-dpi="${d.value}" aria-pressed="${cfg.dpi === d.value}" ${dis}>${esc(d.label)}</button>`).join('')}
            </div>
            <span class="cm-exp-summary${metrics.downscaled && cfg.format !== 'pdf' ? ' is-warn' : ''}">${esc(summaryText)}</span>
          </div>
        </section>

        ${sheetsSection}

        <section class="cm-exp-section">
          <label class="cm-exp-label" for="cm-exp-filename">Nome do arquivo</label>
          <div class="cm-exp-file-row">
            <input type="text" id="cm-exp-filename" class="cm-exp-input" data-exp-filename value="${esc(fileBase)}" placeholder="nome_do_arquivo" ${dis} />
            <span class="cm-exp-ext">${esc(ext)}</span>
          </div>
        </section>

        <section class="cm-exp-section">
          <span class="cm-exp-label">Conferência${warnings.length ? ` (${warnings.length})` : ''}</span>
          ${preflightHTML}
        </section>

        ${progressHTML}

        <footer class="cm-exp-footer">
          ${state.exporting
            ? '<button type="button" class="cm-exp-btn" data-exp-cancel>Cancelar</button>'
            : '<button type="button" class="cm-exp-btn" data-exp-close>Fechar</button>'}
          <ui-botao-primario inline id="cm-exp-submit" data-exp-submit ${disableSubmit ? 'disabled' : ''}>${esc(PRIMARY_BTN_TEXT[cfg.format] || 'Exportar')}</ui-botao-primario>
        </footer>
      </div>`;
  }

  mount() {
    const host = document.getElementById('cm-print-composer-modal') || document.body;
    this.root = document.createElement('ui-modal');
    this.root.className = 'cm-exp-modal';
    this.root.id = 'cm-print-export-dialog';
    this.root.setAttribute('titulo', 'Exportar prancha');
    host.appendChild(this.root);
    this.bind();
  }

  paint({ keepFocus = false } = {}) {
    if (!this.root) return;
    const active = keepFocus ? document.activeElement : null;
    const wasFileInput = active?.matches?.('[data-exp-filename]');
    const caret = wasFileInput ? active.selectionStart : null;

    this.root.innerHTML = PrintExportDialog.renderHTML(this.composer, this.state);

    if (wasFileInput) {
      const nextInput = this.root.querySelector('[data-exp-filename]');
      if (nextInput) {
        nextInput.focus();
        if (caret != null) nextInput.setSelectionRange(caret, caret);
      }
    }
  }

  bind() {
    if (!this.root) return;

    this.root.addEventListener('click', (e) => {
      const t = e.target;
      if (t.closest('[data-exp-close]')) {
        this.close();
        return;
      }
      if (t.closest('[data-exp-cancel]')) {
        this.cancel();
        return;
      }
      if (t.closest('[data-exp-submit]')) {
        this.runExport();
        return;
      }

      const fmtBtn = t.closest('[data-exp-format]');
      if (fmtBtn && !fmtBtn.disabled) {
        this.state.format = fmtBtn.dataset.expFormat;
        if (this.state.format !== 'pdf') this.state.scope = 'current';
        this.syncDefaultFileName();
        this.paint();
        return;
      }

      const dpiBtn = t.closest('[data-exp-dpi]');
      if (dpiBtn && !dpiBtn.disabled) {
        this.state.dpi = Number(dpiBtn.dataset.expDpi) || 300;
        if (this.composer) this.composer.exportDpi = this.state.dpi;
        this.syncDefaultFileName();
        this.paint();
        return;
      }

      const scopeBtn = t.closest('[data-exp-scope]');
      if (scopeBtn && !scopeBtn.disabled) {
        this.state.scope = scopeBtn.dataset.expScope;
        if (this.state.scope === 'selected' && !this.state.sheetIds.length) {
          this.state.sheetIds = (this.composer?.sheetsManager?.sheets || []).map((s) => s.id);
        }
        this.syncDefaultFileName();
        this.paint();
        return;
      }

      const focusBtn = t.closest('[data-exp-focus-item]');
      if (focusBtn && !focusBtn.disabled) {
        const itemId = focusBtn.dataset.expFocusItem;
        const sheetId = focusBtn.dataset.expSheet;
        this.close();
        if (sheetId && sheetId !== this.composer?.sheetsManager?.activeSheetId) {
          this.composer?.sheetsManager?.switchToSheet?.(sheetId);
        }
        if (itemId) {
          this.composer?.selectItem?.(itemId);
        }
      }
    });

    this.root.addEventListener('change', (e) => {
      const cb = e.target.closest?.('[data-exp-sheet-id]');
      if (!cb) return;
      const id = cb.dataset.expSheetId;
      const next = new Set(this.state.sheetIds || []);
      if (cb.checked) next.add(id);
      else next.delete(id);
      this.state.sheetIds = [...next];
      this.syncDefaultFileName();
      this.paint();
    });

    this.root.addEventListener('input', (e) => {
      const input = e.target.closest?.('[data-exp-filename]');
      if (!input) return;
      this.state.fileName = input.value;
      this.state.fileNameDirty = input.value.trim() !== '';
    });
  }

  async runExport() {
    if (this.state.exporting) return;
    this.abortController = new AbortController();
    this.state.exporting = true;
    this.state.progress = { current: 1, total: 1, sheetName: 'Iniciando…' };
    this.paint();

    try {
      const result = await PrintExportSession.run(
        this.composer,
        {
          format: this.state.format,
          scope: this.state.scope,
          dpi: this.state.dpi,
          jpegQuality: this.state.jpegQuality,
          sheetIds: this.state.sheetIds,
          fileName: this.state.fileName
        },
        {
          signal: this.abortController.signal,
          onProgress: (info) => {
            this.state.progress = info;
            this.paint();
          }
        }
      );

      this.state.exporting = false;
      this.state.progress = null;
      this.abortController = null;

      if (result?.ok) {
        this.close();
      } else {
        this.paint();
      }
    } catch (_) {
      this.state.exporting = false;
      this.state.progress = null;
      this.abortController = null;
      this.paint();
    }
  }
}
