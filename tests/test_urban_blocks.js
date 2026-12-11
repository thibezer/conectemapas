// Blocos urbanos do kit (faixa, vegetação e rua): definições, cola CanvasMapEngine <-> kit e persistência no app.
// O <ui-canvas-cad> é simulado por um "host" que usa a API pura real do kit (`@thibezer/ui-components-kit/blocos`).
import { makeApp, noop } from './_urban_kit_host.js';
import assert from 'assert';
import { RegistroBlocos } from '@thibezer/ui-components-kit/blocos';
import {
  URBAN_BLOCK_DEFINITIONS, normalizeLegacyParams, nearestCrosswalkDepth, CROSSWALK_DEPTHS, isKitBlockType, stripGroupMarks, centerlineStyle
} from '../src/services/UrbanBlocks.js';
import { UrbanGenerator, URBAN_LAYER_IDS, VEGETATION_CATALOG, readGroup } from '../src/services/UrbanGenerator.js';
import { FeatureGeometryUtils } from '../src/services/MapEngine/FeatureGeometryUtils.js';
import { UrbanParametricSync } from '../src/services/UrbanParametricSync.js';
import { UrbanToolController } from '../src/controllers/UrbanToolController.js';
import { CanvasMapEngine } from '../src/services/CanvasMapEngine.js';

console.log('🧪 Iniciando testes dos blocos urbanos do kit...');

// ---- 1. Definições ----
{
  const reg = new RegistroBlocos();
  for (const def of URBAN_BLOCK_DEFINITIONS()) {
    const r = reg.registrar(def);
    assert.ok(r.ok, `${def.nome} é válida: ${r.erros}`);
  }
  assert.ok(isKitBlockType('faixa') && isKitBlockType('vegetacao') && isKitBlockType('rua') && isKitBlockType('reducao_travessia') && isKitBlockType('faixa_elevada'));
  assert.ok(!isKitBlockType('quadra') && !isKitBlockType('placa'), 'só o que tem definição');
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
    properties: { grupo_id: 'g2', grupo_tipo: 'quadra', grupo_papel: 'lote' }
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
    { id: 'r1', properties: { grupo_id: 'h', grupo_tipo: 'quadra', grupo_papel: 'lote' } },
    { id: 'x', properties: {} }
  ];
  assert.deepStrictEqual(UrbanParametricSync.refusedMemberDeletions(feats, ['b1', 'r1', 'x']), ['b1'], 'só membro de bloco do kit é recusado');
  assert.deepStrictEqual(UrbanParametricSync.refusedMemberDeletions(feats, ['b1', 'm']), [], 'com o mestre junto, a cascata cuida');
  console.log('✔ Cópia e exclusão de membro passaram');
}


// ---- 6. Rua (kit): desenhar, parâmetros, camadas, exclusão ----
// Desde a v2 do bloco, pista e calçada são auxiliares: a superfície visível é a rede viária (RoadNetworkController).
const tick = () => new Promise(r => setTimeout(r, 5));
const network = (app, papel) => app.features.filter(f => f.properties?.rede_viaria === papel);
{
  const { app, host } = makeApp();
  const ref = [-23.766, -53.32];
  const pd = { lat: 111000, lng: 102000 };
  const axis = [ref, [ref[0], ref[1] + 100 / pd.lng], [ref[0] + 50 / pd.lat, ref[1] + 100 / pd.lng]];
  app.params = { streetName: 'Av. Brasil', roadWidth: 10, sidewalkWidth: 2.5, includeCenterline: true };
  app._urbanMode = 'street';
  assert.strictEqual(UrbanToolController.handleDrawing(app, { type: 'LineString', coordinates: axis }), true);
  const eixo = app.features.find(f => readGroup(f)?.tipo === 'rua' && readGroup(f).papel === 'mestre');
  assert.ok(eixo, 'eixo persistido');
  assert.strictEqual(app.features.filter(f => readGroup(f)?.tipo === 'rua').length, 1, 'rua v2: só o eixo, sem membros');
  await tick();
  const pista = network(app, 'pista');
  const calcada = network(app, 'calcada');
  assert.strictEqual(pista.length, 1, 'rede: uma pista');
  assert.strictEqual(calcada.length, 2, 'rede: passeio dos dois lados');
  assert.strictEqual(eixo.name, 'Eixo · Av. Brasil');
  assert.strictEqual(eixo.layerId, URBAN_LAYER_IDS.signage, 'com eixo tracejado fica na Sinalização');
  assert.strictEqual(eixo.style.strokeDashArray, '2, 5', 'mestre é só a guia discreta (o eixo amarelo vem da rede)');
  assert.strictEqual(eixo.style.showLabel, true, 'nome da rua aparece como rótulo no eixo');
  assert.strictEqual(eixo.style.labelField, 'nome_via', 'rótulo do eixo lê nome_via');
  const cl = centerlineStyle(3, 4, 0.15);
  assert.strictEqual(cl.strokeDashMeters, '3, 4', 'eixo tracejado em metros (traço 3 m, vão 4 m)');
  assert.strictEqual(cl.strokeWidthMeters, 0.15, 'espessura em metros');
  assert.strictEqual(centerlineStyle(0, 4, 0).strokeDashArray, '8, 6', 'traço 0 = px de tela como antes');
  assert.strictEqual(centerlineStyle(0, 4, 0).strokeDashMeters, '');
  assert.strictEqual(centerlineStyle(5, 2).strokeDashMeters, '5, 2', 'traço e vão independentes');
  assert.strictEqual(pista[0].layerId, URBAN_LAYER_IDS.streets);
  assert.strictEqual(pista[0].properties.tipo_urbano, 'rua');
  assert.strictEqual(pista[0].category, 'Via Urbana');
  assert.strictEqual(pista[0].style.fillColor, '#334155');
  const roadArea = FeatureGeometryUtils.calculatePolygonArea(pista[0].coordinates);
  assert.ok(roadArea > 1350 && roadArea < 1650, `área da pista coerente (${roadArea.toFixed(1)} m²)`);
  assert.ok(pista[0].coordinates.every(c => Number.isFinite(c[0]) && Number.isFinite(c[1])), 'sem NaN');
  assert.strictEqual(host.repo.size, app.features.length, 'app e componente concordam');
  const idsAntes = app.features.map(f => f.id).sort();
  const gid = readGroup(eixo).groupId;

  // largura refaz a rede mantendo ids
  UrbanToolController.applyProperty(app, gid, 'roadWidth', '12');
  await tick();
  assert.deepStrictEqual(app.features.map(f => f.id).sort(), idsAntes, 'ids preservados');
  assert.strictEqual(readGroup(app.features.find(f => readGroup(f)?.papel === 'mestre')).params.roadWidth, 12);
  const roadArea12 = FeatureGeometryUtils.calculatePolygonArea(network(app, 'pista')[0].coordinates);
  assert.ok(roadArea12 > roadArea * 1.1, 'pista mais larga');

  // calçada 0 remove o passeio; voltar recria
  UrbanToolController.applyProperty(app, gid, 'sidewalkWidth', 0);
  await tick();
  assert.strictEqual(network(app, 'calcada').length, 0, 'calçada 0 não gera passeio');
  assert.strictEqual(host.repo.size, app.features.length);
  UrbanToolController.applyProperty(app, gid, 'sidewalkWidth', 3);
  await tick();
  assert.strictEqual(network(app, 'calcada').length, 2);

  // nome da via: eixo acompanha (nome automático)
  UrbanToolController.applyProperty(app, gid, 'streetName', 'Rua Nova');
  const eixo2 = app.features.find(f => readGroup(f)?.papel === 'mestre');
  assert.strictEqual(eixo2.name, 'Eixo · Rua Nova');
  assert.strictEqual(eixo2.properties.nome_via, 'Rua Nova');

  // sem eixo tracejado: muda o visual do eixo, mas ele não troca de camada
  UrbanToolController.applyProperty(app, gid, 'includeCenterline', false);
  const eixo3 = app.features.find(f => readGroup(f)?.papel === 'mestre');
  assert.strictEqual(eixo3.layerId, URBAN_LAYER_IDS.signage, 'camada do eixo não muda');
  assert.strictEqual(host.obterBloco(gid).membros.length, 0, 'o kit não gera membros visíveis');
  assert.strictEqual(eixo3.category, 'Eixo Viário');
  assert.strictEqual(eixo3.style.strokeDashArray, '2, 5');

  // nome do eixo editado à mão é mantido
  eixo3.name = 'Meu eixo';
  app.mapEngine.updateFeature(eixo3, app.layers); // o app empurra a edição ao componente, como no uso real
  UrbanToolController.applyProperty(app, gid, 'roadWidth', 8);
  assert.strictEqual(app.features.find(f => readGroup(f)?.papel === 'mestre').name, 'Meu eixo', 'nome do mestre preservado');

  // excluir o mestre: sem membros, só ele
  assert.deepStrictEqual(UrbanParametricSync.expandDeletion(app.features, [eixo.id]), [eixo.id]);
  console.log('✔ Rua (kit) passou');
}

// ---- 7. Rua: converter linhas em ruas e dados antigos do app ----
{
  const { app } = makeApp();
  const ref = [-23.766, -53.32];
  const linha = { id: 'ln1', type: 'LineString', name: 'Traçado', layerId: 'x', coordinates: [ref, [ref[0], ref[1] + 80 / 102000]], properties: {}, style: {} };
  app.features = [linha];
  app.params = { streetName: 'Rua A', roadWidth: 9, sidewalkWidth: 2.5, includeCenterline: true };
  app.mapEngine.selectFeatures = noop;
  const { SelectionStyleController } = await import('../src/controllers/SelectionStyleController.js');
  const orig = SelectionStyleController.getSelectedFeatures;
  SelectionStyleController.getSelectedFeatures = () => [linha];
  try {
    UrbanToolController.convertSelectedLinesToStreets(app, app.params);
  } finally {
    SelectionStyleController.getSelectedFeatures = orig;
  }
  assert.ok(!app.features.some(f => f.id === 'ln1'), 'a linha original virou o eixo da rua');
  assert.strictEqual(app.features.filter(f => readGroup(f)?.tipo === 'rua').length, 1, 'rua gerada no lugar da linha');
  await tick();
  assert.strictEqual(network(app, 'pista').length, 1, 'e a rede aparece');

  // dado antigo (bloco v1 com pista própria): a 1ª mudança tira a pista antiga e a rede assume
  const { app: app2 } = makeApp();
  const eixo = { id: 'old_eixo', type: 'LineString', name: 'Eixo · Rua Velha', layerId: URBAN_LAYER_IDS.signage, coordinates: [ref, [ref[0], ref[1] + 100 / 102000]], category: 'Sinalização Horizontal', properties: { grupo_id: 'grp_old', grupo_tipo: 'rua', grupo_papel: 'mestre', nome_via: 'Rua Velha', grupo_params: JSON.stringify({ streetName: 'Rua Velha', roadWidth: 9, sidewalkWidth: 2.5, includeCenterline: true }) }, style: {} };
  const pistaOld = { id: 'old_pista', type: 'Polygon', name: 'Rua Velha', layerId: URBAN_LAYER_IDS.streets, coordinates: [[ref[0], ref[1]], [ref[0], ref[1] + 0.001], [ref[0] + 0.0001, ref[1] + 0.001]], properties: { grupo_id: 'grp_old', grupo_tipo: 'rua', grupo_papel: 'pista', nome_via: 'Rua Velha' }, style: {} };
  app2.features = [eixo, pistaOld];
  app2.features.forEach(f => app2.mapEngine.updateFeature(f, app2.layers)); // carga do projeto: feições chegam ao componente
  UrbanToolController.applyProperty(app2, 'grp_old', 'roadWidth', 11);
  await tick();
  await tick();
  assert.ok(!app2.features.some(f => f.id === 'old_pista'), 'pista antiga (membro v1) saiu');
  assert.strictEqual(network(app2, 'pista').length, 1, 'rede no lugar');
  console.log('✔ Rua: conversão e dados antigos passaram');
}

// ---- 8. Redução de travessia e Faixa elevada (NBR 9050) ----
{
  const ref = [-23.766, -53.32];
  // Redução de travessia
  const { app } = makeApp();
  app._urbanMode = 'crossing_reduction';
  const ok1 = UrbanToolController.handleDrawing(app, { type: 'LineString', coordinates: [ref, [ref[0], ref[1] + 8 / 102000]] });
  assert.strictEqual(ok1, true);
  const mestre1 = app.features.find(f => readGroup(f)?.tipo === 'reducao_travessia' && readGroup(f)?.papel === 'mestre');
  assert.ok(mestre1, 'mestre da redução de travessia criado');
  const membros1 = app.features.filter(f => readGroup(f)?.tipo === 'reducao_travessia' && readGroup(f)?.papel !== 'mestre');
  assert.strictEqual(membros1.length, 6, '6 elementos gerados (rampa, 2 abas, 2 táteis, alinhamento)');
  assert.ok(!membros1.some(f => f.properties.subtipo === 'avanco_calcada'), 'não gera avanço lateral externo');
  assert.ok(!membros1.some(f => f.properties.subtipo === 'faixa_pedestres'), 'não gera simulação de faixa de pedestres');
  const gid1 = readGroup(mestre1).groupId;
  const rampaAntes = FeatureGeometryUtils.calculatePolygonArea(app.features.find(f => f.properties.subtipo === 'rampa_acessivel').coordinates);
  UrbanToolController.applyProperty(app, gid1, 'larguraRampa', '2.5');
  const rampaDepois = FeatureGeometryUtils.calculatePolygonArea(app.features.find(f => f.properties.subtipo === 'rampa_acessivel').coordinates);
  assert.ok(rampaDepois > rampaAntes * 1.4, `rampa cresceu ao editar largura (${rampaAntes.toFixed(2)} -> ${rampaDepois.toFixed(2)})`);
  const avgLat = (coords) => coords.reduce((s, p) => s + p[0], 0) / coords.length;
  const rampaCentro = avgLat(app.features.find(f => f.properties.subtipo === 'rampa_acessivel').coordinates);
  const direcionalAntes = avgLat(app.features.find(f => f.properties.subtipo === 'piso_tatil_direcional').coordinates);
  assert.ok(rampaCentro < ref[0], 'padrão Oeste->Leste: rampa entra na calçada (-Y) a partir da linha no meio-fio');
  assert.ok(direcionalAntes < rampaCentro, 'piso tátil direcional fica após a rampa, dentro da calçada');
  UrbanToolController.applyProperty(app, gid1, 'compRampa', '2.6');
  const rampaMaior = FeatureGeometryUtils.calculatePolygonArea(app.features.find(f => f.properties.subtipo === 'rampa_acessivel').coordinates);
  assert.ok(rampaMaior > rampaDepois * 1.3, 'aumentar compRampa estende a rampa para dentro da calçada');
  UrbanToolController.applyProperty(app, gid1, 'larguraCalcada', '5.0');
  const direcionalLargo = avgLat(app.features.find(f => f.properties.subtipo === 'piso_tatil_direcional').coordinates);
  assert.ok(direcionalLargo < direcionalAntes, 'aumentar larguraCalcada estende o piso tátil direcional na calçada');
  UrbanToolController.applyProperty(app, gid1, 'inverterLado', true);
  const rampaInvertida = avgLat(app.features.find(f => f.properties.subtipo === 'rampa_acessivel').coordinates);
  assert.ok(rampaInvertida > ref[0], 'inverterLado espelhou o conjunto para o outro lado da linha');
  UrbanToolController.applyProperty(app, gid1, 'incluirTatil', false);
  assert.ok(!app.features.some(f => f.properties.subtipo === 'piso_tatil_alerta' || f.properties.subtipo === 'piso_tatil_direcional'), 'desativar incluirTatil remove os pisos táteis');
  UrbanToolController.applyProperty(app, gid1, 'incluirTatil', true);
  assert.strictEqual(app.features.filter(f => f.properties.subtipo === 'piso_tatil_alerta' || f.properties.subtipo === 'piso_tatil_direcional').length, 2, 'reativar incluirTatil restaura os 2 pisos táteis');

  // mover bloco pela alça central (guia deslocada)
  const mestreAntes = app.features.find(f => readGroup(f)?.tipo === 'reducao_travessia' && readGroup(f)?.papel === 'mestre');
  const dLat = 0.0002;
  const movedCoords = mestreAntes.coordinates.map(([lat, lng]) => [lat + dLat, lng]);
  const rampaAntesMover = avgLat(app.features.find(f => f.properties.subtipo === 'rampa_acessivel').coordinates);
  UrbanToolController.moveBlock(app, gid1, { tipo: 'LineString', coordenadas: movedCoords });
  const rampaDepoisMover = avgLat(app.features.find(f => f.properties.subtipo === 'rampa_acessivel').coordinates);
  assert.ok(Math.abs((rampaDepoisMover - rampaAntesMover) - dLat) < 1e-6, 'moveBlock desloca o conjunto exatamente pelo delta da guia');

  // Faixa elevada
  const { app: app2 } = makeApp();
  app2._urbanMode = 'raised_crosswalk';
  const ok2 = UrbanToolController.handleDrawing(app2, { type: 'LineString', coordinates: [ref, [ref[0], ref[1] + 10 / 102000]] });
  assert.strictEqual(ok2, true);
  const mestre2 = app2.features.find(f => readGroup(f)?.tipo === 'faixa_elevada' && readGroup(f)?.papel === 'mestre');
  assert.ok(mestre2, 'mestre da faixa elevada criado');
  assert.ok(app2.features.some(f => f.properties.subtipo === 'faixa_elevada_plato'), 'platô elevado gerado');
  assert.strictEqual(app2.features.filter(f => f.properties.subtipo === 'faixa_elevada_rampa').length, 2, 'duas rampas veiculares');
  assert.ok(app2.features.filter(f => f.properties.subtipo === 'triangulo_rampa').length >= 10, 'triângulos de rampa gerados');
  assert.ok(app2.features.filter(f => f.properties.subtipo === 'faixa_pedestres').length >= 8, 'barras da faixa geradas');
  assert.strictEqual(app2.features.filter(f => f.properties.subtipo === 'piso_tatil_alerta').length, 2, 'piso tátil alerta nas 2 calçadas');
  assert.strictEqual(app2.features.filter(f => f.properties.subtipo === 'piso_tatil_direcional').length, 2, 'piso tátil direcional nas 2 calçadas');
  const gid2 = readGroup(mestre2).groupId;
  const platoAntes = FeatureGeometryUtils.calculatePolygonArea(app2.features.find(f => f.properties.subtipo === 'faixa_elevada_plato').coordinates);
  UrbanToolController.applyProperty(app2, gid2, 'compPlato', '6');
  const platoDepois = FeatureGeometryUtils.calculatePolygonArea(app2.features.find(f => f.properties.subtipo === 'faixa_elevada_plato').coordinates);
  assert.ok(platoDepois > platoAntes * 1.4, `platô cresceu ao editar compPlato (${platoAntes.toFixed(1)} -> ${platoDepois.toFixed(1)})`);
  console.log('✔ Redução de travessia e Faixa elevada passaram');
}

console.log('🎉 Todos os testes dos blocos urbanos passaram!');
