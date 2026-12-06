import assert from 'assert';
import {
  UrbanGenerator,
  URBAN_LAYER_IDS,
  URBAN_LAYER_DEFS,
  TRAFFIC_SIGN_CATALOG
} from '../src/services/UrbanGenerator.js';
import {
  EXPERIMENTAL_TAB_ID,
  EXPERIMENTAL_ITEM_IDS,
  buildExperimentalTab,
  computeExperimentalState
} from '../src/components/ExperimentalRibbon.js';
import { UrbanToolController } from '../src/controllers/UrbanToolController.js';
import { AppGeometryCoordinator } from '../src/bootstrap/AppGeometryCoordinator.js';
import { Geodesy } from '../src/services/Geodesy.js';
import { FeatureGeometryUtils } from '../src/services/MapEngine/FeatureGeometryUtils.js';

console.log('🧪 Iniciando testes do módulo Experimental Urbano...');

// ---- 1. Camadas automáticas ----------------------------------------------
{
  const { layers, added } = UrbanGenerator.ensureUrbanLayers([]);
  assert.strictEqual(layers.length, 4, 'Cria as 4 camadas urbanas');
  assert.strictEqual(added.length, 4);

  const second = UrbanGenerator.ensureUrbanLayers(layers);
  assert.strictEqual(second.added.length, 0, 'Não duplica camadas existentes');
  assert.strictEqual(second.layers.length, 4);

  // Respeita camada já existente com mesmo nome (case-insensitive)
  const custom = [{ id: 'custom-lotes', name: 'lotes', color: '#111' }];
  assert.strictEqual(UrbanGenerator.resolveLayerId(custom, 'lots'), 'custom-lotes');
  assert.strictEqual(URBAN_LAYER_DEFS.length, 4);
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
{
  const ref = [-23.766, -53.320];
  const perDeg = Geodesy.metersPerDegree(ref[0]);
  const axis = [
    ref,
    [ref[0], ref[1] + 100 / perDeg.lng],
    [ref[0] + 50 / perDeg.lat, ref[1] + 100 / perDeg.lng]
  ];

  const streetFeats = UrbanGenerator.generateStreetFromAxis(axis, {
    streetName: 'Av. Brasil',
    roadWidth: 10,
    sidewalkWidth: 2.5,
    includeCenterline: true
  });
  assert.strictEqual(streetFeats.length, 3, 'Gera passeio, pista de rolamento e eixo tracejado');
  assert.strictEqual(streetFeats[0].properties.tipo_urbano, 'calcada');
  assert.strictEqual(streetFeats[1].properties.tipo_urbano, 'rua');
  assert.strictEqual(streetFeats[2].properties.tipo_urbano, 'sinalizacao_horizontal');
  assert.strictEqual(streetFeats[1].layerId, URBAN_LAYER_IDS.streets);
  assert.strictEqual(streetFeats[2].layerId, URBAN_LAYER_IDS.signage);

  const roadArea = FeatureGeometryUtils.calculatePolygonArea(streetFeats[1].coordinates);
  // ~150m comprimento * 10m largura ≈ 1500m² (com pequena diferença na curva)
  assert(roadArea > 1350 && roadArea < 1650, `Área da pista coerente (${roadArea.toFixed(1)} m²)`);
  console.log('✔ Geração de ruas por eixo passou');
}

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

  const ref = [-23.766, -53.320];
  const perDeg = Geodesy.metersPerDegree(ref[0]);
  const crosswalkLine = [
    ref,
    [ref[0], ref[1] + 9 / perDeg.lng]
  ];
  const stripes = UrbanGenerator.createCrosswalk(crosswalkLine, { crosswalkDepth: 3 });
  assert(stripes.length >= 8, `Gera múltiplas barras brancas na faixa (${stripes.length})`);
  assert.strictEqual(stripes[0].type, 'Polygon');
  assert.strictEqual(stripes[0].layerId, URBAN_LAYER_IDS.signage);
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
      setTool: (t) => { app.mapEngine.activeTool = t; }
    },
    setDrawingTool: (t) => AppGeometryCoordinator.setDrawingTool(app, t)
  };

  // Ativa modo Traçar Rua
  UrbanToolController.setMode(app, 'street');
  assert.strictEqual(app._urbanMode, 'street');
  assert.strictEqual(app.mapEngine.activeTool, 'line');
  assert.strictEqual(app.layers.length, 4, 'Camadas urbanas criadas automaticamente antes de desenhar');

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
  assert.strictEqual(savedBatches.length, 1);
  assert.strictEqual(app.features.length, 3, 'Rua gerou calçada, pista e eixo');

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
  // Calçada omitida não pode gerar NaN (usa 2,5 m padrão)
  const ref = [-23.766, -53.320];
  const perDeg = Geodesy.metersPerDegree(ref[0]);
  const feats = UrbanGenerator.generateStreetFromAxis([ref, [ref[0], ref[1] + 50 / perDeg.lng]], { roadWidth: 8 });
  const sidewalk = feats.find(f => f.properties.tipo_urbano === 'calcada');
  assert.ok(sidewalk, 'calçada gerada com largura padrão');
  assert.ok(sidewalk.coordinates.every(c => Number.isFinite(c[0]) && Number.isFinite(c[1])), 'sem NaN nas coordenadas');
  const noWalk = UrbanGenerator.generateStreetFromAxis([ref, [ref[0], ref[1] + 50 / perDeg.lng]], { sidewalkWidth: 0 });
  assert.ok(!noWalk.some(f => f.properties.tipo_urbano === 'calcada'), 'calçada 0 não gera passeio');
  console.log('✔ Calçada padrão/zero passou');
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

console.log('🎉 Todos os testes do módulo Experimental Urbano passaram!');
