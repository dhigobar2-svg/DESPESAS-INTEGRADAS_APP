// Exclusão com lixeira, restauração de backup e cópias de segurança.
// Um código só para os dois servidores: `api.mts` (Postgres) e `server.ts` (SQLite)
// entregam um `Banco`; o SQL daqui funciona nos dois ($1, $2… nos parâmetros).
import { CHAVES, LISTAS, validarBackup, type Backup, type Linha, type Modo } from "../lib/backup.ts";
import { USOS } from "../lib/lixeira.ts";
import { errosDaLinha } from "../lib/validar.ts";

export type Q = (sql: string, params?: unknown[]) => Promise<Linha[]>;
export interface Banco {
  q: Q;
  /** Tudo ou nada. `foto`: enxerga o banco como estava no início (restauração). */
  tx<T>(f: (q: Q) => Promise<T>, foto?: boolean): Promise<T>;
}
export interface Resposta { status: number; corpo: Record<string, unknown> }

/** Colunas aceitas por tabela: a única barreira contra SQL vindo de nomes de coluna do cliente. */
export const COLUNAS: Record<string, string[]> = {
  expenses:           ["id", "category_id", "description", "date", "due_date", "value", "responsible_id", "paid", "notes", "created_by", "recurring_id", "installment_id", "installment_no", "installment_total", "updated_at"],
  categories:         ["id", "name", "color", "updated_at"],
  responsibles:       ["id", "name", "photo", "updated_at"],
  budgets:            ["id", "category_id", "month", "limit_value", "updated_at"],
  recurring_expenses: ["id", "category_id", "description", "value", "responsible_id", "day_of_month", "active", "frequency", "interval_n", "start_date", "updated_at"],
  incomes:            ["id", "description", "value", "date", "type", "responsible_id", "notes", "recurring", "recurring_income_id", "created_by", "updated_at"],
  income_types:       ["id", "name", "color", "updated_at"],
  recurring_incomes:  ["id", "description", "value", "type", "responsible_id", "day_of_month", "active", "frequency", "interval_n", "start_date", "updated_at"],
  recurring_skips:    ["id", "recurring_id", "month"],
  notes:              ["id", "title", "content", "updated_at"],
};
// Só na volta de uma linha que já existiu: a data de criação original.
const colunasDe = (t: string) => t === "expenses" ? [...COLUNAS[t], "created_at"] : COLUNAS[t];
const PADRAO: Linha = { paid: 0, active: 1, recurring: 0, type: "outro", title: "", content: "" };

const EXCLUIVEIS = Object.keys(COLUNAS).filter(t => t !== "recurring_skips");
export const DIAS_LIXEIRA = 30;
const COPIAS = 5;

const erro = (status: number, error: string, extra: Linha = {}): Resposta => ({ status, corpo: { error, ...extra } });
const texto = (v: unknown, max = 60) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
const lista = (n: number, de = 1) => Array.from({ length: n }, (_, i) => `$${i + de}`).join(", ");
const chaveLixeira = (tabela: string, id: string) => `${tabela}:${id}`;

const valor = (col: string, l: Linha) => {
  let v = l[col] ?? PADRAO[col] ?? null;
  if (typeof v === "boolean") v = v ? 1 : 0;
  if (v === "" && col.endsWith("_id")) v = null;
  if (col === "created_at" && Number.isNaN(Date.parse(String(v)))) v = null;
  return v;
};

/** Grava várias linhas por comando: uma restauração inteira cabe em poucas idas ao banco. */
async function gravar(q: Q, tabela: string, linhas: Linha[]) {
  const cols = colunasDe(tabela).filter(c => linhas.some(l => l[c] !== undefined));
  const atualiza = cols.filter(c => c !== "id").map(c =>
    // Arquivo antigo pode não ter a data de criação: não apaga a que já existe.
    c === "created_at" ? `${c} = COALESCE(EXCLUDED.${c}, ${tabela}.${c})` : `${c} = EXCLUDED.${c}`).join(", ");
  for (let i = 0; i < linhas.length; i += 200) {
    const lote = linhas.slice(i, i + 200);
    await q(`INSERT INTO ${tabela} (${cols.join(", ")}) VALUES ${lote.map((_, n) => `(${lista(cols.length, n * cols.length + 1)})`).join(", ")} ` +
      (atualiza ? `ON CONFLICT (id) DO UPDATE SET ${atualiza}` : "ON CONFLICT (id) DO NOTHING"),
      lote.flatMap(l => cols.map(c => valor(c, l))));
  }
}

// ─── Exclusão ─────────────────────────────────────────────────────────────────

async function paraLixeira(q: Q, tabela: string, linha: Linha, por: string | null, vinculos: unknown = null) {
  await q(`INSERT INTO lixeira (id, tabela, item_id, dados, vinculos, excluido_em, excluido_por) VALUES (${lista(7)})
    ON CONFLICT (id) DO UPDATE SET dados = EXCLUDED.dados, vinculos = EXCLUDED.vinculos, excluido_em = EXCLUDED.excluido_em,
      excluido_por = EXCLUDED.excluido_por, restaurado_em = NULL, restaurado_por = NULL`,
    [chaveLixeira(tabela, String(linha.id)), tabela, linha.id, JSON.stringify(linha), vinculos ? JSON.stringify(vinculos) : null, new Date().toISOString(), por]);
}

/**
 * corpo: `por` (quem excluiu), `dados` (linha que ainda não tinha chegado aqui:
 * lançada sem internet, ou previsão ignorada) e `transferir_para`.
 */
export async function excluir(banco: Banco, tabela: string, id: string, corpo: Linha = {}): Promise<Resposta> {
  if (!EXCLUIVEIS.includes(tabela)) return erro(400, "Tabela inválida.");
  const por = texto(corpo.por), destino = texto(corpo.transferir_para, 200);
  return banco.tx(async q => {
    const [atual] = await q(`SELECT * FROM ${tabela} WHERE id = $1`, [id]);
    const uso = USOS[tabela];
    let vinculos: { destino: string; ids: Record<string, string[]> } | null = null;
    if (uso && atual) {
      const ids: Record<string, string[]> = {};
      for (const { tabela: t, col } of uso.refs) {
        const l = await q(`SELECT id FROM ${t} WHERE ${col} = $1`, [id]);
        if (l.length) ids[t] = l.map(x => String(x.id));
      }
      if (Object.keys(ids).length) {
        if (!destino) {
          return erro(409, `"${atual.name}" está em uso e não pode ser excluído direto. Em Configurações, escolha para onde mandar os lançamentos.`,
            { usos: Object.fromEntries(Object.entries(ids).map(([t, l]) => [t, l.length])) });
        }
        const [d] = await q(`SELECT id FROM ${tabela} WHERE id = $1`, [destino]);
        if (!d || destino === id) return erro(400, `Escolha outro cadastro para receber os lançamentos de "${atual.name}".`);
        const agora = new Date().toISOString();
        for (const { tabela: t, col } of uso.refs) {
          if (!ids[t]) continue;
          if (t === "budgets") {
            // Um orçamento por categoria e mês: onde o destino já tem o seu, ele fica.
            for (const b of await q("SELECT * FROM budgets WHERE category_id = $1 AND month IN (SELECT month FROM budgets WHERE category_id = $2)", [id, destino])) {
              await paraLixeira(q, "budgets", b, por);
              await q("DELETE FROM budgets WHERE id = $1", [b.id]);
              ids.budgets = ids.budgets.filter(x => x !== b.id);
            }
          }
          await q(`UPDATE ${t} SET ${col} = $1, updated_at = $2 WHERE ${col} = $3`, [destino, agora, id]);
        }
        vinculos = { destino, ids };
      }
    }

    const enviado = corpo.dados && typeof corpo.dados === "object" && (corpo.dados as Linha).id === id
      ? Object.fromEntries(Object.entries(corpo.dados as Linha).filter(([k]) => COLUNAS[tabela].includes(k))) : null;
    const linha = atual || enviado ? { ...atual, ...enviado } as Linha : null;
    if (linha) {
      await paraLixeira(q, tabela, linha, por, vinculos);
      await q(`DELETE FROM ${tabela} WHERE id = $1`, [id]);
    }
    await q("DELETE FROM lixeira WHERE excluido_em < $1", [limite()]);
    return { status: 200, corpo: { success: true } };
  });
}

const limite = () => new Date(Date.now() - DIAS_LIXEIRA * 86_400_000).toISOString();

/** Chamado pelo sync: linha regravada (o "Desfazer") deixa de estar na lixeira. */
export async function marcarVivas(q: Q, tabela: string, ids: string[]) {
  if (!ids.length || tabela === "recurring_skips") return;
  for (let i = 0; i < ids.length; i += 500) {
    const lote = ids.slice(i, i + 500);
    await q(`UPDATE lixeira SET restaurado_em = $1 WHERE restaurado_em IS NULL AND id IN (${lista(lote.length, 2)})`,
      [new Date().toISOString(), ...lote.map(id => chaveLixeira(tabela, id))]);
  }
}

// ─── Lixeira ──────────────────────────────────────────────────────────────────

async function listarLixeira(banco: Banco): Promise<Resposta> {
  const linhas = await banco.q("SELECT * FROM lixeira WHERE excluido_em >= $1 ORDER BY excluido_em DESC", [limite()]);
  return { status: 200, corpo: { dias: DIAS_LIXEIRA, itens: linhas.map(l => {
    const { photo: _foto, ...dados } = JSON.parse(String(l.dados)) as Linha;
    return { tabela: l.tabela, id: l.item_id, dados, excluido_em: l.excluido_em, excluido_por: l.excluido_por,
      restaurado_em: l.restaurado_em, restaurado_por: l.restaurado_por };
  }) } };
}

const existe = async (q: Q, t: string, x: unknown) => (await q(`SELECT id FROM ${t} WHERE id = $1`, [x])).length > 0;

/** Acerta `linha` quando o cadastro que ela usa não existe mais. false = não há como. */
async function refazerVinculos(q: Q, tabela: string, linha: Linha, por: string | null, avisos: string[]): Promise<boolean> {
  // O cadastro que este item usava pode ter saído depois dele: segue a
  // transferência feita, traz o cadastro de volta ou, sem nenhum dos dois, fica sem.
  for (const [cadastro, { refs, oQue }] of Object.entries(USOS)) {
    const col = refs.find(r => r.tabela === tabela)?.col;
    if (!col || !linha[col] || await existe(q, cadastro, linha[col])) continue;
    const [c] = await q("SELECT * FROM lixeira WHERE id = $1", [chaveLixeira(cadastro, String(linha[col]))]);
    const para = c?.vinculos ? (JSON.parse(String(c.vinculos)) as { destino: string }).destino : null;
    if (para && await existe(q, cadastro, para)) linha[col] = para;
    else if (!(await restaurarItem(q, cadastro, String(linha[col]), por, avisos))) {
      if (tabela === "budgets") { avisos.push("A categoria desse orçamento não existe mais."); return false; }
      if (col === "type") continue; // tipo de entrada não é chave estrangeira
      linha[col] = null;
      avisos.push(`"${linha.description ?? "Item"}" ficou sem ${oQue}, porque o cadastro não existe mais.`);
    }
  }
  return true;
}

// ─── Conferência antes de gravar ──────────────────────────────────────────────

export interface Recusada { table: string; id: string; nome: string; motivos: string[] }

/**
 * Separa o que o sync pode gravar. Uma linha inválida não derruba as outras.
 * Dado antigo incompleto continua editável: só conta o problema que está
 * ENTRANDO, não o que já estava guardado (na linha, na lixeira ou na recorrência).
 */
export async function conferirLinhas(q: Q, tabela: string, itens: Linha[]): Promise<{ boas: Linha[]; recusadas: Recusada[] }> {
  const usa = Object.entries(USOS).flatMap(([cadastro, { refs }]) => refs.filter(r => r.tabela === tabela).map(r => ({ cadastro, col: r.col })));
  if (!usa.length || !itens.length) return { boas: itens, recusadas: [] };
  const ids = async (t: string) => new Set((await q(`SELECT id FROM ${t}`)).map(l => String(l.id)));
  const cats = await ids("categories"), resps = await ids("responsibles");
  const regras = { temCategorias: cats.size > 0, temResponsaveis: resps.size > 0 };
  const boas: Linha[] = [], recusadas: Recusada[] = [];
  for (const item of itens) {
    const recusar = (motivos: string[]) => recusadas.push({ table: tabela, id: String(item.id), nome: String(item.description ?? "").slice(0, 60), motivos });
    let erros = errosDaLinha(tabela, item, regras);
    if (Object.keys(erros).length) {
      const bases = await q(`SELECT * FROM ${tabela} WHERE id = $1`, [item.id]);
      const [lixo] = await q("SELECT dados FROM lixeira WHERE id = $1", [chaveLixeira(tabela, String(item.id))]);
      if (lixo) bases.push(JSON.parse(String(lixo.dados)));
      const modelo = item.recurring_id ?? item.recurring_income_id;
      if (modelo) bases.push(...await q(`SELECT * FROM recurring_${tabela} WHERE id = $1`, [modelo]));
      const mesmo = (c: string) => bases.some(b => c in b && String(b[c] ?? "") === String(item[c] ?? ""));
      erros = Object.fromEntries(Object.entries(erros).filter(([c]) => !mesmo(c)));
    }
    const motivos = Object.values(erros);
    if (motivos.length) { recusar(motivos); continue; }
    // Lançado sem internet num cadastro que outro aparelho excluiu enquanto isso.
    let linha = item;
    if (usa.some(({ cadastro, col }) => col !== "type" && linha[col] && !(cadastro === "categories" ? cats : resps).has(String(linha[col])))) {
      linha = { ...item };
      if (!(await refazerVinculos(q, tabela, linha, null, []))) { recusar(["A categoria não existe mais."]); continue; }
    }
    boas.push(linha);
  }
  return { boas, recusadas };
}

async function restaurarItem(q: Q, tabela: string, id: string, por: string | null, avisos: string[]): Promise<boolean> {
  const [reg] = await q("SELECT * FROM lixeira WHERE id = $1 AND restaurado_em IS NULL", [chaveLixeira(tabela, id)]);
  if (!reg) return false;
  const linha = JSON.parse(String(reg.dados)) as Linha;

  if (!(await existe(q, tabela, id))) {
    if (tabela === "budgets" && (await q("SELECT id FROM budgets WHERE category_id = $1 AND month = $2", [linha.category_id, linha.month])).length) {
      avisos.push("Já existe um orçamento para essa categoria e mês. O atual foi mantido.");
      return false;
    }
    if (!(await refazerVinculos(q, tabela, linha, por, avisos))) return false;
    await gravar(q, tabela, [linha]);
    if (reg.vinculos) {
      const { destino, ids } = JSON.parse(String(reg.vinculos)) as { destino: string; ids: Record<string, string[]> };
      for (const { tabela: t, col } of USOS[tabela].refs) {
        for (let i = 0; i < (ids[t]?.length ?? 0); i += 500) {
          const lote = ids[t].slice(i, i + 500);
          await q(`UPDATE ${t} SET ${col} = $1, updated_at = $2 WHERE ${col} = $3 AND id IN (${lista(lote.length, 4)})`,
            [id, new Date().toISOString(), destino, ...lote]);
        }
      }
    }
  }
  await q("UPDATE lixeira SET restaurado_em = $1, restaurado_por = $2 WHERE id = $3", [new Date().toISOString(), por, reg.id]);
  return true;
}

async function restaurarDaLixeira(banco: Banco, corpo: Linha): Promise<Resposta> {
  const { tabela, id } = corpo;
  if (typeof tabela !== "string" || !COLUNAS[tabela] || typeof id !== "string") return erro(400, "Item inválido.");
  const avisos: string[] = [];
  const voltou = await banco.tx(q => restaurarItem(q, tabela, id, texto(corpo.por), avisos));
  return voltou ? { status: 200, corpo: { success: true, avisos } }
    : erro(409, avisos[0] ?? "Este item não está mais na lixeira.");
}

// ─── Backup ───────────────────────────────────────────────────────────────────

/** O banco inteiro no formato do backup (a lixeira fica de fora). */
export async function montarBackup(q: Q, origem: string): Promise<Backup> {
  const b: Backup = { app: "despesas-integradas", version: 1, exported_at: new Date().toISOString(), origem };
  b.profile = ((await q("SELECT * FROM user_profile WHERE id = 'default'"))[0] ?? { id: "default", name: "Usuário" }) as unknown as Backup["profile"];
  for (const c of CHAVES) b[c] = await q(`SELECT * FROM ${LISTAS[c].tabela}`);
  return b;
}

// Quem é apontado entra primeiro e sai por último.
const ORDEM = ["categories", "responsibles", "incomeTypes", "expenses", "budgets", "recurring", "incomes", "recurringIncomes", "recurringSkips", "notes"] as const;

/**
 * Numa transação só: guarda o estado atual e aplica o backup. Qualquer falha
 * desfaz tudo, inclusive a cópia, e o banco continua exatamente como estava.
 */
async function restaurarBackup(banco: Banco, corpo: Linha): Promise<Resposta> {
  const v = validarBackup(corpo.backup);
  if (v.ok === false) return erro(400, v.erro);
  const modo = corpo.modo as Modo, { backup } = v;
  if (modo !== "juntar" && modo !== "substituir") return erro(400, "Escolha como restaurar.");
  const copia = `copia-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await banco.tx(async q => {
    await q(`INSERT INTO copias_seguranca (id, criado_em, por, backup_de, dados) VALUES (${lista(5)})`,
      [copia, new Date().toISOString(), texto(corpo.por), backup.exported_at, JSON.stringify(await montarBackup(q, "antes-de-restaurar"))]);
    // Lista ausente do arquivo (backup antigo) não é mexida.
    if (modo === "substituir") for (const c of [...ORDEM].reverse()) if (backup[c]) await q(`DELETE FROM ${LISTAS[c].tabela}`);

    const ids = async (t: string) => new Set((await q(`SELECT id FROM ${t}`)).map(l => l.id));
    let cats = new Set<unknown>(), resps = new Set<unknown>();
    for (const c of ORDEM) {
      let linhas = backup[c] ?? [];
      const { tabela } = LISTAS[c];
      if (c === "expenses") { cats = await ids("categories"); resps = await ids("responsibles"); }
      linhas = linhas.map(l => ({ ...l,
        ...(l.category_id && !cats.has(l.category_id) ? { category_id: null } : {}),
        ...(l.responsible_id && !resps.has(l.responsible_id) ? { responsible_id: null } : {}) }));
      if (c === "budgets") {
        linhas = linhas.filter(l => l.category_id);
        if (modo === "juntar") for (const l of linhas) await q("DELETE FROM budgets WHERE category_id = $1 AND month = $2 AND id <> $3", [l.category_id, l.month, l.id]);
      }
      if (linhas.length) await gravar(q, tabela, linhas);
      await marcarVivas(q, tabela, linhas.map(l => String(l.id)));
    }
    if (backup.profile) {
      await q(`INSERT INTO user_profile (id, name, photo, updated_at) VALUES ('default', $1, $2, $3)
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, photo = EXCLUDED.photo, updated_at = EXCLUDED.updated_at`,
        [backup.profile.name, backup.profile.photo ?? null, backup.profile.updated_at ?? null]);
    }
    await q(`DELETE FROM copias_seguranca WHERE id NOT IN (SELECT id FROM copias_seguranca ORDER BY criado_em DESC, id DESC LIMIT ${COPIAS})`);
  }, true);
  return { status: 200, corpo: { success: true, copia } };
}

// ─── Rotas ────────────────────────────────────────────────────────────────────

/** null = a rota não é daqui. `mudou` pede para avisar os outros aparelhos. */
export async function rotaDados(banco: Banco, metodo: string, caminho: string, corpo: Linha): Promise<(Resposta & { mudou?: boolean }) | null> {
  const mudou = (r: Resposta) => ({ ...r, mudou: r.status === 200 });
  try {
    if (metodo === "GET" && caminho === "/lixeira") return await listarLixeira(banco);
    if (metodo === "POST" && caminho === "/lixeira/restaurar") return mudou(await restaurarDaLixeira(banco, corpo));
    if (metodo === "GET" && caminho === "/copias") {
      return { status: 200, corpo: { copias: await banco.q("SELECT id, criado_em, por, backup_de FROM copias_seguranca ORDER BY criado_em DESC") } };
    }
    const c = caminho.match(/^\/copias\/([\w-]+)$/);
    if (metodo === "GET" && c) {
      const [l] = await banco.q("SELECT dados FROM copias_seguranca WHERE id = $1", [c[1]]);
      return l ? { status: 200, corpo: JSON.parse(String(l.dados)) } : erro(404, "Cópia não encontrada.");
    }
    if (metodo === "POST" && caminho === "/restaurar") return mudou(await restaurarBackup(banco, corpo));
    const d = caminho.match(metodo === "POST" ? /^\/delete\/([^/]+)\/(.+)$/ : /^\/([^/]+)\/(.+)$/);
    if (d && (metodo === "POST" || metodo === "DELETE")) return mudou(await excluir(banco, d[1], decodeURIComponent(d[2]), corpo));
    return null;
  } catch (e) {
    console.error(`Erro em ${metodo} ${caminho}:`, e);
    return erro(500, caminho === "/restaurar" ? "Não conseguimos restaurar. Nada foi alterado." : "Não conseguimos concluir. Tente de novo.");
  }
}
