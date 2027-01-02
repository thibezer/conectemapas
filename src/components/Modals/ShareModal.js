/* ==========================================================================
   ConecteMapas - ShareModal Component (SRP Module)
   Coordena o modal de compartilhamento: links, convites e controle de acesso.
   A renderização da lista de acessos e cartões de aviso vive em ShareAccessRenderer.js.
   ========================================================================== */

import './ShareModal.css';
import { AccessManager } from '../../services/Storage/AccessManager.js';
import { AuthService } from '../../services/Storage/AuthService.js';
import { CLOUD_ENABLED } from '../../services/Storage/StorageConstants.js';
import { formatProjectSummaryForAi } from '../../services/AiSummaryFormatter.js';
import {
  escapeHtml,
  renderAccessList,
  renderFlashLinkCard,
  renderLocalModeState,
  renderProtectedBanner,
  renderPublicClaimState,
  renderReadOnlyRoleState,
  renderUnavailableState
} from './ShareAccessRenderer.js';

export class ShareModal {
  constructor(options = {}) {
    this.container = null;
    this.getProjectId = options.getProjectId || (() => 'projeto_padrao');
    this.getProjectName = options.getProjectName || (() => 'Novo Mapa');
    this.getAiSnapshot = options.getAiSnapshot || null;
    this.onSyncBeforeShare = options.onSyncBeforeShare || null;
    this.activeTab = 'acessos';
    this.activeInviteType = 'email';
    this.currentAccessInfo = null;
  }

  open() {
    const modal = this.container?.querySelector('#modal-share');
    if (!modal) return;
    if (typeof modal.abrir === 'function') modal.abrir();
    else modal.setAttribute('aberto', '');
  }

  close() {
    const modal = this.container?.querySelector('#modal-share');
    if (!modal) return;
    if (typeof modal.fechar === 'function') modal.fechar();
    else modal.removeAttribute('aberto');
  }

  getShareUrl() {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
    const projectId = this.getProjectId();
    return `${origin}${pathname}?project=${encodeURIComponent(projectId)}`;
  }

  _updateSyncControls() {
    const statusChip = this.container?.querySelector('#cm-share-sync-status');
    const btnSync = this.container?.querySelector('#btn-sync-before-share');
    const projectId = this.getProjectId();
    const canSync = CLOUD_ENABLED && AccessManager.canWrite(projectId) && typeof this.onSyncBeforeShare === 'function';

    if (statusChip) {
      statusChip.className = CLOUD_ENABLED ? 'cm-share-sync-chip' : 'cm-share-sync-chip is-saving';
      statusChip.textContent = CLOUD_ENABLED ? '● Conectado à nuvem' : '● Modo local';
    }
    if (btnSync) {
      if (canSync) btnSync.removeAttribute('disabled');
      else btnSync.setAttribute('disabled', 'true');
    }
  }

  _updateMainLinks(url, allowSheets = true) {
    const inputLink = this.container?.querySelector('#share-link-input');
    const copyBtn = this.container?.querySelector('#btn-copy-share-link');
    const iframeInput = this.container?.querySelector('#share-iframe-code');
    const iframeCopyBtn = this.container?.querySelector('#btn-copy-iframe-code');
    const sheetsInput = this.container?.querySelector('#share-sheets-link-input');
    const sheetsBtn = this.container?.querySelector('#btn-copy-sheets-link');
    const sheetsCard = this.container?.querySelector('#cm-share-sheets-card');

    if (inputLink) {
      inputLink.setAttribute('value', url);
      inputLink.value = url;
    }
    if (copyBtn) copyBtn.setAttribute('copiar-texto', url);

    const embedHtml = `<iframe src="${url}" width="100%" height="600" frameborder="0"></iframe>`;
    if (iframeInput) {
      iframeInput.setAttribute('value', embedHtml);
      iframeInput.value = embedHtml;
    }
    if (iframeCopyBtn) iframeCopyBtn.setAttribute('copiar-texto', embedHtml);

    const sheetsUrl = allowSheets ? AccessManager.toSheetsUrl(url) : '';
    if (sheetsCard) sheetsCard.style.display = sheetsUrl ? '' : 'none';
    if (sheetsInput) {
      sheetsInput.setAttribute('value', sheetsUrl);
      sheetsInput.value = sheetsUrl;
    }
    if (sheetsBtn) sheetsBtn.setAttribute('copiar-texto', sheetsUrl);
  }

  _updateAiLink(url) {
    const aiInput = this.container?.querySelector('#share-ai-link-input');
    const aiBtn = this.container?.querySelector('#btn-copy-ai-link');
    if (aiInput) {
      aiInput.setAttribute('value', url || '');
      aiInput.value = url || '';
    }
    if (aiBtn) aiBtn.setAttribute('copiar-texto', url || '');
  }

  async _refreshAiLink(info = null) {
    const aiCard = this.container?.querySelector('#cm-share-ai-card');
    if (!aiCard) return;
    const projectId = this.getProjectId();
    if (!CLOUD_ENABLED) {
      const row = aiCard.querySelector('#cm-share-ai-link-row');
      if (row) row.style.display = 'none';
      return;
    }
    const row = aiCard.querySelector('#cm-share-ai-link-row');
    if (row) row.style.display = '';
    try {
      const url = (info && info.canManage)
        ? await AccessManager.getAiReadUrl(projectId, 'text')
        : AccessManager.buildAiSummaryUrl(projectId, info?.canClaim ? null : AccessManager.getKey(projectId), 'text');
      this._updateAiLink(url);
    } catch {
      this._updateAiLink(AccessManager.buildAiSummaryUrl(projectId, null, 'text'));
    }
  }

  /**
   * Lê permissões na nuvem e atualiza o painel de acessos.
   */
  async refreshAccessPanel() {
    const panel = this.container?.querySelector('#cm-access-panel');
    if (!panel) return;

    const projectId = this.getProjectId();
    const bannerContainer = this.container.querySelector('#cm-share-banner-slot');
    const badgeSecurity = this.container.querySelector('#cm-share-badge-security');
    const statusChip = this.container.querySelector('#cm-share-sync-status');

    if (!CLOUD_ENABLED) {
      this._updateMainLinks(this.getShareUrl(), true);
      await this._refreshAiLink(null);
      if (badgeSecurity) badgeSecurity.innerHTML = '<ui-badge variante="info">Modo local</ui-badge>';
      if (bannerContainer) bannerContainer.innerHTML = '';
      panel.innerHTML = renderLocalModeState();
      this.updateTabCounters(0);
      return;
    }

    const info = await AccessManager.refresh(projectId);
    this.currentAccessInfo = info;
    this._updateSyncControls();

    if (!info) {
      if (statusChip) {
        statusChip.className = 'cm-share-sync-chip is-error';
        statusChip.textContent = '● Nuvem indisponível';
      }
      if (badgeSecurity) badgeSecurity.innerHTML = '<ui-badge variante="alerta">Sem conexão</ui-badge>';
      panel.innerHTML = renderUnavailableState();
      return;
    }

    if (info.canClaim) {
      this._updateMainLinks(this.getShareUrl(), true);
      await this._refreshAiLink(info);
      const state = renderPublicClaimState({ isLoggedIn: AuthService.isLoggedIn() });
      if (badgeSecurity) badgeSecurity.innerHTML = state.badgeHtml;
      if (bannerContainer) bannerContainer.innerHTML = state.bannerHtml;
      panel.innerHTML = state.panelHtml;
      panel.querySelector('#btn-claim-project')?.addEventListener('click', () => this.claimProject());
      return;
    }

    if (!info.canManage) {
      const myUrl = AccessManager.buildShareUrl(projectId, AccessManager.getKey(projectId));
      this._updateMainLinks(myUrl, info.role === 'viewer');
      await this._refreshAiLink(info);
      const state = renderReadOnlyRoleState(info.role);
      if (badgeSecurity) badgeSecurity.innerHTML = state.badgeHtml;
      if (bannerContainer) bannerContainer.innerHTML = state.bannerHtml;
      panel.innerHTML = state.panelHtml;
      return;
    }

    try {
      const shareableUrl = await AccessManager.getShareableLink(projectId, 'viewer');
      if (shareableUrl) this._updateMainLinks(shareableUrl, true);
      await this._refreshAiLink(info);
      const state = renderProtectedBanner();
      if (badgeSecurity) badgeSecurity.innerHTML = state.badgeHtml;
      if (bannerContainer) bannerContainer.innerHTML = state.bannerHtml;
    } catch {}

    let access = [];
    let members = [];
    let invites = [];
    try {
      ({ access, members, invites } = await AccessManager.listAccess(projectId));
    } catch {}

    const list = renderAccessList({
      members,
      invites,
      access,
      currentUserId: AuthService.getUser()?.id ?? null
    });
    this.updateTabCounters(list.totalCount);
    panel.innerHTML = list.html;

    panel.querySelectorAll('.cm-share-revoke').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          if (btn.dataset.memberId) await AccessManager.revokeMember(projectId, Number(btn.dataset.memberId));
          else if (btn.dataset.inviteId) await AccessManager.revokeInvite(projectId, btn.dataset.inviteId);
          else await AccessManager.revokeAccess(projectId, btn.dataset.accessId);
        } catch {}
        this.refreshAccessPanel();
      });
    });
  }

  updateTabCounters(count) {
    const tabAcessos = this.container?.querySelector('#cm-tab-label-acessos');
    if (tabAcessos) {
      tabAcessos.textContent = count > 0 ? `Acessos (${count})` : 'Acessos';
    }
  }

  async claimProject() {
    const projectId = this.getProjectId();
    try {
      const data = await AccessManager.claimProject(projectId, 'Dono');
      await this.refreshAccessPanel();
      if (data.key) {
        this.showNewLink(
          AccessManager.buildShareUrl(projectId, data.key),
          'Seu link de dono',
          'Guarde este link: por segurança, a chave não será exibida novamente.'
        );
      }
    } catch (e) {
      this.showNewLink('', 'Falha ao proteger projeto', e.message);
    }
  }

  async createInvite() {
    const projectId = this.getProjectId();
    const role = this.container.querySelector('#share-invite-role')?.value || 'editor';
    const email = (this.container.querySelector('#share-invite-email')?.value || '').trim();
    const btnInvite = this.container.querySelector('#btn-create-invite');

    if (btnInvite) btnInvite.setAttribute('disabled', 'true');
    try {
      const data = await AccessManager.createInvite(projectId, role, email);
      await this.refreshAccessPanel();
      this.showNewLink(
        AccessManager.buildInviteUrl(projectId, data.code),
        'Convite criado',
        'Envie o link abaixo para o colaborador concluir o cadastro (válido por 7 dias).'
      );
      const emailInput = this.container.querySelector('#share-invite-email');
      if (emailInput) {
        emailInput.value = '';
        emailInput.setAttribute('value', '');
      }
    } catch (e) {
      this.showNewLink('', 'Falha ao gerar convite', e.message);
    } finally {
      if (btnInvite) btnInvite.removeAttribute('disabled');
    }
  }

  async createShare() {
    const projectId = this.getProjectId();
    const role = this.container.querySelector('#share-new-role')?.value || 'viewer';
    const label = (this.container.querySelector('#share-new-label')?.value || '').trim();
    const btnShare = this.container.querySelector('#btn-create-share');

    if (btnShare) btnShare.setAttribute('disabled', 'true');
    try {
      const data = await AccessManager.createShare(projectId, role, label || 'Convidado');
      if (data && data.key) {
        AccessManager.cacheShareKey(projectId, role, data.key);
      }
      await this.refreshAccessPanel();
      const roleText = role === 'editor' ? 'editor' : 'leitor';
      this.showNewLink(
        AccessManager.buildShareUrl(projectId, data.key),
        `Link de ${roleText} criado`,
        'Copie agora para compartilhar com quem não tem conta.'
      );
      const labelInput = this.container.querySelector('#share-new-label');
      if (labelInput) {
        labelInput.value = '';
        labelInput.setAttribute('value', '');
      }
    } catch (e) {
      this.showNewLink('', 'Falha ao gerar link', e.message);
    } finally {
      if (btnShare) btnShare.removeAttribute('disabled');
    }
  }

  showNewLink(url, title, subtitle = '') {
    const slot = this.container?.querySelector('#cm-share-new-link');
    if (!slot) return;
    slot.innerHTML = renderFlashLinkCard({ url, title, subtitle });
    slot.querySelector('#btn-close-flash-card')?.addEventListener('click', () => {
      slot.innerHTML = '';
    });
  }

  switchTab(tabKey) {
    this.activeTab = tabKey;
    const bodyAcessos = this.container.querySelector('#cm-tab-acessos');
    const bodyConvidar = this.container.querySelector('#cm-tab-convidar');
    const bodyEmbed = this.container.querySelector('#cm-tab-embed');

    if (bodyAcessos) bodyAcessos.style.display = tabKey === 'acessos' ? 'flex' : 'none';
    if (bodyConvidar) bodyConvidar.style.display = tabKey === 'convidar' ? 'flex' : 'none';
    if (bodyEmbed) bodyEmbed.style.display = tabKey === 'embed' ? 'flex' : 'none';
  }

  switchInviteType(type) {
    this.activeInviteType = type;
    const blockEmail = this.container.querySelector('#cm-invite-block-email');
    const blockLink = this.container.querySelector('#cm-invite-block-link');

    if (blockEmail) blockEmail.style.display = type === 'email' ? 'flex' : 'none';
    if (blockLink) blockLink.style.display = type === 'link' ? 'flex' : 'none';
  }

  /**
   * Renderiza o modal de compartilhamento
   * @param {HTMLElement} container
   */
  render(container) {
    this.container = container;
    const currentUrl = this.getShareUrl();
    const safeUrl = escapeHtml(currentUrl);
    const rawEmbed = `<iframe src="${currentUrl}" width="100%" height="600" frameborder="0"></iframe>`;
    const safeEmbed = escapeHtml(rawEmbed);
    const sheetsUrl = escapeHtml(AccessManager.toSheetsUrl(currentUrl));
    const projectName = escapeHtml(this.getProjectName());

    this.container.innerHTML = `
      <ui-modal id="modal-share" titulo="Compartilhar" largura="580px">
        <div class="cm-share-container">

          <div class="cm-share-topbar">
            <div class="cm-share-project-tag">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
              </svg>
              <span>${projectName}</span>
            </div>
            <div id="cm-share-sync-status" class="cm-share-sync-chip">
              ${CLOUD_ENABLED ? '● Conectado à nuvem' : '● Modo local'}
            </div>
          </div>

          <div class="cm-share-hero-card">
            <div class="cm-share-hero-header">
              <span class="cm-share-hero-title">Link de acesso direto</span>
              <div id="cm-share-badge-security" class="cm-share-hero-badges">
                <ui-badge variante="sucesso">Protegido</ui-badge>
              </div>
            </div>

            <div class="cm-share-hero-row">
              <ui-campo-texto
                id="share-link-input"
                value="${safeUrl}"
                readonly
                style="font-family: var(--cm-fonte-mono, monospace); font-size: 11.5px;">
              </ui-campo-texto>
              <ui-botao-primario
                inline
                id="btn-copy-share-link"
                variante="primary"
                class="cm-share-copy-btn"
                copiar-texto="${safeUrl}"
                toast-sucesso="Link do projeto copiado.">
                Copiar
              </ui-botao-primario>
            </div>

            <div class="cm-share-hero-footer">
              <span>${CLOUD_ENABLED ? 'Sincronizado em tempo real com a nuvem.' : 'Alterações salvas neste navegador.'}</span>
              <ui-botao-primario
                inline
                id="btn-sync-before-share"
                variante="secundario"
                class="cm-share-sync-btn"
                title="Enviar alterações para a nuvem agora">
                Salvar agora
              </ui-botao-primario>
            </div>
          </div>

          <div id="cm-share-sheets-card" class="cm-form-card">
            <div class="cm-form-header">
              <span class="cm-form-title">Link só das pranchas</span>
              <span class="cm-form-desc">Exibe apenas as pranchas em modo leitura, sem mapa, camadas ou ferramentas.</span>
            </div>
            <div class="cm-share-hero-row">
              <ui-campo-texto
                id="share-sheets-link-input"
                value="${sheetsUrl}"
                readonly
                style="font-family: var(--cm-fonte-mono, monospace); font-size: 11.5px;">
              </ui-campo-texto>
              <ui-botao-primario
                inline
                id="btn-copy-sheets-link"
                variante="primary"
                class="cm-share-copy-btn"
                copiar-texto="${sheetsUrl}"
                toast-sucesso="Link das pranchas copiado.">
                Copiar
              </ui-botao-primario>
            </div>
          </div>

          <div id="cm-share-ai-card" class="cm-form-card">
            <div class="cm-form-header">
              <span class="cm-form-title">Leitura para IA</span>
              <span class="cm-form-desc">Resumo enxuto somente leitura, sem dados privados. Em projetos protegidos, a chave pode ser revogada em Acessos.</span>
            </div>
            <div id="cm-share-ai-link-row" class="cm-share-hero-row" style="${CLOUD_ENABLED ? '' : 'display: none;'}">
              <ui-campo-texto
                id="share-ai-link-input"
                value=""
                readonly
                style="font-family: var(--cm-fonte-mono, monospace); font-size: 11.5px;">
              </ui-campo-texto>
              <ui-botao-primario
                inline
                id="btn-copy-ai-link"
                variante="primary"
                class="cm-share-copy-btn"
                copiar-texto=""
                toast-sucesso="Link de leitura para IA copiado.">
                Copiar
              </ui-botao-primario>
            </div>
            <div class="cm-share-hero-footer">
              <span>${CLOUD_ENABLED ? 'Ideal para colar em assistentes que leem links.' : 'No modo local, copie o resumo em texto abaixo.'}</span>
              <ui-botao-primario
                inline
                id="btn-copy-ai-summary"
                variante="secundario"
                class="cm-share-sync-btn"
                title="Copiar resumo em texto do projeto atual">
                Copiar resumo
              </ui-botao-primario>
            </div>
          </div>

          <div id="cm-share-banner-slot"></div>
          <div id="cm-share-new-link"></div>

          <div class="cm-share-segmented-wrap">
            <ui-segmented id="cm-share-tabs" tamanho="sm" largura-total valor="acessos">
              <span valor="acessos" id="cm-tab-label-acessos">Acessos</span>
              <span valor="convidar">Convidar</span>
              <span valor="embed">Incorporar</span>
            </ui-segmented>
          </div>

          <div id="cm-tab-acessos" class="cm-share-tab-body" style="display: flex;">
            <div id="cm-access-panel">
              <div class="cm-share-empty-state">
                <span>Carregando permissões…</span>
              </div>
            </div>
          </div>

          <div id="cm-tab-convidar" class="cm-share-tab-body" style="display: none;">
            <ui-segmented id="cm-invite-type-selector" tamanho="sm" largura-total valor="email">
              <span valor="email">Por e-mail</span>
              <span valor="link">Link avulso</span>
            </ui-segmented>

            <div id="cm-invite-block-email" class="cm-form-card" style="display: flex;">
              <div class="cm-form-header">
                <span class="cm-form-title">Convidar usuário cadastrado</span>
                <span class="cm-form-desc">O convite fica vinculado à conta do colaborador (válido por 7 dias).</span>
              </div>
              <div class="cm-form-grid">
                <ui-campo-texto
                  id="share-invite-email"
                  label="E-mail (opcional)"
                  placeholder="exemplo@email.com"
                  tipo="email">
                </ui-campo-texto>
                <ui-lista-flutuante id="share-invite-role" label="Permissão">
                  <option value="editor" selected>Editor</option>
                  <option value="viewer">Leitor</option>
                </ui-lista-flutuante>
              </div>
              <div class="cm-form-action-row">
                <ui-botao-primario inline id="btn-create-invite" variante="primary" style="height: 32px; font-size: 11.5px; padding: 0 14px;">
                  Gerar convite
                </ui-botao-primario>
              </div>
            </div>

            <div id="cm-invite-block-link" class="cm-form-card" style="display: none;">
              <div class="cm-form-header">
                <span class="cm-form-title">Link direto sem conta</span>
                <span class="cm-form-desc">Permite abrir ou editar o projeto diretamente no navegador.</span>
              </div>
              <div class="cm-form-grid">
                <ui-campo-texto
                  id="share-new-label"
                  label="Identificação"
                  placeholder="Ex.: Engenharia de campo, Cliente">
                </ui-campo-texto>
                <ui-lista-flutuante id="share-new-role" label="Permissão">
                  <option value="viewer" selected>Leitor</option>
                  <option value="editor">Editor</option>
                </ui-lista-flutuante>
              </div>
              <div class="cm-form-action-row">
                <ui-botao-primario inline id="btn-create-share" variante="secundario" style="height: 32px; font-size: 11.5px; padding: 0 14px;">
                  Gerar link
                </ui-botao-primario>
              </div>
            </div>
          </div>

          <div id="cm-tab-embed" class="cm-share-tab-body" style="display: none;">
            <div class="cm-embed-card">
              <div class="cm-form-header">
                <span class="cm-form-title">Incorporar em páginas web</span>
                <span class="cm-form-desc">Insira o mapa interativo em relatórios HTML, intranets ou sites.</span>
              </div>
              <div class="cm-embed-preview">
                <span>&lt;iframe src="..." width="100%" height="600" frameborder="0"&gt;&lt;/iframe&gt;</span>
              </div>
              <div class="cm-share-hero-row">
                <ui-campo-texto
                  id="share-iframe-code"
                  value="${safeEmbed}"
                  readonly
                  style="font-family: var(--cm-fonte-mono, monospace); font-size: 11px;">
                </ui-campo-texto>
                <ui-botao-primario
                  inline
                  id="btn-copy-iframe-code"
                  variante="primary"
                  class="cm-share-copy-btn"
                  copiar-texto="${safeEmbed}"
                  toast-sucesso="Código HTML copiado.">
                  Copiar HTML
                </ui-botao-primario>
              </div>
            </div>
          </div>

        </div>

        <div slot="rodape" class="cm-share-footer-wrap">
          <span class="cm-share-footer-sec">Conexão segura</span>
          <ui-botao-primario inline variante="secundario" dismiss-modal style="height: 30px; font-size: 12px; padding: 0 16px;">
            Fechar
          </ui-botao-primario>
        </div>
      </ui-modal>
    `;

    this.bindEvents();
    this._updateSyncControls();
    this.refreshAccessPanel();
  }

  bindEvents() {
    const modal = this.container.querySelector('#modal-share');
    const statusChip = this.container.querySelector('#cm-share-sync-status');
    const btnSync = this.container.querySelector('#btn-sync-before-share');
    const segmented = this.container.querySelector('#cm-share-tabs');
    const inviteTypeSegmented = this.container.querySelector('#cm-invite-type-selector');

    if (segmented) {
      const handleTab = (e) => {
        const val = e.detail?.valor || e.target?.value || e.target?.valor;
        if (val) this.switchTab(val);
      };
      segmented.addEventListener('ui-change', handleTab);
      segmented.addEventListener('change', handleTab);
    }

    if (inviteTypeSegmented) {
      const handleInviteType = (e) => {
        const val = e.detail?.valor || e.target?.value || e.target?.valor;
        if (val) this.switchInviteType(val);
      };
      inviteTypeSegmented.addEventListener('ui-change', handleInviteType);
      inviteTypeSegmented.addEventListener('change', handleInviteType);
    }

    this.container.querySelector('#btn-create-invite')?.addEventListener('click', () => this.createInvite());
    this.container.querySelector('#btn-create-share')?.addEventListener('click', () => this.createShare());
    this.container.querySelector('#btn-copy-ai-summary')?.addEventListener('click', async () => {
      const btn = this.container.querySelector('#btn-copy-ai-summary');
      const snapshot = typeof this.getAiSnapshot === 'function'
        ? this.getAiSnapshot()
        : { project: { id: this.getProjectId(), name: this.getProjectName() }, layers: [], features: [] };
      const text = formatProjectSummaryForAi(snapshot);
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        }
        if (btn) {
          const prev = btn.textContent;
          btn.textContent = 'Resumo copiado';
          setTimeout(() => { btn.textContent = prev; }, 2000);
        }
      } catch {
        this.showNewLink('', 'Não foi possível copiar automaticamente', 'Verifique as permissões da área de transferência.');
      }
    });

    // Ao abrir: apenas atualiza metadados visuais e permissões (não reenvia o projeto inteiro).
    modal?.addEventListener('ui-abrir', async () => {
      const nameEl = this.container.querySelector('.cm-share-project-tag span');
      if (nameEl) nameEl.textContent = this.getProjectName();
      this._updateSyncControls();
      await this.refreshAccessPanel();
    });

    // Sincronização manual explícita pelo usuário.
    if (btnSync) {
      btnSync.addEventListener('click', async () => {
        if (!CLOUD_ENABLED || !AccessManager.canWrite(this.getProjectId())) return;
        if (typeof this.onSyncBeforeShare !== 'function') return;

        if (statusChip) {
          statusChip.className = 'cm-share-sync-chip is-saving';
          statusChip.textContent = 'Salvando…';
        }
        btnSync.setAttribute('disabled', 'true');
        try {
          const res = await this.onSyncBeforeShare();
          if (res && res.success) {
            if (statusChip) {
              statusChip.className = 'cm-share-sync-chip';
              statusChip.textContent = '● Salvo na nuvem';
            }
            this._updateMainLinks(this.getShareUrl(), true);
          } else if (statusChip) {
            statusChip.className = 'cm-share-sync-chip is-error';
            statusChip.textContent = 'Falha: ' + (res?.error || 'erro de rede');
          }
        } catch {
          if (statusChip) {
            statusChip.className = 'cm-share-sync-chip is-error';
            statusChip.textContent = 'Erro ao sincronizar';
          }
        } finally {
          this._updateSyncControls();
        }
      });
    }
  }
}
