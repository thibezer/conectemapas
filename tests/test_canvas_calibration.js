// Testes da Calibração Espacial Unificada (kit >= 3.0.1) no CanvasMapEngine.
import assert from 'assert';

const noop = () => {};
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear()
};

globalThis.window = {
  addEventListener: noop, removeEventListener: noop, devicePixelRatio: 1,
  screen: { deviceXDPI: 1, logicalXDPI: 1 }, location: { hostname: 'localhost', search: '' },
  requestAnimationFrame: (cb) => setTimeout(cb, 0), cancelAnimationFrame: noop
};
globalThis.document = {
  createElement: () => ({
    tagName: 'DIV', style: {}, classList: { add: noop, remove: noop, toggle: noop },
    setAttribute: noop, getAttribute: () => null, hasAttribute: () => false, removeAttribute: noop,
    appendChild: noop, addEventListener: noop, removeEventListener: noop, replaceWith: noop
  }),
  documentElement: { style: {}, getAttribute: () => null },
  body: {}, addEventListener: noop, removeEventListener: noop,
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
};
globalThis.HTMLElement = class {};
globalThis.customElements = { define: noop, get: () => null };
globalThis.CSSStyleSheet = class { replaceSync() {} };

const { CanvasMapEngine } = await import('../src/services/CanvasMapEngine.js');

const DEFAULT_CAL = {
  datum: 'SIRGAS2000',
  fusoUtm: 'auto',
  altitudeReferenciaM: 0,
  convencaoAngulo: 'matematico',
  formatoHud: 'utm-geo',
  casasUtm: 2,
  casasGeo: 6,
  toleranciaSnapPx: 10,
  toleranciaHitPx: 8,
  gradeUtmPassoM: null
};

function createEngineWithMockHost() {
  let state = { ...DEFAULT_CAL };
  const mockHost = {
    definirCalibracaoEspacial: (parcial) => {
      state = { ...state, ...parcial };
      return { ...state };
    },
    obterCalibracaoEspacial: () => ({ ...state }),
    resetarCalibracaoEspacial: () => {
      state = { ...DEFAULT_CAL };
      return { ...state };
    },
    get fusoUtmEfetivo() { return state.fusoUtm; }
  };

  const engine = Object.create(CanvasMapEngine.prototype);
  engine.host = mockHost;
  engine.spatialCalibration = null;
  engine.onCalibrationChange = noop;
  return { engine, mockHost };
}

console.log('🧪 Iniciando testes de Calibração Espacial do Canvas...');

// 1. Leitura inicial e fuso automático
{
  globalThis.localStorage.clear();
  const { engine } = createEngineWithMockHost();
  const cal = engine.getSpatialCalibration();
  assert.strictEqual(cal.datum, 'SIRGAS2000');
  assert.strictEqual(engine.getEffectiveUtmZone(), 'auto');
  console.log('  ✔ 1. Valores padrão e fuso automático validados');
}

// 2. Atualização parcial, persistência e callback
{
  globalThis.localStorage.clear();
  const { engine } = createEngineWithMockHost();
  let notified = null;
  engine.onCalibrationChange = (c) => { notified = c; };

  const updated = engine.setSpatialCalibration({
    datum: 'SAD69-classico',
    fusoUtm: 23,
    altitudeReferenciaM: 760,
    convencaoAngulo: 'azimute'
  });

  assert.strictEqual(updated.datum, 'SAD69-classico');
  assert.strictEqual(updated.fusoUtm, 23);
  assert.strictEqual(updated.altitudeReferenciaM, 760);
  assert.strictEqual(updated.convencaoAngulo, 'azimute');
  assert.strictEqual(engine.getEffectiveUtmZone(), 23);
  assert.strictEqual(notified?.datum, 'SAD69-classico');

  const saved = JSON.parse(globalThis.localStorage.getItem('cm_canvas_calibracao'));
  assert.strictEqual(saved.fusoUtm, 23);
  assert.strictEqual(saved.altitudeReferenciaM, 760);
  console.log('  ✔ 2. Atualização, persistência e callback validados');
}

// 3. Reset limpa localStorage e restaura padrão no host
{
  const { engine } = createEngineWithMockHost();
  engine.setSpatialCalibration({ datum: 'SAD69', fusoUtm: 22 });
  assert.ok(globalThis.localStorage.getItem('cm_canvas_calibracao'));

  const reset = engine.resetSpatialCalibration();
  assert.strictEqual(reset.datum, 'SIRGAS2000');
  assert.strictEqual(reset.fusoUtm, 'auto');
  assert.strictEqual(engine.getEffectiveUtmZone(), 'auto');
  assert.strictEqual(globalThis.localStorage.getItem('cm_canvas_calibracao'), null);
  console.log('  ✔ 3. Reset de calibração validado');
}

console.log('🎉 Todos os testes de Calibração Espacial passaram!');
