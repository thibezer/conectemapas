/* ==========================================================================
   ConecteMapas - ShareAccessRenderer (SRP Module)
   Funções puras de renderização HTML do painel de acessos e cartões de link
   do modal de compartilhamento. Sem estado, sem chamadas de rede e sem emojis.
   ========================================================================== */

export function escapeHtml(str) {
  if (typeof str !== 'string') return str == null ? '' : String(str);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const ROLE_NAMES = {
  owner: 'Dono',
  editor: 'Editor',
  viewer: 'Leitor'
};

function getRoleLabel(role) {
  return ROLE_NAMES[role] || role || 'Convidado';
}

function getRoleBadgeClass(role) {
  if (role === 'owner') return 'cm-access-badge-owner';
  return role === 'editor' ? 'cm-access-badge-editor' : 'cm-access-badge-viewer';
}

export function renderUnavailableState() {
  return `
    <div class="cm-share-empty-state">
      <span>Nuvem indisponível no momento. Não foi possível carregar a lista de permissões.</span>
    </div>`;
}

export function renderLocalModeState() {
  return `
    <div class="cm-share-empty-state">
      <span>Modo local ativo. O gerenciamento de acessos funciona apenas com a nuvem conectada.</span>
    </div>`;
}

export function renderPublicClaimState({ isLoggedIn }) {
  const bannerHtml = `
    <div class="cm-share-banner is-open">
      <span><b>Projeto aberto</b>: qualquer pessoa com este link pode visualizar e editar o mapa. Você pode protegê-lo definindo um dono.</span>
    </div>`;

  const desc = isLoggedIn
    ? 'Você será cadastrado como dono do projeto na sua conta.'
    : 'Você pode assumir a posse agora gerando uma chave de dono.';

  const panelHtml = `
    <div class="cm-form-card">
      <div class="cm-form-header">
        <span class="cm-form-title">Proteger projeto</span>
        <span class="cm-form-desc">${desc}</span>
      </div>
      <div style="margin-top: 6px;">
        <ui-botao-primario inline id="btn-claim-project" variante="primary" style="height: 32px; font-size: 12px;">
          Proteger e tornar-me dono
        </ui-botao-primario>
      </div>
    </div>`;

  return {
    badgeHtml: '<ui-badge variante="alerta">Acesso público</ui-badge>',
    bannerHtml,
    panelHtml
  };
}

export function renderReadOnlyRoleState(role) {
  const roleLabel = escapeHtml(getRoleLabel(role));
  return {
    badgeHtml: `<ui-badge variante="info">Acesso ${roleLabel}</ui-badge>`,
    bannerHtml: `
      <div class="cm-share-banner is-protected">
        <span>Seu papel no projeto: <b>${roleLabel}</b>. Somente o dono pode gerenciar acessos.</span>
      </div>`,
    panelHtml: `
      <div class="cm-share-empty-state">
        <span>Você está acessando como <b>${roleLabel}</b>. As permissões são gerenciadas pelo dono do projeto.</span>
      </div>`
  };
}

export function renderProtectedBanner() {
  return {
    badgeHtml: '<ui-badge variante="sucesso">Projeto protegido</ui-badge>',
    bannerHtml: `
      <div class="cm-share-banner is-protected">
        <span><b>Projeto protegido</b>: o link principal inclui permissão de leitura para abrir o mapa sem conta.</span>
      </div>`
  };
}

export function renderAccessList({ members = [], invites = [], access = [], currentUserId = null }) {
  const memberRows = members.map(m => {
    const isMe = currentUserId != null && currentUserId === m.id;
    const isOwner = m.role === 'owner';
    const badgeClass = getRoleBadgeClass(m.role);
    return `
      <div class="cm-access-card">
        <div class="cm-access-card-left">
          <ui-avatar nome="${escapeHtml(m.name)}" tamanho="sm" status="online"></ui-avatar>
          <div class="cm-access-card-info">
            <span class="cm-access-card-title">${escapeHtml(m.name)}</span>
            <span class="cm-access-card-subtitle">${escapeHtml(m.email)}</span>
          </div>
        </div>
        <div class="cm-access-card-right">
          <span class="${badgeClass}">${escapeHtml(getRoleLabel(m.role))}</span>
          ${isOwner
            ? `<span class="cm-access-card-meta">${isMe ? 'você' : 'dono'}</span>`
            : `<button class="cm-share-revoke-btn cm-share-revoke" data-member-id="${Number(m.id)}" title="Remover este usuário">Remover</button>`
          }
        </div>
      </div>`;
  }).join('');

  const inviteRows = invites.map(i => {
    const badgeClass = getRoleBadgeClass(i.role);
    return `
      <div class="cm-access-card">
        <div class="cm-access-card-left">
          <div class="cm-access-card-info">
            <span class="cm-access-card-title">Convite pendente</span>
            <span class="cm-access-card-subtitle">${i.email ? escapeHtml(i.email) : 'Link de cadastro (7 dias)'}</span>
          </div>
        </div>
        <div class="cm-access-card-right">
          <span class="${badgeClass}">${escapeHtml(getRoleLabel(i.role))}</span>
          <button class="cm-share-revoke-btn cm-share-revoke" data-invite-id="${escapeHtml(i.id)}" title="Cancelar este convite">Cancelar</button>
        </div>
      </div>`;
  }).join('');

  const accessRows = access.map(a => {
    const revoked = !!a.revokedAt;
    const badgeClass = getRoleBadgeClass(a.role);
    return `
      <div class="cm-access-card${revoked ? ' is-revoked' : ''}">
        <div class="cm-access-card-left">
          <div class="cm-access-card-info">
            <span class="cm-access-card-title">${escapeHtml(a.label || 'Link direto')}</span>
            <span class="cm-access-card-subtitle">${revoked ? 'Acesso revogado' : 'Chave direta de convidado'}</span>
          </div>
        </div>
        <div class="cm-access-card-right">
          <span class="${badgeClass}">${escapeHtml(getRoleLabel(a.role))}</span>
          ${revoked
            ? '<span class="cm-access-card-meta">revogado</span>'
            : (a.role === 'owner'
              ? '<span class="cm-access-card-meta">você</span>'
              : `<button class="cm-share-revoke-btn cm-share-revoke" data-access-id="${escapeHtml(a.id)}" title="Revogar acesso deste link">Revogar</button>`)
          }
        </div>
      </div>`;
  }).join('');

  const totalCount = members.length + invites.length + access.filter(a => !a.revokedAt).length;

  if (!memberRows && !inviteRows && !accessRows) {
    return {
      totalCount,
      html: `
        <div class="cm-share-empty-state">
          <span>Nenhum outro participante ou link avulso cadastrado.</span>
          <span class="cm-share-empty-hint">Use a aba "Convidar" para adicionar colaboradores.</span>
        </div>`
    };
  }

  return {
    totalCount,
    html: `
      <div class="cm-access-list-wrap">
        ${memberRows}
        ${inviteRows}
        ${accessRows}
      </div>`
  };
}

export function renderFlashLinkCard({ url, title, subtitle = '' }) {
  if (!url) {
    return `
      <div class="cm-share-banner is-error">
        <span><b>${escapeHtml(title)}:</b> ${escapeHtml(subtitle)}</span>
      </div>`;
  }
  const safeUrl = escapeHtml(url);
  return `
    <div class="cm-share-flash-card">
      <div class="cm-share-flash-header">
        <span class="cm-share-flash-title">${escapeHtml(title)}</span>
        <button id="btn-close-flash-card" class="cm-share-flash-close" type="button" aria-label="Fechar aviso">Fechar</button>
      </div>
      ${subtitle ? `<span class="cm-share-flash-hint">${escapeHtml(subtitle)}</span>` : ''}
      <div class="cm-share-hero-row">
        <ui-campo-texto value="${safeUrl}" readonly style="flex: 1; font-family: var(--cm-fonte-mono, monospace);"></ui-campo-texto>
        <ui-botao-primario
          inline
          variante="primary"
          copiar-texto="${safeUrl}"
          toast-sucesso="Link copiado."
          style="height: 32px; font-size: 11.5px; padding: 0 12px; flex-shrink: 0;">
          Copiar link
        </ui-botao-primario>
      </div>
    </div>`;
}
