/* ==========================================================================
   ConecteMapas - PrintCanvasEngine
   Responsabilidade Única: Motor de interação da prancheta, réguas milimétricas sincronizadas,
   zoom/pan, arrasto de itens, manipulação das 8 alças e atalhos de teclado de precisão.
   ========================================================================== */

import { PrintSmartGuides } from './PrintSmartGuides.js';
import { PrintShortcutActions } from './PrintShortcutActions.js';
import { PrintItemsManager } from './PrintItemsManager.js';
import { UIToast } from '@thibezer/ui-components-kit';

export class PrintCanvasEngine {
  // Pixels CSS por mm no zoom 100% (96 dpi). Os itens são desenhados nessa medida e escalados por transform.
  static BASE_PX_PER_MM = 3.78;
  static MIN_ZOOM = 0.1;
  static MAX_ZOOM = 4;

  constructor(composer) {
    this.composer = composer;
    this.zoom = 1.0;
    this.isDraggingItem = false;
    this.isResizing = false;
    this.isPlacing = false;
    this._placementType = null;
    this.placeStartMm = null;
    this.placementGhostEl = null;
    this.isMarqueeSelecting = false;
    this.marqueeStartMm = null;
    this.marqueeEl = null;
    this.resizeHandle = null;
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.itemStartProps = null;
    this.itemsStartProps = null;

    // Pan state da folha
    this.isPanning = false;
    this.autoFit = false;
    this.panStartX = 0;
    this.panStartY = 0;
    this.scrollStartX = 0;
    this.scrollStartY = 0;

    // Handlers para descarte limpo
    this.mouseMoveHandler = null;
    this.mouseUpHandler = null;
    this.keyDownHandler = null;
    this.smartGuides = new PrintSmartGuides(this);

    this.bindKeyboardShortcuts();
  }

  // 1 mm em pixels de tela para o nível atual de zoom
  get mmToPx() {
    return PrintCanvasEngine.BASE_PX_PER_MM * this.zoom;
  }

  get placementType() {
    return this._placementType;
  }

  set placementType(val) {
    this._placementType = val || null;
    if (typeof document !== 'undefined') {
      const sheet = document.getElementById('cm-print-paper-sheet');
      if (sheet) {
        sheet.style.cursor = this._placementType ? 'crosshair' : '';
      }
    }
  }

  /**
   * Muda o zoom mantendo fixo o ponto da folha sob `anchor` (coordenadas de tela) ou, sem âncora,
   * o centro da área visível.
   */
  setZoom(val, anchor = null) {
    const vp = document.getElementById('cm-print-viewport');
    this.autoFit = false; // zoom manual desliga o reajuste automático (zoomFit religa)
    const next = Math.max(PrintCanvasEngine.MIN_ZOOM, Math.min(PrintCanvasEngine.MAX_ZOOM, val));
    if (next === this.zoom && vp) {
      this.updateZoomBadge();
      return;
    }

    let ax = 0, ay = 0, fx = 0, fy = 0;
    if (vp) {
      const rect = vp.getBoundingClientRect();
      ax = anchor ? anchor.x - rect.left : vp.clientWidth / 2;
      ay = anchor ? anchor.y - rect.top : vp.clientHeight / 2;
      fx = (vp.scrollLeft + ax) / Math.max(1, vp.scrollWidth);
      fy = (vp.scrollTop + ay) / Math.max(1, vp.scrollHeight);
    }

    this.zoom = next;
    this.composer.updatePaperSheetDOM({ deferVectors: true });
    this.updateZoomBadge();

    if (vp) {
      vp.scrollLeft = fx * vp.scrollWidth - ax;
      vp.scrollTop = fy * vp.scrollHeight - ay;
      this.renderRulers();
    }
  }

  zoomIn(anchor = null) {
    this.setZoom(this.zoom * 1.2, anchor);
  }

  zoomOut(anchor = null) {
    this.setZoom(this.zoom / 1.2, anchor);
  }

  zoomFit() {
    const vp = document.getElementById('cm-print-viewport');
    if (!vp) return;
    const style = getComputedStyle(vp);
    const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const availW = vp.clientWidth - padX;
    const availH = vp.clientHeight - padY;
    const paperW = this.composer.paperSize.width * PrintCanvasEngine.BASE_PX_PER_MM;
    const paperH = this.composer.paperSize.height * PrintCanvasEngine.BASE_PX_PER_MM;
    if (availW <= 0 || availH <= 0) return;

    const fitZoom = Math.min(availW / paperW, availH / paperH, 1.5);
    this.setZoom(fitZoom);
    this.autoFit = true;
    vp.scrollLeft = 0;
    vp.scrollTop = 0;
    this.renderRulers();
  }

  /** Liga/desliga as guias inteligentes (botão da barra e tecla U) */
  toggleSmartGuides() {
    const nextState = !this.smartGuides.enabled;
    this.smartGuides.setEnabled(nextState);
    const btn = document.getElementById('btn-toggle-smart-guides');
    if (btn) {
      btn.classList.toggle('active', nextState);
      btn.setAttribute('aria-pressed', String(nextState));
    }
    UIToast.notificar({
      tipo: nextState ? 'sucesso' : 'informativo',
      titulo: 'Guias inteligentes',
      mensagem: nextState ? 'Guias magnéticas ativadas.' : 'Guias desativadas.',
      duracao: 2000
    });
  }

  updateZoomBadge() {
    const badge = document.getElementById('cm-print-zoom-val');
    if (badge) {
      badge.textContent = `${Math.round(this.zoom * 100)}%`;
    }
  }

  renderRulers() {
    const rulerH = document.getElementById('ruler-h');
    const rulerV = document.getElementById('ruler-v');
    const vp = document.getElementById('cm-print-viewport');
    const sheet = document.getElementById('cm-print-paper-sheet');
    if (!rulerH || !rulerV || !vp || !sheet) return;

    const ctxH = rulerH.getContext('2d');
    const ctxV = rulerV.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const wH = rulerH.offsetWidth;
    const hH = rulerH.offsetHeight;
    const wV = rulerV.offsetWidth;
    const hV = rulerV.offsetHeight;
    if (!wH || !hH || !wV || !hV) return;
    rulerH.width = Math.round(wH * dpr);
    rulerH.height = Math.round(hH * dpr);
    rulerV.width = Math.round(wV * dpr);
    rulerV.height = Math.round(hV * dpr);
    ctxH.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctxV.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctxH.fillStyle = '#1e1e24';
    ctxH.fillRect(0, 0, wH, hH);
    ctxV.fillStyle = '#1e1e24';
    ctxV.fillRect(0, 0, wV, hV);

    const vpRect = vp.getBoundingClientRect();
    const sheetRect = sheet.getBoundingClientRect();

    // Posição zero da folha relativa às réguas
    const originX = sheetRect.left - vpRect.left;
    const originY = sheetRect.top - vpRect.top;
    const paperWMm = this.composer.paperSize.width;
    const paperHMm = this.composer.paperSize.height;

    // Passo adaptativo conforme o zoom para evitar sobreposição de rótulos em pranchas grandes
    const pxPerMm = this.mmToPx;
    let labelStep = 100;
    let minorStep = 20;
    let midStep = 50;
    if (pxPerMm >= 3) {
      labelStep = 10;
      minorStep = 2;
      midStep = 5;
    } else if (pxPerMm >= 1.4) {
      labelStep = 20;
      minorStep = 5;
      midStep = 10;
    } else if (pxPerMm >= 0.6) {
      labelStep = 50;
      minorStep = 10;
      midStep = 25;
    }

    // Régua Horizontal
    const rulerFont = '500 10px Inter, "Segoe UI", system-ui, -apple-system, sans-serif';
    ctxH.strokeStyle = 'rgba(255,255,255,0.2)';
    ctxH.fillStyle = '#8e8ea0';
    ctxH.font = rulerFont;
    ctxH.textAlign = 'center';

    const minMmX = Math.floor(-originX / pxPerMm);
    const maxMmX = Math.ceil((wH - originX) / pxPerMm);
    const startMmX = Math.floor(Math.max(-50, minMmX) / minorStep) * minorStep;
    const endMmX = Math.min(paperWMm + 50, maxMmX);
    let lastLabelX = -Infinity;

    for (let mm = startMmX; mm <= endMmX; mm += minorStep) {
      const x = originX + mm * pxPerMm;
      if (x < 0 || x > wH) continue;
      const isMajor = mm % labelStep === 0;
      const isMid = !isMajor && mm % midStep === 0;
      const isWithinPaper = mm >= 0 && mm <= paperWMm;
      ctxH.strokeStyle = isWithinPaper ? 'rgba(0, 224, 138, 0.45)' : 'rgba(255,255,255,0.16)';
      ctxH.fillStyle = isWithinPaper ? '#5eead4' : '#8e8ea0';

      const tickH = isMajor ? 10 : (isMid ? 6 : 3);
      ctxH.beginPath();
      ctxH.moveTo(x, hH - tickH);
      ctxH.lineTo(x, hH);
      ctxH.stroke();

      if (isMajor && x - lastLabelX >= 28) {
        ctxH.fillText(String(mm), x, hH - 12);
        lastLabelX = x;
      }
    }

    // Régua Vertical
    ctxV.font = rulerFont;
    ctxV.textAlign = 'center';
    const minMmY = Math.floor(-originY / pxPerMm);
    const maxMmY = Math.ceil((hV - originY) / pxPerMm);
    const startMmY = Math.floor(Math.max(-50, minMmY) / minorStep) * minorStep;
    const endMmY = Math.min(paperHMm + 50, maxMmY);
    let lastLabelY = -Infinity;

    for (let mm = startMmY; mm <= endMmY; mm += minorStep) {
      const y = originY + mm * pxPerMm;
      if (y < 0 || y > hV) continue;
      const isMajor = mm % labelStep === 0;
      const isMid = !isMajor && mm % midStep === 0;
      const isWithinPaper = mm >= 0 && mm <= paperHMm;
      ctxV.strokeStyle = isWithinPaper ? 'rgba(0, 224, 138, 0.45)' : 'rgba(255,255,255,0.16)';
      ctxV.fillStyle = isWithinPaper ? '#5eead4' : '#8e8ea0';

      const tickW = isMajor ? 10 : (isMid ? 6 : 3);
      ctxV.beginPath();
      ctxV.moveTo(wV - tickW, y);
      ctxV.lineTo(wV, y);
      ctxV.stroke();

      if (isMajor && y - lastLabelY >= 28) {
        ctxV.save();
        ctxV.translate(wV - 13, y);
        ctxV.rotate(-Math.PI / 2);
        ctxV.fillText(String(mm), 0, 0);
        ctxV.restore();
        lastLabelY = y;
      }
    }

    this.bindRulerGuides();
    this.renderManualGuides();
  }

  bindRulerGuides() {
    if (typeof document === 'undefined') return;
    const rulerH = document.getElementById('ruler-h');
    const rulerV = document.getElementById('ruler-v');
    if (!rulerH || !rulerV || rulerH._guideBound) return;
    rulerH._guideBound = true;
    rulerH.style.cursor = 'ns-resize';
    rulerH.title = 'Clique e arraste para baixo para criar uma guia horizontal';
    rulerV.style.cursor = 'ew-resize';
    rulerV.title = 'Clique e arraste para a direita para criar uma guia vertical';

    rulerH.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.startRulerGuideDrag('y', e.clientY);
    });

    rulerV.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.startRulerGuideDrag('x', e.clientX);
    });
  }

  startRulerGuideDrag(axis, startClientPos) {
    if (this.composer.readOnly) return;
    const sheet = document.getElementById('cm-print-paper-sheet');
    const vp = document.getElementById('cm-print-viewport');
    if (!sheet || !vp) return;

    const ghost = document.createElement('div');
    ghost.className = `cm-ruler-drag-ghost ${axis === 'y' ? 'horizontal' : 'vertical'}`;
    const tag = document.createElement('div');
    tag.className = 'cm-ruler-drag-tag';
    ghost.appendChild(tag);
    vp.appendChild(ghost);

    const onMove = (e) => {
      const sheetRect = sheet.getBoundingClientRect();
      const pxPerMm = this.mmToPx;
      if (pxPerMm <= 0) return;

      const vpRect = vp.getBoundingClientRect();
      if (axis === 'y') {
        const yMm = (e.clientY - sheetRect.top) / pxPerMm;
        const clampedY = Math.round(yMm * 2) / 2;
        const screenY = e.clientY - vpRect.top + vp.scrollTop;
        ghost.style.top = `${screenY}px`;
        ghost.style.left = '0px';
        ghost.style.right = '0px';
        tag.textContent = `Y: ${clampedY.toFixed(1)} mm`;
      } else {
        const xMm = (e.clientX - sheetRect.left) / pxPerMm;
        const clampedX = Math.round(xMm * 2) / 2;
        const screenX = e.clientX - vpRect.left + vp.scrollLeft;
        ghost.style.left = `${screenX}px`;
        ghost.style.top = '0px';
        ghost.style.bottom = '0px';
        tag.textContent = `X: ${clampedX.toFixed(1)} mm`;
      }
    };

    const onUp = (e) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      ghost.remove();

      const sheetRect = sheet.getBoundingClientRect();
      const pxPerMm = this.mmToPx;
      if (pxPerMm <= 0) return;

      if (axis === 'y') {
        const yMm = (e.clientY - sheetRect.top) / pxPerMm;
        const paperH = this.composer.paperSize?.height || 210;
        if (yMm >= 0 && yMm <= paperH) {
          this.addManualGuide('y', yMm);
        }
      } else {
        const xMm = (e.clientX - sheetRect.left) / pxPerMm;
        const paperW = this.composer.paperSize?.width || 297;
        if (xMm >= 0 && xMm <= paperW) {
          this.addManualGuide('x', xMm);
        }
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  addManualGuide(axis, valMm) {
    if (this.composer.readOnly || this.composer.guidesLocked) return;
    this.composer.manualGuides = this.composer.manualGuides || { x: [], y: [] };
    const list = this.composer.manualGuides[axis] || [];
    const rounded = Math.round(valMm * 2) / 2;
    if (!list.includes(rounded)) {
      list.push(rounded);
      list.sort((a, b) => a - b);
      this.composer.manualGuides[axis] = list;
      this.composer.selectGuide(axis, rounded);
      this.composer.pushHistoryState(`Criar Guia ${axis.toUpperCase()} ${rounded}mm`);
    }
  }

  removeManualGuide(axis, valMm) {
    if (this.composer.readOnly || this.composer.guidesLocked) return;
    if (!this.composer.manualGuides || !this.composer.manualGuides[axis]) return;
    this.composer.manualGuides[axis] = this.composer.manualGuides[axis].filter(v => Math.abs(v - valMm) > 0.1);
    const sel = this.composer.selectedGuide;
    if (sel && sel.axis === axis && Math.abs(sel.val - valMm) <= 0.1) this.composer.selectedGuide = null;
    this.renderManualGuides();
    this.composer.updatePropertiesPanel?.();
    this.composer.pushHistoryState(`Remover Guia ${axis.toUpperCase()}`);
  }

  /** Clique seleciona a guia (posição no painel do item); arrastar a move, salvo se as guias estiverem travadas */
  startGuideMove(axis, fromMm, el, downEvent) {
    if (this.composer.readOnly || downEvent.button > 0) return;
    downEvent.preventDefault();
    const sheet = document.getElementById('cm-print-paper-sheet');
    if (!sheet) return;
    const isX = axis === 'x';
    const locked = Boolean(this.composer.guidesLocked);
    const limit = isX ? (this.composer.paperSize?.width || 297) : (this.composer.paperSize?.height || 210);
    const startPx = isX ? downEvent.clientX : downEvent.clientY;
    const toMm = (e) => {
      const r = sheet.getBoundingClientRect();
      const raw = ((isX ? e.clientX - r.left : e.clientY - r.top) / this.mmToPx);
      return Math.min(limit, Math.max(0, Math.round(raw * 2) / 2));
    };
    let current = fromMm;
    let moved = false;
    const onMove = (e) => {
      if (locked) return;
      if (!moved && Math.abs((isX ? e.clientX : e.clientY) - startPx) < 3) return;
      moved = true;
      current = toMm(e);
      el.style[isX ? 'left' : 'top'] = `${current * this.mmToPx}px`;
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (moved && Math.abs(current - fromMm) >= 0.01) this.composer.moveGuide(axis, fromMm, current);
      else this.composer.selectGuide(axis, fromMm);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  renderManualGuides() {
    if (typeof document === 'undefined') return;
    const layer = document.getElementById('cm-print-manual-guides-layer');
    if (!layer) return;

    const guides = this.composer.manualGuides || { x: [], y: [] };
    const pxPerMm = this.mmToPx;

    const sel = this.composer.selectedGuide;
    const cls = (axis, v) => `cm-manual-guide cm-manual-guide-${axis === 'x' ? 'v' : 'h'}${sel && sel.axis === axis && Math.abs(sel.val - v) < 0.01 ? ' is-selected' : ''}`;
    layer.classList.toggle('is-locked', Boolean(this.composer.guidesLocked));
    layer.innerHTML = `
      ${(guides.x || []).map(x => `<div class="${cls('x', x)}" style="left: ${x * pxPerMm}px;" title="Guia vertical" data-guide-axis="x" data-guide-val="${x}"></div>`).join('')}
      ${(guides.y || []).map(y => `<div class="${cls('y', y)}" style="top: ${y * pxPerMm}px;" title="Guia horizontal" data-guide-axis="y" data-guide-val="${y}"></div>`).join('')}
    `;

    layer.querySelectorAll('.cm-manual-guide').forEach(el => {
      el.onpointerdown = (e) => {
        this.startGuideMove(el.dataset.guideAxis, parseFloat(el.dataset.guideVal), el, e);
      };
      el.ondblclick = (e) => {
        e.stopPropagation();
        this.removeManualGuide(el.dataset.guideAxis, parseFloat(el.dataset.guideVal));
      };
    });
  }

  bindInteractions(paperSheet) {
    if (!paperSheet) return;
    paperSheet.style.cursor = this._placementType ? 'crosshair' : '';
    const vp = document.getElementById('cm-print-viewport');

    // Sincroniza réguas com scroll e resize (inclui a barra superior quebrando de linha)
    if (vp && !vp._rulerBound) {
      vp._rulerBound = true;
      vp.addEventListener('scroll', () => requestAnimationFrame(() => this.renderRulers()));
      // Se o usuário não mexeu no zoom, a folha continua ajustada ao novo tamanho da área
      this.onViewportResize = () => requestAnimationFrame(() => {
        if (this.autoFit && this.composer.isOpen) this.zoomFit();
        else this.renderRulers();
      });
      if (typeof ResizeObserver !== 'undefined') {
        this.viewportObserver = new ResizeObserver(this.onViewportResize);
        this.viewportObserver.observe(vp);
      } else {
        window.addEventListener('resize', this.onViewportResize);
      }

      // Zoom com a roda, ancorado no cursor. Sobre um mapa em modo "conteúdo", a roda é do Leaflet (zoom do mapa);
      // Shift + roda rola na horizontal (comportamento nativo).
      vp.addEventListener('wheel', (e) => {
        if (e.shiftKey || !e.deltaY) return;
        const modoConteudo = this.composer.interactionMode === 'content_pan';
        const sobreMapa = e.target.closest?.('.cm-item-map-frame');
        if (modoConteudo && sobreMapa && !(e.ctrlKey || e.metaKey || e.altKey)) return;
        e.preventDefault();
        // Vários eventos da roda por quadro (trackpad) viram um único zoom por quadro
        this._wheelAnchor = { x: e.clientX, y: e.clientY };
        this._wheelFactor = (this._wheelFactor || 1) * (e.deltaY < 0 ? 1.2 : 1 / 1.2);
        if (this._wheelFrame) return;
        this._wheelFrame = requestAnimationFrame(() => {
          const factor = this._wheelFactor;
          const anchor = this._wheelAnchor;
          this._wheelFrame = null;
          this._wheelFactor = 1;
          this.setZoom(this.zoom * factor, anchor);
        });
      }, { passive: false });

      // Pan da prancheta com Botão do Meio ou arrasto fora dos itens (exceto no modo Desenho-Criação ou Shift+arraste de seleção)
      vp.addEventListener('mousedown', (e) => {
        if (this.placementType && e.button === 0) return;
        if (e.button === 0 && e.shiftKey && this.composer.interactionMode !== 'content_pan') return;
        if (this.composer.interactionMode === 'content_pan' && e.target.closest?.('.cm-item-map-frame')) return;
        const onEmptySpace = e.target === vp || e.target.id === 'cm-print-paper-sheet' || e.target.id === 'cm-print-items-layer' || e.target.id === 'cm-abnt-margins-frame';
        if (e.button === 1 || (e.button === 0 && onEmptySpace)) {
          if (e.button === 1) e.preventDefault();
          this.isPanning = true;
          this.panStartX = e.clientX;
          this.panStartY = e.clientY;
          this.scrollStartX = vp.scrollLeft;
          this.scrollStartY = vp.scrollTop;
          vp.style.cursor = 'grabbing';
        }
      });

      // Dois cliques fora do mapa encerram o modo de navegação interna do mapa
      vp.addEventListener('dblclick', (e) => {
        if (this.composer.interactionMode === 'content_pan' && !e.target.closest?.('.cm-item-map-frame')) {
          e.preventDefault();
          this.composer.setInteractionMode('layout');
        }
      });
    }

    const clientToSheetMm = (clientX, clientY) => {
      const rect = paperSheet.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(this.composer.paperSize.width, (clientX - rect.left) / this.mmToPx)),
        y: Math.max(0, Math.min(this.composer.paperSize.height, (clientY - rect.top) / this.mmToPx))
      };
    };

    paperSheet.onmousedown = (e) => {
      // Modo Desenho-Criação (Shift+Clique na caixa lateral): desenhar retângulo na folha
      if (this.placementType && e.button === 0 && !this.composer.readOnly) {
        e.stopPropagation();
        e.preventDefault();
        this.isPlacing = true;
        this.placeStartMm = clientToSheetMm(e.clientX, e.clientY);
        const ghost = document.createElement('div');
        ghost.className = 'cm-placement-ghost';
        ghost.style.left = `${this.placeStartMm.x * this.mmToPx}px`;
        ghost.style.top = `${this.placeStartMm.y * this.mmToPx}px`;
        ghost.style.width = '0px';
        ghost.style.height = '0px';
        paperSheet.appendChild(ghost);
        this.placementGhostEl = ghost;
        return;
      }

      // Se estiver no modo de navegação de conteúdo do mapa, não captura o arrasto da caixa nem alças de redimensionamento
      if (this.composer.interactionMode === 'content_pan') {
        if (e.target.closest('.cm-resize-handle')) return;
        const isMapClick = e.target.closest('.cm-item-map-frame');
        if (isMapClick) {
          e.stopPropagation();
          return; // Permite ao Leaflet lidar com o evento nativo sem mexer na prancha
        }
      }

      const handle = e.target.closest('.cm-resize-handle');
      const itemEl = e.target.closest('.cm-print-item');
      const isAdditive = e.shiftKey || e.ctrlKey || e.metaKey;

      if (handle && itemEl) {
        e.stopPropagation();
        const itemId = itemEl.getAttribute('data-item-id');
        const item = this.composer.items.find(i => i.id === itemId);
        if (!item || item.locked) return;

        this.isResizing = true;
        this.resizeHandle = handle.getAttribute('data-handle');
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this.itemStartProps = { ...item };
        this.composer.selectItem(itemId);
      } else if (itemEl) {
        const itemId = itemEl.getAttribute('data-item-id');
        const item = this.composer.items.find(i => i.id === itemId);
        if (!item || item.locked) {
          if (item) this.composer.selectItem(itemId, { additive: isAdditive });
          return;
        }

        if (isAdditive) {
          this.composer.selectItem(itemId, { additive: true });
          return;
        }

        const isAlreadySelected = this.composer.selectedItemIds ? this.composer.selectedItemIds.has(itemId) : (this.composer.selectedItemId === itemId);
        if (!isAlreadySelected) {
          this.composer.selectItem(itemId, { additive: false });
        }

        this.isDraggingItem = true;
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this.itemsStartProps = (typeof this.composer.getSelectedItems === 'function' ? this.composer.getSelectedItems() : [item]).map(it => ({ ...it }));
        this.itemStartProps = { ...item };
      } else {
        if (e.shiftKey && e.button === 0 && !this.placementType && this.composer.interactionMode !== 'content_pan') {
          e.preventDefault();
          this.isMarqueeSelecting = true;
          this.marqueeStartMm = clientToSheetMm(e.clientX, e.clientY);
          const box = document.createElement('div');
          box.style.position = 'absolute';
          box.style.border = '1px solid #3b82f6';
          box.style.background = 'rgba(59, 130, 246, 0.15)';
          box.style.pointerEvents = 'none';
          box.style.zIndex = '9999';
          box.style.left = `${this.marqueeStartMm.x * this.mmToPx}px`;
          box.style.top = `${this.marqueeStartMm.y * this.mmToPx}px`;
          box.style.width = '0px';
          box.style.height = '0px';
          paperSheet.appendChild(box);
          this.marqueeEl = box;
        } else if (!isAdditive) {
          this.composer.selectItem(null);
        }
      }
    };

    paperSheet.ondblclick = (e) => {
      if (this.composer.readOnly) return;
      const mapFrame = e.target.closest?.('.cm-item-map-frame');
      if (this.composer.interactionMode === 'content_pan' && !mapFrame) {
        e.preventDefault();
        e.stopPropagation();
        this.composer.setInteractionMode('layout');
        return;
      }

      const itemEl = e.target.closest?.('.cm-print-item');
      if (!itemEl) return;
      const itemId = itemEl.getAttribute('data-item-id');
      const item = this.composer.items.find(i => i.id === itemId);
      if (!item || item.locked) return;

      if (mapFrame && this.composer.interactionMode === 'layout') {
        e.preventDefault();
        e.stopPropagation();
        this.composer.selectItem(item.id);
        this.composer.setInteractionMode('content_pan');
        return;
      }

      if (item.type === 'label' || item.type === 'text_block') {
        this.composer.selectItem(item.id);
        this.startInlineTextEdit(item, itemEl);
      } else if (item.type === 'image') {
        this.composer.selectItem(item.id);
        document.getElementById('prop-image-file')?.click();
      } else if (item.type === 'drawing') {
        this.composer.selectItem(item.id);
        this.composer.openDrawingEditor(item.id);
      }
    };

    // Remove listeners antigos antes de definir novos
    if (this.mouseMoveHandler) window.removeEventListener('mousemove', this.mouseMoveHandler);
    if (this.mouseUpHandler) window.removeEventListener('mouseup', this.mouseUpHandler);

    this.mouseMoveHandler = (e) => {
      if (this.isPlacing && this.placeStartMm && this.placementGhostEl) {
        const cur = clientToSheetMm(e.clientX, e.clientY);
        const rx = Math.min(this.placeStartMm.x, cur.x);
        const ry = Math.min(this.placeStartMm.y, cur.y);
        const rw = Math.abs(cur.x - this.placeStartMm.x);
        const rh = Math.abs(cur.y - this.placeStartMm.y);
        this.placementGhostEl.style.left = `${rx * this.mmToPx}px`;
        this.placementGhostEl.style.top = `${ry * this.mmToPx}px`;
        this.placementGhostEl.style.width = `${rw * this.mmToPx}px`;
        this.placementGhostEl.style.height = `${rh * this.mmToPx}px`;
        return;
      }
      if (this.isMarqueeSelecting && this.marqueeStartMm && this.marqueeEl) {
        const cur = clientToSheetMm(e.clientX, e.clientY);
        const rx = Math.min(this.marqueeStartMm.x, cur.x);
        const ry = Math.min(this.marqueeStartMm.y, cur.y);
        const rw = Math.abs(cur.x - this.marqueeStartMm.x);
        const rh = Math.abs(cur.y - this.marqueeStartMm.y);
        this.marqueeEl.style.left = `${rx * this.mmToPx}px`;
        this.marqueeEl.style.top = `${ry * this.mmToPx}px`;
        this.marqueeEl.style.width = `${rw * this.mmToPx}px`;
        this.marqueeEl.style.height = `${rh * this.mmToPx}px`;
        return;
      }
      if (this.isPanning && vp) {
        vp.scrollLeft = this.scrollStartX - (e.clientX - this.panStartX);
        vp.scrollTop = this.scrollStartY - (e.clientY - this.panStartY);
        return;
      }

      if (this.isDraggingItem && this.itemsStartProps && this.itemsStartProps.length > 0) {
        const rawDx = (e.clientX - this.dragStartX) / this.mmToPx;
        const rawDy = (e.clientY - this.dragStartY) / this.mmToPx;

        const primaryStart = this.itemStartProps;
        const primaryItem = this.composer.items.find(i => i.id === primaryStart?.id);

        let dx = rawDx;
        let dy = rawDy;

        if (primaryItem) {
          const rawX = Math.max(0, Math.min(this.composer.paperSize.width - primaryItem.width, primaryStart.x + rawDx));
          const rawY = Math.max(0, Math.min(this.composer.paperSize.height - primaryItem.height, primaryStart.y + rawDy));

          const otherItems = this.composer.items.filter(i => !this.itemsStartProps.some(sp => sp.id === i.id));
          const { snappedX, snappedY } = this.smartGuides.calculateDragSnap(
            primaryItem,
            rawX,
            rawY,
            otherItems,
            this.composer.paperSize,
            this.composer.showAbntMargins
          );
          dx = snappedX - primaryStart.x;
          dy = snappedY - primaryStart.y;
        }

        this.itemsStartProps.forEach(sp => {
          const it = this.composer.items.find(i => i.id === sp.id);
          if (it && !it.locked) {
            it.x = Math.max(0, Math.min(this.composer.paperSize.width - it.width, sp.x + dx));
            it.y = Math.max(0, Math.min(this.composer.paperSize.height - it.height, sp.y + dy));
            this.composer.updateItemPositionDOM(it);
          }
        });
        this.composer.syncItemGeometryPanel?.();
      } else if (this.isResizing && this.itemStartProps) {
        this.handleItemResize(e);
        this.composer.syncItemGeometryPanel?.();
      }
    };

    this.mouseUpHandler = (e) => {
      if (this.isPlacing) {
        const start = this.placeStartMm;
        const type = this.placementType;
        this.placementGhostEl?.remove();
        this.placementGhostEl = null;
        this.isPlacing = false;
        this.placeStartMm = null;
        if (type && start) {
          const end = clientToSheetMm(e.clientX, e.clientY);
          const rw = Math.abs(end.x - start.x);
          const rh = Math.abs(end.y - start.y);
          if (rw < 3 && rh < 3) {
            // Clique simples: insere com tamanho padrão centrado no ponto clicado
            const template = PrintItemsManager.createNewItem(type, this.composer.projectName, this.composer.items?.length || 0);
            if (template) {
              const paperW = this.composer.paperSize?.width || 297;
              const paperH = this.composer.paperSize?.height || 210;
              const w = template.width;
              const h = template.height;
              this.composer.insertItem(type, {
                x: Math.round(Math.max(0, Math.min(paperW - w, start.x - w / 2)) * 10) / 10,
                y: Math.round(Math.max(0, Math.min(paperH - h, start.y - h / 2)) * 10) / 10,
                width: w,
                height: h
              });
            } else {
              this.composer.insertItem(type);
            }
          } else {
            const minMm = PrintItemsManager.MIN_ITEM_MM || 4;
            const rect = {
              x: Math.round(Math.min(start.x, end.x) * 10) / 10,
              y: Math.round(Math.min(start.y, end.y) * 10) / 10,
              width: Math.max(minMm, Math.round(rw * 10) / 10),
              height: Math.max(minMm, Math.round(rh * 10) / 10)
            };
            this.composer.insertItem(type, rect);
          }
        }
        return;
      }
      if (this.isMarqueeSelecting) {
        const start = this.marqueeStartMm;
        this.marqueeEl?.remove();
        this.marqueeEl = null;
        this.isMarqueeSelecting = false;
        this.marqueeStartMm = null;
        if (start) {
          const end = clientToSheetMm(e.clientX, e.clientY);
          const rx = Math.min(start.x, end.x);
          const ry = Math.min(start.y, end.y);
          const rw = Math.abs(end.x - start.x);
          const rh = Math.abs(end.y - start.y);
          if (rw >= 1 || rh >= 1) {
            const rx2 = rx + rw;
            const ry2 = ry + rh;
            const ids = (this.composer.items || [])
              .filter(it => it.visible !== false && it.x < rx2 && (it.x + it.width) > rx && it.y < ry2 && (it.y + it.height) > ry)
              .map(it => it.id);
            this.composer.selectItems(ids);
          }
        }
        return;
      }
      if (this.isPanning && vp) {
        this.isPanning = false;
        vp.style.cursor = '';
      }
      if (this.isDraggingItem || this.isResizing) {
        const hadMoved = (this.itemsStartProps && this.itemsStartProps.some(sp => {
          const it = this.composer.items.find(i => i.id === sp.id);
          return it && (it.x !== sp.x || it.y !== sp.y);
        })) || (this.itemStartProps && (
          this.composer.items.some(i => i.id === this.itemStartProps.id && (i.x !== this.itemStartProps.x || i.y !== this.itemStartProps.y || i.width !== this.itemStartProps.width || i.height !== this.itemStartProps.height))
        ));
        this.smartGuides.clearGuides();
        this.isDraggingItem = false;
        this.isResizing = false;
        this.itemStartProps = null;
        this.itemsStartProps = null;
        this.composer.updatePropertiesPanel();
        if (hadMoved) {
          this.composer.pushHistoryState('Mover/Redimensionar');
        }
      }
    };

    window.addEventListener('mousemove', this.mouseMoveHandler);
    window.addEventListener('mouseup', this.mouseUpHandler);
  }

  /** Edição direta de texto na folha ao dar duplo clique em Título ou Notas Técnicas */
  startInlineTextEdit(item, itemEl) {
    if (!item || !itemEl || itemEl.querySelector('.cm-inline-text-editor')) return;
    const editor = document.createElement('textarea');
    editor.className = 'cm-inline-text-editor';
    const current = item.type === 'label'
      ? (item.text ?? PrintItemsManager.LABEL_DEFAULT_TEXT)
      : (item.text ?? PrintItemsManager.TEXT_BLOCK_DEFAULT_TEXT);
    editor.value = current;
    editor.style.fontFamily = PrintItemsManager.fontStack(item);
    editor.style.fontSize = `${(Number(item.fontSize) || (item.type === 'label' ? 10 : 7.5)) * this.zoom}px`;
    editor.style.textAlign = ['left', 'center', 'right'].includes(item.textAlign)
      ? item.textAlign
      : (item.type === 'label' ? 'center' : 'left');
    itemEl.appendChild(editor);
    editor.focus();
    editor.select();

    let finished = false;
    const finish = (commit) => {
      if (finished) return;
      finished = true;
      const val = editor.value;
      editor.remove();
      if (commit && val !== item.text) {
        item.text = val;
        this.composer.refreshItemContent(item);
        this.composer.updatePropertiesPanel();
        this.composer.pushHistoryState('Editar Texto na Folha');
      }
    };

    editor.addEventListener('mousedown', (ev) => ev.stopPropagation());
    editor.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        finish(false);
      } else if (ev.key === 'Enter' && ((item.type === 'label' && !ev.shiftKey) || ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        finish(true);
      }
    });
    editor.addEventListener('blur', () => finish(true));
  }

  handleItemResize(e) {
    const rawDx = (e.clientX - this.dragStartX) / this.mmToPx;
    const rawDy = (e.clientY - this.dragStartY) / this.mmToPx;
    const it = this.composer.items.find(i => i.id === this.itemStartProps.id);
    if (!it) return;

    const rot = (it.type === 'label' || it.type === 'image') ? (Number(it.rotation) || 0) : 0;
    const rad = (-rot * Math.PI) / 180;
    const dx = rot ? (rawDx * Math.cos(rad) - rawDy * Math.sin(rad)) : rawDx;
    const dy = rot ? (rawDx * Math.sin(rad) + rawDy * Math.cos(rad)) : rawDy;

    const sp = this.itemStartProps;
    const min = PrintItemsManager.minSizeFor(it);
    const keepAspect = e.shiftKey || !!it.lockAspect;
    const fromCenter = e.altKey;
    const h = this.resizeHandle;
    const mult = fromCenter ? 2 : 1;

    let newW = sp.width;
    let newH = sp.height;
    let newX = sp.x;
    let newY = sp.y;

    if (h === 'e' || h === 'se' || h === 'ne') newW = Math.max(min, sp.width + dx * mult);
    if (h === 'w' || h === 'sw' || h === 'nw') newW = Math.max(min, sp.width - dx * mult);
    if (h === 's' || h === 'se' || h === 'sw') newH = Math.max(min, sp.height + dy * mult);
    if (h === 'n' || h === 'ne' || h === 'nw') newH = Math.max(min, sp.height - dy * mult);

    if (keepAspect && sp.height > 0 && sp.width > 0) {
      const ratio = sp.width / sp.height;
      if (h === 'e' || h === 'w') {
        newH = Math.max(min, newW / ratio);
      } else if (h === 'n' || h === 's') {
        newW = Math.max(min, newH * ratio);
      } else {
        if (Math.abs(newW - sp.width) / sp.width >= Math.abs(newH - sp.height) / sp.height) {
          newH = Math.max(min, newW / ratio);
        } else {
          newW = Math.max(min, newH * ratio);
        }
      }
    }

    if (fromCenter) {
      newX = sp.x + (sp.width - newW) / 2;
      newY = sp.y + (sp.height - newH) / 2;
    } else {
      if (h === 'w' || h === 'sw' || h === 'nw') newX = sp.x + (sp.width - newW);
      if (h === 'n' || h === 'ne' || h === 'nw') newY = sp.y + (sp.height - newH);
    }

    it.width = newW;
    it.height = newH;
    it.x = newX;
    it.y = newY;

    // Aplica snap de guias inteligentes no redimensionamento
    const snapResult = this.smartGuides.calculateResizeSnap(
      it,
      it.x,
      it.y,
      it.width,
      it.height,
      this.resizeHandle,
      this.composer.items,
      this.composer.paperSize,
      this.composer.showAbntMargins
    );

    it.x = snapResult.newX;
    it.y = snapResult.newY;
    it.width = snapResult.newW;
    it.height = snapResult.newH;

    this.composer.updateItemPositionDOM(it);
  }

  bindKeyboardShortcuts() {
    if (this.keyDownHandler) window.removeEventListener('keydown', this.keyDownHandler);

    this.keyDownHandler = (e) => {
      if (!this.composer.isOpen) return;

      // Salvaguarda: NUNCA intercepta teclas quando o foco estiver em campos de input ou texto (Regra GEMINI.md)
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
      const isInput = path.some(el => {
        if (!el || !el.tagName) return false;
        const tag = el.tagName.toUpperCase();
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
          || tag === 'UI-CAMPO-TEXTO' || tag === 'UI-INPUT' || tag === 'UI-AREA-TEXTO' || tag === 'UI-TEXTAREA'
          || tag === 'UI-SELECT' || tag === 'UI-LISTA-FLUTUANTE' || tag === 'UI-TABELA-PROPRIEDADES'
          || el.isContentEditable;
      });
      if (isInput) return;

      // Janela de atalhos ou exportação aberta: a prancheta não recebe teclas
      if (this.composer.shortcutsDialog?.isOpen?.()) return;
      if (this.composer.exportDialog?.isOpen?.()) return;

      // Atalhos configuráveis (PrintShortcuts): ferramentas, inserir, espessura, edição, ordem, alinhar, zoom, pranchas.
      // Com a janela Visibilidade/Gráficos aberta só desfazer/refazer passam; só visualizando não há edição.
      const dialogOpen = Boolean(this.composer.visibilityDialog?.hasFocus());
      if (PrintShortcutActions.handleKeyEvent(this.composer, e, { readOnly: this.composer.readOnly, dialogOpen })) return;

      // Outras combinações com Ctrl/Alt ficam para o sistema
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (dialogOpen) return;

      // Só visualizando (outro operador edita a prancha): só o Esc, além dos atalhos acima
      if (this.composer.readOnly && e.key !== 'Escape') return;

      // Esc (fixo): cancela a inserção, sai do modo navegar ou desmarca
      if (e.key === 'Escape') {
        if (this.placementType) this.composer.setPlacementTool?.(null);
        else if (this.composer.interactionMode === 'content_pan') this.composer.setInteractionMode('layout');
        else this.composer.selectItem(null);
        return;
      }

      const selectedId = this.composer.selectedItemId;
      if (!selectedId) return;

      const item = this.composer.items.find(i => i.id === selectedId);
      if (!item || item.locked) return;

      // Mover milímetro a milímetro com as setas (5mm com Shift) para todos os selecionados
      const itemsToMove = (typeof this.composer.getSelectedItems === 'function' ? this.composer.getSelectedItems() : [item]).filter(i => !i.locked);
      if (!itemsToMove.length) return;

      const step = e.shiftKey ? 5 : 1;
      let dx = 0, dy = 0;

      if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;

      if (dx !== 0 || dy !== 0) {
        e.preventDefault();
        itemsToMove.forEach(it => {
          it.x = Math.max(0, Math.min(this.composer.paperSize.width - it.width, it.x + dx));
          it.y = Math.max(0, Math.min(this.composer.paperSize.height - it.height, it.y + dy));
          this.composer.updateItemPositionDOM(it);
        });
        this.composer.updatePropertiesPanel();
        // Toques seguidos nas setas viram um único passo de desfazer
        this.composer.pushHistoryState('Mover com as Setas', { coalesceKey: `nudge:${itemsToMove.map(i => i.id).join(',')}` });
      }
    };

    window.addEventListener('keydown', this.keyDownHandler);
  }

  destroy() {
    if (this.mouseMoveHandler) window.removeEventListener('mousemove', this.mouseMoveHandler);
    if (this.mouseUpHandler) window.removeEventListener('mouseup', this.mouseUpHandler);
    if (this.keyDownHandler) window.removeEventListener('keydown', this.keyDownHandler);
    if (this.onViewportResize && typeof window !== 'undefined') window.removeEventListener('resize', this.onViewportResize);
    if (this.viewportObserver) {
      this.viewportObserver.disconnect();
      this.viewportObserver = null;
    }
    this.mouseMoveHandler = null;
    this.mouseUpHandler = null;
    this.keyDownHandler = null;
    this.onViewportResize = null;
  }
}
