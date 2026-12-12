/* ==========================================================================
   ConecteMapas - FeatureInspectorEvents
   Responsabilidade Única: Vinculação de eventos e barramento reativo da Paleta
   de Propriedades (<ui-tabela-propriedades>) e controles do Inspetor de Feições.

   Toda alteração passa por panel.commitFeatureEdit(): o rascunho parte da versão
   mais recente da feição no app, nunca da cópia exibida (evita desfazer edições
   de colaboradores recebidas enquanto o painel estava aberto).
   ========================================================================== */

import { FeaturePropertiesAdapter } from './FeaturePropertiesAdapter.js';
import { readGroup } from '../../services/UrbanGenerator.js';
import { CREATION_PROP_PREFIX } from '../../services/UrbanCreationParams.js';

// O seletor de cor nativo dispara 'input' a cada movimento: só grava após uma pausa
const COLOR_COMMIT_DELAY_MS = 300;
const COLOR_PROPS = new Set(['fillColor', 'strokeColor', 'pointColor', 'textColor']);

// Flutuar e recolher em coluna são do próprio kit e competem com a janela flutuante do
// inspetor (que já desacopla tudo); os botões não têm `part`, então o estilo vai no shadow root
const TABLE_HIDDEN_CONTROLS_CSS = '#btn-flutuante, #btn-colapsar-horizontal { display: none !important; }';

export class FeatureInspectorEvents {
  /**
   * @param {Object} panel LayerPanel
   * @param {ParentNode} root contêiner do inspetor (barra lateral ou janela flutuante)
   */
  static bind(panel, root = document) {
    if (!root) return;
    const multi = panel.getMultiSelectedFeatures();
    let targetFeat = panel.selectedFeature;
    if (multi.length > 1) {
      const firstGroup = readGroup(multi[0])?.groupId;
      if (firstGroup && multi.every(f => readGroup(f)?.groupId === firstGroup)) {
        targetFeat = multi.find(f => readGroup(f)?.papel === 'mestre') || multi[0];
      } else {
        if (new Set(multi.map(f => f.type)).size === 1) this.bindMulti(panel, root, multi);
        return;
      }
    }
    if (!targetFeat) {
      this.bindUrbanDefaults(panel, root);
      return;
    }
    const q = (sel) => root.querySelector(sel);
    const featId = targetFeat.id;

    // 1. Paleta <ui-tabela-propriedades>
    const tabelaProps = q('[data-insp="properties"]');
    if (tabelaProps) {
      const { tipos, categorias } = FeaturePropertiesAdapter.gerarConfiguracao(panel, targetFeat);
      tabelaProps.tipos = tipos;
      tabelaProps.categorias = categorias;
      this.hideTableControls(tabelaProps);

      const colorTimers = new Map();
      tabelaProps.addEventListener('ui-propriedade-alterada', (e) => {
        const { id, valor } = e.detail || {};
        if (!id) return;
        if (COLOR_PROPS.has(id)) {
          // Pré-visualização instantânea no mapa sem gravar; grava ao parar de arrastar
          FeaturePropertiesAdapter.previewAlteracao(panel, featId, id, valor);
          clearTimeout(colorTimers.get(id));
          colorTimers.set(id, setTimeout(() => {
            colorTimers.delete(id);
            FeaturePropertiesAdapter.aplicarAlteracao(panel, featId, id, valor);
          }, COLOR_COMMIT_DELAY_MS));
          return;
        }
        FeaturePropertiesAdapter.aplicarAlteracao(panel, featId, id, valor);
      });

      // Botões de ação da tabela (o kit emite 'ui-acao-clique')
      tabelaProps.addEventListener('ui-acao-clique', (e) => {
        const { id } = e.detail || {};
        if (id) FeaturePropertiesAdapter.executarAcao(panel, featId, id);
      });

      // Lembra categorias abertas/fechadas: a tabela é recriada a cada gravação
      tabelaProps.addEventListener('ui-categoria-toggle', (e) => {
        const { id, aberto } = e.detail || {};
        if (!id) return;
        panel._inspectorCategoryOpen = { ...(panel._inspectorCategoryOpen || {}), [id]: !!aberto };
      });
    }

    // 2. Toolbar Rápida do Topo
    q('[data-insp="toggle-lock"]')?.addEventListener('click', () => {
      const saved = panel.commitFeatureEdit(featId, (draft) => { draft.locked = !draft.locked; });
      if (!saved) return;
    });

    // Nome editável no topo: grava ao sair do campo ou com Enter; Esc desfaz
    const nameInput = q('[data-insp="name"]');
    if (nameInput) {
      const original = targetFeat.name || '';
      nameInput.addEventListener('change', () => {
        const value = String(nameInput.value ?? '').trim();
        if (value === original) return;
        if (!value) nameInput.value = original;
        FeaturePropertiesAdapter.aplicarAlteracao(panel, featId, 'name', value);
      });
      nameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); nameInput.value = original; nameInput.blur(); }
      });
    }

    q('[data-insp="toggle-float"]')?.addEventListener('click', () => panel.toggleFloatingWindow());
    q('[data-insp="fit"]')?.addEventListener('click', () => panel.onFitFeature(featId));
    q('[data-insp="delete"]')?.addEventListener('click', () => FeaturePropertiesAdapter.confirmDelete(panel, featId));
  }

  /**
   * Várias feições do mesmo tipo: cada alteração vale para todas (um passo de histórico).
   * @param {Object} panel LayerPanel
   * @param {ParentNode} root contêiner do inspetor
   * @param {Object[]} feats feições selecionadas
   */
  static bindMulti(panel, root, feats) {
    const q = (sel) => root.querySelector(sel);
    const ids = feats.map(f => f.id);

    const tabelaProps = q('[data-insp="properties"]');
    if (tabelaProps) {
      const { tipos, categorias } = FeaturePropertiesAdapter.gerarConfiguracaoMulti(panel, feats);
      tabelaProps.tipos = tipos;
      tabelaProps.categorias = categorias;
      this.hideTableControls(tabelaProps);

      let colorTimer = null;
      tabelaProps.addEventListener('ui-propriedade-alterada', (e) => {
        const { id, valor } = e.detail || {};
        if (!id) return;
        if (COLOR_PROPS.has(id)) {
          FeaturePropertiesAdapter.previewAlteracaoMulti(panel, ids, id, valor);
          clearTimeout(colorTimer);
          colorTimer = setTimeout(() => FeaturePropertiesAdapter.aplicarAlteracaoMulti(panel, ids, id, valor), COLOR_COMMIT_DELAY_MS);
          return;
        }
        FeaturePropertiesAdapter.aplicarAlteracaoMulti(panel, ids, id, valor);
      });

      tabelaProps.addEventListener('ui-acao-clique', (e) => {
        const { id } = e.detail || {};
        if (id) FeaturePropertiesAdapter.executarAcaoMulti(panel, ids, id);
      });

      tabelaProps.addEventListener('ui-categoria-toggle', (e) => {
        const { id, aberto } = e.detail || {};
        if (!id) return;
        panel._inspectorCategoryOpen = { ...(panel._inspectorCategoryOpen || {}), [id]: !!aberto };
      });
    }

    const actions = panel.app?.batchActions;
    q('[data-insp="toggle-lock"]')?.addEventListener('click', () => {
      const latest = panel.getLatestFeatures(ids);
      const allLocked = latest.length === ids.length && latest.every(f => f.locked === true);
      actions?.setLocked(ids, !allLocked);
      panel.refreshInspector();
    });
    q('[data-insp="toggle-float"]')?.addEventListener('click', () => panel.toggleFloatingWindow());
    q('[data-insp="fit"]')?.addEventListener('click', () => actions?.zoom(ids));
    q('[data-insp="delete"]')?.addEventListener('click', () => {
      if (confirm(`Deseja realmente excluir as ${ids.length} feições selecionadas?`)) panel.onBulkDelete(ids);
    });
  }

  /** Sem seleção: padrões de criação dos elementos urbanos (UrbanCreationParams). */
  static bindUrbanDefaults(panel, root) {
    const urban = panel.app?.urbanInspector;
    const tabela = root.querySelector('[data-insp="urban-defaults"]');
    if (!urban || !tabela) return;
    tabela.tipos = [];
    tabela.categorias = this.applyOpenState(panel, urban.creationCategories());
    this.hideTableControls(tabela);
    tabela.addEventListener('ui-propriedade-alterada', (e) => {
      const { id, valor } = e.detail || {};
      if (!id || !id.startsWith(CREATION_PROP_PREFIX)) return;
      const redraw = urban.editCreation(id.slice(CREATION_PROP_PREFIX.length), valor);
      if (redraw) panel.refreshInspector();
    });
    tabela.addEventListener('ui-categoria-toggle', (e) => {
      const { id, aberto } = e.detail || {};
      if (id) panel._inspectorCategoryOpen = { ...(panel._inspectorCategoryOpen || {}), [id]: !!aberto };
    });
  }

  static applyOpenState(panel, categorias) {
    return FeaturePropertiesAdapter.applyCategoryOpenState(panel, categorias);
  }

  static hideTableControls(tabelaProps) {
    const shadow = tabelaProps.shadowRoot;
    if (shadow && !shadow.querySelector('style[data-cm-inspector]')) {
      const style = document.createElement('style');
      style.setAttribute('data-cm-inspector', '');
      style.textContent = TABLE_HIDDEN_CONTROLS_CSS;
      shadow.appendChild(style);
    }
  }
}
