/* ==========================================================================
   ConecteMapas - Teste do PrintCloudSync (sem rede)
   Cobre: carga inicial (nuvem vence, migração das pranchas locais, excluídas na nuvem),
   trava (edição exclusiva e modo só visualização), envio da prancha ativa, aplicação
   das mudanças remotas e conflito (a versão local vira uma cópia).
   ========================================================================== */

import assert from 'assert';
import { PrintCloudSync } from '../src/components/PrintComposer/PrintCloudSync.js';
import { PrintCloudStore } from '../src/services/Storage/PrintCloudStore.js';

console.log('--- Teste do PrintCloudSync ---');

const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; }
};

function makeComposer(localSheets, activeId) {
  const sm = {
    sheets: localSheets,
    activeSheetId: activeId,
    getCurrentSheet() { return this.sheets.find(s => s.id === this.activeSheetId) || this.sheets[0]; },
    updateSheetNumbersInTitleBlocks() {},
    saveToStorage() {},
    renderSheetsSelectorDOM() {}
  };
  const calls = [];
  return {
    projectId: 'p1',
    sheetsManager: sm,
    library: { filters: [], viewTemplates: [] },
    readOnly: false,
    calls,
    setReadOnly(flag, holder = null, opts = {}) { this.readOnly = flag; calls.push(['readOnly', flag, holder, !!opts.free]); },
    loadActiveSheetIntoComposer() { calls.push(['load', sm.activeSheetId]); },
    setLibrary(lib) { this.library = lib; calls.push(['library']); }
  };
}

function fakeStore(overrides = {}) {
  const log = [];
  let rev = 10;
  return {
    log,
    async changes() { return { rev: 5, sheets: [], locks: [], library: null }; },
    async lock(id) { log.push(['lock', id]); return { ok: true }; },
    async release(id) { log.push(['release', id]); return {}; },
    async saveSheet(sheet, order, baseRev) { log.push(['save', sheet.id, order, baseRev]); return { ok: true, rev: ++rev }; },
    async deleteSheet(id) { log.push(['delete', id]); return { ok: true }; },
    async saveLibrary() { log.push(['library']); return { ok: true, rev: ++rev }; },
    ...overrides
  };
}

const sheet = (id, name = id) => ({ id, name, items: [{ id: 'm', type: 'map' }] });

// 1. Migração: nuvem vazia, pranchas locais sobem (a ativa fica travada, as outras são soltas)
{
  const composer = makeComposer([sheet('a'), sheet('b')], 'a');
  const st = fakeStore();
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  await sync.start();
  sync.stop({ keepalive: false });
  assert.deepStrictEqual(st.log.filter(l => l[0] === 'save').map(l => l[1]), ['a', 'b'], 'Migração envia todas as pranchas locais');
  assert.ok(st.log.some(l => l[0] === 'release' && l[1] === 'b'), 'Prancha não aberta é solta depois de subir');
  assert.ok(st.log.some(l => l[0] === 'lock' && l[1] === 'a'), 'Prancha aberta fica travada');
  assert.deepStrictEqual(composer.calls.find(c => c[0] === 'readOnly'), ['readOnly', false, null, false]);
  console.log('✔ Migração');
}

// 2. Nuvem vence; prancha criada só aqui sobe; prancha que já esteve na nuvem e sumiu é descartada
{
  store['cm_print_cloud_known_p1'] = JSON.stringify(['old']);
  const composer = makeComposer([sheet('a', 'local A'), sheet('old'), sheet('novaLocal')], 'a');
  const st = fakeStore({
    async changes() {
      return { rev: 7, sheets: [{ id: 'a', order: 0, rev: 3, sheet: sheet('a', 'nuvem A') }, { id: 'c', order: 1, rev: 4, sheet: sheet('c') }], locks: [], library: { rev: 6, data: { filters: [{ id: 'f' }], viewTemplates: [] } } };
    }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  await sync.start();
  sync.stop({ keepalive: false });
  const sm = composer.sheetsManager;
  assert.deepStrictEqual(sm.sheets.map(s => s.id), ['a', 'c', 'novaLocal'], 'Ordem da nuvem + criadas só aqui; a excluída na nuvem some');
  assert.strictEqual(sm.sheets[0].name, 'nuvem A', 'Versão da nuvem vence');
  assert.deepStrictEqual(st.log.filter(l => l[0] === 'save').map(l => l[1]), ['novaLocal'], 'Só a prancha nova sobe');
  assert.strictEqual(composer.library.filters[0].id, 'f', 'Biblioteca da nuvem adotada');
  console.log('✔ Carga inicial');
}

// 3. Trava de outro operador: só visualização; envio bloqueado
{
  const composer = makeComposer([sheet('a')], 'a');
  const st = fakeStore({
    async changes() { return { rev: 2, sheets: [{ id: 'a', order: 0, rev: 2, sheet: sheet('a') }], locks: [], library: null }; },
    async lock() { return { ok: false, holder: 'Bruno' }; }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  await sync.start();
  assert.strictEqual(composer.readOnly, true);
  assert.deepStrictEqual(composer.calls.filter(c => c[0] === 'readOnly').pop(), ['readOnly', true, 'Bruno', false]);
  composer.sheetsManager.sheets[0].name = 'mudança local';
  assert.strictEqual(sync.pushNow(), null, 'Só visualizando não envia');

  // Remoto: Bruno edita (a prancha aberta é atualizada) e depois solta (aparece "Editar")
  sync.applyRemote({ rev: 3, sheets: [{ id: 'a', order: 0, rev: 3, clientId: 'bruno', sheet: sheet('a', 'do Bruno') }], locks: [{ sheetId: 'a', clientId: 'bruno', userName: 'Bruno' }] });
  assert.strictEqual(composer.sheetsManager.sheets[0].name, 'do Bruno', 'Quem visualiza recebe a edição');
  assert.ok(composer.calls.some(c => c[0] === 'load'), 'Prancha aberta é recarregada');
  sync.applyRemote({ rev: 4, sheets: [], locks: [] });
  assert.deepStrictEqual(composer.calls.filter(c => c[0] === 'readOnly').pop(), ['readOnly', true, null, true], 'Trava liberada: oferece Editar');
  sync.stop({ keepalive: false });
  console.log('✔ Só visualização');
}

// 4. Editando: envio com baseRev, eco ignorado, prancha minha não é sobrescrita
{
  const composer = makeComposer([sheet('a'), sheet('b')], 'a');
  const st = fakeStore({
    async changes() { return { rev: 2, sheets: [{ id: 'a', order: 0, rev: 2, sheet: sheet('a') }, { id: 'b', order: 1, rev: 1, sheet: sheet('b') }], locks: [], library: null }; }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  await sync.start();
  assert.strictEqual(sync.pushNow(), null, 'Sem mudança, nada sobe');
  composer.sheetsManager.sheets[0].name = 'editada';
  await sync.pushNow();
  const save = st.log.filter(l => l[0] === 'save').pop();
  assert.deepStrictEqual([save[1], save[3]], ['a', 2], 'Envia a ativa com a rev conhecida');
  sync.applyRemote({ rev: 20, sheets: [
    { id: 'a', order: 0, rev: 19, clientId: 'outro', sheet: sheet('a', 'sobrescrita?') },
    { id: 'b', order: 1, rev: 20, clientId: 'outro', sheet: sheet('b', 'B nova') }
  ], locks: [] });
  assert.strictEqual(composer.sheetsManager.sheets[0].name, 'editada', 'Prancha que eu edito (trava minha) não é sobrescrita');
  assert.strictEqual(composer.sheetsManager.sheets[1].name, 'B nova', 'Outras pranchas são atualizadas');
  sync.applyRemote({ rev: 21, sheets: [{ id: 'a', deleted: true, rev: 21, clientId: 'outro' }], locks: [] });
  assert.deepStrictEqual(composer.sheetsManager.sheets.map(s => s.id), ['b'], 'Exclusão remota remove a prancha');
  assert.strictEqual(composer.sheetsManager.activeSheetId, 'b', 'Abre outra prancha quando a aberta é excluída');
  sync.stop({ keepalive: false });
  console.log('✔ Envio e mudanças remotas');
}

// 5. Conflito: versão do servidor fica; a minha vira cópia
{
  const composer = makeComposer([sheet('a', 'minha')], 'a');
  const sync = new PrintCloudSync(composer, fakeStore(), { clientId: 'me' });
  sync.active = true;
  sync.resolveConflict(composer.sheetsManager.sheets[0], { rev: 9, sheet: sheet('a', 'do servidor') });
  const names = composer.sheetsManager.sheets.map(s => s.name);
  assert.deepStrictEqual(names, ['do servidor', 'minha (sua versão)']);
  assert.notStrictEqual(composer.sheetsManager.sheets[1].id, 'a', 'Cópia com id novo');
  console.log('✔ Conflito');
}

// 6. Sem nuvem configurada: nada acontece
{
  const composer = makeComposer([sheet('a')], 'a');
  const sync = new PrintCloudSync(composer, null);
  await sync.start();
  sync.onLocalChange();
  assert.strictEqual(composer.calls.length, 0, 'Sem store, o compositor não é tocado');
  console.log('✔ Sem nuvem');
}

// 7. Troca de prancha (onActiveSheetChanged): envia alterações da prancha anterior e libera a trava só após enviar
{
  const composer = makeComposer([sheet('a', 'A original'), sheet('b', 'B original')], 'a');
  const st = fakeStore({
    async changes() {
      return {
        rev: 2,
        sheets: [
          { id: 'a', order: 0, rev: 1, sheet: sheet('a', 'A original') },
          { id: 'b', order: 1, rev: 2, sheet: sheet('b', 'B original') }
        ],
        locks: [],
        library: null
      };
    }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  await sync.start();

  // Edita a prancha 'a' e imediatamente troca para 'b' (activeSheetId já mudou para 'b' antes de onActiveSheetChanged('a'))
  composer.sheetsManager.sheets[0].name = 'A editada antes de trocar';
  composer.sheetsManager.activeSheetId = 'b';
  await sync.onActiveSheetChanged('a');

  const saves = st.log.filter(l => l[0] === 'save');
  assert.strictEqual(saves.length, 1, 'Deve enviar a prancha anterior que tinha alterações pendentes');
  assert.strictEqual(saves[0][1], 'a', 'Deve salvar a prancha anterior (a), não a nova (b)');

  const saveIdx = st.log.findIndex(l => l[0] === 'save' && l[1] === 'a');
  const releaseIdx = st.log.findIndex(l => l[0] === 'release' && l[1] === 'a');
  assert.ok(saveIdx !== -1 && releaseIdx > saveIdx, 'Deve liberar a trava de "a" somente após salvar');
  assert.strictEqual(sync.lock.sheetId, 'b', 'Deve ter adquirido a trava da nova prancha ativa (b)');
  sync.stop({ keepalive: false });
  console.log('✔ Troca de prancha envia alterações da prancha anterior');
}

// 8. Exclusão de prancha travada por outro operador na nuvem retorna false
{
  const composer = makeComposer([sheet('a', 'Prancha A'), sheet('b', 'Prancha B')], 'a');
  const st = fakeStore({
    async deleteSheet(id) {
      st.log.push(['delete', id]);
      return { ok: false, locked: 'Carlos' };
    }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  await sync.start();
  const allowed = await sync.onSheetDeleted('b');
  assert.strictEqual(allowed, false, 'onSheetDeleted deve retornar false quando a prancha está travada na nuvem');
  sync.stop({ keepalive: false });
  console.log('✔ Exclusão recusada na nuvem quando prancha está travada por outro operador');
}

// 9. PrintCloudStore.saveSheet repassa keepalive ao fetch
{
  let capturedOpts = null;
  const cloudStore = new PrintCloudStore({
    projectId: 'p1',
    clientId: 'me',
    baseUrl: 'http://test.invalid/api.php',
    headers: (extra) => extra || {},
    fetchImpl: async (_url, opts) => {
      capturedOpts = opts;
      return { ok: true, status: 200, json: async () => ({ ok: true, rev: 11 }) };
    }
  });
  await cloudStore.saveSheet(sheet('a'), 0, 10, { keepalive: true });
  assert.strictEqual(capturedOpts.keepalive, true, 'saveSheet deve repassar keepalive=true para _post');
  await cloudStore.saveSheet(sheet('a'), 0, 10);
  assert.strictEqual(capturedOpts.keepalive, false, 'saveSheet sem opção deve usar keepalive=false');
  console.log('✔ PrintCloudStore.saveSheet repassa keepalive');
}

// 10. Fila serializada (_enqueuePush): dois pushNow simultâneos não enviam com o mesmo baseRev
{
  const composer = makeComposer([sheet('a', 'v0')], 'a');
  let inFlight = 0;
  let maxInFlight = 0;
  const savedRevs = [];
  let revCounter = 5;
  const st = fakeStore({
    async changes() { return { rev: 5, sheets: [{ id: 'a', order: 0, rev: 5, sheet: sheet('a', 'v0') }], locks: [], library: null }; },
    async saveSheet(sh, _order, baseRev) {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      savedRevs.push(baseRev);
      await new Promise(r => setTimeout(r, 20));
      inFlight--;
      return { ok: true, rev: ++revCounter };
    }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  await sync.start();

  composer.sheetsManager.sheets[0].name = 'v1';
  const p1 = sync.pushNow();
  composer.sheetsManager.sheets[0].name = 'v2';
  const p2 = sync.pushNow();
  await Promise.all([p1, p2]);

  assert.strictEqual(maxInFlight, 1, 'Nunca deve haver dois saveSheet simultâneos');
  assert.deepStrictEqual(savedRevs, [5, 6], 'Segundo envio deve usar o rev atualizado pelo primeiro');
  sync.stop({ keepalive: false });
  console.log('✔ Fila serializada evita saveSheet simultâneo');
}

// 11. stop({ keepalive: true }) com _pushTimer pendente envia com keepalive e só libera a trava no finally
{
  const composer = makeComposer([sheet('a', 'original')], 'a');
  let resolveSave;
  const savePromise = new Promise(r => { resolveSave = r; });
  const events = [];
  const st = fakeStore({
    async changes() { return { rev: 2, sheets: [{ id: 'a', order: 0, rev: 2, sheet: sheet('a', 'original') }], locks: [], library: null }; },
    async saveSheet(sh, _order, _baseRev, opts) {
      events.push(['save', sh.id, Boolean(opts?.keepalive)]);
      await savePromise;
      return { ok: true, rev: 3 };
    },
    async release(id, opts) {
      events.push(['release', id, Boolean(opts?.keepalive)]);
      return {};
    }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  await sync.start();

  composer.sheetsManager.sheets[0].name = 'alterada';
  sync.onLocalChange(); // agenda _pushTimer
  sync.stop({ keepalive: true });
  await Promise.resolve();

  // Antes de saveSheet resolver, release ainda não pode ter sido chamado
  assert.deepStrictEqual(events, [['save', 'a', true]], 'stop deve enviar com keepalive e aguardar antes de liberar a trava');
  resolveSave();
  await new Promise(r => setTimeout(r, 10));
  assert.deepStrictEqual(events, [['save', 'a', true], ['release', 'a', true]], 'release deve rodar no finally após saveSheet com keepalive');
  console.log('✔ stop com _pushTimer pendente envia com keepalive antes de release');
}

// 12. start()/adoptInitial(): não adquire trava após stop() e não ressuscita pranchas conhecidas quando nuvem está vazia
{
  delete store['cm_print_cloud_known_p1'];
  store['cm_print_cloud_known_p1'] = JSON.stringify(['excluida']);
  const composer = makeComposer([sheet('excluida'), sheet('novaLocal')], 'novaLocal');
  const st = fakeStore({
    async changes() { return { rev: 5, sheets: [], locks: [], library: null }; }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  await sync.start();
  assert.deepStrictEqual(st.log.filter(l => l[0] === 'save').map(l => l[1]), ['novaLocal'], 'Com nuvem vazia, não ressuscita prancha já conhecida');
  sync.stop({ keepalive: false });

  // stop() durante adoptInitial não adquire trava órfã
  delete store['cm_print_cloud_known_p1'];
  const composer2 = makeComposer([sheet('a'), sheet('b')], 'a');
  const st2 = fakeStore({
    async saveSheet(sh) {
      st2.log.push(['save', sh.id]);
      sync2.stop({ keepalive: false }); // simula fechar modal no meio da migração
      return { ok: true, rev: 1 };
    }
  });
  const sync2 = new PrintCloudSync(composer2, st2, { clientId: 'me' });
  await sync2.start();
  assert.strictEqual(st2.log.filter(l => l[0] === 'lock').length, 0, 'Não deve adquirir trava após stop()');
  assert.deepStrictEqual(st2.log.filter(l => l[0] === 'save').map(l => l[1]), ['a'], 'Loop de pushSheet deve parar ao dar stop()');
  console.log('✔ start/adoptInitial respeita stop() e não ressuscita excluídas');
}

// 13. resolveConflict com idx === -1 (prancha removida por poll concorrente)
{
  const composer = makeComposer([sheet('outra')], 'outra');
  const sync = new PrintCloudSync(composer, fakeStore(), { clientId: 'me' });
  sync.active = true;
  sync.resolveConflict(sheet('removida', 'minha'), { rev: 9, sheet: sheet('removida', 'do servidor') });
  assert.strictEqual(composer.sheetsManager.sheets[-1], undefined, 'Não deve atribuir sm.sheets[-1]');
  assert.deepStrictEqual(composer.sheetsManager.sheets.map(s => s.name), ['outra', 'do servidor', 'minha (sua versão)']);
  console.log('✔ resolveConflict trata idx === -1 com segurança');
}

// 14. applyRemote: adiciona nova prancha a knownIds e detecta roubo de trava em data.locks
{
  store['cm_print_cloud_known_p1'] = JSON.stringify(['a']);
  const composer = makeComposer([sheet('a', 'original')], 'a');
  const st = fakeStore({
    async changes() { return { rev: 2, sheets: [{ id: 'a', order: 0, rev: 2, sheet: sheet('a', 'original') }], locks: [], library: null }; }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  await sync.start();
  assert.strictEqual(sync.lock.mine, true);

  sync.applyRemote({
    rev: 10,
    sheets: [
      { id: 'a', order: 0, rev: 9, clientId: 'bruno', sheet: sheet('a', 'editada por Bruno') },
      { id: 'nova', order: 1, rev: 10, clientId: 'bruno', sheet: sheet('nova', 'Nova') }
    ],
    locks: [{ sheetId: 'a', clientId: 'bruno', userName: 'Bruno' }]
  });

  assert.strictEqual(sync.lock.mine, false, 'Trava deve mudar para mine=false quando outro clientId segura a ativa');
  assert.strictEqual(sync.lock.holder, 'Bruno');
  assert.strictEqual(composer.readOnly, true);
  assert.strictEqual(composer.sheetsManager.sheets[0].name, 'editada por Bruno', 'Edição remota da ativa não deve ser pulada');
  assert.ok(sync.knownIds().has('nova'), 'Prancha nova recebida em applyRemote deve ser adicionada a knownIds');
  sync.stop({ keepalive: false });
  console.log('✔ applyRemote atualiza knownIds e detecta trava de outro operador');
}

// 15. onActiveSheetChanged aborta pushNow se activeSheetId mudar durante await acquireActive()
{
  const composer = makeComposer([sheet('a'), sheet('b'), sheet('c')], 'b');
  const st = fakeStore({
    async lock(id) {
      st.log.push(['lock', id]);
      if (id === 'b') {
        composer.sheetsManager.activeSheetId = 'c'; // usuário trocou de novo no meio do await
      }
      return { ok: true };
    }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  sync.active = true;
  sync.pushed.set('a', JSON.stringify(composer.sheetsManager.sheets[0]));
  await sync.onActiveSheetChanged('a');
  assert.strictEqual(st.log.filter(l => l[0] === 'save').length, 0, 'Não deve chamar pushNow se activeSheetId mudou durante acquireActive');
  console.log('✔ onActiveSheetChanged aborta pushNow quando activeSheetId muda durante await');
}

// 16. onSheetDeleted com erro HTTP (res.ok === false) não remove de knownIds
{
  store['cm_print_cloud_known_p1'] = JSON.stringify(['a', 'b']);
  const composer = makeComposer([sheet('a'), sheet('b')], 'a');
  const st = fakeStore({
    async deleteSheet() { return { ok: false }; }
  });
  const sync = new PrintCloudSync(composer, st, { clientId: 'me' });
  const allowed = await sync.onSheetDeleted('b');
  assert.strictEqual(allowed, false, 'Erro HTTP deve retornar false');
  assert.ok(sync.knownIds().has('b'), 'Erro HTTP não deve remover a prancha de knownIds');
  console.log('✔ onSheetDeleted preserva knownIds em erro HTTP');
}

console.log('\n🎉 TESTES DO PRINTCLOUDSYNC PASSARAM!');
