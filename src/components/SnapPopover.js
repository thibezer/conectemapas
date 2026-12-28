/* ==========================================================================
   ConecteMapas - SnapPopover Component (SRP Module)
   Popover flutuante de filtros de Snap Magnético (OSNAP).
   Isolado da DrawingToolbar para seguir o padrão SRP (.js + .css).
   ========================================================================== */

if (typeof window !== 'undefined' && !globalThis.process?.versions?.node) {
  import('./SnapPopover.css');
}

import { DEFAULT_SNAP_TYPES, SNAP_TYPE_OPTIONS, countActiveSnapTypes, sanitizeSnapTypes } from '../services/SnapConfig.js';

const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

export class SnapPopover {
  /**
   * @param {Object} options
   * @param {boolean} [options.snappingEnabled=true]
   * @param {Object} [options.initialSnapTypes]
   * @param {Function} [options.onSnapTypesChange]
   * @param {Function} [options.onEnableSnap]
   * @param {Function} [options.onBeforeOpen]
   */
  constructor(options = {}) {
    this.snappingEnabled = options.snappingEnabled !== undefined ? Boolean(options.snappingEnabled) : true;
    this.snapTypes = sanitizeSnapTypes(options.initialSnapTypes);
    this.onSnapTypesChange = options.onSnapTypesChange || (() => {});
    this.onEnableSnap = options.onEnableSnap || (() => {});
    this.onBeforeOpen = options.onBeforeOpen || (() => {});

    this.isOpen = false;
    this.popoverEl = null;
    this.listEl = null;
    this.statusEl = null;
    this.triggerEl = null;
    this.countEl = null;
    this.wrapperEl = null;
    this.hasOtherMenuOpen = options.hasOtherMenuOpen || (() => false);
  }

  /**
   * Retorna o HTML do popover para ser embutido no wrapper da barra.
   * @returns {string}
   */
  renderMarkup() {
    return `
        <div class="cm-snap-popover" id="cm-snap-popover" style="display: none;" role="dialog" aria-label="Filtros de Snap (OSNAP)">
          <div class="cm-layer-dropdown-title">
            <span>Filtros OSNAP</span>
            <div class="cm-snap-popover-presets">
              <button type="button" class="cm-snap-preset-btn" data-snap-preset="all" title="Ativar todos os modos">Todos</button>
              <button type="button" class="cm-snap-preset-btn" data-snap-preset="default" title="Restaurar padrão CAD">Padrão</button>
            </div>
          </div>
          <div class="cm-snap-popover-status" id="cm-snap-popover-status" style="display: ${this.snappingEnabled ? 'none' : 'flex'};">
            <span>Snap geral [S] desligado</span>
            <button type="button" class="cm-snap-enable-btn" id="cm-snap-enable-btn">Ligar</button>
          </div>
          <div class="cm-snap-popover-list" id="cm-snap-popover-list"></div>
        </div>`;
  }

  /**
   * Conecta os elementos DOM e vincula os eventos do popover.
   * @param {HTMLElement} container
   */
  bind(container) {
    this.triggerEl = container?.querySelector('#cm-snap-options-btn') || null;
    this.countEl = container?.querySelector('#cm-snap-options-count') || null;
    this.popoverEl = container?.querySelector('#cm-snap-popover') || null;
    this.listEl = container?.querySelector('#cm-snap-popover-list') || null;
    this.statusEl = container?.querySelector('#cm-snap-popover-status') || null;
    this.wrapperEl = container?.querySelector('.cm-drawing-toolbar-wrapper') || null;

    if (!this.triggerEl || !this.popoverEl) return;

    this.triggerEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });

    this.popoverEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const presetBtn = e.target.closest?.('[data-snap-preset]');
      if (presetBtn) {
        const preset = presetBtn.getAttribute('data-snap-preset');
        const next = preset === 'all'
          ? Object.fromEntries(SNAP_TYPE_OPTIONS.map((o) => [o.id, true]))
          : { ...DEFAULT_SNAP_TYPES };
        this.setSnapTypes(next);
        this.onSnapTypesChange({ ...this.snapTypes });
        return;
      }
      if (e.target.closest?.('#cm-snap-enable-btn')) {
        if (!this.snappingEnabled) this.onEnableSnap();
      }
    });

    this.popoverEl.addEventListener('change', (e) => {
      const input = e.target;
      const type = input?.getAttribute?.('data-snap-type');
      if (!type) return;
      this.setSnapTypes({ ...this.snapTypes, [type]: Boolean(input.checked) });
      this.onSnapTypesChange({ ...this.snapTypes });
    });
  }

  /**
   * Sincroniza o estado visual de snap ligado/desligado.
   * @param {boolean} enabled
   */
  setSnappingEnabled(enabled) {
    this.snappingEnabled = Boolean(enabled);
    if (this.triggerEl) this.triggerEl.classList.toggle('active', this.snappingEnabled);
    if (this.statusEl) this.statusEl.style.display = this.snappingEnabled ? 'none' : 'flex';
  }

  /**
   * Atualiza os filtros individuais de OSNAP sem reemitir evento.
   * @param {Object} [snapTypes={}]
   */
  setSnapTypes(snapTypes = {}) {
    this.snapTypes = sanitizeSnapTypes(snapTypes);
    if (this.countEl) {
      this.countEl.textContent = String(countActiveSnapTypes(this.snapTypes));
    }
    if (this.isOpen) {
      this.renderList();
    }
  }

  renderList() {
    if (!this.listEl) return;
    this.listEl.innerHTML = SNAP_TYPE_OPTIONS.map((opt) => {
      const checked = this.snapTypes?.[opt.id] !== false;
      return `
        <label class="cm-snap-option-item" title="${esc(opt.hint)}">
          <input type="checkbox" data-snap-type="${esc(opt.id)}" ${checked ? 'checked' : ''} />
          <span class="cm-snap-option-texts">
            <span class="cm-snap-option-label">${esc(opt.label)}</span>
            <span class="cm-snap-option-hint">${esc(opt.hint)}</span>
          </span>
        </label>
      `;
    }).join('');
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  open() {
    this.onBeforeOpen();
    if (!this.popoverEl || !this.triggerEl) return;

    if (this.statusEl) this.statusEl.style.display = this.snappingEnabled ? 'none' : 'flex';
    this.renderList();

    this.wrapperEl?.classList.add('cm-toolbar--menu-open');
    this.triggerEl.setAttribute('aria-expanded', 'true');
    this.popoverEl.style.display = 'flex';
    this.popoverEl.style.top = '0px';

    const tableEl = document.getElementById('cm-bottom-table-wrapper');
    let bottomBound = window.innerHeight - 10;
    if (tableEl) {
      const tableRect = tableEl.getBoundingClientRect();
      if (tableRect.top > 60 && tableRect.top < window.innerHeight) {
        bottomBound = Math.min(bottomBound, tableRect.top - 8);
      }
    }
    const wrapperRect = this.wrapperEl ? this.wrapperEl.getBoundingClientRect() : { top: 10 };
    let topPos = this.triggerEl.offsetTop;
    const h = this.popoverEl.offsetHeight;
    if (wrapperRect.top + topPos + h > bottomBound) {
      topPos = bottomBound - wrapperRect.top - h;
    }
    const minTopPos = 10 - wrapperRect.top;
    if (topPos < minTopPos) topPos = minTopPos;
    this.popoverEl.style.top = `${Math.round(topPos)}px`;
    this.isOpen = true;
  }

  close() {
    if (this.popoverEl) this.popoverEl.style.display = 'none';
    this.triggerEl?.setAttribute('aria-expanded', 'false');
    if (!this.hasOtherMenuOpen()) {
      this.wrapperEl?.classList.remove('cm-toolbar--menu-open');
    }
    this.isOpen = false;
  }

  /**
   * Indica se o evento de clique ocorreu fora do popover e do botão gatilho.
   * @param {Event} e
   * @returns {boolean}
   */
  isOutsideEvent(e) {
    if (!this.isOpen) return false;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    return Boolean(this.popoverEl && !path.includes(this.popoverEl) && this.triggerEl && !path.includes(this.triggerEl));
  }

  focusTrigger() {
    this.triggerEl?.focus?.();
  }
}
