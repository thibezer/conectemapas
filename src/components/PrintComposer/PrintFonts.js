/* ==========================================================================
   ConecteMapas - PrintFonts
   Responsabilidade Única: famílias de fonte da prancha. Uma lista só, usada pela tela
   (CSS), pelo desenho em canvas (rótulos do mapa, legenda) e pelo PDF.
   - Fontes de sistema: sem arquivo, cada uma com alternativas.
   - Fontes do Google: arquivos TTF locais em `public/fonts` (declarados em `fonts.css`).
     Os mesmos arquivos servem à tela/canvas e são embutidos no PDF (jsPDF), então o
     texto sai igual nos três lugares. Duas espessuras: normal (400) e negrito (700).
   ========================================================================== */

/** Fontes de sistema (`pdf`: fonte padrão do PDF mais próxima) */
const SYSTEM = {
  sans: { label: 'Sem serifa (Arial)', css: 'Arial, Helvetica, sans-serif', pdf: 'helvetica' },
  condensed: { label: 'Condensada', css: '"Arial Narrow", "Roboto Condensed", "Helvetica Neue Condensed", Arial, sans-serif', pdf: 'helvetica' },
  rounded: { label: 'Arredondada', css: '"Trebuchet MS", "Segoe UI", Verdana, sans-serif', pdf: 'helvetica' },
  serif: { label: 'Com serifa', css: 'Georgia, "Times New Roman", serif', pdf: 'times' },
  mono: { label: 'Monoespaçada', css: '"Courier New", Consolas, monospace', pdf: 'courier' },
  verdana: { label: 'Verdana', css: 'Verdana, Geneva, sans-serif', pdf: 'helvetica' },
  tahoma: { label: 'Tahoma', css: 'Tahoma, Geneva, sans-serif', pdf: 'helvetica' },
  calibri: { label: 'Calibri', css: 'Calibri, Carlito, "Segoe UI", sans-serif', pdf: 'helvetica' },
  segoe: { label: 'Segoe UI', css: '"Segoe UI", "Helvetica Neue", Arial, sans-serif', pdf: 'helvetica' },
  times: { label: 'Times New Roman', css: '"Times New Roman", Times, serif', pdf: 'times' },
  georgia: { label: 'Georgia', css: 'Georgia, "Times New Roman", serif', pdf: 'times' },
  palatino: { label: 'Palatino', css: '"Palatino Linotype", Palatino, "Book Antiqua", serif', pdf: 'times' },
  courier: { label: 'Courier New', css: '"Courier New", Courier, monospace', pdf: 'courier' },
  impact: { label: 'Impact', css: 'Impact, "Arial Narrow Bold", sans-serif', pdf: 'helvetica' }
};

/** Fontes do Google (`file`: prefixo dos arquivos em public/fonts; `generic`: alternativa se não carregar) */
const GOOGLE = {
  roboto: { label: 'Roboto (Google)', family: 'Roboto', file: 'roboto', generic: 'sans-serif' },
  opensans: { label: 'Open Sans (Google)', family: 'Open Sans', file: 'opensans', generic: 'sans-serif' },
  montserrat: { label: 'Montserrat (Google)', family: 'Montserrat', file: 'montserrat', generic: 'sans-serif' },
  lato: { label: 'Lato (Google)', family: 'Lato', file: 'lato', generic: 'sans-serif' },
  oswald: { label: 'Oswald, condensada (Google)', family: 'Oswald', file: 'oswald', generic: 'sans-serif' },
  merriweather: { label: 'Merriweather, serifa (Google)', family: 'Merriweather', file: 'merriweather', generic: 'serif' },
  playfair: { label: 'Playfair Display, serifa (Google)', family: 'Playfair Display', file: 'playfair', generic: 'serif' },
  inter: { label: 'Inter (Google)', family: 'Inter', file: 'inter', generic: 'sans-serif' },
  firacode: { label: 'Fira Code, mono (Google)', family: 'Fira Code', file: 'firacode', generic: 'monospace' },
  sourcecode: { label: 'Source Code Pro, mono (Google)', family: 'Source Code Pro', file: 'sourcecode', generic: 'monospace' }
};

export const FONT_FAMILIES = {
  ...SYSTEM,
  ...Object.fromEntries(Object.entries(GOOGLE).map(([id, g]) => [id, {
    label: g.label,
    css: `"${g.family}", ${g.generic}`,
    pdf: id,
    google: true
  }]))
};

export const DEFAULT_FONT = 'sans';

const WEIGHTS = [400, 700];
const fontUrl = (file, weight) => new URL(`./fonts/${file}-${weight}.ttf`, document.baseURI).href;

let loadPromise = null;
const pdfData = new Map(); // `${id}-${peso}` -> string binária do TTF
let pdfPromise = null;

export const PrintFonts = {
  /** Chave conhecida (ou a padrão) */
  normalize(id) {
    return Object.prototype.hasOwnProperty.call(FONT_FAMILIES, id) ? id : DEFAULT_FONT;
  },

  /** Pilha CSS para `font` do canvas e `font-family` da tela */
  css(id) {
    return FONT_FAMILIES[this.normalize(id)].css;
  },

  list() {
    return Object.entries(FONT_FAMILIES).map(([id, f]) => ({ id, label: f.label }));
  },

  /**
   * Carrega as fontes do Google na tela (necessário antes de desenhar em canvas).
   * Uma vez só; devolve a mesma promessa depois. Nunca rejeita: sem a fonte, vale a alternativa.
   */
  ensureLoaded() {
    if (loadPromise) return loadPromise;
    if (typeof document === 'undefined' || !document.fonts?.load) return (loadPromise = Promise.resolve());
    const jobs = [];
    Object.values(GOOGLE).forEach(g => WEIGHTS.forEach(w => {
      jobs.push(document.fonts.load(`${w === 700 ? 'bold ' : ''}16px "${g.family}"`).catch(() => {}));
    }));
    loadPromise = Promise.all(jobs).then(() => {});
    return loadPromise;
  },

  /** Entrada da lista a partir do 1º nome de uma pilha CSS (ex.: `roboto`), ou null */
  byCssName(name) {
    const n = String(name || '').replace(/['"]/g, '').trim().toLowerCase();
    for (const [id, f] of Object.entries(FONT_FAMILIES)) {
      if (f.google && GOOGLE[id].family.toLowerCase() === n) return { id, ...f };
    }
    return null;
  },

  /** Baixa os TTF do Google (uma vez) para o PDF poder embuti-los */
  preloadForPdf() {
    if (pdfPromise) return pdfPromise;
    const toBinary = (buf) => {
      const u8 = new Uint8Array(buf);
      let s = '';
      for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
      return s;
    };
    const jobs = [];
    Object.entries(GOOGLE).forEach(([id, g]) => WEIGHTS.forEach(w => {
      jobs.push(fetch(fontUrl(g.file, w))
        .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then(buf => { pdfData.set(`${id}-${w}`, toBinary(buf)); })
        .catch(() => {})); // sem o arquivo, o PDF usa Helvetica
    }));
    pdfPromise = Promise.all(jobs).then(() => {});
    return pdfPromise;
  },

  /**
   * Registra no jsPDF a fonte do Google `id` (só uma vez por PDF) e devolve o nome para `setFont`,
   * ou null se os arquivos não estão disponíveis (aí vale Helvetica).
   */
  registerInPdf(pdf, id) {
    const regular = pdfData.get(`${id}-400`);
    if (!regular) return null;
    pdf.__cmFonts = pdf.__cmFonts || new Set();
    if (!pdf.__cmFonts.has(id)) {
      const bold = pdfData.get(`${id}-700`) || regular;
      pdf.addFileToVFS(`${id}-400.ttf`, btoa(regular));
      pdf.addFont(`${id}-400.ttf`, id, 'normal');
      pdf.addFont(`${id}-400.ttf`, id, 'italic');
      if (bold !== regular) pdf.addFileToVFS(`${id}-700.ttf`, btoa(bold));
      pdf.addFont(bold === regular ? `${id}-400.ttf` : `${id}-700.ttf`, id, 'bold');
      pdf.addFont(bold === regular ? `${id}-400.ttf` : `${id}-700.ttf`, id, 'bolditalic');
      pdf.__cmFonts.add(id);
    }
    return id;
  }
};
