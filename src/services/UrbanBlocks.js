/* ==========================================================================
   ConecteMapas - UrbanBlocks (Experimental)
   Definições (JSON) dos blocos urbanos que o kit (`@thibezer/ui-components-kit`, v2.45+)
   regera sozinho: faixa de pedestres e vegetação em planta. O kit só traz as ferramentas
   (parâmetros, ações, regeração); QUAL é o bloco e como ele se comporta é daqui.
   Coordenadas locais em metros (x leste, y norte), origem no ponto de inserção.
   ========================================================================== */

import { semMarcasDeBloco } from '@thibezer/ui-components-kit/blocos';
import { VEGETATION_CATALOG, vegetationDetails, vegetationOutline } from './UrbanGenerator.js';

/** Tipos (`grupo_tipo`) que o kit gere. Os demais `grupo_*` continuam sendo feições comuns geridas pelo app. */
export const KIT_BLOCK_TYPES = new Set(['faixa', 'vegetacao']);

export const isKitBlockType = (tipo) => KIT_BLOCK_TYPES.has(tipo);

/** Profundidades da faixa (m). O kit ainda só escala por igual, então cada uma é um estado do bloco. */
export const CROSSWALK_DEPTHS = [1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 8, 10];

const CROSSWALK_STRIPE_M = 0.45;
const CROSSWALK_GAP_M = 0.45;

const depthKey = (d) => String(d);
const depthId = (d) => `barra_${String(d).replace('.', '_')}`;

/** Faixa de pedestres: guia = linha transversal; barras brancas repetidas ao longo dela. */
export function crosswalkDefinition() {
  return {
    nome: 'faixa',
    versao: 1,
    descricao: 'Faixa de pedestres (zebra) ao longo de uma linha transversal à via',
    unidade: 'm',
    pontoBase: [0, 0],
    guia: 'linha',
    comportamento: { escalaUniforme: false, permitirExplodir: true },
    parametros: [
      {
        tipo: 'visibilidade', id: 'crosswalkDepth', rotulo: 'Profundidade das barras (m)',
        estados: CROSSWALK_DEPTHS.map(depthKey), padrao: depthKey(3)
      }
    ],
    elementos: CROSSWALK_DEPTHS.map((d) => ({
      id: depthId(d),
      geometria: {
        tipo: 'Polygon',
        aneis: [[[0, -d / 2], [CROSSWALK_STRIPE_M, -d / 2], [CROSSWALK_STRIPE_M, d / 2], [0, d / 2]]]
      },
      nome: 'Faixa Pedestres #{chave}',
      estado: [depthKey(d)],
      estilo: {
        corPreenchimento: '#ffffff', opacidadePreenchimento: 0.92, corTraco: '#cbd5e1', espessuraTraco: 1, mostrarRotulo: false
      },
      propriedades: { category: 'Sinalização Horizontal', tipo_urbano: 'sinalizacao_horizontal', subtipo: 'faixa_pedestres' }
    })),
    acoes: CROSSWALK_DEPTHS.map((d) => ({
      tipo: 'matriz', elemento: depthId(d), modo: 'ao-longo-da-guia', passo: CROSSWALK_STRIPE_M + CROSSWALK_GAP_M, alinhar: true
    })),
    tabela: [],
    politicas: { selecao: 'grupo', exclusaoMembro: 'recusar' }
  };
}

/** Elementos (copa + traços) de um tipo de planta, para raio 1 m: o parâmetro `escala` (= raio real) os dimensiona. */
function plantElements(key, spec) {
  const estilo = {
    corPreenchimento: spec.color,
    opacidadePreenchimento: spec.forma === 'mancha' ? 0.25 : 0.4,
    corTraco: spec.color,
    espessuraTraco: 1.5,
    ...(spec.forma === 'mancha' ? { dashArray: '4, 3' } : {}),
    mostrarRotulo: false
  };
  const props = { category: 'Vegetação', especie: key };
  const out = [{
    id: `copa_${key}`,
    geometria: { tipo: 'Polygon', aneis: [vegetationOutline(spec.forma, 1)] },
    nome: `${spec.label} (copa)`,
    estado: [key],
    estilo,
    propriedades: { ...props, tipo_urbano: 'vegetacao_copa' }
  }];
  vegetationDetails(spec.detalhe, 1).forEach((seg, i) => {
    out.push({
      id: `ramo_${key}_${i + 1}`,
      geometria: { tipo: 'LineString', coordenadas: seg },
      nome: `${spec.label} (detalhe ${i + 1})`,
      estado: [key],
      estilo: { corTraco: spec.color, espessuraTraco: 1, mostrarRotulo: false },
      propriedades: { ...props, tipo_urbano: 'vegetacao_detalhe' }
    });
  });
  return out;
}

/** Vegetação em planta: guia = ponto (tronco); copa e traços em tamanho real, conforme o diâmetro. */
export function vegetationDefinition() {
  const keys = Object.keys(VEGETATION_CATALOG);
  const elementos = keys.flatMap((k) => plantElements(k, VEGETATION_CATALOG[k]));
  return {
    nome: 'vegetacao',
    versao: 1,
    descricao: 'Árvores e plantas em vista de planta, com a copa em tamanho real',
    unidade: 'm',
    pontoBase: [0, 0],
    guia: 'ponto',
    comportamento: { escalaUniforme: true, permitirExplodir: true },
    parametros: [
      { tipo: 'visibilidade', id: 'plantType', rotulo: 'Tipo de vegetação', estados: keys, padrao: 'arvore_copa' },
      { tipo: 'linear', id: 'diameter', rotulo: 'Diâmetro da copa (m)', padrao: 6, min: 0.3, max: 40, passo: 0.1, unidade: 'm' },
      { tipo: 'linear', id: 'raio', rotulo: 'Raio', padrao: 3, formula: 'diameter / 2' }
    ],
    elementos,
    acoes: [{ tipo: 'escalar', elementos: elementos.map((e) => e.id), parametro: 'raio' }],
    tabela: [],
    politicas: { selecao: 'grupo', exclusaoMembro: 'recusar' }
  };
}

/** Profundidade permitida mais próxima (como texto, que é o valor do estado no kit). */
export function nearestCrosswalkDepth(value) {
  const n = Number(value);
  const base = Number.isFinite(n) ? n : 3;
  const best = CROSSWALK_DEPTHS.reduce((a, b) => (Math.abs(b - base) < Math.abs(a - base) ? b : a));
  return depthKey(best);
}

/**
 * Parâmetros gravados antes do bloco virar do kit (profundidade da faixa era um número livre):
 * ajusta ao estado mais próximo para o kit não cair no padrão.
 * @returns {Object|null} parâmetros novos, ou null se nada muda
 */
export function normalizeLegacyParams(tipo, params) {
  if (tipo !== 'faixa' || !params || typeof params !== 'object') return null;
  const next = nearestCrosswalkDepth(params.crosswalkDepth);
  return String(params.crosswalkDepth) === next ? null : { ...params, crosswalkDepth: next };
}

export const URBAN_BLOCK_DEFINITIONS = () => [crosswalkDefinition(), vegetationDefinition()];

/**
 * Registra as definições no componente (antes de carregar os dados).
 * @param {{registrarBloco: Function}} host `<ui-canvas-cad>`
 * @returns {{ok: boolean, erros: string[]}}
 */
export function registerUrbanBlocks(host) {
  const erros = [];
  if (!host || typeof host.registrarBloco !== 'function') return { ok: false, erros: ['componente sem suporte a blocos'] };
  for (const def of URBAN_BLOCK_DEFINITIONS()) {
    const r = host.registrarBloco(def);
    if (!r?.ok) erros.push(`${def.nome}: ${(r?.erros || []).join('; ')}`);
  }
  return { ok: erros.length === 0, erros };
}

/**
 * Cópia (duplicar, colar, offset) nasce como feição comum: sem as marcas `grupo_*`/`nome_auto`,
 * senão ficaria presa ao grupo da origem (dois mestres no mesmo bloco).
 * @param {Object} feature feição já clonada (é alterada e devolvida)
 */
export function stripGroupMarks(feature) {
  if (feature?.properties && typeof feature.properties === 'object') {
    feature.properties = semMarcasDeBloco(feature.properties);
  }
  return feature;
}
