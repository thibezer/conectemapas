import assert from 'node:assert';
import { SpatialAlgorithms } from '../src/services/SpatialAlgorithms.js';
import { Geodesy } from '../src/services/Geodesy.js';

console.log('🧪 Testando SpatialAlgorithms.generateOffset (Offset paralelo)...');

const mDist = (a, b) => {
  const pd = Geodesy.metersPerDegree(a[0]);
  return Math.hypot((b[1] - a[1]) * pd.lng, (b[0] - a[0]) * pd.lat);
};

// Linha indo a leste: esquerda = norte, direita = sul
const linha = { id: 'l1', name: 'Eixo', type: 'LineString', layerId: 'layer-a', coordinates: [[-23.5, -46.6], [-23.5, -46.59]], properties: { x: 1 } };
const esq = SpatialAlgorithms.generateOffset(linha, 10, 'esquerda');
const dir = SpatialAlgorithms.generateOffset(linha, 10, 'direita');
assert(esq && dir, 'offset de linha gerado');
assert(esq.coordinates[0][0] > -23.5, 'esquerda de uma linha para leste fica ao norte');
assert(dir.coordinates[0][0] < -23.5, 'direita fica ao sul');
assert(Math.abs(mDist(linha.coordinates[0], esq.coordinates[0]) - 10) < 0.2, 'distância de 10 m');
assert.strictEqual(esq.type, 'LineString');
assert.strictEqual(esq.layerId, 'layer-a', 'mantém a camada de origem');
assert.strictEqual(esq.properties.x, 1, 'mantém propriedades');
assert.notStrictEqual(esq.id, linha.id, 'id novo');
assert.deepStrictEqual(linha.coordinates, [[-23.5, -46.6], [-23.5, -46.59]], 'original intacta');
assert.strictEqual(SpatialAlgorithms.generateOffset(linha, 10, 'direita', { targetLayerId: 'layer-b' }).layerId, 'layer-b');
console.log('✔ Offset de linha validado.');

// Polígono: esquerda = dentro, direita = fora, nos dois formatos de coordenadas e sentidos
const d = 100 / 111320;
const anel = [[-23.5, -46.6], [-23.5, -46.6 + d], [-23.5 + d, -46.6 + d], [-23.5 + d, -46.6]];
const largura = (c) => Math.max(...c.map(p => p[1])) - Math.min(...c.map(p => p[1]));
for (const [nome, coords, wrap] of [
  ['anel simples', anel, false],
  ['anel em lista', [anel], true],
  ['anel horário', [...anel].reverse(), false]
]) {
  const poly = { id: 'p', name: 'Lote', type: 'Polygon', layerId: 'layer-a', coordinates: coords };
  const dentro = SpatialAlgorithms.generateOffset(poly, 10, 'esquerda');
  const fora = SpatialAlgorithms.generateOffset(poly, 10, 'direita');
  assert(dentro && fora, `${nome}: offset gerado`);
  const ringOf = (f) => (wrap ? f.coordinates[0] : f.coordinates);
  assert(largura(ringOf(dentro)) < largura(anel), `${nome}: esquerda encolhe`);
  assert(largura(ringOf(fora)) > largura(anel), `${nome}: direita expande`);
}
console.log('✔ Offset de polígono validado.');

// Recusas
const poly = { id: 'p', type: 'Polygon', coordinates: anel };
assert.strictEqual(SpatialAlgorithms.generateOffset(poly, 80, 'esquerda'), null, 'recuo maior que a feição');
assert.strictEqual(SpatialAlgorithms.generateOffset(linha, 0, 'direita'), null, 'distância zero');
assert.strictEqual(SpatialAlgorithms.generateOffset(linha, -5, 'direita'), null, 'distância negativa');
assert.strictEqual(SpatialAlgorithms.generateOffset(linha, NaN, 'direita'), null, 'NaN');
assert.strictEqual(SpatialAlgorithms.generateOffset(linha, 10, 'cima'), null, 'lado inválido');
assert.strictEqual(SpatialAlgorithms.generateOffset({ id: 'x', type: 'Point', coordinates: [-23.5, -46.6] }, 10, 'direita'), null, 'ponto');
assert.strictEqual(SpatialAlgorithms.generateOffset({ id: 'c', type: 'Circle', coordinates: [-23.5, -46.6], radius: 50 }, 10, 'direita'), null, 'círculo');
assert.strictEqual(SpatialAlgorithms.generateOffset({ id: 'h', type: 'Polygon', coordinates: [anel, anel] }, 10, 'direita'), null, 'polígono com furo');
assert.strictEqual(SpatialAlgorithms.generateOffset({ id: 'm', type: 'LineString', coordinates: [[[-23.5, -46.6], [-23.5, -46.59]], [[-23.4, -46.6], [-23.4, -46.59]]] }, 10, 'direita'), null, 'multilinha');
assert.strictEqual(SpatialAlgorithms.generateOffset(null, 10, 'direita'), null, 'null');
assert.strictEqual(SpatialAlgorithms.generateOffset({ id: 'v', type: 'LineString', coordinates: [] }, 10, 'direita'), null, 'vazia');
console.log('✔ Recusas e entradas hostis validadas.');

console.log('🎉 test_offset_generation: tudo certo.');
