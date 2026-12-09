import { useCallback, useEffect, useRef, useState, type SubmitEvent } from 'react';
import Icon from '../components/Icon';
import { TableSkeleton } from '../components/LoadingStates';
import { apiBaseUrl, getCurrentAccessToken } from '../lib/supabase';
import { validateOutgoingRequest } from '../validation/apiSchemas';

const AUDIT_PAGE_SIZE = 10;
const AUDIT_BATCH_SIZE = 50;
const AUDIT_PAGES_PER_BATCH = AUDIT_BATCH_SIZE / AUDIT_PAGE_SIZE;

type AuditPagination = {
  total?: number;
  has_more?: boolean;
  next_cursor?: string | null;
};
type AuditResponse = { data: AuditEvent[]; pagination?: AuditPagination };

type User = { id: number; nome: string; email: string; cargo: 'Administrador' | 'Operador' | string | null; equipe_id: number | null; avatar: string | null; ativo: boolean };
type Team = { id: number; nome: string };
type Draft = { nome: string; email: string; cargo: 'Administrador' | 'Operador'; equipe_id: number | null };
type AuditEvent = { id: number; entidade: string; entidade_id: string; acao: string; alteracoes: Record<string, unknown>; criado_em: string; usuario_nome: string | null };
type UserModulePermission = { modulo: string; visualizar: boolean; gerenciar: boolean };
const accessModules = [
  ['clientes','Clientes'],['tarefas','Tarefas'],['projetos','Projetos'],['oportunidades','Oportunidades'],
  ['agenda','Agenda'],['documentos','Arquivos e OneDrive'],['editais','Editais'],['equipes','Equipes'],['usuarios','Usuários'],
] as const;
const auditFieldLabels: Record<string, string> = {
  nome: 'Nome', email: 'E-mail', cargo: 'Nível de acesso', equipe_id: 'Equipe', ativo: 'Situação', avatar: 'Foto do perfil',
  setor: 'Setor', status_pipeline: 'Etapa comercial', responsavel_id: 'Responsável', pais: 'País', site: 'Site',
  origem_relacionamento: 'Origem do relacionamento', endereco: 'Endereço', observacoes: 'Observações', pasta_id: 'Pasta',
  cliente_id: 'Cliente', contato_id: 'Contato', projeto_id: 'Projeto', edital_id: 'Edital', checklist_id: 'Item do checklist',
  titulo: 'Título', descricao: 'Descrição', tipo: 'Tipo', instituicao: 'Instituição', link_oficial: 'Link oficial',
  prazo: 'Prazo', status: 'Situação', estagio: 'Etapa', valor_estimado: 'Valor estimado',
  previsao_fechamento: 'Previsão de fechamento', proxima_acao: 'Próxima ação', origem: 'Origem',
  prioridade: 'Prioridade', data_inicio: 'Início', data_fim: 'Término', decisoes: 'Decisões',
  interacao_id: 'Interação', responsaveis_ids: 'Responsáveis', comentario_id: 'Comentário',
  concluido_em: 'Conclusão em', concluido_por: 'Concluído por', requisitos: 'Requisitos',
};
const accessModuleLabels = Object.fromEntries(accessModules.map(([key, label]) => [key, label])) as Record<string, string>;
const auditEntityLabels: Record<string, string> = {
  cliente: 'Cliente', contato: 'Contato', projeto: 'Projeto', tarefa_projeto: 'Tarefa de projeto',
  tarefa_cliente: 'Tarefa de cliente', oportunidade: 'Oportunidade', edital: 'Edital',
  edital_checklist: 'Item de checklist', equipe: 'Equipe', interacao: 'Interação',
  usuario: 'Usuário', usuario_permissoes: 'Permissões do usuário', projeto_planejamento: 'Planejamento do projeto',
};
const auditActionLabels: Record<string, string> = {
  criado: 'Criado', criada: 'Criada', criado_por_checklist_edital: 'Tarefa criada pelo checklist',
  atualizado: 'Dados atualizados', atualizada: 'Dados atualizados', atualizado_por: 'Dados atualizados',
  excluido: 'Excluído', excluida: 'Excluída', arquivado: 'Arquivado', convidado: 'Convite enviado',
  criada_por_checklist: 'Criada pelo checklist', atualizadas: 'Acessos atualizados',
  estagio_alterado: 'Etapa alterada', proxima_acao_alterada: 'Próxima ação alterada',
  comentario_adicionado: 'Comentário adicionado', status_alterado: 'Situação alterada', concluida: 'Concluída',
};

function auditValue(alteracoes: Record<string, unknown>, field: string) {
  const value = alteracoes[field];
  return isAuditRecord(value) && Object.hasOwn(value, 'novo') ? value.novo : value;
}

function readableField(field: string) {
  if (auditFieldLabels[field]) return auditFieldLabels[field];
  return field.replace(/_ids?$/, '').split('_').filter(Boolean)
    .map((part) => part.charAt(0).toLocaleUpperCase('pt-BR') + part.slice(1)).join(' ') || 'Outro campo';
}

function isAuditRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function request<T>(token: string, path: string, options: RequestInit = {}): Promise<T> {
  options = validateOutgoingRequest(path, options);
  const currentToken = await getCurrentAccessToken();
  const response = await fetch(`${apiBaseUrl.replace(/\/$/, '')}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${currentToken}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => null) as { message?: string } | null;
  if (!response.ok) throw new Error(result?.message ?? `Erro HTTP ${response.status}.`);
  return result as T;
}

export default function AdminUsersScreen({ token }: { token: string }) {
  const [users, setUsers] = useState<User[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [draft, setDraft] = useState<Draft>({ nome: '', email: '', cargo: 'Operador', equipe_id: null });
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [teamsLoading, setTeamsLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [auditPage, setAuditPage] = useState(0);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditLoading, setAuditLoading] = useState(true);
  const [auditError, setAuditError] = useState('');
  const [auditRefreshKey, setAuditRefreshKey] = useState(0);
  const auditPageRef = useRef(0);
  const auditTotalRef = useRef(0);
  const auditCacheRef = useRef(new Map<number, AuditEvent[]>());
  const auditBatchCursorsRef = useRef(new Map<number, string | null>());
  const auditInFlightRef = useRef(new Map<number, Promise<void>>());
  const auditEpochRef = useRef(0);
  const auditAbortRef = useRef<AbortController | null>(null);
  const [permissionUser, setPermissionUser] = useState<User | null>(null);
  const [permissions, setPermissions] = useState<UserModulePermission[]>([]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await request<{ data: User[] }>(token, '/api/v1/usuarios?limit=100&offset=0');
      setUsers(result.data ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível carregar usuários.');
    } finally { setLoading(false); }
  }, [token]);
  const loadTeams = useCallback(async () => {
    setTeamsLoading(true);
    try {
      const result = await request<Team[]>(token, '/api/v1/equipes');
      setTeams(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível carregar as equipes.');
    } finally { setTeamsLoading(false); }
  }, [token]);

  const invalidateAuditCache = useCallback((resetToFirstPage = true) => {
    auditEpochRef.current += 1;
    auditAbortRef.current?.abort();
    auditAbortRef.current = null;
    auditCacheRef.current.clear();
    auditBatchCursorsRef.current.clear();
    auditInFlightRef.current.clear();
    if (resetToFirstPage) {
      auditPageRef.current = 0;
      setAuditPage(0);
    }
    setAuditRefreshKey((key) => key + 1);
  }, []);

  const loadAuditBatch = useCallback((batchIndex: number) => {
    const existing = auditInFlightRef.current.get(batchIndex);
    if (existing) return existing;

    const epoch = auditEpochRef.current;
    if (!auditAbortRef.current || auditAbortRef.current.signal.aborted) {
      auditAbortRef.current = new AbortController();
    }
    const { signal } = auditAbortRef.current;

    const params = new URLSearchParams({ limit: String(AUDIT_BATCH_SIZE) });
    if (batchIndex === 0) {
      params.set('offset', '0');
    } else {
      const knownCursor = auditBatchCursorsRef.current.get(batchIndex);
      if (knownCursor === null) {
        return Promise.resolve();
      }
      if (knownCursor) {
        params.set('cursor', knownCursor);
      } else {
        params.set('offset', String(batchIndex * AUDIT_BATCH_SIZE));
      }
      params.set('include_total', 'false');
    }

    const promise = request<AuditResponse>(token, `/api/v1/auditoria?${params.toString()}`, { signal })
      .then((result) => {
        if (auditEpochRef.current !== epoch) return;
        const rows = result.data ?? [];
        for (let offsetPage = 0; offsetPage < AUDIT_PAGES_PER_BATCH; offsetPage += 1) {
          const pageNumber = batchIndex * AUDIT_PAGES_PER_BATCH + offsetPage;
          const slice = rows.slice(offsetPage * AUDIT_PAGE_SIZE, (offsetPage + 1) * AUDIT_PAGE_SIZE);
          auditCacheRef.current.set(pageNumber, slice);
        }
        const pagination = result.pagination;
        if (typeof pagination?.total === 'number') {
          auditTotalRef.current = pagination.total;
          setAuditTotal(pagination.total);
        }
        const hasMore = Boolean(pagination?.has_more);
        auditBatchCursorsRef.current.set(
          batchIndex + 1,
          hasMore ? (pagination?.next_cursor ?? null) : null
        );
      })
      .finally(() => {
        auditInFlightRef.current.delete(batchIndex);
      });

    auditInFlightRef.current.set(batchIndex, promise);
    return promise;
  }, [token]);

  const prefetchNextBatchIfNeeded = useCallback((page: number) => {
    const currentBatch = Math.floor(page / AUDIT_PAGES_PER_BATCH);
    const positionInBatch = page % AUDIT_PAGES_PER_BATCH;
    if (positionInBatch < AUDIT_PAGES_PER_BATCH - 2) return;
    const nextBatch = currentBatch + 1;
    const nextBatchFirstPage = nextBatch * AUDIT_PAGES_PER_BATCH;
    if (auditTotalRef.current > 0 && nextBatchFirstPage * AUDIT_PAGE_SIZE >= auditTotalRef.current) return;
    if (auditCacheRef.current.has(nextBatchFirstPage)) return;
    if (auditBatchCursorsRef.current.get(nextBatch) === null) return;
    void loadAuditBatch(nextBatch).catch(() => {});
  }, [loadAuditBatch]);

  useEffect(() => { void loadUsers(); }, [loadUsers]);
  useEffect(() => { void loadTeams(); }, [loadTeams]);
  useEffect(() => () => { auditAbortRef.current?.abort(); }, []);
  useEffect(() => {
    auditPageRef.current = auditPage;
    const cached = auditCacheRef.current.get(auditPage);
    if (cached !== undefined) {
      setAudit(cached);
      setAuditLoading(false);
      setAuditError('');
      prefetchNextBatchIfNeeded(auditPage);
      return;
    }

    let cancelled = false;
    const batchIndex = Math.floor(auditPage / AUDIT_PAGES_PER_BATCH);
    setAuditLoading(true);
    setAuditError('');

    void loadAuditBatch(batchIndex)
      .then(() => {
        if (cancelled || auditPageRef.current !== auditPage) return;
        setAudit(auditCacheRef.current.get(auditPage) ?? []);
        prefetchNextBatchIfNeeded(auditPage);
      })
      .catch((cause) => {
        if (cancelled || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setAuditError(cause instanceof Error ? cause.message : 'Não foi possível carregar as alterações recentes.');
      })
      .finally(() => {
        if (!cancelled && auditPageRef.current === auditPage) setAuditLoading(false);
      });

    return () => { cancelled = true; };
  }, [auditPage, auditRefreshKey, loadAuditBatch, prefetchNextBatchIfNeeded]);

  function displayAuditValue(field: string, value: unknown) {
    if (field === 'equipe_id') {
      if (value === null) return 'Sem equipe';
      return teams.find((team) => team.id === Number(value))?.nome ?? 'Equipe não disponível';
    }
    if (field === 'responsavel_id' || field === 'concluido_por') {
      if (value === null) return 'Sem responsável';
      return users.find((user) => user.id === Number(value))?.nome ?? 'Responsável associado';
    }
    if (field.endsWith('_id')) {
      const label = readableField(field);
      return value === null ? `Sem ${label.toLocaleLowerCase('pt-BR')}` : `${label} associado`;
    }
    if (field === 'responsaveis_ids' && Array.isArray(value)) {
      const names = value.map((id) => users.find((user) => user.id === Number(id))?.nome).filter(Boolean);
      return names.length ? names.join(', ') : value.length ? `${value.length} responsáveis` : 'Sem responsáveis';
    }
    if (field === 'ativo') return value ? 'Ativo' : 'Desativado';
    if (field === 'avatar') return value ? 'Foto definida' : 'Sem foto';
    if (value === null || value === undefined || value === '') return 'Não informado';
    if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(value).toLocaleString('pt-BR');
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR');
    if (typeof value === 'string' && value.includes('_')) return value.replaceAll('_', ' ').replace(/^./, (letter) => letter.toLocaleUpperCase('pt-BR'));
    return String(value);
  }

  function renderAuditChanges(entry: AuditEvent) {
    const changes = Object.entries(entry.alteracoes ?? {});
    if (entry.entidade === 'usuario_permissoes') {
      return changes.map(([moduleKey, rawChange]) => {
        if (!isAuditRecord(rawChange)) return null;
        const anterior = isAuditRecord(rawChange.anterior) ? rawChange.anterior : {};
        const novo = isAuditRecord(rawChange.novo) ? rawChange.novo : rawChange;
        const hasPrevious = Object.hasOwn(rawChange, 'anterior');
        const permissionChanges = (['visualizar', 'gerenciar'] as const).flatMap((permission) => {
          const before = anterior[permission];
          const after = novo[permission];
          if (after === undefined || (hasPrevious && before === after)) return [];
          const label = permission === 'visualizar' ? 'Visualizar' : 'Gerenciar';
          return [hasPrevious
            ? `${label}: ${before ? 'Sim' : 'Não'} → ${after ? 'Sim' : 'Não'}`
            : `${label}: ${after ? 'Sim' : 'Não'}`];
        });
        return permissionChanges.length ? <span className="admin-audit-change" key={moduleKey}><strong>{accessModuleLabels[moduleKey] ?? 'Acesso'}</strong>: {permissionChanges.join(' · ')}</span> : null;
      });
    }

    return changes.map(([field, rawChange]) => {
      const change = isAuditRecord(rawChange) ? rawChange : { novo: rawChange };
      const label = readableField(field);
      const before = change.anterior;
      const after = change.novo;
      const hasPrevious = Object.hasOwn(change, 'anterior');
      if (entry.acao !== 'convidado' && hasPrevious && before === after) return null;
      const value = hasPrevious
        ? `${displayAuditValue(field, before)} → ${displayAuditValue(field, after)}`
        : displayAuditValue(field, after);
      return <span className="admin-audit-change" key={field}><strong>{label}:</strong> {value}</span>;
    });
  }

  async function invite(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      await request<User>(token, '/api/v1/usuarios', { method: 'POST', body: JSON.stringify({ ...draft, nome: draft.nome.trim(), email: draft.email.trim() }) });
      setDraft({ nome: '', email: '', cargo: 'Operador', equipe_id: null });
      setNotice('Convite enviado. A pessoa deverá abrir o e-mail e definir a senha.');
      await loadUsers();
      invalidateAuditCache(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível convidar.'); }
    finally { setSaving(false); }
  }

  async function assignTeam(user: User, equipeId: number | null) {
    if (user.equipe_id === equipeId) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const updated = await request<User>(token, `/api/v1/usuarios/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ equipe_id: equipeId }),
      });
      setUsers((current) => current.map((item) => item.id === updated.id ? updated : item));
      setNotice(`Equipe de ${user.nome} atualizada.`);
      invalidateAuditCache(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível alterar a equipe do usuário.');
    } finally { setSaving(false); }
  }

  async function changeRole(user: User) {
    const cargo = user.cargo === 'Administrador' ? 'Operador' : 'Administrador';
    if (!window.confirm(`Alterar ${user.nome} para ${cargo}?`)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await request<User>(token, `/api/v1/usuarios/${user.id}`, { method: 'PATCH', body: JSON.stringify({ cargo }) });
      setNotice('Cargo atualizado.'); await loadUsers();
      invalidateAuditCache(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível alterar o cargo.'); }
    finally { setSaving(false); }
  }

  async function toggleActive(user: User) {
    const action = user.ativo ? 'desativar' : 'reativar';
    if (!window.confirm(`Deseja ${action} o acesso de ${user.nome}?`)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await request<User>(token, `/api/v1/usuarios/${user.id}`, { method: 'PATCH', body: JSON.stringify({ ativo: !user.ativo }) });
      setNotice(user.ativo ? 'Usuário desativado.' : 'Usuário reativado.'); await loadUsers();
      invalidateAuditCache(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : `Não foi possível ${action} o usuário.`); }
    finally { setSaving(false); }
  }

  async function editPermissions(user: User) {
    setSaving(true); setError('');
    try {
      const result = await request<{ data: UserModulePermission[] }>(token, `/api/v1/usuarios/${user.id}/permissoes`);
      setPermissions(result.data); setPermissionUser(user);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível carregar as permissões.'); }
    finally { setSaving(false); }
  }

  async function savePermissions(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault(); if (!permissionUser) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await request(token, `/api/v1/usuarios/${permissionUser.id}/permissoes`, { method: 'PUT', body: JSON.stringify({ permissoes: permissions }) });
      setNotice(`Acessos de ${permissionUser.nome} atualizados.`); setPermissionUser(null);
      invalidateAuditCache(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível salvar as permissões.'); }
    finally { setSaving(false); }
  }

  const filtered = users.filter((user) => `${user.nome} ${user.email} ${user.cargo ?? ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')));
  const auditTotalPages = Math.max(1, Math.ceil(auditTotal / AUDIT_PAGE_SIZE));
  const hasNextAuditPage = (auditPage + 1) * AUDIT_PAGE_SIZE < auditTotal;
  return <section className="screen-content">
    <div className="screen-head"><div><p className="eyebrow">ADMINISTRAÇÃO</p><h1>Usuários</h1><p>Convide e gerencie os acessos ao SafeHub.</p></div></div>
    {error && <div className="workspace-alert" role="alert">{error}</div>}
    {notice && <div className="workspace-notice" role="status">{notice}</div>}
    <form className="admin-invite-card card" onSubmit={(event) => void invite(event)}>
      <div><span className="eyebrow">NOVO ACESSO</span><h2>Convidar usuário</h2><p>O SafeHub envia um e-mail para a pessoa criar a senha.</p></div>
      <label>Nome<input autoComplete="name" maxLength={200} onChange={(event) => setDraft({ ...draft, nome: event.target.value })} required value={draft.nome} /></label>
      <label>E-mail<input autoComplete="email" maxLength={320} onChange={(event) => setDraft({ ...draft, email: event.target.value })} required type="email" value={draft.email} /></label>
      <label>Acesso<select onChange={(event) => setDraft({ ...draft, cargo: event.target.value as Draft['cargo'] })} value={draft.cargo}><option value="Operador">Operador</option><option value="Administrador">Administrador</option></select></label>
      <label>Equipe<select disabled={teamsLoading} onChange={(event) => setDraft({ ...draft, equipe_id: event.target.value ? Number(event.target.value) : null })} value={draft.equipe_id ?? ''}><option value="">Sem equipe</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.nome}</option>)}</select></label>
      <button className="btn btn-primary" disabled={saving} type="submit">{saving ? 'Enviando…' : 'Enviar convite'}</button>
    </form>
    <div className="card client-table-card">
      <div className="table-toolbar"><div><strong>Contas SafeHub</strong><span>{filtered.length} registros</span></div><input aria-label="Buscar usuários" onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por nome ou e-mail" value={search} /></div>
      {loading ? <TableSkeleton columns={5} label="Carregando usuários" rows={5} /> : filtered.length === 0 ? <div className="table-state">Nenhum usuário encontrado.</div> : <div className="table-scroll"><table className="workspace-table"><thead><tr><th>Usuário</th><th>Acesso</th><th>Equipe</th><th>Situação</th><th className="table-actions-heading">Ações</th></tr></thead><tbody>{filtered.map((user) => <tr key={user.id}><td><strong>{user.nome}</strong><small>{user.email}</small></td><td>{user.cargo ?? 'Sem cargo'}</td><td><select aria-label={`Equipe de ${user.nome}`} disabled={saving || teamsLoading} onChange={(event) => void assignTeam(user, event.target.value ? Number(event.target.value) : null)} value={user.equipe_id ?? ''}><option value="">Sem equipe</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.nome}</option>)}</select></td><td><span className={`status-pill ${user.ativo ? 'status-fechado' : 'status-perdido'}`}>{user.ativo ? 'Ativo' : 'Desativado'}</span></td><td className="table-actions"><button className="table-action" disabled={saving || !user.ativo || user.cargo === 'Administrador'} onClick={() => void editPermissions(user)} type="button">Permissões</button><button className="table-action" disabled={saving || !user.ativo} onClick={() => void changeRole(user)} type="button">Tornar {user.cargo === 'Administrador' ? 'operador' : 'admin'}</button><button className={`table-action${user.ativo ? ' danger' : ''}`} disabled={saving} onClick={() => void toggleActive(user)} type="button">{user.ativo ? 'Desativar' : 'Reativar'}</button></td></tr>)}</tbody></table></div>}
    </div>
    <section className="card admin-audit-card">
      <div className="table-toolbar"><div><strong>Alterações recentes</strong><span>Trilha de auditoria · {auditTotal} registros</span></div></div>
      {auditError && <div className="workspace-alert admin-audit-alert" role="alert">{auditError}</div>}
      {auditLoading && audit.length === 0 ? (
        <TableSkeleton columns={5} label="Carregando alterações recentes" rows={5} />
      ) : audit.length || auditPage > 0 ? <>
        {audit.length ? (
          <div aria-busy={auditLoading} className={`table-scroll${auditLoading ? ' is-loading' : ''}`}><table className="workspace-table"><thead><tr><th>Quando</th><th>Autor</th><th>Registro</th><th>Alteração</th><th>Campos e valores</th></tr></thead><tbody>{audit.map((entry) => {
          const isUserEntry = entry.entidade === 'usuario' || entry.entidade === 'usuario_permissoes';
          const target = isUserEntry ? users.find((user) => user.id === Number(entry.entidade_id)) : null;
          const entityLabel = auditEntityLabels[entry.entidade] ?? 'Registro';
          const recordTitle = auditValue(entry.alteracoes ?? {}, 'nome') ?? auditValue(entry.alteracoes ?? {}, 'titulo');
          const targetLabel = target
            ? <><strong>{target.nome}</strong><small>{target.email}</small></>
            : isUserEntry
              ? entry.acao === 'convidado'
                ? <><strong>{String(auditValue(entry.alteracoes ?? {}, 'nome') ?? 'Novo usuário')}</strong><small>{String(auditValue(entry.alteracoes ?? {}, 'email') ?? '')}</small></>
                : 'Usuário não disponível'
              : typeof recordTitle === 'string' && recordTitle
                ? <><strong>{entityLabel}</strong><small>{recordTitle}</small></>
                : entityLabel;
          const actionLabel = auditActionLabels[entry.acao] ?? 'Alteração registrada';
          return <tr key={entry.id}>
            <td>{new Date(entry.criado_em).toLocaleString('pt-BR')}</td>
            <td>{entry.usuario_nome ?? 'Conta removida'}</td>
            <td className="admin-audit-target">{targetLabel}</td>
            <td>{actionLabel}</td>
            <td><div className="admin-audit-changes">{renderAuditChanges(entry)}</div></td>
          </tr>;
        })}</tbody></table></div>
        ) : (
          <p className="table-state">Nenhuma alteração nesta página.</p>
        )}
        <div className="admin-audit-pagination">
          <div className="admin-audit-pagination-meta">
            <span className="admin-audit-pagination-title">
              Página <strong>{auditPage + 1}</strong> de <strong>{auditTotalPages}</strong>
            </span>
            {auditLoading && <span className="admin-audit-pagination-loading" role="status">Carregando…</span>}
          </div>
          <nav aria-label="Paginação de alterações recentes" className="admin-audit-pagination-controls">
            <button
              className="table-action admin-audit-page-btn"
              disabled={auditPage === 0}
              onClick={() => setAuditPage((page) => Math.max(0, page - 1))}
              type="button"
            >
              <Icon name="chevron-left" size={15} />
              <span>Anterior</span>
            </button>
            <button
              className="table-action admin-audit-page-btn"
              disabled={!hasNextAuditPage}
              onClick={() => setAuditPage((page) => page + 1)}
              onFocus={() => prefetchNextBatchIfNeeded(auditPage + 1)}
              onMouseEnter={() => prefetchNextBatchIfNeeded(auditPage + 1)}
              type="button"
            >
              <span>Próxima</span>
              <Icon name="chevron-right" size={15} />
            </button>
          </nav>
        </div>
      </> : !auditError ? <p className="table-state">Nenhuma alteração registrada ainda.</p> : null}
    </section>
    {permissionUser && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setPermissionUser(null); }}>
      <form className="client-modal admin-permissions-modal" onSubmit={(event) => void savePermissions(event)}>
        <div className="client-modal-heading"><div><span className="eyebrow">ACESSO POR MÓDULO</span><h2>{permissionUser.nome}</h2><p>Administradores mantêm acesso global. Gerenciar inclui visualizar.</p></div><button aria-label="Fechar" className="modal-close" onClick={() => setPermissionUser(null)} type="button"><Icon name="close" size={17} /></button></div>
        <div className="admin-permission-table"><div className="admin-permission-head"><span>Módulo</span><span>Visualizar</span><span>Gerenciar</span></div>{accessModules.map(([key,label]) => {
          const permission=permissions.find((item)=>item.modulo===key);
          return <div className="admin-permission-row" key={key}><strong>{label}</strong><label><input checked={permission?.visualizar ?? false} onChange={(event)=>setPermissions((items)=>items.map((item)=>item.modulo===key?{...item,visualizar:event.target.checked,gerenciar:event.target.checked?item.gerenciar:false}:item))} type="checkbox"/> Visualizar</label><label><input checked={permission?.gerenciar ?? false} onChange={(event)=>setPermissions((items)=>items.map((item)=>item.modulo===key?{...item,gerenciar:event.target.checked,visualizar:event.target.checked||item.visualizar}:item))} type="checkbox"/> Gerenciar</label></div>;
        })}</div>
        <div className="modal-actions"><button className="btn btn-ghost" disabled={saving} onClick={()=>setPermissionUser(null)} type="button">Cancelar</button><button className="btn btn-primary" disabled={saving} type="submit">{saving?'Salvando…':'Salvar permissões'}</button></div>
      </form>
    </div>}
  </section>;
}
