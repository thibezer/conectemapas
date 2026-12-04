/* ==========================================================================
   ConecteMapas - OffsetModal
   Parametriza o offset paralelo (estilo CAD): distância, lado e camada de destino.
   A geometria é calculada pelo kit; aqui só a interface. Reaproveita o estilo do BufferModal.
   ========================================================================== */

import './BufferModal.css';
import { UIToast } from '@thibezer/ui-components-kit';

export class OffsetModal {
  /**
   * @param {Object} options
   * @param {Object} [options.app]
   * @param {Function} [options.getLayers]
   * @param {Function} [options.onApply] (targets, distance, side, targetLayerId) => void
   */
  constructor(options = {}) {
    this.app = options.app || null;
    this.getLayers = options.getLayers || (() => this.app?.layers || []);
    this.onApply = options.onApply || (() => {});
    this.targets = [];
    this.distance = 10;
    this.side = 'direita';
    this.container = null;
  }

  escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  render(container) {
    if (!container) return;
    this.container = container;
    container.innerHTML = `
      <ui-modal id="modal-offset" titulo="⇉ Offset Paralelo">
        <div class="cm-buffer-modal-content">
          <div class="cm-buffer-summary-card">
            <div class="cm-buffer-summary-text">
              <span class="cm-buffer-summary-title" id="offset-summary-title">1 feição selecionada</span>
              <span class="cm-buffer-summary-desc" id="offset-summary-desc">
                Linha: lado do sentido do traçado. Polígono: esquerda = para dentro, direita = para fora.
              </span>
            </div>
          </div>

          <div class="cm-buffer-radius-group">
            <ui-campo-texto id="offset-modal-distance" name="distance" label="Distância (em metros)"
              placeholder="10" type="number" step="any" min="0.01" value="10" obrigatorio></ui-campo-texto>
            <div class="cm-buffer-quick-chips" id="offset-side-chips">
              <span style="font-size: 11px; color: var(--cm-text-muted, #94a3b8); margin-right: 4px;">Lado:</span>
              <button type="button" class="cm-chip-btn" data-side="esquerda">Esquerda</button>
              <button type="button" class="cm-chip-btn active" data-side="direita">Direita</button>
            </div>
          </div>

          <div class="cm-buffer-layer-group">
            <ui-lista-flutuante id="offset-target-layer" name="targetLayer" label="Camada de Destino">
              <option value="__same__">◎ Mesma camada de cada objeto de origem</option>
            </ui-lista-flutuante>
          </div>
        </div>

        <div slot="rodape" style="display: flex; justify-content: flex-end; gap: 8px;">
          <ui-botao-primario inline variante="secundario" dismiss-modal style="height: 32px;">Cancelar</ui-botao-primario>
          <ui-botao-primario inline id="btn-confirm-offset" variante="primary" style="height: 32px;">Gerar Offset</ui-botao-primario>
        </div>
      </ui-modal>
    `;

    container.querySelector('#offset-side-chips')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.cm-chip-btn');
      if (btn) this._setSide(btn.dataset.side);
    });
    container.querySelector('#offset-modal-distance')?.addEventListener('input', (e) => {
      const v = parseFloat(String(e.target.value).trim().replace(',', '.'));
      if (Number.isFinite(v) && v > 0) this.distance = v;
    });
    container.querySelector('#btn-confirm-offset')?.addEventListener('click', () => this._handleConfirm());
  }

  _setSide(side) {
    if (side !== 'esquerda' && side !== 'direita') return;
    this.side = side;
    this.container?.querySelectorAll('#offset-side-chips .cm-chip-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.side === side);
    });
  }

  updateLayers(layers = null) {
    const select = document.getElementById('offset-target-layer');
    if (!select) return;
    const list = layers || this.getLayers();
    select.innerHTML = `<option value="__same__">◎ Mesma camada de cada objeto de origem</option>`
      + list.map(l => `<option value="${this.escapeHtml(l.id)}">📁 ${this.escapeHtml(l.name || 'Camada sem nome')}</option>`).join('');
  }

  /** @param {Object[]} rawTargets Linhas e polígonos editáveis */
  open(rawTargets = []) {
    this.targets = (Array.isArray(rawTargets) ? rawTargets : [rawTargets])
      .filter(f => f && f.locked !== true && (f.type === 'LineString' || f.type === 'Polygon'));
    if (this.targets.length === 0) {
      UIToast.notificar({ tipo: 'alerta', titulo: 'Offset', mensagem: 'Nenhuma linha ou polígono editável selecionado.', duracao: 3500 });
      return;
    }

    const title = document.getElementById('offset-summary-title');
    if (title) {
      title.textContent = this.targets.length === 1
        ? `1 objeto selecionado: "${this.targets[0].name || 'Feição'}"`
        : `${this.targets.length} objetos selecionados`;
    }
    const input = document.getElementById('offset-modal-distance');
    if (input) input.value = String(this.distance);
    this.updateLayers();

    const modal = document.getElementById('modal-offset');
    if (modal && typeof modal.abrir === 'function') {
      modal.abrir();
      setTimeout(() => {
        const inner = input?.shadowRoot?.querySelector('input') || input;
        inner?.focus?.();
        inner?.select?.();
      }, 50);
    }
  }

  _handleConfirm() {
    const input = document.getElementById('offset-modal-distance');
    const distance = parseFloat(String(input?.value ?? '').trim().replace(',', '.'));
    if (!Number.isFinite(distance) || distance <= 0) {
      UIToast.notificar({ tipo: 'alerta', titulo: 'Distância Inválida', mensagem: 'Informe uma distância positiva em metros.', duracao: 3500 });
      return;
    }
    this.distance = distance;
    const layerId = document.getElementById('offset-target-layer')?.value || '__same__';
    const modal = document.getElementById('modal-offset');
    if (modal && typeof modal.fechar === 'function') modal.fechar();
    this.onApply(this.targets, distance, this.side, layerId);
  }
}
