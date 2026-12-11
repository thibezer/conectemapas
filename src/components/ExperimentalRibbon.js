/* ==========================================================================
   ConecteMapas - ExperimentalRibbon (SRP Module)
   Aba "Experimental" da ribbon: ferramentas de loteamento, sinalização e vegetação
   (Estúdio Urbano, quadras, lotes, ruas por eixo, sinalização vertical e horizontal).
   Módulo puro (sem DOM): declara a aba e calcula o estado dinâmico dos itens.
   ========================================================================== */

export const EXPERIMENTAL_TAB_ID = 'experimental';
export const EXPERIMENTAL_ITEM_PREFIX = 'exp-';

const svg = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const ICONES = {
  quadra: svg('<polygon points="4 6 12 3 20 6 20 18 12 21 4 18 4 6"/><line x1="4" y1="12" x2="20" y2="12"/>'),
  lotes: svg('<rect x="3" y="4" width="18" height="16" rx="1"/><line x1="9" y1="4" x2="9" y2="20"/><line x1="15" y1="4" x2="15" y2="20"/><line x1="3" y1="12" x2="21" y2="12"/>'),
  rua: svg('<path d="M4 19 8 5"/><path d="M16 5l4 14"/><line x1="12" y1="6" x2="12" y2="9"/><line x1="12" y1="13" x2="12" y2="17"/>'),
  eixoRua: svg('<path d="M3 12h18"/><path d="M5 7h14"/><path d="M5 17h14"/>'),
  placa: svg('<polygon points="12 2 21 7 21 15 12 20 3 15 3 7 12 2"/><line x1="12" y1="20" x2="12" y2="23"/>'),
  faixa: svg('<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="10" x2="20" y2="10"/><line x1="4" y1="14" x2="20" y2="14"/><line x1="4" y1="18" x2="20" y2="18"/>'),
  reducaoTravessia: svg('<path d="M2 7h4l3 4h6l3-4h4"/><line x1="12" y1="3" x2="12" y2="11"/><line x1="7" y1="15" x2="17" y2="15"/><line x1="7" y1="19" x2="17" y2="19"/>'),
  faixaElevada: svg('<polygon points="2 16 6 10 18 10 22 16"/><line x1="8" y1="12" x2="8" y2="14"/><line x1="12" y1="12" x2="12" y2="14"/><line x1="16" y1="12" x2="16" y2="14"/>'),
  detectar: svg('<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><circle cx="17" cy="17" r="3"/><path d="m19.2 19.2 2 2"/>'),
  planta: svg('<path d="M12 22V13"/><circle cx="12" cy="8" r="6"/><path d="M12 17c-2.5 0-4-1.5-4-1.5"/>'),
  camadas: svg('<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/>')
};

export const EXPERIMENTAL_ITEM_IDS = [
  'exp-draw-block',
  'exp-subdivide-lots',
  'exp-detect-blocks',
  'exp-draw-street',
  'exp-convert-street',
  'exp-place-sign',
  'exp-place-crosswalk',
  'exp-place-raised-crosswalk',
  'exp-place-crossing-reduction',
  'exp-place-plant',
  'exp-ensure-layers'
];

/** Aba "Experimental": criação de quadras, lotes, ruas e sinalização. */
export function buildExperimentalTab() {
  return {
    id: EXPERIMENTAL_TAB_ID,
    rotulo: 'Experimental',
    grupos: [
      {
        id: 'grp-exp-quadras',
        rotulo: 'Quadras & Lotes',
        itens: [
          {
            id: 'exp-draw-block',
            rotulo: 'Desenhar Quadra',
            icone: ICONES.quadra,
            tamanho: 'grande',
            tipo: 'toggle',
            ativo: false,
            rotuloAcessivel: 'Desenhar polígono de quadra na camada Quadras'
          },
          {
            id: 'exp-subdivide-lots',
            rotulo: 'Subdividir Lotes',
            icone: ICONES.lotes,
            tamanho: 'grande',
            disabled: true,
            rotuloAcessivel: 'Subdividir o polígono selecionado em lotes paramétricos'
          },
          {
            id: 'exp-detect-blocks',
            rotulo: 'Detectar Quadras',
            icone: ICONES.detectar,
            tamanho: 'grande',
            rotuloAcessivel: 'Criar quadras nos espaços fechados pelas ruas'
          }
        ]
      },
      {
        id: 'grp-exp-ruas',
        rotulo: 'Sistema Viário',
        itens: [
          {
            id: 'exp-draw-street',
            rotulo: 'Traçar Rua',
            icone: ICONES.rua,
            tamanho: 'grande',
            tipo: 'toggle',
            ativo: false,
            rotuloAcessivel: 'Traçar eixo no mapa para gerar rua com pista e calçadas'
          },
          {
            id: 'exp-convert-street',
            rotulo: 'Eixo → Rua',
            icone: ICONES.eixoRua,
            tamanho: 'pequeno',
            disabled: true,
            rotuloAcessivel: 'Converter linha(s) selecionada(s) em rua'
          }
        ]
      },
      {
        id: 'grp-exp-sinal',
        rotulo: 'Sinalização',
        itens: [
          {
            id: 'exp-place-sign',
            rotulo: 'Placa Vertical',
            icone: ICONES.placa,
            tamanho: 'grande',
            tipo: 'toggle',
            ativo: false,
            rotuloAcessivel: 'Inserir placa de sinalização ao clicar no mapa'
          },
          {
            id: 'exp-place-crosswalk',
            rotulo: 'Faixa Pedestres',
            icone: ICONES.faixa,
            tamanho: 'grande',
            tipo: 'toggle',
            ativo: false,
            rotuloAcessivel: 'Desenhar linha transversal para gerar faixa de pedestres'
          },
          {
            id: 'exp-place-raised-crosswalk',
            rotulo: 'Faixa Elevada',
            icone: ICONES.faixaElevada,
            tamanho: 'grande',
            tipo: 'toggle',
            ativo: false,
            rotuloAcessivel: 'Desenhar linha transversal para gerar faixa elevada (NBR 9050 Fig. 92)'
          },
          {
            id: 'exp-place-crossing-reduction',
            rotulo: 'Redução Travessia',
            icone: ICONES.reducaoTravessia,
            tamanho: 'grande',
            tipo: 'toggle',
            ativo: false,
            rotuloAcessivel: 'Traçar linha no meio-fio para gerar redução do percurso de travessia (NBR 9050 Fig. 91)'
          }
        ]
      },
      {
        id: 'grp-exp-veg',
        rotulo: 'Vegetação',
        itens: [
          {
            id: 'exp-place-plant',
            rotulo: 'Árvores e Plantas',
            icone: ICONES.planta,
            tamanho: 'grande',
            tipo: 'toggle',
            ativo: false,
            rotuloAcessivel: 'Inserir árvores, palmeiras, arbustos e plantas ao clicar no mapa'
          }
        ]
      },
      {
        id: 'grp-exp-org',
        rotulo: 'Camadas',
        itens: [
          {
            id: 'exp-ensure-layers',
            rotulo: 'Camadas Urbanas',
            icone: ICONES.camadas,
            tamanho: 'pequeno',
            rotuloAcessivel: 'Criar camadas Quadras, Lotes, Sistema Viário, Sinalização e Vegetação'
          }
        ]
      }
    ]
  };
}

/**
 * Calcula o estado dinâmico dos itens da aba Experimental.
 * @param {Object} ctx
 * @param {string|null} [ctx.activeMode] 'block'|'street'|'sign'|'crosswalk'|'plant'|null
 * @param {boolean} [ctx.hasPolygonSelected]
 * @param {boolean} [ctx.hasLineSelected]
 * @param {boolean} [ctx.readOnly]
 */
export function computeExperimentalState({
  activeMode = null,
  hasPolygonSelected = false,
  hasLineSelected = false,
  readOnly = false
} = {}) {
  return {
    'exp-draw-block': { ativo: activeMode === 'block', disabled: !!readOnly },
    'exp-subdivide-lots': { disabled: !!readOnly || !hasPolygonSelected },
    'exp-detect-blocks': { disabled: !!readOnly },
    'exp-draw-street': { ativo: activeMode === 'street', disabled: !!readOnly },
    'exp-convert-street': { disabled: !!readOnly || !hasLineSelected },
    'exp-place-sign': { ativo: activeMode === 'sign', disabled: !!readOnly },
    'exp-place-crosswalk': { ativo: activeMode === 'crosswalk', disabled: !!readOnly },
    'exp-place-raised-crosswalk': { ativo: activeMode === 'raised_crosswalk', disabled: !!readOnly },
    'exp-place-crossing-reduction': { ativo: activeMode === 'crossing_reduction', disabled: !!readOnly },
    'exp-place-plant': { ativo: activeMode === 'plant', disabled: !!readOnly },
    'exp-ensure-layers': { disabled: !!readOnly }
  };
}
