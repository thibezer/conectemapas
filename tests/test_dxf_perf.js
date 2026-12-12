import assert from 'assert';
import { DwgDxfParser } from '../src/services/CadFormats/DwgDxfParser.js';

console.log('--- DXF grande: desempenho, ids únicos e parser em fatias ---');

const N = 30000;
const parts = ['0\nSECTION\n2\nENTITIES\n'];
for (let i = 0; i < N; i++) {
  const x = 500000 + (i % 200) * 30;
  const y = 7400000 + Math.floor(i / 200) * 30;
  parts.push(`0\nLWPOLYLINE\n8\nLotes\n90\n4\n70\n1\n10\n${x}\n20\n${y}\n10\n${x + 20}\n20\n${y}\n10\n${x + 20}\n20\n${y + 20}\n10\n${x}\n20\n${y + 20}\n`);
}
parts.push('0\nENDSEC\n0\nEOF\n');
const dxf = parts.join('');

const t0 = performance.now();
const sync = DwgDxfParser.parseDxf(dxf, { sourceProjection: 'EPSG:31982' });
const ms = performance.now() - t0;
console.log(`  parseDxf: ${sync.features.length} polígonos em ${ms.toFixed(0)}ms`);
assert.strictEqual(sync.features.length, N);
// proj4 recriado a cada vértice levava ~100 µs/ponto (30 mil polígonos > 10 s)
assert.ok(ms < 5000, `parse lento demais: ${ms.toFixed(0)}ms`);

const ids = new Set(sync.features.map(f => f.id));
assert.strictEqual(ids.size, N, 'ids de feições CAD devem ser únicos');

const asyncRes = await DwgDxfParser.parseDxfAsync(dxf, { sourceProjection: 'EPSG:31982' });
assert.strictEqual(asyncRes.features.length, N);
assert.deepStrictEqual(asyncRes.features[123].coordinates, sync.features[123].coordinates);

console.log('✔ DXF grande OK');
