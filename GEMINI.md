# Regras Arquiteturais e Padrões ConecteMapas (GEMINI.md)

Este documento registra as decisões de engenharia, arquitetura e salvaguardas contra regressões no projeto **ConecteMapas**.

---

## 1. Persistência de Dados e Ciclo de Vida do Estado (StorageService)
- **Nunca fazer fallback para mock quando o array estiver vazio (`[]`)**:
  - `Array.isArray(saved.features)` deve ser respeitado diretamente. Se o usuário apagou tudo ou carregou um projeto limpo, o estado deve permanecer `[]`, e não voltar aos `DEFAULT_FEATURES`.
- **Persistência Dupla Local**:
  - Manter gravação síncrona no `LocalStorage` para velocidade e assíncrona no `IndexedDB` para resiliência de grandes volumes geodésicos.
- **Normalização de Coordenadas Leaflet**:
  - O Leaflet (`L.polygon`, `L.polyline`) exige tuplas de números `[lat, lng]`.
  - Ao desserializar ou carregar dados, sempre normalizar objetos `{lat, lng}` para `[lat, lng]`.

---

## 2. Ferramentas CAD e Mapa (`CanvasMapEngine` + `<ui-canvas-cad>`)
- O motor antigo (`MapEngine`, `DrawingEngine`, `FeatureRenderer`...) foi removido. Renderização, culling/clusters, hit-test, seleção, popup, snap, edição de vértices, ferramentas de desenho, medição, divisão e conta-gotas pertencem ao componente; o `CanvasMapEngine` só traduz feições do app e eventos `cad-*` em callbacks.
- **Ordem ao concluir uma forma** (`cad-feicao-criada`, medição, divisão, conta-gotas, laço): primeiro limpar a ferramenta e voltar para `'select'`, só então chamar `onFeatureCreated`/`onFeatureSplit`/`onEyedropperSampled`. Quem escuta a seleção precisa ver o mapa sem ferramenta ativa (o HUD de seleção some enquanto se desenha).
- **O componente não grava nada**: a feição que ele cria é removida dele e entregue ao app, que define id, nome, modal e persistência; o estado volta ao componente por `renderFeatures`/`addFeature`.
- **Seleção múltipla**: `onFeatureSelected` só com no máximo 1 feição; `onFeaturesSelected` sempre. Sincronização do `<ui-camadas>`: ao definir seleções, atualizar `uiCamadas.lastClickedFeatureId` (âncora do <kbd>Shift</kbd>) e resolver as feições a partir de `panel.features` filtrando por `newIds`.
- **Sincronização incremental**: `renderFeatures` só envia o que mudou (referência da feição, cor/bloqueio da camada, vínculo oficial × prévia). Camada ainda desconhecida: `definirFeicoes`; as demais recebem **um** `aplicarLote` por camada (remover + adicionar só as mudadas; adicionar id existente mantém a posição). Nunca voltar a um laço de `adicionarFeicao`/`removerFeicao` nem redefinir a camada inteira por causa de muitas mudanças (convertia todas as feições da camada). Feição que muda de camada sai da origem por `aplicarLote` e `_syncLayer` só remove o que ainda está registrado naquela camada (a ordem das camadas no laço não pode apagar o registro).
- **Oculta ≠ excluída**: `visible:false` vira `oculta: true` no componente (não desenha nem seleciona, mas continua existindo, editável e nos pares oficial × prévia); `excluida` é só para `is_deleted`/`_deleted`/`deleted_at`.
- **Sanitização de coordenadas** (`FeatureGeometryUtils.normalizeCoordinates` + normalização do componente): `NaN`/`Infinity` e geometrias degeneradas (polígono < 3 vértices, linha < 2) são descartados antes de chegar ao mapa. O componente também recusa (0, 0) exato.
- **Atalhos**: o app trata a tecla <kbd>S</kbd> (o `CanvasMapEngine` chama `definirAtalhoSnap(false)`); <kbd>Enter</kbd>, <kbd>Esc</kbd>, <kbd>Backspace</kbd>/<kbd>Ctrl+Z</kbd> durante o desenho são do componente, e o app ignora Delete/Backspace enquanto `mapEngine.isDrawing`.
- **Blocos urbanos (Estúdio Urbano)**: `faixa`, `vegetacao` e `rua` são blocos paramétricos **definidos no app** (JSON em `UrbanBlocks.js`) e executados pelo motor de blocos do kit. O kit traz só o motor (parâmetros, ações, regeração) e **nenhum bloco pronto**: o que é rua, faixa ou planta é do app. O kit regera e o app persiste em `UrbanToolController.persistBlock`. Quadra/lotes e placa ainda não usam o motor (`UrbanParametricSync`). **Nunca mover o mestre de um bloco para outra camada pelo motor** (`_pushFeature` remove e adiciona: o kit apaga os membros); por isso o eixo da rua só muda de estilo ao alternar "eixo tracejado". Membros antigos da rua (sem `grupo_gerado`) têm as propriedades derivadas soltas em `_toFeicao` (`dropLegacyDerived`), senão a 1ª regeração as manteria velhas.
---

## 3. Gestão de Teclas e Atalhos de Teclado
- **Proteção contra Modificadores Globais**:
  - Listeners de atalhos de ferramentas simples (`A`, `L`, `P`, `V`, `Z`, `S`) **NUNCA** devem interceptar teclas se `e.ctrlKey`, `e.metaKey` ou `e.altKey` estiverem ativos:
    ```javascript
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    ```
  - Preservar sempre os comandos do sistema e da aplicação:
    - <kbd>Ctrl+Z</kbd>: Desfazer vértice (durante desenho) ou desfazer feição (mapa geral).
    - <kbd>Ctrl+Y</kbd> / <kbd>Ctrl+Shift+Z</kbd>: Refazer ação.
    - <kbd>Ctrl+S</kbd>: Salvar projeto no banco local.
    - <kbd>Ctrl+K</kbd>: Focar na busca da tabela de atributos.

---

## 4. UI e Web Components (`ui-components-kit`)
- **Arquitetura SRP**:
  - Cada modal, toolbar, header e painel possui seu respectivo arquivo `.js` e `.css` isolados (ex: `HeaderBar.js` + `HeaderBar.css`, `LayerPanel.js` + `LayerPanel.css`).
- **Botões e Modais**:
  - Em barras, tabelas e cabeçalhos, sempre usar `<ui-botao-primario inline>`.
- **Cabeçalhos de Cards e Modais**:
  - Definidos globalmente em `src/styles/theme.css` via `::part(cabecalho)`, `::part(titulo)`, `::part(fechar)`, `::part(corpo)` e `::part(rodape)` (sem injetar `<style>` no Shadow DOM).
  - Baixos (`min-height: 36px`, `padding: 4px 16px`, `box-sizing: border-box`, título `13.5px`), alinhados exatamente às margens horizontais do conteúdo (`16px`; em janelas com `corpo` sem padding, usar o mesmo recuo lateral do miolo).
  - Títulos curtos, claros e em texto simples — proibido emojis, ícones decorativos ou termos supérfluos no título.
- **Conteúdo dos Cards e Modais**:
  - Mesmo padrão de texto do cabeçalho: claro, curto e sem emojis ou subtítulos desnecessários.
  - Muitos botões de escolha única devem virar lista flutuante (`<ui-lista-flutuante>`).
  - Não criar cards dentro de outros cards (evitar caixas com fundo/borda aninhadas dentro do modal).
  - Evitar linhas divisórias entre seções (`border-top`); usar espaçamento harmônico maior (`gap: 24px`).
- **Acessibilidade**:
  - Evitar `<label>` solto sem vínculo `for="id"`. Usar `<span class="...">` ou os atributos embutidos dos Web Components (`label="..."`).

---

## 5. Colaboração em Tempo Real (Nuvem PHP/MySQL)
- **Cursor por revisão, nunca por relógio**:
  - Toda escrita (`sync_deltas`, `save_all`, camadas alteradas em `save_metadata`) chama `nextRevision()` dentro da transação; as linhas gravadas recebem essa `rev`.
  - `pull_changes` usa `sinceRev`/`sinceId` (cursor `(rev, id)` persistido em `cm_sync_cursor_<projeto>`). Não reintroduzir `updated_at > since`: empata no mesmo segundo, depende do fuso PHP x MySQL e perde linhas após o `LIMIT`.
- **Edição local vence enquanto não confirmada**:
  - `StorageService.hasPendingLocalChange(id)` (fila de debounce, envio em andamento ou pendência offline) impede que um pull sobrescreva a feição; o cursor fica retido antes dela.
  - Nunca limpar `_dirtyFeatures` ao aplicar alterações remotas.
- **Envio serializado**: toda escrita em nuvem passa por `_enqueuePush` (um POST por vez, na ordem). Falhas vão para `cm_pending_deltas_<projeto>` e são mescladas no próximo envio.
- **`keepalive` só abaixo de 64 KB** (`_postJson`); acima disso o navegador rejeita a requisição.
- **`save_all` não poda por padrão**: só marca ausentes como excluídas com `prune: true`, e respeita `baseRev` para não sobrescrever edições de outros operadores.
- **Presença**: o pull (≈1 s, aba visível) envia nome/cor/cursor e recebe os demais operadores ativos (`cm_presence`). Nomes remotos são sempre escapados antes de ir ao DOM.
- **Salvamento em lote** (desempenho): nunca fazer laço de `app.saveFeature`/`app.removeFeature` para várias feições. Use `app.saveFeaturesBulk(feições)` e `app.removeFeaturesBulk(ids)` (uma gravação de fila, tombstones e IndexedDB, um único `saveMetadata`). `saveFeature` avulso usa `saveMetadata(false)` (debounce). Tombstones ficam em cache em `LocalStore` (gravação única por lote); não reintroduzir `JSON.parse` do localStorage por feição.
- **Metadados**: `saveMetadata` só regrava as camadas no IndexedDB quando mudaram, e `save_metadata` só vai à nuvem quando nome/descrição/mapa-base/camadas mudaram (assinatura do último envio confirmado). `sync_deltas` só recalcula `feature_count` quando há exclusão ou feição nova/ressuscitada.
- **Desfazer/Refazer**: `ShortcutsController.restoreSnapshot` reaproveita a referência das feições inalteradas; sem isso o `applyDiff` (por referência) reenviaria o projeto inteiro. O snapshot (`takeSnapshot`) é um JSON **por feição**, e a feição que não mudou reaproveita a mesma string do passo anterior (50 mil feições: ~470 MB de histórico viraram ~32 MB; `pushHistory` ~300 ms → ~25 ms). A detecção compara campos por identidade (e `style`/`properties` campo a campo) contra uma cópia rasa: não mutar o interior de `coordinates` no lugar (gerar array novo), senão o histórico não vê a mudança. O snapshot continua cópia profunda, porque várias telas ainda atribuem campos da feição no lugar depois do `pushHistory`.
- **Rajada de eventos remotos**: `handleCollabEvent` (`feature:created`/`feature:deleted`) agenda **uma** reconstrução do painel de camadas por janela (`FeatureSyncController.scheduleLayerPanelRefresh`); o painel custa 100–250 ms por `updateLayers`.
- **Pranchas de impressão na nuvem** (`print_*` no `api.php`, `PrintCloudStore` + `PrintCloudSync`): uma linha por prancha em `cm_print_sheets` (com `rev` via `nextRevision`), biblioteca em `cm_print_library` e **edição exclusiva** por prancha em `cm_print_locks` (TTL 90 s, renovada a cada 30 s; quem não tem a trava fica só visualizando, `composer.readOnly`). Prancha e biblioteca viajam como **texto JSON** (`sheetJson`/`libraryJson`) e o PHP grava/devolve o texto sem decodificar: `json_decode`/`json_encode` transformava `{}` em `[]` e o app perdia os ajustes da vista. Conflito por `baseRev` mantém a versão do servidor e salva a local como "(sua versão)".
- **Esquema**: ao alterar o DDL, incrementar `CM_SCHEMA_VERSION` em `api.php` (o marcador `.cm_schema_version` evita DDL a cada requisição).
- **Criar e excluir projeto** (`ProjectLifecycle`): o id novo é slug + sufixo aleatório; nome, camadas (com ids próprios, pois `cm_layers.id` é global) e enquadramento vão numa semente em localStorage que o boot consome e grava na hora. `delete_project` é só do dono, apaga tudo numa transação e reserva o id em `cm_deleted_projects`: qualquer ação posterior recebe **410 `project_deleted`** (inclusive dentro de `nextRevision`), para que fila offline, flush ao fechar a aba ou outro operador não recriem o projeto. No cliente, `app.closeProject()` cancela todo salvamento agendado antes de apagar a cópia local. O `projeto_padrao` não pode ser excluído.

---

## 6. Deploy e Servidor de Produção (Hostinger LiteSpeed / Node.js & Vite)
- **`entry_file: null` e `app_type: "vite"` nas configurações de build Node.js**:
  - Aplicações Vite são frontends SPA estáticos. Nas configurações de build do Node.js na Hostinger, o `entry_file` **NUNCA** deve ser configurado (deve ser mantido `null` / `none`).
  - Se `entry_file` for preenchido (ex: `index.js`), a Hostinger assume tratar-se de um servidor Node contínuo (Express/Nest) e o sincronizador interno não copia os arquivos compilados de `dist/` para a `public_html/`, resultando em `403 Forbidden` por ausência de `index.html`.
- **Configurações Mandatórias do `.htaccess`**:
  - `DirectoryIndex index.html index.php` deve sempre constar no início do `.htaccess` para que o LiteSpeed sirva o SPA na raiz sem tentar listagem de diretório.
  - `Options -Indexes +FollowSymLinks` para segurança e resolução correta de caminhos.
  - Proteção de arquivos (`db_config.php`, `.env`, `.cm_schema_version`) deve usar sintaxe Apache 2.4 / LiteSpeed (`<IfModule mod_authz_core.c> Require all denied </IfModule>`), evitando diretivas 2.2 isoladas (`Order allow,deny`) que causam comportamentos anômalos.
  - Regra SPA Rewrite: `RewriteRule ^ index.html [L]`.
- **Higiene Rígida da Pasta `public/`**:
  - O Vite copia integralmente o conteúdo da pasta `public/` para a raiz de `dist/`.
  - **NUNCA** versionar `public/index.html` ou pastas `public/assets/`. O entrypoint do Vite é exclusivamente o `index.html` da raiz do repositório.
- **Resiliência do Banco de Dados no Deploy (`api.php`)**:
  - `db_config.php` é ignorado no Git (`.gitignore`). O backend `api.php` carrega `db_config.php` ou lê variáveis de ambiente / `.env` automaticamente (`loadEnvFileIfNeeded`). Senhas de produção nunca devem ser versionadas em código-fonte aberto, mantendo-se estritamente em `db_config.php` ou `.env`.


---

## 6. Geometria e Inspeção de Feições
- **Fonte única de cálculo**: área, perímetro e extensão vêm sempre de `FeatureGeometryUtils` (área elipsoidal GRS80 com furos subtraídos e multipolígonos somados; perímetro inclui o lado de fechamento). Não duplicar fórmulas em componentes.
- **Métricas gravadas** (`Área (ha)`, `Área (m²)`, `Perímetro`, `Extensão`, `Raio`, `Área Coberta`) são geradas por `computeMetricProperties()` e recalculadas a cada edição; são somente leitura no inspetor.
- **Vértices na mesma posição viram um só**: `FeatureGeometryUtils.mergeCoincidentVertices` (comparação exata, só vizinhos, anel de polígono circular, mínimo de 3/2 pontos) é aplicada no arraste do mapa (`_handleKitUpdated`), no desenho novo (`_handleKitCreated`) e na tabela de vértices (`applyVertexEdit`). Novo caminho de edição de geometria deve passar por ela.
- **Edição pelo inspetor**: sempre via `panel.commitFeatureEdit(id, mutate)`, que parte da versão mais recente em `app.features` (nunca da cópia exibida), preservando alterações de colaboradores.
- **Bloqueio**: feição com `locked: true` não é excluída (atalho, HUD, lote, inspetor) nem editada; somente o próprio bloqueio pode ser alterado.
- **Campos sem coluna na API** (`description`, `category`, `locked`, `status`, `customAttributes`) viajam em `properties._cm` (`packFeatureForCloud`/`unpackFeatureFromCloud`); nunca exibir chaves iniciadas por `_`.
- **Distância e azimute são geodésicos (GRS80)**: `Geodesy.inverse` (Vincenty) é a fonte única; `FeatureGeometryUtils.calculateDistance/calculateBearing` delegam a ele. Nunca reintroduzir Haversine/esfera para medidas de projeto (erro de até 0,5% e ~10′ de azimute). A tabela de vértices da impressão usa N/E UTM, mas distância, azimute, área e perímetro geodésicos (iguais aos do inspetor).
- **Modelo de polígono**: profundidade 2 = anel; 3 = externo + furos; 4 = multipolígono. Partes disjuntas importadas (Shapefile, GeoJSON MultiPolygon) viram **uma feição por parte**, nunca anéis irmãos na mesma feição (o cálculo trataria a 2ª parte como furo e zeraria a área). Shapefile: anel horário = externo, anti-horário = furo (`groupPolygonRings`); o escritor grava nessa orientação.
- **`.prj`** (`PrjParser`): geográfica x projetada vem da estrutura do WKT (PROJCS/GEOGCS), não do nome do datum; UTM exige fuso explícito e o hemisfério vem do sufixo N/S ou do False_Northing; SAD69/Córrego Alegre sem TOWGS84 recebem o deslocamento de datum. Coordenadas fora de ±90°/±180° após a reprojeção são descartadas (nunca importar metros como graus); sem nenhuma válida a importação falha com mensagem clara.
- **UTM**: o hemisfério vem da latitude (`PrintItemsManager.toUtmCoords`, `Projections.utmProjection`); fusos 18S–25S e 18N–22N têm código EPSG registrado.
- **Importação CAD/CSV/GeoJSON/KML**: o DXF é lido pelo kit (`importarDxfAsync`, via `CadFormats/DxfImporter.js`, que só converte para o modelo do app); só DXF é lido (DWG binário é recusado com instrução de salvar como DXF: varrer bytes inventava geometria); POLYLINE fechada, ARC e bulge viram geometria real; texto DXF é UTF-8 com fallback Windows-1252; coordenadas que não viram lat/lng válidas são descartadas (erro claro se nenhuma sobra). CSV aceita vírgula decimal pt-BR; GeoJSON respeita `crs` (EPSG conhecido) ou falha; KML lê furos e MultiGeometry (uma feição por geometria). Buffer e deslocamentos usam `Geodesy.metersPerDegree` (M e N do GRS80), não esfera.
- **Contrato de métodos**: ao modularizar, conferir que todo método chamado por `CanvasMapEngine`/`LayerPanel` continua existindo (os testes usam mocks e não detectam a ausência).

---

## 7. Busca Avançada e Ações em Lote
- **Motor puro**: `FeatureQuery` (sem DOM) avalia critérios `{campo, operador, valor}` em grupos E/OU/NÃO aninhados e devolve ids. Critérios incompletos são ignorados; regex inválida não casa nada (`validate()` informa o erro). Área/comprimento são cacheados por referência do array de coordenadas, então geometria editada precisa gerar coordenadas **novas** (como faz `FeatureGeometryUtils.replaceRing`), nunca mutar o array no lugar.
- **Ações em lote** passam sempre por `BatchActions` (mover de camada, cores, bloquear, visibilidade, atributo, excluir): ignoram feições bloqueadas, gravam **um** passo de histórico e redesenham uma vez. Não fazer loop de `updateFeature` para lotes. A exclusão em lote reaproveita `layerPanel.onBulkDelete`.
- **Ponto único de entrada**: `app.batchActions` (criado em `AppComponentsBuilder.buildAdvancedSearchActions`) é usado pelo painel (Ctrl+Shift+F), pelo HUD de seleção e pelo menu de contexto.
- **Renderer**: `FeatureRenderer.renderFeatures` guarda uma **cópia** de `app.features`; nunca compartilhar a referência do array (causava feições duplicadas no `createFeature`).

---

## 8. Ambientes: Banco Local de Testes x Hostinger
- **`npm run dev` (localhost) não fala com a Hostinger**: `CLOUD_API_URL` fica vazio e `cloudFetch` falha na hora (como offline); só IndexedDB/localStorage são usados e o chip mostra "Modo local de testes". Nenhum fetch à nuvem deve ser feito sem passar por `cloudFetch`.
- **Backend alternativo (staging/local)**: defina `VITE_CLOUD_API_URL` em `.env.local` (ignorado pelo Git). Em produção (hospedagem) o app usa `./api.php` da própria origem.
- **Testes nunca tocam produção**: testes em Node usam o host reservado `.invalid`. Os testes de integração que escrevem no backend (`test_cloud*`, `test_single_upsert`, `test_full_realtime_cycle`, `test_check_layers`, `test_query_feat`) são opt-in e exigem `CM_TEST_API_URL` apontando para um backend de TESTES; URLs de produção são recusadas (`tests/_cloud_target.js`). `test_cloud_isolation.js` falha se a URL de produção aparecer em `src/` ou `tests/`.

---

## 9. Mapa hospedado no `<ui-canvas-cad>`
- O `L.map` pertence ao `<ui-canvas-cad>` (`CanvasHost.mount`); o `CanvasMapEngine` só traduz o app para ele. Nunca chamar `map.remove()` no mapa hospedado: o componente o destrói (`CanvasHost.dispose`).
- O componente usa Shadow DOM: o CSS do documento é espelhado no shadow root (`CanvasHost._mirrorDocumentStyles`). Seletores e consultas ao DOM do mapa devem partir de `map.getContainer()`, não de `document`.
- Padrões do componente desligados no `CanvasHost`: camadas padrão (satélite Google, WMS SIGEF/INCRA — que consulta o INCRA a cada clique), painel/barra do kit. Pan com a roda, caixa Window/Crossing, snap e menu de contexto do componente ficam ligados.
- **Qualidade e Performance do Canvas (`qualidade="alta"|"media"|"baixa"`)**:
  - `alta` (padrão): fidelidade visual máxima, DPR total (retina), suavização e tracejado de linhas, animações/inércia de zoom completas e `zoomSnap: 0.25`.
  - `media`: equilíbrio ideal, renderizador canvas, marcas LOD a < 6px, simplificação DP a 2px e `zoomSnap: 0.5`.
  - `baixa`: modo alto desempenho, DPR 1 (4x menos pixels em tela retina), marcas LOD a < 10px, simplificação DP a 3px, linhas contínuas sem tracejado, sem animações/inércia e `zoomSnap: 1`.
  - Preferência persistida no `LocalStorage` sob `cm_canvas_qualidade`.
  - Controle na Ribbon (Aba Projeto -> Grupo Mapa -> `btn-canvas-quality`), alternando dinamicamente com feedback via toast e refletindo no elemento `host.qualidade`.
- O kit instalado é uma build local do repositório do usuário (D:/Programação/UI_Componentes) enquanto não for publicado.
- **Atualização Rápida do Kit**: Ao receber pedidos como "atualize o kit de ui", execute imediatamente o comando em 1 passo `npm run update:kit` documentado em `docs/ATUALIZAR_UI_KIT.md`.
- Histórico: o que o motor antigo fazia e o mapa de migração estão em `docs/MAPENGINE_INVENTARIO.md`.

---

## 10. Ribbon: abas Modificar, Projeto e Dados
- **Definição pura**: `ModifyRibbon.js` (sem DOM) declara a aba (`buildModifyTab`) e calcula o estado de cada comando para a seleção (`computeModifyState`: habilitado, rótulo/ícone de bloquear e ocultar, camada marcada, ferramenta ativa, histórico). Comando novo = item na aba + entrada no estado; `tests/test_modify_ribbon.js` falha se um id existir só de um lado.
- **Sem lógica própria**: `ModifyActionsController` só roteia para o que já existe (barra de desenho via `drawingToolbar.onAction`, `app.batchActions`, `SelectionStyleController`, HUD). Simplificar e inverter cores em lote ficam em `BatchActions` (um passo de histórico) e entram em `app.batchActions`; não duplicar essas regras na ribbon, no HUD ou no menu de contexto.
- **Sincronização**: `app.syncRibbon()` (agrupa chamadas no mesmo ciclo) é disparada por `AppGeometryCoordinator.updateHUD` (seleção, recarga, desfazer/refazer), `pushHistory` e troca de ferramenta. `HeaderBar.syncItems` só chama `atualizarItem` no que mudou. Com seleção, a aba assume o foco e a anterior volta ao limpar; trocar de aba à mão cancela o retorno.
- **Estado é do app**: botões de ferramenta (laço, conta-gotas, dividir, régua) refletem `mapEngine.activeTool`; clicar de novo volta para `select`.
- **Abas Projeto e Dados**: `ViewRibbon.js` (puro) define as duas abas e `computeViewState` (histórico, snap, zoom automático, painéis abertos); `RibbonViewController` roteia os botões (histórico, enquadrar, snap e zoom reaproveitam `drawingToolbar.onAction`). Painéis passam por `LayerPanel.setSidebarCollapsed` e `AttributeTable.toggleCollapse`, que avisam `onSidebarToggle`/`onCollapseChange`; não mexer na classe `collapsed` direto. Toggles da ribbon têm o estado no app (`preventDefault` no clique + `syncItems`).

---

## 11. Layout de Impressão (`PrintComposer`)
- **Histórico guarda o estado DEPOIS da ação** (`PrintHistory`; a 1ª entrada é a abertura da prancha). Toda mudança chama `composer.pushHistoryState(ação)` após mutar; edições em rajada no mesmo campo (digitação, setas) passam `coalesceKey` e viram um passo. Trocar, criar ou excluir prancha chama `composer.resetHistory()`.
- **Painel nunca recria os mapas**: editar um item usa `composer.refreshItemContent(item)` (redesenha só aquele item; mapas só atualizam grade/escala). `renderAllItems` destrói e recria os Leaflet e fica para mudanças estruturais (inserir, excluir, visibilidade, ordem, desfazer).
- **Callbacks de mapa conferem a instância**: `updateGridAndScale` e o `moveend` saem se `leafletMaps.get(item.id) !== map`; timeouts dos mapas ficam em `mapTimers` e são cancelados em `destroyLeafletMaps`.
- **Escala exata**: mapas com `zoomSnap: 0` e `setZoom(..., { animate: false })`; o campo do painel é atualizado a partir da escala real do mapa.
- **Estilo e fundo têm fonte única**: `FeatureStyle.base` lê o estilo do projeto para o mapa principal (`CanvasMapEngine._styleOf`) e para a prancha; `BasemapCatalog` é a lista de fundos dos dois (chaves antigas como `branco`/`cartodb_*` são normalizadas). Não recriar listas de tiles nem leituras de `feature.style` em outro lugar.
- **Feições da prancha = um único desenho**: `PrintMapRenderer` desenha na tela (canvas do `PrintVectorLayer`, mapas com `zoomAnimation: false`) e no exportador (mesmo contexto escalado de px CSS para a folha). Nunca voltar a `L.polygon`/`L.polyline` na prancha nem a um desenho próprio no exportador: tela e PDF divergiam. Furos e multipolígonos usam `evenodd`.
- **Vista do mapa (padrão Revit)**: `PrintViewResolver` resolve visibilidade e gráficos (projeto → camada na vista → filtros, o do topo vence → feição na vista; meio-tom por último). A vista fica em `item.viewConfig` (`item.view` é o enquadramento centro/zoom). Item sem `viewConfig` espelha o projeto (`followProject`) até a 1ª edição (`detachFromProject`). Toda edição passa por `composer.updateMapView` (histórico, redesenho, legenda); ajustes esparsos via `PrintViewEdits` (vazio = herda).
- **Modelos de vista** (`PrintViewTemplates`): prontos (`builtin:*`, só leitura; "Duplicar e editar") e do projeto (biblioteca). Vincular = as seções incluídas vêm do modelo e ficam travadas no mapa; desvincular copia as seções para o item (a aparência não muda). Fundo efetivo sempre por `composer.basemapFor(item)` (tela, painel e exportador). `layerDefaults`/`labelDefaults` = "todas as camadas"/"todos os rótulos", abaixo do ajuste de cada camada.
- **Temporários são só da tela**: isolar/ocultar (`composer.tempViews`) e "Revelar ocultos" (`composer.revealHidden`, magenta; clique religa via `unhideFeature`, que desfaz a causa de `hiddenReason`) não são salvos e o exportador chama `vectorStateFor(item, map, { forExport: true })`. Clique em feição do mapa da prancha: `composer.pickFeature` + `PrintMapRenderer.hitTest` (evenodd, tolerância em px).
- **Legenda e carimbo em canvas** (`PrintItemsManager.CANVAS_ITEM_TYPES`, `composer.drawCanvasItem`): `PrintLegendRenderer` e `PrintTitleBlockRenderer` desenham na tela e no PDF; texto que não cabe é encurtado com "…". Não voltar a HTML para esses itens.
- **"Exportar todas" monta cada prancha de verdade** (`composer.mountSheetForExport` + `waitForMapsReady`) com `composer.exporting = true` (nada é gravado na prancha ativa) e restaura a tela no fim sem zerar o histórico. Nunca trocar só `composer.items`: os mapas Leaflet são da prancha montada.
- **Legenda = vista do mapa vinculado** (`mapItemId`, padrão: 1º mapa): `PrintViewResolver.legendEntries` + `PrintLegendRenderer`, o mesmo canvas na tela e no PDF. Plano completo em `docs/PLANO_CAMADAS_PRANCHA.md`.
- **Visibilidade de item**: visível é sempre `visible !== false` (prancha, exportador, guias e lista do painel); item sem o campo gravado aparece.
- **Lista de elementos**: a linha selecionada usa `is-selected`, a oculta `is-hidden`; cadeado e olho têm `aria-pressed`. Ao reconstruir o painel, `updatePropertiesPanel` devolve o foco ao controle da lista que o tinha (`listFocusSelector`).
- **Bloqueio**: item `locked` não é excluído (`deleteItem` recusa) nem editado pelo painel (campos num `<fieldset disabled>`); só o próprio bloqueio muda.
- **Empilhamento = ordem de `composer.items`** (z-index inline no `renderAllItems`, a mesma ordem do exportador). Não reintroduzir z-index por tipo no CSS; o desenho novo entra logo acima dos mapas (`PrintItemsManager.insertionIndex`).
- **Barra de escala**: `PrintItemsManager.scaleBarModel` é a fonte única (régua = distância redonda rotulada, em px absolutos na tela e em `w × ratio` no exportador). Toda barra acompanha a escala do mapa principal.
- **Tamanho e limites**: `PrintItemsManager.MIN_ITEM_MM` vale para alças, guias e painel; o painel passa por `clampItemToPaper`.
- **Painel de Item = kit + HTML residual**: nome, posição, tamanho e os campos de cada tipo são do `<ui-tabela-propriedades id="print-item-props-panel">`. Campos por tipo ficam em `PrintItemFields` (módulo puro: cada entrada traz a propriedade do kit e o `apply`/`run`; `tests/test_print_item_fields.js` valida o contrato); `buildItemCategories` monta as categorias (seleção múltipla usa `misto`, bloqueado `somenteLeitura` e sem ações) e `syncItemSection` só troca valores quando a estrutura não muda (foco/arrasto preservados). Campo novo = entrada em `PrintItemFields`, nunca `ui-campo-texto` no HTML. Só o que o kit não cobre continua em `renderLegacyFields` (texto das notas, arquivo da imagem, itens da legenda com cor).
- **Mapa girado e tabela de continuação:** mapa com rotação tem o contêiner do Leaflet maior que o quadro só o suficiente (`PrintItemsManager.rotatedMapSize`, aplicado por `layoutMapRotation`), girado por CSS e cortado pelo quadro. A exportação desenha no mesmo espaço (`inMapSpace` em `PrintExporter.drawMapItem`); limites de grade/extensão usam `mapFrameBounds`, nunca `map.getBounds()` direto. Tabela de continuação guarda `continuesFrom` e o início vem de `verticesTableRange` (tela e PDF usam `verticesTableData`): nunca gravar `startVertex` calculado ao dividir.
- **Painel lateral sem estilos inline**: classes em `PrintPropertiesPanel.css` (importado pelo `PrintComposerModal`, para o painel continuar testável no Node); só valores vindos de dados (cor da camada) ficam no `style`, sempre via `sanitizeColor`. Seções abertas/fechadas ficam em `composer.panelSections` pelo `data-section`, nunca pela posição.
- **Cores e valores no `style`/canvas**: passar por `PrintItemsManager.sanitizeColor` (tela e exportador); campos de lista (enquadramento, peso, alinhamento) só aceitam os valores conhecidos. O preenchimento do item Desenho é cor + opacidade (`preenchimento.cor`/`opacidade` do kit), nunca `rgba()` num campo só.
- **Grade e mapa de localização**: `.cm-item-map-canvas` tem `z-index: 0` (contém as camadas do Leaflet, z 200–700) para a grade (`z-index: 1`) ficar por cima. O mapa de localização centra na área do projeto e usa `PrintItemsManager.insetLocator` (tela e exportador): área menor que `INSET_MIN_BOX_PX` vira ponto.
- **Grade de coordenadas**: `PrintItemsManager.graticuleModel` (intervalos redondos em DMS ou metros UTM, frações da moldura em Web Mercator) é a fonte única da grade na tela (`renderMapGridBorder`) e no PDF (`drawMapGraticule`). Não voltar a cruzes em posições fixas.
- **Carimbo**: `PrintTitleBlockRenderer` tem modelo puro (`cells` → `packRows` → `layoutText`) e um único desenho para tela, PNG e PDF. Cada valor tenta, nesta ordem: caber inteiro, quebrar em até 2 linhas, encolher a fonte, encurtar com "…". A escala vem de `titleBlockScaleText` (acompanha o mapa principal salvo `scaleAuto: false`); o fuso do datum "SIRGAS 2000 / UTM" é completado pelo centro do mapa (`titleBlockDatumText`, "UTM 22S"). O número da prancha fica só em `properties.sheetNumber` (célula "Prancha"; `titleBlockDateOnly` nunca traz o número). `areaPerimeter` no formato "X m² (Y ha) | P: Z m" vira duas células (`splitAreaPerimeter`); texto livre fica numa só. Opcionais (`drawnBy`, `docNumber`, `revision`, `showSignature`, `accentColor`) só aparecem quando preenchidos; "Ajustar altura ao conteúdo" usa `idealHeightMm`.
- **Paridade tela × exportação** (barra de escala, seta norte, tabela de vértices, bloco de texto, rótulo): o conteúdo da tela é montado em px a 100% (1 mm = 3,78 px); o exportador multiplica por `k = scaleFactor / PrintCanvasEngine.BASE_PX_PER_MM`. Nunca usar `item.fontSize` direto como px do exportador (saía ~3× menor). Modelos únicos: `PrintItemsManager.northArrowModel` (SVG e canvas), `VERT_TABLE` + `verticesTableFit` (escala da fonte, vértices exibidos e aviso "+N vértices"; nunca cortar vértice em silêncio) e `LABEL_DEFAULT_TEXT`/`TEXT_BLOCK_DEFAULT_TEXT`. Nome longo na legenda é encurtado com "…". `tests/test_print_export_parity.js` guarda isso.
- **Imagens** passam por `PrintImageUtils.prepareImageFile` (máx. 1200 px, JPEG se a data URL passar de ~500 KB). Falha de gravação das pranchas avisa o usuário uma vez por sequência (`saveFailed`).
- **Trocar o papel preserva os itens** (`PrintItemsManager.fitItemsToPaper`, proporcional à área útil dentro das margens). Só "Layout padrão" substitui os itens (e volta as margens à ABNT com moldura), e ambos podem ser desfeitos.
- **Margens**: `PrintItemsManager.sheetMargins(paperSize)` é a fonte única (moldura, alinhamento, guias, layout padrão, PDF). Sem `paperSize.margins` vale a ABNT do papel; `withMargins` grava só as personalizadas e volta ao padrão quando iguais à ABNT. Papel, margens e moldura mudam juntos por `composer.applyPageSetup` (reajusta os itens, um passo no histórico, que guarda a folha inteira). Nunca ler `marginL`/`marginO` direto.
- **Pré-definições da folha** (papel, margens, moldura) são por projeto em `localStorage` (`cm_print_presets_<projectId>`, `PrintSheetsManager.loadPresets/addPreset`); margens ABNT gravam `null` para acompanhar o papel.
- **Efeitos cartográficos da vista** (`PrintViewResolver` resolve, `PrintMapRenderer` desenha; tela, PDF e legenda usam o mesmo código): por camada/filtro/feição há `blend` (mesclagem), `opacity`, `stroke.casingColor/casingWidthMm/altColor/decor` (linha composta), `fill.hatchAngle/hatchSpacingMm/hatchWidthMm` e `point.icon/sizeMm`; no rótulo, `font`, `bold` e `curved`. Valores inválidos voltam ao padrão (`clampNum`). Ícones são só primitivas do canvas (sem `Path2D`, que não existe nos testes nem no PDF vetorial).
- **Mesclagem**: `PrintMapRenderer.plan` agrupa as feições em trechos de mesma mesclagem. O exportador desenha tudo no mesmo canvas (`globalCompositeOperation` pega o fundo); a prévia (`PrintVectorLayer`) usa um canvas por trecho com `mix-blend-mode`, e os rótulos vão por cima sem mesclagem. Não aplicar `globalCompositeOperation` na prévia (`applyBlend: false`).
- **Fontes**: `PrintFonts` é a lista única (rótulos do mapa, legenda, rótulo e bloco de texto). Item sem `fontFamily` continua em Arial (`PrintItemsManager.fontStack`); a pilha vai escapada (`escapeHtml`) no atributo `style`. Legenda: `item.legendColumns` (1 a 3).
- **Desenho (antiga Moldura, item `drawing`)**: os elementos gráficos são do kit (`ElementoGrafico`, pintor, `envelopeVisual`, `ajustarElementosACaixa`, `ajustarAparenciaEmLote`, `<ui-editor-prancha>`); o app só tem a cola, em `PrintDrawing` (dados do item, pintura, migração, validação) e `PrintDrawingEditor` (camada sobre o layout com o `<ui-editor-prancha>`, carregado sob demanda). Nada de desenhar formas, medir caixa de traço ou ligar painéis no app: o que faltar vai para o kit. `PrintDrawing` importa só o **núcleo** (`@thibezer/ui-components-kit/prancha/nucleo`) e o `vite.config.js` deixa o editor do kit (`prancha-*`) fora do `vendor-ui` (receita do guia de empacotamento do kit), então ele é um download separado, feito só ao editar; a tela, o PNG e o PDF usam o MESMO pintor (`desenharPlano`) e o plano é guardado por lista de elementos e tamanho (`PrintDrawing.planFor`), então zoom e resolução não replanejam. `item.elements` fica em mm com a origem no canto do ITEM e `item.base` guarda o tamanho em que foram desenhados: redimensionar o item estica a geometria e a espessura do traço (mm) não muda. A caixa do item é o envelope visual do desenho (mínimo `MIN_ITEM_MM`); o editor reajusta ao concluir (`PrintDrawing.commit`), num único passo de histórico, e o teclado é do kit: o `<ui-editor-prancha>` é criado com `teclado="modal"` (captura as teclas da página inteira enquanto montado), então o layout não tem guarda própria de teclas. Pranchas antigas com `shape` são convertidas na leitura e todo `drawing` carregado é validado pelo kit (`normalizarElementos`, teto de 5000 elementos): `PrintDrawing.cloneItems` é o único ponto de carga. O `PdfVectorContext` precisa passar em `diagnosticarContexto(...).obrigatorios` (testado). Uma versão antiga do app não mostra o item novo.
- **Atalhos do layout**: `PrintShortcuts` é o registro único (ação → teclas padrão, personalização por usuário em `localStorage` `cm_print_shortcuts`, tecla lida por `e.code`); `PrintShortcutActions` executa a ação e `PrintCanvasEngine` só chama `handleKeyEvent` (Esc e setas de mover são fixos). Atalho novo = entrada em `SHORTCUT_ACTIONS` + `case` em `PrintShortcutActions.run`; dica de botão sempre por `PrintShortcuts.attrs(id, texto)` (nunca tecla escrita no título). `[`/`]` = espessura da linha (0,5 px; imagem até 10, título 8; desenho: 0,1 mm em todos os traços). Com o layout aberto, `ShortcutsController` ignora as teclas (exceto Ctrl+S).
- **Gerador de Atlas (SRP)**: `PrintAtlasEngine` só coordena `PrintAtlasConfig` (escala `auto|rounded|fixed`, margem `0..100` preservando `0%`, ordenação, filtro, destaque, persistida em `sheet.atlasConfig`), `PrintAtlasCoverage` (exclui apagadas e ocultas, busca sem acento, ordenação natural), `PrintAtlasFraming` (bounds de polígono/linha/ponto/círculo via `Geodesy.metersPerDegree`, rotação, snapshot de mapas e `scale_bar`), `PrintAtlasExpressions` (fonte única `FeatureGeometryUtils` + catálogo copiável), `PrintAtlasExporter` (progresso, `AbortController`, fallback CORS e exportação com Atlas desligado via `isActive()`), `PrintAtlasPanel` (`<ui-tabela-propriedades>`) e `PrintAtlasBar` (seletor direto + progresso/cancelar). `saveCurrentStateFromComposer` usa `atlas.getCleanItemsForSave` e `moveend` ignora mudanças com `atlas.isApplying` para nunca gravar o zoom temporário do Atlas. Destaque/isolamento (`atlasHighlight`) atua em `PrintViewResolver.resolve` só na camada de cobertura, tanto na tela quanto no PDF.
