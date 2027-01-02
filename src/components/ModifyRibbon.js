/* ==========================================================================
   ConecteMapas - ModifyRibbon (SRP Module)
   Aba "Modificar" da ribbon (estilo Revit): reúne em um só lugar tudo o que age
   sobre a seleção. Este módulo é puro (sem DOM): define a aba e calcula, a partir
   da seleção, quais comandos ficam habilitados e como se apresentam.
   ========================================================================== */

export const MODIFY_TAB_ID = 'modificar';
export const MODIFY_ITEM_PREFIX = 'mod-';
export const MODIFY_LAYER_PREFIX = 'mod-layer:';

const svg = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const EYE = '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>';
const LOCK_BODY = '<rect x="3" y="11" width="18" height="11" rx="2"/>';

/** Ícones compartilhados com as outras abas da ribbon (ver ViewRibbon.js). */
export const ICONES = {
  selecionarTudo: svg('<path d="M4 8V6a2 2 0 0 1 2-2h2"/><path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M20 16v2a2 2 0 0 1-2 2h-2"/><path d="M8 20H6a2 2 0 0 1-2-2v-2"/><rect x="8" y="8" width="8" height="8" rx="1.5" fill="currentColor" fill-opacity="0.22"/>'),
  laco: svg('<path d="M7 18c-2.5-.8-4-2.8-4-5.2C3 8.5 7 5 12 5s9 3.5 9 7.8c0 3.2-2.6 5.9-6.2 6.7"/><circle cx="7" cy="18" r="2.2"/><path d="M8.5 19.6 10 22"/>'),
  limpar: svg('<path d="M17 7 7 17M7 7l10 10"/>'),
  zoom: svg('<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22"/>'),
  propriedades: svg('<line x1="5" y1="20" x2="5" y2="14"/><line x1="5" y1="10" x2="5" y2="4"/><line x1="12" y1="20" x2="12" y2="11"/><line x1="12" y1="7" x2="12" y2="4"/><line x1="19" y1="20" x2="19" y2="15"/><line x1="19" y1="11" x2="19" y2="4"/><line x1="2.5" y1="14" x2="7.5" y2="14"/><line x1="9.5" y1="7" x2="14.5" y2="7"/><line x1="16.5" y1="15" x2="21.5" y2="15"/>'),
  tabela: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9.5h18M3 15h18M9.5 4v16"/>'),
  balao: svg('<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
  copiar: svg('<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M16 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/>'),
  estilo: svg('<path d="M12 21a9 9 0 1 1 9-9c0 2.7-1.8 3.6-4 3.6h-1.8a1.8 1.8 0 0 0-1.4 2.9A1.8 1.8 0 0 1 12 21z"/><circle cx="7.5" cy="11.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="11.5" cy="7.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="16" cy="10.5" r="1.2" fill="currentColor" stroke="none"/>'),
  contaGotas: svg('<path d="m13.5 6.5 4 4"/><path d="m5 15 6.5-6.5"/><path d="m19 9-4.5-4.5a2.1 2.1 0 0 0-3 0L4 12v4l-1.5 1.5 2 2L6 18h4l7.5-7.5a2.1 2.1 0 0 0 0-3z"/>'),
  inverter: svg('<path d="m17 3 4 4-4 4"/><path d="M4 11V9a2 2 0 0 1 2-2h15"/><path d="m7 21-4-4 4-4"/><path d="M20 13v2a2 2 0 0 1-2 2H3"/>'),
  unir: svg('<path d="M4 8a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v2h4a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2v-2H6a2 2 0 0 1-2-2V8z" fill="currentColor" fill-opacity="0.2"/><path d="M10 10h4v4h-4z" stroke-dasharray="1.8 2" opacity="0.65"/>'),
  unirPonte: svg('<rect x="2.5" y="7" width="6.5" height="10" rx="1.5" fill="currentColor" fill-opacity="0.2"/><rect x="15" y="7" width="6.5" height="10" rx="1.5" fill="currentColor" fill-opacity="0.2"/><path d="M9 12h6" stroke-dasharray="2.5 2"/>'),
  dividir: svg('<circle cx="6.5" cy="6.5" r="2.8"/><circle cx="6.5" cy="17.5" r="2.8"/><path d="M20 5 8.5 15.5"/><path d="M14 14 20 19"/><path d="M8.5 8.5 12 12"/>'),
  simplificar: svg('<path d="M3 17.5 8 9.5l5.5 4.5L21 5.5"/><circle cx="3" cy="17.5" r="1.6" fill="currentColor"/><circle cx="21" cy="5.5" r="1.6" fill="currentColor"/>'),
  vertices: svg('<path d="M5 19 9 6l10 3-3 10-11 0z" fill="currentColor" fill-opacity="0.16"/><circle cx="5" cy="19" r="1.8" fill="currentColor" stroke="none"/><circle cx="9" cy="6" r="1.8" fill="currentColor" stroke="none"/><circle cx="19" cy="9" r="1.8" fill="currentColor" stroke="none"/><circle cx="16" cy="19" r="1.8" fill="currentColor" stroke="none"/>'),
  duplicar: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V5a2 2 0 0 1 2-2h9a1 1 0 0 1 1 1v1"/>'),
  buffer: svg('<circle cx="12" cy="12" r="3.5" fill="currentColor" fill-opacity="0.3"/><circle cx="12" cy="12" r="9" stroke-dasharray="3.2 2.4"/>'),
  offset: svg('<path d="M4 20V10a6 6 0 0 1 6-6h10"/><path d="M10 20v-7a3 3 0 0 1 3-3h7" stroke-dasharray="3 2.5"/>'),
  mover: svg('<path d="M5.5 9 2.5 12l3 3"/><path d="M9 5.5 12 2.5l3 3"/><path d="M15 18.5 12 21.5l-3-3"/><path d="M18.5 9l3 3-3 3"/><path d="M3 12h18"/><path d="M12 3v18"/>'),
  girar: svg('<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>'),
  espelhar: svg('<path d="M12 3v18" stroke-dasharray="2.8 2.4"/><path d="M9 6 3 17h6z" fill="currentColor" fill-opacity="0.22"/><path d="M15 6l6 11h-6z"/>'),
  escalar: svg('<rect x="3" y="11" width="10" height="10" rx="1.5" fill="currentColor" fill-opacity="0.2"/><path d="M14 4h6v6"/><path d="m20 4-6.5 6.5"/>'),
  aparar: svg('<path d="M12 3v18"/><path d="M3 12h9"/><path d="M14.5 12H21" stroke-dasharray="2.5 2.5" opacity="0.55"/><path d="m15.5 9.5 3.5 5M19 9.5l-3.5 5"/>'),
  estender: svg('<path d="M20 3v18"/><path d="M3 12h12.5"/><path d="m12 8.5 4 3.5-4 3.5"/>'),
  concordar: svg('<path d="M5 11V5h6" stroke-dasharray="2.4 2.4" opacity="0.5"/><path d="M5 20v-7a8 8 0 0 1 8-8h7"/>'),
  chanfrar: svg('<path d="M5 11V5h6" stroke-dasharray="2.4 2.4" opacity="0.5"/><path d="M5 20v-8l7-7h8"/>'),
  matriz: svg('<rect x="3.5" y="3.5" width="7" height="7" rx="1.2" fill="currentColor" fill-opacity="0.22"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.2"/>'),
  matrizPolar: svg('<circle cx="12" cy="12" r="7" stroke-dasharray="2.5 2.5" opacity="0.5"/><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="12" cy="5" r="2" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="2" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="2" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="2" fill="currentColor" stroke="none"/>'),
  hachura: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M3.5 11 11 3.5M4.5 19.5 19.5 4.5M13 20.5 20.5 13"/>'),
  excluir: svg('<path d="M4 6.5h16"/><path d="M9 6.5V4h6v2.5"/><path d="M18.5 6.5 17.5 19a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 19l-1-12.5"/><path d="M10 11v5.5M14 11v5.5"/>'),
  camada: svg('<path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="currentColor" fill-opacity="0.16"/>'),
  bloquear: svg(`${LOCK_BODY}<path d="M7.5 11V7a4.5 4.5 0 0 1 9 0v4"/>`),
  desbloquear: svg(`${LOCK_BODY}<path d="M7.5 11V7a4.5 4.5 0 0 1 8.6-1.8"/>`),
  mostrar: svg(EYE),
  ocultar: svg(`${EYE}<path d="m3 3 18 18"/>`),
  regua: svg('<rect width="20" height="9" x="2" y="7.5" rx="1.5"/><line x1="6.5" y1="7.5" x2="6.5" y2="12.5"/><line x1="10.5" y1="7.5" x2="10.5" y2="11"/><line x1="14.5" y1="7.5" x2="14.5" y2="12.5"/><line x1="18" y1="7.5" x2="18" y2="11"/>'),
  desfazer: svg('<path d="M4 7.5v5.5h5.5"/><path d="M20 17a8 8 0 0 0-8-8 8 8 0 0 0-5.4 2.1L4 13"/>'),
  refazer: svg('<path d="M20 7.5v5.5h-5.5"/><path d="M4 17a8 8 0 0 1 8-8 8 8 0 0 1 5.4 2.1L20 13"/>'),
  snap: svg('<path d="m6 15-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.35-6.35a2.14 2.14 0 0 0-3-3L6 15Z"/><path d="m5 8 4 4"/><path d="m12 15 4 4"/>'),
  zoomAuto: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6"/><path d="M8 11h6"/>'),
  painelCamadas: svg('<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>'),
  enquadrar: svg('<path d="M8 3.5H5.5a2 2 0 0 0-2 2V8M20.5 8V5.5a2 2 0 0 0-2-2H16M16 20.5h2.5a2 2 0 0 0 2-2V16M3.5 16v2.5a2 2 0 0 0 2 2H8"/>')
};

const VERTEX_EDITABLE = new Set(['Polygon', 'LineString', 'Point', 'Circle']);
const SIMPLIFIABLE = new Set(['Polygon', 'LineString']);
const GEOMETRY_COPY = new Set(['Polygon', 'LineString', 'Point', 'Circle', 'Text']);

/**
 * Aba "Modificar". Grupos na ordem em que o fluxo costuma ir: escolher → ver/editar
 * propriedades → estilo → geometria → editar → organizar → medir → histórico.
 * @returns {import('@thibezer/ui-components-kit').RibbonAba}
 */
export function buildModifyTab() {
  return {
    id: MODIFY_TAB_ID,
    rotulo: 'Modificar',
    contextual: true,
    grupos: [
      {
        id: 'grp-mod-selecao',
        rotulo: 'Seleção',
        icone: ICONES.selecionarTudo,
        prioridade: 2,
        itens: [
          { id: 'mod-select-all', rotulo: 'Selecionar tudo', icone: ICONES.selecionarTudo, tamanho: 'grande', atalho: 'Ctrl+A' },
          { id: 'mod-fit', rotulo: 'Enquadrar tudo', icone: ICONES.enquadrar, tamanho: 'grande', atalho: 'Z' },
          { id: 'mod-lasso', rotulo: 'Laço', icone: ICONES.laco, tamanho: 'pequeno', tipo: 'ferramenta', atalho: 'Q' },
          { id: 'mod-clear', rotulo: 'Limpar', icone: ICONES.limpar, tamanho: 'pequeno', atalho: 'Esc' },
          { id: 'mod-zoom', rotulo: 'Zoom seleção', icone: ICONES.zoom, tamanho: 'pequeno', rotuloAcessivel: 'Enquadrar a seleção no mapa' }
        ]
      },
      {
        id: 'grp-mod-propriedades',
        rotulo: 'Propriedades',
        icone: ICONES.propriedades,
        prioridade: 3,
        itens: [
          { id: 'mod-inspect', rotulo: 'Propriedades', icone: ICONES.propriedades, tamanho: 'grande' },
          { id: 'mod-table', rotulo: 'Tabela', icone: ICONES.tabela, tamanho: 'pequeno' },
          { id: 'mod-popup', rotulo: 'Balão', icone: ICONES.balao, tamanho: 'pequeno' },
          {
            id: 'mod-copy', rotulo: 'Copiar como', icone: ICONES.copiar, tamanho: 'pequeno',
            filhos: [
              { id: 'mod-copy-geojson', rotulo: 'GeoJSON', tipo: 'botao' },
              { id: 'mod-copy-wkt', rotulo: 'WKT', tipo: 'botao' },
              { id: 'mod-copy-coords', rotulo: 'Coordenadas', tipo: 'botao' }
            ]
          }
        ]
      },
      {
        id: 'grp-mod-estilo',
        rotulo: 'Estilo',
        icone: ICONES.estilo,
        prioridade: 3,
        itens: [
          { id: 'mod-style', rotulo: 'Cores', icone: ICONES.estilo, tamanho: 'grande' },
          { id: 'mod-eyedropper', rotulo: 'Copiar estilo', icone: ICONES.contaGotas, tamanho: 'pequeno', tipo: 'ferramenta', atalho: 'I' },
          { id: 'mod-invert', rotulo: 'Inverter cores', icone: ICONES.inverter, tamanho: 'pequeno' }
        ]
      },
      {
        id: 'grp-mod-geometria',
        rotulo: 'Geometria',
        icone: ICONES.unir,
        prioridade: 4,
        itens: [
          { id: 'mod-join', rotulo: 'Unir', icone: ICONES.unir, tamanho: 'grande', atalho: 'J' },
          { id: 'mod-split', rotulo: 'Dividir', icone: ICONES.dividir, tamanho: 'grande', tipo: 'ferramenta', atalho: 'K' },
          { id: 'mod-join-bridge', rotulo: 'Unir c/ ponte', icone: ICONES.unirPonte, tamanho: 'pequeno', atalho: 'Shift+J', rotuloAcessivel: 'Unir com ponte' },
          { id: 'mod-simplify', rotulo: 'Simplificar', icone: ICONES.simplificar, tamanho: 'pequeno' }
        ]
      },
      {
        id: 'grp-mod-editar',
        rotulo: 'Editar',
        icone: ICONES.vertices,
        prioridade: 5,
        itens: [
          { id: 'mod-vertices', rotulo: 'Vértices', icone: ICONES.vertices, tamanho: 'grande' },
          { id: 'mod-move', rotulo: 'Mover', icone: ICONES.mover, tamanho: 'grande', tipo: 'ferramenta', atalho: 'O', rotuloAcessivel: 'Mover feições selecionadas' },
          { id: 'mod-offset', rotulo: 'Offset', icone: ICONES.offset, tamanho: 'grande', tipo: 'ferramenta', rotuloAcessivel: 'Offset paralelo' },
          { id: 'mod-duplicate', rotulo: 'Duplicar', icone: ICONES.duplicar, tamanho: 'pequeno' },
          { id: 'mod-buffer', rotulo: 'Buffer', icone: ICONES.buffer, tamanho: 'pequeno' },
          { id: 'mod-delete', rotulo: 'Excluir', icone: ICONES.excluir, tamanho: 'pequeno', atalho: 'Del' }
        ]
      },
      {
        id: 'grp-mod-transformar',
        rotulo: 'Transformar',
        icone: ICONES.girar,
        prioridade: 4,
        itens: [
          { id: 'mod-rotate', rotulo: 'Girar', icone: ICONES.girar, tamanho: 'pequeno', tipo: 'ferramenta' },
          { id: 'mod-mirror', rotulo: 'Espelhar', icone: ICONES.espelhar, tamanho: 'pequeno', tipo: 'ferramenta' },
          { id: 'mod-scale', rotulo: 'Escalar', icone: ICONES.escalar, tamanho: 'pequeno', tipo: 'ferramenta' },
          { id: 'mod-array', rotulo: 'Matriz', icone: ICONES.matriz, tamanho: 'pequeno', tipo: 'ferramenta' },
          { id: 'mod-array-polar', rotulo: 'Matriz polar', icone: ICONES.matrizPolar, tamanho: 'pequeno', tipo: 'ferramenta' }
        ]
      },
      {
        id: 'grp-mod-desenho',
        rotulo: 'Traço',
        icone: ICONES.concordar,
        prioridade: 5,
        itens: [
          { id: 'mod-trim', rotulo: 'Aparar', icone: ICONES.aparar, tamanho: 'pequeno', tipo: 'ferramenta' },
          { id: 'mod-extend', rotulo: 'Estender', icone: ICONES.estender, tamanho: 'pequeno', tipo: 'ferramenta' },
          { id: 'mod-fillet', rotulo: 'Concordar', icone: ICONES.concordar, tamanho: 'pequeno', tipo: 'ferramenta', rotuloAcessivel: 'Concordância (arredondar canto)' },
          { id: 'mod-chamfer', rotulo: 'Chanfrar', icone: ICONES.chanfrar, tamanho: 'pequeno', tipo: 'ferramenta' },
          { id: 'mod-hatch', rotulo: 'Hachura', icone: ICONES.hachura, tamanho: 'pequeno', tipo: 'ferramenta', rotuloAcessivel: 'Hachurar (Shift+clique remove)' }
        ]
      },
      {
        id: 'grp-mod-organizar',
        rotulo: 'Organizar',
        icone: ICONES.camada,
        prioridade: 4,
        itens: [
          { id: 'mod-layer', rotulo: 'Camada', icone: ICONES.camada, tamanho: 'grande', filhos: [] },
          { id: 'mod-lock', rotulo: 'Bloquear', icone: ICONES.bloquear, tamanho: 'pequeno' },
          { id: 'mod-visible', rotulo: 'Ocultar', icone: ICONES.ocultar, tamanho: 'pequeno' }
        ]
      },
      {
        id: 'grp-mod-medir',
        rotulo: 'Medir',
        icone: ICONES.regua,
        prioridade: 1,
        itens: [
          { id: 'mod-measure', rotulo: 'Régua', icone: ICONES.regua, tamanho: 'grande', tipo: 'ferramenta', atalho: 'M' }
        ]
      },
      {
        id: 'grp-mod-historico',
        rotulo: 'Histórico',
        icone: ICONES.desfazer,
        prioridade: 1,
        itens: [
          { id: 'mod-undo', rotulo: 'Desfazer', icone: ICONES.desfazer, tamanho: 'pequeno', atalho: 'Ctrl+Z' },
          { id: 'mod-redo', rotulo: 'Refazer', icone: ICONES.refazer, tamanho: 'pequeno', atalho: 'Ctrl+Y' }
        ]
      }
    ]
  };
}

/**
 * Estado de cada comando da aba para a seleção atual. Sempre devolve todos os ids,
 * para que quem aplica possa comparar com o estado anterior e só tocar no que mudou.
 *
 * @param {Object} ctx
 * @param {Array<Object>} ctx.features Feições selecionadas (versões atuais)
 * @param {Array<Object>} [ctx.layers] Camadas do projeto
 * @param {{undo?: number, redo?: number}} [ctx.history] Passos disponíveis no histórico
 * @param {string} [ctx.activeTool] Ferramenta ativa do mapa
 * @param {boolean} [ctx.isDrawing] Indica se há desenho em andamento (habilita desfazer vértice e bloqueia refazer)
 * @returns {Record<string, Object>} id do item → propriedades parciais (disabled, rotulo, icone, ativo, filhos)
 */
export function computeModifyState({ features = [], layers = [], history = {}, activeTool = 'select', isDrawing = false } = {}) {
  const sel = features.filter(Boolean);
  const n = sel.length;
  const unlocked = sel.filter(f => f.locked !== true);
  const u = unlocked.length;
  const single = n === 1 ? sel[0] : null;
  const allLocked = n > 0 && u === 0;
  const allHidden = n > 0 && sel.every(f => f.visible === false);
  const none = n === 0;

  const joinable = u >= 2;
  const canVertices = !!single && single.locked !== true && VERTEX_EDITABLE.has(single.type);
  const canDuplicate = !!single && single.locked !== true;
  const canSimplify = unlocked.some(f => SIMPLIFIABLE.has(f.type));
  const canCopyGeometry = n > 0 && sel.every(f => GEOMETRY_COPY.has(f.type));
  const hasLayers = layers.length > 0;

  return {
    'mod-select-all': { disabled: false },
    'mod-lasso': { disabled: false, ativo: activeTool === 'pen-select' },
    'mod-clear': { disabled: none },
    'mod-zoom': { disabled: none },

    'mod-inspect': { disabled: !single },
    'mod-table': { disabled: none },
    'mod-popup': { disabled: !single },
    'mod-copy': { disabled: !canCopyGeometry },
    'mod-copy-geojson': { disabled: !canCopyGeometry },
    'mod-copy-wkt': { disabled: !single || !canCopyGeometry },
    'mod-copy-coords': { disabled: !single },

    'mod-style': { disabled: u === 0 },
    'mod-eyedropper': { disabled: false, ativo: activeTool === 'eyedropper' },
    'mod-invert': { disabled: !unlocked.some(f => f.type !== 'Text' && !/LineString/.test(f.type)) },

    'mod-join': { disabled: !joinable },
    'mod-join-bridge': { disabled: !joinable },
    'mod-split': { disabled: false, ativo: activeTool === 'split' },
    'mod-simplify': { disabled: !canSimplify },

    'mod-vertices': { disabled: !canVertices },
    'mod-move': { disabled: u === 0 && activeTool !== 'move', ativo: activeTool === 'move' },
    'mod-duplicate': { disabled: !canDuplicate },
    'mod-buffer': { disabled: u === 0 },
    'mod-offset': { disabled: false, ativo: activeTool === 'offset' },
    'mod-delete': { disabled: u === 0 },

    // agem sobre a seleção: só ligam com algo desbloqueado selecionado
    ...Object.fromEntries([['mod-rotate', 'rotate'], ['mod-mirror', 'mirror'], ['mod-scale', 'scale'], ['mod-array', 'array'], ['mod-array-polar', 'array-polar']]
      .map(([id, tool]) => [id, { disabled: u === 0 && activeTool !== tool, ativo: activeTool === tool }])),
    // pedem o alvo no clique do mapa
    ...Object.fromEntries([['mod-trim', 'trim'], ['mod-extend', 'extend'], ['mod-fillet', 'fillet'], ['mod-chamfer', 'chamfer'], ['mod-hatch', 'hatch']]
      .map(([id, tool]) => [id, { disabled: false, ativo: activeTool === tool }])),

    'mod-layer': {
      disabled: u === 0 || !hasLayers,
      filhos: layers.map(l => ({
        id: `${MODIFY_LAYER_PREFIX}${l.id}`,
        rotulo: l.name || 'Camada',
        tipo: 'botao',
        ativo: n > 0 && sel.every(f => f.layerId === l.id)
      }))
    },
    'mod-lock': allLocked
      ? { disabled: false, rotulo: 'Desbloquear', icone: ICONES.desbloquear }
      : { disabled: none, rotulo: 'Bloquear', icone: ICONES.bloquear },
    'mod-visible': allHidden
      ? { disabled: u === 0, rotulo: 'Mostrar', icone: ICONES.mostrar }
      : { disabled: u === 0, rotulo: 'Ocultar', icone: ICONES.ocultar },

    'mod-measure': { disabled: false, ativo: activeTool === 'measure' || activeTool === 'measure-area' || activeTool === 'measure-line' },

    'mod-undo': { disabled: !(history.undo > 0 || isDrawing) },
    'mod-redo': { disabled: !(history.redo > 0 && !isDrawing) },
    'mod-fit': { disabled: false }
  };
}
