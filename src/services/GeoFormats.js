/* ==========================================================================
   ConecteMapas - GeoFormats Service (SRP Facade)
   Importação e Exportação: GeoJSON, KML, GPX, CSV, WKT e Shapefile
   ========================================================================== */

import { GeoJsonConverter } from './GeoFormats/GeoJsonConverter.js';
import { KmlConverter } from './GeoFormats/KmlConverter.js';
import { GpxConverter } from './GeoFormats/GpxConverter.js';
import { CsvConverter } from './GeoFormats/CsvConverter.js';
import { WktConverter } from './GeoFormats/WktConverter.js';
import { geoWorkerClient } from './Workers/GeoWorkerClient.js';

let _shapefileParserPromise = null;
let _dxfImporterPromise = null;

async function getShapefileParser() {
  if (!_shapefileParserPromise) {
    _shapefileParserPromise = import('./ShapefileParser.js')
      .then((m) => m.ShapefileParser)
      .catch((err) => {
        _shapefileParserPromise = null;
        throw err;
      });
  }
  return _shapefileParserPromise;
}

async function getDxfImporter() {
  if (!_dxfImporterPromise) {
    _dxfImporterPromise = import('./CadFormats/DxfImporter.js')
      .then((m) => m.DxfImporter)
      .catch((err) => {
        _dxfImporterPromise = null;
        throw err;
      });
  }
  return _dxfImporterPromise;
}

export class GeoFormats {
  static sanitizeText(str) {
    return KmlConverter.sanitizeText(str);
  }

  static async parseCad(input, fileName = '', options = {}) {
    const DxfImporter = await getDxfImporter();
    return DxfImporter.parseCadFile(input, fileName, options);
  }

  static async toShapefileZip(features, projectName = 'conectemapas_export') {
    const ShapefileParser = await getShapefileParser();
    return ShapefileParser.exportToShapefileZip(features, projectName);
  }

  static async parseShapefile(input) {
    const ShapefileParser = await getShapefileParser();
    return ShapefileParser.parse(input);
  }

  static toGeoJSON(features, projectName = 'ConecteMapas') {
    return GeoJsonConverter.toGeoJSON(features, projectName);
  }

  static parseGeoJSON(geojson) {
    return GeoJsonConverter.parseGeoJSON(geojson);
  }

  static toKML(features, projectName = 'ConecteMapas') {
    return KmlConverter.toKML(features, projectName);
  }

  static parseKML(kmlText) {
    return KmlConverter.parseKML(kmlText);
  }

  static toGPX(features, projectName = 'ConecteMapas') {
    return GpxConverter.toGPX(features, projectName);
  }

  static parseGPX(gpxText) {
    return GpxConverter.parseGPX(gpxText);
  }

  static toCSV(features) {
    return CsvConverter.toCSV(features);
  }

  static parseCSV(csvText) {
    return CsvConverter.parseCSV(csvText);
  }

  static toWKT(feature) {
    return WktConverter.toWKT(feature);
  }

  static toCoordinateCSV(feature) {
    return CsvConverter.toCoordinateCSV(feature);
  }

  /**
   * Parser unificado e inteligente para arquivos importados
   * @param {File|FileList|Blob|ArrayBuffer|string} contentOrFile
   * @param {string} fileName
   * @param {Object} [options={}]
   */
  static async parseUploadedFile(contentOrFile, fileName = '', options = {}) {
    const isBlob = typeof Blob !== 'undefined' && contentOrFile instanceof Blob;
    const isFile = typeof File !== 'undefined' && contentOrFile instanceof File;
    const isFileList = typeof FileList !== 'undefined' && contentOrFile instanceof FileList;

    if (isFile || isFileList || isBlob || Array.isArray(contentOrFile)) {
      const name = (fileName || (isFile ? contentOrFile.name : '')).toLowerCase();
      if (
        name.endsWith('.zip') ||
        name.endsWith('.shp') ||
        name.endsWith('.dbf') ||
        isFileList ||
        Array.isArray(contentOrFile)
      ) {
        return this.parseShapefile(contentOrFile);
      }
    }

    const lowerName = fileName.toLowerCase();

    // AutoCAD DWG / DXF
    if (lowerName.endsWith('.dwg') || lowerName.endsWith('.dxf')) {
      const DxfImporter = await getDxfImporter();
      return DxfImporter.parseCadFile(contentOrFile, fileName, options);
    }

    if (lowerName.endsWith('.zip') || lowerName.endsWith('.shp') || lowerName.endsWith('.dbf')) {
      return this.parseShapefile(contentOrFile);
    }

    // Buffer com assinatura de DWG (AC10xx) ou cara de DXF
    if (contentOrFile instanceof ArrayBuffer || (typeof Uint8Array !== 'undefined' && contentOrFile instanceof Uint8Array)) {
      const inicio = new TextDecoder('ascii').decode(new Uint8Array(contentOrFile).slice(0, 100));
      if (/^AC1\d{3}|SECTION|HEADER|ENTITIES/.test(inicio)) {
        const DxfImporter = await getDxfImporter();
        return DxfImporter.parseCadFile(contentOrFile, fileName, options);
      }
    }

    const content = typeof contentOrFile === 'string'
      ? contentOrFile
      : (isBlob || isFile)
        ? await contentOrFile.text()
        : new TextDecoder('utf-8').decode(contentOrFile);

    // Detecção de DXF em texto plano
    if (content.includes('ENTITIES') && content.includes('SECTION')) {
      const DxfImporter = await getDxfImporter();
      return DxfImporter.parseDxf(content, options);
    }

    // GeoJSON ou Projeto ConecteMapas JSON
    if (lowerName.endsWith('.geojson') || lowerName.endsWith('.json') || content.trim().startsWith('{')) {
      try {
        const parsed = await geoWorkerClient.parseJSONAsync(content);
        if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
          return this.parseGeoJSON(parsed);
        }
        if (parsed.layers && parsed.features) {
          return parsed;
        }
      } catch (e) {
        throw new Error('Formato JSON / GeoJSON inválido: ' + e.message);
      }
    }

    // KML
    if (lowerName.endsWith('.kml') || content.includes('<kml')) {
      return this.parseKML(content);
    }

    // GPX
    if (lowerName.endsWith('.gpx') || content.includes('<gpx')) {
      return this.parseGPX(content);
    }

    // CSV
    if (lowerName.endsWith('.csv') || content.includes(';')) {
      return this.parseCSV(content);
    }

    throw new Error('Formato de arquivo não reconhecido. Suportamos AutoCAD (.dwg, .dxf), Shapefile (.zip/.shp/.dbf), GeoJSON, KML, GPX e CSV.');
  }
}
