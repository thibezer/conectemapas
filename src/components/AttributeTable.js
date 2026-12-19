/* ==========================================================================
   ConecteMapas - AttributeTable Component
   Tabela de Atributos em <ui-tabela> (kit): virtualização, ordenação global,
   colunas redimensionáveis, seleção e teclado ficam por conta do kit.
   Aqui só vive o específico do produto: montar as linhas das feições, a busca
   rápida, o filtro vindo da Busca Avançada e a cola com o mapa.
   ========================================================================== */

const TYPE_LABELS = {
  Point: '📍 Ponto',
  LineString: '📏 Linha',
  Polygon: '⬡ Polígono',
  MultiPolygon: '⬡ Multipolígono',
  Circle: '⭕ Círculo',
  Text: '🔤 Texto'
};

const COLUMNS = [
  { id: 'tipo', rotulo: 'Tipo', ordenavel: true, largura: '120px' },
  { id: 'nome', rotulo: 'Nome da Feição', ordenavel: true, largura: '220px' },
  { id: 'camada', rotulo: 'Camada', ordenavel: true, largura: '160px' },
  { id: 'dimensao', rotulo: 'Dimensão / Coordenadas', ordenavel: true, largura: '180px' },
  { id: 'categoria', rotulo: 'Categoria', ordenavel: true, largura: '120px' },
  { id: 'autor', rotulo: 'Autor', ordenavel: true, largura: '110px' },
  { id: 'data', rotulo: 'Criado em', ordenavel: true, largura: '110px', tipo: 'data' }
];

// Formatador único: toLocaleDateString por linha custa segundos com 100 mil feições
const DATE_FMT = new Intl.DateTimeFormat('pt-BR');
const SEARCH_DEBOUNCE_MS = 150;

const normalize = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export class AttributeTable {
  constructor(options = {}) {
    this.features = options.features || [];
    this.layers = options.layers || [];
    this.isCollapsed = true;
    this.searchQuery = '';
    this.externalFilter = null; // Set de ids vindos da Busca Avançada (null = sem filtro)
    this.externalFilterLabel = '';
    this.onClearExternalFilter = options.onClearExternalFilter || (() => {});

    const rawSelect = options.onRowClick || options.onSelect || (() => {});
    this.onRowClick = (feat) => {
      if (!feat) return;
      rawSelect(feat.id, feat);
    };
    this.onDelete = options.onDelete || (() => {});
    this.onCollapseChange = options.onCollapseChange || (() => {});

    this._columnsApplied = false;
    this._pendingSelectId = null;
    this._updateTimer = null;
    this._searchTimer = null;
    this._rowsDirty = true;
    this._rows = [];
  }

  render(container) {
    container.innerHTML = `
      <div class="cm-bottom-table-container ${this.isCollapsed ? 'collapsed' : ''}" id="cm-bottom-table-wrapper">
        <div class="cm-bottom-table-bar" id="cm-bottom-table-header" role="button" tabindex="0" aria-controls="cm-bottom-table-body" aria-expanded="${!this.isCollapsed}">
          <div class="cm-table-bar-left">
            <span id="cm-attribute-table-title" class="cm-table-bar-title">
              📊 Tabela de Atributos (${this.features.length.toLocaleString('pt-BR')})
            </span>
            <span id="cm-attribute-table-subtitle" class="cm-table-bar-subtitle">
              Clique na barra para ${this.isCollapsed ? 'expandir' : 'recolher'}
            </span>
            <span id="cm-table-filter-chip" class="cm-table-filter-chip" hidden>
              <span id="cm-table-filter-chip-text"></span>
              <button id="cm-table-filter-chip-clear" type="button" title="Limpar filtro da busca avançada" aria-label="Limpar filtro da busca avançada">×</button>
            </span>
          </div>

          <div class="cm-table-bar-right">
            <ui-campo-texto
              id="cm-table-search-input"
              placeholder="Buscar feição... (Ctrl+K)"
              aria-label="Buscar na tabela de atributos"
              style="width: 210px; --ui-campo-altura: 24px; --ui-altura-minima: 24px; margin-bottom: 0;">
            </ui-campo-texto>

            <button id="cm-btn-toggle-table" class="cm-table-toggle-btn" type="button">
              ${this.isCollapsed ? '▲ Expandir' : '▼ Recolher'}
            </button>
          </div>
        </div>

        <div class="cm-bottom-table-content" id="cm-bottom-table-body" style="display: ${this.isCollapsed ? 'none' : 'block'}; height: calc(100% - 34px);">
          <ui-tabela id="cm-attribute-ui-table" densidade="compacta" altura-linha="26" aria-label="Tabela de atributos das feições" style="width: 100%; height: 100%;"></ui-tabela>
        </div>
      </div>
    `;

    this._columnsApplied = false;
    this.bindEvents(container);
    this.updateTableData();
  }

  updateData(features, layers) {
    this.features = features || [];
    this.layers = layers || [];
    this._rowsDirty = true;
    this._scheduleUpdate();
  }

  /** Agrupa rajadas de atualizações (sync, colaboração, lote) num único redesenho. */
  _scheduleUpdate() {
    if (this.isCollapsed) { this.updateTableData(); return; } // recolhida: só atualiza o título (barato)
    this._scheduleUpdateNow();
  }

  /** Restringe a tabela aos ids informados (resultado da Busca Avançada). */
  setExternalFilter(ids, label = 'Busca avançada') {
    this.externalFilter = Array.isArray(ids) || ids instanceof Set ? new Set(ids) : null;
    this.externalFilterLabel = label;
    this.updateTableData();
  }

  clearExternalFilter() {
    if (!this.externalFilter) return;
    this.externalFilter = null;
    this.updateTableData();
  }

  /** Texto exibido de cada coluna para uma feição (a tabela do kit ordena e mostra isto). */
  _toRow(f, layerMap) {
    let dim = '';
    const coords = f.coordinates;
    if (f.type === 'Point') {
      const lat = Array.isArray(coords) ? coords[0] : coords?.lat;
      const lng = Array.isArray(coords) ? coords[1] : coords?.lng;
      dim = (lat != null && lng != null && !isNaN(lat) && !isNaN(lng))
        ? `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`
        : '-';
    } else if (f.type === 'LineString') {
      const segs = Array.isArray(coords) ? coords.length : 0;
      dim = f.properties?.['Extensão'] || f.properties?.extensao || `${segs} nós`;
    } else if (f.type === 'Polygon') {
      const segs = Array.isArray(coords) ? coords.length : 0;
      dim = f.properties?.['Área (ha)'] || f.properties?.areaCalculada || `${segs} nós`;
    } else if (f.type === 'MultiPolygon') {
      const parts = Array.isArray(coords) ? coords.length : 0;
      dim = f.properties?.['Área (ha)'] || f.properties?.areaCalculada || `${parts} partes`;
    } else if (f.type === 'Circle') {
      dim = `Raio: ${f.radius ?? 500}m`;
    } else if (f.type === 'Text') {
      dim = f.properties?.text || f.name || 'Rótulo';
    }
    if (f.type === 'LineString' || f.type === 'Polygon' || f.type === 'MultiPolygon') {
      // métricas gravadas usam ponto decimal; a tabela exibe no padrão pt-BR, como o inspetor
      dim = String(dim).replace(/(\d)\.(\d)/g, '$1,$2');
    }

    const tipoFormatado = TYPE_LABELS[f.type] || f.type || 'Feição';
    const created = f.createdAt ? new Date(f.createdAt) : null;
    const row = {
      id: f.id,
      tipo: f.locked ? `🔒 ${tipoFormatado}` : tipoFormatado,
      nome: f.name || 'Sem nome',
      camada: layerMap.get(f.layerId) || 'Padrão',
      dimensao: String(dim),
      categoria: f.category || '-',
      autor: f.createdBy || 'Você',
      data: created && !isNaN(created) ? DATE_FMT.format(created) : '-'
    };
    // texto pesquisável (sem acento, minúsculo), calculado uma vez por linha
    row._busca = normalize(`${row.tipo} ${row.nome} ${row.camada} ${row.dimensao} ${row.categoria} ${row.autor} ${row.data}`);
    return row;
  }

  _buildRows() {
    const layerMap = new Map(this.layers.map(l => [l.id, l.name]));
    this._rows = this.features.map(f => this._toRow(f, layerMap));
    this._rowsDirty = false;
  }

  /** Linhas visíveis na tabela: filtro externo + texto da busca rápida. */
  _getFilteredRows() {
    if (this._rowsDirty) this._buildRows();
    let rows = this._rows;
    if (this.externalFilter) rows = rows.filter(r => this.externalFilter.has(r.id));
    // várias palavras valem em qualquer ordem ("ipê 12" acha "Feição 12 Ipê")
    const tokens = normalize(this.searchQuery.trim()).split(/\s+/).filter(Boolean);
    if (tokens.length) rows = rows.filter(r => tokens.every(tk => r._busca.includes(tk)));
    return rows;
  }

  _updateFilterChip(shownCount) {
    const chip = document.getElementById('cm-table-filter-chip');
    if (!chip) return;
    chip.hidden = !this.externalFilter;
    const text = document.getElementById('cm-table-filter-chip-text');
    if (text && this.externalFilter) {
      // conta só o que ainda existe (feições apagadas depois da busca saem do número)
      const n = this._rowsDirty ? this.externalFilter.size : this._rows.reduce((acc, r) => acc + (this.externalFilter.has(r.id) ? 1 : 0), 0);
      text.textContent = `${this.externalFilterLabel}: ${n.toLocaleString('pt-BR')}`;
    }
  }

  _setTitle(text) {
    const titleEl = document.getElementById('cm-attribute-table-title');
    if (titleEl) titleEl.textContent = text;
  }

  updateTableData() {
    const totalCount = this.features.length;

    // Recolhida: não monta linhas nem mexe na tabela; só mantém o título atual
    if (this.isCollapsed) {
      this._updateFilterChip();
      this._setTitle(`📊 Tabela de Atributos (${totalCount.toLocaleString('pt-BR')})`);
      return;
    }

    const tableEl = document.getElementById('cm-attribute-ui-table');
    if (!tableEl) return;

    const rows = this._getFilteredRows();
    this._updateFilterChip();

    // Colunas só uma vez: reatribuí-las a cada atualização apagava a largura que o usuário ajustou
    if (!this._columnsApplied) {
      tableEl.colunas = COLUMNS;
      this._columnsApplied = true;
    }
    tableEl.dados = rows; // o kit virtualiza, ordena tudo (não só uma página) e mantém a seleção por id

    const filtered = rows.length !== totalCount;
    this._setTitle(rows.length === 0
      ? '📊 Tabela de Atributos (nenhum registro)'
      : `📊 Tabela de Atributos (${filtered ? `${rows.length.toLocaleString('pt-BR')} de ` : ''}${totalCount.toLocaleString('pt-BR')})`);

    if (this._pendingSelectId) {
      const id = this._pendingSelectId;
      this._pendingSelectId = null;
      this._revealRow(tableEl, id);
    }
  }

  _revealRow(tableEl, featId) {
    try { tableEl.rolarPara?.(featId, { selecionar: true }); } catch { /* tabela ainda sem layout */ }
  }

  /** Destaca e rola até a feição na tabela (o kit cuida da janela virtual e da seleção). */
  selectFeature(featId) {
    if (!featId) return;
    const tableEl = document.getElementById('cm-attribute-ui-table');
    if (this.isCollapsed || !tableEl) {
      this._pendingSelectId = featId; // aplicado ao expandir
      return;
    }
    if (this._updateTimer) { this._pendingSelectId = featId; return; } // dados prestes a mudar
    this._revealRow(tableEl, featId);
  }

  toggleCollapse() {
    this.isCollapsed = !this.isCollapsed;
    const wrapper = document.getElementById('cm-bottom-table-wrapper');
    const body = document.getElementById('cm-bottom-table-body');
    const btn = document.getElementById('cm-btn-toggle-table');
    const subtitle = document.getElementById('cm-attribute-table-subtitle');
    const header = document.getElementById('cm-bottom-table-header');

    if (wrapper) wrapper.classList.toggle('collapsed', this.isCollapsed);
    if (body) body.style.display = this.isCollapsed ? 'none' : 'block';
    if (btn) btn.textContent = this.isCollapsed ? '▲ Expandir' : '▼ Recolher';
    if (header) header.setAttribute('aria-expanded', String(!this.isCollapsed));
    if (subtitle) {
      subtitle.textContent = `Clique na barra para ${this.isCollapsed ? 'expandir' : 'recolher'}`;
    }

    if (!this.isCollapsed) {
      // a tabela precisa estar visível para medir o layout; o redesenho vai no próximo quadro
      this._scheduleUpdateNow();
    }
    this.onCollapseChange(this.isCollapsed);
  }

  _scheduleUpdateNow() {
    if (this._updateTimer) return;
    const run = () => { this._updateTimer = null; this.updateTableData(); };
    this._updateTimer = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(run)
      : setTimeout(run, 16);
  }

  bindEvents(container) {
    const header = container.querySelector('#cm-bottom-table-header');
    if (header) {
      header.addEventListener('click', (e) => {
        // cliques na busca e no chip não recolhem a barra
        if (e.target.closest('#cm-table-search-input, #cm-table-filter-chip')) return;
        this.toggleCollapse();
      });
      header.addEventListener('keydown', (e) => {
        if (e.target !== header) return; // teclas dentro da busca pertencem a ela
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.toggleCollapse();
        }
      });
    }

    // O botão Expandir/Recolher tem handler próprio (o clique não sobe até a barra)
    container.querySelector('#cm-btn-toggle-table')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleCollapse();
    });

    container.querySelector('#cm-table-filter-chip-clear')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.clearExternalFilter();
      this.onClearExternalFilter();
    });

    // O Ctrl+K vive no ShortcutsController (um único ponto de atalhos globais)
    const searchInput = container.querySelector('#cm-table-search-input');
    if (searchInput) {
      const onSearch = (value) => {
        const next = value || '';
        if (next === this.searchQuery) return; // 'ui-input' e 'input' chegam juntos
        this.searchQuery = next;
        clearTimeout(this._searchTimer);
        this._searchTimer = setTimeout(() => this.updateTableData(), SEARCH_DEBOUNCE_MS);
      };
      searchInput.addEventListener('ui-input', (e) => onSearch(e.detail?.value));
      searchInput.addEventListener('input', (e) => onSearch(e.target?.value));
    }

    const tableEl = container.querySelector('#cm-attribute-ui-table');
    if (tableEl) {
      // Evento oficial do kit para clique/Enter numa linha: { item, indice }
      tableEl.addEventListener('ui-linha-clique', (e) => {
        const id = e.detail?.item?.id;
        if (id == null) return;
        const feat = this.features.find(f => f.id === id);
        if (feat) this.onRowClick(feat);
      });
    }
  }
}
