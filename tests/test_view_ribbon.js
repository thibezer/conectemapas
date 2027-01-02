import assert from 'assert';
import { VIEW_ITEM_IDS, buildDataTab, buildDisplayTab, buildProjectTab, computeViewState } from '../src/components/ViewRibbon.js';
import { buildModifyTab } from '../src/components/ModifyRibbon.js';

console.log('🧪 Iniciando testes das abas Projeto, Exibir e Dados da ribbon...');

const flat = (tab) => tab.grupos.flatMap(g => g.itens.flatMap(i => [i, ...(i.filhos || [])]));

// ---- Definição das abas ---------------------------------------------------
{
  const tabs = [buildProjectTab({ accountName: 'Ana' }), buildModifyTab(), buildDisplayTab(), buildDataTab()];
  assert.deepStrictEqual(tabs.map(t => t.id), ['projeto', 'modificar', 'exibir', 'dados']);

  const items = tabs.flatMap(flat);
  const ids = items.map(i => i.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'ids únicos em todas as abas (atualizarItem acha pelo id)');
  assert(items.every(i => i.rotulo), 'todo item tem rótulo');
  assert(items.filter(i => !i.id.startsWith('mod-copy-')).every(i => i.icone), 'todo botão (fora dos filhos de menu) tem ícone');

  for (const id of VIEW_ITEM_IDS) assert(ids.includes(id), `${id} existe em alguma aba`);
  console.log('✔ Definição das abas (ids únicos, rótulos, ícones) passou');
}

// ---- Conteúdo reorganizado ------------------------------------------------
{
  const projeto = flat(buildProjectTab()).map(i => i.id);
  for (const id of ['btn-open-project', 'btn-manual-save', 'btn-undo', 'btn-redo',
    'btn-open-print-composer', 'btn-open-share', 'btn-open-preferences', 'btn-open-account']) {
    assert(projeto.includes(id), `${id} na aba Projeto`);
  }
  const exibir = flat(buildDisplayTab()).map(i => i.id);
  for (const id of ['btn-fit', 'btn-toggle-snap', 'btn-toggle-layers', 'btn-toggle-table',
    'btn-toggle-labels', 'btn-toggle-popup', 'btn-canvas-quality']) {
    assert(exibir.includes(id), `${id} na aba Exibir`);
  }
  const dados = flat(buildDataTab()).map(i => i.id);
  for (const id of ['btn-open-import-export', 'btn-open-adv-search']) {
    assert(dados.includes(id), `${id} na aba Dados`);
  }
  assert.strictEqual(buildProjectTab({ accountName: 'Ana' }).grupos.at(-1).itens.at(-1).rotulo, 'Ana', 'botão da conta mostra o nome');
  assert.strictEqual(buildProjectTab().grupos.at(-1).itens.at(-1).rotulo, 'Entrar');

  // Todo toggle precisa de estado inicial explícito (o app é quem o define depois)
  for (const item of [...flat(buildProjectTab()), ...flat(buildDisplayTab()), ...flat(buildDataTab())].filter(i => i.tipo === 'toggle')) {
    assert.strictEqual(typeof item.ativo, 'boolean', `${item.id} começa com ativo definido`);
  }
  console.log('✔ Conteúdo das abas Projeto, Exibir e Dados passou');
}

// ---- Estado ---------------------------------------------------------------
{
  const vazio = computeViewState();
  assert.deepStrictEqual(Object.keys(vazio).sort(), [...VIEW_ITEM_IDS].sort(), 'estado cobre exatamente os botões de vista');
  assert.strictEqual(vazio['btn-undo'].disabled, true);
  assert.strictEqual(vazio['btn-redo'].disabled, true);
  assert.strictEqual(vazio['btn-toggle-snap'].ativo, false);
  assert.strictEqual(vazio['btn-toggle-popup'].ativo, false);
  assert.strictEqual(vazio['btn-toggle-popup'].rotulo, 'Balão: Off');

  const cheio = computeViewState({ history: { undo: 3, redo: 1 }, snap: true, popupEnabled: true, layersOpen: true, tableOpen: true });
  assert.strictEqual(cheio['btn-undo'].disabled, false);
  assert.strictEqual(cheio['btn-redo'].disabled, false);
  const desenhando = computeViewState({ history: { undo: 0, redo: 2 }, isDrawing: true });
  assert.strictEqual(desenhando['btn-undo'].disabled, false, 'desenhando: desfazer vértice fica habilitado');
  assert.strictEqual(desenhando['btn-redo'].disabled, true, 'desenhando: refazer do projeto fica bloqueado');
  for (const id of ['btn-toggle-snap', 'btn-toggle-popup', 'btn-toggle-layers', 'btn-toggle-table']) {
    assert.strictEqual(cheio[id].ativo, true, `${id} ativo`);
  }
  assert.strictEqual(cheio['btn-toggle-popup'].rotulo, 'Balão: On');
  assert.strictEqual(computeViewState({ snap: undefined })['btn-toggle-snap'].ativo, false, 'indefinido vira falso');
  console.log('✔ Estado dos botões de vista passou');
}

console.log('🎉 Testes das abas Projeto e Dados concluídos com sucesso!');
