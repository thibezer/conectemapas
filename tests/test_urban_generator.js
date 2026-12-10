import assert from 'assert';
import {
  UrbanGenerator,
  URBAN_LAYER_IDS,
  URBAN_LAYER_DEFS,
  TRAFFIC_SIGN_CATALOG,
  VEGETATION_CATALOG,
  vegetationScaleHandle,
  vegetationTrunkMaxM,
  readGroup
} from '../src/services/UrbanGenerator.js';
import { UrbanParametricSync } from '../src/services/UrbanParametricSync.js';
import { detectBlocks } from '../src/services/UrbanBlockDetector.js';
import {
  EXPERIMENTAL_TAB_ID,
  EXPERIMENTAL_ITEM_IDS,
  buildExperimentalTab,
  computeExperimentalState
} from '../src/components/ExperimentalRibbon.js';
import { UrbanToolController } from '../src/controllers/UrbanToolController.js';
import { AppGeometryCoordinator } from '../src/bootstrap/AppGeometryCoordinator.js';
import { makeApp } from './_urban_kit_host.js';
import { Geodesy } from '../src/services/Geodesy.js';
import { FeatureGeometryUtils } from '../src/services/MapEngine/FeatureGeometryUtils.js';

console.log('🧪 Iniciando testes do módulo Experimental Urbano...');

// ---- 1. Camadas automáticas ----------------------------------------------
{
  const { layers, added } = UrbanGenerator.ensureUrbanLayers([]);
  assert.strictEqual(layers.length, 5, 'Cria as 5 camadas urbanas');
  assert.strictEqual(added.length, 5);

  const second = UrbanGenerator.ensureUrbanLayers(layers);
  assert.strictEqual(second.added.length, 0, 'Não duplica camadas existentes');
  assert.strictEqual(second.layers.length, 5);

  // Respeita camada já existente com mesmo nome (case-insensitive)
  const custom = [{ id: 'custom-lotes', name: 'lotes', color: '#111' }];
  assert.strictEqual(UrbanGenerator.resolveLayerId(custom, 'lots'), 'custom-lotes');
  assert.strictEqual(URBAN_LAYER_DEFS.length, 5);
  console.log('✔ Camadas automáticas passou');
}

// ---- 2. Subdivisão de quadra em lotes -------------------------------------
{
  // Quadra retangular ~ 60m x 40m
  const ref = [-23.766, -53.320];
  const perDeg = Geodesy.metersPerDegree(ref[0]);
  const dLat = 40 / perDeg.lat;
  const dLng = 60 / perDeg.lng;

  const block = {
    id: 'quadra-1',
    type: 'Polygon',
    coordinates: [
      [ref[0], ref[1]],
      [ref[0], ref[1] + dLng],
      [ref[0] + dLat, ref[1] + dLng],
      [ref[0] + dLat, ref[1]]
    ]
  };

  // Modo por testada (12m -> 5 colunas x 2 fileiras = 10 lotes)
  const lotsFrontage = UrbanGenerator.subdivideBlockToLots(block, {
    mode: 'frontage',
    frontageMeters: 12,
    doubleFront: true,
    blockCode: 'Q-01',
    startNumber: 1
  });
  assert.strictEqual(lotsFrontage.length, 10, '60m / 12m com frente+fundo = 10 lotes');
  assert.strictEqual(lotsFrontage[0].name, 'Q-01 · Lote 01');
  assert.strictEqual(lotsFrontage[9].name, 'Q-01 · Lote 10');
  assert.strictEqual(lotsFrontage[0].layerId, URBAN_LAYER_IDS.lots);
  assert(lotsFrontage[0].properties['Área (m²)'], 'Calcula métricas geodésicas do lote');

  const sumArea = lotsFrontage.reduce((acc, l) => acc + FeatureGeometryUtils.calculatePolygonArea(l.coordinates), 0);
  const blockArea = FeatureGeometryUtils.calculatePolygonArea(block.coordinates);
  assert(Math.abs(sumArea - blockArea) < 5, `Soma das áreas dos lotes (${sumArea.toFixed(1)}) ≈ área da quadra (${blockArea.toFixed(1)})`);

  // Modo por quantidade exata
  const lotsCount = UrbanGenerator.subdivideBlockToLots(block, {
    mode: 'count',
    lotCount: 7,
    doubleFront: true,
    blockCode: 'Q-02'
  });
  assert.strictEqual(lotsCount.length, 7, 'Respeita quantidade exata de lotes');

  // Modo por área alvo (~300m² em quadra de 2400m² -> ~8 lotes)
  const lotsArea = UrbanGenerator.subdivideBlockToLots(block, {
    mode: 'area',
    targetAreaM2: 300,
    doubleFront: true
  });
  assert.strictEqual(lotsArea.length, 8, '2400m² / 300m² = 8 lotes');
  console.log('✔ Subdivisão paramétrica de quadra em lotes passou');
}

// ---- 3. Ruas por eixo -----------------------------------------------------
// ---- 3. Rua: é um bloco do kit (ver test_urban_blocks.js) ----

// ---- 4. Sinalização vertical e horizontal ---------------------------------
{
  const sign = UrbanGenerator.createTrafficSign([-23.766, -53.320], {
    signType: 'velocidade',
    detail: '40 km/h',
    rotation: 90
  });
  assert.strictEqual(sign.type, 'Point');
  assert.strictEqual(sign.style.markerRotation, 90);
  assert.strictEqual(sign.style.markerIcon, TRAFFIC_SIGN_CATALOG.velocidade.icon);
  assert(sign.name.includes('40 km/h'));

  console.log('✔ Sinalização vertical e horizontal passou');
}

// ---- 5. Aba Experimental da Ribbon ----------------------------------------
{
  const tab = buildExperimentalTab();
  assert.strictEqual(tab.id, EXPERIMENTAL_TAB_ID);
  const items = tab.grupos.flatMap(g => g.itens);
  const ids = items.map(i => i.id);
  assert.deepStrictEqual([...ids].sort(), [...EXPERIMENTAL_ITEM_IDS].sort(), 'Itens da aba coincidem com EXPERIMENTAL_ITEM_IDS');
  assert(items.every(i => i.rotulo && i.icone), 'Todos os itens têm rótulo e ícone');

  const idleState = computeExperimentalState();
  assert.strictEqual(idleState['exp-subdivide-lots'].disabled, true);
  assert.strictEqual(idleState['exp-convert-street'].disabled, true);
  assert.strictEqual(idleState['exp-toggle-panel'].ativo, false);

  const activeState = computeExperimentalState({
    panelOpen: true,
    activeMode: 'street',
    hasPolygonSelected: true,
    hasLineSelected: true
  });
  assert.strictEqual(activeState['exp-toggle-panel'].ativo, true);
  assert.strictEqual(activeState['exp-draw-street'].ativo, true);
  assert.strictEqual(activeState['exp-subdivide-lots'].disabled, false);
  assert.strictEqual(activeState['exp-convert-street'].disabled, false);
  console.log('✔ Aba Experimental da Ribbon passou');
}

// ---- 6. Fluxo de desenho interativo (onToolChange('select') antes de onFeatureCreated) ----
{
  const synced = [];
  const savedBatches = [];
  const inserted = [];
  const app = {
    layers: [],
    features: [],
    historyUndo: [],
    historyRedo: [],
    _urbanMode: null,
    _settingUrbanTool: false,
    urbanPanel: { isOpen: false, getParams: () => ({ streetName: 'Rua Teste', roadWidth: 8, sidewalkWidth: 2, signType: 'pare' }), refresh: () => {}, setParam: () => {}, setTab: () => {} },
    headerBar: { syncItems: (s) => synced.push(s) },
    saveMetadata: () => {},
    saveFeaturesBulk: (list) => savedBatches.push(list),
    refreshMapAndTable: () => {},
    mapEngine: {
      activeTool: 'select',
      setActiveDrawingLayer: () => {},
      resetDrawingState: () => {},
      setTool: (t) => { app.mapEngine.activeTool = t; },
      insertBlock: (type, opts) => { inserted.push({ type, opts }); return { ok: true }; }
    },
    setDrawingTool: (t) => AppGeometryCoordinator.setDrawingTool(app, t)
  };

  // Ativa modo Traçar Rua
  UrbanToolController.setMode(app, 'street');
  assert.strictEqual(app._urbanMode, 'street');
  assert.strictEqual(app.mapEngine.activeTool, 'line');
  assert.strictEqual(app.layers.length, 5, 'Camadas urbanas criadas automaticamente antes de desenhar');

  // Simula transição intermediária de _handleKitCreated: onToolChange('select') antes de onFeatureCreated
  UrbanToolController.clearModeIfExternalTool(app, 'select');
  assert.strictEqual(app._urbanMode, 'street', 'Transição intermediária para select não apaga _urbanMode');

  const ref = [-23.766, -53.320];
  const perDeg = Geodesy.metersPerDegree(ref[0]);
  const consumed = UrbanToolController.handleDrawing(app, {
    type: 'LineString',
    coordinates: [ref, [ref[0], ref[1] + 50 / perDeg.lng]]
  });
  assert.strictEqual(consumed, true, 'handleDrawing consumiu a linha da rua');
  assert.strictEqual(inserted.length, 1, 'a rua é inserida como bloco do kit');
  assert.strictEqual(inserted[0].type, 'rua');
  assert.strictEqual(inserted[0].opts.guide.coordenadas.length, 2);
  assert.strictEqual(inserted[0].opts.params.roadWidth, 8);

  // Troca explícita para select pela barra/Esc deve sair do modo urbano
  app.setDrawingTool('select');
  assert.strictEqual(app._urbanMode, null, 'setDrawingTool(select) encerra o modo experimental');
  console.log('✔ Fluxo completo UrbanToolController + _handleKitCreated passou');
}

{
  // Códigos sequenciais
  assert.strictEqual(UrbanGenerator.incrementCode('Q-01'), 'Q-02');
  assert.strictEqual(UrbanGenerator.incrementCode('Q-09'), 'Q-10');
  assert.strictEqual(UrbanGenerator.incrementCode('Rua A'), 'Rua B');
  assert.strictEqual(UrbanGenerator.incrementCode('Av. Central'), 'Av. Central 2');
  assert.strictEqual(UrbanGenerator.incrementCode('Q-01', 3), 'Q-04');
  console.log('✔ incrementCode passou');
}

{
  // Somente leitura e camada bloqueada/oculta
  const toasts = [];
  const app = {
    layers: [], features: [],
    mapEngine: { activeTool: 'select', setActiveDrawingLayer() {}, resetDrawingState() {}, setTool(t) { this.activeTool = t; } },
    setDrawingTool(t) { this.mapEngine.activeTool = t; },
    saveMetadata() {}, refreshMapAndTable() {}
  };
  UrbanToolController.ensureLayers(app, false);
  app.layers.find(l => l.id === URBAN_LAYER_IDS.blocks).locked = true;
  UrbanToolController.setMode(app, 'block');
  assert.strictEqual(app._urbanMode, null, 'camada bloqueada impede o modo (não desbloqueia sozinha)');

  const streets = app.layers.find(l => l.id === URBAN_LAYER_IDS.streets);
  streets.visible = false;
  UrbanToolController.setMode(app, 'street');
  assert.strictEqual(app._urbanMode, 'street');
  assert.strictEqual(streets.visible, true, 'camada oculta é reexibida ao desenhar');
  console.log('✔ Camada bloqueada/oculta passou');
}

{
  // ---- Elementos paramétricos (grupos) ----
  const ref = [-23.766, -53.320];
  const pd = Geodesy.metersPerDegree(ref[0]);
  const P = (x, y) => [ref[0] + y / pd.lat, ref[1] + x / pd.lng];
  const saved = [];
  const removed = [];
  const app = {
    layers: UrbanGenerator.ensureUrbanLayers([]).layers,
    features: [],
    pushHistory: () => {},
    saveFeaturesBulk: (l) => saved.push(...l),
    removeFeaturesBulk: (ids) => removed.push(...ids),
    mapEngine: { updateFeature() {}, removeFeature() {} }
  };

  // Quadra: subdividir e depois mudar o critério regera os lotes (sem duplicar)
  const block = UrbanGenerator.formatAsBlock({
    id: 'q1', type: 'Polygon', coordinates: [P(0, 20), P(100, 20), P(100, 60), P(0, 60)], properties: {}
  }, { blockCode: 'Q-01' });
  app.features = [block];
  const sub = { lotMode: 'frontage', frontageMeters: 10, lotCount: 8, targetAreaM2: 300, doubleFront: false, orientationMode: 'auto', customAngle: 0, startNumber: 1, prefix: 'Lote' };
  let res = UrbanParametricSync.regenerate(app, 'q1', { subdivisao: sub }, { history: false });
  assert.strictEqual(res.members, 10, '10 lotes de 10 m em 100 m');
  res = UrbanParametricSync.regenerate(app, 'q1', { 'subdivisao.frontageMeters': 20 }, { history: false });
  assert.strictEqual(app.features.filter(f => readGroup(f).papel === 'lote').length, 5, 'substitui, não duplica');
  UrbanParametricSync.regenerate(app, 'q1', { quadra: 'Q-09' }, { history: false });
  assert.ok(app.features.find(f => readGroup(f).papel === 'lote').name.startsWith('Q-09'), 'renomear quadra renomeia lotes');
  assert.strictEqual(app.features.find(f => f.id === 'q1').name, 'Quadra Q-09');

  // Placa: trocar tipo e rotação
  const sign = UrbanGenerator.createTrafficSign(P(5, 5), { signType: 'pare' });
  app.features = [sign];
  UrbanParametricSync.regenerate(app, sign.id, { signType: 'semaforo', rotation: 90 }, { history: false });
  assert.strictEqual(app.features[0].properties.codigo_placa, 'semaforo');
  assert.strictEqual(app.features[0].style.markerRotation, 90);
  // Edições do usuário sobrevivem à regeração
  {
    const blk = UrbanGenerator.formatAsBlock({ id: 'q2', type: 'Polygon', coordinates: [P(0, 20), P(100, 20), P(100, 60), P(0, 60)], properties: {} }, { blockCode: 'Q-02' });
    app.features = [blk];
    UrbanParametricSync.regenerate(app, 'q2', { subdivisao: sub }, { history: false });
    const lot = app.features.find(f => readGroup(f).papel === 'lote');
    lot.properties.proprietario = 'Fulano';
    lot.name = 'Lote do Fulano';
    UrbanParametricSync.regenerate(app, 'q2', { 'subdivisao.frontageMeters': 10.5 }, { history: false });
    const same = app.features.find(f => f.id === lot.id);
    assert.strictEqual(same.properties.proprietario, 'Fulano', 'atributo do lote preservado');
    assert.strictEqual(same.name, 'Lote do Fulano', 'nome editado preservado');
  }
  console.log('✔ Elementos paramétricos (quadra, placa) passaram');

  // ---- Detecção de quadras ----
  const hw = 7;
  const square = [
    { id: 'a', coords: [P(2, 0), P(98, 0)], halfWidth: hw },
    { id: 'b', coords: [P(100, 2), P(100, 98)], halfWidth: hw },
    { id: 'c', coords: [P(98, 100), P(2, 100)], halfWidth: hw },
    { id: 'd', coords: [P(0, 98), P(0, 2)], halfWidth: hw }
  ];
  let faces = detectBlocks(square);
  assert.strictEqual(faces.length, 1, 'circuito com folgas de 2 m fecha uma quadra');
  assert.ok(Math.abs(faces[0].areaM2 - 84 * 84) < 120, `área ~84x84 (${faces[0].areaM2.toFixed(0)})`);
  faces = detectBlocks(square.slice(0, 3));
  assert.strictEqual(faces.length, 0, 'circuito aberto não gera quadra');
  const hash = [
    { id: 'h1', coords: [P(-50, 0), P(150, 0)], halfWidth: hw },
    { id: 'h2', coords: [P(-50, 100), P(150, 100)], halfWidth: hw },
    { id: 'v1', coords: [P(0, -50), P(0, 150)], halfWidth: hw },
    { id: 'v2', coords: [P(100, -50), P(100, 150)], halfWidth: hw }
  ];
  faces = detectBlocks(hash);
  assert.strictEqual(faces.length, 1, 'cruzamentos em # fecham a quadra central');
  assert.ok(Math.abs(faces[0].areaM2 - 86 * 86) < 5);
  // Ruas mais largas em um lado deixam a quadra menor
  const wide = hash.map(s => (s.id === 'h1' ? { ...s, halfWidth: 12 } : s));
  assert.ok(detectBlocks(wide)[0].areaM2 < faces[0].areaM2, 'recuo respeita a largura de cada rua');
  const drawn = UrbanGenerator.formatAsBlock({ type: 'Polygon', coordinates: [P(0, 0), P(50, 0), P(50, 50)], layerId: 'x', color: '#fff', style: {} }, { blockCode: 'Q-07' });
  assert.ok(drawn.id && typeof drawn.id === 'string', 'quadra desenhada (sem id vindo do motor) ganha id');
  console.log('✔ Detecção de quadras passou');

  // Fluxo do controlador: 4 ruas → Detectar Quadras → subdividir → mexer na rua regera a quadra
  const { app: app2 } = makeApp();
  app2.params = { streetName: 'Rua', roadWidth: 9, sidewalkWidth: 2.5, includeCenterline: true, blockCode: 'Q-01' };
  [[P(0, 0), P(100, 0)], [P(100, 0), P(100, 100)], [P(100, 100), P(0, 100)], [P(0, 100), P(0, 0)]].forEach((axisPts) => {
    app2._urbanMode = 'street';
    UrbanToolController.handleDrawing(app2, { type: 'LineString', coordinates: axisPts });
  });
  app2._urbanMode = null;
  assert.strictEqual(app2.features.filter(f => readGroup(f)?.tipo === 'rua' && readGroup(f).papel === 'mestre').length, 4, 'quatro ruas (blocos do kit)');
  UrbanToolController.detectBlocks(app2);
  const autoBlocks = app2.features.filter(f => readGroup(f)?.tipo === 'quadra' && readGroup(f).papel === 'mestre');
  assert.strictEqual(autoBlocks.length, 1, 'uma quadra detectada');
  assert.strictEqual(autoBlocks[0].properties.deteccao, 'auto');
  UrbanToolController.detectBlocks(app2);
  assert.strictEqual(app2.features.filter(f => readGroup(f)?.tipo === 'quadra').length, 1, 'rodar de novo não duplica');
  UrbanParametricSync.regenerate(app2, autoBlocks[0].id, { subdivisao: { lotMode: 'count', lotCount: 6, doubleFront: true } }, { history: false });
  const lots1 = app2.features.filter(f => readGroup(f)?.papel === 'lote').length;
  assert.ok(lots1 >= 4, `lotes gerados (${lots1})`);
  console.log('✔ Fluxo Detectar Quadras (controlador) passou');
}

// ---- Vegetação: alça de escala do kit (a geração em si é do bloco `vegetacao`: ver test_urban_blocks.js) ----
{
  const mestre = {
    id: 'v1', type: 'Point', coordinates: [-23.766, -53.32],
    properties: { grupo_id: 'g', grupo_tipo: 'vegetacao', grupo_papel: 'mestre', grupo_params: JSON.stringify({ plantType: 'conifera', diameter: 5 }) }
  };
  const handle = vegetationScaleHandle(mestre);
  assert.deepStrictEqual(handle.centro, mestre.coordinates);
  assert.strictEqual(handle.raioM, 2.5, 'raio = diâmetro/2');
  const copa = { id: 'c1', type: 'Polygon', coordinates: [], properties: { grupo_id: 'g', grupo_tipo: 'vegetacao', grupo_papel: 'copa_conifera' } };
  assert.strictEqual(vegetationScaleHandle(copa), null, 'membros não têm alça');
  assert.ok(Math.abs(vegetationTrunkMaxM(mestre) - 0.75) < 1e-9, 'tronco: teto = 15% do diâmetro');
  assert.strictEqual(vegetationTrunkMaxM(copa), null, 'membros não têm teto de tronco');
  assert.strictEqual(vegetationTrunkMaxM({ ...mestre, properties: { ...mestre.properties, grupo_params: '{"diameter":"x"}' } }), null, 'diâmetro inválido: sem teto');
  assert.strictEqual(computeExperimentalState({ activeMode: 'plant' })['exp-place-plant'].ativo, true);
  console.log('✔ Vegetação: alça de escala passou');
}

console.log('🎉 Todos os testes do módulo Experimental Urbano passaram!');
