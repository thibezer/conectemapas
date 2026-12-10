/* ==========================================================================
   ConecteMapas - PrintVisibilityDialog
   Responsabilidade Única: janela Visibilidade/Gráficos (atalho V V, como no Revit) do
   mapa selecionado na prancha. Cada aba edita uma parte da vista (PrintViewEdits) via
   composer.updateMapView, que grava o histórico e redesenha mapa e legenda.
   A marcação é gerada por funções estáticas, testáveis no Node.
   ========================================================================== */

import { UIToast, confirmarAcao, solicitarTexto } from '@thibezer/ui-components-kit';
import { PrintItemsManager } from './PrintItemsManager.js';
import { PrintViewResolver, PEN_WIDTHS_MM, LINE_PATTERNS, FILL_PATTERNS, TEMPLATE_SECTIONS, DEFAULT_LABEL, BLEND_MODES, LINE_DECORS, POINT_ICONS, HATCH_SPACING_MM, HATCH_WIDTH_MM } from './PrintViewResolver.js';
import { PrintFonts } from './PrintFonts.js';
import { PrintViewTemplates, BUILTIN_TEMPLATES } from './PrintViewTemplates.js';
import { BasemapCatalog } from '../../services/BasemapCatalog.js';
import { PrintCategoryFilters, CATEGORY_PALETTES } from './PrintCategoryFilters.js';
import { PrintViewEdits } from './PrintViewEdits.js';
import { FeatureQuery } from '../../services/FeatureQuery.js';
import { QueryBuilder } from '../AdvancedSearch/QueryBuilder.js';

const esc = (s) => PrintItemsManager.escapeHtml(s);
const isDeleted = (f) => Boolean(f?.is_deleted || f?._deleted || f?.deleted_at);
const fmtMm = (v) => String(Math.round(v * 100) / 100).replace('.', ',');

/** Feições com ajuste listadas por vez (a 1ª edição de um espelho do projeto pode criar centenas) */
const ELEMENTS_PAGE = 50;

export const VV_TABS = [
  { id: 'layers', label: 'Camadas' },
  { id: 'labels', label: 'Rótulos' },
  { id: 'filters', label: 'Filtros' },
  { id: 'elements', label: 'Feições' }
];

export class PrintVisibilityDialog {
  constructor(composer) {
    this.composer = composer;
    this.state = { itemId: null, tab: 'layers', query: '', filterDraft: null, editTemplateId: null, elQuery: '', pickedId: null };
    this.root = null;
    // Critérios do filtro em edição (mesmo construtor da Busca Avançada)
    this.builder = new QueryBuilder({
      getQuery: () => this.state.filterDraft?.query,
      onChange: (structural) => (structural ? this.refresh() : this.updateDraftCount())
    });
  }

  isOpen() {
    return Boolean(this.root?.aberto);
  }

  /** Abre para o mapa indicado, o selecionado ou o primeiro mapa da prancha */
  open(itemId = null) {
    const maps = PrintVisibilityDialog.mapItems(this.composer.items);
    if (!maps.length) return false;
    const selected = this.composer.items.find(i => i.id === (itemId || this.composer.selectedItemId));
    this.state.itemId = (selected && selected.type === 'map' ? selected : maps[0]).id;
    this.state.editTemplateId = null;
    if (!this.root) this.mount();
    this.root.aberto = true;
    this.refresh();
    return true;
  }

  /** Foco dentro da janela (ela não bloqueia a prancha: só então as teclas são dela) */
  hasFocus() {
    return this.isOpen() && this.root.contains(document.activeElement);
  }

  /** Seleção na prancha mudou: a janela segue o mapa selecionado (sem sair da edição de modelo) */
  followSelection() {
    if (!this.isOpen() || this.state.editTemplateId) return;
    const sel = this.composer.items.find(i => i.id === this.composer.selectedItemId);
    if (!sel || sel.type !== 'map' || sel.id === this.state.itemId) return;
    this.state.itemId = sel.id;
    this.refresh();
  }

  /** A prancha ativa mudou: reaponta a janela (se aberta) para um mapa da nova prancha */
  syncToSheet({ keepItem = false } = {}) {
    if (!this.isOpen()) return;
    const maps = PrintVisibilityDialog.mapItems(this.composer.items);
    if (!maps.length) { this.close(); return; }
    const selected = this.composer.items.find(i => i.id === this.composer.selectedItemId && i.type === 'map');
    if (keepItem && maps.some(m => m.id === this.state.itemId)) { this.refresh(); return; }
    this.state.itemId = (selected || maps[0]).id;
    this.state.editTemplateId = null;
    this.state.filterDraft = null;
    this.state.pickedId = null;
    this.refresh();
  }

  close() {
    if (this._liveRaf) { cancelAnimationFrame(this._liveRaf); this._liveRaf = null; this.flushLive(); }
    if (this.root) this.root.aberto = false;
  }

  mount() {
    const host = document.getElementById('cm-print-composer-modal') || document.body;
    // Moldura do kit: foco, Esc, ✕, fundo, inert e pilha de modais vêm do <ui-modal>
    this.root = document.createElement('ui-modal');
    this.root.className = 'cm-vv-modal';
    this.root.setAttribute('titulo', 'Visibilidade/Gráficos');
    // Janela que convive com a prancha (kit ≥ nao-modal): sem fundo, sem trava de foco, arrastável
    this.root.setAttribute('nao-modal', '');
    host.appendChild(this.root);
    this.bind();
  }

  /** Reconstrói a janela (troca de aba ou de mapa, desfazer/refazer) */
  refresh() {
    if (!this.isOpen()) return;
    const item = this.currentItem();
    if (!item) { this.close(); return; }
    const scroller = this.root.querySelector('.cm-vv-body');
    const prevScroll = scroller?.scrollTop || 0;
    const focusKey = PrintVisibilityDialog.focusKey(this.root);
    this.root.innerHTML = PrintVisibilityDialog.render(this.composer, item, this.state);
    const body = this.root.querySelector('.cm-vv-body');
    if (body) body.scrollTop = prevScroll;
    this.applySearch();
    this.restoreFocus(focusKey);
  }

  /** Seletor que reencontra o controle focado depois de reconstruir a janela (null = foco fora dela) */
  static focusKey(root) {
    const el = root.querySelector(':focus');
    if (!el) return null;
    const attr = (name) => (el.hasAttribute(name) ? `[${name}${el.getAttribute(name) ? `="${CSS.escape(el.getAttribute(name))}"` : ''}]` : '');
    const direct = ['data-vv-tab', 'data-vv-action', 'data-vv-el-action', 'data-vv-search', 'data-vv-el-search', 'data-vv-add-filter', 'data-vv-tpl-pick', 'data-vv-map']
      .map(attr).find(Boolean);
    if (direct) {
      const extra = el.dataset.filterId ? `[data-filter-id="${CSS.escape(el.dataset.filterId)}"]` : '';
      return direct + extra;
    }
    const row = el.closest('[data-row-kind]');
    if (!row) return null;
    const rowSel = `[data-row-kind="${row.dataset.rowKind}"][data-row-id="${CSS.escape(row.dataset.rowId)}"]`;
    const own = ['data-vv-move', 'data-vv-remove-filter', 'data-vv-reset', 'data-gfx'].map(attr).find(Boolean);
    return own ? `${rowSel} ${own}` : null;
  }

  restoreFocus(key) {
    if (!key) return;
    const target = this.root.querySelector(key);
    // Botão que ficou desabilitado (ex.: ↑ no topo) não recebe foco: cai no grupo mais próximo
    if (target && !target.disabled) target.focus({ preventScroll: true });
    else this.root.querySelector('.cm-vv-tab.is-active')?.focus({ preventScroll: true });
  }

  currentItem() {
    return this.composer.items.find(i => i.id === this.state.itemId && i.type === 'map') || null;
  }

  // ------------------------------------------------------------------ marcação
  static mapItems(items = []) {
    return items.filter(i => i.type === 'map');
  }

  static render(composer, item, state) {
    const library = composer.library;
    let tpl = state.editTemplateId ? PrintViewTemplates.find(library, state.editTemplateId) : null;
    if (state.editTemplateId && !tpl) state.editTemplateId = null;
    const tplMode = Boolean(tpl);
    const view = tplMode ? this.templateView(tpl) : PrintViewResolver.effectiveView(item, library);
    const maps = this.mapItems(composer.items);
    const readOnly = composer.readOnly === true;
    const baseLocked = tplMode ? (readOnly || tpl.builtin === true) : (item.locked === true || readOnly);
    const tabs = tplMode ? VV_TABS.filter(t => t.id !== 'elements') : VV_TABS;
    const tab = tabs.some(t => t.id === state.tab) ? state.tab : 'layers';
    const section = { layers: 'layers', labels: 'labels', filters: 'filters' }[tab];
    const tplLock = !tplMode && section && PrintViewResolver.isLockedByTemplate(item, library, section);
    const locked = baseLocked || tplLock;
    const notIncluded = tplMode && section && !(tpl.include || {})[section];
    const body = this.renderTab(tab, composer, item, view, locked, state);
    return `
      <div class="cm-vv-dialog">
        <div class="cm-vv-header">
          <div class="cm-vv-title">
            ${tplMode ? `<span class="cm-vv-map-name">Modelo: ${esc(tpl.name)}</span>` : maps.length > 1 ? `
              <ui-select inline tamanho="sm" class="cm-native-select cm-vv-map-select" data-vv-map aria-label="Mapa">
                ${maps.map(m => `<option value="${esc(m.id)}" ${m.id === item.id ? 'selected' : ''}>${esc(m.name || 'Mapa')}</option>`).join('')}
              </ui-select>
            ` : `<span class="cm-vv-map-name">${esc(item.name || 'Mapa')}</span>`}
          </div>
        </div>
        ${tplMode ? this.templateEditBar(composer, tpl, readOnly) : this.templateBar(composer, item, view, item.locked === true || readOnly)}
        <div class="cm-vv-tabs" role="tablist" aria-label="Seções da vista">
          ${tabs.map(t => `<button type="button" role="tab" id="cm-vv-tab-${t.id}" class="cm-vv-tab ${t.id === tab ? 'is-active' : ''}" aria-selected="${t.id === tab}" aria-controls="cm-vv-panel" tabindex="${t.id === tab ? 0 : -1}" data-vv-tab="${t.id}">${t.label}</button>`).join('')}
        </div>
        ${readOnly ? '<div class="cm-vv-note">🔒 Prancha só para visualização: outro operador está editando.</div>'
          : (!tplMode && item.locked) ? '<div class="cm-vv-note">🔒 Mapa bloqueado: desbloqueie na lista de elementos para mudar a vista.</div>'
            : (tplMode && tpl.builtin) ? '<div class="cm-vv-note cm-vv-note--info">Modelo pronto: não pode ser alterado. Use "Duplicar para editar".</div>' : ''}
        ${notIncluded ? `<div class="cm-vv-note cm-vv-note--info">O modelo não controla esta seção: marque "${esc((TEMPLATE_SECTIONS[section] || section).split(' (')[0])}" em "Controla" para as mudanças valerem nos mapas.</div>` : ''}
        ${tplLock && !baseLocked ? `
          <div class="cm-vv-note cm-vv-note--info">
            Esta aba é controlada pelo modelo "${esc(view.template.name)}".
            <span class="cm-vv-note-actions">
              ${view.template.builtin
                ? '<button type="button" class="cm-vv-btn" data-vv-action="tpl-dup-edit">Duplicar e editar</button>'
                : '<button type="button" class="cm-vv-btn" data-vv-action="tpl-edit">Editar modelo</button>'}
              <button type="button" class="cm-vv-btn" data-vv-action="tpl-detach">Desvincular</button>
            </span>
          </div>` : ''}
        ${!tplMode && view.followProject ? '<div class="cm-vv-note cm-vv-note--info">Este mapa ainda espelha o mapa principal. A primeira alteração aqui o torna independente.</div>' : ''}
        <div class="cm-vv-body" id="cm-vv-panel" role="tabpanel" aria-labelledby="cm-vv-tab-${tab}">${body}</div>
        <div class="cm-vv-footer">
          <span class="cm-vv-hint">${tplMode ? 'As mudanças valem para todos os mapas vinculados a este modelo.' : 'As mudanças valem só para este mapa. Ctrl+Z desfaz (filtros e modelos da biblioteca não entram no histórico).'}</span>
          <button type="button" class="cm-vv-btn cm-vv-btn--primary" data-vv-close>Concluir</button>
        </div>
      </div>
    `;
  }

  /** Vista "solta" de um modelo, no mesmo formato da vista efetiva de um mapa */
  static templateView(tpl) {
    const v = tpl.view || {};
    return {
      template: tpl,
      followProject: false,
      basemap: v.basemap,
      layers: v.layers || {},
      layerDefaults: v.layerDefaults || {},
      labels: v.labels || {},
      labelDefaults: v.labelDefaults || {},
      filters: v.filters || [],
      elements: {}
    };
  }

  /** Barra do modelo de vista do mapa: vincular, aplicar uma vez, editar, salvar como modelo */
  static templateBar(composer, item, view, locked) {
    const dis = locked ? 'disabled' : '';
    const project = composer.library?.viewTemplates || [];
    const current = view.template;
    // ui-select não pré-seleciona a 1ª opção: sem modelo vinculado, o primeiro da lista fica marcado
    const pickId = current?.id || (project[0] || BUILTIN_TEMPLATES[0])?.id;
    const option = (t, prefix = '') => `<option value="${esc(t.id)}" ${pickId === t.id ? 'selected' : ''}>${prefix}${esc(t.name)}</option>`;
    return `
      <div class="cm-vv-template-bar">
        <span class="cm-vv-muted">Modelo de vista:</span>
        ${current ? `
          <strong title="Seções controladas: ${esc(Object.keys(current.include || {}).filter(k => current.include[k]).map(k => TEMPLATE_SECTIONS[k] || k).join(', '))}">📐 ${esc(current.name)}</strong>
          ${current.builtin
            ? `<button type="button" class="cm-vv-btn" data-vv-action="tpl-dup-edit" ${dis}>Duplicar e editar</button>`
            : `<button type="button" class="cm-vv-btn" data-vv-action="tpl-edit" ${dis}>Editar modelo</button>`}
          <button type="button" class="cm-vv-btn" data-vv-action="tpl-detach" ${dis} title="Mantém a aparência atual, sem vínculo">Desvincular</button>
        ` : '<span>Nenhum</span>'}
        <span class="cm-vv-grow"></span>
        <ui-select inline tamanho="sm" class="cm-native-select" data-vv-tpl-pick aria-label="Modelo" ${dis}>
          ${project.length ? `<optgroup label="Do projeto">${project.map(t => option(t)).join('')}</optgroup>` : ''}
          <optgroup label="Prontos">${BUILTIN_TEMPLATES.map(t => option(t)).join('')}</optgroup>
        </ui-select>
        <button type="button" class="cm-vv-btn" data-vv-action="tpl-assign" ${dis} title="As seções do modelo passam a controlar este mapa">Vincular</button>
        <button type="button" class="cm-vv-btn" data-vv-action="tpl-apply-once" ${dis} title="Copia as configurações do modelo, sem vínculo">Aplicar uma vez</button>
        <button type="button" class="cm-vv-btn" data-vv-action="tpl-save-as" ${composer.readOnly ? 'disabled' : ''}>Salvar como modelo…</button>
      </div>
    `;
  }

  /** Barra do modo de edição de um modelo */
  static templateEditBar(composer, tpl, readOnly) {
    const sm = composer.sheetsManager;
    const uses = PrintViewTemplates.usage(tpl.id, sm?.sheets || [], sm?.activeSheetId, composer.items);
    const dis = readOnly || tpl.builtin ? 'disabled' : '';
    const include = tpl.include || {};
    const current = BasemapCatalog.normalize(tpl.view?.basemap);
    return `
      <div class="cm-vv-template-bar is-editing">
        <span>Editando o modelo <strong>${esc(tpl.name)}</strong> · ${uses} mapa(s) vinculado(s)</span>
        <span class="cm-vv-muted">Controla:</span>
        ${Object.entries(TEMPLATE_SECTIONS).map(([k, label]) => `
          <label class="cm-vv-chip"><input type="checkbox" data-vv-tpl-include="${k}" ${include[k] ? 'checked' : ''} ${dis} /> ${esc(label.split(' (')[0])}</label>
        `).join('')}
        <ui-select inline tamanho="sm" class="cm-native-select" data-vv-tpl-basemap aria-label="Mapa de fundo do modelo" ${dis || (include.basemap ? '' : 'disabled')}>
          ${BasemapCatalog.list().map(b => `<option value="${b.id}" ${b.id === current ? 'selected' : ''}>${b.icon} ${esc(b.name)}</option>`).join('')}
        </ui-select>
        <span class="cm-vv-grow"></span>
        ${tpl.builtin
          ? `<button type="button" class="cm-vv-btn" data-vv-action="tpl-dup" ${readOnly ? 'disabled' : ''}>Duplicar para editar</button>`
          : `<button type="button" class="cm-vv-btn" data-vv-action="tpl-rename" ${dis}>Renomear</button>
             <button type="button" class="cm-vv-btn cm-vv-btn--danger" data-vv-action="tpl-delete" ${dis}>Excluir modelo</button>`}
        <button type="button" class="cm-vv-btn cm-vv-btn--primary" data-vv-action="tpl-exit">Voltar ao mapa</button>
      </div>
    `;
  }

  static renderTab(tab, composer, item, view, locked, state = {}) {
    if (tab === 'layers') return this.renderLayersTab(composer, item, view, locked, state);
    if (tab === 'labels') return this.renderLabelsTab(composer, item, view, locked);
    if (tab === 'filters') return this.renderFiltersTab(composer, item, view, locked, state);
    if (tab === 'elements') return this.renderElementsTab(composer, item, view, locked, state);
    return '<div class="cm-vv-empty">Em breve.</div>';
  }

  /** Linha "Todas as camadas": padrão gráfico da vista. Só aparece ao editar um modelo ou quando já há padrão (vindo de um modelo), para poder ver e limpar */
  static defaultsRow(view, locked) {
    const ov = view.layerDefaults || {};
    const g = PrintViewResolver.graphicsOf({ id: '__todas', type: 'Polygon', coordinates: [] }, { color: '#9ca3af' }, [ov]);
    const has = Object.keys(ov).length > 0;
    return `
      <tr class="cm-vv-row cm-vv-row--defaults" data-row-kind="defaults" data-row-id="*">
        <td class="cm-vv-cell"></td>
        <td class="cm-vv-cell cm-vv-name">
          <div class="cm-vv-name-wrap">
            ${this.swatch(g)}
            <span class="cm-vv-name-text"><strong>Todas as camadas</strong> <span class="cm-vv-muted">(padrão)</span></span>
          </div>
        </td>
        ${this.graphicsCells(g, ov, locked)}
        <td class="cm-vv-cell"></td>
        <td class="cm-vv-cell cm-vv-center">
          <button type="button" class="cm-vv-reset" data-vv-reset ${has && !locked ? '' : 'disabled'} title="Tirar o padrão" aria-label="Tirar o padrão de todas as camadas">↺</button>
        </td>
      </tr>
    `;
  }

  /** Linha "Todos os rótulos": padrão de rótulo desta vista */
  static labelDefaultsRow(view, locked) {
    const ov = view.labelDefaults || {};
    const lb = { ...DEFAULT_LABEL, ...PrintViewResolver.cleanLabel(ov) };
    const dis = locked ? 'disabled' : '';
    const hex = (c) => (PrintItemsManager.parseColor(c) || { hex: '#111111' }).hex;
    const mark = (k) => (ov[k] !== undefined ? 'is-overridden' : '');
    return `
      <tr class="cm-vv-row cm-vv-row--defaults" data-row-kind="labeldefaults" data-row-id="*">
        <td class="cm-vv-cell cm-vv-center ${mark('show')}">
          <input type="checkbox" data-gfx="show" ${ov.show ? 'checked' : ''} ${dis} aria-label="Mostrar rótulos de todas as camadas" />
        </td>
        <td class="cm-vv-cell cm-vv-name"><div class="cm-vv-name-wrap"><span class="cm-vv-name-text"><strong>Todos os rótulos</strong> <span class="cm-vv-muted">(padrão)</span></span></div></td>
        <td class="cm-vv-cell ${mark('text')}">
          <input type="text" class="cm-vertex-input cm-vv-text" data-gfx="text" value="${esc(ov.text ?? '')}" placeholder="${esc(lb.text)}" ${dis} aria-label="Texto padrão dos rótulos" />
        </td>
        <td class="cm-vv-cell ${mark('sizePt')}">
          <input type="number" class="cm-vertex-input cm-vv-num" data-gfx="sizePt" min="3" max="48" step="0.5" value="${ov.sizePt ?? ''}" placeholder="${lb.sizePt}" ${dis} aria-label="Tamanho padrão (pt)" />
        </td>
        <td class="cm-vv-cell ${mark('color')}">
          <input type="color" class="cm-vv-color" data-gfx="color" value="${hex(lb.color)}" ${dis} aria-label="Cor padrão dos rótulos" />
        </td>
        <td class="cm-vv-cell cm-vv-center ${mark('halo')}">
          <input type="checkbox" data-gfx="halo" ${lb.halo ? 'checked' : ''} ${dis} aria-label="Halo branco" />
        </td>
        ${this.labelFontCells(lb, ov, locked)}
        <td class="cm-vv-cell"></td>
        <td class="cm-vv-cell cm-vv-center">
          <button type="button" class="cm-vv-reset" data-vv-reset ${Object.keys(ov).length && !locked ? '' : 'disabled'} title="Tirar o padrão" aria-label="Tirar o padrão dos rótulos">↺</button>
        </td>
      </tr>
    `;
  }

  /** Amostra do gráfico (SVG pequeno) */
  static swatch(g) {
    const color = (c, fb) => (c && c !== 'none' ? PrintItemsManager.sanitizeColor(c, fb) : 'none');
    const stroke = color(g.stroke.color, '#000000');
    const sw = g.stroke.widthMm > 0 && stroke !== 'none' ? Math.min(3, Math.max(1, g.stroke.widthMm * 4)) : 0;
    const dash = g.stroke.dashMm ? `stroke-dasharray="${g.stroke.dashMm.map(n => Math.max(1, n * 2)).join(' ')}"` : '';
    if (g.kind === 'line') {
      return `<svg class="cm-vv-swatch" viewBox="0 0 28 14" aria-hidden="true"><line x1="2" y1="7" x2="26" y2="7" stroke="${stroke === 'none' ? '#888' : stroke}" stroke-width="${Math.max(1.5, sw)}" ${dash}/></svg>`;
    }
    if (g.kind === 'point' || g.kind === 'text') {
      const fill = color(g.fill.color, '#00E08A');
      return `<svg class="cm-vv-swatch" viewBox="0 0 28 14" aria-hidden="true"><circle cx="14" cy="7" r="4.5" fill="${fill === 'none' ? stroke : fill}" stroke="#000" stroke-width="1"/></svg>`;
    }
    const fill = color(g.fill.color, '#00E08A');
    const hatch = g.fill.pattern && !['solido', 'nenhum'].includes(g.fill.pattern);
    return `<svg class="cm-vv-swatch" viewBox="0 0 28 14" aria-hidden="true">
      <rect x="2" y="2" width="24" height="10" fill="${fill === 'none' || hatch ? 'none' : fill}" fill-opacity="${fill === 'none' ? 0 : g.fill.opacity}" stroke="${stroke}" stroke-width="${sw}" ${dash}/>
      ${hatch && fill !== 'none' ? `<path d="M4 12 L12 2 M10 12 L18 2 M16 12 L24 2" stroke="${fill}" stroke-width="1"/>` : ''}
    </svg>`;
  }

  /** Células de gráficos (traço, preenchimento, meio-tom) de uma linha */
  static graphicsCells(g, ov, disabled, opts = {}) {
    const o = ov || {};
    const dis = disabled ? 'disabled' : '';
    const mark = (cond) => (cond ? 'is-overridden' : '');
    const hex = (c, fb) => (PrintItemsManager.parseColor(c) || { hex: fb }).hex;
    const strokeOv = o.stroke || {};
    const fillOv = o.fill || {};
    const penOptions = [
      `<option value="" ${strokeOv.widthMm === undefined ? 'selected' : ''}>Herdar</option>`,
      ...PEN_WIDTHS_MM.map(w => `<option value="${w}" ${strokeOv.widthMm === w ? 'selected' : ''}>${fmtMm(w)} mm</option>`),
      `<option value="0" ${strokeOv.widthMm === 0 ? 'selected' : ''}>Sem traço</option>`
    ].join('');
    const patternOptions = [
      `<option value="" ${!strokeOv.pattern ? 'selected' : ''}>Herdar</option>`,
      ...Object.entries(LINE_PATTERNS).map(([id, p]) => `<option value="${id}" ${strokeOv.pattern === id ? 'selected' : ''}>${p.label}</option>`)
    ].join('');
    const fillOptions = [
      `<option value="" ${!fillOv.pattern ? 'selected' : ''}>Herdar</option>`,
      ...Object.entries(FILL_PATTERNS).map(([id, label]) => `<option value="${id}" ${fillOv.pattern === id ? 'selected' : ''}>${label}</option>`)
    ].join('');
    const strokeColor = g.stroke.color === 'none' ? '#000000' : hex(g.stroke.color, '#000000');
    const fillColor = g.fill.color === 'none' ? '#ffffff' : hex(g.fill.color, '#ffffff');
    return `
      <td class="cm-vv-cell ${mark(strokeOv.color || strokeOv.widthMm !== undefined || strokeOv.pattern)}">
        <div class="cm-vv-inline">
          <input type="color" class="cm-vv-color" data-gfx="stroke.color" value="${strokeColor}" ${dis} aria-label="Cor do traço" title="Cor do traço" />
          <ui-select inline tamanho="sm" class="cm-native-select cm-vv-select" data-gfx="stroke.widthMm" ${dis} aria-label="Espessura do traço" title="Pena (atual: ${fmtMm(g.stroke.widthMm)} mm)">${penOptions}</ui-select>
          <ui-select inline tamanho="sm" class="cm-native-select cm-vv-select" data-gfx="stroke.pattern" ${dis} aria-label="Padrão do traço">${patternOptions}</ui-select>
        </div>
      </td>
      <td class="cm-vv-cell ${mark(fillOv.color || fillOv.opacity !== undefined || fillOv.pattern)}">
        <div class="cm-vv-inline">
          <input type="color" class="cm-vv-color" data-gfx="fill.color" value="${fillColor}" ${dis} aria-label="Cor do preenchimento" title="Cor do preenchimento" />
          <input type="number" class="cm-vertex-input cm-vv-num" data-gfx="fill.opacity" min="0" max="100" step="5" value="${fillOv.opacity !== undefined ? Math.round(fillOv.opacity * 100) : ''}" placeholder="${Math.round((g.fill.opacity || 0) * 100)}" ${dis} aria-label="Opacidade do preenchimento (%)" title="Opacidade (%)" />
          <ui-select inline tamanho="sm" class="cm-native-select cm-vv-select" data-gfx="fill.pattern" ${dis} aria-label="Padrão do preenchimento">${fillOptions}</ui-select>
        </div>
      </td>
      <td class="cm-vv-cell cm-vv-center ${mark(o.halftone !== undefined)}">
        <input type="checkbox" data-gfx="halftone" ${g.halftone ? 'checked' : ''} ${dis} aria-label="Meio-tom" title="Meio-tom: apaga a camada sem ocultá-la" />
      </td>
      ${this.effectsCell(g, o, disabled, opts)}
    `;
  }

  /** Efeitos avançados: mesclagem, opacidade, hachura, linha composta e ícone de ponto */
  static effectsCell(g, ov, disabled, { callout = false } = {}) {
    const o = ov || {};
    const dis = disabled ? 'disabled' : '';
    const strokeOv = o.stroke || {};
    const fillOv = o.fill || {};
    const pointOv = o.point || {};
    const hex = (c, fb) => (PrintItemsManager.parseColor(c) || { hex: fb }).hex;
    const opt = (map, current) => [
      `<option value="" ${current ? '' : 'selected'}>Herdar</option>`,
      ...Object.entries(map).map(([id, v]) => `<option value="${id}" ${current === id ? 'selected' : ''}>${esc(typeof v === 'string' ? v : v.label)}</option>`)
    ].join('');
    const num = (path, val, ph, attrs, label) => `<input type="number" class="cm-vertex-input cm-vv-num" data-gfx="${path}" ${attrs} value="${val ?? ''}" placeholder="${ph}" ${dis} aria-label="${label}" title="${label}" />`;
    const color = (path, val, fb, label) => `
      <input type="color" class="cm-vv-color" data-gfx="${path}" value="${hex(val, fb)}" ${dis} aria-label="${label}" title="${label}" />
      <button type="button" class="cm-vv-clear" data-vv-clear="${path}" ${val && !disabled ? '' : 'disabled'} title="Tirar (herdar)" aria-label="Tirar: ${label}">×</button>`;
    const touched = o.blend !== undefined || o.opacity !== undefined
      || ['casingColor', 'casingWidthMm', 'altColor', 'decor'].some(k => strokeOv[k] !== undefined)
      || ['hatchAngle', 'hatchSpacingMm', 'hatchWidthMm'].some(k => fillOv[k] !== undefined)
      || pointOv.icon !== undefined || pointOv.sizeMm !== undefined
      || o.label?.dxMm !== undefined || o.label?.dyMm !== undefined;
    return `
      <td class="cm-vv-cell ${touched ? 'is-overridden' : ''}">
        <ui-popover class="cm-vv-adv" data-vv-adv gatilho="clique" posicao="baixo">
          <button type="button" class="cm-vv-adv-btn" aria-haspopup="dialog" title="Mesclagem, opacidade, hachura, linha composta e ícone">Efeitos${touched ? ' •' : ' ▾'}</button>
          <div slot="conteudo" class="cm-vv-adv-body">
            <label class="cm-vv-adv-row"><span>Mesclagem</span>
              <ui-select inline tamanho="sm" class="cm-native-select cm-vv-select" data-gfx="blend" ${dis} aria-label="Modo de mesclagem">${opt(BLEND_MODES, o.blend)}</ui-select></label>
            <label class="cm-vv-adv-row"><span>Opacidade geral (%)</span>
              ${num('opacity', o.opacity !== undefined ? Math.round(o.opacity * 100) : '', Math.round((g.opacity ?? 1) * 100), 'min="0" max="100" step="5"', 'Opacidade geral (%)')}</label>
            <div class="cm-vv-adv-title">Linha</div>
            <div class="cm-vv-adv-row"><span>Contorno (cor / mm por lado)</span><span class="cm-vv-inline">
              ${color('stroke.casingColor', strokeOv.casingColor, '#000000', 'Cor do contorno da linha')}
              ${num('stroke.casingWidthMm', strokeOv.casingWidthMm, g.stroke.casing?.widthMm || 0, 'min="0" max="5" step="0.1"', 'Largura do contorno por lado (mm)')}</span></div>
            <div class="cm-vv-adv-row"><span>Cor alternada do tracejado</span><span class="cm-vv-inline">
              ${color('stroke.altColor', strokeOv.altColor, '#ffffff', 'Cor alternada do tracejado')}</span></div>
            <label class="cm-vv-adv-row"><span>Símbolos ao longo</span>
              <ui-select inline tamanho="sm" class="cm-native-select cm-vv-select" data-gfx="stroke.decor" ${dis} aria-label="Símbolos ao longo da linha">${opt(LINE_DECORS, strokeOv.decor)}</ui-select></label>
            <div class="cm-vv-adv-title">Hachura</div>
            <div class="cm-vv-adv-row"><span>Ângulo° / espaço / pena (mm)</span><span class="cm-vv-inline">
              ${num('fill.hatchAngle', fillOv.hatchAngle, 'pad.', 'min="0" max="180" step="5"', 'Ângulo da hachura (graus)')}
              ${num('fill.hatchSpacingMm', fillOv.hatchSpacingMm, g.fill.hatch?.spacingMm ?? HATCH_SPACING_MM.default, `min="${HATCH_SPACING_MM.min}" max="${HATCH_SPACING_MM.max}" step="0.1"`, 'Espaçamento da hachura (mm)')}
              ${num('fill.hatchWidthMm', fillOv.hatchWidthMm, g.fill.hatch?.widthMm ?? HATCH_WIDTH_MM.default, `min="${HATCH_WIDTH_MM.min}" max="${HATCH_WIDTH_MM.max}" step="0.05"`, 'Pena da hachura (mm)')}</span></div>
            ${callout ? `
            <div class="cm-vv-adv-title">Chamada do rótulo</div>
            <div class="cm-vv-adv-row"><span>Deslocar X / Y (mm)</span><span class="cm-vv-inline">
              ${num('label.dxMm', o.label?.dxMm, 0, 'min="-200" max="200" step="1"', 'Deslocamento horizontal do rótulo (mm)')}
              ${num('label.dyMm', o.label?.dyMm, 0, 'min="-200" max="200" step="1"', 'Deslocamento vertical do rótulo (mm)')}</span></div>` : ''}
            <div class="cm-vv-adv-title">Ponto</div>
            <label class="cm-vv-adv-row"><span>Ícone</span>
              <ui-select inline tamanho="sm" class="cm-native-select cm-vv-select" data-gfx="point.icon" ${dis} aria-label="Ícone do ponto">${opt(POINT_ICONS, pointOv.icon)}</ui-select></label>
            <label class="cm-vv-adv-row"><span>Tamanho (mm)</span>
              ${num('point.sizeMm', pointOv.sizeMm, g.point?.sizeMm ?? 2.2, 'min="0.5" max="20" step="0.2"', 'Tamanho do ponto (mm)')}</label>
          </div>
        </ui-popover>
      </td>`;
  }

  static renderLayersTab(composer, item, view, locked, state = {}) {
    const layers = composer.layers || [];
    if (!layers.length) return '<div class="cm-vv-empty">O projeto ainda não tem camadas.</div>';
    const counts = new Map();
    (composer.features || []).forEach(f => { if (!isDeleted(f)) counts.set(f.layerId, (counts.get(f.layerId) || 0) + 1); });
    const showDefaults = !!state.editTemplateId || Object.keys(view.layerDefaults || {}).length > 0;
    const rows = (showDefaults ? this.defaultsRow(view, locked) : '') + layers.map(l => this.layerRow(composer, l, view, locked, counts.get(l.id) || 0)).join('');
    const dis = locked ? 'disabled' : '';
    return `
      <div class="cm-vv-toolbar">
        <input type="search" class="cm-vertex-input cm-vv-search" data-vv-search placeholder="Buscar camada…" aria-label="Buscar camada" />
        <button type="button" class="cm-vv-btn" data-vv-action="show-all" ${dis}>Mostrar todas</button>
        <button type="button" class="cm-vv-btn" data-vv-action="hide-all" ${dis}>Ocultar todas</button>
        <button type="button" class="cm-vv-btn" data-vv-action="copy-project" ${dis} title="Liga e desliga as camadas como estão no mapa principal">Copiar do mapa principal</button>
      </div>
      <table class="cm-vv-table">
        <thead>
          <tr>
            <th class="cm-vv-center" title="Visível" aria-label="Visível">Vis.</th>
            <th>Camada</th>
            <th>Traço</th>
            <th>Preenchimento</th>
            <th class="cm-vv-center">Meio-tom</th>
            <th>Efeitos</th>
            <th title="Faixa de escala em que a camada aparece (vazio = sempre)">Escala 1: mín. / máx.</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  static layerRow(composer, layer, view, locked, count) {
    const ov = view.layers?.[layer.id] || null;
    const g = PrintViewResolver.layerPreview(layer, composer.features, view);
    const visible = ov?.visible !== false;
    const dis = locked ? 'disabled' : '';
    const has = PrintViewEdits.hasOverride(view, 'layer', layer.id);
    return `
      <tr class="cm-vv-row ${visible ? '' : 'is-hidden'}" data-row-kind="layer" data-row-id="${esc(layer.id)}" data-name="${esc(String(layer.name || '').toLowerCase())}">
        <td class="cm-vv-cell cm-vv-center ${ov?.visible === false ? 'is-overridden' : ''}">
          <input type="checkbox" data-gfx="visible" ${visible ? 'checked' : ''} ${dis} aria-label="Visível: ${esc(layer.name)}" />
        </td>
        <td class="cm-vv-cell cm-vv-name">
          <div class="cm-vv-name-wrap">
            ${this.swatch(g)}
            <span class="cm-vv-name-text" title="${esc(layer.name)}">${esc(layer.name || 'Camada')}</span>
            <span class="cm-vv-count" title="${count} feições">${count}</span>
          </div>
        </td>
        ${this.graphicsCells(g, ov, locked)}
        <td class="cm-vv-cell ${ov?.minScale || ov?.maxScale ? 'is-overridden' : ''}">
          <div class="cm-vv-inline">
            <input type="number" class="cm-vertex-input cm-vv-num cm-vv-num--wide" data-gfx="minScale" min="0" step="100" value="${ov?.minScale || ''}" placeholder="—" ${dis} aria-label="Escala mínima (1:)" title="Aparece a partir de 1:" />
            <input type="number" class="cm-vertex-input cm-vv-num cm-vv-num--wide" data-gfx="maxScale" min="0" step="100" value="${ov?.maxScale || ''}" placeholder="—" ${dis} aria-label="Escala máxima (1:)" title="Aparece até 1:" />
          </div>
        </td>
        <td class="cm-vv-cell cm-vv-center">
          <button type="button" class="cm-vv-reset" data-vv-reset ${has && !locked ? '' : 'disabled'} title="Voltar ao estilo do projeto" aria-label="Voltar ${esc(layer.name)} ao estilo do projeto">↺</button>
        </td>
      </tr>
    `;
  }

  /** Campos que podem ir no rótulo: os da feição e as chaves de `properties` do projeto */
  static labelFields(features) {
    const base = ['name', 'category', 'description', 'type'];
    const props = FeatureQuery.discoverProperties(features || []).map(p => p.label).filter(k => typeof k === 'string');
    return [...base, ...props.filter(k => !base.includes(k) && !k.startsWith('_'))];
  }

  static renderLabelsTab(composer, item, view, locked) {
    const layers = composer.layers || [];
    if (!layers.length) return '<div class="cm-vv-empty">O projeto ainda não tem camadas.</div>';
    const fields = this.labelFields(composer.features);
    const dis = locked ? 'disabled' : '';
    return `
      <div class="cm-vv-toolbar">
        <input type="search" class="cm-vertex-input cm-vv-search" data-vv-search placeholder="Buscar camada…" aria-label="Buscar camada" />
        <button type="button" class="cm-vv-btn" data-vv-action="labels-on" ${dis}>Ligar todos</button>
        <button type="button" class="cm-vv-btn" data-vv-action="labels-off" ${dis}>Desligar todos</button>
      </div>
      <p class="cm-vv-hint cm-vv-help">Escreva o texto e use campos entre chaves, por exemplo <code>Lote {name}</code>. Para quebrar a linha, digite <code>\\n</code>.</p>
      <div class="cm-vv-chips" aria-label="Campos disponíveis">
        ${fields.map(f => `<button type="button" class="cm-vv-chip" data-vv-field="${esc(f)}" title="Inserir {${esc(f)}} no texto em foco">{${esc(f)}}</button>`).join('')}
      </div>
      <table class="cm-vv-table">
        <thead>
          <tr>
            <th class="cm-vv-center">Mostrar</th>
            <th>Camada</th>
            <th>Texto</th>
            <th>Tamanho (pt)</th>
            <th>Cor</th>
            <th class="cm-vv-center">Halo</th>
            <th>Fonte</th>
            <th class="cm-vv-center" title="Em linhas, o texto acompanha a curva">Curvo</th>
            <th>Exemplo</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${this.labelDefaultsRow(view, locked)}${layers.map(l => this.labelRow(composer, l, view, locked)).join('')}</tbody>
      </table>
    `;
  }

  static labelRow(composer, layer, view, locked) {
    const ov = view.labels?.[layer.id] || null;
    const g = PrintViewResolver.layerPreview(layer, composer.features, view);
    const lb = g.label;
    const dis = locked ? 'disabled' : '';
    const sample = (composer.features || []).find(f => f.layerId === layer.id);
    const example = sample ? PrintViewResolver.labelText(sample, lb.text) : '';
    const hex = (c) => (PrintItemsManager.parseColor(c) || { hex: '#111111' }).hex;
    const mark = (k) => (ov && ov[k] !== undefined ? 'is-overridden' : '');
    return `
      <tr class="cm-vv-row ${lb.show ? '' : 'is-hidden'}" data-row-kind="label" data-row-id="${esc(layer.id)}" data-name="${esc(String(layer.name || '').toLowerCase())}">
        <td class="cm-vv-cell cm-vv-center ${mark('show')}">
          <input type="checkbox" data-gfx="show" ${lb.show ? 'checked' : ''} ${dis} aria-label="Mostrar rótulo: ${esc(layer.name)}" />
        </td>
        <td class="cm-vv-cell cm-vv-name">
          <div class="cm-vv-name-wrap">
            ${this.swatch(g)}
            <span class="cm-vv-name-text" title="${esc(layer.name)}">${esc(layer.name || 'Camada')}</span>
          </div>
        </td>
        <td class="cm-vv-cell ${mark('text')}">
          <input type="text" class="cm-vertex-input cm-vv-text" data-gfx="text" value="${esc(ov?.text ?? '')}" placeholder="${esc(lb.text)}" ${dis} aria-label="Texto do rótulo de ${esc(layer.name)}" />
        </td>
        <td class="cm-vv-cell ${mark('sizePt')}">
          <input type="number" class="cm-vertex-input cm-vv-num" data-gfx="sizePt" min="3" max="48" step="0.5" value="${ov?.sizePt ?? ''}" placeholder="${lb.sizePt}" ${dis} aria-label="Tamanho do rótulo (pt)" />
        </td>
        <td class="cm-vv-cell ${mark('color')}">
          <input type="color" class="cm-vv-color" data-gfx="color" value="${hex(lb.color)}" ${dis} aria-label="Cor do rótulo" />
        </td>
        <td class="cm-vv-cell cm-vv-center ${mark('halo')}">
          <input type="checkbox" data-gfx="halo" ${lb.halo ? 'checked' : ''} ${dis} aria-label="Halo branco" title="Contorno branco para ler sobre a imagem" />
        </td>
        ${this.labelFontCells(lb, ov, locked)}
        <td class="cm-vv-cell cm-vv-example" title="${esc(example)}">${example ? esc(example.split('\n').join(' / ')) : '<span class="cm-vv-muted">—</span>'}</td>
        <td class="cm-vv-cell cm-vv-center">
          <button type="button" class="cm-vv-reset" data-vv-reset ${ov && !locked ? '' : 'disabled'} title="Voltar ao rótulo do projeto" aria-label="Voltar o rótulo de ${esc(layer.name)} ao projeto">↺</button>
        </td>
      </tr>
    `;
  }

  /** Fonte, negrito e "acompanhar a curva" do rótulo (células da linha de rótulo) */
  static labelFontCells(lb, ov, locked) {
    const dis = locked ? 'disabled' : '';
    const o = ov || {};
    const mark = (k) => (o[k] !== undefined ? 'is-overridden' : '');
    return `
        <td class="cm-vv-cell ${o.font !== undefined || o.bold !== undefined ? 'is-overridden' : ''}">
          <div class="cm-vv-inline">
            <ui-select inline tamanho="sm" class="cm-native-select cm-vv-select" data-gfx="font" ${dis} aria-label="Fonte do rótulo">
              ${PrintFonts.list().map(f => `<option value="${f.id}" ${PrintFonts.normalize(lb.font) === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}
            </ui-select>
            <label class="cm-vv-chip" title="Negrito"><input type="checkbox" data-gfx="bold" ${lb.bold ? 'checked' : ''} ${dis} aria-label="Negrito" /> N</label>
          </div>
        </td>
        <td class="cm-vv-cell cm-vv-center ${mark('curved')}">
          <input type="checkbox" data-gfx="curved" ${lb.curved ? 'checked' : ''} ${dis} aria-label="Texto acompanha a curva da linha" title="Em linhas, o texto acompanha a curva" />
        </td>`;
  }

  /** Feições que o filtro pega (escopo das camadas dele; sem critérios = todas) */
  static filterMatches(def, composer) {
    const features = (composer.features || []).filter(f => !isDeleted(f));
    const scoped = Array.isArray(def?.layerIds) && def.layerIds.length
      ? features.filter(f => def.layerIds.includes(f.layerId))
      : features;
    const query = QueryBuilder.hasActiveCriteria(def?.query) ? def.query : null;
    try {
      return FeatureQuery.run(scoped, query, { layers: composer.layers }).ids;
    } catch (e) {
      return [];
    }
  }

  static renderFiltersTab(composer, item, view, locked, state) {
    const library = composer.library || { filters: [] };
    const defs = new Map((library.filters || []).map(f => [f.id, f]));
    const inView = new Set((view.filters || []).map(f => f.filterId));
    const libLocked = composer.readOnly === true;
    // Cada filtro é casado uma vez por renderização (linha da vista e biblioteca dividem o resultado)
    const cache = new Map();
    const matchOf = (def) => {
      if (!cache.has(def.id)) cache.set(def.id, this.filterMatches(def, composer));
      return cache.get(def.id);
    };
    const rows = (view.filters || []).map((entry, i) => this.filterRow(composer, view, entry, defs.get(entry.filterId), locked, i, view.filters.length, matchOf)).join('');
    const dis = locked ? 'disabled' : '';
    const available = (library.filters || []).filter(f => !inView.has(f.id));
    return `
      <div class="cm-vv-section-title">Filtros desta vista <span class="cm-vv-muted">(o de cima vence)</span></div>
      ${rows ? `
        <table class="cm-vv-table">
          <thead>
            <tr>
              <th>Prioridade</th>
              <th class="cm-vv-center">Ativo</th>
              <th class="cm-vv-center" title="Visível" aria-label="Visível">Vis.</th>
              <th>Filtro</th>
              <th>Traço</th>
              <th>Preenchimento</th>
              <th class="cm-vv-center">Meio-tom</th>
              <th>Efeitos</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      ` : '<div class="cm-vv-empty cm-vv-empty--small">Nenhum filtro nesta vista. Adicione um da biblioteca abaixo.</div>'}
      <div class="cm-vv-toolbar cm-vv-toolbar--spaced">
        <ui-select inline tamanho="sm" class="cm-native-select" data-vv-add-filter aria-label="Filtro da biblioteca" ${dis || (available.length ? '' : 'disabled')}>
          ${available.length ? available.map((f, i) => `<option value="${esc(f.id)}" ${i === 0 ? 'selected' : ''}>${esc(f.name || 'Filtro')}</option>`).join('') : '<option value="">Todos os filtros já estão na vista</option>'}
        </ui-select>
        <button type="button" class="cm-vv-btn" data-vv-action="filter-add" ${dis || (available.length ? '' : 'disabled')}>Adicionar à vista</button>
      </div>

      ${this.renderCategoryGenerator(composer, dis)}

      <div class="cm-vv-section-title">Biblioteca de filtros do projeto <span class="cm-vv-muted">(vale para todas as pranchas)</span></div>
      <table class="cm-vv-table cm-vv-table--compact">
        <thead><tr><th>Nome</th><th>Camadas</th><th>Feições</th><th></th></tr></thead>
        <tbody>
          ${(library.filters || []).map(f => `
            <tr class="cm-vv-row" data-filter-id="${esc(f.id)}">
              <td class="cm-vv-cell">${esc(f.name || 'Filtro')}</td>
              <td class="cm-vv-cell cm-vv-muted">${(f.layerIds || []).length ? esc((f.layerIds || []).map(id => (composer.layers || []).find(l => l.id === id)?.name || id).join(', ')) : 'Todas'}</td>
              <td class="cm-vv-cell">${matchOf(f).length}</td>
              <td class="cm-vv-cell cm-vv-actions-cell">
                <button type="button" class="cm-vv-btn" data-vv-action="filter-edit" data-filter-id="${esc(f.id)}" ${libLocked ? 'disabled' : ''}>Editar</button>
                <button type="button" class="cm-vv-btn" data-vv-action="filter-dup" data-filter-id="${esc(f.id)}" ${libLocked ? 'disabled' : ''}>Duplicar</button>
                <button type="button" class="cm-vv-btn cm-vv-btn--danger" data-vv-action="filter-delete" data-filter-id="${esc(f.id)}" ${libLocked ? 'disabled' : ''}>Excluir</button>
              </td>
            </tr>
          `).join('') || '<tr><td class="cm-vv-cell cm-vv-muted" colspan="4">A biblioteca ainda não tem filtros.</td></tr>'}
        </tbody>
      </table>
      <div class="cm-vv-toolbar cm-vv-toolbar--spaced">
        <button type="button" class="cm-vv-btn cm-vv-btn--primary" data-vv-action="filter-new" ${libLocked ? 'disabled' : ''}>+ Novo filtro</button>
      </div>
      ${state.filterDraft ? this.renderFilterEditor(composer, state.filterDraft) : ''}
    `;
  }

  /** Mapa temático: um filtro por valor de um campo, cada um com uma cor */
  static renderCategoryGenerator(composer, dis) {
    const props = FeatureQuery.discoverProperties(composer.features || []);
    const fields = [['category', 'Categoria'], ...props.map(p => [p.id, p.label])];
    return `
      <div class="cm-vv-section-title">Mapa temático <span class="cm-vv-muted">(um filtro por valor, cada um com uma cor)</span></div>
      <div class="cm-vv-toolbar">
        <ui-select inline tamanho="sm" class="cm-native-select" data-vv-cat="layer" aria-label="Camada" ${dis}>
          <option value="">Todas as camadas</option>
          ${(composer.layers || []).map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}
        </ui-select>
        <ui-select inline tamanho="sm" class="cm-native-select" data-vv-cat="field" aria-label="Campo" ${dis}>
          ${fields.map(([id, label], i) => `<option value="${esc(id)}" ${i === 0 ? 'selected' : ''}>${esc(label)}</option>`).join('')}
        </ui-select>
        <ui-select inline tamanho="sm" class="cm-native-select" data-vv-cat="palette" aria-label="Paleta" ${dis}>
          ${Object.entries(CATEGORY_PALETTES).map(([id, p], i) => `<option value="${id}" ${i === 0 ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
        </ui-select>
        <button type="button" class="cm-vv-btn" data-vv-action="filter-categories" ${dis}>Gerar filtros</button>
      </div>
    `;
  }

  static filterRow(composer, view, entry, def, locked, index, total, matchOf = (d) => this.filterMatches(d, composer)) {
    const id = entry.filterId;
    const dis = locked ? 'disabled' : '';
    if (!def) {
      return `
        <tr class="cm-vv-row is-hidden" data-row-kind="filter" data-row-id="${esc(id)}">
          <td class="cm-vv-cell" colspan="8">Filtro excluído da biblioteca</td>
          <td class="cm-vv-cell cm-vv-center"><button type="button" class="cm-vv-icon-btn" data-vv-remove-filter ${dis} title="Tirar da vista" aria-label="Tirar da vista">✕</button></td>
        </tr>`;
    }
    const ids = matchOf(def);
    const idSet = new Set(ids.map(String));
    const sample = (composer.features || []).find(f => idSet.has(String(f.id)))
      || { id: '__amostra', type: 'Polygon', coordinates: [] };
    const layer = (composer.layers || []).find(l => l.id === sample.layerId) || {};
    const layerOv = view.layers?.[sample.layerId];
    const g = PrintViewResolver.graphicsOf(sample, layer, [view.layerDefaults, layerOv, entry].filter(Boolean));
    const has = PrintViewEdits.hasOverride(view, 'filter', id);
    return `
      <tr class="cm-vv-row ${entry.enabled === false ? 'is-hidden' : ''}" data-row-kind="filter" data-row-id="${esc(id)}">
        <td class="cm-vv-cell">
          <div class="cm-vv-inline">
            <button type="button" class="cm-vv-icon-btn" data-vv-move="-1" ${dis || (index === 0 ? 'disabled' : '')} title="Subir (mais prioridade)" aria-label="Subir ${esc(def.name)}">↑</button>
            <button type="button" class="cm-vv-icon-btn" data-vv-move="1" ${dis || (index === total - 1 ? 'disabled' : '')} title="Descer" aria-label="Descer ${esc(def.name)}">↓</button>
          </div>
        </td>
        <td class="cm-vv-cell cm-vv-center"><input type="checkbox" data-gfx="enabled" ${entry.enabled !== false ? 'checked' : ''} ${dis} aria-label="Filtro ativo: ${esc(def.name)}" /></td>
        <td class="cm-vv-cell cm-vv-center ${entry.visible === false ? 'is-overridden' : ''}"><input type="checkbox" data-gfx="visible" ${entry.visible !== false ? 'checked' : ''} ${dis} aria-label="Mostrar o que o filtro pega" title="Desmarcado: oculta as feições que o filtro pega" /></td>
        <td class="cm-vv-cell cm-vv-name">
          <div class="cm-vv-name-wrap">
            ${this.swatch(g)}
            <span class="cm-vv-name-text" title="${esc(def.name)}">${esc(def.name || 'Filtro')}</span>
            <span class="cm-vv-count" title="${ids.length} feições">${ids.length}</span>
          </div>
        </td>
        ${this.graphicsCells(g, entry, locked)}
        <td class="cm-vv-cell cm-vv-center">
          <div class="cm-vv-inline">
            <button type="button" class="cm-vv-reset" data-vv-reset ${has && !locked ? '' : 'disabled'} title="Tirar os gráficos do filtro" aria-label="Tirar os gráficos de ${esc(def.name)}">↺</button>
            <button type="button" class="cm-vv-icon-btn" data-vv-remove-filter ${dis} title="Tirar da vista" aria-label="Tirar ${esc(def.name)} da vista">✕</button>
          </div>
        </td>
      </tr>
    `;
  }

  static renderFilterEditor(composer, draft) {
    const builder = new QueryBuilder({ getQuery: () => draft.query });
    const chosen = new Set(draft.layerIds || []);
    const count = this.filterMatches(draft, composer).length;
    return `
      <div class="cm-vv-editor" data-vv-editor>
        <div class="cm-vv-section-title">${draft.id ? 'Editar filtro' : 'Novo filtro'}</div>
        <div class="cm-vv-toolbar">
          <input type="text" class="cm-vertex-input cm-vv-text" data-vv-draft="name" value="${esc(draft.name || '')}" placeholder="Nome do filtro (ex.: APP, Lotes acima de 1 ha)" aria-label="Nome do filtro" />
        </div>
        <div class="cm-vv-hint">Camadas (nenhuma marcada = todas):</div>
        <div class="cm-vv-chips">
          ${(composer.layers || []).map(l => `<label class="cm-vv-chip"><input type="checkbox" data-vv-draft-layer value="${esc(l.id)}" ${chosen.has(l.id) ? 'checked' : ''}/> ${esc(l.name)}</label>`).join('')}
        </div>
        <div class="cm-vv-hint">Critérios (vazio = todas as feições das camadas escolhidas):</div>
        <div class="cm-vv-query">${builder.render({ features: composer.features || [], layers: composer.layers || [] })}</div>
        <div class="cm-vv-toolbar cm-vv-toolbar--spaced">
          <span class="cm-vv-count-lg" data-vv-draft-count>${count} feição(ões) casam</span>
          <span class="cm-vv-grow"></span>
          <button type="button" class="cm-vv-btn" data-vv-action="filter-cancel">Cancelar</button>
          <button type="button" class="cm-vv-btn cm-vv-btn--primary" data-vv-action="filter-save">Salvar filtro</button>
        </div>
      </div>
    `;
  }

  /** Feições encontradas pela busca da aba Feições (nome, até 20) */
  static searchFeatures(composer, query) {
    const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const q = norm(query).trim();
    if (!q) return [];
    return (composer.features || []).filter(f => norm(f.name).includes(q)).slice(0, 20);
  }

  static renderElementsTab(composer, item, view, locked, state) {
    const dis = locked ? 'disabled' : '';
    const layerName = (id) => (composer.layers || []).find(l => l.id === id)?.name || '—';
    const byId = new Map((composer.features || []).map(f => [String(f.id), f]));
    const allEntries = Object.keys(view.elements || {});
    const limit = state.elLimit || ELEMENTS_PAGE;
    const entries = allEntries.slice(0, limit);
    const results = this.searchFeatures(composer, state.elQuery);
    const picked = state.pickedId ? byId.get(String(state.pickedId)) : null;
    const quick = (f) => `
      <button type="button" class="cm-vv-btn" data-vv-el-action="hide" data-feature-id="${esc(f.id)}" ${dis}>Ocultar nesta vista</button>
      <button type="button" class="cm-vv-btn" data-vv-el-action="highlight" data-feature-id="${esc(f.id)}" ${dis}>Destacar</button>
      <button type="button" class="cm-vv-btn" data-vv-el-action="halftone" data-feature-id="${esc(f.id)}" ${dis}>Meio-tom</button>`;
    return `
      <div class="cm-vv-toolbar">
        <button type="button" class="cm-vv-btn cm-vv-btn--primary" data-vv-action="el-pick" ${dis} title="Clique numa feição do mapa da prancha">🎯 Escolher no mapa</button>
        <input type="search" class="cm-vertex-input cm-vv-search" data-vv-el-search value="${esc(state.elQuery || '')}" placeholder="Buscar feição pelo nome…" aria-label="Buscar feição pelo nome" />
      </div>
      ${picked ? `
        <div class="cm-vv-picked">
          <strong>${esc(picked.name || picked.id)}</strong> <span class="cm-vv-muted">(${esc(layerName(picked.layerId))})</span>
          <span class="cm-vv-grow"></span>${quick(picked)}
        </div>` : ''}
      ${results.length ? `
        <table class="cm-vv-table cm-vv-table--compact">
          <tbody>
            ${results.map(f => `
              <tr class="cm-vv-row">
                <td class="cm-vv-cell">${esc(f.name || f.id)} <span class="cm-vv-muted">(${esc(layerName(f.layerId))})</span></td>
                <td class="cm-vv-cell cm-vv-actions-cell">${quick(f)}</td>
              </tr>`).join('')}
          </tbody>
        </table>` : (state.elQuery ? '<div class="cm-vv-empty cm-vv-empty--small">Nenhuma feição com esse nome.</div>' : '')}

      <div class="cm-vv-section-title">Feições com ajuste nesta vista <span class="cm-vv-muted">(vencem camadas e filtros)</span></div>
      ${entries.length ? `
        <table class="cm-vv-table">
          <thead>
            <tr><th class="cm-vv-center" title="Visível" aria-label="Visível">Vis.</th><th>Feição</th><th>Traço</th><th>Preenchimento</th><th class="cm-vv-center">Meio-tom</th><th>Efeitos</th><th></th></tr>
          </thead>
          <tbody>${entries.map(id => this.elementRow(composer, view, id, byId.get(String(id)), locked)).join('')}</tbody>
        </table>
        ${allEntries.length > entries.length ? `<div class="cm-vv-toolbar cm-vv-toolbar--spaced"><span class="cm-vv-muted">Mostrando ${entries.length} de ${allEntries.length}</span><button type="button" class="cm-vv-btn" data-vv-action="el-more">Mostrar mais</button></div>` : ''}` : '<div class="cm-vv-empty cm-vv-empty--small">Nenhuma feição ajustada. Escolha no mapa ou busque pelo nome.</div>'}
    `;
  }

  static elementRow(composer, view, id, feat, locked) {
    const ov = view.elements?.[id] || {};
    const dis = locked ? 'disabled' : '';
    if (!feat) {
      return `
        <tr class="cm-vv-row is-hidden" data-row-kind="element" data-row-id="${esc(id)}">
          <td class="cm-vv-cell" colspan="6">Feição excluída do projeto</td>
          <td class="cm-vv-cell cm-vv-center"><button type="button" class="cm-vv-reset" data-vv-reset ${dis} title="Tirar o ajuste">↺</button></td>
        </tr>`;
    }
    const layer = (composer.layers || []).find(l => l.id === feat.layerId) || {};
    const list = [view.layerDefaults, view.layers?.[feat.layerId], ov].filter(Boolean);
    const g = PrintViewResolver.graphicsOf(feat, layer, list);
    return `
      <tr class="cm-vv-row ${ov.visible === false ? 'is-hidden' : ''}" data-row-kind="element" data-row-id="${esc(id)}">
        <td class="cm-vv-cell cm-vv-center ${ov.visible !== undefined ? 'is-overridden' : ''}">
          <input type="checkbox" data-gfx="visible" ${ov.visible === false ? '' : 'checked'} ${dis} aria-label="Visível: ${esc(feat.name || id)}" />
        </td>
        <td class="cm-vv-cell cm-vv-name">
          <div class="cm-vv-name-wrap">
            ${this.swatch(g)}
            <span class="cm-vv-name-text" title="${esc(feat.name || id)}">${esc(feat.name || id)}</span>
            <span class="cm-vv-muted">${esc(layer.name || '')}</span>
          </div>
        </td>
        ${this.graphicsCells(g, ov, locked, { callout: true })}
        <td class="cm-vv-cell cm-vv-center">
          <button type="button" class="cm-vv-reset" data-vv-reset ${dis} title="Tirar o ajuste desta feição" aria-label="Tirar o ajuste de ${esc(feat.name || id)}">↺</button>
        </td>
      </tr>
    `;
  }

  /** Marcação de uma linha, para trocar só ela depois de uma edição */
  static rowHtml(composer, item, kind, id) {
    const view = PrintViewResolver.effectiveView(item, composer.library);
    if (kind === 'layer') {
      const layer = (composer.layers || []).find(l => String(l.id) === String(id));
      if (!layer) return null;
      const count = (composer.features || []).filter(f => f.layerId === layer.id && !isDeleted(f)).length;
      return this.layerRow(composer, layer, view, item.locked === true || composer.readOnly === true, count);
    }
    if (kind === 'label') {
      const layer = (composer.layers || []).find(l => String(l.id) === String(id));
      return layer ? this.labelRow(composer, layer, view, item.locked === true || composer.readOnly === true) : null;
    }
    if (kind === 'element') {
      if (!view.elements?.[id]) return null;
      const feat = (composer.features || []).find(f => String(f.id) === String(id));
      return this.elementRow(composer, view, id, feat, item.locked === true || composer.readOnly === true);
    }
    return null;
  }

  /** Valor de um campo da janela -> valor gravado (null = herda) */
  static parseField(input) {
    const path = input.dataset.gfx;
    if (input.type === 'checkbox') {
      if (path === 'visible' || path === 'show' || path === 'enabled' || path === 'halo') return input.checked;
      // Negrito, curvo e meio-tom: desmarcado grava false, para anular um padrão ligado em "Todas/Todos"
      if (path === 'bold' || path === 'curved' || path === 'halftone') return input.checked;
      return input.checked ? true : null;
    }
    const raw = input.value;
    if (raw === '' || raw === null) return null;
    if (path === 'fill.opacity' || path === 'opacity') return Math.min(100, Math.max(0, Number(raw))) / 100;
    if (['stroke.widthMm', 'sizePt', 'stroke.casingWidthMm', 'fill.hatchAngle', 'fill.hatchSpacingMm', 'fill.hatchWidthMm', 'point.sizeMm', 'label.dxMm', 'label.dyMm'].includes(path)) return Number(raw);
    if (path === 'minScale' || path === 'maxScale') {
      const n = Math.round(Number(raw));
      return n > 0 ? n : null;
    }
    return raw;
  }

  // ------------------------------------------------------------------ eventos
  bind() {
    const root = this.root;

    root.addEventListener('click', (e) => {
      const t = e.target;
      if (t.closest('[data-vv-close]')) { this.close(); return; }
      if (this.state.filterDraft && t.closest('[data-vv-editor]') && this.builder.handleClick(e)) return;
      const move = t.closest('[data-vv-move]');
      if (move && !move.disabled) {
        const row = move.closest('[data-row-kind]');
        this.edit(row, (view) => PrintViewEdits.moveFilter(view, row.dataset.rowId, Number(move.dataset.vvMove)), 'Prioridade do filtro', null, true, null, true);
        return;
      }
      const remove = t.closest('[data-vv-remove-filter]');
      if (remove && !remove.disabled) {
        const row = remove.closest('[data-row-kind]');
        this.edit(row, (view) => PrintViewEdits.removeFilter(view, row.dataset.rowId), 'Tirar filtro da vista', null, true, null, true);
        return;
      }
      const tab = t.closest('[data-vv-tab]');
      if (tab) {
        this.state.tab = tab.dataset.vvTab;
        this.state.query = '';
        this.state.filterDraft = null;
        this.state.pickedId = null;
        this.state.elLimit = 0;
        this.refresh();
        return;
      }
      const elAction = t.closest('[data-vv-el-action]');
      if (elAction && !elAction.disabled) { this.runElementAction(elAction.dataset.vvElAction, elAction.dataset.featureId); return; }
      const chip = t.closest('[data-vv-field]');
      if (chip) { this.insertField(chip.dataset.vvField); return; }
      const action = t.closest('[data-vv-action]');
      if (action && !action.disabled) { this.runAction(action.dataset.vvAction, action); return; }
      const clear = t.closest('[data-vv-clear]');
      if (clear && !clear.disabled) {
        const row = clear.closest('[data-row-kind]');
        const path = clear.dataset.vvClear;
        this.edit(row, (view) => PrintViewEdits.setField(view, row.dataset.rowKind, row.dataset.rowId, path, null), this.actionName(row.dataset.rowKind, path), null, true);
        return;
      }
      const reset = t.closest('[data-vv-reset]');
      if (reset && !reset.disabled) {
        const row = reset.closest('[data-row-kind]');
        this.edit(row, (view) => PrintViewEdits.reset(view, row.dataset.rowKind, row.dataset.rowId), 'Voltar ao projeto', null, true);
      }
    });

    const onField = (e, committed) => {
      const input = e.target.closest?.('[data-gfx]');
      if (!input || input.disabled) return;
      // Cores e números: aplica ao vivo ('input') e só reconstrói a linha ao confirmar ('change')
      if (!committed && !(input.type === 'color' || input.type === 'range' || input.type === 'text')) return;
      const row = input.closest('[data-row-kind]');
      if (!row) return;
      const kind = row.dataset.rowKind;
      const id = row.dataset.rowId;
      const path = input.dataset.gfx;
      const value = PrintVisibilityDialog.parseField(input);
      this.edit(row, (view) => {
        if (path === 'visible') return PrintViewEdits.setVisible(view, kind, id, value);
        if (kind === 'filter' && path === 'enabled') return PrintViewEdits.setFilterEnabled(view, id, value);
        return PrintViewEdits.setField(view, kind, id, path, value);
      }, this.actionName(kind, path), `vv:${kind}:${id}:${path}`, committed, input);
    };
    root.addEventListener('input', (e) => {
      if (this.state.filterDraft && e.target.closest?.('[data-vv-editor]')) {
        if (e.target.matches('[data-vv-draft="name"]')) { this.state.filterDraft.name = e.target.value; return; }
        if (this.builder.handleInput(e)) return;
      }
      if (e.target.matches?.('[data-vv-el-search]')) {
        this.state.elQuery = e.target.value;
        clearTimeout(this._elSearchTimer);
        this._elSearchTimer = setTimeout(() => {
          this.refresh();
          const input = this.root.querySelector('[data-vv-el-search]');
          if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
        }, 200);
        return;
      }
      if (e.target.matches?.('[data-vv-search]')) {
        this.state.query = e.target.value;
        this.applySearch();
        return;
      }
      onField(e, false);
    });
    root.addEventListener('change', (e) => {
      if (this.state.filterDraft && e.target.closest?.('[data-vv-editor]')) {
        if (e.target.matches('[data-vv-draft-layer]')) {
          const ids = new Set(this.state.filterDraft.layerIds || []);
          if (e.target.checked) ids.add(e.target.value);
          else ids.delete(e.target.value);
          this.state.filterDraft.layerIds = [...ids];
          this.updateDraftCount();
          return;
        }
        if (this.builder.handleChange(e)) return;
        return;
      }
      if (e.target.matches?.('[data-vv-tpl-include]')) {
        const key = e.target.dataset.vvTplInclude;
        const on = e.target.checked;
        this.composer.updateTemplateView(this.state.editTemplateId, (v, t) => { t.include = { ...(t.include || {}), [key]: on }; });
        this.refresh();
        return;
      }
      if (e.target.matches?.('[data-vv-tpl-basemap]')) {
        const id = e.target.value;
        this.composer.updateTemplateView(this.state.editTemplateId, (v) => { v.basemap = id; });
        this.refresh();
        return;
      }
      if (e.target.matches?.('[data-vv-map]')) {
        this.state.itemId = e.target.value;
        this.refresh();
        return;
      }
      onField(e, true);
    });
    root.addEventListener('focusin', (e) => {
      if (e.target.matches?.('[data-gfx="text"]')) {
        this.lastTextInput = e.target;
        const row = e.target.closest('[data-row-kind]');
        this.lastTextRow = row ? `[data-row-kind="${row.dataset.rowKind}"][data-row-id="${CSS.escape(row.dataset.rowId)}"]` : null;
      }
    });
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        // Esc que fechou a lista de um ui-select (ele chama preventDefault) não fecha a janela
        if (!e.defaultPrevented) this.close();
        return;
      }
      // 22: abas com setas, Home e End (padrão WAI-ARIA)
      const tabBtn = e.target.closest?.('[data-vv-tab]');
      if (tabBtn && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        const ids = [...this.root.querySelectorAll('[data-vv-tab]')].map(b => b.dataset.vvTab);
        const i = ids.indexOf(tabBtn.dataset.vvTab);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1
          : (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
        e.preventDefault();
        this.state.tab = ids[next];
        this.state.query = '';
        this.state.filterDraft = null;
        this.state.pickedId = null;
        this.state.elLimit = 0;
        this.refresh();
        this.root.querySelector(`[data-vv-tab="${ids[next]}"]`)?.focus();
      }
    });
  }

  actionName(kind, path) {
    const what = { layer: 'Camada', label: 'Rótulo', filter: 'Filtro', element: 'Feição' }[kind] || 'Vista';
    if (path === 'visible') return `${what}: visibilidade`;
    return `${what}: gráficos`;
  }

  /**
   * Aplica uma edição à vista do mapa. `committed` reconstrói a linha (ou a aba inteira,
   * quando `full`) e devolve o foco ao mesmo campo.
   */
  edit(row, mutate, actionName, coalesceKey, committed, input = null, full = false) {
    // Arrastar a cor dispara dezenas de 'input' por segundo: aplica só a última de cada quadro
    if (!committed) {
      this._livePending = () => this.applyEdit(row, mutate, actionName, coalesceKey, false, input, full);
      if (!this._liveRaf) {
        this._liveRaf = requestAnimationFrame(() => { this._liveRaf = null; this.flushLive(); });
      }
      return;
    }
    this.cancelLive();
    this.applyEdit(row, mutate, actionName, coalesceKey, committed, input, full);
  }

  /** Aplica a edição ao vivo pendente (se houver) */
  flushLive() {
    const run = this._livePending;
    this._livePending = null;
    if (run) run();
  }

  cancelLive() {
    if (this._liveRaf) cancelAnimationFrame(this._liveRaf);
    this._liveRaf = null;
    this._livePending = null;
  }

  applyEdit(row, mutate, actionName, coalesceKey, committed, input = null, full = false) {
    const item = this.currentItem();
    if (!item) return;
    const tplId = this.state.editTemplateId;
    // No modo de edição do modelo, a mudança vai para o modelo (todos os mapas vinculados)
    const ok = tplId
      ? this.composer.updateTemplateView(tplId, mutate)
      : this.composer.updateMapView(item.id, mutate, actionName, { coalesceKey });
    if (!ok || !committed) return;
    if (tplId || full || !row) { this.refresh(); return; }
    const html = row.dataset.rowKind === 'filter' ? null : PrintVisibilityDialog.rowHtml(this.composer, item, row.dataset.rowKind, row.dataset.rowId);
    if (!html) { this.refresh(); return; }
    const tpl = document.createElement('tbody');
    tpl.innerHTML = html.trim();
    const fresh = tpl.firstElementChild;
    // "Efeitos" aberto continua aberto depois de reconstruir a linha
    const advOpen = row.querySelector('[data-vv-adv]')?.aberto === true;
    row.replaceWith(fresh);
    if (advOpen) { const adv = fresh.querySelector('[data-vv-adv]'); if (adv) adv.aberto = true; }
    if (input?.dataset.gfx) fresh.querySelector(`[data-gfx="${input.dataset.gfx}"]`)?.focus({ preventScroll: true });
    // A faixa "espelha o mapa principal" some na 1ª edição
    this.root.querySelector('.cm-vv-note--info')?.remove();
  }

  runAction(action, el = null) {
    const item = this.currentItem();
    if (!item) return;
    if (action.startsWith('filter-')) { this.runFilterAction(action, el, item); return; }
    if (action.startsWith('tpl-')) { this.runTemplateAction(action, item); return; }
    if (action === 'el-pick') { this.pickOnMap(item); return; }
    if (action === 'el-more') { this.state.elLimit = (this.state.elLimit || ELEMENTS_PAGE) + ELEMENTS_PAGE; this.refresh(); return; }
    const layers = this.composer.layers || [];
    const ops = {
      'show-all': ['Mostrar todas as camadas', (v) => PrintViewEdits.setAllLayersVisible(v, layers, true)],
      'hide-all': ['Ocultar todas as camadas', (v) => PrintViewEdits.setAllLayersVisible(v, layers, false)],
      'copy-project': ['Copiar visibilidade do mapa principal', (v) => PrintViewEdits.copyProjectVisibility(v, layers)],
      'labels-on': ['Ligar rótulos', (v) => layers.forEach(l => PrintViewEdits.setField(v, 'label', l.id, 'show', true))],
      'labels-off': ['Desligar rótulos', (v) => layers.forEach(l => PrintViewEdits.setField(v, 'label', l.id, 'show', false))]
    };
    const op = ops[action];
    if (!op) return;
    this.mutateView(item, op[1], op[0]);
    this.refresh();
  }

  /** Biblioteca de filtros (vale para todas as pranchas) e filtros da vista */
  runFilterAction(action, el, item) {
    const composer = this.composer;
    const filterId = el?.dataset.filterId;
    const def = (composer.library?.filters || []).find(f => f.id === filterId);
    if (action === 'filter-add') {
      const id = this.root.querySelector('[data-vv-add-filter]')?.value;
      if (id) this.mutateView(item, (v) => PrintViewEdits.addFilter(v, id), 'Adicionar filtro à vista');
    } else if (action === 'filter-new') {
      this.state.filterDraft = { id: null, name: '', layerIds: [], query: QueryBuilder.emptyQuery() };
    } else if (action === 'filter-edit' && def) {
      this.state.filterDraft = JSON.parse(JSON.stringify({ layerIds: [], query: QueryBuilder.emptyQuery(), ...def }));
    } else if (action === 'filter-dup' && def) {
      composer.updateLibrary(lib => {
        lib.filters.push({ ...JSON.parse(JSON.stringify(def)), id: `flt-${Date.now().toString(36)}`, name: `${def.name || 'Filtro'} (cópia)` });
      });
    } else if (action === 'filter-delete' && def) {
      confirmarAcao({
        titulo: 'Excluir filtro',
        mensagem: `Excluir o filtro "${def.name || 'Filtro'}" da biblioteca? As vistas que o usam mostram "Filtro excluído" até você tirá-lo de cada uma.`,
        rotuloConfirmar: 'Excluir filtro',
        destrutivo: true
      }).then((ok) => {
        if (!ok) return;
        composer.updateLibrary(lib => { lib.filters = lib.filters.filter(f => f.id !== def.id); });
        this.refresh();
      });
      return;
    } else if (action === 'filter-categories') {
      const get = (k) => this.root.querySelector(`[data-vv-cat="${k}"]`)?.value || '';
      const layerIds = get('layer') ? [get('layer')] : [];
      const built = PrintCategoryFilters.build(composer.features, { field: get('field'), layerIds, palette: get('palette') });
      if (!built.filters.length) {
        UIToast.notificar({ tipo: 'aviso', titulo: 'Sem valores', mensagem: 'Nenhum valor encontrado nesse campo para as camadas escolhidas.', duracao: 3500 });
        return;
      }
      if (!composer.updateLibrary(lib => { lib.filters.push(...built.filters); })) return;
      // Na ordem dos valores (o mais comum no topo), acima dos filtros que já estavam
      this.mutateView(item, (v) => {
        const ids = new Set(built.entries.map(e => e.filterId));
        v.filters = [...built.entries, ...(v.filters || []).filter(f => !ids.has(f.filterId))];
      }, 'Mapa temático');
      if (built.total > built.filters.length) {
        UIToast.notificar({ tipo: 'info', titulo: 'Filtros criados', mensagem: `O campo tem ${built.total} valores; foram criados filtros para os ${built.filters.length} mais comuns.`, duracao: 4500 });
      }
    } else if (action === 'filter-cancel') {
      this.state.filterDraft = null;
    } else if (action === 'filter-save') {
      const draft = this.state.filterDraft;
      if (!draft) return;
      const name = String(draft.name || '').trim();
      const problems = FeatureQuery.validate(draft.query || {});
      if (!name || problems.length) {
        const count = this.root.querySelector('[data-vv-draft-count]');
        if (count) count.textContent = !name ? 'Dê um nome ao filtro.' : problems[0].message;
        return;
      }
      const isNew = !draft.id;
      const saved = { ...draft, id: draft.id || `flt-${Date.now().toString(36)}`, name, layerIds: draft.layerIds || [], query: draft.query };
      const ok = composer.updateLibrary(lib => {
        const i = lib.filters.findIndex(f => f.id === saved.id);
        if (i >= 0) lib.filters[i] = saved;
        else lib.filters.push(saved);
      });
      if (!ok) return;
      // Filtro novo já entra na vista deste mapa (no topo)
      if (isNew) this.mutateView(item, (v) => PrintViewEdits.addFilter(v, saved.id), 'Adicionar filtro à vista');
      this.state.filterDraft = null;
    }
    this.refresh();
  }

  /** Ajustes rápidos de uma feição nesta vista */
  runElementAction(action, featureId) {
    const item = this.currentItem();
    if (!item || !featureId) return;
    const ops = {
      hide: ['Ocultar feição na vista', (v) => PrintViewEdits.setField(v, 'element', featureId, 'visible', false)],
      highlight: ['Destacar feição', (v) => {
        PrintViewEdits.setField(v, 'element', featureId, 'stroke.color', '#ef4444');
        PrintViewEdits.setField(v, 'element', featureId, 'stroke.widthMm', 0.5);
      }],
      halftone: ['Meio-tom na feição', (v) => PrintViewEdits.setField(v, 'element', featureId, 'halftone', true)]
    };
    const op = ops[action];
    if (!op) return;
    this.composer.updateMapView(item.id, op[1], op[0]);
    this.state.pickedId = null;
    this.refresh();
  }

  /** Fecha a janela, espera o clique numa feição do mapa e volta com ela escolhida */
  async pickOnMap(item) {
    this.root.aberto = false;
    let feat = null;
    try {
      feat = await this.composer.pickFeature(item.id, { message: 'Clique numa feição do mapa para ajustá-la nesta vista (Esc cancela).' });
    } catch (e) {
      UIToast.notificar({ tipo: 'erro', titulo: 'Não foi possível escolher', mensagem: 'A escolha no mapa falhou. Tente de novo.', duracao: 3500 });
    } finally {
      this.state.tab = 'elements';
      this.state.pickedId = feat ? feat.id : null;
      this.root.aberto = true;
      this.refresh();
    }
  }

  /** Altera a vista em edição: a do mapa ou, no modo de edição do modelo, a do modelo */
  mutateView(item, mutate, actionName) {
    if (this.state.editTemplateId) return this.composer.updateTemplateView(this.state.editTemplateId, mutate);
    return this.composer.updateMapView(item.id, mutate, actionName);
  }

  /** Modelos de vista: vincular, aplicar uma vez, desvincular, editar, salvar, duplicar, excluir */
  runTemplateAction(action, item) {
    const composer = this.composer;
    const library = composer.library;
    const pick = this.root.querySelector('[data-vv-tpl-pick]')?.value;
    const picked = PrintViewTemplates.find(library, pick);
    const assigned = PrintViewResolver.effectiveView(item, library).template;
    const editing = PrintViewTemplates.find(library, this.state.editTemplateId);

    if (action === 'tpl-assign' && picked) {
      composer.updateMapView(item.id, (v) => PrintViewTemplates.assign(v, picked.id), `Vincular modelo ${picked.name}`);
    } else if (action === 'tpl-apply-once' && picked) {
      composer.updateMapView(item.id, (v, it) => PrintViewTemplates.applyOnce(v, it, picked), `Aplicar modelo ${picked.name}`);
    } else if (action === 'tpl-detach') {
      composer.updateMapView(item.id, (v, it) => PrintViewTemplates.detach(v, it, library), 'Desvincular modelo');
    } else if (action === 'tpl-edit' && assigned && !assigned.builtin) {
      this.state.editTemplateId = assigned.id;
    } else if (action === 'tpl-dup-edit' && assigned) {
      // Modelo pronto: cria uma cópia do projeto, vincula o mapa a ela e abre para editar
      const copy = PrintViewTemplates.duplicate(assigned);
      if (!composer.updateLibrary(lib => { lib.viewTemplates.push(copy); })) return;
      composer.updateMapView(item.id, (v) => PrintViewTemplates.assign(v, copy.id), `Vincular modelo ${copy.name}`);
      this.state.editTemplateId = copy.id;
    } else if (action === 'tpl-save-as') {
      solicitarTexto({ titulo: 'Salvar como modelo de vista', rotuloCampo: 'Nome do modelo', valorInicial: `${item.name || 'Mapa'} — modelo`, rotuloConfirmar: 'Salvar modelo' })
        .then((name) => { if (name) this.saveViewAsTemplate(item, name); });
      return;
    } else if (action === 'tpl-dup' && editing) {
      const copy = PrintViewTemplates.duplicate(editing);
      if (!composer.updateLibrary(lib => { lib.viewTemplates.push(copy); })) return;
      this.state.editTemplateId = copy.id;
    } else if (action === 'tpl-rename' && editing && !editing.builtin) {
      solicitarTexto({ titulo: 'Renomear modelo', rotuloCampo: 'Nome do modelo', valorInicial: editing.name, rotuloConfirmar: 'Renomear modelo' }).then((name) => {
        if (!name) return;
        composer.updateTemplateView(editing.id, (v, t) => { t.name = name; });
        this.refresh();
      });
      return;
    } else if (action === 'tpl-delete' && editing && !editing.builtin) {
      const sm = composer.sheetsManager;
      const uses = PrintViewTemplates.usage(editing.id, sm?.sheets || [], sm?.activeSheetId, composer.items);
      confirmarAcao({
        titulo: 'Excluir modelo de vista',
        mensagem: `Excluir o modelo "${editing.name}"?${uses ? ` ${uses} mapa(s) vinculado(s) passam a valer sozinhos, com a configuração do próprio mapa.` : ''}`,
        rotuloConfirmar: 'Excluir modelo',
        destrutivo: true
      }).then((ok) => {
        if (!ok) return;
        composer.updateLibrary(lib => { lib.viewTemplates = lib.viewTemplates.filter(t => t.id !== editing.id); });
        this.state.editTemplateId = null;
        this.refresh();
      });
      return;
    } else if (action === 'tpl-exit') {
      this.state.editTemplateId = null;
    }
    this.refresh();
  }

  /** Salva a vista efetiva do mapa como modelo do projeto e vincula o mapa a ele */
  saveViewAsTemplate(item, name) {
    const composer = this.composer;
    const effective = PrintViewResolver.effectiveView(item, composer.library);
    const tpl = PrintViewTemplates.fromView(effective, name);
    // Mapa que espelha o projeto: as camadas desligadas no projeto entram no modelo, senão reapareceriam ao vincular
    if (effective.followProject) {
      (composer.layers || []).forEach(l => {
        if (l.visible === false) tpl.view.layers[l.id] = { ...(tpl.view.layers[l.id] || {}), visible: false };
      });
    }
    if (!composer.updateLibrary(lib => { lib.viewTemplates.push(tpl); })) return;
    composer.updateMapView(item.id, (v) => PrintViewTemplates.assign(v, tpl.id), `Vincular modelo ${tpl.name}`);
    this.refresh();
  }

  /** Contagem ao vivo do filtro em edição */
  updateDraftCount() {
    const el = this.root?.querySelector('[data-vv-draft-count]');
    if (el && this.state.filterDraft) {
      el.textContent = `${PrintVisibilityDialog.filterMatches(this.state.filterDraft, this.composer).length} feição(ões) casam`;
    }
  }

  /** Insere {campo} no texto de rótulo em foco (ou no último usado) */
  insertField(field) {
    // Depois de reconstruir a janela o campo antigo some: acha o equivalente pela linha
    const last = this.lastTextInput && this.root.contains(this.lastTextInput)
      ? this.lastTextInput
      : (this.lastTextRow ? this.root.querySelector(`${this.lastTextRow} [data-gfx="text"]:not(:disabled)`) : null);
    const input = last || this.root.querySelector('[data-gfx="text"]:not(:disabled)');
    if (!input || input.disabled) return;
    const token = `{${field}}`;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + token + input.value.slice(end);
    input.focus();
    input.setSelectionRange(start + token.length, start + token.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  applySearch() {
    if (!this.root) return;
    const q = (this.state.query || '').trim().toLowerCase();
    const input = this.root.querySelector('[data-vv-search]');
    if (input && input.value !== this.state.query) input.value = this.state.query;
    this.root.querySelectorAll('.cm-vv-row[data-name]').forEach(r => {
      r.hidden = Boolean(q) && !r.dataset.name.includes(q);
    });
  }
}
