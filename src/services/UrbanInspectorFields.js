/* ==========================================================================
   ConecteMapas - UrbanInspectorFields
   Campos paramétricos dos elementos urbanos (rua, faixa, quadra, placa,
   vegetação) no formato da paleta <ui-tabela-propriedades> da aba Inspeção.
   Ids das linhas: `urb_<caminho do parâmetro>`; ações: `urb_acao_*`.
   ========================================================================== */

import { TRAFFIC_SIGN_CATALOG, VEGETATION_CATALOG } from './UrbanGenerator.js';
import { CROSSWALK_DEPTHS, nearestCrosswalkDepth } from './UrbanBlocks.js';

export const URBAN_PROP_PREFIX = 'urb_';
export const URBAN_ACTION_REVERSE = 'urb_acao_inverter';

export const URBAN_TIPO_LABEL = {
  rua: 'Rua', faixa: 'Faixa de Pedestres', quadra: 'Quadra', placa: 'Placa', vegetacao: 'Vegetação',
  reducao_travessia: 'Redução de Travessia', faixa_elevada: 'Faixa Elevada'
};

const getPath = (obj, path) => String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

/** Definição dos campos editáveis por tipo (rótulo, tipo, limites). */
function fieldDefs(info) {
  const p = info.params || {};
  switch (info.tipo) {
    case 'rua':
      return [
        { key: 'streetName', label: 'Nome da via', type: 'text' },
        { key: 'roadWidth', label: 'Pista de rolamento', type: 'number', unit: 'm', min: 2, max: 60 },
        { key: 'sidewalkWidth', label: 'Calçada cada lado', type: 'number', unit: 'm', min: 0, max: 15 },
        { key: 'bikeLeft', label: 'Ciclovia à esquerda do traçado', type: 'number', unit: 'm', min: 0, max: 6 },
        { key: 'bikeRight', label: 'Ciclovia à direita do traçado', type: 'number', unit: 'm', min: 0, max: 6 },
        { key: 'includeCenterline', label: 'Eixo tracejado na Sinalização', type: 'check' },
        { key: 'dashLength', label: 'Traço do eixo (0 = px)', type: 'number', unit: 'm', min: 0, max: 20 },
        { key: 'dashGap', label: 'Vão do eixo', type: 'number', unit: 'm', min: 0.5, max: 30 },
        { key: 'lineWidth', label: 'Espessura do eixo (0 = px)', type: 'number', unit: 'm', min: 0, max: 1, decimals: 2 },
        { key: 'noPassLength', label: 'Contínua antes da esquina (0 = sem)', type: 'number', unit: 'm', min: 0, max: 60 },
        { key: 'noPassDouble', label: 'Contínua dupla', type: 'check' }
      ];
    case 'faixa':
      return [{ key: 'crosswalkDepth', label: 'Profundidade da faixa', type: 'select', options: CROSSWALK_DEPTHS.map((d) => [String(d), `${d} m`]), normalize: (v) => String(nearestCrosswalkDepth(v)) }];
    case 'reducao_travessia':
      return [
        { key: 'larguraRampa', label: 'Largura da rampa', type: 'number', unit: 'm', min: 1.2, max: 5 },
        { key: 'compRampa', label: 'Comprimento da rampa', type: 'number', unit: 'm', min: 0.8, max: 3.5 },
        { key: 'abaLateral', label: 'Aba lateral', type: 'number', unit: 'm', min: 0.5, max: 3.5 },
        { key: 'larguraCalcada', label: 'Largura da calçada', type: 'number', unit: 'm', min: 1.5, max: 8 },
        { key: 'incluirTatil', label: 'Piso tátil (alerta e direcional)', type: 'check', defaultTrue: true },
        { key: 'inverterLado', label: 'Inverter lado (calçada / via)', type: 'check' }
      ];
    case 'faixa_elevada':
      return [
        { key: 'compPlato', label: 'Comprimento do platô', type: 'number', unit: 'm', min: 2.5, max: 10 },
        { key: 'compRampa', label: 'Comprimento da rampa veicular', type: 'number', unit: 'm', min: 0.8, max: 3 },
        { key: 'compDirecional', label: 'Piso direcional na calçada', type: 'number', unit: 'm', min: 0.5, max: 5 }
      ];
    case 'placa':
      return [
        { key: 'signType', label: 'Tipo de placa', type: 'select', options: Object.entries(TRAFFIC_SIGN_CATALOG).map(([v, spec]) => [v, spec.label]) },
        { key: 'detail', label: 'Complemento', type: 'text' },
        { key: 'rotation', label: 'Orientação', type: 'number', unit: '°', min: 0, max: 360, decimals: 0 }
      ];
    case 'vegetacao':
      return [
        { key: 'plantType', label: 'Tipo de vegetação', type: 'select', options: Object.entries(VEGETATION_CATALOG).map(([v, spec]) => [v, spec.label]) },
        { key: 'diameter', label: 'Diâmetro da copa', type: 'number', unit: 'm', min: 0.3, max: 40 }
      ];
    case 'quadra': {
      const fields = [{ key: 'quadra', label: 'Código da quadra', type: 'text' }];
      const s = p.subdivisao;
      if (s) {
        const valKey = s.lotMode === 'count' ? 'lotCount' : s.lotMode === 'area' ? 'targetAreaM2' : 'frontageMeters';
        fields.push(
          { key: 'subdivisao.lotMode', label: 'Critério de divisão', type: 'select', options: [['frontage', 'Por testada (m)'], ['count', 'Por quantidade'], ['area', 'Por área (m²)']] },
          { key: `subdivisao.${valKey}`, label: s.lotMode === 'count' ? 'Quantidade de lotes' : s.lotMode === 'area' ? 'Área alvo' : 'Testada mínima', type: 'number', unit: s.lotMode === 'count' ? '' : (s.lotMode === 'area' ? 'm²' : 'm'), min: s.lotMode === 'area' ? 20 : s.lotMode === 'count' ? 1 : 2, decimals: 0 },
          { key: 'subdivisao.orientationMode', label: 'Orientação', type: 'select', options: [['auto', 'Automática'], ['manual', 'Ângulo manual']] },
          ...(s.orientationMode === 'manual' ? [{ key: 'subdivisao.customAngle', label: 'Ângulo', type: 'number', unit: '°', min: -180, max: 180, decimals: 0 }] : []),
          { key: 'subdivisao.startNumber', label: 'Nº inicial', type: 'number', min: 1, decimals: 0 },
          { key: 'subdivisao.prefix', label: 'Prefixo do lote', type: 'text' },
          { key: 'subdivisao.doubleFront', label: 'Duas fileiras (frente e fundo)', type: 'check' }
        );
      }
      return fields;
    }
    default:
      return [];
  }
}

/**
 * Categoria "Urbanismo" da paleta de propriedades para a seleção urbana (`UrbanParametricSync.selectionInfo`).
 * @param {Object} sel Informação da seleção (tipo, params, locked, masterName, memberCount, selectedPapel)
 * @param {{readOnly?: boolean}} [opts]
 * @returns {Object|null} categoria para <ui-tabela-propriedades> ou null se não houver campos
 */
export function buildUrbanCategory(sel, { readOnly = false } = {}) {
  if (!sel) return null;
  const defs = fieldDefs(sel);
  if (defs.length === 0 && sel.tipo !== 'quadra') return null;
  const ro = readOnly || sel.locked === true;
  const propriedades = [
    { id: 'urb_info', rotulo: 'Elemento', tipo: 'readonly', valor: `${URBAN_TIPO_LABEL[sel.tipo] || sel.tipo} · ${sel.memberCount} no grupo${sel.selectedPapel && sel.selectedPapel !== 'mestre' ? ` · selecionado: ${sel.selectedName || sel.selectedPapel}` : ''}` }
  ];
  for (const f of defs) {
    const raw = getPath(sel.params, f.key);
    const id = `${URBAN_PROP_PREFIX}${f.key}`;
    if (f.type === 'check') {
      const checked = raw === undefined ? !!f.defaultTrue : (raw !== false && raw !== 'nao' && !!raw);
      propriedades.push({ id, rotulo: f.label, tipo: 'booleano', valor: checked, somenteLeitura: ro });
    } else if (f.type === 'select') {
      const valor = f.normalize ? f.normalize(raw) : String(raw ?? '');
      propriedades.push({ id, rotulo: f.label, tipo: 'selecao', valor, somenteLeitura: ro, opcoes: f.options.map(([v, l]) => ({ id: v, rotulo: l })) });
    } else if (f.type === 'number') {
      propriedades.push({ id, rotulo: f.label, tipo: 'numero', valor: Number(raw) || 0, unidade: f.unit || undefined, casasDecimais: f.decimals ?? 1, somenteLeitura: ro });
    } else {
      propriedades.push({ id, rotulo: f.label, tipo: 'texto', valor: String(raw ?? ''), somenteLeitura: ro });
    }
  }
  if (sel.tipo === 'rua') {
    propriedades.push({ id: URBAN_ACTION_REVERSE, rotulo: 'Sentido do traçado', tipo: 'acao', valor: 'Inverter', rotuloAcao: '⇄ Inverter', somenteLeitura: ro, dica: 'Inverte o sentido do traçado (as setas na linha cinza mostram o sentido) e troca os lados das ciclovias, sem mudar o desenho.' });
  }
  if (sel.tipo === 'quadra' && !sel.params?.subdivisao) {
    propriedades.push({ id: 'urb_aviso', rotulo: 'Lotes', tipo: 'readonly', valor: 'Ainda não subdividida: use "Subdividir Seleção" na aba Experimental.' });
  }
  return { id: 'urbanismo', titulo: `🏙️ Urbanismo · ${URBAN_TIPO_LABEL[sel.tipo] || sel.tipo}`, aberto: true, propriedades };
}

/** Limita um valor numérico aos limites do campo (como a antiga aba Propriedades fazia). */
export function clampUrbanValue(sel, key, value) {
  const def = fieldDefs(sel).find((f) => f.key === key);
  if (!def || def.type !== 'number') return value;
  let v = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  if (def.min !== undefined) v = Math.max(def.min, v);
  if (def.max !== undefined) v = Math.min(def.max, v);
  return v;
}

// ---------------------------------------------------------------------------
// Rede viária: cruzamentos e esquinas (valem para o projeto inteiro; aparecem ao selecionar uma rua)
// ---------------------------------------------------------------------------

export const NETWORK_PROP_PREFIX = 'net_';
export const CORNER_PROP_PREFIX = 'cor_';
export const NETWORK_ACTIONS = {
  adjust: 'net_acao_ajustar_esquina',
  clear: 'net_acao_limpar_ajustes',
  rebuild: 'net_acao_atualizar',
  freeze: 'net_acao_congelar'
};

export const NETWORK_KEYS = ['curbRadius', 'lotCorner', 'lotRadius', 'lotFollow', 'crosswalks', 'crosswalkWidth', 'stopLines'];
export const CORNER_DEFAULTS = { cornerTarget: 'pista', cornerRadius: 6, cornerShape: 'arco' };

const CORNER_SHAPES = [['arco', 'Arco'], ['chanfro', 'Chanfro'], ['vivo', 'Canto vivo']];
const NETWORK_LIMITS = { curbRadius: [0, 100], lotRadius: [0, 100], crosswalkWidth: [1, 10], cornerRadius: [0, 100] };

/** Limita campos numéricos da rede/esquina (null se inválido). */
export function clampNetworkValue(key, value) {
  const lim = NETWORK_LIMITS[key];
  if (!lim) return value;
  const v = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  return Math.min(lim[1], Math.max(lim[0], v));
}

/**
 * Categoria "Rede viária" da paleta de propriedades.
 * @param {{config?:Object, hasStreets?:boolean, activeMode?:string|null, corner?:Object}} net
 */
export function buildNetworkCategory(net = {}, { readOnly = false } = {}) {
  const cfg = net.config || { curbRadius: 6, lotCorner: 'arco', lotRadius: 3.5, lotFollow: true, ajustes: [] };
  const corner = { ...CORNER_DEFAULTS, ...(net.corner || {}) };
  const ro = readOnly || !net.hasStreets;
  const nAdj = Array.isArray(cfg.ajustes) ? cfg.ajustes.length : 0;
  const cornerOn = net.activeMode === 'corner';
  const opts = (list) => list.map(([id, rotulo]) => ({ id, rotulo }));
  const propriedades = [
    { id: 'net_curbRadius', rotulo: 'Raio do meio-fio', tipo: 'numero', valor: Number(cfg.curbRadius), unidade: 'm', casasDecimais: 1, somenteLeitura: ro },
    { id: 'net_lotCorner', rotulo: 'Esquina do alinhamento', tipo: 'selecao', valor: cfg.lotCorner, opcoes: opts(CORNER_SHAPES), somenteLeitura: ro },
    { id: 'net_lotFollow', rotulo: 'Alinhamento acompanha o meio-fio', tipo: 'booleano', valor: cfg.lotFollow !== false, somenteLeitura: ro, dica: 'O raio do alinhamento é derivado em cada esquina: o passeio mantém a largura na curva' },
    { id: 'net_lotRadius', rotulo: 'Raio / chanfro do alinhamento', tipo: 'numero', valor: Number(cfg.lotRadius), unidade: 'm', casasDecimais: 1, somenteLeitura: ro || cfg.lotFollow !== false, dica: 'Só vale com "acompanha o meio-fio" desligado' },
    { id: 'net_crosswalks', rotulo: 'Faixas de pedestres', tipo: 'booleano', valor: cfg.crosswalks !== false, somenteLeitura: ro },
    { id: 'net_crosswalkWidth', rotulo: 'Profundidade da faixa', tipo: 'numero', valor: Number(cfg.crosswalkWidth) || 4, unidade: 'm', casasDecimais: 1, somenteLeitura: ro },
    { id: 'net_stopLines', rotulo: 'Linhas de retenção', tipo: 'booleano', valor: cfg.stopLines !== false, somenteLeitura: ro },
    { id: 'cor_cornerTarget', rotulo: 'Ajustar esquina em', tipo: 'selecao', valor: corner.cornerTarget, opcoes: opts([['pista', 'Meio-fio (pista)'], ['calcada', 'Alinhamento (passeio)']]), somenteLeitura: ro, dica: 'Escolha onde, o raio e a forma; clique em "Ajustar esquina" e depois no canto, no mapa.' },
    { id: 'cor_cornerRadius', rotulo: 'Raio da esquina', tipo: 'numero', valor: Number(corner.cornerRadius), unidade: 'm', casasDecimais: 1, somenteLeitura: ro },
    { id: 'cor_cornerShape', rotulo: 'Forma da esquina', tipo: 'selecao', valor: corner.cornerShape, opcoes: opts([...CORNER_SHAPES, ['padrao', 'Voltar ao padrão']]), somenteLeitura: ro },
    { id: NETWORK_ACTIONS.adjust, rotulo: 'Esquina', tipo: 'acao', valor: 'Ajustar', rotuloAcao: cornerOn ? '✔ Clicando no canto…' : '📐 Ajustar esquina', somenteLeitura: ro },
    { id: NETWORK_ACTIONS.clear, rotulo: 'Ajustes', tipo: 'acao', valor: 'Limpar', rotuloAcao: `Limpar${nAdj ? ` (${nAdj})` : ''}`, somenteLeitura: ro || nAdj === 0, dica: 'Todas as esquinas voltam aos raios padrão' },
    { id: NETWORK_ACTIONS.rebuild, rotulo: 'Rede', tipo: 'acao', valor: 'Atualizar', rotuloAcao: '🔄 Atualizar rede', somenteLeitura: ro, dica: 'Refaz a rede a partir de todas as ruas' },
    { id: NETWORK_ACTIONS.freeze, rotulo: 'Congelar', tipo: 'acao', valor: 'Congelar', rotuloAcao: '🧊 Congelar rede', somenteLeitura: ro, dica: 'Ruas, pista e passeio viram desenho livre (não são mais refeitos sozinhos)' }
  ];
  return { id: 'rede_viaria', titulo: '🛣️ Rede viária · cruzamentos e esquinas', aberto: false, propriedades };
}
