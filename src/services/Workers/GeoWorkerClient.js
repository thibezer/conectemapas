/* ==========================================================================
   ConecteMapas - GeoWorkerClient
   Responsabilidade Única: Cliente assíncrono para despachar operações pesadas
   para o Web Worker com fallback resiliente para main-thread se desativado.
   ========================================================================== */

import { normalizeFeature } from '../MockData.js';

export class GeoWorkerClient {
  constructor() {
    this.worker = null;
    this.pendingCalls = new Map();
    this.callIdCounter = 0;
    this.initWorker();
  }

  initWorker() {
    try {
      if (typeof Worker !== 'undefined') {
        this.worker = new Worker(new URL('./geoWorker.js', import.meta.url), { type: 'module' });
        this.worker.onmessage = (e) => {
          const { id, success, data, error } = e.data;
          const promiseObj = this.pendingCalls.get(id);
          if (promiseObj) {
            this.pendingCalls.delete(id);
            if (success) {
              promiseObj.resolve(data);
            } else {
              promiseObj.reject(new Error(error));
            }
          }
        };

        this.worker.onerror = (err) => {
          console.warn('[GeoWorkerClient] Erro no Worker:', err);
          const errorMsg = err?.message || 'Falha na execução do Web Worker';
          for (const promiseObj of this.pendingCalls.values()) {
            promiseObj.reject(new Error(errorMsg));
          }
          this.pendingCalls.clear();
        };
      }
    } catch (e) {
      console.warn('[GeoWorkerClient] Web Worker não suportado ou bloqueado neste ambiente. Usando fallback.', e);
      this.worker = null;
    }
  }

  parseJSONAsync(jsonString) {
    if (!this.worker) {
      // Fallback síncrono caso Worker não esteja disponível
      return Promise.resolve(JSON.parse(jsonString));
    }

    const id = ++this.callIdCounter;
    return new Promise((resolve, reject) => {
      this.pendingCalls.set(id, { resolve, reject });
      this.worker.postMessage({ id, type: 'parse_json', jsonString });
    });
  }

  /**
   * Normaliza em fatias de tempo na thread principal. Não usa o Worker de propósito: normalizar
   * 133 mil feições leva ~0,4 s, mas copiá-las para o Worker e de volta (clonagem estruturada)
   * custava ~4 s e travava a thread nas duas pontas. A fatia de ~12 ms mantém a UI responsiva.
   */
  async normalizeFeaturesAsync(features) {
    if (!Array.isArray(features) || features.length === 0) return [];

    const out = [];
    const SLICE_MS = 12;
    let sliceStart = performance.now();
    for (let i = 0; i < features.length; i++) {
      const f = normalizeFeature(features[i]);
      if (f && f.coordinates !== null) out.push(f);
      if ((i & 255) === 255 && performance.now() - sliceStart > SLICE_MS) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        sliceStart = performance.now();
      }
    }
    return out;
  }

  destroy() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pendingCalls.clear();
  }
}

export const geoWorkerClient = new GeoWorkerClient();
