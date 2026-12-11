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
  assert.ok(r.ok && r.features.filter(f => f.type === 'Polygon').length === 3, 'pista + 2 passeios');
  assert.strictEqual(nearestCorner([], ref), null);
  const adj = withCornerAdjust({}, { papel: 'pista', latlng: ref }, { raio: 4, canto: 'chanfro' });
  assert.strictEqual(adj.ajustes.length, 1);
  assert.strictEqual(withCornerAdjust(adj, { papel: 'pista', latlng: ref }, { raio: 5 }).ajustes.length, 1, 'troca, não duplica');
  assert.strictEqual(buildNetwork([{ ...m, coordinates: [[NaN, 1]] }], {}).ok, false, 'eixo sem coordenadas válidas');
  console.log('✔ Funções puras passaram');
}

// ---- 6. Sinalização automática: faixas de pedestres e retenções em cada braço ----
{
  const { app, host } = makeApp();
  drawStreet(app, at(-60, 0), at(60, 0), { streetName: 'Rua A' });
  drawStreet(app, at(0, -60), at(0, 60), { streetName: 'Rua B' });
  await tick();
  const faixas = net(app, 'faixa');
  const ret = net(app, 'retencao');
  assert.strictEqual(faixas.length, 4, 'uma faixa (um polígono) por braço');
  // área ≈ só as barras: 8 × 0,5 × 4 (a ponte de 1 cm quase não conta)
  for (const f of faixas) {
    const a = FeatureGeometryUtils.calculatePolygonArea(f.coordinates);
    assert.ok(Math.abs(a - 16) < 0.5, `área da zebra (${a.toFixed(2)} m²)`);
  }
  assert.strictEqual(ret.length, 4, 'uma retenção por braço');
  assert.ok(faixas.every(f => f.layerId === 'layer-exp-sinalizacao'), 'faixas na camada de sinalização');
  // pista de 9 m, folga de 0,3 m de cada lado, barras de 0,5 + 0,5: 8 barras centradas
  assert.ok(faixas.every(f => Number(f.properties.barras) === 8), `barras por faixa (${faixas.map(f => f.properties.barras)})`);
  // a faixa começa logo depois da esquina: 4,5 (meia pista) + 6 (raio) ≈ 10,5 m do cruzamento, um pouco antes
  const center = at(0, 0);
  const dist = (p) => Math.hypot((p[0] - center[0]) * pd.lat, (p[1] - center[1]) * pd.lng);
  for (const f of faixas) {
    const near = Math.min(...f.coordinates.map(dist));
    assert.ok(near > 9 && near < 11.5, `faixa a ${near.toFixed(2)} m do nó`);
  }
  // desliga as faixas: só ficam as retenções; desfaz: voltam
  RoadNetworkController.setConfig(app, { crosswalks: false });
  assert.strictEqual(net(app, 'faixa').length, 0);
  assert.strictEqual(net(app, 'retencao').length, 4);
  RoadNetworkController.setConfig(app, { crosswalks: true, stopLines: false });
  assert.strictEqual(net(app, 'faixa').length, 4);
  assert.strictEqual(net(app, 'retencao').length, 0);
  assert.strictEqual(host.repo.size, app.features.length, 'app e componente concordam');
  console.log('✔ Faixas e retenções passaram');
}

// ---- 7. Ciclovia: leito mais largo e faixa vermelha fora das esquinas ----
{
  const { app } = makeApp();
  drawStreet(app, at(-60, 0), at(60, 0), { streetName: 'Rua A', bikeRight: 1.5 });
  drawStreet(app, at(0, -60), at(0, 60), { streetName: 'Rua B' });
  await tick();
  const master = streetMasters(app.features).find(m => readGroup(m)?.params?.bikeRight === 1.5);
  assert.ok(master, 'parâmetro gravado no eixo');
  const bikes = net(app, 'ciclovia');
  assert.strictEqual(bikes.length, 2, 'ciclovia cortada no cruzamento: dois trechos');
  // à direita do sentido do traçado (oeste → leste) = sul; entre 4,5 e 6 m do eixo
  for (const b of bikes) {
    const ys = b.coordinates.map(p => (p[0] - ref[0]) * pd.lat);
    assert.ok(Math.max(...ys) < -4.4 && Math.min(...ys) > -6.1, `ciclovia ao sul (${Math.min(...ys).toFixed(2)}..${Math.max(...ys).toFixed(2)})`);
  }
  // o meio-fio vai além da ciclovia: o leito da Rua A tem 10,5 m (9 + 1,5)
  const pista = net(app, 'pista')[0];
  const ysP = pista.coordinates.map(p => (p[0] - ref[0]) * pd.lat).filter(y => Math.abs(y) < 7);
  assert.ok(Math.min(...ysP) < -5.9, 'leito cobre a ciclovia');
  // a faixa de pedestres atravessa o leito todo (com a ciclovia): 10 barras na Rua A
  const faixasA = net(app, 'faixa').filter(f => Number(f.properties.barras) === 10);
  assert.strictEqual(faixasA.length, 2, 'faixas dos braços da Rua A cruzam a ciclovia');
  assert.ok(bikes.every(b => b.layerId === 'layer-exp-sinalizacao'), 'ciclovia na sinalização (acima da pista)');
  console.log('✔ Ciclovia passou');
}

// ---- 8. Eixo tracejado gerado pela rede: cortado antes da retenção ----
{
  const { app } = makeApp();
  drawStreet(app, at(-60, 0), at(60, 0), { streetName: 'Rua A' });
  drawStreet(app, at(0, -60), at(0, 60), { streetName: 'Rua B', includeCenterline: false });
  await tick();
  const eixos = net(app, 'eixo');
  assert.ok(eixos.length >= 2, 'eixo da Rua A cortado no cruzamento: trechos dos dois lados');
  assert.ok(eixos.every(f => f.type === 'LineString' && f.layerId === 'layer-exp-sinalizacao'), 'linhas na sinalização');
  assert.ok(eixos.every(f => f.id.includes(streetMasters(app.features).find(m => readGroup(m)?.params?.streetName === 'Rua A').id)), 'Rua B sem eixo tracejado fica sem trecho gerado');
  // retenção termina a 4,5 (meio leito da Rua B) + 4 (faixa) + 1 + 0,4 do centro: o eixo não passa disso
  const limite = 4.5 + 4 + 1 + 0.4 - 0.05;
  for (const f of eixos) for (const p of f.coordinates) {
    const x = (p[1] - ref[1]) * pd.lng;
    if (Math.abs(x) < 60 - 0.5) assert.ok(Math.abs(x) >= limite, `eixo avançou além da retenção (x=${x.toFixed(2)})`);
  }
  assert.strictEqual(eixos[0].style.strokeDashMeters, '3, 4', 'tracejado em metros');
  assert.strictEqual(eixos[0].style.strokeWidthMeters, 0.15, 'espessura em metros');
  console.log('✔ Eixo tracejado cortado na retenção passou');
}

// ---- 9. Contínua (proibido ultrapassar) nos 15 m antes da retenção ----
{
  const xs = (f) => f.coordinates.map(p => (p[1] - ref[1]) * pd.lng);
  const ys = (f) => f.coordinates.map(p => (p[0] - ref[0]) * pd.lat);
  const build = (extra) => {
    const { app } = makeApp();
    drawStreet(app, at(-80, 0), at(80, 0), { streetName: 'Rua A', ...extra });
    drawStreet(app, at(0, -80), at(0, 80), { streetName: 'Rua B', includeCenterline: false });
    return app;
  };
  let app = build({});
  await tick();
  // limite = borda externa da retenção da Rua A (a que fica sobre o eixo, |y| < 4,6 m)
  const retA = net(app, 'retencao').filter(f => ys(f).every(y => Math.abs(y) < 4.6));
  assert.strictEqual(retA.length, 2, 'duas retenções na Rua A');
  const limite = Math.min(...retA.map(f => Math.max(...xs(f).map(Math.abs))));
  const cont = net(app, 'eixo').filter(f => f.properties.subtipo === 'linha_continua');
  assert.strictEqual(cont.length, 2, 'uma contínua em cada braço da Rua A');
  for (const f of cont) {
    const x = xs(f).map(Math.abs);
    assert.ok(Math.abs(Math.min(...x) - limite) < 0.2, `contínua começa na retenção (${Math.min(...x).toFixed(2)})`);
    assert.ok(Math.abs(Math.max(...x) - (limite + 15)) < 0.2, `contínua tem 15 m (${Math.max(...x).toFixed(2)})`);
    assert.strictEqual(f.style.strokeDashMeters, '', 'sem vão');
  }
  const dash = net(app, 'eixo').filter(f => f.properties.subtipo === 'linha_eixo_tracejada');
  for (const f of dash) for (const x of xs(f)) {
    if (Math.abs(x) < 79.5) assert.ok(Math.abs(x) >= limite + 15 - 0.2, `tracejado não invade a contínua (x=${x.toFixed(2)})`);
  }
  // dupla: duas linhas paralelas por trecho, separadas pelo vão
  app = build({ noPassDouble: true });
  await tick();
  const dupla = net(app, 'eixo').filter(f => f.properties.subtipo === 'linha_continua_dupla');
  assert.strictEqual(dupla.length, 4, 'dupla: 2 linhas em cada um dos 2 braços');
  assert.ok(dupla.every(f => Math.abs(Math.abs(ys(f)[0]) - 0.15) < 0.02), 'linhas a ±0,15 m do eixo');
  // desligada
  app = build({ noPassLength: 0 });
  await tick();
  assert.strictEqual(net(app, 'eixo').filter(f => /continua/.test(f.properties.subtipo)).length, 0, 'sem contínua com 0 m');
  console.log('✔ Contínua antes da esquina passou');
}

// ---- 10. Inverter sentido: o desenho não muda, só o sentido e os lados ----
{
  const { app } = makeApp();
  drawStreet(app, at(-60, 0), at(60, 0), { streetName: 'Rua A', bikeRight: 1.5 });
  await tick();
  const ysOf = () => net(app, 'ciclovia').flatMap(b => b.coordinates.map(p => (p[0] - ref[0]) * pd.lat));
  const antes = ysOf();
  assert.ok(antes.length && Math.max(...antes) < -4.4, 'ciclovia ao sul antes');
  const m0 = streetMasters(app.features)[0];
  assert.ok(m0.style.directionArrows === true, 'guia mostra setas de sentido');
  const primeiro = m0.coordinates[0].slice();
  assert.ok(UrbanToolController.reverseStreet(app, readGroup(m0).groupId), 'inverteu');
  await tick();
  const m1 = streetMasters(app.features)[0];
  assert.deepStrictEqual(m1.coordinates[m1.coordinates.length - 1], primeiro, 'eixo invertido');
  const p1 = readGroup(m1).params;
  assert.ok(p1.bikeLeft === 1.5 && p1.bikeRight === 0, 'lados trocados');
  const depois = ysOf();
  assert.ok(depois.length && Math.max(...depois) < -4.4, 'ciclovia continua ao sul');
  console.log('✔ Inverter sentido passou');
}

// ---- 11. Agrupamento no painel de camadas e migração automática de ruas antigas ----
{
  const { app } = makeApp();
  drawStreet(app, at(-60, 0), at(60, 0), { streetName: 'Av. Brasil' });
  drawStreet(app, at(0, -60), at(0, 60), { streetName: 'Rua Chile' });
  await tick();
  // Pavimento (1 pista + 4 calçadas) agrupado na camada Sistema Viário
  const pav = [...net(app, 'pista'), ...net(app, 'calcada')];
  assert.ok(pav.length >= 2);
  assert.ok(pav.every(f => f.properties.grupo_tipo === 'rede_viaria' && f.properties.grupo_id), 'pavimento agrupado para o painel');
  assert.strictEqual(pav.filter(f => f.properties.grupo_papel === 'mestre').length, 1, 'um mestre no grupo pavimento');
  assert.strictEqual(net(app, 'pista')[0].properties.grupo_papel, 'mestre', 'pista é o mestre do pavimento');
  // Sinalização (faixas, retenções, eixos) agrupada por categoria
  const faixas = net(app, 'faixa');
  assert.ok(faixas.length >= 2);
  assert.strictEqual(faixas.filter(f => f.properties.grupo_papel === 'mestre').length, 1, 'um mestre para as faixas');
  assert.strictEqual(faixas.filter(f => f.properties.grupo_papel === 'membro').length, faixas.length - 1);

  // Migração de rua antiga (sem directionArrows/labelField, grupo_versao antiga): rebuild atualiza sozinho
  const master = streetMasters(app.features)[0];
  master.properties.grupo_versao = 2;
  master.style = { strokeColor: '#94a3b8', strokeWidth: 1, strokeDashArray: '2, 5', showLabel: false };
  const origEdit = app.mapEngine.editBlock;
  let migratedId = null;
  app.mapEngine.editBlock = (gid, opts) => {
    migratedId = gid;
    master.properties.grupo_versao = 6;
    master.style = { ...master.style, directionArrows: true, showLabel: true, labelField: 'nome_via' };
    return origEdit ? origEdit.call(app.mapEngine, gid, opts) : { ok: true };
  };
  const r = RoadNetworkController.rebuild(app);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(migratedId, readGroup(master).groupId, 'rua antiga migrada automaticamente no rebuild');
  assert.strictEqual(master.style.directionArrows, true);
  assert.strictEqual(master.style.showLabel, true);
  assert.strictEqual(master.style.labelField, 'nome_via');
  console.log('✔ Agrupamento no painel e migração de ruas antigas passaram');
}

// ---- Alinhamento acompanha o meio-fio: passeio com largura constante na curva ----
{
  const { app } = makeApp();
  drawStreet(app, at(-60, 0), at(60, 0), { streetName: 'Rua A' });
  drawStreet(app, at(0, -60), at(0, 60), { streetName: 'Rua B' });
  await tick();
  assert.strictEqual(readNetworkConfig(app.features).lotFollow, true, 'acompanha por padrão');
  RoadNetworkController.setConfig(app, { curbRadius: 12 });
  await tick();
  const cal = RoadNetworkController.corners(app).filter(c => c.papel === 'calcada');
  assert.ok(cal.length === 4 && cal.every(c => Math.abs(c.raio - 9.5) < 0.05), `raio do alinhamento derivado (12 − 2,5): ${cal.map(c => c.raio.toFixed(2))}`);
  RoadNetworkController.setConfig(app, { lotFollow: false, lotRadius: 3.5 });
  await tick();
  assert.ok(RoadNetworkController.corners(app).filter(c => c.papel === 'calcada').every(c => Math.abs(c.raio - 3.5) < 0.05), 'desligado: raio absoluto');
  console.log('✔ Alinhamento acompanha o meio-fio passou');
}

console.log('🎉 Todos os testes da rede viária passaram!');
