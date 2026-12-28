/* ==========================================================================
   ConecteMapas - AdvancedSearchPanel
   Janela flutuante de Busca Avançada: construtor visual de critérios (E/OU/NÃO,
   grupos aninhados), contagem ao vivo, filtros salvos inline com confirmação,
   seleção de resultados e ações em lote. A lógica de consulta fica em
   FeatureQuery e as mutações em BatchActions.
   ========================================================================== */

import './AdvancedSearchPanel.css';
import { FeatureQuery } from '../../services/FeatureQuery.js';
import { QueryBuilder } from './QueryBuilder.js';

const MAX_LIVE_HIGHLIGHT = 2000;
const STORAGE_PREFIX = 'cm-adv-search:';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Persistência local de filtros salvos por projeto. */
const SavedFilters = {
  key(app) { return STORAGE_PREFIX + (app?.projectId || 'projeto_padrao'); },
  load(app) {
    try {
      const list = JSON.parse(localStorage.getItem(this.key(app)) || '[]');
      return Array.isArray(list) ? list : [];
    } catch { return []; }
  },
  store(app, list) {
    try { localStorage.setItem(this.key(app), JSON.stringify(list)); } catch { /* armazenamento indisponível */ }
  },
  save(app, name, scope, query) {
    const list = this.load(app).filter(s => s.name !== name);
    list.push({ name, scope, query: JSON.parse(JSON.stringify(query)) });
    this.store(app, list);
  },
  remove(app, index) {
    const list = this.load(app);
    if (index < 0 || index >= list.length) return;
    list.splice(index, 1);
    this.store(app, list);
  }
};

export class AdvancedSearchPanel {
  /**
   * @param {Object} options
   * @param {Function} options.getApp retorna o app (features, layers, mapEngine...)
   * @param {Object} options.actions { select(ids, mode), zoom(ids), showInTable(ids), moveToLayer(ids, layerId, opts),
   *   applyColors(ids, colors), setLocked(ids, bool), setVisible(ids, bool), remove(ids) }
   */
  constructor(options = {}) {
    this.getApp = options.getApp || (() => null);
    this.actions = options.actions || {};
    this.root = null;
    this.query = AdvancedSearchPanel.emptyQuery();
    this.scope = 'all';
    this.liveHighlight = false;
    this.results = { ids: [], total: 0 };
    this._selectedSavedIndex = '';
    this._savePromptOpen = false;
    this._deleteConfirmIndex = null;
    this._timer = null;
    this._refreshTimer = null;
    this._runToken = 0;
    this.builder = new QueryBuilder({
      getQuery: () => this.query,
      onChange: (structural) => (structural ? this._rerender() : this._scheduleRun())
    });
  }

  static emptyQuery() {
    return QueryBuilder.emptyQuery();
  }

  static emptyCriterion() {
    return QueryBuilder.emptyCriterion();
  }

  get isOpen() {
    return !!this.root && this.root.style.display !== 'none';
  }

  toggle() { this.isOpen ? this.close() : this.open(); }

  open() {
    if (!this.root) {
      this.root = document.createElement('div');
      this.root.id = 'cm-adv-search';
      this.root.className = 'cm-adv-window';
      document.body.appendChild(this.root);
      this._bind();
    }
    this.root.style.display = 'flex';
    this.render();
    this.runNow({ highlight: false });
    setTimeout(() => this.root?.querySelector('[data-role="value"]')?.focus(), 30);
  }

  close() {
    this._savePromptOpen = false;
    this._deleteConfirmIndex = null;
    if (this.root) this.root.style.display = 'none';
  }

  /** Chamado quando feições ou camadas mudam, mantendo contagem e listas em dia. */
  refresh() {
    if (!this.isOpen) return;
    clearTimeout(this._refreshTimer);
    this._refreshTimer = setTimeout(() => {
      if (!this.isOpen) return;
      this._renderKeepingState();
      this.runNow({ highlight: false });
    }, 60);
  }

  /** Redesenha o painel preservando foco, cursor e rolagem. */
  _renderKeepingState() {
    const root = this.root;
    if (!root) return this.render();
    const fields = () => [...root.querySelectorAll('input, select, textarea, button, ui-botao-primario')];
    const active = document.activeElement;
    const idx = active && root.contains(active) ? fields().indexOf(active) : -1;
    const caret = idx >= 0 && typeof active.selectionStart === 'number'
      ? [active.selectionStart, active.selectionEnd] : null;
    const body = root.querySelector('.cm-adv-body');
    const scroll = body ? body.scrollTop : 0;
    this.render();
    const nb = root.querySelector('.cm-adv-body');
    if (nb) nb.scrollTop = scroll;
    if (idx >= 0) {
      const el = fields()[idx];
      if (el) {
        el.focus({ preventScroll: true });
        if (caret) { try { el.setSelectionRange(caret[0], caret[1]); } catch (_) { /* tipo sem cursor */ } }
      }
    }
  }

  _hasActiveCriteria(node = this.query) {
    return QueryBuilder.hasActiveCriteria(node);
  }

  // ---------- Renderização ----------

  render() {
    const app = this.getApp();
    if (!app || !this.root) return;
    const layers = app.layers || [];
    const targetLayers = layers.filter(l => !l.isGroup);
    const readOnly = document.body.classList.contains('cm-readonly');
    const saved = SavedFilters.load(app);
    const hasSelectedSaved = this._selectedSavedIndex !== '' && !!saved[Number(this._selectedSavedIndex)];
    const confirmingDelete = this._deleteConfirmIndex !== null && !!saved[this._deleteConfirmIndex];

    this.root.innerHTML = `
      <div class="cm-adv-header" data-role="drag">
        <span class="cm-adv-title">Busca avançada</span>
        <ui-botao-primario inline variante="ghost" data-act="close" title="Fechar (Esc)" aria-label="Fechar busca avançada" class="cm-adv-close">×</ui-botao-primario>
      </div>
      <div class="cm-adv-body">
        <div class="cm-adv-section">
          <div class="cm-adv-row cm-adv-toprow">
            <span class="cm-adv-lbl">Buscar em</span>
            <select id="cm-adv-scope" class="cm-native-select" data-role="scope" aria-label="Escopo da busca">
              <option value="all" ${this.scope === 'all' ? 'selected' : ''}>Todo o projeto</option>
              <option value="visible" ${this.scope === 'visible' ? 'selected' : ''}>Só camadas visíveis</option>
              <option value="activeLayer" ${this.scope === 'activeLayer' ? 'selected' : ''}>Só a camada ativa</option>
            </select>
            <select class="cm-native-select cm-adv-saved-select" data-role="saved" aria-label="Filtros salvos">
              <option value="">Filtros salvos</option>
              ${saved.map((s, i) => `<option value="${i}" ${String(i) === String(this._selectedSavedIndex) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
            </select>
            <ui-botao-primario inline variante="secundario" data-act="open-save" title="Salvar esta busca">Salvar</ui-botao-primario>
            <ui-botao-primario inline variante="ghost" data-act="ask-del-filter" title="Excluir filtro salvo" ${hasSelectedSaved ? '' : 'disabled'}>Excluir</ui-botao-primario>
          </div>
          ${this._savePromptOpen ? `
          <div class="cm-adv-inline-confirm">
            <input class="cm-adv-input" type="text" data-role="save-name" placeholder="Nome do filtro" aria-label="Nome do filtro" maxlength="60">
            <ui-botao-primario inline variante="primary" data-act="confirm-save">Confirmar</ui-botao-primario>
            <ui-botao-primario inline variante="ghost" data-act="cancel-save">Cancelar</ui-botao-primario>
          </div>` : ''}
          ${confirmingDelete ? `
          <div class="cm-adv-inline-confirm cm-adv-inline-danger">
            <span class="cm-adv-confirm-text">Excluir o filtro "${esc(saved[this._deleteConfirmIndex].name)}"?</span>
            <ui-botao-primario inline variante="primary" data-act="confirm-del-filter" class="cm-adv-danger-btn">Excluir</ui-botao-primario>
            <ui-botao-primario inline variante="ghost" data-act="cancel-del-filter">Cancelar</ui-botao-primario>
          </div>` : ''}
        </div>

        <div class="cm-adv-section">
          <div class="cm-adv-query">${this.builder.render(app)}</div>
          <div class="cm-adv-resultbar">
            <span class="cm-adv-count" id="cm-adv-count" aria-live="polite"></span>
            <div class="cm-adv-check-wrap" title="Seleciona os resultados no mapa enquanto você edita a busca (até ${MAX_LIVE_HIGHLIGHT} feições)">
              <input id="cm-adv-live" type="checkbox" data-role="live" ${this.liveHighlight ? 'checked' : ''}>
              <label for="cm-adv-live">Destacar ao digitar</label>
            </div>
          </div>
          <div class="cm-adv-errors" id="cm-adv-errors" aria-live="polite"></div>
        </div>

        <div class="cm-adv-section">
          <span class="cm-adv-section-title">Seleção e visualização</span>
          <div class="cm-adv-row">
            <ui-botao-primario inline variante="primary" data-act="select" data-needs-results="1">Selecionar</ui-botao-primario>
            <ui-botao-primario inline variante="secundario" data-act="select-add" data-needs-results="1">+ À seleção</ui-botao-primario>
            <ui-botao-primario inline variante="secundario" data-act="select-sub" data-needs-results="1">− Da seleção</ui-botao-primario>
            <ui-botao-primario inline variante="secundario" data-act="zoom" data-needs-results="1">Zoom</ui-botao-primario>
            <ui-botao-primario inline variante="secundario" data-act="table" data-needs-results="1" title="Mostrar só os resultados na Tabela de Atributos">Ver na tabela</ui-botao-primario>
          </div>
        </div>

        <div class="cm-adv-section">
          <span class="cm-adv-section-title">Mover para camada</span>
          <div class="cm-adv-row">
            <select class="cm-native-select cm-adv-layer-select" data-role="target-layer" aria-label="Camada de destino" ${readOnly || targetLayers.length === 0 ? 'disabled' : ''}>
              ${targetLayers.length
                ? targetLayers.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')
                : '<option value="">Nenhuma camada disponível</option>'}
            </select>
            <div class="cm-adv-check-wrap">
              <input id="cm-adv-inherit" type="checkbox" data-role="inherit" ${readOnly || targetLayers.length === 0 ? 'disabled' : ''}>
              <label for="cm-adv-inherit">Adotar cor da camada</label>
            </div>
            <ui-botao-primario inline variante="primary" data-act="move" data-needs-results="1" data-needs-write="1" data-needs-layer="1">Mover</ui-botao-primario>
          </div>
        </div>

        <div class="cm-adv-section">
          <span class="cm-adv-section-title">Aplicar cores</span>
          <div class="cm-adv-row">
            <div class="cm-adv-check-wrap">
              <input id="cm-adv-use-fill" type="checkbox" data-role="use-fill" checked ${readOnly ? 'disabled' : ''}>
              <label for="cm-adv-use-fill">Preenchimento</label>
              <input type="color" data-role="fill" value="#00e08a" aria-label="Cor de preenchimento" ${readOnly ? 'disabled' : ''}>
            </div>
            <div class="cm-adv-check-wrap">
              <input id="cm-adv-use-stroke" type="checkbox" data-role="use-stroke" checked ${readOnly ? 'disabled' : ''}>
              <label for="cm-adv-use-stroke">Traço</label>
              <input type="color" data-role="stroke" value="#ffffff" aria-label="Cor do traço" ${readOnly ? 'disabled' : ''}>
            </div>
            <ui-botao-primario inline variante="primary" data-act="paint" data-needs-results="1" data-needs-write="1">Aplicar</ui-botao-primario>
          </div>
        </div>

        <div class="cm-adv-section">
          <span class="cm-adv-section-title">Outras ações</span>
          <div class="cm-adv-row">
            <ui-botao-primario inline variante="secundario" data-act="lock" data-needs-results="1" data-needs-write="1">Bloquear</ui-botao-primario>
            <ui-botao-primario inline variante="secundario" data-act="unlock" data-needs-results="1" data-needs-write="1">Desbloquear</ui-botao-primario>
            <ui-botao-primario inline variante="secundario" data-act="hide" data-needs-results="1" data-needs-write="1">Ocultar</ui-botao-primario>
            <ui-botao-primario inline variante="secundario" data-act="show" data-needs-results="1" data-needs-write="1">Mostrar</ui-botao-primario>
            <ui-botao-primario inline variante="ghost" data-act="delete" data-needs-results="1" data-needs-write="1" class="cm-adv-danger-text">Excluir</ui-botao-primario>
          </div>
        </div>
      </div>`;
    this._updateResultUi();
  }

  // ---------- Execução ----------

  _scheduleRun() {
    clearTimeout(this._timer);
    const n = this.getApp()?.features?.length || 0;
    this._timer = setTimeout(() => this.runNow(), n > 50000 ? 400 : n > 10000 ? 250 : 140);
  }

  /** Executa em fatias; uma nova execução cancela a anterior para não travar a digitação. */
  async runNow({ highlight = true } = {}) {
    clearTimeout(this._timer);
    const app = this.getApp();
    if (!app) return;
    const token = ++this._runToken;
    const total = app.features?.length || 0;
    if (total > 5000) this._setCount('Buscando...');
    const r = await FeatureQuery.runAsync(app.features, this.query, {
      layers: app.layers, scope: this.scope, activeLayerId: app.activeLayerId,
      isCancelled: () => token !== this._runToken || !this.root
    });
    if (!r || token !== this._runToken) return;
    this.results = { ids: r.ids, total: r.total };
    this._updateResultUi();
    if (highlight && this.liveHighlight && this._hasActiveCriteria() && r.ids.length <= MAX_LIVE_HIGHLIGHT && this.actions.select) {
      this.actions.select(r.ids, 'replace', { silent: true });
    }
  }

  _setCount(text) {
    const el = this.root?.querySelector('#cm-adv-count');
    if (el) el.textContent = text;
  }

  _setDisabled(el, disabled) {
    el.disabled = disabled;
    if (disabled) el.setAttribute('disabled', '');
    else el.removeAttribute('disabled');
  }

  _updateResultUi() {
    if (!this.root) return;
    const app = this.getApp();
    const n = this.results.ids.length;
    const readOnly = document.body.classList.contains('cm-readonly');
    const hasTargetLayer = (app?.layers || []).some(l => !l.isGroup);
    const countEl = this.root.querySelector('#cm-adv-count');
    if (countEl) countEl.textContent = `${n.toLocaleString('pt-BR')} de ${this.results.total.toLocaleString('pt-BR')} feições`;
    const errors = FeatureQuery.validate(this.query);
    const errEl = this.root.querySelector('#cm-adv-errors');
    if (errEl) errEl.innerHTML = errors.map(e => `<div>${esc(e.message)}</div>`).join('');
    this.root.querySelectorAll('[data-needs-results]').forEach(btn => {
      const blocked = n === 0
        || (btn.hasAttribute('data-needs-write') && readOnly)
        || (btn.hasAttribute('data-needs-layer') && !hasTargetLayer);
      this._setDisabled(btn, blocked);
    });
  }

  async _doAction(act) {
    const ids = this.results.ids.slice();
    if (ids.length === 0) return;
    const q = (sel) => this.root.querySelector(sel);
    const a = this.actions;
    switch (act) {
      case 'select': return a.select?.(ids, 'replace');
      case 'select-add': return a.select?.(ids, 'add');
      case 'select-sub': return a.select?.(ids, 'subtract');
      case 'zoom': return a.zoom?.(ids);
      case 'table': return a.showInTable?.(ids);
      case 'move': {
        const layerId = q('[data-role="target-layer"]')?.value;
        if (!layerId) return null;
        return this._afterBatch(a.moveToLayer?.(ids, layerId, { inheritColor: !!q('[data-role="inherit"]')?.checked }));
      }
      case 'paint': {
        const colors = {};
        if (q('[data-role="use-fill"]')?.checked) colors.fillColor = q('[data-role="fill"]').value;
        if (q('[data-role="use-stroke"]')?.checked) colors.strokeColor = q('[data-role="stroke"]').value;
        return this._afterBatch(a.applyColors?.(ids, colors));
      }
      case 'lock': return this._afterBatch(a.setLocked?.(ids, true));
      case 'unlock': return this._afterBatch(a.setLocked?.(ids, false));
      case 'hide': return this._afterBatch(a.setVisible?.(ids, false));
      case 'show': return this._afterBatch(a.setVisible?.(ids, true));
      case 'delete': return this._afterBatch(a.remove?.(ids));
      default: return null;
    }
  }

  _afterBatch() {
    this.render();
    this.runNow({ highlight: false });
  }

  // ---------- Eventos ----------

  _bind() {
    const root = this.root;

    root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn || btn.disabled || btn.hasAttribute('disabled')) return;
      const act = btn.dataset.act;
      if (act === 'close') return this.close();
      if (this.builder.handleClick(e)) return;
      if (act === 'open-save') return this._openSavePrompt();
      if (act === 'cancel-save') { this._savePromptOpen = false; return this.render(); }
      if (act === 'confirm-save') return this._confirmSaveFilter();
      if (act === 'ask-del-filter') return this._askDeleteFilter();
      if (act === 'cancel-del-filter') { this._deleteConfirmIndex = null; return this.render(); }
      if (act === 'confirm-del-filter') return this._confirmDeleteFilter();
      this._doAction(act);
    });

    root.addEventListener('change', (e) => {
      const t = e.target;
      const role = t.dataset.role;
      if (role === 'scope') { this.scope = t.value; return this.runNow(); }
      if (role === 'live') { this.liveHighlight = t.checked; return this.runNow(); }
      if (role === 'saved') return this._loadFilter(t.value);
      this.builder.handleChange(e);
    });

    root.addEventListener('input', (e) => this.builder.handleInput(e));

    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (this._savePromptOpen) { this._savePromptOpen = false; return this.render(); }
        if (this._deleteConfirmIndex !== null) { this._deleteConfirmIndex = null; return this.render(); }
        this.close();
      } else if (e.key === 'Enter' && e.target.matches('[data-role="save-name"]')) {
        e.preventDefault();
        this._confirmSaveFilter();
      } else if (e.key === 'Enter' && e.target.matches('.cm-adv-input')) {
        e.preventDefault();
        this._doAction('select');
      }
    });

    this._makeDraggable();
  }

  _rerender() {
    this.render();
    this._scheduleRun();
  }

  // ---------- Filtros salvos (inline, sem prompt nativo) ----------

  _openSavePrompt() {
    this._deleteConfirmIndex = null;
    this._savePromptOpen = true;
    this.render();
    setTimeout(() => this.root?.querySelector('[data-role="save-name"]')?.focus(), 20);
  }

  _confirmSaveFilter() {
    const input = this.root?.querySelector('[data-role="save-name"]');
    const name = (input?.value || '').trim();
    if (!name) {
      input?.focus();
      return;
    }
    const app = this.getApp();
    SavedFilters.save(app, name, this.scope, this.query);
    const list = SavedFilters.load(app);
    const idx = list.findIndex(s => s.name === name);
    this._selectedSavedIndex = idx >= 0 ? String(idx) : '';
    this._savePromptOpen = false;
    this.render();
  }

  _loadFilter(index) {
    this._deleteConfirmIndex = null;
    this._selectedSavedIndex = index;
    if (index === '') return this.render();
    const app = this.getApp();
    const item = SavedFilters.load(app)[Number(index)];
    if (!item) return;
    this.query = JSON.parse(JSON.stringify(item.query));
    this.scope = item.scope || 'all';
    this.render();
    this.runNow({ highlight: false });
  }

  _askDeleteFilter() {
    if (this._selectedSavedIndex === '') return;
    this._savePromptOpen = false;
    this._deleteConfirmIndex = Number(this._selectedSavedIndex);
    this.render();
  }

  _confirmDeleteFilter() {
    if (this._deleteConfirmIndex === null) return;
    SavedFilters.remove(this.getApp(), this._deleteConfirmIndex);
    this._deleteConfirmIndex = null;
    this._selectedSavedIndex = '';
    this.render();
  }

  _makeDraggable() {
    const win = this.root;
    win.addEventListener('mousedown', (e) => {
      const handle = e.target.closest('[data-role="drag"]');
      if (!handle || e.target.closest('button, ui-botao-primario')) return;
      const rect = win.getBoundingClientRect();
      const dx = e.clientX - rect.left;
      const dy = e.clientY - rect.top;
      win.style.right = 'auto';
      const move = (ev) => {
        win.style.left = `${Math.max(0, Math.min(window.innerWidth - win.offsetWidth, ev.clientX - dx))}px`;
        win.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dy))}px`;
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  }

  destroy() {
    clearTimeout(this._timer);
    clearTimeout(this._refreshTimer);
    this.root?.remove();
    this.root = null;
  }
}
