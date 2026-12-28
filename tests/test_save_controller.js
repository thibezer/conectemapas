/* ==========================================================================
   Testes do SaveController (salvamento manual unificado)
   ========================================================================== */

import assert from 'assert';
import { SaveController } from '../src/controllers/SaveController.js';

function makeApp(overrides = {}) {
  const calls = { saveState: 0, syncChip: 0, busy: [] };
  const app = {
    projectId: 'proj_teste',
    projectName: 'Projeto Teste',
    currentBasemap: 'google_satelite_puro',
    layers: [{ id: 'l1', name: 'Camada 1' }],
    features: [{ id: 'f1' }, { id: 'f2' }],
    _projectClosed: false,
    _cloudProjectMissing: false,
    mapEngine: {
      map: {
        getCenter: () => ({ lat: -23.5, lng: -53.3 }),
        getZoom: () => 15
      }
    },
    headerBar: {
      setSaveBusy: (b) => calls.busy.push(b)
    },
    saveState: () => { calls.saveState++; },
    _updateSyncChip: () => { calls.syncChip++; },
    ...overrides
  };
  return { app, calls };
}

function makeToast() {
  const notes = [];
  return {
    notes,
    notificar: (n) => notes.push(n)
  };
}

function makeProgress() {
  let doneCalls = 0;
  return {
    get doneCalls() { return doneCalls; },
    fn: () => ({ done: () => { doneCalls++; } })
  };
}

async function run() {
  // 1. Projeto fechado não salva nada
  {
    const { app, calls } = makeApp({ _projectClosed: true });
    const toast = makeToast();
    const res = await SaveController.save(app, { toast, cloudEnabled: true });
    assert.strictEqual(res.skipped, true);
    assert.strictEqual(calls.saveState, 0);
    assert.strictEqual(toast.notes.length, 0);
  }

  // 2. Modo local sem nuvem salva localmente sem erro falso
  {
    const { app, calls } = makeApp();
    const toast = makeToast();
    const res = await SaveController.save(app, { toast, cloudEnabled: false });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.localOnly, true);
    assert.strictEqual(calls.saveState, 1);
    assert.strictEqual(calls.syncChip, 1);
    assert.deepStrictEqual(calls.busy, [true, false]);
    assert.strictEqual(toast.notes[0].tipo, 'sucesso');
    assert.match(toast.notes[0].mensagem, /modo local/i);
  }

  // 3. Projeto novo (rev 0) chama saveProjectToCloud direto, sem flushPendingOfflineDeltas duplicado
  {
    const { app, calls } = makeApp();
    const toast = makeToast();
    const prog = makeProgress();
    let flushCalled = 0;
    let commitCalled = 0;
    let fullSaveCalled = 0;
    const storage = {
      getSyncCursor: () => ({ rev: 0, id: '' }),
      commitDeltas: async () => { commitCalled++; },
      flushPendingOfflineDeltas: async () => { flushCalled++; },
      saveProjectToCloud: async () => { fullSaveCalled++; return { success: true }; }
    };
    const res = await SaveController.save(app, { storage, toast, notifyProgress: prog.fn, cloudEnabled: true });
    assert.strictEqual(res.success, true);
    assert.strictEqual(fullSaveCalled, 1);
    assert.strictEqual(flushCalled, 0);
    assert.strictEqual(commitCalled, 0);
    assert.strictEqual(prog.doneCalls, 1);
    assert.deepStrictEqual(calls.busy, [true, false]);
    assert.strictEqual(toast.notes[0].tipo, 'sucesso');
  }

  // 4. Projeto existente envia deltas + metadados e respeita erro real
  {
    const { app } = makeApp();
    const toast = makeToast();
    const prog = makeProgress();
    let order = [];
    const storage = {
      getSyncCursor: () => ({ rev: 5, id: 'f1' }),
      commitDeltas: async () => { order.push('commit'); },
      flushPendingOfflineDeltas: async () => { order.push('flush'); },
      syncMetadataToCloud: async () => { order.push('meta'); return false; },
      waitForCloudPushIdle: async () => { order.push('idle'); },
      getCloudStatus: () => ({ error: 'Falha de autenticação' }),
      hasPendingOfflineDeltas: () => false
    };
    const res = await SaveController.save(app, { storage, toast, notifyProgress: prog.fn, cloudEnabled: true, isOnline: true });
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'Falha de autenticação');
    assert.deepStrictEqual(order, ['commit', 'flush', 'meta', 'idle']);
    assert.strictEqual(toast.notes[0].tipo, 'alerta');
    assert.match(toast.notes[0].mensagem, /Falha de autenticação/);
  }

  // 5. Offline relata "Sem conexão com a internet"
  {
    const { app } = makeApp();
    const toast = makeToast();
    const prog = makeProgress();
    const storage = {
      getSyncCursor: () => ({ rev: 0, id: '' }),
      saveProjectToCloud: async () => ({ success: false, error: 'Failed to fetch' })
    };
    const res = await SaveController.save(app, { storage, toast, notifyProgress: prog.fn, cloudEnabled: true, isOnline: false });
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'Sem conexão com a internet');
    assert.match(toast.notes[0].mensagem, /Sem conexão com a internet/);
  }

  // 6. Trava contra clique duplo / execuções simultâneas
  {
    const { app, calls } = makeApp();
    const toast = makeToast();
    const prog = makeProgress();
    let release;
    const storage = {
      getSyncCursor: () => ({ rev: 0, id: '' }),
      saveProjectToCloud: () => new Promise((r) => { release = () => r({ success: true }); })
    };
    const p1 = SaveController.save(app, { storage, toast, notifyProgress: prog.fn, cloudEnabled: true });
    assert.strictEqual(SaveController.isSaving(app), true);
    const p2 = await SaveController.save(app, { storage, toast, notifyProgress: prog.fn, cloudEnabled: true });
    assert.strictEqual(p2.busy, true);
    release();
    const r1 = await p1;
    assert.strictEqual(r1.success, true);
    assert.strictEqual(SaveController.isSaving(app), false);
    assert.deepStrictEqual(calls.busy, [true, false]);
  }

  console.log('✓ SaveController: todos os 6 cenários passaram');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
