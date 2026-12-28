/* ==========================================================================
   ConecteMapas - DxfImporter
   Cola entre o leitor de DXF do kit (`importarDxfAsync`) e o modelo do app.
   Do app ficam só: código EPSG da tela → sistema do kit, cor padrão, nomes,
   estilo e mensagens. DWG binário é recusado (não é suportado).
   ========================================================================== */

const COR_PADRAO = '#00E08A';
const LIMITE_FEICOES = 2000000; // o padrão do kit (100 mil) cortaria loteamentos grandes
const PROJECAO_PADRAO = 'EPSG:31983';
let _seq = 0;

/** `EPSG:31983` → sistema do kit. Códigos: base + fuso UTM. */
export function sistemaDaProjecao(codigo = PROJECAO_PADRAO) {
  const n = Number(String(codigo).replace(/^EPSG:/i, ''));
  if (n === 4326 || n === 4674 || n === 4618) return { tipo: 'geografico' };
  const familias = [
    [31960, 'S', 'SIRGAS2000'], [31954, 'N', 'SIRGAS2000'],
    [29170, 'S', 'SAD69'], [29150, 'N', 'SAD69'],
    [32700, 'S', 'SIRGAS2000'], [32600, 'N', 'SIRGAS2000']
  ];
  for (const [base, hemisferio, datum] of familias) {
    const fuso = n - base;
    if (fuso >= 18 && fuso <= 25) return { tipo: 'utm', fuso, hemisferio, datum };
  }
  return null;
}

const idCamada = (nome) => 'layer-' + nome.toLowerCase().replace(/[^a-z0-9_-]/g, '_');

/** Feição do kit → feição do app (null = geometria que o app não tem). */
function paraFeicao(f, camada, corPadrao) {
  const g = f.geometria;
  const cor = f.estilo?.corTraco || camada.color || corPadrao;
  const nome = camada.name;
  const tipoCad = f.propriedades.entidadeDxf;
  const base = {
    id: `cad-${Date.now()}-${++_seq}`,
    layerId: camada.id,
    color: cor,
    properties: { layerCad: nome, tipoCad }
  };
  if (f.propriedades.elevacao !== undefined) base.properties.elevation = f.propriedades.elevacao;

  if (g.tipo === 'Point') {
    return { ...base, name: `Ponto CAD (${nome})`, type: 'Point', coordinates: g.coordenada,
      style: { fillColor: cor, strokeColor: cor, markerIcon: 'pin', markerSize: 22 } };
  }
  if (g.tipo === 'Text') {
    const texto = (g.texto || '').trim();
    base.properties.conteudoTexto = texto;
    return { ...base, name: texto || `Texto (${nome})`, type: 'Point', coordinates: g.coordenada,
      style: { fillColor: cor, strokeColor: cor, markerIcon: 'pin', markerSize: 20, showLabel: true, labelField: 'name' } };
  }
  if (g.tipo === 'Circle') {
    base.properties.raioMetros = g.raioMetros;
    return { ...base, name: `Círculo (${nome})`, type: 'Circle', coordinates: g.centro, radius: g.raioMetros,
      style: { fillColor: cor, fillOpacity: 0.2, strokeColor: cor, strokeWidth: 2 } };
  }
  if (g.tipo === 'Polygon') {
    const aneis = g.aneis.map((anel) => {
      const [a, b] = [anel[0], anel[anel.length - 1]];
      return a[0] === b[0] && a[1] === b[1] ? anel : [...anel, [a[0], a[1]]];
    });
    base.properties.verticesCount = aneis[0].length;
    return { ...base, name: `Polígono (${nome})`, type: 'Polygon', coordinates: aneis,
      style: { fillColor: cor, fillOpacity: 0.25, strokeColor: cor, strokeWidth: 2 } };
  }
  if (g.tipo === 'LineString') {
    base.properties.verticesCount = g.coordenadas.length;
    return { ...base, name: `${tipoCad === 'ARC' ? 'Arco' : tipoCad === 'LINE' ? 'Linha' : 'Polilinha'} (${nome})`,
      type: 'LineString', coordinates: g.coordenadas, style: { strokeColor: cor, strokeWidth: 2.5 } };
  }
  return null;
}

export class DxfImporter {
  /**
   * @param {string|ArrayBuffer|Uint8Array} conteudo
   * @param {{sourceProjection?: string, defaultColor?: string}} [options]
   * @returns {Promise<{layers: Object[], features: Object[], skipped: number}>}
   */
  static async parseDxf(conteudo, options = {}) {
    const { sourceProjection = PROJECAO_PADRAO, defaultColor = COR_PADRAO } = options;
    const sistema = sistemaDaProjecao(sourceProjection);
    if (!sistema) throw new Error(`Projeção não suportada para DXF: ${sourceProjection}.`);

    const { importarDxfAsync } = await import('@thibezer/ui-components-kit/canvas');
    const ler = (s) => importarDxfAsync(conteudo, { sistema: s, limiteFeicoes: LIMITE_FEICOES });
    let r = await ler(sistema);
    // desenho já em graus com um fuso UTM escolhido: lê como geográfico
    if (r.erro === 'coordenadas-fora-do-sistema' && sistema.tipo === 'utm') {
      const geo = await ler({ tipo: 'geografico' });
      if (!geo.erro) r = geo;
    }
    if (r.erro === 'dwg-nao-suportado') {
      throw new Error('Arquivos .dwg binários não são suportados. Salve o desenho como DXF (AutoCAD: Salvar como > DXF) e importe o .dxf.');
    }
    if (r.erro === 'dxf-binario') throw new Error('DXF binário não é suportado: salve como DXF em texto (ASCII).');
    if (r.erro === 'coordenadas-fora-do-sistema') {
      throw new Error(
        `As coordenadas do desenho não correspondem à projeção selecionada (${sourceProjection}). ` +
        'Escolha o fuso/datum corretos; desenhos em coordenadas locais (sem georreferência) não podem ser importados.'
      );
    }
    if (r.erro === 'formato-invalido') throw new Error('O arquivo não é um DXF válido.');
    if (r.truncado) throw new Error(`O desenho tem mais de ${LIMITE_FEICOES} entidades; divida o arquivo antes de importar.`);

    const layers = [];
    const features = [];
    let skipped = Object.values(r.ignoradas).reduce((a, b) => a + b, 0);
    for (const c of r.camadas) {
      const camada = {
        id: idCamada(c.nome), name: c.nome, color: c.cor || defaultColor,
        type: 'cad', visible: c.visivel, opacity: 1.0, order: layers.length
      };
      layers.push(camada);
      for (const f of c.feicoes) {
        const feicao = paraFeicao(f, camada, defaultColor);
        if (feicao) features.push(feicao);
        else skipped++;
      }
    }
    if (layers.length === 0) {
      layers.push({ id: 'layer-cad-padrao', name: 'Camada 0 (CAD)', color: defaultColor, type: 'cad', visible: true, opacity: 1.0, order: 0 });
    }
    return { layers, features, skipped };
  }

  /** Arquivo, blob, buffer ou texto de um .dxf/.dwg. */
  static async parseCadFile(entrada, _nome = '', options = {}) {
    if (typeof entrada === 'string' || entrada instanceof ArrayBuffer || entrada instanceof Uint8Array) {
      return this.parseDxf(entrada, options);
    }
    if (typeof Blob !== 'undefined' && entrada instanceof Blob) {
      return this.parseDxf(await entrada.arrayBuffer(), options);
    }
    throw new Error('Tipo de dado não suportado para arquivo CAD.');
  }
}
