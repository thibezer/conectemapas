/* ==========================================================================
   ConecteMapas - ViewRibbon (SRP Module)
   Abas "Projeto" e "Dados" da ribbon: ciclo do projeto, vista do mapa e painéis.
   Módulo puro (sem DOM): define as abas e calcula o estado dos botões que
   dependem do app (histórico, snap, zoom automático, painéis abertos).
   A aba "Modificar" está em ModifyRibbon.js.
   ========================================================================== */

import { ICONES as ICONES_COMUNS } from './ModifyRibbon.js';

const svg = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const ICONES = {
  ...ICONES_COMUNS,
  projeto: svg('<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/><line x1="12" y1="10" x2="12" y2="16"/><line x1="9" y1="13" x2="15" y2="13"/>'),
  salvar: svg('<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>'),
  popup: svg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
  buscar: svg('<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/><line x1="11" y1="8" x2="11" y2="14"/>'),
  layout: svg('<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/>'),
  importExport: svg('<path d="M7 16V4m0 0-3 3m3-3 3 3"/><path d="M17 8v12m0 0-3-3m3 3 3-3"/>'),
  conta: svg('<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'),
  compartilhar: svg('<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>'),
  rotulos: svg('<path d="M12 2H2v10l9.29 9.29a1 1 0 0 0 1.42 0l8.58-8.58a1 1 0 0 0 0-1.42Z"/><circle cx="7" cy="7" r="1.5"/>'),
  qualidade: svg('<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>'),
  preferencias: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>')
};

/** Botões das abas Projeto, Exibir e Dados cujo estado vem do app (ver computeViewState). */
export const VIEW_ITEM_IDS = [
  'btn-undo',
  'btn-redo',
  'btn-fit',
  'btn-toggle-snap',
  'btn-toggle-popup',
  'btn-toggle-layers',
  'btn-toggle-table'
];

/** Aba "Projeto": ciclo do projeto, histórico, saída/colaboração, preferências e conta. */
export function buildProjectTab({ accountName = '' } = {}) {
  return {
    id: 'projeto',
    rotulo: 'Projeto',
    grupos: [
      {
        id: 'grp-projeto',
        rotulo: 'Projeto',
        itens: [
          { id: 'btn-open-project', rotulo: 'Projeto', icone: ICONES.projeto, tamanho: 'grande', rotuloAcessivel: 'Novo projeto ou excluir o projeto aberto' },
          { id: 'btn-manual-save', rotulo: 'Salvar', icone: ICONES.salvar, tamanho: 'grande', atalho: 'Ctrl+S' },
          { id: 'btn-undo', rotulo: 'Desfazer', icone: ICONES.desfazer, tamanho: 'pequeno', atalho: 'Ctrl+Z', disabled: true },
          { id: 'btn-redo', rotulo: 'Refazer', icone: ICONES.refazer, tamanho: 'pequeno', atalho: 'Ctrl+Y', disabled: true }
        ]
      },
      {
        id: 'grp-saida',
        rotulo: 'Saída & Equipe',
        itens: [
          { id: 'btn-open-print-composer', rotulo: 'Impressão', icone: ICONES.layout, tamanho: 'grande', rotuloAcessivel: 'Abrir compositor de pranchas e impressão' },
          { id: 'btn-open-share', rotulo: 'Compartilhar', icone: ICONES.compartilhar, tamanho: 'grande' }
        ]
      },
      {
        id: 'grp-conta',
        rotulo: 'Conta',
        itens: [
          { id: 'btn-open-preferences', rotulo: 'Preferências', icone: ICONES.preferencias, tamanho: 'pequeno', rotuloAcessivel: 'Abrir preferências do mapa' },
          { id: 'btn-open-account', rotulo: accountName || 'Entrar', icone: ICONES.conta, tamanho: 'grande' }
        ]
      }
    ]
  };
}

/** Aba "Exibir": vista do mapa, painéis da tela e opções de visualização. */
export function buildDisplayTab() {
  return {
    id: 'exibir',
    rotulo: 'Exibir',
    grupos: [
      {
        id: 'grp-mapa',
        rotulo: 'Mapa',
        itens: [
          { id: 'btn-fit', rotulo: 'Enquadrar tudo', icone: ICONES.enquadrar, tamanho: 'grande', atalho: 'Z' },
          { id: 'btn-toggle-snap', rotulo: 'Snap', icone: ICONES.snap, tamanho: 'pequeno', tipo: 'toggle', ativo: false, atalho: 'S', rotuloAcessivel: 'Snap magnético a vértices' }
        ]
      },
      {
        id: 'grp-paineis',
        rotulo: 'Painéis',
        itens: [
          { id: 'btn-toggle-layers', rotulo: 'Camadas', icone: ICONES.painelCamadas, tamanho: 'grande', tipo: 'toggle', ativo: false, rotuloAcessivel: 'Mostrar ou ocultar o painel de camadas' },
          { id: 'btn-toggle-table', rotulo: 'Tabela', icone: ICONES.tabela, tamanho: 'grande', tipo: 'toggle', ativo: false, rotuloAcessivel: 'Mostrar ou ocultar a tabela de atributos (Ctrl+K busca na tabela)' }
        ]
      },
      {
        id: 'grp-exibicao',
        rotulo: 'Exibição',
        itens: [
          { id: 'btn-toggle-labels', rotulo: 'Rótulos: On', icone: ICONES.rotulos, tamanho: 'pequeno', tipo: 'toggle', ativo: true, rotuloAcessivel: 'Mostrar ou ocultar os rótulos das feições no mapa' },
          { id: 'btn-toggle-popup', rotulo: 'Balão: Off', icone: ICONES.popup, tamanho: 'pequeno', tipo: 'toggle', ativo: false, rotuloAcessivel: 'Ativar ou desativar o balão de detalhes ao clicar nas formas' },
          { id: 'btn-canvas-quality', rotulo: 'Qualidade: Alta', icone: ICONES.qualidade, tamanho: 'pequeno', rotuloAcessivel: 'Alternar qualidade do mapa (Alta, Média ou Baixa)' }
        ]
      }
    ]
  };
}

/** Aba "Dados": entrada e saída de dados e busca avançada. */
export function buildDataTab() {
  return {
    id: 'dados',
    rotulo: 'Dados',
    grupos: [
      {
        id: 'grp-dados',
        rotulo: 'Dados',
        itens: [
          { id: 'btn-open-import-export', rotulo: 'Import / Export', icone: ICONES.importExport, tamanho: 'grande' },
          { id: 'btn-open-adv-search', rotulo: 'Buscar', icone: ICONES.buscar, tamanho: 'grande', atalho: 'Ctrl+Shift+F' }
        ]
      }
    ]
  };
}

/**
 * Estado dos botões que dependem do app.
 * @param {Object} ctx
 * @param {{undo?: number, redo?: number}} [ctx.history] Passos disponíveis no histórico
 * @param {boolean} [ctx.snap] Snap ligado
 * @param {boolean} [ctx.popupEnabled] Balão de detalhes automático ao clicar ligado
 * @param {boolean} [ctx.layersOpen] Painel de camadas visível
 * @param {boolean} [ctx.tableOpen] Tabela de atributos expandida
 * @param {boolean} [ctx.isDrawing] Desenho em andamento (habilita desfazer vértice e bloqueia refazer)
 * @returns {Record<string, Object>} id do item → propriedades parciais
 */
export function computeViewState({ history = {}, snap = false, popupEnabled = false, layersOpen = false, tableOpen = false, isDrawing = false } = {}) {
  const popupOn = !!popupEnabled;
  return {
    'btn-undo': { disabled: !(history.undo > 0 || isDrawing) },
    'btn-redo': { disabled: !(history.redo > 0 && !isDrawing) },
    'btn-fit': { disabled: false },
    'btn-toggle-snap': { ativo: !!snap },
    'btn-toggle-popup': { ativo: popupOn, rotulo: popupOn ? 'Balão: On' : 'Balão: Off' },
    'btn-toggle-layers': { ativo: !!layersOpen },
    'btn-toggle-table': { ativo: !!tableOpen }
  };
}
