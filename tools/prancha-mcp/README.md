# prancha-mcp

Servidor MCP que deixa o Claude **ver e editar a prancha real** (`PrintComposer`) do ConecteMapas.

Como funciona: sobe o `vite` do projeto (porta 5191), abre `harness.html` no Edge/Chrome sem tela
(via `playwright-core`, sem baixar navegador) e dirige `window.__prancha`. O harness monta o
compositor de verdade, sem login e sem nuvem.

## Instalar (uma vez)
```
cd tools/prancha-mcp && npm install
```
O `.mcp.json` na raiz já registra o servidor `prancha` para o Claude Code (aprove ao abrir o projeto).

## Ferramentas
`prancha_abrir`, `prancha_estado`, `prancha_item_detalhe`, `prancha_item_atualizar`, `prancha_item_inserir`,
`prancha_item_remover`, `prancha_selecionar`, `prancha_alinhar`, `prancha_papel`, `prancha_margens_abnt`,
`prancha_folhas`, `prancha_desfazer`, `prancha_refazer`, `prancha_capturar` (PNG de exportação ou tela),
`prancha_exportar_pdf`, `prancha_js` (depuração).

Variáveis: `PRANCHA_PORT`, `PRANCHA_URL` (usa um vite já rodando), `PRANCHA_SAIDA` (pasta das imagens).
Projeto próprio: `prancha_abrir` com `arquivo_projeto` apontando para um JSON `{projectName, layers, features}`.
