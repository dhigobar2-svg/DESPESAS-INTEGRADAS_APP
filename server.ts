import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import path from "path";
import { fileURLToPath } from "url";
import { createHash, timingSafeEqual } from "crypto";
import { enviarAvisos, hojeEmBrasilia, horaEmBrasilia, rotaPush, type RepoPush } from "./src/server/push.ts";
import { mkdirSync, writeFileSync, readdirSync, readFileSync, unlinkSync } from "fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// DATABASE_PATH lets the DB live on a persistent volume in production.
const DB_PATH = process.env.DATABASE_PATH || "expenses.db";
const db = new Database(DB_PATH);

db.exec("PRAGMA foreign_keys = ON;");
// WAL: leituras não travam durante uma escrita — o app faz um GET /api/data por
// cliente a cada data_updated, então concorrência de leitura importa. Combinado
// com synchronous=NORMAL dá durabilidade suficiente com bem menos fsync.
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
// Se outra escrita estiver em andamento, espera em vez de estourar SQLITE_BUSY.
db.pragma("busy_timeout = 5000");

// Aviso alto no boot quando o banco NÃO está num volume persistente: no Railway
// (e em qualquer container) o filesystem é efêmero e o .db some a cada deploy.
const dbAbsolute = path.resolve(DB_PATH);
const dbPersistent = dbAbsolute.startsWith("/data/");
console.log(`[db] SQLite em ${dbAbsolute} (journal: WAL)`);
if (process.env.NODE_ENV === "production" && !dbPersistent) {
  console.warn(
    "[db] ATENÇÃO: DATABASE_PATH não aponta para o volume persistente (/data). " +
    "Os dados serão perdidos no próximo deploy. Configure o volume em /data e " +
    "DATABASE_PATH=/data/expenses.db.",
  );
}

// Schema
db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS responsibles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    photo TEXT
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY,
    category_id TEXT,
    description TEXT,
    date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    value REAL NOT NULL,
    responsible_id TEXT,
    paid INTEGER DEFAULT 0,
    notes TEXT,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(category_id) REFERENCES categories(id) ON DELETE SET NULL,
    FOREIGN KEY(responsible_id) REFERENCES responsibles(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS user_profile (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT 'Usuário',
    photo TEXT
  );

  CREATE TABLE IF NOT EXISTS budgets (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL,
    month TEXT NOT NULL,
    limit_value REAL NOT NULL,
    UNIQUE(category_id, month),
    FOREIGN KEY(category_id) REFERENCES categories(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS recurring_expenses (
    id TEXT PRIMARY KEY,
    category_id TEXT,
    description TEXT NOT NULL,
    value REAL NOT NULL,
    responsible_id TEXT,
    day_of_month INTEGER NOT NULL,
    active INTEGER DEFAULT 1,
    FOREIGN KEY(category_id) REFERENCES categories(id) ON DELETE SET NULL,
    FOREIGN KEY(responsible_id) REFERENCES responsibles(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS incomes (
    id TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    value REAL NOT NULL,
    date TEXT NOT NULL,
    type TEXT DEFAULT 'outro',
    responsible_id TEXT,
    notes TEXT,
    recurring INTEGER DEFAULT 0,
    FOREIGN KEY(responsible_id) REFERENCES responsibles(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS income_types (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL
  );


  CREATE TABLE IF NOT EXISTS recurring_incomes (
    id TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    value REAL NOT NULL,
    type TEXT DEFAULT 'outro',
    responsible_id TEXT,
    day_of_month INTEGER NOT NULL,
    active INTEGER DEFAULT 1,
    FOREIGN KEY(responsible_id) REFERENCES responsibles(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS recurring_skips (
    id TEXT PRIMARY KEY,
    recurring_id TEXT NOT NULL,
    month TEXT NOT NULL
  );

  INSERT OR IGNORE INTO categories (id, name, color) VALUES
    ('1', 'Alimentação', '#ef4444'),
    ('2', 'Transporte', '#3b82f6'),
    ('3', 'Lazer', '#10b981'),
    ('4', 'Moradia', '#f59e0b');

  INSERT OR IGNORE INTO user_profile (id, name) VALUES ('default', 'Usuário');

  INSERT OR IGNORE INTO income_types (id, name, color) VALUES
    ('salario',    'Salário',     '#3b82f6'),
    ('renda_extra','Renda Extra', '#10b981'),
    ('outro',      'Outro',       '#64748b');
`);

// Migrations
const tryMigrate = (test: string, alter: string) => {
  try { db.prepare(test).get(); } catch { db.exec(alter); }
};
tryMigrate("SELECT description FROM expenses LIMIT 1",  "ALTER TABLE expenses ADD COLUMN description TEXT");
tryMigrate("SELECT notes FROM expenses LIMIT 1",         "ALTER TABLE expenses ADD COLUMN notes TEXT");
tryMigrate("SELECT created_by FROM expenses LIMIT 1",    "ALTER TABLE expenses ADD COLUMN created_by TEXT");
tryMigrate("SELECT recurring_id FROM expenses LIMIT 1",  "ALTER TABLE expenses ADD COLUMN recurring_id TEXT");
tryMigrate("SELECT recurring_income_id FROM incomes LIMIT 1", "ALTER TABLE incomes ADD COLUMN recurring_income_id TEXT");
tryMigrate("SELECT created_by FROM incomes LIMIT 1",          "ALTER TABLE incomes ADD COLUMN created_by TEXT");
tryMigrate("SELECT installment_id FROM expenses LIMIT 1",     "ALTER TABLE expenses ADD COLUMN installment_id TEXT");
tryMigrate("SELECT installment_no FROM expenses LIMIT 1",     "ALTER TABLE expenses ADD COLUMN installment_no INTEGER");
tryMigrate("SELECT installment_total FROM expenses LIMIT 1",  "ALTER TABLE expenses ADD COLUMN installment_total INTEGER");
// Recorrência além do mensal (semanal, anual, a cada N períodos).
for (const t of ["recurring_expenses", "recurring_incomes"]) {
  tryMigrate(`SELECT frequency FROM ${t} LIMIT 1`,  `ALTER TABLE ${t} ADD COLUMN frequency TEXT`);
  tryMigrate(`SELECT interval_n FROM ${t} LIMIT 1`, `ALTER TABLE ${t} ADD COLUMN interval_n INTEGER`);
  tryMigrate(`SELECT start_date FROM ${t} LIMIT 1`, `ALTER TABLE ${t} ADD COLUMN start_date TEXT`);
}

// Controle de edição simultânea: cada linha guarda quando foi editada pela
// última vez (ISO UTC, gravado pelo cliente). O sync recusa uma escrita mais
// antiga que a versão já guardada — sem isso, o aparelho que ficou offline
// sobrescrevia, ao reconectar, a edição mais nova feita no outro aparelho.
for (const t of ["expenses", "categories", "responsibles", "budgets",
                 "recurring_expenses", "incomes", "income_types",
                 "recurring_incomes", "user_profile"]) {
  tryMigrate(`SELECT updated_at FROM ${t} LIMIT 1`, `ALTER TABLE ${t} ADD COLUMN updated_at TEXT`);
}

// Key/value store for one-time maintenance flags.
db.exec("CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT);");

// Notificações com o app fechado — mesmas tabelas do Postgres (schema.mjs).
db.exec(`
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
    usuario TEXT, escopo TEXT NOT NULL DEFAULT 'todas',
    dias INTEGER NOT NULL DEFAULT 3, ultimo_envio TEXT);
  CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

const repoPush: RepoPush = {
  async lerConfig(k) {
    return (db.prepare("SELECT value FROM app_config WHERE key = ?").get(k) as { value: string } | undefined)?.value;
  },
  async criarConfig(k, v) { db.prepare("INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)").run(k, v); },
  async listar() { return db.prepare("SELECT * FROM push_subscriptions").all() as never; },
  async salvar(i) {
    db.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, usuario, escopo, dias)
                VALUES (@endpoint, @p256dh, @auth, @usuario, @escopo, @dias)
                ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth,
                  usuario = excluded.usuario, escopo = excluded.escopo, dias = excluded.dias`)
      .run({ ...i, usuario: i.usuario ?? null });
  },
  async remover(e) { db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(e); },
  async reservarEnvio(e, dia) {
    return db.prepare(`UPDATE push_subscriptions SET ultimo_envio = ?
                       WHERE endpoint = ? AND (ultimo_envio IS NULL OR ultimo_envio < ?)`).run(dia, e, dia).changes > 0;
  },
  async liberarEnvio(e) { db.prepare("UPDATE push_subscriptions SET ultimo_envio = NULL WHERE endpoint = ?").run(e); },
  async dados() {
    const q = (sql: string) => db.prepare(sql).all() as never;
    return {
      expenses: q("SELECT * FROM expenses WHERE paid = 0 OR recurring_id IS NOT NULL"),
      recurring: q("SELECT * FROM recurring_expenses"),
      recurringSkips: q("SELECT * FROM recurring_skips"),
      responsibles: q("SELECT id, name FROM responsibles"),
    };
  },
};

// Uma vez por dia, a partir das 8h de Brasília (na Netlify quem faz isso é a
// função agendada avisos-vencimento). `ultimo_envio` impede repetição.
setInterval(() => {
  if (horaEmBrasilia() < 8) return;
  enviarAvisos(repoPush, hojeEmBrasilia()).catch(err => console.warn("[avisos] falhou:", err));
}, 10 * 60_000).unref();

// Índices para as consultas que o app realmente faz: listagem por vencimento /
// data, os filtros por mês e as buscas por template de recorrência (usadas na
// materialização mensal e na deduplicação que roda a cada start).
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_expenses_due_date       ON expenses (due_date);
  CREATE INDEX IF NOT EXISTS idx_expenses_recurring      ON expenses (recurring_id);
  CREATE INDEX IF NOT EXISTS idx_expenses_installment    ON expenses (installment_id);
  CREATE INDEX IF NOT EXISTS idx_expenses_category       ON expenses (category_id);
  CREATE INDEX IF NOT EXISTS idx_expenses_responsible    ON expenses (responsible_id);
  CREATE INDEX IF NOT EXISTS idx_incomes_date            ON incomes (date);
  CREATE INDEX IF NOT EXISTS idx_incomes_recurring       ON incomes (recurring_income_id);
  CREATE INDEX IF NOT EXISTS idx_budgets_month           ON budgets (month);
  CREATE INDEX IF NOT EXISTS idx_recurring_skips_lookup  ON recurring_skips (recurring_id, month);
`);

// One-time cleanup of duplicate rows. A duplicate = same description + due_date +
// value + responsible (expenses) / description + date + value + type (incomes).
// We keep one row per group, preferring the paid one, then the earliest.
function runDedupOnce() {
  const done = db.prepare("SELECT value FROM app_meta WHERE key = 'dedup_v1'").get();
  if (done) return;
  db.transaction(() => {
    db.exec(`
      DELETE FROM expenses WHERE id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (
            PARTITION BY description, due_date, value, COALESCE(responsible_id, '')
            ORDER BY paid DESC, created_at ASC, rowid ASC
          ) AS rn FROM expenses
        ) WHERE rn > 1
      );
      DELETE FROM incomes WHERE id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (
            PARTITION BY description, date, value, type
            ORDER BY rowid ASC
          ) AS rn FROM incomes
        ) WHERE rn > 1
      );
    `);
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('dedup_v1', datetime('now'))").run();
  })();
}
runDedupOnce();

// Remove exact duplicate recurring occurrences — same template, due date,
// value, description and responsible. A past frontend bug let the "mark as
// paid" button on the upcoming-expenses screen create such copies. Keeps the
// paid one, then the deterministic `rec_<template>_<month>` id, then the
// oldest. Runs on every start: it's cheap, idempotent, and old clients may
// still push queued copies after the one-time flag would have been consumed.
function dedupRecurringOccurrences() {
  db.exec(`
    DELETE FROM expenses WHERE id IN (
      SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (
          PARTITION BY recurring_id, due_date, value,
                       COALESCE(description, ''), COALESCE(responsible_id, '')
          ORDER BY paid DESC,
                   (CASE WHEN id LIKE 'rec\\_%' ESCAPE '\\' THEN 0 ELSE 1 END),
                   created_at ASC, rowid ASC
        ) AS rn,
        FIRST_VALUE(id) OVER (
          PARTITION BY recurring_id, due_date, value,
                       COALESCE(description, ''), COALESCE(responsible_id, '')
          ORDER BY paid DESC,
                   (CASE WHEN id LIKE 'rec\\_%' ESCAPE '\\' THEN 0 ELSE 1 END),
                   created_at ASC, rowid ASC
        ) AS mantida
        FROM expenses
        WHERE recurring_id IS NOT NULL AND recurring_id != ''
      ) WHERE rn > 1
        -- Dois ids determinísticos são duas ocorrências (uma delas adiada para o
        -- vencimento da outra), nunca uma cópia: não apaga.
        AND NOT (id LIKE 'rec\\_%' ESCAPE '\\' AND mantida LIKE 'rec\\_%' ESCAPE '\\')
    );
  `);
}
dedupRecurringOccurrences();


// ── Backup automático ────────────────────────────────────────────────────────
// Mesmo formato do "Exportar backup" das Configurações, para a restauração usar
// o caminho já testado do app. Fica ao lado do banco (no volume persistente,
// em produção) e mantém os últimos 30.
const BACKUP_DIR   = path.join(path.dirname(dbAbsolute), "backups");
const BACKUP_MANTER = 30;

function montarBackup() {
  const get = (sql: string) => db.prepare(sql).all();
  return {
    app: "despesas-integradas", version: 1,
    exported_at: new Date().toISOString(), origem: "backup-automatico",
    profile: db.prepare("SELECT * FROM user_profile WHERE id = 'default'").get()
             ?? { id: "default", name: "Usuário" },
    expenses:         get("SELECT * FROM expenses"),
    categories:       get("SELECT * FROM categories"),
    responsibles:     get("SELECT * FROM responsibles"),
    budgets:          get("SELECT * FROM budgets"),
    recurring:        get("SELECT * FROM recurring_expenses"),
    incomes:          get("SELECT * FROM incomes"),
    incomeTypes:      get("SELECT * FROM income_types"),
    recurringIncomes: get("SELECT * FROM recurring_incomes"),
    recurringSkips:   get("SELECT * FROM recurring_skips"),
    notes:            get("SELECT * FROM notes"),
  };
}

function gravarBackup(): string {
  mkdirSync(BACKUP_DIR, { recursive: true });
  const chave = `backup-${new Date().toISOString().slice(0, 10)}.json`;
  writeFileSync(path.join(BACKUP_DIR, chave), JSON.stringify(montarBackup()));

  const antigos = readdirSync(BACKUP_DIR)
    .filter(f => f.startsWith("backup-") && f.endsWith(".json"))
    .sort()
    .slice(0, -BACKUP_MANTER);
  for (const f of antigos) { try { unlinkSync(path.join(BACKUP_DIR, f)); } catch { /* ignore */ } }
  return chave;
}

// Um ao subir e um por dia enquanto o processo viver.
try { console.log(`[backup] ${gravarBackup()} gravado em ${BACKUP_DIR}`); }
catch (err) { console.warn("[backup] não consegui gravar:", err); }
setInterval(() => {
  try { gravarBackup(); } catch (err) { console.warn("[backup] falhou:", err); }
}, 24 * 60 * 60_000).unref();

// Whitelist of allowed columns per table — prevents SQL injection via sync
const ALLOWED_COLUMNS: Record<string, string[]> = {
  expenses:            ["id", "category_id", "description", "date", "due_date", "value", "responsible_id", "paid", "notes", "created_by", "recurring_id", "installment_id", "installment_no", "installment_total", "updated_at"],
  categories:          ["id", "name", "color", "updated_at"],
  responsibles:        ["id", "name", "photo", "updated_at"],
  budgets:             ["id", "category_id", "month", "limit_value", "updated_at"],
  recurring_expenses:  ["id", "category_id", "description", "value", "responsible_id", "day_of_month", "active", "frequency", "interval_n", "start_date", "updated_at"],
  incomes:             ["id", "description", "value", "date", "type", "responsible_id", "notes", "recurring", "recurring_income_id", "created_by", "updated_at"],
  income_types:        ["id", "name", "color", "updated_at"],
  recurring_incomes:   ["id", "description", "value", "type", "responsible_id", "day_of_month", "active", "frequency", "interval_n", "start_date", "updated_at"],
  recurring_skips:     ["id", "recurring_id", "month"],
  notes:               ["id", "title", "content", "updated_at"],
};

// Tabelas com controle de versão por linha. `recurring_skips` fica de fora:
// é um marcador imutável, reenviá-lo nunca conflita.
const VERSIONED_TABLES = new Set(Object.keys(ALLOWED_COLUMNS).filter(t => t !== "recurring_skips"));

// Safe upsert: only uses whitelisted columns.
// Columns are resolved PER ITEM: JSON omits undefined fields, so items in the
// same batch can have different key sets — deriving columns from the first item
// silently dropped fields (notes, recurring_id…) from every other row.
function syncItems(table: string, items: unknown[]): string[] {
  if (!items?.length) return [];
  const allowed = ALLOWED_COLUMNS[table];
  if (!allowed) throw new Error(`Invalid table: ${table}`);

  const stmtCache = new Map<string, ReturnType<typeof db.prepare>>();
  const conflitos: string[] = [];
  const versionado = VERSIONED_TABLES.has(table);
  const lerVersao = versionado
    ? db.prepare(`SELECT updated_at FROM ${table} WHERE id = ?`)
    : null;

  db.transaction((data: unknown[]) => {
    for (const item of data) {
      const row = item as Record<string, unknown>;
      const cols = allowed.filter(col => Object.prototype.hasOwnProperty.call(row, col));
      if (!cols.includes("id")) throw new Error("Missing id field");

      // Escrita mais antiga que a versão guardada é descartada: quem editou por
      // último vence. Linha sem carimbo (dos dois lados) segue o caminho antigo.
      if (lerVersao && typeof row.updated_at === "string") {
        const atual = lerVersao.get(row.id) as { updated_at?: string } | undefined;
        if (atual?.updated_at && atual.updated_at > row.updated_at) {
          conflitos.push(String(row.id));
          continue;
        }
      }

      const key = cols.join(",");
      let stmt = stmtCache.get(key);
      if (!stmt) {
        const placeholders = cols.map(() => "?").join(",");
        // Upsert de verdade, e não REPLACE: REPLACE apaga a linha e recria, o que
        // disparava ON DELETE SET NULL — renomear uma categoria deixava todas as
        // despesas dela sem categoria — e zerava colunas não enviadas.
        const updates = cols.filter(c => c !== "id").map(c => `${c} = excluded.${c}`).join(", ");
        stmt = db.prepare(`INSERT INTO ${table} (${key}) VALUES (${placeholders}) ` +
          (updates ? `ON CONFLICT(id) DO UPDATE SET ${updates}` : "ON CONFLICT(id) DO NOTHING"));
        stmtCache.set(key, stmt);
      }

      // UNIQUE(category_id, month): copiar orçamentos gera id novo (igual à api.mts).
      if (table === "budgets" && row.category_id && row.month) {
        db.prepare("DELETE FROM budgets WHERE category_id = ? AND month = ? AND id <> ?")
          .run(row.category_id, row.month, row.id);
      }

      stmt.run(cols.map(col => {
        const v = row[col] ?? null;
        // Empty foreign-key strings would violate FK constraints — store NULL.
        if (v === "" && col.endsWith("_id")) return null;
        return typeof v === "boolean" ? Number(v) : v;
      }));
    }
  })(items);

  return conflitos;
}

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, { cors: { origin: "*" } });

  app.use(express.json({ limit: "10mb" }));

  // ── Acesso por senha (opcional) ─────────────────────────────────────────────
  // Ativado apenas quando APP_PASSWORD está definida. Sem ela o app funciona
  // como sempre — é o que garante que ninguém fique trancado para fora por
  // engano. O aparelho manda o SHA-256 da senha, nunca a senha em si.
  const APP_PASSWORD = process.env.APP_PASSWORD?.trim();
  const expectedToken = APP_PASSWORD
    ? createHash("sha256").update(APP_PASSWORD).digest("hex")
    : null;

  if (expectedToken) {
    console.log("[auth] Acesso protegido por senha (APP_PASSWORD definida).");

    // Bloqueio contra força bruta: uma senha curta (um PIN, por exemplo) seria
    // testável por completo em minutos sem isto.
    const MAX_TENTATIVAS = 5;
    const BLOQUEIO_MS    = 15 * 60_000;
    const tentativas = new Map<string, { erros: number; ate: number }>();

    app.use("/api", (req, res, next) => {
      const ip = req.ip ?? "desconhecido";
      const reg = tentativas.get(ip);
      const agora = Date.now();

      if (reg && reg.ate > agora) {
        return res.status(429).json({ error: "Muitas tentativas. Tente de novo em 15 minutos." });
      }

      const token = String(req.header("x-app-token") ?? "");
      // timingSafeEqual exige o mesmo tamanho; o resumo tem tamanho fixo.
      const ok = token.length === expectedToken.length &&
        timingSafeEqual(Buffer.from(token), Buffer.from(expectedToken));

      if (!ok) {
        // Requisição SEM token é só "ainda não entrou" — é o que o app faz ao
        // abrir, para descobrir que existe senha. Contar isso como tentativa
        // bloquearia o usuário depois de algumas aberturas do app.
        if (token) {
          const erros = (reg && reg.ate > agora - BLOQUEIO_MS ? reg.erros : 0) + 1;
          tentativas.set(ip, { erros, ate: erros >= MAX_TENTATIVAS ? agora + BLOQUEIO_MS : agora });
        }
        return res.status(401).json({ error: "Senha necessária." });
      }

      tentativas.delete(ip);
      next();
    });
    io.use((socket, next) => {
      const token = String(socket.handshake.auth?.token ?? "");
      const ok = token.length === expectedToken.length &&
        timingSafeEqual(Buffer.from(token), Buffer.from(expectedToken));
      next(ok ? undefined : new Error("unauthorized"));
    });
  } else {
    console.log("[auth] Sem senha configurada — acesso livre (defina APP_PASSWORD para proteger).");
  }

  // Lightweight health probe for Railway (and other PaaS) healthchecks.
  // Também informa onde o banco está e se ele é persistente — é assim que dá
  // para conferir, sem entrar no container, se o volume foi mesmo configurado.
  app.get("/health", (_req, res) => {
    let expenseCount: number | null = null;
    try {
      expenseCount = (db.prepare("SELECT COUNT(*) AS n FROM expenses").get() as { n: number }).n;
    } catch { /* banco indisponível — o status abaixo já denuncia */ }
    res.json({
      status: expenseCount === null ? "degraded" : "ok",
      auth: { required: !!process.env.APP_PASSWORD?.trim() },
      database: {
        path: dbAbsolute,
        persistent: dbPersistent,
        journal_mode: String(db.pragma("journal_mode", { simple: true })),
        expenses: expenseCount,
      },
    });
  });

  // GET all data
  app.get("/api/data", (_req, res) => {
    const expenses     = db.prepare("SELECT * FROM expenses ORDER BY due_date DESC").all();
    const categories   = db.prepare("SELECT * FROM categories ORDER BY name").all();
    const responsibles = db.prepare("SELECT * FROM responsibles ORDER BY name").all();
    const profile      = db.prepare("SELECT * FROM user_profile WHERE id = 'default'").get()
                         ?? { id: "default", name: "Usuário", photo: null };
    const budgets      = db.prepare("SELECT * FROM budgets").all();
    const recurring    = db.prepare("SELECT * FROM recurring_expenses ORDER BY description").all();
    const incomes      = db.prepare("SELECT * FROM incomes ORDER BY date DESC").all();
    const incomeTypes  = db.prepare("SELECT * FROM income_types ORDER BY name").all();
    const recurringIncomes = db.prepare("SELECT * FROM recurring_incomes ORDER BY description").all();
    const recurringSkips = db.prepare("SELECT * FROM recurring_skips").all();
    const notes        = db.prepare("SELECT * FROM notes ORDER BY updated_at DESC").all();
    res.json({
      expenses, categories, responsibles, profile, budgets, recurring,
      incomes, incomeTypes, recurringIncomes, recurringSkips, notes,
      // Aqui existe Socket.IO: o cliente escuta `data_updated` em vez de fazer
      // polling (o backend serverless da Netlify responde `realtime: false`).
      meta: { realtime: true, storage: "sqlite" },
    });
  });

  // POST /api/sync — validated upsert of all client state
  app.post("/api/sync", (req, res) => {
    const { expenses, categories, responsibles, profile, budgets, recurring, incomes, incomeTypes, recurringIncomes, recurringSkips, notes } = req.body;
    try {
      // Ids recusados por já existir uma versão mais nova no servidor — o
      // cliente descarta a cópia local e recarrega, em vez de insistir.
      const conflitos: { table: string; id: string }[] = [];
      const aplicar = (tabela: string, itens: unknown[] | undefined) => {
        if (!itens?.length) return;
        for (const id of syncItems(tabela, itens)) conflitos.push({ table: tabela, id });
      };

      aplicar("categories",         categories);
      aplicar("responsibles",       responsibles);
      aplicar("expenses",           expenses);
      aplicar("budgets",            budgets);
      aplicar("recurring_expenses", recurring);
      aplicar("incomes",            incomes);
      aplicar("income_types",       incomeTypes);
      aplicar("recurring_incomes",  recurringIncomes);
      aplicar("recurring_skips",    recurringSkips);
      aplicar("notes",              notes);

      if (profile && typeof profile === "object") {
        const p = profile as Record<string, unknown>;
        const atual = db.prepare("SELECT updated_at FROM user_profile WHERE id = 'default'")
          .get() as { updated_at?: string } | undefined;
        const maisNovo = !(typeof p.updated_at === "string" && atual?.updated_at
          && atual.updated_at > p.updated_at);
        if (maisNovo) {
          db.prepare("REPLACE INTO user_profile (id, name, photo, updated_at) VALUES ('default', ?, ?, ?)")
            .run(p.name ?? "Usuário", p.photo ?? null, p.updated_at ?? null);
        } else {
          conflitos.push({ table: "user_profile", id: "default" });
        }
      }

      io.emit("data_updated");
      res.json({ success: true, conflicts: conflitos });
    } catch (err) {
      console.error("Sync error:", err);
      res.status(500).json({ error: "Erro ao sincronizar dados." });
    }
  });

  // Shared delete logic with referential-integrity guard.
  const VALID_DELETE_TABLES = ["expenses", "categories", "responsibles", "budgets", "recurring_expenses", "incomes", "income_types", "recurring_incomes", "notes"];

  function handleDelete(table: string, id: string, res: any) {
    if (!VALID_DELETE_TABLES.includes(table)) {
      return res.status(400).json({ error: "Tabela inválida." });
    }

    // Block deleting a category/responsible still referenced by an expense,
    // so the user is never left with silently orphaned data.
    const COLUNA_EM_USO: Record<string, { column: string; msg: string }> = {
      categories:   { column: "category_id",    msg: "Não é possível excluir: categoria está sendo usada em uma despesa." },
      responsibles: { column: "responsible_id", msg: "Não é possível excluir: responsável está sendo usado em uma despesa." },
    };
    const guarda = COLUNA_EM_USO[table];
    if (guarda) {
      const inUse = db.prepare(`SELECT 1 FROM expenses WHERE ${guarda.column} = ? LIMIT 1`).get(id);
      if (inUse) return res.status(400).json({ error: guarda.msg });
    }

    try {
      db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
      io.emit("data_updated");
      res.json({ success: true });
    } catch (err: any) {
      if (err.code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
        res.status(400).json({ error: "Não é possível excluir: item está sendo usado em uma despesa." });
      } else {
        res.status(500).json({ error: "Erro ao excluir item." });
      }
    }
  }

  // Backups automáticos: listar, baixar e gerar na hora.
  app.get("/api/backups", (_req, res) => {
    try {
      mkdirSync(BACKUP_DIR, { recursive: true });
      const itens = readdirSync(BACKUP_DIR)
        .filter(f => f.startsWith("backup-") && f.endsWith(".json"))
        .sort().reverse()
        .map(f => ({ chave: f, data: f.replace("backup-", "").replace(".json", "") }));
      res.json({ backups: itens });
    } catch { res.json({ backups: [] }); }
  });

  app.post("/api/backups", (_req, res) => {
    try { res.json({ success: true, chave: gravarBackup() }); }
    catch { res.status(500).json({ error: "Não consegui gerar o backup." }); }
  });

  app.get("/api/backups/:chave", (req, res) => {
    // Só o nome do arquivo — impede subir diretórios com "../".
    const chave = path.basename(req.params.chave);
    try {
      res.type("application/json").send(readFileSync(path.join(BACKUP_DIR, chave), "utf-8"));
    } catch { res.status(404).json({ error: "Backup não encontrado." }); }
  });

  // Notificações: chave pública, inscrição, preferências e teste.
  app.all("/api/push/:acao", async (req, res) => {
    try {
      const r = await rotaPush(repoPush, req.method, req.params.acao, req.body ?? {});
      res.status(r.status).json(r.corpo);
    } catch (err) {
      console.error("Push error:", err);
      res.status(500).json({ error: "Erro interno no servidor." });
    }
  });

  // DELETE /api/:table/:id
  app.delete("/api/:table/:id", (req, res) => handleDelete(req.params.table, req.params.id, res));

  // POST /api/delete/:table/:id — fallback for environments that block HTTP DELETE
  app.post("/api/delete/:table/:id", (req, res) => handleDelete(req.params.table, req.params.id, res));

  // Vite / static
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  // Railway (and most PaaS) inject the port to bind on via PORT.
  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${port}`);
  });

  // Encerramento limpo: o Railway manda SIGTERM a cada novo deploy. Fechar o
  // banco faz o checkpoint do WAL antes de o container morrer.
  const shutdown = (signal: string) => {
    console.log(`[server] ${signal} recebido — fechando banco.`);
    try { db.close(); } catch { /* já fechado */ }
    httpServer.close(() => process.exit(0));
    // Não deixa um socket pendurado segurar o processo indefinidamente.
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT",  () => shutdown("SIGINT"));
}

startServer();
