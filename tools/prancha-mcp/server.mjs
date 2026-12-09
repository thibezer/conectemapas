#!/usr/bin/env node
/* Servidor MCP da prancha do ConecteMapas.
   Sobe o vite do projeto (ou usa PRANCHA_URL), abre o harness no Edge/Chrome sem tela
   e deixa o Claude ver (PNG) e editar a prancha real (PrintComposer). */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { chromium } from 'playwright-core';
import { z } from 'zod';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..', '..');
const PORTA = Number(process.env.PRANCHA_PORT || 5191);
const URL_BASE = process.env.PRANCHA_URL || `http://localhost:${PORTA}`;
const SAIDA = process.env.PRANCHA_SAIDA || path.join(os.tmpdir(), 'prancha-mcp');
fs.mkdirSync(SAIDA, { recursive: true });

const CANAIS = ['msedge', 'chrome'];
let vite = null;
let browser = null;
let page = null;

const log = (...a) => console.error('[prancha-mcp]', ...a);
const dorme = (ms) => new Promise(r => setTimeout(r, ms));

async function servidorNoAr() {
  try { return (await fetch(`${URL_BASE}/tools/prancha-mcp/harness.html`)).ok; } catch { return false; }
}

async function garantirServidor() {
  if (await servidorNoAr()) return;
  if (process.env.PRANCHA_URL) throw new Error(`PRANCHA_URL (${URL_BASE}) não respondeu.`);
  log('subindo vite na porta', PORTA);
  const bin = path.join(RAIZ, 'node_modules', 'vite', 'bin', 'vite.js');
  vite = spawn(process.execPath, [bin, '--port', String(PORTA), '--strictPort', '--host', 'localhost'], { cwd: RAIZ, stdio: ['ignore', 'ignore', 'pipe'] });
  vite.stderr.on('data', d => log('vite:', String(d).trim()));
  let saiu = null;
  vite.on('exit', (code) => { saiu = code ?? -1; vite = null; });
  for (let i = 0; i < 80; i++) {
    if (await servidorNoAr()) return;
    if (saiu !== null) throw new Error(`O vite encerrou (código ${saiu}). A porta ${PORTA} pode estar ocupada: defina PRANCHA_PORT.`);
    await dorme(500);
  }
  throw new Error('O vite não subiu em 40 s.');
}

let abrindo = null;
function garantirPagina() {
  if (page && !page.isClosed()) return Promise.resolve(page);
  abrindo ??= abrirPagina().finally(() => { abrindo = null; });
  return abrindo;
}

async function abrirPagina() {
  await garantirServidor();
  if (!browser) {
    let ultimoErro;
    for (const channel of CANAIS) {
      try { browser = await chromium.launch({ channel, headless: true }); break; } catch (e) { ultimoErro = e; }
    }
    if (!browser) throw new Error(`Nenhum Edge/Chrome encontrado: ${ultimoErro?.message}`);
    browser.on('disconnected', () => { browser = null; page = null; });
  }
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  page = await ctx.newPage();
  page.on('pageerror', e => log('erro na página:', e.message));
  page.on('console', m => { if (m.type() === 'error') log('console:', m.text()); });
  await page.goto(`${URL_BASE}/tools/prancha-mcp/harness.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__pranchaPronto === true, null, { timeout: 60000 });
  return page;
}

/** Chama `window.__prancha[metodo](...args)` no navegador */
async function api(metodo, ...args) {
  const p = await garantirPagina();
  return p.evaluate(async ({ metodo, args }) => window.__prancha[metodo](...args), { metodo, args });
}

const texto = (obj) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : (JSON.stringify(obj, null, 2) ?? 'ok (sem retorno)') }] });
const falha = (e) => ({ isError: true, content: [{ type: 'text', text: `Erro: ${e?.message || e}` }] });
const seguro = (fn) => async (args) => { try { return await fn(args || {}); } catch (e) { return falha(e); } };

const TIPOS_ITEM = ['map', 'inset_map', 'north_arrow', 'scale_bar', 'legend', 'title_block', 'table_vertices', 'drawing', 'image', 'label', 'text_block'];
const PAPEIS = ['A4_L', 'A4_P', 'A3_L', 'A3_P', 'A2_L', 'A2_P', 'A1_L', 'A1_P', 'A0_L', 'A0_P'];

const server = new McpServer({ name: 'prancha-conectemapas', version: '0.1.0' });

server.tool('prancha_abrir',
  'Abre o compositor de prancha real num navegador sem tela. Sem argumentos usa um projeto de amostra. Aceita um JSON {projectName, layers, features}.',
  { arquivo_projeto: z.string().optional().describe('Caminho de um JSON {projectName, layers, features}'), mapa_base: z.string().optional().describe("Chave do mapa base (padrão 'none'; satelite/osm dependem de internet)") },
  seguro(async ({ arquivo_projeto, mapa_base }) => {
    const projeto = arquivo_projeto ? JSON.parse(fs.readFileSync(arquivo_projeto, 'utf8')) : undefined;
    return texto(await api('abrir', { projeto, basemap: mapa_base || 'none', limparStorage: !process.env.PRANCHA_URL }));
  }));

server.tool('prancha_estado',
  'Estado atual: papel, pranchas, itens (id, tipo, posição e tamanho em mm), seleção, guias e histórico.', {},
  seguro(async () => texto(await api('estado'))));

server.tool('prancha_item_detalhe', 'Todas as propriedades de um item.', { id: z.string() },
  seguro(async ({ id }) => texto(await api('detalheItem', id))));

server.tool('prancha_item_atualizar',
  'Altera propriedades de um item (x, y, width, height, rotation, locked, e as específicas do tipo). Entra no histórico (desfazer).',
  { id: z.string(), props: z.record(z.any()) },
  seguro(async ({ id, props }) => texto(await api('atualizarItem', id, props))));

server.tool('prancha_item_inserir',
  'Insere um item. Tipos: map, inset_map, north_arrow, scale_bar, legend, title_block, table_vertices, drawing, image, label, text_block. Posição (x, y em mm) e tamanho (largura, altura em mm) são opcionais e independentes; props sobrescreve.',
  { tipo: z.enum(TIPOS_ITEM), x: z.number().optional(), y: z.number().optional(), largura: z.number().optional(), altura: z.number().optional(), props: z.record(z.any()).optional() },
  seguro(async ({ tipo, x, y, largura, altura, props }) => {
    const rect = largura && altura ? { x: x ?? 20, y: y ?? 20, width: largura, height: altura } : null;
    const geo = {};
    if (!rect) { if (x !== undefined) geo.x = x; if (y !== undefined) geo.y = y; if (largura) geo.width = largura; if (altura) geo.height = altura; }
    const todas = { ...geo, ...(props || {}) };
    return texto(await api('inserirItem', tipo, rect, Object.keys(todas).length ? todas : undefined));
  }));

server.tool('prancha_item_remover', 'Remove um item.', { id: z.string() },
  seguro(async ({ id }) => texto(await api('removerItem', id))));

server.tool('prancha_selecionar', 'Seleciona itens (lista de ids; vazio limpa).', { ids: z.array(z.string()) },
  seguro(async ({ ids }) => texto(await api('selecionar', ids))));

server.tool('prancha_alinhar',
  'Alinha ou distribui os itens indicados (ou a seleção atual).',
  { acao: z.enum(['esquerda', 'centroH', 'direita', 'topo', 'centroV', 'base', 'distribuirH', 'distribuirV']), ids: z.array(z.string()).optional() },
  seguro(async ({ acao, ids }) => texto(await api('alinhar', acao, ids))));

server.tool('prancha_papel', 'Troca o tamanho do papel (A4_L, A4_P, A3_L, A3_P, A2_L, A2_P, A1_L, A1_P, A0_L, A0_P).',
  { id: z.enum(PAPEIS) }, seguro(async ({ id }) => texto(await api('papel', id))));

server.tool('prancha_margens_abnt', 'Liga/desliga as margens ABNT.', { ligado: z.boolean() },
  seguro(async ({ ligado }) => texto(await api('margensAbnt', ligado))));

server.tool('prancha_folhas',
  'Gerencia as folhas (pranchas) do projeto: listar, criar, trocar, duplicar (a atual) ou excluir.',
  { acao: z.enum(['listar', 'criar', 'trocar', 'duplicar', 'excluir']), id: z.string().optional(), nome: z.string().optional(), papel: z.enum(PAPEIS).optional(), modelo: z.string().optional() },
  seguro(async ({ acao, id, nome, papel, modelo }) => {
    if ((acao === 'trocar' || acao === 'excluir') && !id) throw new Error(`A ação "${acao}" exige o id da folha (veja "listar").`);
    return texto(await api('pranchas', acao, { id, nome, papel, modelo }));
  }));

server.tool('prancha_desfazer', 'Desfaz a última alteração.', {}, seguro(async () => texto(await api('desfazer'))));
server.tool('prancha_refazer', 'Refaz a alteração desfeita.', {}, seguro(async () => texto(await api('refazer'))));

server.tool('prancha_capturar',
  'Devolve uma imagem da prancha. modo "exportacao" (padrão) renderiza como o PNG/PDF do app; modo "tela" é um screenshot do editor completo.',
  { modo: z.enum(['exportacao', 'tela']).optional(), dpi: z.number().min(30).max(300).optional() },
  seguro(async ({ modo = 'exportacao', dpi = 80 }) => {
    const p = await garantirPagina();
    let b64; let nota = '';
    if (modo === 'tela') {
      await api('aguardarMapas');
      b64 = (await p.screenshot({ type: 'png' })).toString('base64');
    } else {
      const r = await api('renderizarPng', dpi);
      b64 = r.dataUrl.split(',')[1];
      nota = `${r.largura}x${r.altura}px${r.usouFallback ? ' (mapa base dispensado por CORS)' : ''}`;
    }
    const arq = path.join(SAIDA, `prancha_${Date.now()}.png`);
    fs.writeFileSync(arq, Buffer.from(b64, 'base64'));
    return { content: [{ type: 'image', data: b64, mimeType: 'image/png' }, { type: 'text', text: `${nota} salvo em ${arq}`.trim() }] };
  }));

server.tool('prancha_exportar_pdf', 'Gera o PDF vetorial da folha ativa e grava no caminho indicado.',
  { caminho: z.string().optional(), dpi: z.number().min(72).max(300).optional() },
  seguro(async ({ caminho, dpi = 150 }) => {
    const r = await api('exportarPdf', dpi);
    const arq = caminho ? path.resolve(caminho) : path.join(SAIDA, `prancha_${Date.now()}.pdf`);
    if (path.extname(arq).toLowerCase() !== '.pdf') throw new Error('O caminho deve terminar em .pdf');
    fs.mkdirSync(path.dirname(arq), { recursive: true });
    fs.writeFileSync(arq, Buffer.from(r.base64, 'base64'));
    return texto({ arquivo: arq, bytes: fs.statSync(arq).size, mapaBaseDispensado: r.usouFallback });
  }));

server.tool('prancha_exportar_json',
  'Grava a folha ativa num arquivo .json que o app importa em Pranchas > Importar prancha (.json).',
  { caminho: z.string().optional() },
  seguro(async ({ caminho }) => {
    const dados = await api('exportarFolha');
    const arq = caminho ? path.resolve(caminho) : path.join(SAIDA, `prancha_${Date.now()}.json`);
    if (path.extname(arq).toLowerCase() !== '.json') throw new Error('O caminho deve terminar em .json');
    fs.mkdirSync(path.dirname(arq), { recursive: true });
    fs.writeFileSync(arq, JSON.stringify(dados, null, 2));
    return texto({ arquivo: arq, itens: dados.items.length, nome: dados.name });
  }));

server.tool('prancha_importar_json',
  'Importa um arquivo .json de prancha (exportado pelo app ou por prancha_exportar_json) como nova folha.',
  { arquivo: z.string() },
  seguro(async ({ arquivo }) => texto(await api('importarFolha', JSON.parse(fs.readFileSync(arquivo, 'utf8'))))));

server.tool('prancha_js',
  'Saída de emergência: executa JavaScript na página do harness (acesso a window.__prancha). Só para depuração.',
  { codigo: z.string() },
  seguro(async ({ codigo }) => {
    const p = await garantirPagina();
    return texto(await p.evaluate((c) => (0, eval)(c), codigo));
  }));

async function encerrar() {
  try { await browser?.close(); } catch { /* já fechado */ }
  try { vite?.kill(); } catch { /* já encerrado */ }
  process.exit(0);
}
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);
process.stdin.on('close', encerrar);

await server.connect(new StdioServerTransport());
log('pronto');
