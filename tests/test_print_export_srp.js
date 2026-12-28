/* ==========================================================================
   ConecteMapas - Testes SRP da Exportação de Pranchas
   Cobre: PrintExportConfig, PrintExportPreflight, PrintExportMapPainter,
   PrintExportElementsPainter, PrintExportSession e PrintExportDialog.
   ========================================================================== */

import { test } from 'node:test';
import assert from 'node:assert';
import { PrintExportConfig } from '../src/components/PrintComposer/PrintExportConfig.js';
import { PrintExportPreflight } from '../src/components/PrintComposer/PrintExportPreflight.js';
import { PrintExportMapPainter } from '../src/components/PrintComposer/PrintExportMapPainter.js';
import { PrintExportElementsPainter } from '../src/components/PrintComposer/PrintExportElementsPainter.js';
import { PrintExportSession } from '../src/components/PrintComposer/PrintExportSession.js';
import { PrintExportDialog } from '../src/components/PrintComposer/PrintExportDialog.js';
import { PrintExporter } from '../src/components/PrintComposer/PrintExporter.js';

function createMockCtx() {
  const ops = [];
  const lineWidths = [];
  const ctx = {
    rasterBlocked: false,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    _lineWidth: 1,
    set lineWidth(v) { this._lineWidth = v; lineWidths.push(v); },
    get lineWidth() { return this._lineWidth; },
    save() { ops.push(['save']); },
    restore() { ops.push(['restore']); },
    beginPath() { ops.push(['beginPath']); },
    rect(...a) { ops.push(['rect', ...a]); },
    clip() { ops.push(['clip']); },
    fillRect(...a) { ops.push(['fillRect', ...a]); },
    strokeRect(...a) { ops.push(['strokeRect', ...a]); },
    moveTo(...a) { ops.push(['moveTo', ...a]); },
    lineTo(...a) { ops.push(['lineTo', ...a]); },
    stroke() { ops.push(['stroke']); },
    translate() {},
    rotate() {},
    scale() {},
    drawImage() {}
  };
  return { ctx, ops, lineWidths };
}

test('PrintExportConfig - normaliza opções, sanitiza nomes e detecta teto GPU 8192px', () => {
  // Normalização segura
  const norm = PrintExportConfig.normalize({
    format: 'jpeg',
    scope: 'all', // força current para formatos raster
    dpi: 999,
    jpegQuality: 2,
    sheetIds: ['s1', 's1', '', 's2']
  }, { exportDpi: 150 });
  assert.strictEqual(norm.format, 'jpeg');
  assert.strictEqual(norm.scope, 'current');
  assert.strictEqual(norm.dpi, 150);
  assert.strictEqual(norm.jpegQuality, 1);
  assert.deepStrictEqual(norm.sheetIds, ['s1', 's2']);

  // Sanitização de nomes (remove acentos e caracteres inválidos)
  assert.strictEqual(PrintExportConfig.sanitizeBaseName('Área São João / Lote 1?'), 'Area_Sao_Joao_Lote_1');
  assert.strictEqual(PrintExportConfig.sanitizeBaseName('***', 'fallback'), 'fallback');

  // Nomes padrão
  assert.strictEqual(
    PrintExportConfig.defaultFileName({ projectName: 'Fazenda Boa Vista', paperSize: { id: 'A3_L' }, format: 'pdf', scope: 'current' }),
    'fazenda_boa_vista_A3_L.pdf'
  );
  assert.strictEqual(
    PrintExportConfig.defaultFileName({ projectName: 'Fazenda', format: 'pdf', scope: 'all', sheetCount: 4 }),
    'fazenda_caderno_4_pranchas.pdf'
  );
  assert.strictEqual(
    PrintExportConfig.defaultFileName({ projectName: 'Fazenda', format: 'png', dpi: 300 }),
    'fazenda_prancha_300dpi.png'
  );
  assert.strictEqual(
    PrintExportConfig.defaultFileName({ projectName: 'Fazenda', format: 'jpeg', dpi: 150 }),
    'fazenda_prancha_150dpi.jpg'
  );

  // Finalização de extensão sem duplicar
  assert.strictEqual(PrintExportConfig.finalizeFileName('meu_mapa.pdf', 'jpeg', 'x.jpg'), 'meu_mapa.jpg');
  assert.strictEqual(PrintExportConfig.finalizeFileName('relatorio:final?.png', 'png', 'x.png'), 'relatoriofinal.png');

  // Métricas raster: A4 a 300 DPI cabe sem redução; A0 a 300 DPI sofre downscale para 8192 px
  const a4 = PrintExportConfig.computeRasterMetrics({ width: 297, height: 210 }, 300);
  assert.strictEqual(a4.downscaled, false);
  assert.strictEqual(a4.effectiveDpi, 300);
  assert.strictEqual(a4.widthPx, 3508);

  const a0 = PrintExportConfig.computeRasterMetrics({ width: 1189, height: 841 }, 300);
  assert.strictEqual(a0.downscaled, true);
  assert.ok(a0.widthPx <= 8192 && a0.heightPx <= 8192);
  assert.ok(a0.effectiveDpi < 300 && a0.effectiveDpi > 150);
});

test('PrintExportPreflight - detecta pendências reais e não acusa falso positivo em prancha limpa', () => {
  const cleanComposer = {
    paperSize: { id: 'A4_L', width: 297, height: 210, marginL: 25, marginO: 7 },
    showAbntMargins: true,
    items: [
      { id: 'm1', type: 'map', name: 'Mapa Principal', x: 30, y: 12, width: 150, height: 150, basemap: 'satelite', visible: true }
    ],
    features: [],
    layers: [],
    tempViews: new Map(),
    revealHidden: new Set()
  };
  assert.strictEqual(PrintExportPreflight.audit(cleanComposer, { format: 'pdf' }).warnings.length, 0);

  const manyVerts = Array.from({ length: 60 }, (_, i) => [
    -23.76 + Math.sin(i / 9.5) * 0.01,
    -53.31 + Math.cos(i / 9.5) * 0.01
  ]);
  const issueComposer = {
    paperSize: { id: 'A0_L', width: 1189, height: 841, marginL: 25, marginO: 10 },
    showAbntMargins: true,
    items: [
      { id: 'm1', type: 'map', name: 'Mapa Google', x: 30, y: 20, width: 300, height: 300, basemap: 'google_satelite', visible: true },
      { id: 'img1', type: 'image', name: 'Logo Externo', x: 10, y: 20, width: 40, height: 20, imageUrl: 'https://exemplo.invalid/logo.png', visible: true },
      { id: 'out1', type: 'label', name: 'Fora', x: 1180, y: 20, width: 40, height: 10, visible: true },
      { id: 't1', type: 'table_vertices', name: 'Tabela', x: 30, y: 40, width: 80, height: 40, visible: true }
    ],
    features: [{ id: 'f1', type: 'polygon', name: 'Lote', coordinates: manyVerts }],
    layers: [],
    tempViews: new Map([['m1', { mode: 'isolate' }]]),
    revealHidden: new Set()
  };

  const res = PrintExportPreflight.audit(issueComposer, { format: 'png', dpi: 300 });
  const codes = new Set(res.warnings.map((w) => w.code));
  assert.ok(codes.has('raster_downscaled'));
  assert.ok(codes.has('basemap_cors'));
  assert.ok(codes.has('remote_image_cors'));
  assert.ok(codes.has('item_outside_margins'));
  assert.ok(codes.has('item_out_of_bounds'));
  assert.ok(codes.has('vertices_truncated'));
  assert.ok(codes.has('temp_view_active'));
});

test('PrintExportMapPainter - espessura ABNT invariante ao DPI, 4 cantos e try/finally na rotação', async () => {
  const composer = {
    paperSize: { id: 'A4_L', width: 297, height: 210, marginL: 25, marginO: 7 },
    showAbntMargins: true,
    items: [],
    leafletMaps: new Map()
  };

  const sf150 = 150 / 25.4;
  const sf300 = 300 / 25.4;
  const r150 = createMockCtx();
  const r300 = createMockCtx();
  PrintExportMapPainter.drawAbntMarginsFrame(r150.ctx, composer, sf150);
  PrintExportMapPainter.drawAbntMarginsFrame(r300.ctx, composer, sf300);

  // Espessura física em mm deve ser igual em 150 e 300 DPI
  const mm150 = r150.lineWidths[0] / sf150;
  const mm300 = r300.lineWidths[0] / sf300;
  assert.ok(Math.abs(mm150 - mm300) < 0.005, `espessura física divergiu: ${mm150} vs ${mm300}`);
  // 4 cantos × 2 traços (horizontal + vertical) = 8 moveTo
  const moves = r300.ops.filter((o) => o[0] === 'moveTo').length;
  assert.strictEqual(moves, 8, 'Deve desenhar marcas de canto nos 4 cantos');

  // Restauração garantida de domEl.style.transform mesmo quando querySelectorAll lança erro
  const prevDoc = globalThis.document;
  const fakeDom = {
    offsetWidth: 200,
    offsetHeight: 200,
    parentElement: { clientWidth: 200, clientHeight: 200 },
    style: { transform: 'rotate(25deg)' },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
    querySelectorAll: () => { throw new Error('falha simulada'); }
  };
  globalThis.document = { getElementById: (id) => (id === 'leaf-map-m1' ? fakeDom : null) };
  try {
    composer.leafletMaps.set('m1', { getBounds: () => ({ getNorth: () => 1, getSouth: () => 0, getWest: () => 0, getEast: () => 1 }) });
    const mapCtx = createMockCtx();
    await assert.rejects(() =>
      PrintExportMapPainter.drawMapItem(
        mapCtx.ctx,
        { id: 'm1', type: 'map', basemap: 'satelite', rotation: 25 },
        0, 0, 200, 200,
        composer,
        sf300,
        true
      )
    );
    assert.strictEqual(fakeDom.style.transform, 'rotate(25deg)', 'transform deve ser restaurado mesmo em erro');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('PrintExportElementsPainter - drawImageItem resolve por timeout sem travar', async () => {
  const prevImage = globalThis.Image;
  globalThis.Image = class HangingImage {
    constructor() {
      this.onload = null;
      this.onerror = null;
    }
    set src(_) { /* nunca dispara onload/onerror */ }
  };
  try {
    const { ctx } = createMockCtx();
    const res = await PrintExportElementsPainter.drawImageItem(
      ctx,
      { imageUrl: 'https://servidor-travado.invalid/img.png' },
      0, 0, 100, 50,
      3.78,
      { timeoutMs: 25 }
    );
    assert.strictEqual(res.timedOut, true);
    assert.strictEqual(res.usedFallback, true);
    assert.strictEqual(ctx.rasterBlocked, true);
  } finally {
    globalThis.Image = prevImage;
  }
});

test('PrintExportSession - trava, espera em prancha única, snapshot completo e cancelamento', async () => {
  const makeFakePdf = (log) => () => ({
    addPage: (size, orient) => log.pages.push({ size, orient }),
    save: (name) => log.saved.push(name)
  });

  // 1. Prancha única chama waitForMapsReady
  let waitedSingle = 0;
  const pdfLog1 = { pages: [], saved: [] };
  const singleComposer = {
    projectName: 'Single Test',
    paperSize: { id: 'A4_L', name: 'A4', width: 297, height: 210 },
    items: [{ id: 'm1', type: 'map' }],
    waitForMapsReady: async () => { waitedSingle++; },
    exporting: false
  };
  const rSingle = await PrintExportSession.run(singleComposer, { format: 'pdf', scope: 'current', dpi: 150 }, {
    silentToast: true,
    createPdf: makeFakePdf(pdfLog1),
    renderPdfPage: async () => ({ usedFallback: false })
  });
  assert.strictEqual(rSingle.ok, true);
  assert.strictEqual(waitedSingle, 1, 'Prancha única deve aguardar waitForMapsReady');
  assert.strictEqual(pdfLog1.saved.length, 1);

  // 2. Caderno multipáginas preserva manualGuides, selectedItemIds e selecionadas
  const sheetA = { id: 'a', name: 'A', paperSize: { id: 'A4_L', width: 297, height: 210 }, showAbntMargins: true, items: [{ id: 'ia', type: 'label', text: 'A' }], manualGuides: { x: [50], y: [40] } };
  const sheetB = { id: 'b', name: 'B', paperSize: { id: 'A3_L', width: 420, height: 297 }, showAbntMargins: false, items: [{ id: 'ib', type: 'label', text: 'B' }], manualGuides: { x: [], y: [] } };
  const sheetC = { id: 'c', name: 'C', paperSize: { id: 'A4_P', width: 210, height: 297 }, showAbntMargins: true, items: [{ id: 'ic', type: 'label', text: 'C' }], manualGuides: { x: [10], y: [] } };
  const mounted = [];
  const multiComposer = {
    projectName: 'Multi Test',
    paperSize: sheetA.paperSize,
    showAbntMargins: true,
    items: [{ id: 'ia', type: 'label', text: 'Original' }],
    manualGuides: { x: [25, 100], y: [55] },
    selectedItemIds: new Set(['ia', 'ib']),
    selectedItemId: 'ia',
    exporting: false,
    sheetsManager: {
      sheets: [sheetA, sheetB, sheetC],
      activeSheetId: 'a',
      saveCurrentStateFromComposer() {}
    },
    selectItem(id) { this.selectedItemId = id; this.selectedItemIds = id ? new Set([id]) : new Set(); },
    selectItems(ids) { this.selectedItemIds = new Set(ids); this.selectedItemId = ids[0] || null; },
    async mountSheetForExport(sh) {
      mounted.push(sh.id);
      this.paperSize = sh.paperSize;
      this.showAbntMargins = sh.showAbntMargins;
      this.items = [...sh.items];
      this.manualGuides = { x: [999], y: [999] };
    },
    updatePaperSheetDOM() {},
    renderAllItems() {},
    updatePropertiesPanel() {},
    canvasEngine: { renderManualGuides() {} }
  };

  const pdfLog2 = { pages: [], saved: [] };
  const rSelected = await PrintExportSession.run(multiComposer, { format: 'pdf', scope: 'selected', sheetIds: ['a', 'c'] }, {
    silentToast: true,
    createPdf: makeFakePdf(pdfLog2),
    renderPdfPage: async () => ({ usedFallback: false })
  });
  assert.strictEqual(rSelected.ok, true);
  assert.deepStrictEqual(mounted, ['a', 'c'], 'Deve montar apenas as pranchas selecionadas');
  assert.deepStrictEqual(multiComposer.manualGuides, { x: [25, 100], y: [55] }, 'Deve restaurar manualGuides');
  assert.deepStrictEqual([...multiComposer.selectedItemIds], ['ia', 'ib'], 'Deve restaurar seleção múltipla');
  assert.strictEqual(multiComposer.items[0].text, 'Original', 'Deve restaurar items');

  // 3. Concorrência bloqueada (reentrância)
  let releaseFirst;
  const gate = new Promise((res) => { releaseFirst = res; });
  const pFirst = PrintExportSession.run(singleComposer, { format: 'pdf', scope: 'current' }, {
    silentToast: true,
    createPdf: makeFakePdf({ pages: [], saved: [] }),
    renderPdfPage: async () => { await gate; return { usedFallback: false }; }
  });
  const rConcurrent = await PrintExportSession.run(singleComposer, { format: 'pdf', scope: 'current' }, {
    silentToast: true,
    createPdf: makeFakePdf({ pages: [], saved: [] }),
    renderPdfPage: async () => ({ usedFallback: false })
  });
  assert.strictEqual(rConcurrent.busy, true, 'Segunda exportação simultânea deve ser recusada');
  releaseFirst();
  await pFirst;
  assert.strictEqual(PrintExportSession.isBusy(), false);

  // 4. Cancelamento via AbortController não baixa arquivo e restaura estado
  const ac = new AbortController();
  const pdfLogCancel = { pages: [], saved: [] };
  const rCancel = await PrintExportSession.run(multiComposer, { format: 'pdf', scope: 'all' }, {
    silentToast: true,
    signal: ac.signal,
    createPdf: makeFakePdf(pdfLogCancel),
    renderPdfPage: async () => { ac.abort(); return { usedFallback: false }; }
  });
  assert.strictEqual(rCancel.cancelled, true);
  assert.strictEqual(pdfLogCancel.saved.length, 0, 'Exportação cancelada não deve salvar arquivo');
  assert.deepStrictEqual(multiComposer.manualGuides, { x: [25, 100], y: [55] });
  assert.deepStrictEqual([...multiComposer.selectedItemIds], ['ia', 'ib']);

  // 5. Fachada PrintExporter continua funcionando
  assert.strictEqual(typeof PrintExporter.exportToPDF, 'function');
  assert.strictEqual(typeof PrintExporter.exportToPNG, 'function');
  assert.strictEqual(typeof PrintExporter.exportToJPEG, 'function');
  assert.strictEqual(typeof PrintExporter.exportAllSheetsToPDF, 'function');
});

test('PrintExportDialog - renderHTML puro no Node e escape HTML', () => {
  const composer = {
    projectName: 'Projeto Demo',
    paperSize: { id: 'A4_L', name: 'A4 Paisagem', width: 297, height: 210, marginL: 25, marginO: 7 },
    showAbntMargins: true,
    items: [
      { id: 'm1', type: 'map', name: '<script>alert(1)</script>', x: 30, y: 12, width: 100, height: 100, basemap: 'google_satelite', visible: true }
    ],
    sheetsManager: {
      activeSheetId: 's1',
      sheets: [
        { id: 's1', name: '<b>Planta</b>', paperSize: { id: 'A4_L', width: 297, height: 210 }, items: [] },
        { id: 's2', name: 'Corte A-A', paperSize: { id: 'A3_L', width: 420, height: 297 }, items: [] }
      ]
    }
  };

  const html = PrintExportDialog.renderHTML(composer, {
    format: 'pdf',
    scope: 'selected',
    dpi: 300,
    sheetIds: ['s1'],
    fileName: 'saida_final'
  });

  assert.ok(html.includes('PDF vetorial'));
  assert.ok(html.includes('JPEG leve'));
  assert.ok(html.includes('ui-botao-primario inline'));
  assert.ok(html.includes('Ir ao item'), 'Aviso acionável deve incluir botão Ir ao item');
  assert.ok(!html.includes('<script>alert(1)</script>'), 'Nome de item deve ser escapado');
  assert.ok(!html.includes('<b>Planta</b>'), 'Nome de prancha deve ser escapado');
  assert.ok(html.includes('&lt;b&gt;Planta&lt;/b&gt;'));
});
