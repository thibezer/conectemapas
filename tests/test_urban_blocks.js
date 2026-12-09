// Blocos urbanos do kit (faixa e vegetação): definições, cola CanvasMapEngine <-> kit e persistência no app.
// O <ui-canvas-cad> é simulado por um "host" que usa a API pura real do kit (`@thibezer/ui-components-kit/blocos`).
const noop = () => {};
globalThis.window = {
  addEventListener: noop, removeEventListener: noop, devicePixelRatio: 1,
  screen: { deviceXDPI: 1, logicalXDPI: 1 }, location: { hostname: 'localhost', search: '' },
  requestAnimationFrame: (cb) => setTimeout(cb, 0), cancelAnimationFrame: noop
};
globalThis.document = {
  createElement: () => ({ style: { setProperty: noop }, classList: { add: noop, remove: noop, toggle: noop }, setAttribute: noop, appendChild: noop, addEventListener: noop }),
  documentElement: { style: {} }, body: { appendChild: noop, classList: { contains: () => false } }, addEventListener: noop, removeEventListener: noop,
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
};
globalThis.HTMLElement = class {};
globalThis.customElements = { define: noop, get: () => null };
globalThis.CSSStyleSheet = class { replaceSync() {} };

import assert from 'assert';
import { RegistroBlocos, inserirBloco, mestreComParametros, regerarBloco } from '@thibezer/ui-components-kit/blocos';
import {
  URBAN_BLOCK_DEFINITIONS, registerUrbanBlocks, normalizeLegacyParams, nearestCrosswalkDepth, CROSSWALK_DEPTHS, isKitBlockType, stripGroupMarks
} from '../src/services/UrbanBlocks.js';
import { UrbanGenerator, VEGETATION_CATALOG, readGroup } from '../src/services/UrbanGenerator.js';
import { UrbanParametricSync } from '../src/services/UrbanParametricSync.js';
import { UrbanToolController } from '../src/controllers/UrbanToolController.js';

const { CanvasMapEngine } = await import('../src/services/CanvasMapEngine.js');

console.log('🧪 Iniciando testes dos blocos urbanos do kit...');

// ---- Componente simulado: mesma API do <ui-canvas-cad>, com o motor puro do kit ----
function makeHost(engineRef) {
  const registro = new RegistroBlocos();
  const repo = new Map();
  const emit = (detail) => engineRef.current._handleKitBlock(detail);
  const bloco = (gid) => {
    const all = [...repo.values()].filter(f => f.propriedades?.grupo_id === gid);
    const mestre = all.find(f => f.propriedades.grupo_papel === 'mestre') || null;
    return mestre ? { grupoId: gid, tipo: mestre.propriedades.grupo_tipo, mestre, membros: all.filter(f => f !== mestre) } : null;
  };
  return {
    repo,
    registrarBloco: (d) => registro.registrar(d),
    obterBloco: bloco,
    adicionarFeicao: (camadaId, f) => repo.set(f.id, { ...f, camadaId }),
    removerFeicao: (camadaId, id) => repo.delete(id),
    selecionarFeicoes: noop,
    fecharPopupFeicao: noop,
    inserirBloco(nome, o) {
      const def = registro.obter(nome);
      if (!def) return { ok: false, motivo: 'definicao-ausente' };
      const r = inserirBloco(def, { grupoId: o.grupoId, camadaId: o.camadaId, guia: o.guia, parametros: o.parametros, propriedades: o.propriedades, estilo: o.estilo });
      if (!r.ok) return r;
      for (const f of [r.mestre, ...r.membros]) repo.set(f.id, f);
      emit({ grupoId: o.grupoId, tipo: nome, criadasIds: r.membros.map(f => f.id), removidasIds: [] });
      return { ok: true, grupoId: o.grupoId, criadas: r.membros.length + 1 };
    },
    editarBloco(gid, o) {
      const b = bloco(gid);
      if (!b) return { ok: false, motivo: 'bloco-desconhecido' };
      const def = registro.obter(b.tipo);
      const mestre = mestreComParametros(def, b.mestre, o.parametros);
      const r = regerarBloco(def, mestre, b.membros);
      if (!r.ok) return r;
      repo.set(r.mestre.id, r.mestre);
      for (const f of [...r.reconciliacao.criados, ...r.reconciliacao.atualizados]) repo.set(f.id, f);
      for (const x of r.reconciliacao.removidos) repo.delete(x.id);
      emit({ grupoId: gid, tipo: b.tipo, criadasIds: r.reconciliacao.criados.map(f => f.id), removidasIds: r.reconciliacao.removidos.map(x => x.id) });
      return { ok: true, grupoId: gid };
    }
  };
}

function makeApp() {
  const ref = {};
  const host = makeHost(ref);
  const engine = Object.create(CanvasMapEngine.prototype);
  Object.assign(engine, {
    host, _features: [], _featureMap: new Map(), _layers: [], _layerMap: new Map(), _applied: new Map(),
    onBlockChanged: (change) => UrbanToolController.persistBlock(app, change)
  });
  ref.current = engine;
  const saved = [];
  const app = {
    layers: UrbanGenerator.ensureUrbanLayers([]).layers,
    features: [], _urbanMode: null,
    urbanPanel: { getParams: () => app.params, setParam: noop, refresh: noop, setTab: noop },
    params: { plantType: 'arvore_copa', plantDiameter: 8, crosswalkDepth: 3 },
    headerBar: { syncItems: noop }, saveMetadata: noop, refreshMapAndTable: noop,
    pushHistory: noop, saveFeaturesBulk: (l) => saved.push(...l), removeFeaturesBulk: noop,
    mapEngine: engine, setDrawingTool: noop
  };
  engine._layers = app.layers;
  engine._layerMap = new Map(app.layers.map(l => [l.id, l]));
  // reaproveita o `updateFeature` real do motor, que empurra a feição ao componente (adicionarFeicao)
  assert.ok(registerUrbanBlocks(host).ok, 'definições registradas no kit');
  return { app, host, engine, saved };
}

// ---- 1. Definições ----
{
  const reg = new RegistroBlocos();
  for (const def of URBAN_BLOCK_DEFINITIONS()) {
    const r = reg.registrar(def);
    assert.ok(r.ok, `${def.nome} é válida: ${r.erros}`);
  }
  assert.ok(isKitBlockType('faixa') && isKitBlockType('vegetacao'));
  assert.ok(!isKitBlockType('rua') && !isKitBlockType('quadra') && !isKitBlockType('placa'), 'só o que tem definição');
  assert.strictEqual(nearestCrosswalkDepth(3.7), '3.5');
  assert.strictEqual(nearestCrosswalkDepth('abc'), '3');
  assert.deepStrictEqual(normalizeLegacyParams('faixa', { crosswalkDepth: 4.2 }), { crosswalkDepth: '4' });
  assert.strictEqual(normalizeLegacyParams('faixa', { crosswalkDepth: '3' }), null);
  assert.strictEqual(normalizeLegacyParams('rua', { roadWidth: 9 }), null);
  assert.ok(CROSSWALK_DEPTHS.includes(3));
  console.log('✔ Definições dos blocos passaram');
}

// ---- 2. Faixa: desenhar, persistir, trocar profundidade ----
{
  const { app, host, saved } = makeApp();
  app._urbanMode = 'crosswalk';
  const ref = [-23.766, -53.32];
  const consumed = UrbanToolController.handleDrawing(app, { type: 'LineString', coordinates: [ref, [ref[0], ref[1] + 9 / 102000]] });
  assert.strictEqual(consumed, true);
  const mestre = app.features.find(f => readGroup(f)?.papel === 'mestre');
  assert.ok(mestre, 'mestre persistido no app');
  assert.strictEqual(mestre.type, 'LineString');
  assert.strictEqual(mestre.layerId, 'layer-exp-sinalizacao');
  assert.strictEqual(mestre.style.strokeDashArray, '3, 4', 'estilo do mestre convertido para o vocabulário do app');
  const barras = app.features.filter(f => readGroup(f)?.papel?.startsWith('barra'));
  assert.ok(barras.length >= 8, `barras geradas (${barras.length})`);
  assert.strictEqual(barras[0].type, 'Polygon');
  assert.strictEqual(barras[0].style.fillColor, '#ffffff');
  assert.strictEqual(barras[0].category, 'Sinalização Horizontal');
  assert.ok(barras[0].properties.area_m2 !== undefined || Object.keys(barras[0].properties).some(k => /rea/.test(k)), 'métricas calculadas no app');
  assert.ok(saved.length >= barras.length + 1, 'tudo foi para a gravação em lote');
  assert.strictEqual(readGroup(mestre).params.crosswalkDepth, '3');

  // curta demais é recusada antes de chamar o kit
  const before = app.features.length;
  UrbanToolController.handleDrawing(app, { type: 'LineString', coordinates: [ref, [ref[0], ref[1] + 0.2 / 102000]] });
  assert.strictEqual(app.features.length, before, 'linha < 1 m não cria nada');

  // trocar a profundidade regera os membros pelo kit e o app persiste o diff
  const ids = barras.map(f => f.id);
  UrbanToolController.applyProperty(app, readGroup(mestre).groupId, 'crosswalkDepth', 5);
  const depois = app.features.filter(f => readGroup(f)?.papel?.startsWith('barra'));
  assert.strictEqual(depois.length, barras.length, 'mesma quantidade de barras');
  assert.ok(depois.every(f => readGroup(f).papel === 'barra_5'), 'barras novas com profundidade 5');
  assert.ok(depois.every(f => !ids.includes(f.id)), 'as antigas saíram');
  assert.strictEqual(app.features.filter(f => readGroup(f)?.papel === 'mestre').length, 1);
  assert.strictEqual(readGroup(app.features.find(f => readGroup(f)?.papel === 'mestre')).params.crosswalkDepth, '5');
  assert.ok(host.repo.size === app.features.length, 'app e componente concordam');
  console.log('✔ Faixa (kit) passou');
}

// ---- 3. Vegetação: inserir, preservar edições do usuário, trocar tipo, escalar ----
{
  const { app, host } = makeApp();
  app._urbanMode = 'plant';
  const consumed = UrbanToolController.handleDrawing(app, { type: 'Point', coordinates: [-23.766, -53.32] });
  assert.strictEqual(consumed, true);
  const mestre = app.features.find(f => readGroup(f)?.papel === 'mestre');
  assert.strictEqual(mestre.type, 'Point');
  assert.strictEqual(mestre.name, VEGETATION_CATALOG.arvore_copa.label);
  assert.strictEqual(mestre.layerId, 'layer-exp-vegetacao');
  assert.strictEqual(mestre.color, VEGETATION_CATALOG.arvore_copa.color);
  assert.strictEqual(mestre.properties.diametro_copa_m, '8.0 m');
  let copa = app.features.find(f => readGroup(f)?.papel === 'copa_arvore_copa');
  assert.ok(copa && copa.type === 'Polygon', 'copa gerada');
  assert.strictEqual(app.features.filter(f => /^ramo_/.test(readGroup(f)?.papel || '')).length, 6, 'galhos da árvore');
  const gid = readGroup(mestre).groupId;

  // o usuário renomeia e recolore a copa e preenche um campo próprio: a regeração preserva
  const editada = { ...copa, name: 'Ipê da praça', style: { ...copa.style, fillColor: '#ff00ff' }, properties: { ...copa.properties, proprietario: 'Prefeitura' } };
  app.features = app.features.map(f => (f.id === copa.id ? editada : f));
  app.mapEngine.updateFeature(editada, app.layers);

  UrbanToolController.applyProperty(app, gid, 'diameter', 12);
  const copa2 = app.features.find(f => f.id === copa.id);
  assert.ok(copa2, 'mantém o id da copa');
  assert.strictEqual(copa2.name, 'Ipê da praça', 'nome editado preservado');
  assert.strictEqual(copa2.style.fillColor, '#ff00ff', 'cor editada preservada');
  assert.strictEqual(copa2.properties.proprietario, 'Prefeitura', 'dado do app preservado');
  const lat = (f) => Math.max(...f.coordinates.map(c => c[0])) - Math.min(...f.coordinates.map(c => c[0]));
  assert.ok(lat(copa2) > lat(copa) * 1.4, 'copa cresceu com o diâmetro (8 → 12 m)');
  assert.strictEqual(app.features.find(f => readGroup(f)?.papel === 'mestre').properties.diametro_copa_m, '12.0 m');

  // alça de escala: o raio arrastado vira diâmetro
  UrbanToolController.applyScale(app, app.features.find(f => readGroup(f)?.papel === 'mestre'), 5);
  assert.strictEqual(readGroup(app.features.find(f => readGroup(f)?.papel === 'mestre')).params.diameter, 10);

  // trocar o tipo: elementos novos, mestre renomeado e recolorido
  UrbanToolController.applyProperty(app, gid, 'plantType', 'conifera');
  const m3 = app.features.find(f => readGroup(f)?.papel === 'mestre');
  assert.strictEqual(m3.name, VEGETATION_CATALOG.conifera.label);
  assert.strictEqual(m3.color, VEGETATION_CATALOG.conifera.color);
  assert.strictEqual(m3.properties.especie, 'conifera');
  assert.ok(app.features.some(f => readGroup(f)?.papel === 'copa_conifera'));
  assert.ok(!app.features.some(f => /^(copa|ramo)_arvore_copa/.test(readGroup(f)?.papel || '')), 'a copa e os galhos da árvore saíram');
  assert.strictEqual(host.repo.size, app.features.length, 'app e componente concordam');

  // blocos do kit não passam mais pela regeração antiga do app
  assert.strictEqual(UrbanParametricSync.regenerate(app, m3.id, { diameter: 3 }, { history: false }), null);
  assert.strictEqual(UrbanParametricSync.expandSelection(app, [app.features.find(f => readGroup(f)?.papel === 'copa_conifera')]), null, 'seleção do grupo é do kit');
  console.log('✔ Vegetação (kit) passou');
}

// ---- 4. Dados antigos: parâmetros legados chegam ao kit normalizados ----
{
  const engine = Object.create(CanvasMapEngine.prototype);
  const layer = { id: 'l', name: 'L', visible: true, locked: false };
  const legado = engine._toFeicao({
    id: 'm', type: 'LineString', layerId: 'l', coordinates: [[-23.5, -46.6], [-23.5, -46.599]], name: 'Faixa',
    properties: { grupo_id: 'g', grupo_tipo: 'faixa', grupo_papel: 'mestre', grupo_params: JSON.stringify({ crosswalkDepth: 4.2 }) }
  }, layer);
  assert.strictEqual(JSON.parse(legado.propriedades.grupo_params).crosswalkDepth, '4', 'profundidade antiga vira estado do kit');
  const membro = engine._toFeicao({
    id: 'b', type: 'Polygon', layerId: 'l', coordinates: [[-23.5, -46.6], [-23.5, -46.59], [-23.51, -46.59]], name: 'Barra',
    properties: { grupo_id: 'g', grupo_tipo: 'faixa', grupo_papel: 'barra' }
  }, layer);
  assert.strictEqual(membro.propriedades.nome, 'Barra', 'o nome do membro vai no campo `nome` que o kit preserva');
  const rua = engine._toFeicao({
    id: 'r', type: 'Polygon', layerId: 'l', coordinates: [[-23.5, -46.6], [-23.5, -46.59], [-23.51, -46.59]], name: 'Rua',
    properties: { grupo_id: 'g2', grupo_tipo: 'rua', grupo_papel: 'pista' }
  }, layer);
  assert.strictEqual(rua.propriedades.nome, undefined, 'tipos do app não são tocados');
  console.log('✔ Dados antigos passaram');
}

{
  const { SpatialAlgorithms } = await import('../src/services/SpatialAlgorithms.js');
  const mestre = { id: 'm', type: 'Point', coordinates: [-23.5, -46.6], name: 'Arvore', properties: { grupo_id: 'g', grupo_tipo: 'vegetacao', grupo_papel: 'mestre', grupo_params: {}, nome_auto: 'x', owner: 'ana' } };
  const copia = SpatialAlgorithms.duplicateWithOffset(mestre, 30);
  assert.strictEqual(copia.properties.grupo_id, undefined, 'cópia não herda o grupo');
  assert.strictEqual(copia.properties.owner, 'ana', 'dados do usuário ficam');
  assert.ok(mestre.properties.grupo_id, 'origem intacta');
  assert.strictEqual(stripGroupMarks({ properties: { grupo_tipo: 'rua' } }).properties.grupo_tipo, undefined);

  const feats = [
    { id: 'm', properties: { grupo_id: 'g', grupo_tipo: 'faixa', grupo_papel: 'mestre' } },
    { id: 'b1', properties: { grupo_id: 'g', grupo_tipo: 'faixa', grupo_papel: 'barra_3' } },
    { id: 'r1', properties: { grupo_id: 'h', grupo_tipo: 'rua', grupo_papel: 'pista' } },
    { id: 'x', properties: {} }
  ];
  assert.deepStrictEqual(UrbanParametricSync.refusedMemberDeletions(feats, ['b1', 'r1', 'x']), ['b1'], 'só membro de bloco do kit é recusado');
  assert.deepStrictEqual(UrbanParametricSync.refusedMemberDeletions(feats, ['b1', 'm']), [], 'com o mestre junto, a cascata cuida');
  console.log('✔ Cópia e exclusão de membro passaram');
}

console.log('🎉 Todos os testes dos blocos urbanos passaram!');
