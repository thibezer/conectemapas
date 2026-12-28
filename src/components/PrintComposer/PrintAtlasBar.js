/* ==========================================================================
   ConecteMapas - PrintAtlasBar
   Responsabilidade Única: barra de navegação, salto direto, progresso e
   cancelamento do Atlas (padrão QGIS Atlas Toolbar).
   ========================================================================== */

import { PrintItemsManager } from './PrintItemsManager.js';
import { PrintShortcuts } from './PrintShortcuts.js';

export class PrintAtlasBar {
  static _optionsHtml(features, currentIndex) {
    const esc = PrintItemsManager.escapeHtml;
    if (!features.length) return '<option value="">(Nenhuma feição)</option>';
    return features.map((f, i) => {
      const label = `${i + 1}/${features.length} — ${f.name || f.id || 'Sem nome'}`;
      return `<option value="${esc(f.id)}" ${i === currentIndex ? 'selected' : ''}>${esc(label)}</option>`;
    }).join('');
  }

  static render(composer) {
    const esc = PrintItemsManager.escapeHtml;
    const atlas = composer.atlas;
    const enabled = Boolean(atlas?.enabled);
    const features = atlas?.getCoverageFeatures?.() || [];
    const curFeat = atlas?.getCurrentFeature?.();
    const curIdx = atlas?.currentIndex || 0;
    const total = features.length;
    const prog = atlas?.exportProgress;
    const exporting = Boolean(prog?.active);
    const featName = curFeat ? esc(curFeat.name || curFeat.id) : '(Nenhuma feição)';
    const progressText = exporting
      ? `Gerando ${prog.current}/${prog.total}${prog.featureName ? ` — ${prog.featureName}` : ''}…`
      : '';

    return `
      <div id="cm-print-atlas-bar" class="cm-print-atlas-bar ${enabled || exporting ? '' : 'hidden'}" role="toolbar" aria-label="Navegação do Atlas">
        <div class="cm-atlas-left">
          <span class="cm-atlas-badge">
            <svg class="cm-atlas-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>
            </svg>
            <strong>ATLAS</strong>
          </span>

          <div class="cm-atlas-nav-controls">
            <button type="button" class="cm-atlas-btn cm-atlas-btn-icon" data-atlas-nav="first" title="Primeira feição" aria-label="Primeira feição" ${curIdx <= 0 || exporting ? 'disabled' : ''}>⏮</button>
            <button type="button" class="cm-atlas-btn cm-atlas-btn-icon" data-atlas-nav="prev" ${PrintShortcuts.attrs('atlasPrev', 'Feição anterior')} aria-label="Feição anterior" ${curIdx <= 0 || exporting ? 'disabled' : ''}>◀</button>

            <span class="cm-atlas-page-indicator">
              <strong data-atlas-cur>${total ? curIdx + 1 : 0}</strong> / <span data-atlas-total>${total}</span>:
              <span class="cm-atlas-feat-name" data-atlas-name>${featName}</span>
            </span>

            <select class="cm-atlas-picker" data-atlas-pick aria-label="Ir para feição" ${!total || exporting ? 'disabled' : ''}>
              ${this._optionsHtml(features, curIdx)}
            </select>

            <button type="button" class="cm-atlas-btn cm-atlas-btn-icon" data-atlas-nav="next" ${PrintShortcuts.attrs('atlasNext', 'Próxima feição')} aria-label="Próxima feição" ${curIdx >= total - 1 || exporting ? 'disabled' : ''}>▶</button>
            <button type="button" class="cm-atlas-btn cm-atlas-btn-icon" data-atlas-nav="last" title="Última feição" aria-label="Última feição" ${curIdx >= total - 1 || exporting ? 'disabled' : ''}>⏭</button>
          </div>

          <span class="cm-atlas-progress ${exporting ? '' : 'hidden'}" data-atlas-progress>${esc(progressText)}</span>
        </div>

        <div class="cm-atlas-right">
          <button type="button" class="cm-atlas-btn cm-atlas-cancel-btn ${exporting ? '' : 'hidden'}" id="btn-cancel-atlas-export" title="Cancelar exportação do Atlas">Cancelar</button>

          <ui-botao-primario inline tamanho="sm" id="btn-export-atlas-pdf" title="Exportar todas as feições do Atlas em um único arquivo PDF" ${!total || exporting ? 'disabled' : ''}>
            <svg class="cm-ptb-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M8 15h8"/>
            </svg>
            <span data-atlas-export-label>Exportar Caderno PDF (${total})</span>
          </ui-botao-primario>

          <button type="button" class="cm-atlas-close-btn" id="btn-close-atlas-bar" title="Desativar Atlas" aria-label="Desativar Atlas" ${exporting ? 'disabled' : ''}>✕</button>
        </div>
      </div>
    `;
  }

  /**
   * Atualiza a barra já montada sem recriar os listeners.
   */
  static sync(composer) {
    if (typeof document === 'undefined') return;
    const bar = document.getElementById('cm-print-atlas-bar');
    if (!bar) return;

    const atlas = composer.atlas;
    const enabled = Boolean(atlas?.enabled);
    const features = atlas?.getCoverageFeatures?.() || [];
    const curFeat = atlas?.getCurrentFeature?.();
    const curIdx = atlas?.currentIndex || 0;
    const total = features.length;
    const prog = atlas?.exportProgress;
    const exporting = Boolean(prog?.active);

    bar.classList.toggle('hidden', !enabled && !exporting);

    const currentLbl = bar.querySelector('[data-atlas-cur]');
    const totalLbl = bar.querySelector('[data-atlas-total]');
    const nameLbl = bar.querySelector('[data-atlas-name]');
    if (currentLbl) currentLbl.textContent = total ? String(curIdx + 1) : '0';
    if (totalLbl) totalLbl.textContent = String(total);
    if (nameLbl) nameLbl.textContent = curFeat ? (curFeat.name || curFeat.id) : '(Nenhuma feição)';

    const picker = bar.querySelector('[data-atlas-pick]');
    if (picker) {
      const sig = features.map((f) => `${f.id}:${f.name || ''}`).join('|');
      if (picker.dataset.sig !== sig) {
        picker.dataset.sig = sig;
        picker.innerHTML = this._optionsHtml(features, curIdx);
      }
      if (curFeat && picker.value !== String(curFeat.id)) {
        picker.value = String(curFeat.id);
      }
      picker.disabled = !total || exporting;
    }

    const atStart = curIdx <= 0;
    const atEnd = curIdx >= total - 1;
    const firstBtn = bar.querySelector('[data-atlas-nav="first"]');
    const prevBtn = bar.querySelector('[data-atlas-nav="prev"]');
    const nextBtn = bar.querySelector('[data-atlas-nav="next"]');
    const lastBtn = bar.querySelector('[data-atlas-nav="last"]');
    if (firstBtn) firstBtn.disabled = atStart || exporting;
    if (prevBtn) prevBtn.disabled = atStart || exporting;
    if (nextBtn) nextBtn.disabled = atEnd || exporting;
    if (lastBtn) lastBtn.disabled = atEnd || exporting;

    const progEl = bar.querySelector('[data-atlas-progress]');
    if (progEl) {
      progEl.classList.toggle('hidden', !exporting);
      progEl.textContent = exporting
        ? `Gerando ${prog.current}/${prog.total}${prog.featureName ? ` — ${prog.featureName}` : ''}…`
        : '';
    }

    const cancelBtn = bar.querySelector('#btn-cancel-atlas-export');
    if (cancelBtn) cancelBtn.classList.toggle('hidden', !exporting);

    const exportBtn = bar.querySelector('#btn-export-atlas-pdf');
    if (exportBtn) exportBtn.disabled = !total || exporting;

    const exportLabel = bar.querySelector('[data-atlas-export-label]');
    if (exportLabel) exportLabel.textContent = `Exportar Caderno PDF (${total})`;

    const closeBtn = bar.querySelector('#btn-close-atlas-bar');
    if (closeBtn) closeBtn.disabled = exporting;
  }

  static bind(composer) {
    const bar = document.getElementById('cm-print-atlas-bar');
    if (!bar) return;

    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-atlas-nav]');
      if (btn) {
        const nav = btn.dataset.atlasNav;
        if (nav === 'first') composer.atlas.goTo(0);
        else if (nav === 'prev') composer.atlas.prev();
        else if (nav === 'next') composer.atlas.next();
        else if (nav === 'last') composer.atlas.goTo(composer.atlas.getCoverageFeatures().length - 1);
        return;
      }

      if (e.target.closest('#btn-cancel-atlas-export')) {
        composer.atlas.cancelExport();
        return;
      }

      if (e.target.closest('#btn-export-atlas-pdf')) {
        composer.atlas.exportAtlasPDF(composer.exportDpi || 300);
        return;
      }

      if (e.target.closest('#btn-close-atlas-bar')) {
        composer.atlas.setEnabled(false);
      }
    });

    bar.addEventListener('change', (e) => {
      const picker = e.target.closest('[data-atlas-pick]');
      if (picker && picker.value) {
        composer.atlas.goToFeatureId(picker.value);
      }
    });

    bar.addEventListener('keydown', (e) => {
      if (e.target.closest('[data-atlas-pick]') && !(e.ctrlKey || e.metaKey)) {
        e.stopPropagation();
      }
    });
  }
}
