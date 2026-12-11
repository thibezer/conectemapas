/* ==========================================================================
   ConecteMapas - UrbanCreationParams
   Padrões usados ao CRIAR elementos urbanos (quadra, rua, placa, vegetação).
   São editados na aba Inspeção (sem elemento selecionado) como uma paleta
   <ui-tabela-propriedades>; ids das linhas: `new_<parâmetro>`.
   ========================================================================== */

import { TRAFFIC_SIGN_CATALOG, VEGETATION_CATALOG } from './UrbanGenerator.js';
import { CROSSWALK_DEPTHS, nearestCrosswalkDepth } from './UrbanBlocks.js';

export const CREATION_PROP_PREFIX = 'new_';

/** Parâmetros que mudam a estrutura da tabela (campos que aparecem ou somem). */
const STRUCTURAL = new Set(['lotMode', 'orientation', 'plantType']);

const defaultParams = () => ({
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
  bikeLeft: 0,
  bikeRight: 0,
  includeCenterline: true,
  dashLength: 3,
  dashGap: 4,
  lineWidth: 0.15,
  noPassLength: 15,
  noPassDouble: false,
  // Sinalização
  signType: 'pare',
  signDetail: '',
  signRotation: 0,
  crosswalkDepth: 3.0,
  // Acessibilidade (NBR 9050)
  raisedPlatoLength: 4.0,
  raisedRampLength: 1.5,
  raisedDirectionalLength: 2.0,
  crRampWidth: 1.5,
  crCurbExtension: 2.0,
  crCurbChamfer: 1.5,
  crRampLength: 1.8,
  crFlareWidth: 1.5,
  crSidewalkWidth: 3.0,
  crFlipSide: false,
  // Vegetação
  plantType: 'arvore_copa',
  plantDiameter: VEGETATION_CATALOG.arvore_copa.diameter
});

export class UrbanCreationParams {
  constructor() {
    this.params = defaultParams();
    this._defaults = defaultParams();
  }

  getParams() {
    return {
      ...this.params,
      orientationValue: this.params.orientation === 'manual' ? Number(this.params.customAngle) || 0 : 'auto'
    };
  }

  setParam(key, value) {
    this.params[key] = value;
  }

  /**
   * Aplica uma edição vinda da tabela de propriedades.
   * @returns {boolean} true se a tabela precisa ser redesenhada (campos mudam)
   */
  edit(key, value) {
    const def = this._defs().find((f) => f.key === key);
    let v = value;
    if (def?.type === 'number') {
      v = Number(String(value).replace(',', '.'));
      if (!Number.isFinite(v)) v = this._defaults[key];
      if (def.min !== undefined) v = Math.max(def.min, v);
      if (def.max !== undefined) v = Math.min(def.max, v);
    } else if (def?.type === 'check') {
      v = !!value;
    } else if (key === 'crosswalkDepth') {
      v = nearestCrosswalkDepth(value);
    }
    this.params[key] = v;
    if (key === 'plantType' && VEGETATION_CATALOG[v]) this.params.plantDiameter = VEGETATION_CATALOG[v].diameter;
    return STRUCTURAL.has(key);
  }

  _defs() {
    const p = this.params;
    const modeField = p.lotMode === 'count' ? 'lotCount' : p.lotMode === 'area' ? 'targetAreaM2' : 'frontageMeters';
    return [
      { cat: 'quadras', key: 'blockCode', label: 'Código da quadra', type: 'text' },
      { cat: 'quadras', key: 'startNumber', label: 'Nº inicial do lote', type: 'number', min: 1, decimals: 0 },
      { cat: 'quadras', key: 'lotPrefix', label: 'Prefixo do lote', type: 'text' },
      { cat: 'quadras', key: 'lotMode', label: 'Critério de divisão', type: 'select', options: [['frontage', 'Por testada (m)'], ['count', 'Por quantidade'], ['area', 'Por área (m²)']] },
      { cat: 'quadras', key: modeField, label: p.lotMode === 'count' ? 'Quantidade de lotes' : p.lotMode === 'area' ? 'Área alvo' : 'Testada mínima', type: 'number', unit: p.lotMode === 'count' ? '' : (p.lotMode === 'area' ? 'm²' : 'm'), min: p.lotMode === 'area' ? 20 : p.lotMode === 'count' ? 1 : 2, decimals: 0 },
      { cat: 'quadras', key: 'orientation', label: 'Orientação dos lotes', type: 'select', options: [['auto', 'Automática (maior lado)'], ['manual', 'Ângulo manual']] },
      ...(p.orientation === 'manual' ? [{ cat: 'quadras', key: 'customAngle', label: 'Ângulo', type: 'number', unit: '°', min: -180, max: 180, decimals: 0 }] : []),
      { cat: 'quadras', key: 'doubleFront', label: 'Duas fileiras (frente e fundo)', type: 'check' },

      { cat: 'ruas', key: 'streetName', label: 'Nome da via', type: 'text' },
      { cat: 'ruas', key: 'roadWidth', label: 'Pista de rolamento', type: 'number', unit: 'm', min: 2, max: 60 },
      { cat: 'ruas', key: 'sidewalkWidth', label: 'Calçada cada lado', type: 'number', unit: 'm', min: 0, max: 15 },
      { cat: 'ruas', key: 'bikeLeft', label: 'Ciclovia à esquerda do traçado', type: 'number', unit: 'm', min: 0, max: 6 },
      { cat: 'ruas', key: 'bikeRight', label: 'Ciclovia à direita do traçado', type: 'number', unit: 'm', min: 0, max: 6 },
      { cat: 'ruas', key: 'includeCenterline', label: 'Eixo tracejado na Sinalização', type: 'check' },
      { cat: 'ruas', key: 'dashLength', label: 'Traço do eixo (0 = px)', type: 'number', unit: 'm', min: 0, max: 20 },
      { cat: 'ruas', key: 'dashGap', label: 'Vão do eixo', type: 'number', unit: 'm', min: 0.5, max: 30 },
      { cat: 'ruas', key: 'lineWidth', label: 'Espessura do eixo (0 = px)', type: 'number', unit: 'm', min: 0, max: 1, decimals: 2 },
      { cat: 'ruas', key: 'noPassLength', label: 'Contínua antes da esquina (0 = sem)', type: 'number', unit: 'm', min: 0, max: 60 },
      { cat: 'ruas', key: 'noPassDouble', label: 'Contínua dupla', type: 'check' },

      { cat: 'sinal', key: 'signType', label: 'Tipo de placa vertical', type: 'select', options: Object.entries(TRAFFIC_SIGN_CATALOG).map(([v, s]) => [v, s.label]) },
      { cat: 'sinal', key: 'signDetail', label: 'Complemento (ex.: 40 km/h)', type: 'text' },
      { cat: 'sinal', key: 'signRotation', label: 'Orientação da placa', type: 'number', unit: '°', min: 0, max: 360, decimals: 0 },
      { cat: 'sinal', key: 'crosswalkDepth', label: 'Profundidade da faixa de pedestres', type: 'select', options: CROSSWALK_DEPTHS.map((d) => [String(d), `${d} m`]) },

      { cat: 'acess', key: 'raisedPlatoLength', label: 'Faixa elevada · platô', type: 'number', unit: 'm', min: 2.5, max: 10 },
      { cat: 'acess', key: 'raisedRampLength', label: 'Faixa elevada · rampa', type: 'number', unit: 'm', min: 0.8, max: 3 },
      { cat: 'acess', key: 'raisedDirectionalLength', label: 'Faixa elevada · piso direcional', type: 'number', unit: 'm', min: 0.5, max: 5 },
      { cat: 'acess', key: 'crRampWidth', label: 'Redução · largura da rampa', type: 'number', unit: 'm', min: 1.2, max: 5 },
      { cat: 'acess', key: 'crCurbExtension', label: 'Redução · avanço na via', type: 'number', unit: 'm', min: 0.5, max: 4 },
      { cat: 'acess', key: 'crRampLength', label: 'Redução · comprimento rampa', type: 'number', unit: 'm', min: 0.8, max: 3.5 },
      { cat: 'acess', key: 'crSidewalkWidth', label: 'Redução · largura da calçada', type: 'number', unit: 'm', min: 1.5, max: 8 },
      { cat: 'acess', key: 'crFlipSide', label: 'Redução · inverter lado', type: 'check' },

      { cat: 'veg', key: 'plantType', label: 'Tipo de vegetação', type: 'select', options: Object.entries(VEGETATION_CATALOG).map(([v, s]) => [v, s.label]) },
      { cat: 'veg', key: 'plantDiameter', label: 'Diâmetro da copa', type: 'number', unit: 'm', min: 0.3, max: 40 }
    ];
  }

  /**
   * Categorias da paleta de propriedades.
   * @param {{activeMode?: string|null, readOnly?: boolean}} [opts] activeMode abre a categoria da ferramenta em uso
   */
  buildCategories({ activeMode = null, readOnly = false } = {}) {
    const meta = {
      quadras: { titulo: '🟫 Novas quadras e lotes', modes: ['block'] },
      ruas: { titulo: '🛣️ Novas ruas', modes: ['street', 'corner'] },
      sinal: { titulo: '🪧 Nova sinalização', modes: ['sign', 'crosswalk'] },
      acess: { titulo: '♿ Acessibilidade (NBR 9050)', modes: ['raised_crosswalk', 'crossing_reduction'] },
      veg: { titulo: '🌳 Nova vegetação', modes: ['plant'] }
    };
    const defs = this._defs();
    return Object.entries(meta).map(([cat, m]) => ({
      id: `novo_${cat}`,
      titulo: m.titulo,
      aberto: activeMode ? m.modes.includes(activeMode) : cat === 'ruas',
      propriedades: defs.filter((f) => f.cat === cat).map((f) => {
        const id = `${CREATION_PROP_PREFIX}${f.key}`;
        const raw = this.params[f.key];
        if (f.type === 'check') return { id, rotulo: f.label, tipo: 'booleano', valor: !!raw, somenteLeitura: readOnly };
        if (f.type === 'select') {
          const valor = f.key === 'crosswalkDepth' ? String(nearestCrosswalkDepth(raw)) : String(raw ?? '');
          return { id, rotulo: f.label, tipo: 'selecao', valor, somenteLeitura: readOnly, opcoes: f.options.map(([v, l]) => ({ id: v, rotulo: l })) };
        }
        if (f.type === 'number') return { id, rotulo: f.label, tipo: 'numero', valor: Number(raw) || 0, unidade: f.unit || undefined, casasDecimais: f.decimals ?? 1, somenteLeitura: readOnly };
        return { id, rotulo: f.label, tipo: 'texto', valor: String(raw ?? ''), somenteLeitura: readOnly };
      })
    }));
  }
}
