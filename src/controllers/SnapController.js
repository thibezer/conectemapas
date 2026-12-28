/* ==========================================================================
   ConecteMapas - SnapController (SRP Module)
   Ponto único para alternar/definir o estado de snap magnético e atualizar
   barra de desenho, ribbon e notificação visual de forma consistente.
   ========================================================================== */

import { UIToast } from '@thibezer/ui-components-kit';

export class SnapController {
  /**
   * Exibe o aviso padrão de ativação/desativação do snap.
   * @param {boolean} enabled
   */
  static notify(enabled) {
    UIToast.notificar({
      tipo: 'info',
      titulo: enabled ? 'Ímã / Snap Ativado' : 'Ímã / Snap Desativado',
      mensagem: enabled
        ? 'Atração magnética a vértices ligada [S].'
        : 'Cursor livre de atração magnética [S].',
      duracao: 1500
    });
  }

  /**
   * Sincroniza o estado visual de snap na barra de desenho e na ribbon.
   * @param {Object} app
   * @param {boolean} enabled
   */
  static syncUI(app, enabled) {
    app?.drawingToolbar?.setSnappingEnabled?.(enabled);
    app?.syncRibbon?.();
  }

  /**
   * Define explicitamente o estado do snap no motor e sincroniza a interface.
   * @param {Object} app
   * @param {boolean} enabled
   * @param {{notify?: boolean}} [options]
   * @returns {boolean|null}
   */
  static setEnabled(app, enabled, { notify = true } = {}) {
    if (!app?.mapEngine) return null;
    const isEnabled = typeof app.mapEngine.setSnappingEnabled === 'function'
      ? app.mapEngine.setSnappingEnabled(Boolean(enabled))
      : Boolean(enabled);
    this.syncUI(app, isEnabled);
    if (notify) this.notify(isEnabled);
    return isEnabled;
  }

  /**
   * Alterna o estado do snap (ligado ↔ desligado) em um único ponto.
   * @param {Object} app
   * @param {{notify?: boolean}} [options]
   * @returns {boolean|null}
   */
  static toggle(app, { notify = true } = {}) {
    if (!app?.mapEngine) return null;
    const isEnabled = app.mapEngine.toggleSnapping();
    this.syncUI(app, isEnabled);
    if (notify) this.notify(isEnabled);
    return isEnabled;
  }
}
