/* ==========================================================================
   ConecteMapas - UrbanBlocks (Experimental)
   Definições (JSON) dos blocos urbanos do app (faixa de pedestres, vegetação em planta e rua),
   executadas pelo motor de blocos do kit (`@thibezer/ui-components-kit`, v2.46+), que regera sozinho. O kit só traz as ferramentas
   (parâmetros, ações, regeração); QUAL é o bloco e como ele se comporta é daqui.
   Coordenadas locais em metros (x leste, y norte), origem no ponto de inserção.
   ========================================================================== */

import { semMarcasDeBloco } from '@thibezer/ui-components-kit/blocos';
import { URBAN_LAYER_IDS, VEGETATION_CATALOG, vegetationDetails, vegetationOutline } from './UrbanGenerator.js';

/** Tipos (`grupo_tipo`) que o kit gere. Os demais `grupo_*` continuam sendo feições comuns geridas pelo app. */
export const KIT_BLOCK_TYPES = new Set(['faixa', 'vegetacao', 'rua']);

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


/**
 * Estilo da linha de eixo tracejada que a rede viária gera (cortada antes da retenção).
 * Traço e vão em metros do mundo (acompanham o zoom); comprimento 0 = tracejado em px de tela.
 * Espessura em metros do mundo; 0 = 2 px de tela.
 */
export function centerlineStyle(dashLength = 3, dashGap = 4, lineWidth = 0.15, solid = false) {
  const len = Number(dashLength);
  const gap = Number(dashGap);
  const meters = Number.isFinite(len) && len > 0 ? `${len}, ${Number.isFinite(gap) && gap > 0 ? gap : len}` : null;
  const wm = Number(lineWidth) > 0 ? Number(lineWidth) : 0;
  return {
    strokeColor: '#facc15',
    strokeWidth: 2,
    strokeWidthMeters: wm,
    strokeDashArray: solid || meters ? '' : '8, 6',
    strokeDashMeters: solid ? '' : (meters || ''),
    showLabel: false
  };
}

/**
 * Aparência do eixo (mestre da rua). O mestre é só a guia editável: discreto, pontilhado cinza. O eixo amarelo
 * tracejado de verdade é gerado pela rede (`centerlineStyle`), já cortado antes da retenção.
 * Com eixo tracejado a guia fica na Sinalização, sem ele na camada do Sistema Viário.
 */
export function streetAxisLook(includeCenterline) {
  const guide = {
    kit: { corTraco: '#94a3b8', espessuraTraco: 1, dashArray: '2, 5', setasSentido: true, mostrarRotulo: true, campoRotulo: 'nome_via' },
    app: { strokeColor: '#94a3b8', strokeWidth: 1, strokeDashArray: '2, 5', strokeWidthMeters: 0, strokeDashMeters: '', directionArrows: true, showLabel: true, labelField: 'nome_via' }
  };
  return includeCenterline
    ? { layerKey: 'signage', category: 'Sinalização Horizontal', color: '#94a3b8', subtipo: 'linha_eixo_tracejada', ...guide }
    : { layerKey: 'streets', category: 'Eixo Viário', color: '#94a3b8', subtipo: 'linha_eixo_tracejada', ...guide };
}

/**
 * Rua: guia = eixo (linha, é o mestre). Calçada (passeio) e pista são corredores paralelos ao eixo, mas
 * AUXILIARES (v2): não viram feição. A superfície visível é a rede viária (UrbanRoadNetwork), que une todas
 * as ruas, resolve os cruzamentos e concorda as esquinas. Os corredores ficam na definição para a prévia
 * do kit e para quem explodir o bloco no futuro.
 */
export function streetDefinition() {
  const sidewalkStyle = { corPreenchimento: '#cbd5e1', opacidadePreenchimento: 0.45, corTraco: '#64748b', espessuraTraco: 1.5, mostrarRotulo: false };
  const roadStyle = { corPreenchimento: '#334155', opacidadePreenchimento: 0.78, corTraco: '#1e293b', espessuraTraco: 1.5, mostrarRotulo: true, campoRotulo: 'nome' };
  return {
    nome: 'rua',
    versao: 6,
    descricao: 'Rua com pista de rolamento, ciclovias opcionais e calçadas dos dois lados, a partir do eixo',
    unidade: 'm',
    pontoBase: [0, 0],
    guia: 'linha',
    comportamento: { escalaUniforme: false, permitirExplodir: true },
    parametros: [
      { tipo: 'texto', id: 'streetName', rotulo: 'Nome da via', padrao: 'Rua Projetada', maxCaracteres: 80 },
      { tipo: 'linear', id: 'roadWidth', rotulo: 'Pista de rolamento (m)', padrao: 9, min: 2, max: 60, passo: 0.5, unidade: 'm' },
      { tipo: 'linear', id: 'sidewalkWidth', rotulo: 'Calçada cada lado (m)', padrao: 2.5, min: 0, max: 15, passo: 0.5, unidade: 'm' },
      { tipo: 'linear', id: 'bikeLeft', rotulo: 'Ciclovia à esquerda do traçado (m)', padrao: 0, min: 0, max: 6, passo: 0.1, unidade: 'm' },
      { tipo: 'linear', id: 'bikeRight', rotulo: 'Ciclovia à direita do traçado (m)', padrao: 0, min: 0, max: 6, passo: 0.1, unidade: 'm' },
      { tipo: 'inverter', id: 'includeCenterline', rotulo: 'Eixo tracejado na sinalização', padrao: true },
      { tipo: 'linear', id: 'dashLength', rotulo: 'Traço do eixo (m, 0 = px de tela)', padrao: 3, min: 0, max: 20, passo: 0.5, unidade: 'm' },
      { tipo: 'linear', id: 'lineWidth', rotulo: 'Espessura do eixo (m, 0 = px de tela)', padrao: 0.15, min: 0, max: 1, passo: 0.05, unidade: 'm' },
      { tipo: 'linear', id: 'noPassLength', rotulo: 'Contínua antes da esquina (m, 0 = sem)', padrao: 15, min: 0, max: 60, passo: 1, unidade: 'm' },
      { tipo: 'inverter', id: 'noPassDouble', rotulo: 'Contínua dupla (proibido ultrapassar)', padrao: false },
      { tipo: 'linear', id: 'dashGap', rotulo: 'Vão do eixo (m)', padrao: 4, min: 0.5, max: 30, passo: 0.5, unidade: 'm' },
      { tipo: 'linear', id: 'larguraTotal', rotulo: 'Largura total (m)', padrao: 14, formula: 'roadWidth + bikeLeft + bikeRight + sidewalkWidth * 2' }
    ],
    elementos: [
      {
        id: 'calcada', geometria: '@acao', auxiliar: true, camadaId: URBAN_LAYER_IDS.streets, nome: '{streetName} (Passeio)', estilo: sidewalkStyle,
        propriedades: {
          category: 'Passeio / Calçada', tipo_urbano: 'calcada', nome_via: '{streetName}',
          largura_total_m: '{larguraTotal:1} m',
          largura_calcada_m: '{sidewalkWidth:1} m'
        }
      },
      {
        id: 'pista', geometria: '@acao', auxiliar: true, camadaId: URBAN_LAYER_IDS.streets, nome: '{streetName}', estilo: roadStyle,
        propriedades: {
          category: 'Via Urbana', tipo_urbano: 'rua', nome_via: '{streetName}',
          largura_pista_m: '{roadWidth:1} m', largura_calcada_m: '{sidewalkWidth:1} m', largura_total_m: '{larguraTotal:1} m'
        }
      }
    ],
    acoes: [
      { tipo: 'corredor', de: '@guia', largura: 'se(sidewalkWidth > 0; larguraTotal; 0)', gera: 'calcada' },
      { tipo: 'corredor', de: '@guia', largura: 'roadWidth', gera: 'pista' }
    ],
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

/** Propriedades que o gerador antigo da rua gravava nos membros; o kit as trata como edição do usuário se não forem soltas. */
const LEGACY_DERIVED_PROPS = { rua: ['nome_via', 'largura_pista_m', 'largura_calcada_m', 'largura_total_m'] };

/**
 * Membro gravado antes do bloco virar do kit (sem `grupo_gerado`): solta as propriedades derivadas,
 * senão a 1ª regeração as manteria velhas (o kit as considera ajustes do usuário).
 * @returns {Object} propriedades (as mesmas, se nada muda)
 */
export function dropLegacyDerived(tipo, props) {
  const keys = LEGACY_DERIVED_PROPS[tipo];
  if (!keys || !props || props.grupo_gerado || props.grupo_papel === 'mestre') return props;
  const out = { ...props };
  for (const k of keys) delete out[k];
  return out;
}

export const URBAN_BLOCK_DEFINITIONS = () => [crosswalkDefinition(), vegetationDefinition(), streetDefinition()];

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
