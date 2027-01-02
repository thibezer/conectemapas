import assert from 'node:assert/strict';
import {
  formatProjectSummaryForAi,
  sanitizePublicProperties,
  summarizeGeometry
} from '../src/services/AiSummaryFormatter.js';
import { AccessManager } from '../src/services/Storage/AccessManager.js';

// 1. summarizeGeometry
const polySummary = summarizeGeometry([
  [-23.76, -53.32],
  [-23.76, -53.30],
  [-23.78, -53.30],
  [-23.78, -53.32]
]);
assert.equal(polySummary.vertexCount, 4);
assert.deepEqual(polySummary.centroid, [-23.77, -53.31]);
assert.deepEqual(polySummary.bbox, [-23.78, -53.32, -23.76, -53.3]);

const objPtSummary = summarizeGeometry([{ lat: -23.5, lng: -53.1 }]);
assert.equal(objPtSummary.vertexCount, 1);
assert.deepEqual(objPtSummary.centroid, [-23.5, -53.1]);

const emptySummary = summarizeGeometry([]);
assert.equal(emptySummary.vertexCount, 0);
assert.equal(emptySummary.centroid, null);
assert.equal(emptySummary.bbox, null);

// 2. sanitizePublicProperties (nunca vaza chaves internas com "_")
const cleanProps = sanitizePublicProperties({
  area: '10 ha',
  proprietario: 'João',
  _cm: { locked: true, secret: 'x' },
  _internal: 'hide',
  vazio: '',
  nulo: null,
  objeto: { a: 1 }
});
assert.deepEqual(cleanProps, { area: '10 ha', proprietario: 'João' });

// 3. formatProjectSummaryForAi
const text = formatProjectSummaryForAi({
  project: { id: 'proj_1', name: 'Fazenda Teste', center: [-23.76, -53.32], zoom: 14 },
  layers: [
    { id: 'l1', name: 'Lotes', visible: true },
    { id: 'grp', name: 'Grupo', isGroup: true }
  ],
  features: [
    {
      id: 'f1',
      layerId: 'l1',
      name: 'Lote A',
      type: 'polygon',
      coordinates: [[-23.76, -53.32], [-23.76, -53.31], [-23.77, -53.31]],
      properties: { 'Área (ha)': '12.5', _cm: { internal: 1 } }
    },
    {
      id: 'f2',
      layerId: 'l1',
      name: 'Excluído',
      type: 'point',
      is_deleted: true,
      coordinates: [-23.76, -53.32]
    },
    {
      id: 'f3',
      layerId: 'l1',
      name: 'Lote B',
      type: 'polygon',
      coordinates: [[-23.76, -53.32], [-23.76, -53.31], [-23.77, -53.31]]
    }
  ],
  maxFeatures: 1
});

assert.ok(text.includes('PROJETO: Fazenda Teste'));
assert.ok(text.includes('Lotes (visível): 2 feição(ões) [2 Polígono]'));
assert.ok(text.includes('Lote A'));
assert.ok(text.includes('Área (ha): 12.5'));
assert.ok(!text.includes('_cm'));
assert.ok(!text.includes('Excluído'));
assert.ok(text.includes('mais 1 feição(ões) não listadas'));

// 4. AccessManager.buildAiSummaryUrl
const validKey = 'cmk_' + 'a'.repeat(32);
const urlWithKey = AccessManager.buildAiSummaryUrl('proj_1', validKey, 'text');
assert.ok(urlWithKey.includes('action=ai_summary'));
assert.ok(urlWithKey.includes('projectId=proj_1'));
assert.ok(urlWithKey.includes('format=text'));
assert.ok(urlWithKey.includes(`key=${validKey}`));

const urlInvalidKey = AccessManager.buildAiSummaryUrl('proj_1', 'chave-invalida', 'json');
assert.ok(urlInvalidKey.includes('format=json'));
assert.ok(!urlInvalidKey.includes('key='));

console.log('test_ai_summary OK');
