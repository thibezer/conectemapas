/* ==========================================================================
   ConecteMapas - PrintAtlasPanel
   Responsabilidade Única: aba Atlas no painel lateral usando
   <ui-tabela-propriedades> do kit e chips copiáveis de expressões dinâmicas.
   Não importa CSS diretamente para permanecer testável no Node.
   ========================================================================== */

import { PrintItemsManager } from './PrintItemsManager.js';
import { PrintAtlasConfig } from './PrintAtlasConfig.js';
import { PrintAtlasCoverage } from './PrintAtlasCoverage.js';
import { PrintAtlasFraming } from './PrintAtlasFraming.js';
import { EXPRESSION_CATALOG } from './PrintAtlasExpressions.js';
import { copyToClipboardWithToast } from '../../utils/toastHelpers.js';

export class PrintAtlasPanel {
  static PANEL_ID = 'print-atlas-props-panel';

  /**
   * Constrói as categorias no contrato de `<ui-tabela-propriedades>`.
   * Função pura, 100% testável em Node.
   */
  static buildCategories(composer) {
    const atlas = composer.atlas;
    const cfg = PrintAtlasConfig.normalize(atlas?.config || {
      layerId: atlas?.layerId || '',
      marginPct: atlas?.marginPct ?? 15,
      mapItemId: atlas?.mapItemId || ''
    });
    const isEnabled = Boolean(atlas?.enabled);
    const isExporting = Boolean(atlas?.isExporting);
    const readOnly = Boolean(composer.readOnly);
    const layers = composer.layers || [];
    const features = composer.features || [];
    const maps = (composer.items || []).filter((i) => i.type === 'map');
    const coverageCount = atlas?.getCoverageFeatures?.()?.length || 0;
    const targetMap = PrintAtlasFraming.resolveTargetMapItem(composer.items, cfg.mapItemId);

    const layerOptions = [
      { id: '', rotulo: '(Selecione uma camada)' },
      ...layers.map((l) => {
        const cnt = PrintAtlasCoverage.selectFeatures(features, {
          ...cfg,
          layerId: l.id,
          filterText: ''
        }).length;
        return { id: l.id, rotulo: `${l.name || l.id} (${cnt})` };
      })
    ];

    const mapOptions = maps.length > 1
      ? maps.map((m) => ({ id: m.id, rotulo: m.name || 'Mapa' }))
      : [{ id: targetMap?.id || '', rotulo: targetMap?.name || 'Automático (1º mapa)' }];

    const propFields = PrintAtlasCoverage.availableSortFields(features, cfg.layerId);
    const sortOptions = [
      { id: 'name', rotulo: 'Nome (natural)' },
      { id: 'natural_order', rotulo: 'Ordem original' },
      { id: 'area_desc', rotulo: 'Área (maior → menor)' },
      { id: 'area_asc', rotulo: 'Área (menor → maior)' },
      ...propFields.map((k) => ({ id: `prop:${k}`, rotulo: `Atributo: ${k}` }))
    ];
    if (cfg.sortField && !sortOptions.some((o) => o.id === cfg.sortField)) {
      sortOptions.push({ id: cfg.sortField, rotulo: cfg.sortField });
    }

    const framingProps = [
      {
        id: 'atlas_scale_mode',
        rotulo: 'Escala',
        tipo: 'selecao',
        valor: cfg.scaleMode,
        somenteLeitura: readOnly,
        opcoes: [
          { id: 'auto', rotulo: 'Ajuste automático' },
          { id: 'rounded', rotulo: 'Escala técnica arredondada' },
          { id: 'fixed', rotulo: 'Escala fixa' }
        ]
      }
    ];
    if (cfg.scaleMode === 'fixed') {
      framingProps.push({
        id: 'atlas_fixed_scale',
        rotulo: 'Escala fixa (1:)',
        tipo: 'numero',
        valor: cfg.fixedScale,
        min: 50,
        max: 10000000,
        passo: 100,
        casasDecimais: 0,
        somenteLeitura: readOnly,
        dica: 'Mantém a mesma escala em todas as páginas do Atlas'
      });
    } else {
      framingProps.push({
        id: 'atlas_margin',
        rotulo: 'Margem de respiro',
        tipo: 'numero',
        valor: cfg.marginPct,
        unidade: '%',
        min: 0,
        max: 100,
        passo: 1,
        casasDecimais: 0,
        somenteLeitura: readOnly,
        dica: 'Espaço extra ao redor da feição (0% = rente ao limite)'
      });
    }

    const coverageProps = [
      {
        id: 'atlas_sort_field',
        rotulo: 'Ordenar por',
        tipo: 'selecao',
        valor: cfg.sortField,
        somenteLeitura: readOnly,
        opcoes: sortOptions
      }
    ];
    if (cfg.sortField !== 'area_desc' && cfg.sortField !== 'area_asc') {
      coverageProps.push({
        id: 'atlas_sort_dir',
        rotulo: 'Direção',
        tipo: 'selecao',
        valor: cfg.sortDir,
        somenteLeitura: readOnly,
        opcoes: [
          { id: 'asc', rotulo: 'Crescente' },
          { id: 'desc', rotulo: 'Decrescente' }
        ]
      });
    }
    coverageProps.push(
      {
        id: 'atlas_filter',
        rotulo: 'Filtrar feições',
        tipo: 'texto',
        valor: cfg.filterText,
        somenteLeitura: readOnly,
        dica: 'Busca por nome, id ou atributo (ignora acentos)'
      },
      {
        id: 'atlas_include_hidden',
        rotulo: 'Incluir ocultas',
        tipo: 'booleano',
        valor: cfg.includeHidden,
        somenteLeitura: readOnly
      },
      {
        id: 'atlas_highlight',
        rotulo: 'Destaque',
        tipo: 'selecao',
        valor: cfg.highlightMode,
        somenteLeitura: readOnly,
        opcoes: [
          { id: 'none', rotulo: 'Nenhum' },
          { id: 'dim_others', rotulo: 'Suavizar entorno (meio-tom)' },
          { id: 'highlight_active', rotulo: 'Destacar ativa + suavizar' },
          { id: 'isolate_active', rotulo: 'Isolar feição ativa' }
        ]
      }
    );

    const exportActionLabel = isExporting
      ? 'Cancelar exportação'
      : `Exportar Caderno PDF (${coverageCount})`;

    return [
      {
        id: 'atlas_geral',
        titulo: 'Atlas de Pranchas',
        aberto: true,
        propriedades: [
          { id: 'atlas_enabled', rotulo: 'Ativar Atlas', tipo: 'booleano', valor: isEnabled, somenteLeitura: readOnly },
          { id: 'atlas_layer', rotulo: 'Camada', tipo: 'selecao', valor: cfg.layerId, opcoes: layerOptions, somenteLeitura: readOnly },
          { id: 'atlas_map', rotulo: 'Mapa alvo', tipo: 'selecao', valor: targetMap?.id || cfg.mapItemId || '', opcoes: mapOptions, somenteLeitura: readOnly || maps.length <= 1 },
          { id: 'atlas_count', rotulo: 'Pranchas', tipo: 'readonly', valor: `${coverageCount} feição(ões)` }
        ]
      },
      {
        id: 'atlas_framing',
        titulo: 'Enquadramento e Escala',
        aberto: true,
        propriedades: framingProps
      },
      {
        id: 'atlas_coverage',
        titulo: 'Ordem, Filtro e Destaque',
        aberto: true,
        propriedades: coverageProps
      },
      {
        id: 'atlas_export',
        titulo: 'Caderno em Lote',
        aberto: true,
        propriedades: [
          {
            id: 'atlas_page_pattern',
            rotulo: 'Nome do arquivo',
            tipo: 'texto',
            valor: cfg.pagePattern,
            somenteLeitura: readOnly,
            dica: 'Opcional. Aceita expressões como atlas_[% project.name %]'
          },
          {
            id: 'atlas_export_pdf',
            rotulo: 'Caderno PDF',
            tipo: 'acao',
            valor: null,
            rotuloAcao: exportActionLabel,
            somenteLeitura: !isExporting && coverageCount === 0
          }
        ]
      }
    ];
  }

  /**
   * Renderiza a aba Atlas (componente do kit + chips copiáveis de expressões).
   */
  static render(composer, openAttr = () => 'open') {
    const esc = PrintItemsManager.escapeHtml;
    const helpExpanded = Boolean(composer.helpOpen?.['atlas-help']);

    return `
      <details class="cm-inspector-accordion" data-section="atlas" ${openAttr('atlas')}>
        <summary class="cm-pp-summary">Gerador de Atlas</summary>
        <ui-tabela-propriedades
          id="${this.PANEL_ID}"
          class="cm-pp-kit-panel cm-pp-kit-panel--inline"
          titulo="Atlas"
          densidade="compacta"
          modo-aplicar="imediato"
          largura-rotulo="46"
          storage-key="cm_print_atlas_props"
        ></ui-tabela-propriedades>

        <div class="cm-pp-atlas-expr-section">
          <div class="cm-pp-field-row">
            <span class="cm-param-label">Expressões dinâmicas nos textos</span>
            <button type="button" class="cm-pp-help-btn" data-pp-help="atlas-help" aria-expanded="${helpExpanded ? 'true' : 'false'}" aria-controls="pp-atlas-help" title="Mostrar ou ocultar expressões" aria-label="Mostrar ou ocultar expressões">?</button>
          </div>
          <div class="cm-pp-help-box cm-pp-atlas-help" id="pp-atlas-help" ${helpExpanded ? '' : 'hidden'}>
            <div class="cm-pp-atlas-help-title">Clique para copiar uma expressão:</div>
            <div class="cm-atlas-expr-chips">
              ${EXPRESSION_CATALOG.map((item) => `
                <button type="button" class="cm-atlas-expr-chip" data-atlas-copy-expr="${esc(item.token)}" title="${esc(item.label)} — clique para copiar">
                  <code>${esc(item.token)}</code>
                </button>
              `).join('')}
            </div>
          </div>
        </div>
      </details>
    `;
  }

  /**
   * Atualiza os dados do painel sem recriar a estrutura quando possível
   * (preserva foco durante digitação no filtro, margem e escala).
   */
  static sync(panelEl, composer) {
    if (!panelEl) return;
    const cats = this.buildCategories(composer);
    const sig = JSON.stringify(
      cats.map((c) => [
        c.id,
        c.titulo,
        c.propriedades.map((p) => [
          p.id,
          p.tipo,
          p.rotulo,
          p.rotuloAcao,
          p.min,
          p.max,
          p.somenteLeitura,
          p.opcoes && p.opcoes.map((o) => [o.id, o.rotulo])
        ])
      ])
    );
    if (panelEl._atlasSig === sig) {
      const values = {};
      cats.forEach((c) => c.propriedades.forEach((p) => { values[p.id] = p.valor; }));
      panelEl.valores = values;
      return;
    }
    panelEl._atlasSig = sig;
    panelEl.categorias = cats;
  }

  /**
   * Liga os eventos do painel do Atlas (uma única vez por elemento DOM).
   */
  static bind(composer) {
    const panel = document.getElementById(this.PANEL_ID);
    if (panel) {
      this.sync(panel, composer);
      if (!panel.dataset.bound) {
        panel.dataset.bound = '1';

        panel.addEventListener('keydown', (e) => {
          if (!(e.ctrlKey || e.metaKey)) e.stopPropagation();
        });

        panel.addEventListener('ui-propriedade-alterada', (e) => {
          const { id, valor } = e.detail || {};
          const atlas = composer.atlas;
          if (!atlas) return;
          switch (id) {
            case 'atlas_enabled':
              atlas.setEnabled(Boolean(valor));
              break;
            case 'atlas_layer':
              atlas.setLayerId(String(valor || ''));
              break;
            case 'atlas_map':
              atlas.setConfig({ mapItemId: String(valor || '') });
              break;
            case 'atlas_scale_mode':
              atlas.setConfig({ scaleMode: String(valor || 'auto') });
              break;
            case 'atlas_margin':
              atlas.setMarginPct(valor);
              break;
            case 'atlas_fixed_scale':
              atlas.setConfig({ fixedScale: valor });
              break;
            case 'atlas_sort_field':
              atlas.setConfig({ sortField: String(valor || 'name') }, { resetIndex: true });
              break;
            case 'atlas_sort_dir':
              atlas.setConfig({ sortDir: String(valor || 'asc') }, { resetIndex: true });
              break;
            case 'atlas_filter':
              atlas.setConfig({ filterText: String(valor ?? '') }, { resetIndex: true });
              break;
            case 'atlas_include_hidden':
              atlas.setConfig({ includeHidden: Boolean(valor) }, { resetIndex: true });
              break;
            case 'atlas_highlight':
              atlas.setConfig({ highlightMode: String(valor || 'none') });
              break;
            case 'atlas_page_pattern':
              atlas.setConfig({ pagePattern: String(valor ?? '') });
              break;
          }
          this.sync(panel, composer);
        });

        panel.addEventListener('ui-acao-clique', (e) => {
          if (e.detail?.id !== 'atlas_export_pdf') return;
          const atlas = composer.atlas;
          if (!atlas) return;
          if (atlas.isExporting) atlas.cancelExport();
          else atlas.exportAtlasPDF(composer.exportDpi || 300);
        });
      }
    }

    document.querySelectorAll('#cm-print-props-panel-mount [data-atlas-copy-expr]').forEach((btn) => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', () => {
        const expr = btn.getAttribute('data-atlas-copy-expr');
        if (expr) copyToClipboardWithToast(expr, 'Expressão copiada');
      });
    });
  }
}
