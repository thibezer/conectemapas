// Rede viária: ruas unidas numa superfície contínua, cruzamentos e esquinas (geometria do kit, cola no app).
import { makeApp } from './_urban_kit_host.js';
import assert from 'assert';
import { readGroup } from '../src/services/UrbanGenerator.js';
import {
  buildNetwork, nearestCorner, networkSignature, readNetworkConfig, sanitizeConfig, streetMasters, withCornerAdjust
} from '../src/services/UrbanRoadNetwork.js';
import { RoadNetworkController } from '../src/controllers/RoadNetworkController.js';
import { UrbanToolController } from '../src/controllers/UrbanToolController.js';
import { FeatureGeometryUtils } from '../src/services/MapEngine/FeatureGeometryUtils.js';

console.log('🧪 Iniciando testes da rede viária...');

const tick = () => new Promise(r => setTimeout(r, 5));
const net = (app, papel) => app.features.filter(f => f.properties?.rede_viaria === papel);
const ref = [-23.766, -53.32];
const pd = { lat: 110800, lng: 101900 };
const at = (xm, ym) => [ref[0] + ym / pd.lat, ref[1] + xm / pd.lng];

function drawStreet(app, a, b, params = {}) {
  app.params = { streetName: 'Rua', roadWidth: 9, sidewalkWidth: 2.5, includeCenterline: true, ...params };
  app._urbanMode = 'street';
  assert.ok(UrbanToolController.handleDrawing(app, { type: 'LineString', coordinates: [a, b] }));
}

// ---- 1. Configuração: saneamento e leitura ----
{
  const c = sanitizeConfig({ curbRadius: 'x', lotCorner: 'estranho', lotRadius: -5, ajustes: [{ ponto: [1, 'a'] }, { ponto: [1, 2], raio: 500, papel: 'calcada', canto: 'chanfro' }] });
  assert.strictEqual(c.curbRadius, 6);
  assert.strictEqual(c.lotCorner, 'arco');
  assert.strictEqual(c.lotRadius, 0);
  assert.strictEqual(c.ajustes.length, 1);
  assert.strictEqual(c.ajustes[0].raio, 100, 'raio limitado');
  assert.deepStrictEqual(readNetworkConfig([]), sanitizeConfig({}), 'sem rede: padrões');
  assert.deepStrictEqual(readNetworkConfig([{ properties: { rede_viaria: 'pista', rede_config: '{"curbRadius":9}' } }]).curbRadius, 9);
  assert.strictEqual(readNetworkConfig([{ properties: { rede_viaria: 'pista', rede_config: '{quebrado' } }]).curbRadius, 6, 'JSON ruim: padrão');
  console.log('✔ Configuração passou');
}

// ---- 2. Cruzamento: uma pista, quatro esquinas, passeio sem a pista ----
{
  const { app, host } = makeApp();
  drawStreet(app, at(-60, 0), at(60, 0), { streetName: 'Rua A' });
  drawStreet(app, at(0, -60), at(0, 60), { streetName: 'Rua B' });
  await tick();
  assert.strictEqual(streetMasters(app.features).length, 2);
  const pista = net(app, 'pista');
  assert.strictEqual(pista.length, 1, 'pistas unidas');
  assert.strictEqual(net(app, 'calcada').length, 4, 'um passeio por quadra');
  // 2 × (120 × 9) − 81 + 4 filetes de 6 m (r² − πr²/4 ≈ 7,73)
  const area = FeatureGeometryUtils.calculatePolygonArea(pista[0].coordinates);
  assert.ok(Math.abs(area - (2160 - 81 + 4 * 7.73)) < 12, `área do cruzamento (${area.toFixed(1)} m²)`);
  const corners = RoadNetworkController.corners(app);
  assert.strictEqual(corners.filter(c => c.papel === 'pista').length, 4);
  assert.strictEqual(corners.filter(c => c.papel === 'calcada').length, 4);
  assert.strictEqual(host.repo.size, app.features.length, 'app e componente concordam');

  // nada mudou: não regrava
  const before = JSON.stringify(app.features);
  assert.strictEqual(RoadNetworkController.rebuild(app).changed, false);
  assert.strictEqual(JSON.stringify(app.features), before);

  // raio padrão do meio-fio: maior raio, mais área
  RoadNetworkController.setConfig(app, { curbRadius: 10 });
  const area10 = FeatureGeometryUtils.calculatePolygonArea(net(app, 'pista')[0].coordinates);
  assert.ok(area10 > area + 4 * 10, `raio 10 aumenta a área (${area10.toFixed(1)})`);
  assert.strictEqual(readNetworkConfig(app.features).curbRadius, 10, 'config gravada nas feições da rede');

  // ajuste de UMA esquina (clique perto do canto nordeste do meio-fio)
  const ne = corners.find(c => c.papel === 'pista' && c.latlng[0] > ref[0] && c.latlng[1] > ref[1]);
  assert.ok(RoadNetworkController.adjustCornerAt(app, [ne.latlng[0] + 1 / pd.lat, ne.latlng[1]], { raio: 2, canto: 'arco' }));
  const adj = RoadNetworkController.corners(app).filter(c => c.papel === 'pista');
  assert.strictEqual(adj.filter(c => c.ajuste !== undefined).length, 1, 'só uma esquina ajustada');
  assert.ok(Math.abs(adj.find(c => c.ajuste !== undefined).raio - 2) < 1e-6);
  assert.ok(adj.filter(c => c.ajuste === undefined).every(c => Math.abs(c.raio - 10) < 1e-6), 'as outras seguem o padrão');

  // o ajuste sobrevive a uma mudança de largura (o vértice anda pouco)
  const gid = readGroup(streetMasters(app.features)[0]).groupId;
  UrbanToolController.applyProperty(app, gid, 'roadWidth', 10);
  await tick();
  assert.strictEqual(RoadNetworkController.corners(app).filter(c => c.ajuste !== undefined).length, 1, 'ajuste mantido');

  // voltar ao padrão e limpar
  RoadNetworkController.adjustCornerAt(app, ne.latlng, { raio: null });
  assert.strictEqual(readNetworkConfig(app.features).ajustes.length, 0);
  assert.strictEqual(RoadNetworkController.adjustCornerAt(app, at(500, 500), { raio: 3 }), false, 'longe de esquina: recusa');
  console.log('✔ Cruzamento passou');
}

// ---- 3. T com ponta curta: cola no eixo e fecha ----
{
  const { app } = makeApp();
  drawStreet(app, at(-60, 0), at(60, 0));
  drawStreet(app, at(0, 60), at(0, 3)); // parou 3 m antes do eixo principal
  await tick();
  assert.strictEqual(net(app, 'pista').length, 1, 'T fechado numa pista só');
  assert.strictEqual(RoadNetworkController.corners(app).filter(c => c.papel === 'pista').length, 2);
  console.log('✔ Entroncamento em T passou');
}

// ---- 4. Excluir rua, congelar ----
{
  const { app } = makeApp();
  drawStreet(app, at(-60, 0), at(60, 0));
  drawStreet(app, at(0, -60), at(0, 60));
  await tick();
  const [a] = streetMasters(app.features);
  app.features = app.features.filter(f => f.id !== a.id);
  app.mapEngine.removeFeature?.(a.id);
  RoadNetworkController.schedule(app);
  await tick();
  assert.strictEqual(net(app, 'calcada').length, 2, 'sem o cruzamento: passeio só dos lados da rua que sobrou');

  RoadNetworkController.freeze(app);
  assert.strictEqual(streetMasters(app.features).length, 0, 'eixos viraram linhas comuns');
  assert.strictEqual(app.features.filter(f => f.properties?.rede_viaria).length, 0, 'rede virou desenho livre');
  assert.ok(app.features.some(f => f.type === 'LineString' && !readGroup(f)), 'eixo livre');
  assert.ok(app.features.filter(f => f.type === 'Polygon').length >= 3, 'pista e passeios livres');
  assert.strictEqual(RoadNetworkController.rebuild(app).changed, false, 'nada para refazer');
  console.log('✔ Exclusão e congelar passaram');
}

// ---- 5. Funções puras: assinatura e esquina mais próxima ----
{
  const m = { id: 'e1', type: 'LineString', coordinates: [at(0, 0), at(50, 0)], properties: { grupo_id: 'g', grupo_tipo: 'rua', grupo_papel: 'mestre', grupo_params: { roadWidth: 9, sidewalkWidth: 2.5 } } };
  const s1 = networkSignature([m], {});
  assert.strictEqual(s1, networkSignature([m], {}));
  assert.notStrictEqual(s1, networkSignature([{ ...m, properties: { ...m.properties, grupo_params: { roadWidth: 10, sidewalkWidth: 2.5 } } }], {}));
  const r = buildNetwork([m], {}, { layerId: 'L' });
  assert.ok(r.ok && r.features.length === 3, 'pista + 2 passeios');
  assert.strictEqual(nearestCorner([], ref), null);
  const adj = withCornerAdjust({}, { papel: 'pista', latlng: ref }, { raio: 4, canto: 'chanfro' });
  assert.strictEqual(adj.ajustes.length, 1);
  assert.strictEqual(withCornerAdjust(adj, { papel: 'pista', latlng: ref }, { raio: 5 }).ajustes.length, 1, 'troca, não duplica');
  assert.strictEqual(buildNetwork([{ ...m, coordinates: [[NaN, 1]] }], {}).ok, false, 'eixo sem coordenadas válidas');
  console.log('✔ Funções puras passaram');
}

console.log('🎉 Todos os testes da rede viária passaram!');
