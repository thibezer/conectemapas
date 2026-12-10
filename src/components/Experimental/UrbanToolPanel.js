/* ==========================================================================
   ConecteMapas - UrbanToolPanel (Experimental)
   Janela flutuante arrastável para configurar geração de quadras, lotes,
   ruas por eixo e sinalização vertical/horizontal.
   ========================================================================== */

import './UrbanToolPanel.css';
import { TRAFFIC_SIGN_CATALOG, VEGETATION_CATALOG } from '../../services/UrbanGenerator.js';
import { CROSSWALK_DEPTHS, nearestCrosswalkDepth } from '../../services/UrbanBlocks.js';

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const MODE_STATUS = {
  block: 'Desenhando quadra: clique para marcar os vértices e dê duplo clique para concluir. Esc sai.',
  street: 'Traçando rua: clique para marcar o eixo e dê duplo clique para concluir. Esc sai.',
  sign: 'Inserindo placa: clique no mapa onde ela deve ficar. Esc sai.',
  crosswalk: 'Faixa de pedestres: marque dois pontos atravessando a rua. Esc sai.',
  plant: 'Inserindo vegetação: clique no mapa onde ela deve ficar (um clique por planta). Esc sai.',
  corner: 'Ajustando esquina: clique perto do canto (meio-fio ou alinhamento) para aplicar o raio. Esc sai.'
};

const CORNER_SHAPE_OPTIONS = [['arco', 'Arco'], ['chanfro', 'Chanfro'], ['vivo', 'Canto vivo']];

const getPath = (obj, path) => String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

const TIPO_LABEL = { rua: 'Rua', faixa: 'Faixa de Pedestres', quadra: 'Quadra', placa: 'Placa', vegetacao: 'Vegetação' };

/** Campos editáveis (aba Propriedades) por tipo de elemento paramétrico. */
function propFields(info) {
  const p = info.params || {};
  switch (info.tipo) {
    case 'rua':
      return [
        { key: 'streetName', label: 'Nome da Via', type: 'text', full: true },
        { key: 'roadWidth', label: 'Pista de rolamento (m)', type: 'number', min: 2, max: 60, step: 0.5 },
        { key: 'sidewalkWidth', label: 'Calçada cada lado (m)', type: 'number', min: 0, max: 15, step: 0.5 },
        { key: 'includeCenterline', label: 'Eixo tracejado na Sinalização', type: 'check', full: true }
      ];
    case 'faixa':
      return [{ key: 'crosswalkDepth', label: 'Profundidade da faixa (m)', type: 'select', full: true, options: CROSSWALK_DEPTHS.map((d) => [String(d), `${d} m`]) }];
    case 'placa':
      return [
        { key: 'signType', label: 'Tipo de placa', type: 'select', full: true,
          options: Object.entries(TRAFFIC_SIGN_CATALOG).map(([v, spec]) => [v, spec.label]) },
        { key: 'detail', label: 'Complemento', type: 'text' },
        { key: 'rotation', label: 'Orientação (°)', type: 'number', min: 0, max: 360, step: 15 }
      ];
    case 'vegetacao':
      return [
        { key: 'plantType', label: 'Tipo de vegetação', type: 'select', full: true,
          options: Object.entries(VEGETATION_CATALOG).map(([v, spec]) => [v, spec.label]) },
        { key: 'diameter', label: 'Diâmetro da copa (m)', type: 'number', min: 0.3, max: 40, step: 0.5, full: true }
      ];
    case 'quadra': {
      const fields = [{ key: 'quadra', label: 'Código da Quadra', type: 'text', full: true }];
      const s = p.subdivisao;
      if (s) {
        const valKey = s.lotMode === 'count' ? 'lotCount' : s.lotMode === 'area' ? 'targetAreaM2' : 'frontageMeters';
        fields.push(
          { key: 'subdivisao.lotMode', label: 'Critério de divisão', type: 'select',
            options: [['frontage', 'Por Testada (m)'], ['count', 'Por Quantidade'], ['area', 'Por Área (m²)']] },
          { key: `subdivisao.${valKey}`, label: s.lotMode === 'count' ? 'Quantidade de lotes' : s.lotMode === 'area' ? 'Área alvo (m²)' : 'Testada mínima (m)',
            type: 'number', min: s.lotMode === 'area' ? 20 : s.lotMode === 'count' ? 1 : 2, step: 1 },
          { key: 'subdivisao.orientationMode', label: 'Orientação', type: 'select', options: [['auto', 'Automática'], ['manual', 'Ângulo manual']] },
          { key: 'subdivisao.customAngle', label: 'Ângulo (°)', type: 'number', min: -180, max: 180, step: 1, disabled: s.orientationMode !== 'manual' },
          { key: 'subdivisao.startNumber', label: 'Nº inicial', type: 'number', min: 1, step: 1 },
          { key: 'subdivisao.prefix', label: 'Prefixo do lote', type: 'text' },
          { key: 'subdivisao.doubleFront', label: 'Duas fileiras (frente e fundo)', type: 'check', full: true }
        );
      }
      return fields;
    }
    default:
      return [];
  }
}

export class UrbanToolPanel {
  /**
   * @param {Object} options
   * @param {Function} options.onAction Callback (actionName, params)
   * @param {Function} [options.onClose]
   * @param {Function} [options.getContext] Retorna { activeMode, hasPolygonSelected, hasLineSelected }
   */
  constructor(options = {}) {
    this.onAction = options.onAction || (() => {});
    this.onClose = options.onClose || (() => {});
    this.onPropertyEdit = options.onPropertyEdit || (() => {});
    this.getContext = options.getContext || (() => ({}));

    this.root = null;
    this.activeTab = 'lotes';
    this.params = {
      // Quadras & Lotes
      blockCode: 'Q-01',
      lotMode: 'frontage', // 'frontage' | 'count' | 'area'
      frontageMeters: 12,
      lotCount: 8,
      targetAreaM2: 300,
      doubleFront: true,
      orientation: 'auto',
      customAngle: 0,
      lotPrefix: 'Lote',
      startNumber: 1,
      // Ruas
      streetName: 'Rua A',
      roadWidth: 9,
      sidewalkWidth: 2.5,
      includeCenterline: true,
      // Esquina ajustada à mão (modo "Ajustar esquina")
      cornerRadius: 6,
      cornerShape: 'arco',
      cornerTarget: 'pista',
      // Sinalização
      signType: 'pare',
      signDetail: '',
      signRotation: 0,
      crosswalkDepth: 3.0,
      // Vegetação
      plantType: 'arvore_copa',
      plantDiameter: VEGETATION_CATALOG.arvore_copa.diameter
    };
    this._defaults = { ...this.params };
  }

  /** Troca de aba (re-renderiza se o painel estiver aberto). */
  setTab(tab) {
    if (this.activeTab === tab) return;
    this.activeTab = tab;
    if (this.isOpen) this.render();
  }

  /** Atualiza um parâmetro por código (ex.: próximo código de quadra) e reflete no campo. */
  setParam(key, value) {
    this.params[key] = value;
    if (!this.isOpen) return;
    const el = this.root.querySelector(`[data-param="${key}"]`);
    if (el && el !== document.activeElement) el.value = value;
  }

  /** Mantém o painel dentro da janela (após arrastar, redimensionar ou abrir). */
  _clampToViewport() {
    if (!this.root || !this.root.style.left) return;
    const rect = this.root.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - 48);
    this.root.style.left = `${Math.min(maxLeft, Math.max(8, rect.left))}px`;
    this.root.style.top = `${Math.min(maxTop, Math.max(8, rect.top))}px`;
  }

  get isOpen() {
    return !!this.root && this.root.style.display !== 'none';
  }

  toggle() {
    this.isOpen ? this.close() : this.open();
  }

  open() {
    if (!this.root) {
      this.root = document.createElement('div');
      this.root.id = 'cm-urban-studio';
      this.root.className = 'cm-urb-window';
      this.root.setAttribute('role', 'dialog');
      this.root.setAttribute('aria-label', 'Estúdio Urbano');
      document.body.appendChild(this.root);
      this._bindEvents();
    }
    this.root.style.display = 'flex';
    this.render();
    this._clampToViewport();
  }

  close() {
    if (this.root) this.root.style.display = 'none';
    this.onClose();
  }

  refresh() {
    if (!this.isOpen || !this.root) return;
    const sel = (this.getContext() || {}).selection || null;
    const structSig = sel ? `${sel.groupId}|${sel.tipo}|${sel.params?.subdivisao ? `${sel.params.subdivisao.lotMode}|${sel.params.subdivisao.orientationMode}` : '-'}|${sel.locked}` : '';
    const groupChanged = (sel?.groupId || '') !== (this._lastSelGroup || '');
    this._lastSelGroup = sel?.groupId || '';
    // Selecionou um elemento urbano e não está desenhando: mostra suas propriedades
    const ctx = this.getContext() || {};
    if (sel && groupChanged && !ctx.activeMode && this.activeTab !== 'props') {
      this.activeTab = 'props';
      this._propsSig = structSig;
      this.render();
      return;
    }
    if (this.activeTab === 'props') {
      if (structSig !== this._propsSig) {
        this.render();
        return;
      }
      this._syncPropValues(sel);
    }
    this._syncButtonStates();
  }

  /** Atualiza valores dos campos sem recriar (mantém o foco enquanto o usuário edita). */
  _syncPropValues(sel) {
    if (!sel || !this.root) return;
    this.root.querySelectorAll('[data-prop]').forEach((el) => {
      if (el === document.activeElement) return;
      const v = getPath(sel.params, el.dataset.prop);
      if (el.type === 'checkbox') el.checked = v !== false && !!v;
      else if (v !== undefined) el.value = v;
    });
  }

  _syncButtonStates() {
    if (!this.root) return;
    const ctx = this.getContext() || {};
    const ro = !!ctx.readOnly;
    const setBtn = (act, { active = false, disabled = false, text = null } = {}) => {
      const el = this.root.querySelector(`[data-act="${act}"]`);
      if (!el) return;
      el.classList.toggle('active', !!active);
      if (/^(draw-|place-)/.test(act)) el.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (disabled || ro) el.setAttribute('disabled', '');
      else el.removeAttribute('disabled');
      if (text !== null) el.textContent = text;
    };
    setBtn('draw-block', {
      active: ctx.activeMode === 'block',
      text: ctx.activeMode === 'block' ? 'Desenhando Quadra…' : 'Desenhar Quadra'
    });
    setBtn('subdivide-lots', { disabled: !ctx.hasPolygonSelected });
    const status = this.root.querySelector('[data-role="status"]');
    if (status) {
      const msg = ro ? 'Projeto somente leitura: ferramentas desativadas.' : (MODE_STATUS[ctx.activeMode] || '');
      status.textContent = msg;
      status.hidden = !msg;
    }
    setBtn('draw-street', {
      active: ctx.activeMode === 'street',
      text: ctx.activeMode === 'street' ? 'Traçando Rua…' : 'Traçar Nova Rua'
    });
    setBtn('convert-street', { disabled: !ctx.hasLineSelected });
    if (this.root.querySelector('[data-act="adjust-corner"]')) {
      const noStreets = !ctx.network?.hasStreets;
      setBtn('adjust-corner', {
        active: ctx.activeMode === 'corner',
        disabled: noStreets,
        text: ctx.activeMode === 'corner' ? 'Clicando Esquina…' : 'Ajustar Esquina'
      });
      setBtn('rebuild-network', { disabled: noStreets });
      setBtn('freeze-network', { disabled: noStreets });
      const cfg = ctx.network?.config;
      const nAdj = Array.isArray(cfg?.ajustes) ? cfg.ajustes.length : 0;
      setBtn('clear-corners', { disabled: nAdj === 0, text: `Limpar Ajustes${nAdj ? ` (${nAdj})` : ''}` });
      // valores da rede (desfazer, outro operador): sem mexer no campo em edição
      this.root.querySelectorAll('[data-net]').forEach((el) => {
        if (el === document.activeElement || !cfg) return;
        const v = cfg[el.dataset.net];
        if (v !== undefined) el.value = String(v);
        if (noStreets) el.setAttribute('disabled', '');
        else el.removeAttribute('disabled');
      });
    }
    setBtn('place-sign', {
      active: ctx.activeMode === 'sign',
      text: ctx.activeMode === 'sign' ? 'Clicando Placa…' : 'Inserir Placa'
    });
    setBtn('place-plant', {
      active: ctx.activeMode === 'plant',
      text: ctx.activeMode === 'plant' ? 'Clicando no Mapa…' : 'Inserir Vegetação'
    });
    setBtn('place-crosswalk', {
      active: ctx.activeMode === 'crosswalk',
      text: ctx.activeMode === 'crosswalk' ? 'Desenhando Faixa…' : 'Faixa Pedestres'
    });
  }

  getParams() {
    return {
      ...this.params,
      orientationValue: this.params.orientation === 'manual' ? Number(this.params.customAngle) || 0 : 'auto'
    };
  }

  render() {
    if (!this.root) return;
    const ctx = this.getContext() || {};
    const p = this.params;

    this.root.innerHTML = `
      <div class="cm-urb-header" data-role="drag">
        <span class="cm-urb-title">
          Estúdio Urbano
          <span class="cm-urb-badge">Experimental</span>
        </span>
        <button type="button" class="cm-urb-close" data-act="close" title="Fechar" aria-label="Fechar Estúdio Urbano">×</button>
      </div>
      <div class="cm-urb-tabs" role="tablist">
        ${[['lotes', 'Quadras'], ['ruas', 'Ruas'], ['sinal', 'Sinal.'], ['veg', 'Vegetação'], ['props', 'Propriedades']].map(([id, label]) =>
          `<button type="button" role="tab" aria-selected="${this.activeTab === id}" class="cm-urb-tab ${this.activeTab === id ? 'active' : ''}" data-tab="${id}">${label}</button>`).join('')}
      </div>
      <div class="cm-urb-status" data-role="status" role="status" hidden></div>
      <div class="cm-urb-body">
        ${this.activeTab === 'lotes' ? this._renderLotsTab(p, ctx) : ''}
        ${this.activeTab === 'ruas' ? this._renderStreetsTab(p, ctx) : ''}
        ${this.activeTab === 'sinal' ? this._renderSignageTab(p, ctx) : ''}
        ${this.activeTab === 'veg' ? this._renderVegetationTab(p, ctx) : ''}
        ${this.activeTab === 'props' ? this._renderPropsTab(ctx) : ''}
      </div>
    `;
    if (this.activeTab === 'props') {
      const sel = ctx.selection;
      this._propsSig = sel ? `${sel.groupId}|${sel.tipo}|${sel.params?.subdivisao ? `${sel.params.subdivisao.lotMode}|${sel.params.subdivisao.orientationMode}` : '-'}|${sel.locked}` : '';
    }
    this._syncButtonStates();
  }

  _renderPropsTab(ctx) {
    const sel = ctx.selection;
    if (!sel) {
      return `<div class="cm-urb-hint">Selecione uma rua, faixa, quadra, lote ou placa criada pelo Estúdio para editar seus parâmetros aqui. Tudo é regerado na hora, como no Revit.</div>`;
    }
    const fields = propFields(sel);
    const ro = ctx.readOnly || sel.locked;
    const fieldHtml = fields.map((f) => {
      const v = getPath(sel.params, f.key);
      const dis = ro || f.disabled ? 'disabled' : '';
      const cls = `cm-urb-field${f.full ? ' full' : ''}`;
      if (f.type === 'check') {
        return `<div class="${cls}"><label class="cm-urb-check"><input type="checkbox" data-prop="${f.key}" ${v !== false && v ? 'checked' : ''} ${dis} /><span>${esc(f.label)}</span></label></div>`;
      }
      if (f.type === 'select') {
        const opts = f.options.map(([val, lab]) => `<option value="${esc(val)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(lab)}</option>`).join('');
        return `<div class="${cls}"><span class="cm-urb-label">${esc(f.label)}</span><select class="cm-urb-select" data-prop="${f.key}" ${dis}>${opts}</select></div>`;
      }
      const num = f.type === 'number';
      return `<div class="${cls}"><span class="cm-urb-label">${esc(f.label)}</span><input class="cm-urb-input" type="${num ? 'number' : 'text'}" data-prop="${f.key}" value="${esc(v ?? '')}" ${num ? `step="${f.step ?? 1}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''}` : ''} ${dis} /></div>`;
    }).join('');
    const origem = sel.selectedPapel === 'mestre' ? '' : ` · selecionado: ${esc(sel.selectedName || sel.selectedPapel)}`;
    const note = sel.tipo === 'quadra' && !sel.params?.subdivisao
      ? 'Esta quadra ainda não foi subdividida. Use "Subdividir Seleção" na aba Quadras para gerar os lotes; depois edite-os aqui.'
      : 'Editar o traçado (vértices) também regera os elementos derivados.';
    return `
      <div class="cm-urb-selinfo"><strong>${esc(TIPO_LABEL[sel.tipo] || sel.tipo)}</strong> · ${esc(sel.masterName)}<br><small>${sel.memberCount} elemento(s) no grupo${origem}${sel.locked ? ' · bloqueado' : ''}</small></div>
      <div class="cm-urb-grid">${fieldHtml}</div>
      <div class="cm-urb-hint">${note}</div>
    `;
  }

  _renderLotsTab(p, ctx) {
    const modeLabel = p.lotMode === 'count' ? 'Quantidade de lotes' : p.lotMode === 'area' ? 'Área alvo (m²)' : 'Testada mínima (m)';
    const modeVal = p.lotMode === 'count' ? p.lotCount : p.lotMode === 'area' ? p.targetAreaM2 : p.frontageMeters;
    const modeField = p.lotMode === 'count' ? 'lotCount' : p.lotMode === 'area' ? 'targetAreaM2' : 'frontageMeters';

    return `
      <div class="cm-urb-grid">
        <div class="cm-urb-field">
          <span class="cm-urb-label">Código da Quadra</span>
          <input class="cm-urb-input" type="text" data-param="blockCode" value="${esc(p.blockCode)}" />
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Nº inicial</span>
          <input class="cm-urb-input" type="number" min="1" step="1" data-param="startNumber" value="${Number(p.startNumber) || 1}" />
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Critério de divisão</span>
          <select class="cm-urb-select" data-param="lotMode">
            <option value="frontage" ${p.lotMode === 'frontage' ? 'selected' : ''}>Por Testada (m)</option>
            <option value="count" ${p.lotMode === 'count' ? 'selected' : ''}>Por Quantidade</option>
            <option value="area" ${p.lotMode === 'area' ? 'selected' : ''}>Por Área (m²)</option>
          </select>
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">${modeLabel}</span>
          <input class="cm-urb-input" type="number" min="${p.lotMode === 'area' ? 20 : p.lotMode === 'count' ? 1 : 2}" step="1" data-param="${modeField}" value="${Number(modeVal) || 1}" />
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Orientação</span>
          <select class="cm-urb-select" data-param="orientation">
            <option value="auto" ${p.orientation === 'auto' ? 'selected' : ''}>Automática (maior lado)</option>
            <option value="manual" ${p.orientation === 'manual' ? 'selected' : ''}>Ângulo manual (°)</option>
          </select>
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Ângulo (°)</span>
          <input class="cm-urb-input" type="number" min="-180" max="180" step="1" data-param="customAngle" value="${Number(p.customAngle) || 0}" ${p.orientation === 'auto' ? 'disabled' : ''} />
        </div>
        <div class="cm-urb-field full">
          <label class="cm-urb-check">
            <input type="checkbox" data-param="doubleFront" ${p.doubleFront ? 'checked' : ''} />
            <span>Duas fileiras (frente e fundo quando couber)</span>
          </label>
        </div>
      </div>
      <div class="cm-urb-hint">
        Desenhe uma quadra ou selecione um polígono existente no mapa para subdividir em lotes numerados.
      </div>
      <div class="cm-urb-actions">
        <button type="button" class="cm-urb-btn-sec ${ctx.activeMode === 'block' ? 'active' : ''}" data-act="draw-block">
          ${ctx.activeMode === 'block' ? 'Desenhando Quadra…' : 'Desenhar Quadra'}
        </button>
        <ui-botao-primario inline data-act="subdivide-lots" ${!ctx.hasPolygonSelected ? 'disabled' : ''}>
          Subdividir Seleção
        </ui-botao-primario>
        <button type="button" class="cm-urb-btn-sec" data-act="detect-blocks" title="Cria quadras nos espaços fechados pelas ruas">Detectar Quadras</button>
      </div>
    `;
  }

  _renderStreetsTab(p, ctx) {
    return `
      <div class="cm-urb-grid">
        <div class="cm-urb-field full">
          <span class="cm-urb-label">Nome da Via</span>
          <input class="cm-urb-input" type="text" data-param="streetName" value="${esc(p.streetName)}" />
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Pista de rolamento (m)</span>
          <input class="cm-urb-input" type="number" min="2" step="0.5" data-param="roadWidth" value="${Number(p.roadWidth) || 9}" />
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Calçada cada lado (m)</span>
          <input class="cm-urb-input" type="number" min="0" step="0.5" data-param="sidewalkWidth" value="${Number.isFinite(Number(p.sidewalkWidth)) ? Number(p.sidewalkWidth) : 2.5}" />
        </div>
        <div class="cm-urb-field full">
          <label class="cm-urb-check">
            <input type="checkbox" data-param="includeCenterline" ${p.includeCenterline ? 'checked' : ''} />
            <span>Gerar linha de eixo tracejada na Sinalização</span>
          </label>
        </div>
      </div>
      <div class="cm-urb-hint">
        Trace um eixo no mapa (duplo clique para concluir). A pista e o passeio de todas as ruas formam uma rede única, com os cruzamentos e as esquinas resolvidos sozinhos.
      </div>
      <div class="cm-urb-actions">
        <ui-botao-primario inline data-act="draw-street">
          ${ctx.activeMode === 'street' ? 'Traçando Rua…' : 'Traçar Nova Rua'}
        </ui-botao-primario>
        <button type="button" class="cm-urb-btn-sec" data-act="convert-street" ${!ctx.hasLineSelected ? 'disabled' : ''}>
          Converter Linha
        </button>
      </div>
      ${this._renderNetworkSection(p, ctx)}
    `;
  }

  /** Cruzamentos e esquinas da rede viária (padrões da rede e ajuste por esquina). */
  _renderNetworkSection(p, ctx) {
    const net = ctx.network || {};
    const cfg = net.config || { curbRadius: 6, lotCorner: 'arco', lotRadius: 3.5, ajustes: [] };
    const off = !net.hasStreets ? 'disabled' : '';
    const opts = (cur, list) => list.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
    const nAdj = Array.isArray(cfg.ajustes) ? cfg.ajustes.length : 0;
    return `
      <div class="cm-urb-section-title">Cruzamentos e esquinas</div>
      <div class="cm-urb-grid">
        <div class="cm-urb-field">
          <span class="cm-urb-label">Raio do meio-fio (m)</span>
          <input class="cm-urb-input" type="number" min="0" max="100" step="0.5" data-net="curbRadius" value="${Number(cfg.curbRadius)}" ${off} />
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Esquina do alinhamento</span>
          <select class="cm-urb-select" data-net="lotCorner" ${off}>${opts(cfg.lotCorner, CORNER_SHAPE_OPTIONS)}</select>
        </div>
        <div class="cm-urb-field full">
          <span class="cm-urb-label">Raio / chanfro do alinhamento (m)</span>
          <input class="cm-urb-input" type="number" min="0" max="100" step="0.5" data-net="lotRadius" value="${Number(cfg.lotRadius)}" ${off} />
        </div>
      </div>
      <div class="cm-urb-hint">Uma esquina diferente das outras: escolha o raio e a forma, clique em "Ajustar Esquina" e depois no canto, no mapa.</div>
      <div class="cm-urb-grid">
        <div class="cm-urb-field full">
          <span class="cm-urb-label">Onde</span>
          <select class="cm-urb-select" data-param="cornerTarget">${opts(p.cornerTarget, [['pista', 'Meio-fio (pista)'], ['calcada', 'Alinhamento (fundo do passeio)']])}</select>
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Raio da esquina (m)</span>
          <input class="cm-urb-input" type="number" min="0" max="100" step="0.5" data-param="cornerRadius" value="${Number.isFinite(Number(p.cornerRadius)) ? Number(p.cornerRadius) : 6}" />
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Forma</span>
          <select class="cm-urb-select" data-param="cornerShape">${opts(p.cornerShape, [...CORNER_SHAPE_OPTIONS, ['padrao', 'Voltar ao padrão']])}</select>
        </div>
      </div>
      <div class="cm-urb-actions">
        <button type="button" class="cm-urb-btn-sec ${ctx.activeMode === 'corner' ? 'active' : ''}" data-act="adjust-corner" aria-pressed="${ctx.activeMode === 'corner'}" ${off}>
          ${ctx.activeMode === 'corner' ? 'Clicando Esquina…' : 'Ajustar Esquina'}
        </button>
        <button type="button" class="cm-urb-btn-sec" data-act="clear-corners" ${!nAdj ? 'disabled' : ''} title="Todas as esquinas voltam aos raios padrão">
          Limpar Ajustes${nAdj ? ` (${nAdj})` : ''}
        </button>
      </div>
      <div class="cm-urb-actions">
        <button type="button" class="cm-urb-btn-sec" data-act="rebuild-network" ${off} title="Refaz a rede a partir de todas as ruas">Atualizar Rede</button>
        <button type="button" class="cm-urb-btn-sec" data-act="freeze-network" ${off} title="Ruas, pista e passeio viram desenho livre (não são mais refeitos sozinhos)">Congelar Rede</button>
      </div>
    `;
  }

  _renderSignageTab(p, ctx) {
    const optionsHtml = Object.entries(TRAFFIC_SIGN_CATALOG).map(([key, spec]) =>
      `<option value="${key}" ${p.signType === key ? 'selected' : ''}>${esc(spec.label)}</option>`
    ).join('');

    return `
      <div class="cm-urb-grid">
        <div class="cm-urb-field full">
          <span class="cm-urb-label">Tipo de Placa Vertical</span>
          <select class="cm-urb-select" data-param="signType">
            ${optionsHtml}
          </select>
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Complemento (ex: 40 km/h)</span>
          <input class="cm-urb-input" type="text" data-param="signDetail" value="${esc(p.signDetail)}" placeholder="Opcional" />
        </div>
        <div class="cm-urb-field">
          <span class="cm-urb-label">Orientação (°)</span>
          <input class="cm-urb-input" type="number" min="0" max="360" step="15" data-param="signRotation" value="${Number(p.signRotation) || 0}" />
        </div>
        <div class="cm-urb-field full">
          <span class="cm-urb-label">Profundidade da Faixa de Pedestres (m)</span>
          <select class="cm-urb-select" data-param="crosswalkDepth">${CROSSWALK_DEPTHS.map((d) => `<option value="${d}" ${String(d) === nearestCrosswalkDepth(p.crosswalkDepth) ? 'selected' : ''}>${d} m</option>`).join('')}</select>
        </div>
      </div>
      <div class="cm-urb-hint">
        Clique no mapa para inserir placas ou trace uma linha transversal à rua para criar a faixa de pedestres.
      </div>
      <div class="cm-urb-actions">
        <button type="button" class="cm-urb-btn-sec ${ctx.activeMode === 'sign' ? 'active' : ''}" data-act="place-sign">
          ${ctx.activeMode === 'sign' ? 'Clicando Placa…' : 'Inserir Placa'}
        </button>
        <button type="button" class="cm-urb-btn-sec ${ctx.activeMode === 'crosswalk' ? 'active' : ''}" data-act="place-crosswalk">
          ${ctx.activeMode === 'crosswalk' ? 'Desenhando Faixa…' : 'Faixa Pedestres'}
        </button>
      </div>
    `;
  }

  _renderVegetationTab(p, ctx) {
    const optionsHtml = Object.entries(VEGETATION_CATALOG).map(([key, spec]) =>
      `<option value="${key}" ${p.plantType === key ? 'selected' : ''}>${esc(spec.label)}</option>`
    ).join('');
    return `
      <div class="cm-urb-grid">
        <div class="cm-urb-field full">
          <span class="cm-urb-label">Tipo de Vegetação</span>
          <select class="cm-urb-select" data-param="plantType">${optionsHtml}</select>
        </div>
        <div class="cm-urb-field full">
          <span class="cm-urb-label">Diâmetro da copa (m)</span>
          <input class="cm-urb-input" type="number" min="0.3" max="40" step="0.5" data-param="plantDiameter" value="${Number(p.plantDiameter) || 6}" />
        </div>
      </div>
      <div class="cm-urb-hint">
        Clique no mapa para plantar, em vista de planta e tamanho real (copa em metros). Tipo e diâmetro podem ser trocados depois na aba Propriedades.
      </div>
      <div class="cm-urb-actions">
        <ui-botao-primario inline data-act="place-plant">
          ${ctx.activeMode === 'plant' ? 'Clicando no Mapa…' : 'Inserir Vegetação'}
        </ui-botao-primario>
      </div>
    `;
  }

  _bindEvents() {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    this.root.addEventListener('mousedown', (e) => {
      const header = e.target.closest('[data-role="drag"]');
      if (!header || e.target.closest('[data-act="close"]')) return;
      dragging = true;
      const rect = this.root.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      this.root.style.right = 'auto';
      this.root.style.left = `${origLeft}px`;
      this.root.style.top = `${origTop}px`;
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const maxLeft = Math.max(8, window.innerWidth - this.root.offsetWidth - 8);
      const maxTop = Math.max(8, window.innerHeight - 48);
      this.root.style.left = `${Math.min(maxLeft, Math.max(8, origLeft + dx))}px`;
      this.root.style.top = `${Math.min(maxTop, Math.max(8, origTop + dy))}px`;
    });
    window.addEventListener('resize', () => this._clampToViewport());

    window.addEventListener('mouseup', () => { dragging = false; });

    this.root.addEventListener('click', (e) => {
      const tabBtn = e.target.closest('[data-tab]');
      if (tabBtn) {
        this.activeTab = tabBtn.dataset.tab;
        this.render();
        return;
      }

      const actEl = e.target.closest('[data-act]');
      if (!actEl || actEl.hasAttribute('disabled')) return;
      const act = actEl.dataset.act;
      if (act === 'close') {
        this.close();
        return;
      }
      this.onAction(act, this.getParams());
    });

    const handleProp = (e) => {
      const el = e.target.closest('[data-prop]');
      if (!el || e.type === 'input' && el.type !== 'checkbox' && el.type !== 'select-one') return false;
      const sel = (this.getContext() || {}).selection;
      if (!sel) return true;
      let value;
      if (el.type === 'checkbox') value = el.checked;
      else if (el.type === 'number') {
        let v = Number(el.value);
        const cur = getPath(sel.params, el.dataset.prop);
        if (el.value.trim() === '' || !Number.isFinite(v)) v = Number(cur);
        const min = el.min !== '' ? Number(el.min) : -Infinity;
        const max = el.max !== '' ? Number(el.max) : Infinity;
        v = Math.min(max, Math.max(min, v));
        el.value = String(v);
        value = v;
      } else value = el.value;
      if (e.type === 'input') return true;
      this.onPropertyEdit(sel.groupId, el.dataset.prop, value);
      return true;
    };

    const handleChange = (e) => {
      if (e.target.closest('[data-prop]')) { if (e.type === 'change') handleProp(e); return; }
      const netEl = e.target.closest('[data-net]');
      if (netEl) {
        if (e.type !== 'change') return;
        let value = netEl.value;
        if (netEl.type === 'number') {
          const v = Number(netEl.value);
          if (netEl.value.trim() === '' || !Number.isFinite(v)) return;
          value = Math.min(100, Math.max(0, v));
          netEl.value = String(value);
        }
        this.onAction('set-network', { ...this.getParams(), netKey: netEl.dataset.net, netValue: value });
        return;
      }
      const el = e.target.closest('[data-param]');
      if (!el) return;
      const key = el.dataset.param;
      if (el.type === 'checkbox') {
        this.params[key] = el.checked;
      } else if (el.type === 'number') {
        let v = Number(el.value);
        if (e.type === 'change') {
          // Ao confirmar: vazio/inválido volta ao padrão e o valor é limitado a min/max do campo
          if (el.value.trim() === '' || !Number.isFinite(v)) v = this._defaults[key];
          const min = el.min !== '' ? Number(el.min) : -Infinity;
          const max = el.max !== '' ? Number(el.max) : Infinity;
          v = Math.min(max, Math.max(min, v));
          el.value = String(v);
        }
        if (Number.isFinite(v) && el.value.trim() !== '') this.params[key] = v;
      } else {
        this.params[key] = el.value;
      }
      if (key === 'plantType' && VEGETATION_CATALOG[el.value]) {
        this.params.plantDiameter = VEGETATION_CATALOG[el.value].diameter;
      }
      if (key === 'lotMode' || key === 'orientation' || key === 'plantType') {
        this.render();
      }
    };

    this.root.addEventListener('input', handleChange);
    this.root.addEventListener('change', handleChange);
  }
}
