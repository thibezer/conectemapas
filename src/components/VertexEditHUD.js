/* ==========================================================================
   ConecteMapas - VertexEditHUD
   Barra da edição de vértices no padrão do SelectionHUD (superfície única, borda fina,
   barrinha de acento, botões "fantasmas"). A lógica é do kit (EditorVertices); aqui só há UI:
   os botões chamam as ações públicas do editor e o estado vem de `cad-edicao-estado`.
   Usa `ui-canvas-cad.definirHuds` (kit >= 2.48); em versão antiga o kit segue com a barra dele.
   ========================================================================== */

if (typeof window !== 'undefined' && !globalThis.process?.versions?.node) {
  import('./VertexEditHUD.css');
}

const svg = (body) => `<svg class="cm-edit-ico" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  undo: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: svg('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  trash: svg('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>'),
  smooth: svg('<path d="M3 17c4 0 4-10 9-10s5 10 9 10"/>'),
  straight: svg('<path d="M4 18 10 6l4 8 6-10"/>'),
  close: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  snap: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>')
};

const TIPOS_NO = [
  { tipo: 'canto', rotulo: 'Canto', titulo: 'Sem alças: o traçado muda de direção no nó' },
  { tipo: 'suave', rotulo: 'Suave', titulo: 'Alças alinhadas, cada uma com o seu comprimento' },
  { tipo: 'simetrico', rotulo: 'Simétrico', titulo: 'Alças alinhadas e do mesmo comprimento' },
  { tipo: 'livre', rotulo: 'Livre', titulo: 'Alças independentes (cúspide)' }
];

const RAIO_PADRAO_M = 10;
const AVISO_MS = 2500;

/** Número digitado, aceitando vírgula decimal; `null` se vazio ou inválido. */
export function lerNumero(texto) {
  const limpo = String(texto ?? '').trim().replace(',', '.');
  if (limpo === '') return null;
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
}

const el = (tag, cls, texto) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (texto != null) e.textContent = texto;
  return e;
};

export class VertexEditHUD {
  /**
   * @param {HTMLElement} host `<ui-canvas-cad>`
   * @param {Object} [options]
   * @param {() => void} [options.alternarSnap] liga/desliga o snap do app
   */
  static install(host, options = {}) {
    if (!host || typeof host.definirHuds !== 'function') return null;
    const hud = new VertexEditHUD(host, options);
    host.definirHuds({ edicao: (editor) => hud.criar(editor) });
    return hud;
  }

  constructor(host, options = {}) {
    this.host = host;
    this.alternarSnap = options.alternarSnap || (() => {});
    this.editor = null;
    this.raiz = null;
    this.refs = {};
    this._aviso = null;
    this._aoEstado = (e) => this.atualizar(e.detail);
    this._aoAviso = (e) => this.avisar(e.detail?.texto);
    host.addEventListener('cad-edicao-estado', this._aoEstado);
    host.addEventListener('cad-edicao-aviso', this._aoAviso);
  }

  destroy() {
    this.host.removeEventListener('cad-edicao-estado', this._aoEstado);
    this.host.removeEventListener('cad-edicao-aviso', this._aoAviso);
    clearTimeout(this._aviso);
    this._desligarObservadores();
    try { this.host.definirHuds({ edicao: undefined }); } catch { /* host já destruído */ }
    this.raiz?.remove();
  }

  /** Monta a barra para o editor recebido (o kit a põe no mapa e a remove ao encerrar). */
  criar(editor) {
    this.editor = editor;
    const raiz = el('div', 'cm-edit-hud');
    raiz.id = 'cm-vertex-edit-hud';
    raiz.setAttribute('role', 'toolbar');
    raiz.setAttribute('aria-label', 'Edição de vértices');
    this.raiz = raiz;
    this.refs = {};

    const linha = el('div', 'cm-edit-row');
    linha.append(this._info(), this._acoes(editor));
    raiz.append(linha);
    if (this._temNos(editor)) raiz.append(this._painelNo(editor));

    this.atualizar(editor.estado);
    // O kit põe a barra no mapa logo depois: mede o espaço no próximo quadro e quando o mapa mudar de tamanho
    this._desligarObservadores();
    requestAnimationFrame(() => {
      const mapa = raiz.parentElement;
      if (mapa) {
        // tamanho do mapa e margens do kit (--cad-hud-*, gravadas inline) mudam o espaço livre
        if (typeof ResizeObserver !== 'undefined') { this._observador = new ResizeObserver(() => this.ajustar()); this._observador.observe(mapa); }
        if (typeof MutationObserver !== 'undefined') { this._mutacoes = new MutationObserver(() => this.ajustar()); this._mutacoes.observe(mapa, { attributes: true, attributeFilter: ['style'] }); }
      }
      this.ajustar();
    });
    return raiz;
  }

  _desligarObservadores() {
    this._observador?.disconnect();
    this._mutacoes?.disconnect();
  }

  /** Só ícones quando os rótulos não cabem na faixa livre (a barra não quebra a primeira linha). */
  ajustar() {
    const r = this.raiz?.querySelector('.cm-edit-row');
    if (!r || !this.raiz.isConnected) return;
    const no = this.refs.painelNo;
    const estoura = (e) => e && !e.hidden && e.scrollWidth > e.clientWidth + 1;
    this.raiz.classList.remove('compact');
    if (estoura(r) || estoura(no) || estoura(this.raiz)) this.raiz.classList.add('compact');
  }

  _temNos(editor) {
    const t = editor.estado?.tipoGeometria;
    return t === 'LineString' || t === 'Polygon';
  }

  _botao(acao, rotulo, titulo, aoClicar, { icone, primario, perigo } = {}) {
    const b = el('button', ['cm-edit-btn', primario && 'primary', perigo && 'danger'].filter(Boolean).join(' '));
    b.type = 'button';
    b.dataset.acao = acao;
    b.title = titulo;
    if (icone) b.insertAdjacentHTML('beforeend', icone);
    if (rotulo) b.append(el('span', 'cm-edit-label', rotulo));
    else b.setAttribute('aria-label', titulo);
    b.addEventListener('click', () => aoClicar());
    this.refs[acao] = b;
    return b;
  }

  _info() {
    const info = el('div', 'cm-edit-info');
    const titulo = el('span', 'cm-edit-title', 'Editando');
    const nos = el('span', 'cm-edit-badge');
    const medida = el('span', 'cm-edit-metric');
    const snap = el('button', 'cm-edit-snap');
    snap.type = 'button';
    snap.title = 'Alternar snap (S). Alt desliga temporariamente.';
    snap.addEventListener('click', () => this.alternarSnap());
    const aviso = el('span', 'cm-edit-aviso');
    aviso.setAttribute('role', 'status');
    Object.assign(this.refs, { titulo, nos, medida, snap, aviso });
    info.append(titulo, nos, medida, snap, aviso);
    return info;
  }

  _acoes(editor) {
    const acoes = el('div', 'cm-edit-actions');
    const sep = () => el('span', 'cm-edit-sep');
    const g1 = [
      this._botao('desfazer', 'Desfazer', 'Desfazer o último gesto (Ctrl+Z)', () => editor.desfazer(), { icone: ICONS.undo }),
      this._botao('refazer', 'Refazer', 'Refazer (Ctrl+Shift+Z ou Ctrl+Y)', () => editor.refazer(), { icone: ICONS.redo })
    ];
    acoes.append(...g1);
    if (this._temNos(editor)) {
      acoes.append(
        sep(),
        this._botao('excluir-no', 'Excluir nó', 'Exclui o nó selecionado (Delete); clique num nó para selecioná-lo', () => editor.excluirSelecionado(), { icone: ICONS.trash, perigo: true }),
        this._botao('suavizar-tudo', 'Suavizar', 'Suaviza todos os nós de canto (alças pela direção dos vizinhos)', () => editor.suavizarTudo(), { icone: ICONS.smooth }),
        this._botao('endireitar-tudo', 'Retas', 'Tira as alças de todos os nós (volta a poligonal)', () => editor.endireitarTudo(), { icone: ICONS.straight })
      );
    }
    acoes.append(
      sep(),
      this._botao('cancelar', 'Cancelar', 'Descartar tudo o que foi alterado nesta edição', () => editor.cancelar(), { icone: ICONS.close }),
      this._botao('concluir', 'Concluir', 'Concluir a edição (Enter ou Esc)', () => editor.parar(), { icone: ICONS.check, primario: true })
    );
    return acoes;
  }

  /* ------------------------------ Painel do nó ------------------------------ */

  _campo(nome, titulo, aoConfirmar, largura) {
    const i = el('input', 'cm-edit-campo');
    i.type = 'text';
    i.inputMode = 'decimal';
    i.autocomplete = 'off';
    i.spellcheck = false;
    i.dataset.campo = nome;
    i.title = titulo;
    i.setAttribute('aria-label', titulo);
    if (largura) i.style.width = `${largura}px`;
    i.addEventListener('change', aoConfirmar);
    i.addEventListener('keydown', (e) => {
      e.stopPropagation(); // as teclas do campo não vazam para o mapa nem para os atalhos do editor
      if (e.key === 'Enter') { e.preventDefault(); aoConfirmar(); }
    });
    this.refs[`campo-${nome}`] = i;
    return i;
  }

  _comUnidade(campo, unidade) {
    const w = el('span', 'cm-edit-unidade');
    w.append(campo, el('span', 'cm-edit-un', unidade));
    return w;
  }

  _segmentado(...botoes) {
    const s = el('span', 'cm-edit-seg');
    s.append(...botoes);
    return s;
  }

  _painelNo(editor) {
    const painel = el('div', 'cm-edit-no');
    painel.hidden = true;
    this.refs.painelNo = painel;
    const grupo = (...f) => { const g = el('span', 'cm-edit-grupo'); g.append(...f); return g; };
    const sep = () => el('span', 'cm-edit-sep');
    const rot = (t) => el('span', 'cm-edit-rot', t);
    const sb = (acao, rotulo, titulo, fn) => this._botao(acao, rotulo, titulo, fn);

    const tipos = TIPOS_NO.map((t) => {
      const b = sb(`tipo-${t.tipo}`, t.rotulo, t.titulo, () => editor.definirTipoDoNoSelecionado(t.tipo));
      b.dataset.tipo = t.tipo;
      return b;
    });
    const alca = (qual, rotulo, nome) => grupo(
      rot(rotulo),
      this._comUnidade(this._campo(`${qual}-comp`, `Comprimento da alça de ${nome} (metros)`, () => this._confirmarAlca(qual), 62), 'm'),
      this._comUnidade(this._campo(`${qual}-az`, `Azimute da alça de ${nome} (graus, 0 = norte, horário)`, () => this._confirmarAlca(qual), 58), '°')
    );
    const raio = this._campo('raio', 'Raio em metros para o arco ou a concordância', () => {}, 58);
    raio.value = String(RAIO_PADRAO_M);

    painel.append(
      grupo(rot('Nó'), this._segmentado(...tipos)), sep(),
      grupo(
        rot('Lat'), this._campo('lat', 'Latitude do nó (graus decimais)', () => this._confirmarCoordenada(), 88),
        rot('Lon'), this._campo('lon', 'Longitude do nó (graus decimais)', () => this._confirmarCoordenada(), 88)
      ), sep(),
      this._grupoAlcas(sep(), alca('entrada', 'Alça ←', 'entrada'), alca('saida', 'Alça →', 'saída')),
      grupo(rot('Segmento →'), this._segmentado(
        sb('reto', 'Reto', 'Tira as alças do trecho que sai deste nó', () => editor.endireitarSegmentoSeguinte()),
        sb('curvo', 'Curvo', 'Dá alças ao trecho que sai deste nó', () => editor.curvarSegmentoSeguinte())
      )), sep(),
      grupo(rot('Raio'), this._comUnidade(raio, 'm'),
        this._segmentado(
          sb('arco-esq', 'Arco ⟲', 'Troca o trecho que sai deste nó por um arco abaulado para a esquerda', () => this._pedirRaio((r) => editor.arcoNoSegmentoSeguinte(r, 'esquerda'))),
          sb('arco-dir', 'Arco ⟳', 'Troca o trecho que sai deste nó por um arco abaulado para a direita', () => this._pedirRaio((r) => editor.arcoNoSegmentoSeguinte(r, 'direita')))
        ),
        this._segmentado(sb('concordar', 'Concordar', 'Arredonda o canto deste nó com um arco tangente aos dois trechos (raio ao lado)', () => this._pedirRaio((r) => editor.concordarNoSelecionado(r))))
      )
    );
    return painel;
  }

  /** Alças só aparecem quando o nó selecionado tem alguma (nó de canto não tem: evita campos vazios). */
  _grupoAlcas(...filhos) {
    const g = el('span', 'cm-edit-grupo');
    g.append(...filhos);
    g.hidden = true;
    this.refs.alcas = g;
    return g;
  }

  _confirmarCoordenada() {
    const lat = lerNumero(this.refs['campo-lat'].value);
    const lon = lerNumero(this.refs['campo-lon'].value);
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      this.avisar('Coordenada inválida (latitude -90 a 90, longitude -180 a 180).');
      return;
    }
    this.editor.moverNoSelecionadoPara([lat, lon]);
  }

  _confirmarAlca(qual) {
    const comp = lerNumero(this.refs[`campo-${qual}-comp`].value);
    const az = lerNumero(this.refs[`campo-${qual}-az`].value);
    if (comp === null || az === null || comp < 0) {
      this.avisar('Alça: informe o comprimento (m, ≥ 0) e o azimute (°).');
      return;
    }
    this.editor.definirAlcaDoNoSelecionado(qual, { comprimentoM: comp, azimuteGraus: az });
  }

  _pedirRaio(aplicar) {
    const r = lerNumero(this.refs['campo-raio'].value);
    if (r === null || r <= 0) {
      this.avisar('Informe um raio maior que zero (metros).');
      return;
    }
    aplicar(r);
  }

  /* -------------------------------- Estado -------------------------------- */

  _habilitar(acao, ligado) {
    const b = this.refs[acao];
    if (b) b.disabled = !ligado;
  }

  /** Redesenha o que mudou, sem recriar a barra (campos em digitação não são sobrescritos). */
  atualizar(s) {
    if (!this.raiz || !s || !s.ativo) return;
    const { titulo, nos, medida, snap } = this.refs;
    titulo.textContent = s.tipoGeometria === 'Circle' ? 'Círculo' : 'Editando';
    nos.textContent = s.tipoGeometria === 'Point' || s.tipoGeometria === 'Circle' ? '' : `${s.nos} ${s.nos === 1 ? 'nó' : 'nós'}`;
    medida.textContent = s.medida || '';
    snap.textContent = `Snap ${s.snapLigado ? 'on' : 'off'} (S)`;
    snap.classList.toggle('on', !!s.snapLigado);
    this._habilitar('desfazer', s.podeDesfazer);
    this._habilitar('refazer', s.podeRefazer);
    this._habilitar('excluir-no', s.noSelecionado !== null);
    this._atualizarNo(s);
  }

  _atualizarNo(s) {
    const painel = this.refs.painelNo;
    if (!painel) return;
    const d = s.detalheNo;
    if (!d) { painel.hidden = true; return; }
    painel.hidden = false;
    for (const t of TIPOS_NO) {
      const b = this.refs[`tipo-${t.tipo}`];
      const ativo = d.tipo === t.tipo;
      b.classList.toggle('ativo', ativo);
      b.setAttribute('aria-pressed', String(ativo));
    }
    const ponha = (nome, valor, habilitado = true) => {
      const c = this.refs[`campo-${nome}`];
      if (!c) return;
      c.disabled = !habilitado;
      if (this.raiz.getRootNode().activeElement !== c) c.value = valor;
    };
    ponha('lat', d.ponto[0].toFixed(7));
    ponha('lon', d.ponto[1].toFixed(7));
    const ent = d.alcaEntrada;
    const sai = d.alcaSaida;
    ponha('entrada-comp', ent ? ent.comprimentoM.toFixed(3) : '', !!ent);
    ponha('entrada-az', ent ? ent.azimuteGraus.toFixed(2) : '', !!ent);
    ponha('saida-comp', sai ? sai.comprimentoM.toFixed(3) : '', !!sai);
    ponha('saida-az', sai ? sai.azimuteGraus.toFixed(2) : '', !!sai);
    this.refs.alcas.hidden = !(ent || sai);
    for (const a of ['reto', 'curvo', 'arco-esq', 'arco-dir']) this._habilitar(a, d.temTrechoSeguinte);
    this._habilitar('concordar', d.tipo === 'canto');
  }

  avisar(texto) {
    const a = this.refs.aviso;
    if (!a || !texto) return;
    a.textContent = texto;
    clearTimeout(this._aviso);
    this._aviso = setTimeout(() => { a.textContent = ''; }, AVISO_MS);
  }
}
