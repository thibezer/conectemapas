/* ==========================================================================
   ConecteMapas - PreferencesModal Component (SRP Module)
   Modal simples de preferências do usuário e do mapa.
   Mudanças são aplicadas e salvas imediatamente.
   ========================================================================== */

import './PreferencesModal.css';

export class PreferencesModal {
  /**
   * @param {Object} options
   * @param {Function} options.getState () => { autoZoom, popupEnabled, labelsVisible, quality }
   * @param {Function} options.onAutoZoomChange (enabled: boolean) => void
   * @param {Function} options.onPopupChange (enabled: boolean) => void
   * @param {Function} options.onLabelsChange (visible: boolean) => void
   * @param {Function} options.onQualityChange (quality: 'alta'|'media'|'baixa') => void
   */
  constructor(options = {}) {
    this.getState = options.getState || (() => ({}));
    this.onAutoZoomChange = options.onAutoZoomChange || (() => {});
    this.onPopupChange = options.onPopupChange || (() => {});
    this.onLabelsChange = options.onLabelsChange || (() => {});
    this.onQualityChange = options.onQualityChange || (() => {});
    this.container = null;
  }

  render(container) {
    this.container = container;
    if (!container) return;

    container.innerHTML = `
      <ui-modal id="modal-preferences" titulo="Preferências">
        <div class="cm-pref-content">
          <div class="cm-pref-section">
            <span class="cm-pref-section-title">Mapa</span>

            <div class="cm-pref-row">
              <ui-checkbox id="pref-autozoom" label="Zoom automático"></ui-checkbox>
              <span class="cm-pref-hint">Enquadrar ao abrir, importar ou selecionar fora da tela.</span>
            </div>

            <div class="cm-pref-row">
              <ui-checkbox id="pref-popup" label="Balão ao clicar"></ui-checkbox>
              <span class="cm-pref-hint">Mostrar detalhes ao clicar em uma forma no mapa.</span>
            </div>

            <div class="cm-pref-row">
              <ui-checkbox id="pref-labels" label="Rótulos no mapa"></ui-checkbox>
              <span class="cm-pref-hint">Exibir os nomes das formas sobre o mapa.</span>
            </div>
          </div>

          <div class="cm-pref-section">
            <span class="cm-pref-section-title">Desempenho</span>

            <div class="cm-pref-row">
              <span class="cm-pref-label">Qualidade do mapa</span>
              <ui-segmented id="pref-quality" tamanho="sm" largura-total valor="alta">
                <span valor="alta">Alta</span>
                <span valor="media">Média</span>
                <span valor="baixa">Baixa</span>
              </ui-segmented>
            </div>
          </div>
        </div>

        <ui-botao-primario id="pref-close-btn" slot="rodape" inline>Concluir</ui-botao-primario>
      </ui-modal>
    `;

    this.bindEvents();
  }

  _syncCheckbox(id, value) {
    const el = this.container?.querySelector(id);
    if (!el) return;
    const checked = Boolean(value);
    el.marcado = checked;
    if (checked) el.setAttribute('marcado', '');
    else el.removeAttribute('marcado');
  }

  sync() {
    if (!this.container) return;
    const state = this.getState() || {};
    this._syncCheckbox('#pref-autozoom', state.autoZoom);
    this._syncCheckbox('#pref-popup', state.popupEnabled);
    this._syncCheckbox('#pref-labels', state.labelsVisible);

    const qualityEl = this.container.querySelector('#pref-quality');
    const q = state.quality || 'alta';
    if (qualityEl) {
      qualityEl.valor = q;
      qualityEl.setAttribute('valor', q);
    }
  }

  bindEvents() {
    if (!this.container) return;
    const readChecked = (e) => Boolean(e.detail?.marcado ?? e.target?.marcado ?? e.target?.checked);

    this.container.querySelector('#pref-autozoom')?.addEventListener('ui-change', (e) => {
      this.onAutoZoomChange(readChecked(e));
    });

    this.container.querySelector('#pref-popup')?.addEventListener('ui-change', (e) => {
      this.onPopupChange(readChecked(e));
    });

    this.container.querySelector('#pref-labels')?.addEventListener('ui-change', (e) => {
      this.onLabelsChange(readChecked(e));
    });

    this.container.querySelector('#pref-quality')?.addEventListener('ui-change', (e) => {
      const value = e.detail?.valor ?? e.target?.valor ?? e.target?.getAttribute?.('valor');
      if (value === 'alta' || value === 'media' || value === 'baixa') {
        this.onQualityChange(value);
      }
    });

    this.container.querySelector('#pref-close-btn')?.addEventListener('click', () => this.close());
  }

  open() {
    this.sync();
    const modal = document.getElementById('modal-preferences');
    if (!modal) return;
    if (typeof modal.abrir === 'function') modal.abrir();
    else modal.setAttribute('aberto', '');
  }

  close() {
    const modal = document.getElementById('modal-preferences');
    if (!modal) return;
    if (typeof modal.fechar === 'function') modal.fechar();
    else modal.removeAttribute('aberto');
  }
}
