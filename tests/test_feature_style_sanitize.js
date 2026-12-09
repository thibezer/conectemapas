import assert from 'assert';
import { FeatureStyle } from '../src/services/FeatureStyle.js';

// Valores inválidos viram padrão (nada de NaN chegando ao kit ou à prancha)
const bad = FeatureStyle.base({ type: 'Polygon', style: { strokeWidth: 'abc', fillOpacity: 'x', markerSize: NaN, fontSize: 'q' } }, { strokeWidth: 4 });
assert.strictEqual(bad.stroke.width, 4, 'espessura inválida cai na da camada');
assert.strictEqual(bad.fill.opacity, 0.35);
assert.strictEqual(bad.marker.size, 24);
assert.strictEqual(bad.text.size, undefined);

// Limites
const lim = FeatureStyle.base({ type: 'Polygon', style: { strokeWidth: 999, fillOpacity: 7 } });
assert.strictEqual(lim.stroke.width, 50);
assert.strictEqual(lim.fill.opacity, 1);
assert.strictEqual(FeatureStyle.base({ type: 'Polygon', style: { strokeWidth: 0 } }).stroke.width, 0, '0 é válido');

// Traço padrão: linha usa a cor; polígono sem preenchimento também; polígono com preenchimento, branco
assert.strictEqual(FeatureStyle.base({ type: 'LineString', color: '#ff0000' }).stroke.color, '#ff0000');
assert.strictEqual(FeatureStyle.base({ type: 'Polygon', color: '#00ff00', style: { fillColor: 'none' } }).stroke.color, '#00ff00');
assert.strictEqual(FeatureStyle.base({ type: 'Polygon', color: '#00ff00', style: { fillColor: '#123456' } }).stroke.color, '#ffffff');
console.log('ok');
