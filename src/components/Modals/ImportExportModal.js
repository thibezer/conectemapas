/* ==========================================================================
   ConecteMapas - ImportExportModal Component
   Modal para exportação e importação de formatos GIS:
   ESRI Shapefile (.shp, .dbf, .prj, .shx, .cpg, .zip), GeoJSON, KML, CSV, DXF
   ========================================================================== */
import './ImportExportModal.css';

export class ImportExportModal {
  constructor(options = {}) {
    this.onExport = options.onExport || (() => {});
    this.onExportImage = options.onExportImage || ((opts) => this.onExport('png', opts));
    this.onImport = options.onImport || (() => {});
    this.pendingFiles = null;
    this.selectedScale = 2;
    this.container = null;
  }

  open() {
    const modal = this.container?.querySelector('#modal-import-export');
    if (!modal) return;
    if (typeof modal.abrir === 'function') modal.abrir();
    else modal.setAttribute('aberto', '');
  }

  close() {
    const modal = this.container?.querySelector('#modal-import-export');
    if (!modal) return;
    if (typeof modal.fechar === 'function') modal.fechar();
    else modal.removeAttribute('aberto');
  }

  render(container) {
    this.container = container;
    container.innerHTML = `
      <ui-modal id="modal-import-export" titulo="Importar e exportar">
        <div class="cm-ie-content">
          <!-- Exportar dados -->
          <section class="cm-ie-section">
            <h4 class="cm-ie-section-title">Exportar dados</h4>
            <div class="cm-ie-row">
              <ui-lista-flutuante id="cm-export-format" label="Formato">
                <option value="shapefile" selected>Shapefile (.zip)</option>
                <option value="geojson">GeoJSON (.geojson)</option>
                <option value="kml">Google Earth (.kml)</option>
                <option value="csv">Planilha (.csv)</option>
              </ui-lista-flutuante>
              <ui-botao-primario inline id="btn-export-format" variante="primary" class="cm-ie-action-btn">
                Exportar
              </ui-botao-primario>
            </div>
          </section>

          <!-- Exportar imagem -->
          <section class="cm-ie-section">
            <h4 class="cm-ie-section-title">Exportar imagem</h4>
            <ui-lista-flutuante id="cm-png-scale-select" label="Resolução">
              <option value="1">1x (Full HD)</option>
              <option value="2" selected>2x (2K)</option>
              <option value="3">3x (4K)</option>
            </ui-lista-flutuante>

            <div class="cm-ie-checks">
              <label for="cm-png-scalebar" class="cm-ie-check">
                <input type="checkbox" id="cm-png-scalebar" checked />
                <span>Escala</span>
              </label>
              <label for="cm-png-north" class="cm-ie-check">
                <input type="checkbox" id="cm-png-north" checked />
                <span>Norte</span>
              </label>
              <label for="cm-png-titleblock" class="cm-ie-check">
                <input type="checkbox" id="cm-png-titleblock" checked />
                <span>Carimbo</span>
              </label>
              <label for="cm-png-legend" class="cm-ie-check">
                <input type="checkbox" id="cm-png-legend" checked />
                <span>Legenda</span>
              </label>
            </div>

            <ui-botao-primario inline id="btn-export-png-direct" variante="primary" class="cm-ie-full-btn">
              Baixar PNG
            </ui-botao-primario>
          </section>

          <!-- Importar -->
          <section class="cm-ie-section">
            <h4 class="cm-ie-section-title">Importar</h4>
            <div id="cm-dropzone" class="cm-ie-dropzone">
              <div class="cm-ie-dropzone-title">Arraste ou clique para selecionar</div>
              <div class="cm-ie-dropzone-hint">DXF, SHP, ZIP, GeoJSON, KML ou CSV</div>
              <input type="file" id="cm-file-input" accept=".dxf,.zip,.shp,.dbf,.prj,.shx,.cpg,.geojson,.json,.kml,.gpx,.csv" multiple style="display: none;" />
            </div>

            <div id="cm-shp-file-preview" class="cm-ie-preview">
              <div class="cm-ie-preview-header">
                <span class="cm-ie-preview-title" id="cm-preview-title">Arquivos selecionados</span>
                <span class="cm-ie-preview-count" id="cm-preview-count">0 arquivos</span>
              </div>
              <div id="cm-preview-badges" class="cm-ie-badges"></div>

              <div id="cm-cad-proj-wrapper" style="display: none;">
                <ui-lista-flutuante id="cm-cad-proj-select" label="Projeção">
                  <option value="EPSG:31983" selected>SIRGAS 2000 / UTM 23S</option>
                  <option value="EPSG:31982">SIRGAS 2000 / UTM 22S</option>
                  <option value="EPSG:31984">SIRGAS 2000 / UTM 24S</option>
                  <option value="EPSG:31981">SIRGAS 2000 / UTM 21S</option>
                  <option value="EPSG:31985">SIRGAS 2000 / UTM 25S</option>
                  <option value="EPSG:29193">SAD69 / UTM 23S</option>
                  <option value="EPSG:29192">SAD69 / UTM 22S</option>
                  <option value="EPSG:4326">Geográficas (WGS84)</option>
                </ui-lista-flutuante>
              </div>

              <div class="cm-ie-preview-actions">
                <ui-botao-primario inline id="btn-cancel-upload" variante="secundario" style="height: 30px;">
                  Cancelar
                </ui-botao-primario>
                <ui-botao-primario inline id="btn-confirm-import" variante="primary" style="height: 30px;">
                  Importar
                </ui-botao-primario>
              </div>
            </div>
          </section>
        </div>

        <div slot="rodape" style="display: flex; justify-content: flex-end; gap: 8px;">
          <ui-botao-primario inline variante="secundario" dismiss-modal style="height: 30px;">
            Fechar
          </ui-botao-primario>
        </div>
      </ui-modal>
    `;

    this.bindEvents(container);
  }

  bindEvents(container) {
    const formatSelect = container.querySelector('#cm-export-format');
    const btnExport = container.querySelector('#btn-export-format');
    const scaleSelect = container.querySelector('#cm-png-scale-select');
    const btnPNG = container.querySelector('#btn-export-png-direct');

    if (btnExport) {
      btnExport.addEventListener('click', () => {
        const format = formatSelect?.value || 'shapefile';
        this.onExport(format);
      });
    }

    if (scaleSelect) {
      scaleSelect.addEventListener('change', () => {
        this.selectedScale = Number(scaleSelect.value) || 2;
      });
    }

    if (btnPNG) {
      btnPNG.addEventListener('click', () => {
        const checkScaleBar = container.querySelector('#cm-png-scalebar');
        const checkNorth = container.querySelector('#cm-png-north');
        const checkTitleBlock = container.querySelector('#cm-png-titleblock');
        const checkLegend = container.querySelector('#cm-png-legend');

        const options = {
          scale: Number(scaleSelect?.value) || this.selectedScale || 2,
          elements: {
            scaleBar: checkScaleBar ? checkScaleBar.checked : true,
            northArrow: checkNorth ? checkNorth.checked : true,
            titleBlock: checkTitleBlock ? checkTitleBlock.checked : true,
            legend: checkLegend ? checkLegend.checked : true
          }
        };

        this.onExportImage(options);
      });
    }

    const dropzone = container.querySelector('#cm-dropzone');
    const fileInput = container.querySelector('#cm-file-input');
    const previewBox = container.querySelector('#cm-shp-file-preview');
    const previewTitle = container.querySelector('#cm-preview-title');
    const previewCount = container.querySelector('#cm-preview-count');
    const previewBadges = container.querySelector('#cm-preview-badges');
    const btnConfirm = container.querySelector('#btn-confirm-import');
    const btnCancel = container.querySelector('#btn-cancel-upload');

    if (dropzone && fileInput) {
      dropzone.addEventListener('click', () => fileInput.click());

      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('is-dragging');
      });

      dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('is-dragging');
      });

      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('is-dragging');
        if (e.dataTransfer.files.length > 0) {
          this.handleFiles(e.dataTransfer.files, previewBox, previewTitle, previewCount, previewBadges);
        }
      });

      fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
          this.handleFiles(e.target.files, previewBox, previewTitle, previewCount, previewBadges);
        }
      });
    }

    if (btnConfirm) {
      btnConfirm.addEventListener('click', () => {
        if (this.pendingFiles) {
          const projSelect = container.querySelector('#cm-cad-proj-select');
          const selectedProj = projSelect ? projSelect.value : 'EPSG:31983';
          const importOptions = { sourceProjection: selectedProj };

          if (this.pendingFiles.length === 1) {
            const singleFile = this.pendingFiles[0];
            const name = singleFile.name.toLowerCase();

            if (name.endsWith('.dwg') || name.endsWith('.dxf')) {
              const reader = new FileReader();
              reader.onload = (e) => {
                this.onImport(e.target.result, singleFile.name, importOptions);
              };
              reader.readAsArrayBuffer(singleFile);
            } else if (name.endsWith('.geojson') || name.endsWith('.json') || name.endsWith('.kml') || name.endsWith('.gpx') || name.endsWith('.csv')) {
              const reader = new FileReader();
              reader.onload = (e) => {
                this.onImport(e.target.result, singleFile.name, importOptions);
              };
              reader.readAsText(singleFile);
            } else {
              this.onImport(singleFile, singleFile.name, importOptions);
            }
          } else {
            this.onImport(Array.from(this.pendingFiles), 'shapefile_bundle', importOptions);
          }

          if (previewBox) previewBox.style.display = 'none';
          if (fileInput) fileInput.value = '';
          this.pendingFiles = null;
        }
      });
    }

    if (btnCancel) {
      btnCancel.addEventListener('click', () => {
        this.pendingFiles = null;
        if (previewBox) previewBox.style.display = 'none';
        if (fileInput) fileInput.value = '';
      });
    }
  }

  handleFiles(files, previewBox, previewTitle, previewCount, previewBadges) {
    this.pendingFiles = files;

    if (!previewBox || !previewBadges) return;

    previewBox.style.display = 'flex';
    previewCount.textContent = `${files.length} arquivo(s)`;
    previewBadges.innerHTML = '';

    const extCounts = { dwg: 0, dxf: 0, shp: 0, dbf: 0, prj: 0, shx: 0, cpg: 0, zip: 0, other: 0 };
    const cadProjWrapper = document.getElementById('cm-cad-proj-wrapper');

    Array.from(files).forEach(f => {
      const ext = f.name.split('.').pop().toLowerCase();
      if (ext in extCounts) extCounts[ext]++;
      else extCounts.other++;

      const isCad = ext === 'dwg' || ext === 'dxf';
      const isShp = ['shp', 'dbf', 'prj', 'shx', 'cpg'].includes(ext);

      const badge = document.createElement('span');
      badge.className = `cm-ie-badge${isCad ? ' is-cad' : (isShp ? ' is-shp' : '')}`;
      badge.textContent = `${f.name} (${(f.size / 1024).toFixed(1)} KB)`;
      previewBadges.appendChild(badge);
    });

    if (extCounts.dwg > 0) {
      if (cadProjWrapper) cadProjWrapper.style.display = 'none';
      previewTitle.textContent = 'Formato DWG não suportado — salve como DXF';
    } else if (extCounts.dxf > 0) {
      if (cadProjWrapper) cadProjWrapper.style.display = 'block';
      previewTitle.textContent = 'AutoCAD .DXF';
    } else {
      if (cadProjWrapper) cadProjWrapper.style.display = 'none';
      if (extCounts.zip > 0) {
        previewTitle.textContent = 'Pacote ZIP';
      } else if (extCounts.shp > 0) {
        const missing = [];
        if (extCounts.dbf === 0) missing.push('.dbf');
        if (extCounts.prj === 0) missing.push('.prj');
        if (extCounts.shx === 0) missing.push('.shx');
        if (extCounts.cpg === 0) missing.push('.cpg');

        if (missing.length === 0) {
          previewTitle.textContent = 'Shapefile completo';
        } else {
          previewTitle.textContent = `Shapefile parcial (faltam: ${missing.join(', ')})`;
        }
      } else {
        previewTitle.textContent = 'Pronto para importar';
      }
    }
  }
}
