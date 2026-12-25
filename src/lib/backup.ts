// Formato, validação, comparação e proteção por senha do backup.
// Puro: usado pela tela (prévia) e pelos dois servidores (que validam de novo).

export type Linha = Record<string, unknown>;
export type Modo = "juntar" | "substituir";

/** Lista do backup → tabela, nomes na tela e o que cada linha precisa ter. */
export const LISTAS = {
  expenses:         { tabela: "expenses",           nome: "Despesas",              um: "Despesa",              texto: ["date", "due_date"], numero: ["value"] },
  incomes:          { tabela: "incomes",            nome: "Entradas",              um: "Entrada",              texto: ["description", "date"], numero: ["value"] },
  categories:       { tabela: "categories",         nome: "Categorias",            um: "Categoria",            texto: ["name", "color"], numero: [] },
  responsibles:     { tabela: "responsibles",       nome: "Responsáveis",          um: "Responsável",          texto: ["name"], numero: [] },
  notes:            { tabela: "notes",              nome: "Notas",                 um: "Nota",                 texto: ["updated_at"], numero: [] },
  recurring:        { tabela: "recurring_expenses", nome: "Despesas que se repetem", um: "Despesa que se repete", texto: ["description"], numero: ["value", "day_of_month"] },
  recurringIncomes: { tabela: "recurring_incomes",  nome: "Entradas que se repetem", um: "Entrada que se repete", texto: ["description"], numero: ["value", "day_of_month"] },
  budgets:          { tabela: "budgets",            nome: "Orçamentos",            um: "Orçamento",            texto: ["category_id", "month"], numero: ["limit_value"] },
  incomeTypes:      { tabela: "income_types",       nome: "Tipos de entrada",      um: "Tipo de entrada",      texto: ["name", "color"], numero: [] },
  recurringSkips:   { tabela: "recurring_skips",    nome: "Ocorrências ignoradas", um: "Ocorrência ignorada",  texto: ["recurring_id", "month"], numero: [] },
} as const;
export type Lista = keyof typeof LISTAS;
export const CHAVES = Object.keys(LISTAS) as Lista[];

export interface Backup extends Partial<Record<Lista, Linha[]>> {
  app: string; version: number; exported_at: string; origem?: string; exportado_por?: string;
  profile?: { name: string; photo?: string | null; updated_at?: string | null };
}

const APP = "despesas-integradas";
const VERSAO = 2;
const NAO_E = "Este arquivo não é um backup do Despesas Integradas.";
const CAMPOS: Record<string, string> = {
  date: "data", due_date: "vencimento", value: "valor", description: "descrição", name: "nome", color: "cor",
  category_id: "categoria", month: "mês", limit_value: "limite", day_of_month: "dia do mês", updated_at: "data de edição", recurring_id: "vínculo",
};
const objeto = (v: unknown): v is Linha => !!v && typeof v === "object" && !Array.isArray(v);

/** Confere o arquivo inteiro. Um item ruim recusa tudo: nada é aplicado pela metade. */
export function validarBackup(raw: unknown): { ok: true; backup: Backup } | { ok: false; erro: string } {
  const nao = (erro: string) => ({ ok: false as const, erro });
  if (!objeto(raw) || raw.app !== APP) return nao(NAO_E);
  if (typeof raw.version !== "number" || raw.version > VERSAO) return nao("Este backup foi feito por uma versão mais nova do app. Atualize o app e tente de novo.");
  if (typeof raw.exported_at !== "string" || Number.isNaN(Date.parse(raw.exported_at))) return nao("O backup está sem a data em que foi feito.");
  if (!Array.isArray(raw.expenses) || !Array.isArray(raw.categories)) return nao("O backup está incompleto: faltam as despesas ou as categorias.");
  let total = 0;
  for (const chave of CHAVES) {
    const lista = raw[chave], def = LISTAS[chave];
    if (lista === undefined) continue; // backup antigo, de antes desta lista existir
    if (!Array.isArray(lista)) return nao(`O backup está danificado em "${def.nome}".`);
    const ids = new Set<string>(), orcamentos = new Set<string>();
    for (const [i, l] of lista.entries()) {
      const rotulo = objeto(l) ? String(l.description ?? l.name ?? l.title ?? "").slice(0, 40) : "";
      const onde = `${def.um} ${i + 1}${rotulo ? ` ("${rotulo}")` : ""}`;
      if (!objeto(l) || typeof l.id !== "string" || !l.id) return nao(`${onde}: item sem identificação.`);
      if (ids.has(l.id)) return nao(`${onde}: item repetido no arquivo.`);
      ids.add(l.id);
      for (const c of def.texto) if (typeof l[c] !== "string") return nao(`${onde}: falta ${CAMPOS[c]}.`);
      for (const c of def.numero) if (typeof l[c] !== "number" || !Number.isFinite(l[c])) return nao(`${onde}: ${CAMPOS[c]} inválido.`);
      if (chave === "budgets") {
        const k = `${l.category_id}|${l.month}`;
        if (orcamentos.has(k)) return nao(`${onde}: dois orçamentos para a mesma categoria e mês.`);
        orcamentos.add(k);
      }
    }
    total += lista.length;
  }
  if (!total) return nao("O backup está vazio.");
  if (raw.profile !== undefined && (!objeto(raw.profile) || typeof raw.profile.name !== "string")) return nao("O backup está danificado no perfil.");
  return { ok: true, backup: raw as unknown as Backup };
}

/** Igualdade do ponto de vista de quem lê: ignora carimbos e trata vazio como vazio. */
const retrato = (l: Linha) => JSON.stringify(Object.entries(l)
  .filter(([k, v]) => k !== "updated_at" && k !== "created_at" && v !== null && v !== undefined && v !== "")
  .map(([k, v]) => [k, typeof v === "boolean" ? Number(v) : v] as const)
  .sort(([a], [b]) => (a < b ? -1 : 1)));

export interface Comparacao { chave: Lista; nome: string; backup: number | null; atual: number; voltam: number; mudam: number; saem: number }

export function comparar(atual: Partial<Record<Lista, unknown[]>>, backup: Backup): Comparacao[] {
  return CHAVES.map(chave => {
    const agora = new Map(((atual[chave] ?? []) as Linha[]).map(l => [String(l.id), l]));
    const lista = backup[chave];
    const base = { chave, nome: LISTAS[chave].nome, atual: agora.size };
    if (!lista) return { ...base, backup: null, voltam: 0, mudam: 0, saem: 0 };
    let voltam = 0, mudam = 0;
    for (const l of lista) {
      const a = agora.get(String(l.id));
      if (!a) voltam++; else if (retrato(a) !== retrato(l)) mudam++;
    }
    return { ...base, backup: lista.length, voltam, mudam, saem: agora.size - (lista.length - voltam) };
  });
}

// ─── Proteção por senha ───────────────────────────────────────────────────────
// AES-256-GCM com chave derivada da senha (PBKDF2). A senha não é guardada em
// lugar nenhum: sem ela o arquivo não abre, nem por nós.
const ITERACOES = 600_000;
export const SENHA_MINIMA = 8;

const paraB64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const deB64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function chaveDaSenha(senha: string, sal: Uint8Array, iteracoes: number) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: sal as BufferSource, iterations: iteracoes },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function proteger(backup: Backup, senha: string): Promise<string> {
  const sal = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await chaveDaSenha(senha, sal, ITERACOES);
  const dados = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(JSON.stringify(backup)));
  return JSON.stringify({ app: APP, protegido: 1, iteracoes: ITERACOES, sal: paraB64(sal), iv: paraB64(iv), dados: paraB64(new Uint8Array(dados)) });
}

export type Arquivo = { tipo: "aberto"; conteudo: unknown } | { tipo: "protegido"; conteudo: Linha } | { tipo: "invalido"; erro: string };

/** Descobre o que é o arquivo escolhido, sem alterar nada. */
export function lerArquivo(texto: string): Arquivo {
  let j: unknown;
  try { j = JSON.parse(texto); } catch { return { tipo: "invalido", erro: "Não conseguimos ler o arquivo. Ele não é um backup ou está danificado." }; }
  if (!objeto(j) || j.app !== APP) return { tipo: "invalido", erro: NAO_E };
  return j.protegido ? { tipo: "protegido", conteudo: j } : { tipo: "aberto", conteudo: j };
}

/** null = senha errada ou arquivo alterado (o AES-GCM não distingue os dois). */
export async function abrir(arquivo: Linha, senha: string): Promise<unknown | null> {
  try {
    const n = Number(arquivo.iteracoes);
    if (arquivo.protegido !== 1 || !(n >= 1000 && n <= 5_000_000)) return null;
    const k = await chaveDaSenha(senha, deB64(String(arquivo.sal)), n);
    const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(String(arquivo.iv)) }, k, deB64(String(arquivo.dados)));
    return JSON.parse(new TextDecoder().decode(claro));
  } catch { return null; }
}
