/* Teste de fumaça do servidor MCP da prancha (tools/prancha-mcp): sobe o servidor de verdade,
   abre o compositor no navegador sem tela e exercita as ferramentas principais.
   Pula (sem falhar) se `npm install` não foi feito em tools/prancha-mcp ou se não há Edge/Chrome. */
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mcp = path.join(raiz, 'tools', 'prancha-mcp');
if (!fs.existsSync(path.join(mcp, 'node_modules', '@modelcontextprotocol'))) {
  console.log('PULADO: rode "npm install" em tools/prancha-mcp para habilitar este teste.');
  process.exit(0);
}

const sdk = (p) => import(pathToFileURL(path.join(mcp, 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', p)).href);
const { Client } = await sdk('client/index.js');
const { StdioClientTransport } = await sdk('client/stdio.js');

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(mcp, 'server.mjs')],
  env: { ...process.env, PRANCHA_PORT: '5193' },
  cwd: raiz,
  stderr: 'pipe'
});
const client = new Client({ name: 'teste-fumaca', version: '1.0.0' });
const saidaJson = path.join(process.env.TEMP || process.env.TMPDIR || raiz, `prancha_fumaca_${Date.now()}.json`);
const saida = path.join(process.env.TEMP || process.env.TMPDIR || raiz, `prancha_fumaca_${Date.now()}.pdf`);

async function chamar(nome, args = {}) {
  const r = await client.callTool({ name: nome, arguments: args });
  return { erro: !!r.isError, c: r.content, texto: r.content.find(x => x.type === 'text')?.text ?? '' };
}
const json = (r) => JSON.parse(r.texto);

try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  const nomes = tools.map(t => t.name);
  for (const n of ['prancha_abrir', 'prancha_capturar', 'prancha_item_inserir', 'prancha_item_remover', 'prancha_folhas', 'prancha_js']) {
    assert.ok(nomes.includes(n), `ferramenta ausente: ${n}`);
  }

  // Abrir (sobe vite + navegador); se não há Edge/Chrome, pula
  const ab = await chamar('prancha_abrir');
  if (ab.erro && /Nenhum Edge\/Chrome/.test(ab.texto)) { console.log('PULADO: sem Edge/Chrome.'); process.exit(0); }
  assert.ok(!ab.erro, ab.texto);
  const estado = json(ab);
  assert.ok(estado.itens.length >= 5, 'prancha padrão deve ter itens');

  // Inserir com posição parcial (só x/y) e atualizar
  const ins = await chamar('prancha_item_inserir', { tipo: 'label', x: 50, y: 60 });
  assert.ok(!ins.erro, ins.texto);
  const novo = json(ins);
  assert.strictEqual(novo.x, 50);
  assert.strictEqual(novo.y, 60);
  const atu = await chamar('prancha_item_atualizar', { id: novo.id, props: { x: 70 } });
  assert.strictEqual(json(atu).x, 70);

  // Validações
  assert.ok((await chamar('prancha_item_atualizar', { id: novo.id, props: { type: 'x' } })).erro, 'não pode trocar type');
  assert.ok((await chamar('prancha_item_remover', { id: 'nao-existe' })).erro, 'remover inexistente deve falhar');
  assert.ok((await chamar('prancha_folhas', { acao: 'excluir' })).erro, 'excluir sem id deve falhar');
  const tipoRuim = await chamar('prancha_item_inserir', { tipo: 'northarrow' }).catch(e => ({ erro: true, texto: e.message }));
  assert.ok(tipoRuim.erro, 'tipo inexistente deve ser recusado');

  // Remover + desfazer
  const rem = await chamar('prancha_item_remover', { id: novo.id });
  assert.ok(!rem.erro && json(rem).removido === novo.id, rem.texto);
  const des = await chamar('prancha_desfazer');
  assert.ok(json(des).itens.some(i => i.id === novo.id), 'desfazer deve restaurar o item');

  // prancha_js sem retorno não pode quebrar a resposta
  const js = await chamar('prancha_js', { codigo: 'var x = 1;' });
  assert.ok(!js.erro, js.texto);

  // Exportar a folha em .json e importar como folha nova (ids novos, original intacto)
  const ex = await chamar('prancha_exportar_json', { caminho: saidaJson });
  assert.ok(!ex.erro, ex.texto);
  const arqJson = JSON.parse(fs.readFileSync(saidaJson, 'utf8'));
  assert.strictEqual(arqJson.formato, 'conectemapas-prancha');
  const itensAntes = json(await chamar('prancha_estado')).itens.length;
  const im = await chamar('prancha_importar_json', { arquivo: saidaJson });
  assert.ok(!im.erro, im.texto);
  const depois = json(await chamar('prancha_folhas', { acao: 'listar' }));
  assert.strictEqual(depois.pranchas.length, 2, 'importar deve criar uma folha nova');
  assert.strictEqual(depois.itens.length, itensAntes, 'a folha importada deve ter os mesmos itens');
  fs.writeFileSync(saidaJson, JSON.stringify({ formato: 'outro' }));
  assert.ok((await chamar('prancha_importar_json', { arquivo: saidaJson })).erro, 'arquivo inválido deve ser recusado');

  // Captura e PDF
  const cap = await chamar('prancha_capturar', { dpi: 40 });
  const img = cap.c.find(x => x.type === 'image');
  assert.ok(img && Buffer.from(img.data, 'base64').subarray(1, 4).toString() === 'PNG', 'captura deve ser PNG');
  const pdf = await chamar('prancha_exportar_pdf', { caminho: saida, dpi: 72 });
  assert.ok(!pdf.erro, pdf.texto);
  assert.strictEqual(fs.readFileSync(saida).subarray(0, 4).toString(), '%PDF');
  assert.ok((await chamar('prancha_exportar_pdf', { caminho: saida + '.txt' })).erro, 'caminho sem .pdf deve falhar');

  console.log('MCP da prancha: fumaça OK');
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  try { fs.rmSync(saida, { force: true }); fs.rmSync(saidaJson, { force: true }); } catch { /* ignora */ }
  try { await client.close(); } catch { /* ignora */ }
  process.exit(process.exitCode || 0);
}
