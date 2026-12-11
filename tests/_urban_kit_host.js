// Ajuda dos testes urbanos: simula o <ui-canvas-cad> com o motor puro do kit e monta um `app` mínimo.
export const noop = () => {};
globalThis.window = {
  addEventListener: noop, removeEventListener: noop, devicePixelRatio: 1,
  screen: { deviceXDPI: 1, logicalXDPI: 1 }, location: { hostname: 'localhost', search: '' },
  requestAnimationFrame: (cb) => setTimeout(cb, 0), cancelAnimationFrame: noop
};
globalThis.document = {
  createElement: () => ({ style: { setProperty: noop }, classList: { add: noop, remove: noop, toggle: noop }, setAttribute: noop, appendChild: noop, addEventListener: noop }),
  documentElement: { style: {} }, body: { appendChild: noop, classList: { contains: () => false } }, addEventListener: noop, removeEventListener: noop,
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
};
globalThis.HTMLElement = class {};
globalThis.customElements = { define: noop, get: () => null };
globalThis.CSSStyleSheet = class { replaceSync() {} };

import assert from 'assert';
import { RegistroBlocos, inserirBloco, mestreComParametros, regerarBloco } from '@thibezer/ui-components-kit/blocos';
import { registerUrbanBlocks } from '../src/services/UrbanBlocks.js';
import { UrbanGenerator } from '../src/services/UrbanGenerator.js';
import { UrbanToolController } from '../src/controllers/UrbanToolController.js';

const { CanvasMapEngine } = await import('../src/services/CanvasMapEngine.js');


// ---- Componente simulado: mesma API do <ui-canvas-cad>, com o motor puro do kit ----
function makeHost(engineRef) {
  const registro = new RegistroBlocos();
  const repo = new Map();
  const emit = (detail) => engineRef.current._handleKitBlock(detail);
  const bloco = (gid) => {
    const all = [...repo.values()].filter(f => f.propriedades?.grupo_id === gid);
    const mestre = all.find(f => f.propriedades.grupo_papel === 'mestre') || null;
    return mestre ? { grupoId: gid, tipo: mestre.propriedades.grupo_tipo, mestre, membros: all.filter(f => f !== mestre) } : null;
  };
  return {
    repo,
    registrarBloco: (d) => registro.registrar(d),
    obterBloco: bloco,
    adicionarFeicao: (camadaId, f) => repo.set(f.id, { ...f, camadaId }),
    removerFeicao: (camadaId, id) => repo.delete(id),
    selecionarFeicoes: noop,
    fecharPopupFeicao: noop,
    inserirBloco(nome, o) {
      const def = registro.obter(nome);
      if (!def) return { ok: false, motivo: 'definicao-ausente' };
      const r = inserirBloco(def, { grupoId: o.grupoId, camadaId: o.camadaId, guia: o.guia, parametros: o.parametros, propriedades: o.propriedades, estilo: o.estilo });
      if (!r.ok) return r;
      for (const f of [r.mestre, ...r.membros]) repo.set(f.id, f);
      emit({ grupoId: o.grupoId, tipo: nome, criadasIds: r.membros.map(f => f.id), removidasIds: [] });
      return { ok: true, grupoId: o.grupoId, criadas: r.membros.length + 1 };
    },
    editarBloco(gid, o) {
      const b = bloco(gid);
      if (!b) return { ok: false, motivo: 'bloco-desconhecido' };
      const def = registro.obter(b.tipo);
      let mestre = o.parametros ? mestreComParametros(def, b.mestre, o.parametros) : b.mestre;
      if (o.guia) mestre = { ...mestre, geometria: o.guia }; // como o componente: a guia nova vira a geometria do mestre
      const r = regerarBloco(def, mestre, b.membros);
      if (!r.ok) return r;
      repo.set(r.mestre.id, r.mestre);
      for (const f of [...r.reconciliacao.criados, ...r.reconciliacao.atualizados]) repo.set(f.id, f);
      for (const x of r.reconciliacao.removidos) repo.delete(x.id);
      emit({ grupoId: gid, tipo: b.tipo, criadasIds: r.reconciliacao.criados.map(f => f.id), removidasIds: r.reconciliacao.removidos.map(x => x.id) });
      return { ok: true, grupoId: gid };
    }
  };
}

export function makeApp() {
  const ref = {};
  const host = makeHost(ref);
  const engine = Object.create(CanvasMapEngine.prototype);
  Object.assign(engine, {
    host, _features: [], _featureMap: new Map(), _layers: [], _layerMap: new Map(), _applied: new Map(),
    onBlockChanged: (change) => UrbanToolController.persistBlock(app, change)
  });
  ref.current = engine;
  const saved = [];
  const app = {
    layers: UrbanGenerator.ensureUrbanLayers([]).layers,
    features: [], _urbanMode: null,
    urbanParams: { getParams: () => app.params, setParam: noop },
    params: { plantType: 'arvore_copa', plantDiameter: 8, crosswalkDepth: 3 },
    headerBar: { syncItems: noop }, saveMetadata: noop, refreshMapAndTable: noop,
    pushHistory: noop, saveFeaturesBulk: (l) => saved.push(...l), removeFeaturesBulk: noop,
    mapEngine: engine, setDrawingTool: noop
  };
  engine._layers = app.layers;
  engine._layerMap = new Map(app.layers.map(l => [l.id, l]));
  // reaproveita o `updateFeature` real do motor, que empurra a feição ao componente (adicionarFeicao)
  assert.ok(registerUrbanBlocks(host).ok, 'definições registradas no kit');
  return { app, host, engine, saved };
}

