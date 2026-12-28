import assert from 'assert';
import './_kit_canvas_dom.js';
import { DxfImporter } from '../src/services/CadFormats/DxfImporter.js';

console.log('--- DXF grande: desempenho, ids únicos e leitor do kit ---');

const N = 30000; // o leitor do app libera o limite padrão do kit
const parts = ['0\nSECTION\n2\nENTITIES\n'];
for (let i = 0; i < N; i++) {
  const x = 500000 + (i % 200) * 30;
  const y = 7400000 + Math.floor(i / 200) * 30;
  parts.push(`0\nLWPOLYLINE\n8\nLotes\n90\n4\n70\n1\n10\n${x}\n20\n${y}\n10\n${x + 20}\n20\n${y}\n10\n${x + 20}\n20\n${y + 20}\n10\n${x}\n20\n${y + 20}\n`);
}
parts.push('0\nENDSEC\n0\nEOF\n');
const dxf = parts.join('');

const t0 = performance.now();
const res = await DxfImporter.parseDxf(dxf, { sourceProjection: 'EPSG:31982' });
const ms = performance.now() - t0;
console.log(`  parseDxf: ${res.features.length} polígonos em ${ms.toFixed(0)}ms`);
assert.strictEqual(res.features.length, N);
assert.ok(ms < 5000, `parse lento demais: ${ms.toFixed(0)}ms`);

const ids = new Set(res.features.map(f => f.id));
assert.strictEqual(ids.size, N, 'ids de feições CAD devem ser únicos');

console.log('✔ DXF grande OK');
