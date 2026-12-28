/**
 * ConecteMapas - Testes SRP do Gerador de Atlas
 * Valida PrintAtlasConfig, PrintAtlasCoverage, PrintAtlasFraming,
 * PrintAtlasExpressions, PrintAtlasExporter, PrintAtlasPanel,
 * PrintAtlasEngine e integração de destaque em PrintViewResolver.
 */

import { test } from 'node:test';
import assert from 'node:assert';
import { PrintAtlasConfig, STANDARD_SCALES } from '../src/components/PrintComposer/PrintAtlasConfig.js';
import { PrintAtlasCoverage } from '../src/components/PrintComposer/PrintAtlasCoverage.js';
import { PrintAtlasFraming } from '../src/components/PrintComposer/PrintAtlasFraming.js';
import { PrintAtlasExpressions, EXPRESSION_CATALOG } from '../src/components/PrintComposer/PrintAtlasExpressions.js';
import { PrintAtlasExporter } from '../src/components/PrintComposer/PrintAtlasExporter.js';
import { PrintAtlasEngine } from '../src/components/PrintComposer/PrintAtlasEngine.js';
import { PrintAtlasPanel } from '../src/components/PrintComposer/PrintAtlasPanel.js';
import { PrintAtlasBar } from '../src/components/PrintComposer/PrintAtlasBar.js';
import { PrintViewResolver } from '../src/components/PrintComposer/PrintViewResolver.js';
import { PrintExporter } from '../src/components/PrintComposer/PrintExporter.js';

test('PrintAtlasConfig - preserva marginPct 0 e saneia enums/limites', () => {
  const zero = PrintAtlasConfig.normalize({ marginPct: 0, fixedScale: 2500, scaleMode: 'fixed' });
  assert.strictEqual(zero.marginPct, 0, 'marginPct === 0 deve ser preservado');
  assert.strictEqual(zero.fixedScale, 2500);
  assert.strictEqual(zero.scaleMode, 'fixed');

  const invalid = PrintAtlasConfig.normalize({
    marginPct: 500,
    fixedScale: 1,
    scaleMode: 'desconhecido',
    highlightMode: 'xyz',
    sortDir: 'up'
  });
  assert.strictEqual(invalid.marginPct, 100);
  assert.strictEqual(invalid.fixedScale, 50);
  assert.strictEqual(invalid.scaleMode, 'auto');
  assert.strictEqual(invalid.highlightMode, 'none');
  assert.strictEqual(invalid.sortDir, 'asc');

  const emptyStr = PrintAtlasConfig.normalize({ marginPct: '' });
  assert.strictEqual(emptyStr.marginPct, 15);
});

test('PrintAtlasCoverage - filtra apagadas/ocultas, busca sem acento e ordena naturalmente', () => {
  const features = [
    { id: '1', layerId: 'l1', type: 'Polygon', name: 'Lote 10', coordinates: [[[-15, -47], [-15, -47.001], [-15.001, -47.001], [-15.001, -47]]] },
    { id: '2', layerId: 'l1', type: 'Polygon', name: 'Lote 2', coordinates: [[[-15, -47], [-15, -47.005], [-15.005, -47.005], [-15.005, -47]]] },
    { id: '3', layerId: 'l1', type: 'Polygon', name: 'Lote 3', visible: false, properties: { proprietario: 'José Área' } },
    { id: '4', layerId: 'l1', type: 'Polygon', name: 'Lote 4', is_deleted: true },
    { id: '5', layerId: 'l1', type: 'Polygon', name: 'Lote 5', _deleted: true },
    { id: '6', layerId: 'l1', type: 'Polygon', name: 'Lote 6', deleted_at: '2026-01-01' },
    { id: '7', layerId: 'l2', type: 'LineString', name: 'Rua 1' }
  ];

  // Exclui apagadas e ocultas por padrão + ordenação natural (Lote 2 antes de Lote 10)
  const natural = PrintAtlasCoverage.selectFeatures(features, { layerId: 'l1', sortField: 'name', sortDir: 'asc' });
  assert.deepStrictEqual(natural.map(f => f.name), ['Lote 2', 'Lote 10']);

  // Com ocultas + filtro sem acento em atributo
  const filtered = PrintAtlasCoverage.selectFeatures(features, {
    layerId: 'l1',
    includeHidden: true,
    filterText: 'jose area'
  });
  assert.deepStrictEqual(filtered.map(f => f.name), ['Lote 3']);

  // Área decrescente: Lote 2 é maior que Lote 10
  const byArea = PrintAtlasCoverage.selectFeatures(features, { layerId: 'l1', sortField: 'area_desc' });
  assert.deepStrictEqual(byArea.map(f => f.name), ['Lote 2', 'Lote 10']);

  // defaultLayerId prioriza camada com polígonos
  const layers = [{ id: 'l2', name: 'Linhas' }, { id: 'l1', name: 'Lotes' }];
  assert.strictEqual(PrintAtlasCoverage.defaultLayerId(layers, features), 'l1');

  // Campos públicos para ordenação ignoram chaves privadas '_'
  const extra = [{ id: 'x', layerId: 'l1', properties: { _cm: 1, quadra: 'A', setor: '1' } }];
  assert.deepStrictEqual(PrintAtlasCoverage.availableSortFields(extra, 'l1'), ['quadra', 'setor']);
});

test('PrintAtlasFraming - bounds de círculo/ponto, margem 0%, rotação, escala arredondada e snapshot', () => {
  // Círculo com raio
  const cBounds = PrintAtlasFraming.computeFeatureBounds({ type: 'Circle', coordinates: [-15.8, -47.9], radius: 100 });
  assert.ok(cBounds && cBounds.maxLat > -15.8 && cBounds.minLat < -15.8);
  assert.ok(cBounds.maxLng > -47.9 && cBounds.minLng < -47.9);

  // Margem 0% exata em polígono
  const polyBounds = { minLat: -15.8, maxLat: -15.79, minLng: -47.9, maxLng: -47.89 };
  const exact = PrintAtlasFraming.expandBounds(polyBounds, 0, 0);
  assert.deepStrictEqual(exact, [[-15.8, -47.9], [-15.79, -47.89]]);

  // Rotação 45° expande o envelope além da margem 0%
  const rotated = PrintAtlasFraming.expandBounds(polyBounds, 0, 45);
  assert.ok(rotated[0][0] < -15.8 && rotated[1][0] > -15.79);

  // Ponto único gera envelope válido (não colapsado)
  const ptExpanded = PrintAtlasFraming.expandBounds({ minLat: -15.8, maxLat: -15.8, minLng: -47.9, maxLng: -47.9 }, 15, 0);
  assert.ok(ptExpanded[1][0] > ptExpanded[0][0] && ptExpanded[1][1] > ptExpanded[0][1]);

  // Escala técnica arredondada para cima
  assert.strictEqual(PrintAtlasFraming.roundUpToStandardScale(1002, STANDARD_SCALES), 1000);
  assert.strictEqual(PrintAtlasFraming.roundUpToStandardScale(1350, STANDARD_SCALES), 1500);
  assert.strictEqual(PrintAtlasFraming.roundUpToStandardScale(1800000, STANDARD_SCALES), 1800000);

  // Snapshot inclui mapas e barras de escala; applySavedStatesToClone protege gravação
  const items = [
    { id: 'm1', type: 'map', view: { center: [-15, -47], zoom: 12 }, scale: 5000 },
    { id: 'sb1', type: 'scale_bar', scale: 5000 }
  ];
  const saved = PrintAtlasFraming.captureMapStates(items);
  items[0].view = { center: [-20, -40], zoom: 18 };
  items[0].scale = 500;
  items[1].scale = 500;

  const clean = PrintAtlasFraming.applySavedStatesToClone(items, saved);
  assert.deepStrictEqual(clean[0].view, { center: [-15, -47], zoom: 12 });
  assert.strictEqual(clean[0].scale, 5000);
  assert.strictEqual(clean[1].scale, 5000);
});

test('PrintAtlasExpressions - catálogo, paginação, camada e sanitização de arquivo', () => {
  assert.ok(EXPRESSION_CATALOG.length >= 10);
  const feat = {
    id: 'f1',
    type: 'LineString',
    name: 'Estrada A',
    coordinates: [[-15.79, -47.88], [-15.80, -47.88]],
    properties: { _secret: 'nope', tipo: 'Vicinal' }
  };
  const out = PrintAtlasExpressions.evaluate(
    '[% atlas.pages %] | [% feature.layer %] | [% feature.name %] | [% extensao %] | [% _secret %] | [% tipo %]',
    { feature: feat, index: 1, total: 12, projectName: 'Proj', sheetName: 'P1', mapScale: 2500, layerName: 'Vias' }
  );
  assert.ok(out.startsWith('02/12 | Vias | Estrada A | '));
  assert.ok(out.includes('[% _secret %]'));
  assert.ok(out.endsWith('Vicinal'));

  assert.strictEqual(PrintAtlasExpressions.sanitizeFileName('Lote 01 / São José?'), 'Lote_01_Sao_Jose');
});

test('PrintViewResolver - atlasHighlight (dim_others, highlight_active, isolate_active)', () => {
  const layers = [
    { id: 'l_cov', name: 'Lotes', color: '#00aa00' },
    { id: 'l_ctx', name: 'Contexto', color: '#0000ff' }
  ];
  const fActive = { id: 'a', layerId: 'l_cov', type: 'Polygon', coordinates: [[[-15, -47], [-15, -47.01], [-15.01, -47.01]]] };
  const fOther = { id: 'b', layerId: 'l_cov', type: 'Polygon', coordinates: [[[-15, -47], [-15, -47.01], [-15.01, -47.01]]] };
  const fCtx = { id: 'c', layerId: 'l_ctx', type: 'Polygon', coordinates: [[[-15, -47], [-15, -47.01], [-15.01, -47.01]]] };
  const view = PrintViewResolver.effectiveView({ id: 'm1', type: 'map' }, { filters: [] });
  const baseCtx = PrintViewResolver.prepare(view, { features: [fActive, fOther, fCtx], layers, library: { filters: [] } });

  // isolate_active: oculta outra feição da cobertura, preserva contexto
  const isoCtx = { ...baseCtx, atlasHighlight: { featureId: 'a', layerId: 'l_cov', mode: 'isolate_active' } };
  assert.ok(PrintViewResolver.resolve(fActive, isoCtx));
  assert.strictEqual(PrintViewResolver.resolve(fOther, isoCtx), null);
  assert.ok(PrintViewResolver.resolve(fCtx, isoCtx));

  // highlight_active: destaca ativa em vermelho, suaviza outra feição em meio-tom
  const hlCtx = { ...baseCtx, atlasHighlight: { featureId: 'a', layerId: 'l_cov', mode: 'highlight_active' } };
  const gActive = PrintViewResolver.resolve(fActive, hlCtx);
  const gOther = PrintViewResolver.resolve(fOther, hlCtx);
  const gCtx = PrintViewResolver.resolve(fCtx, hlCtx);
  assert.strictEqual(gActive.stroke.color, '#ef4444');
  assert.strictEqual(gOther.halftone, true);
  assert.ok(gOther.opacity <= 0.45);
  assert.strictEqual(gCtx.halftone, false);
});

test('PrintAtlasEngine - sincroniza barra de escala e inset map e protege save', () => {
  let insetUpdated = 0;
  let vectorsRedrawn = 0;
  const mockMap = {
    fitBounds: () => {},
    setView: () => {},
    getCenter: () => ({ lat: -15.795, lng: -47.875 }),
    getZoom: () => 16
  };
  const mapItem = { id: 'm1', type: 'map', view: { center: [-10, -40], zoom: 10 }, scale: 50000 };
  const scaleBar = { id: 'sb1', type: 'scale_bar', scale: 50000 };
  const composer = {
    projectName: 'Teste Sync',
    layers: [{ id: 'l1', name: 'Lotes' }],
    features: [{ id: 'f1', layerId: 'l1', type: 'Polygon', name: 'Lote 1', coordinates: [[[-15.79, -47.88], [-15.79, -47.87], [-15.80, -47.87]]] }],
    items: [mapItem, scaleBar],
    leafletMaps: new Map([['m1', mockMap]]),
    updateInsetMapExtent: () => { insetUpdated++; },
    redrawMapVectors: () => { vectorsRedrawn++; }
  };

  const engine = new PrintAtlasEngine(composer);
  engine.setLayerId('l1');
  engine.setEnabled(true);

  assert.strictEqual(scaleBar.scale, mapItem.scale);
  assert.ok(insetUpdated >= 1);
  assert.ok(vectorsRedrawn >= 1);

  // Salvar enquanto Atlas está ligado mantém o enquadramento original
  const clean = engine.getCleanItemsForSave(composer.items);
  assert.deepStrictEqual(clean[0].view, { center: [-10, -40], zoom: 10 });
  assert.strictEqual(clean[1].scale, 50000);

  engine.setEnabled(false);
  assert.deepStrictEqual(mapItem.view, { center: [-10, -40], zoom: 10 });
  assert.strictEqual(scaleBar.scale, 50000);
});

test('PrintAtlasExporter - exporta com Atlas desligado, propaga fallback e aceita cancelamento', async () => {
  const origRender = PrintExporter.renderSheetToPdfPage;
  let savedName = null;
  let pagesAdded = 0;
  const fakePdf = () => ({
    setProperties: () => {},
    addPage: () => { pagesAdded++; },
    save: (name) => { savedName = name; }
  });

  const seenActive = [];
  const progressEvents = [];
  const mapItem = { id: 'm1', type: 'map', view: { center: [-10, -40], zoom: 10 }, scale: 50000 };
  const mockMap = {
    fitBounds: () => {},
    setView: () => {},
    getCenter: () => ({ lat: -15.795, lng: -47.875 }),
    getZoom: () => 16
  };
  const composer = {
    projectName: 'Caderno Teste',
    paperSize: { id: 'A4_L', name: 'A4', width: 297, height: 210 },
    layers: [{ id: 'l1', name: 'Lotes' }],
    features: [
      { id: 'f1', layerId: 'l1', type: 'Polygon', name: 'Lote 1', coordinates: [[[-15.79, -47.88], [-15.79, -47.87], [-15.80, -47.87]]] },
      { id: 'f2', layerId: 'l1', type: 'Polygon', name: 'Lote 2', coordinates: [[[-15.81, -47.88], [-15.81, -47.87], [-15.82, -47.87]]] }
    ],
    items: [mapItem],
    leafletMaps: new Map([['m1', mockMap]])
  };
  const engine = new PrintAtlasEngine(composer);
  engine.setLayerId('l1');
  assert.strictEqual(engine.enabled, false);

  try {
    PrintExporter.renderSheetToPdfPage = async (_pdf, comp) => {
      seenActive.push(engine.getCurrentFeature()?.name);
      assert.strictEqual(comp.exporting, true);
      return { usedFallback: seenActive.length === 2 };
    };

    const res = await PrintAtlasExporter.exportPDF(engine, {
      dpi: 150,
      onProgress: (p) => progressEvents.push(p.current),
      createPdf: fakePdf
    });
    assert.strictEqual(res.exported, 2);
    assert.strictEqual(pagesAdded, 1, 'Deve adicionar 1 página extra para a 2ª feição');
    assert.strictEqual(res.cancelled, false);
    assert.strictEqual(res.usedFallback, true);
    assert.deepStrictEqual(seenActive, ['Lote 1', 'Lote 2']);
    assert.deepStrictEqual(progressEvents, [1, 2]);
    assert.ok(savedName && savedName.includes('caderno_teste'));
    assert.deepStrictEqual(mapItem.view, { center: [-10, -40], zoom: 10 }, 'Estado original restaurado');

    // Cancelamento não baixa arquivo e restaura estado
    savedName = null;
    const ac = new AbortController();
    PrintExporter.renderSheetToPdfPage = async () => {
      ac.abort();
      return { usedFallback: false };
    };
    const cancelledRes = await PrintAtlasExporter.exportPDF(engine, { dpi: 150, signal: ac.signal, createPdf: fakePdf });
    assert.strictEqual(cancelledRes.cancelled, true);
    assert.strictEqual(cancelledRes.exported, 1);
    assert.strictEqual(savedName, null, 'Não deve salvar PDF cancelado');
    assert.deepStrictEqual(mapItem.view, { center: [-10, -40], zoom: 10 });
  } finally {
    PrintExporter.renderSheetToPdfPage = origRender;
  }
});

test('PrintAtlasPanel e PrintAtlasBar - categorias condicionais e renderização sem DOM', () => {
  const composer = {
    readOnly: false,
    layers: [{ id: 'l1', name: 'Lotes' }],
    features: [{ id: 'f1', layerId: 'l1', type: 'Polygon', name: 'Lote 1', properties: { quadra: 'Q1' } }],
    items: [{ id: 'm1', type: 'map', name: 'Mapa Principal' }, { id: 'm2', type: 'map', name: 'Detalhe' }],
    atlas: {
      enabled: true,
      currentIndex: 0,
      isExporting: false,
      config: PrintAtlasConfig.normalize({ layerId: 'l1', scaleMode: 'fixed', fixedScale: 2000 }),
      getCoverageFeatures: () => [{ id: 'f1', name: 'Lote 1' }],
      getCurrentFeature: () => ({ id: 'f1', name: 'Lote 1' })
    }
  };

  const cats = PrintAtlasPanel.buildCategories(composer);
  const framing = cats.find(c => c.id === 'atlas_framing');
  assert.ok(framing.propriedades.some(p => p.id === 'atlas_fixed_scale'));
  assert.ok(!framing.propriedades.some(p => p.id === 'atlas_margin'));

  const barHtml = PrintAtlasBar.render(composer);
  assert.ok(barHtml.includes('data-atlas-pick'), 'Barra deve conter seletor direto de feição');
  assert.ok(barHtml.includes('id="btn-cancel-atlas-export"'), 'Barra deve conter botão de cancelar');
});
