# CLAUDE.md — DESPESAS INTEGRADAS

Collaborative expense-tracking app with offline support and real-time sync across clients.
UI language is **Brazilian Portuguese (pt-BR)**.

---

## Architecture Overview

This is a **full-stack TypeScript monorepo**. The same frontend runs against **two
interchangeable backends**, and the client discovers which one it's talking to at runtime
(`meta.realtime` in `GET /api/data`):

| | Backend | Database | Live updates |
|---|---|---|---|
| **Production (Netlify)** | `netlify/functions/api.mts` (serverless) | Postgres (Netlify DB) | polling, 25 s |
| **Local dev / Railway** | `server.ts` (Express + Socket.IO) | SQLite (`better-sqlite3`, WAL) | Socket.IO push |

**Both must be kept in sync**: any change to an endpoint, column whitelist or error message
belongs in *both* `server.ts` and `netlify/functions/api.mts`.

```
/
├── server.ts              # Express + Socket.IO backend, Vite dev middleware, SQLite setup
├── src/
│   ├── App.tsx            # Shell: header, menu, tab routing, connection/pending badges
│   ├── main.tsx           # React DOM entry point (StrictMode)
│   ├── index.css          # Global styles (Tailwind imports, .card/.input/.btn-* utilities)
│   ├── types.ts           # Shared entity interfaces (Expense, Income, Budget, …)
│   ├── context/
│   │   └── DataContext.tsx  # ALL state + sync logic: fetch, pending-sync queue,
│   │                        # offline reconciliation, recurring materialisation, CRUD
│   ├── components/
│   │   ├── Dashboard.tsx      # "Visão Geral": KPIs, insights, charts, budgets (Recharts)
│   │   ├── ExpenseList.tsx    # Expense list by month, overdue first, future instalments folded, exports
│   │   ├── ExpenseModal.tsx   # Add/edit expense + recurrence toggle + duplicate warning
│   │   ├── FutureExpenses.tsx # Overdue + upcoming view, virtual recurring occurrences
│   │   ├── Incomes.tsx        # Incomes list ("Entradas / Receitas")
│   │   ├── QuemUsa.tsx        # Pergunta única (após a senha) de quem usa o aparelho
│   │   ├── IncomeModal.tsx    # Add/edit income + recurrence toggle + duplicate warning
│   │   ├── Notes.tsx          # Synced notepad ("Bloco de Notas")
│   │   ├── Settings.tsx       # Profile, categories, responsibles, budgets, income types,
│   │   │                      # notifications, JSON backup export/restore
│   │   ├── FilterBar.tsx      # Shared filter controls
│   │   ├── Explicacao.tsx     # "Entenda" button + sheet for every indicator
│   │   ├── EstadoDados.tsx    # Loading skeletons, load failure, offline/slow banner
│   │   ├── BotaoIcone.tsx     # Icon-only button (44 px, mandatory label)
│   │   ├── FaixaRolavel.tsx   # Scrollable filters with a "there is more" hint
│   │   ├── Campos.tsx         # Form fields: errors, person/category pickers, warnings
│   │   ├── ConfirmarEnvio.tsx # Mandatory preview before PDF/CSV/WhatsApp
│   │   ├── ConfirmModal.tsx   # Confirm dialog (tone: "danger" | "primary")
│   │   └── Toast.tsx          # Toast notifications
│   └── lib/
│       ├── indicadores.ts # Every indicator: calculation + explanation (pure, tested)
│       ├── exportar.ts    # Period label, file names, CSV, WhatsApp text (pure, tested)
│       ├── janela.ts      # useJanela (dialog focus), keyboard/touch detection
│       ├── validar.ts     # Entry rules shared by forms and both backends (pure, tested)
│       ├── menu.ts        # The fixed list of screens (menu, titles, history)
│       ├── instalar.ts    # Browser install prompt ("Baixar o app" in Settings)
│       └── utils.ts       # cn(), generateId(), formatCurrency(), recurringDueDate(),
│                          # isRecurringCovered(), compressImage(), …
├── netlify/
│   ├── functions/
│   │   └── api.mts        # Serverless twin of the Express API, on Postgres
│   └── database/
│       └── schema.mjs     # Postgres schema — single source (function + build step)
├── netlify.toml           # Build, /api routing (before the SPA fallback), headers
├── public/
│   └── icons/             # PWA icons (generated — see scripts/generate-icons.mjs)
├── scripts/
│   ├── generate-icons.mjs # Regenerates public/icons/*.png (`npm run icons`)
│   ├── check-db.mjs       # Applies the Postgres schema during the Netlify build
│   └── railway-setup.sh   # One-shot Railway provisioning via CLI
├── index.html             # HTML shell + PWA meta tags (theme-color, apple-touch-icon…)
├── vite.config.ts         # Vite config (React, Tailwind v4, VitePWA, alias @/ → root)
├── package.json
├── tsconfig.json
└── metadata.json          # App metadata (name, description)
```

Tabs are lazy-loaded (`React.lazy`) to keep chart/PDF libraries out of the initial bundle.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, TailwindCSS v4 |
| Backend | Node.js, Express 4, Socket.IO 4 |
| Database | SQLite via `better-sqlite3` (file: `expenses.db`, overridable via `DATABASE_PATH`; WAL) |
| PWA | `vite-plugin-pwa` (Workbox `generateSW`) — installable, opens offline |
| Build | Vite 6 |
| Dev runner | `tsx` (runs `server.ts` directly) |
| Charts | Recharts |
| Animations | Motion (motion/react) |
| Date handling | date-fns with `ptBR` locale |
| PDF export | jsPDF + jspdf-autotable (dynamically imported) |
| Icons | lucide-react |

---

## Development Commands

```bash
npm run dev       # Start dev server (tsx server.ts) — serves on http://localhost:3000
npm run build     # Vite production build → dist/
npm run preview   # Preview production build
npm run lint      # TypeScript type-check only (tsc --noEmit)
npm run clean     # Remove dist/
npm run icons     # Regenerate the PWA icons in public/icons/
```

**There is no separate `npm run test` command.** Validation is type-checking only.

---

## How the Server Works

`server.ts` is the single entry point for both development and production:

- **Development**: Mounts Vite as Express middleware (`createViteServer` with `middlewareMode: true`), enabling HMR. HMR can be disabled via `DISABLE_HMR=true` env var (used by AI Studio).
- **Production**: Serves the `dist/` static build (including the generated `sw.js` and
  `manifest.webmanifest` — the service worker must be served from the **root scope**).
- **Always**: Express REST API at `/api/*` + Socket.IO server on the same HTTP server instance.
- Listens on port **3000** (or `PORT`), bound to `0.0.0.0`.
- `GET /health` reports `{ status, database: { path, persistent, journal_mode, expenses } }`.
  `persistent: false` in production means `DATABASE_PATH` is **not** on the `/data` volume and
  the database will be wiped on the next deploy — the server also logs a loud warning at boot.
- `SIGTERM`/`SIGINT` close the database before exit so the WAL is checkpointed on redeploys.

---

## API Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/data` | Returns all data: `{ expenses, categories, responsibles, profile, budgets, recurring, incomes, incomeTypes, recurringIncomes, recurringSkips, notes }` |
| `POST` | `/api/sync` | Upserts (`INSERT … ON CONFLICT DO UPDATE`) any subset of tables; columns are whitelisted per table AND resolved **per item** (items in one batch may have different key sets). Emits `data_updated`. |
| `DELETE` | `/api/:table/:id` | Moves the row to `lixeira`. Body `{ por, dados?, transferir_para? }`. Categories, responsibles and income types in use answer HTTP 409 `{ error, usos }` unless `transferir_para` is given |
| `POST` | `/api/delete/:table/:id` | Same as DELETE — fallback for environments that block the DELETE method (this is what the frontend uses) |

### Socket.IO Events

- **`data_updated`** (server → all clients): Emitted after any mutation (sync or delete).
  Clients re-fetch `/api/data` on receipt, **coalesced with a 300 ms debounce**.
- Client socket uses infinite reconnection (default backoff). Do not cap `reconnectionAttempts`.

---

## Database Schema

SQLite file: `expenses.db` (or `DATABASE_PATH`), created at server root on first run.

```sql
categories        (id TEXT PK, name, color)
responsibles      (id TEXT PK, name, photo)          -- photo = base64 data URL (compressed client-side)
expenses          (id TEXT PK, category_id FK→SET NULL, description, date, due_date,
                   value REAL, responsible_id FK→SET NULL, paid INTEGER 0/1,
                   notes, created_by, recurring_id, created_at)
user_profile      (id TEXT PK = 'default', name, photo)
budgets           (id TEXT PK, category_id FK→CASCADE, month 'yyyy-MM', limit_value,
                   UNIQUE(category_id, month))
recurring_expenses(id TEXT PK, category_id, description, value, responsible_id,
                   day_of_month, active INTEGER 0/1,
                   frequency 'weekly'|'monthly'|'yearly', interval_n INTEGER,
                   start_date 'yyyy-MM-dd')
incomes           (id TEXT PK, description, value, date, type, responsible_id,
                   notes, recurring INTEGER (legacy), recurring_income_id)
income_types      (id TEXT PK, name, color)
recurring_incomes (id TEXT PK, description, value, type, responsible_id,
                   day_of_month, active INTEGER 0/1,
                   frequency, interval_n, start_date)      -- idem
recurring_skips   (id TEXT PK = '<recurring_id>_<chave>', recurring_id, month)
                   -- chave = 'yyyy-MM' (mensal/anual) ou 'yyyy-MM-dd' (semanal)
notes             (id TEXT PK, title, content, updated_at)
app_meta          (key TEXT PK, value)               -- one-time maintenance flags (e.g. dedup_v1)
```

Every table above except `recurring_skips` and `app_meta` also carries
`updated_at TEXT` (ISO UTC, written by the client) — the row version used by the
concurrent-edit control.

- Foreign keys are enforced (`PRAGMA foreign_keys = ON`).
- `journal_mode = WAL` + `synchronous = NORMAL` + `busy_timeout = 5000`: readers don't block
  during a write (every client re-fetches `/api/data` on `data_updated`), with far fewer fsyncs.
- Indexes cover the queries the app actually issues: `expenses(due_date)`,
  `expenses(recurring_id)`, `expenses(category_id)`, `expenses(responsible_id)`,
  `incomes(date)`, `incomes(recurring_income_id)`, `budgets(month)`,
  `recurring_skips(recurring_id, month)`.
- Default seeds on first run: 4 categories (Alimentação, Transporte, Lazer, Moradia),
  3 income types (Salário, Renda Extra, Outro), the default profile.
- Runtime migrations (`tryMigrate`) add columns that older databases lack.
- `runDedupOnce()` performed a one-time cleanup of historic duplicate rows (flag `dedup_v1`).
- `dedupRecurringOccurrences()` runs on **every** start: deletes exact duplicate
  recurring occurrences (same `recurring_id`, due date, value, description,
  responsible), keeping the paid one, then the deterministic `rec_…` id, then the oldest.

---

## Netlify backend (production)

The app is published on Netlify at **https://venerable-cucurucho-338711.netlify.app**
(auto-deploys from `main` in this repo). Rules that keep it working:

- **`/api/*` and `/health` must be routed to the function *before* the SPA fallback**
  (`netlify.toml`). If the `/*  →  /index.html  200` rule wins, `/api/data` answers 200
  with HTML, the client concludes there's no backend and silently drops to local-only
  mode — the exact bug that kept every save trapped on the phone.
- **A 200 is not enough to confirm a write.** `postSync`/`deleteItem` only treat a
  response as success when the body is JSON from our API; an HTML 200 keeps the rows
  queued. Never "simplify" that back to `if (res.ok)`.
- **No Socket.IO in serverless.** `/api/data` reports `meta.realtime`; the client
  connects the socket only when it's `true`, otherwise it polls every 25 s (and only
  while the tab is visible). `io()` is created with `autoConnect: false` for this.
- **The Postgres schema lives in `netlify/database/schema.mjs`** — single source, used by
  the function (`ensureSchema`, once per cold start) and by `scripts/check-db.mjs`
  (build step). Every statement is idempotent; there is no manual migration step.
- **`scripts/check-db.mjs` must never fail the build.** It applies the schema and logs
  the database state; the function recreates the schema on cold start anyway. An earlier
  version called `process.exit(1)` when Postgres was unreachable — that blocked a deploy,
  and since build logs aren't reachable from the agent sandbox it was undiagnosable, so
  the site went stale in silence. Check the database via `GET /health` instead.
- **Local data adoption**: on first contact with an *empty* server, rows found in
  localStorage are queued and uploaded instead of being wiped by the empty snapshot
  (one-shot, flag `local_data_adopted`). This is what migrates a device that had been
  running without a backend.

---

## PWA / Offline shell

Offline support has **two independent layers** — both are required:

1. **Data** — `DataContext` (pending-sync queue + localStorage fallback). See below.
2. **Shell** — the service worker generated by `vite-plugin-pwa` (config in `vite.config.ts`).
   Without it the app simply *doesn't open* without a network, no matter how good the
   data layer is.

Rules to preserve:

- **The service worker must never cache `/api/*`, `/socket.io/*` or `/health`.** Only the
  build output is precached; data always comes from the network (online) or localStorage
  (offline). They're also in `navigateFallbackDenylist`.
- **`globPatterns` precaches every built chunk**, including the lazy tab chunks. Runtime-only
  caching would break the first offline visit to a tab the user had never opened.
- `registerType: 'autoUpdate'` + `skipWaiting`/`clientsClaim`: a Railway deploy reaches
  installed apps on the next open, without a manual "update available" prompt.
- `devOptions.enabled: false` — a service worker in dev fights Vite's HMR.
- Icons in `public/icons/` are **generated**, not hand-drawn: edit
  `scripts/generate-icons.mjs` and run `npm run icons`. `maskable` variants exist so
  Android doesn't crop the logo.
- After changing anything PWA-related, validate with a real build (`npm run build`) —
  `sw.js` and `manifest.webmanifest` only exist in `dist/`.

---

## Frontend Data Layer (`src/context/DataContext.tsx`)

All state and sync logic lives in `DataProvider`; components consume it via `useData()`.

### Sync rules (IMPORTANT — preserve these invariants)

1. **Every save goes through the pending queue** (`pendingSync` in localStorage) and
   then a flush attempt (`POST /api/sync`). If the request fails, rows stay queued and
   are retried (10 s timer on network error, 30 s on a non-JSON HTTP failure, socket
   reconnect, `online` event). When a whole batch fails without a JSON `{error}` body
   (proxy error, size limit…), the flush retries in chunks of 10 rows so one oversized
   row can't wedge the queue forever. **A save must never be silently lost because one
   request failed.** The header badge is a button: tapping it runs `forceSync()`
   (flush + refetch + toast with the outcome).
2. **`fetchData` flushes the queue BEFORE pulling** and then **overlays still-pending
   rows on top of the server response** (and drops rows with a queued offline delete),
   so a refetch can never clobber an unconfirmed local change.
3. **Deletions** can't go through `/api/sync` (upsert-only): offline deletes queue in
   `pendingDeletes` (localStorage) and are replayed on reconnect. Deleting a row also
   removes it from `pendingSync` so a later flush can't resurrect it.
4. **Never re-push the full local snapshot** on reconnect — that resurrects rows other
   devices deleted. Only the pending queue is flushed.
5. `pendingCount` (queue size incl. pending deletes) is exposed to the UI; the header
   shows an amber badge when > 0.
6. Sync payload keys map to server tables via `TABLE_FOR_PAYLOAD`
   (`recurring` → `recurring_expenses`, `incomeTypes` → `income_types`, …).
7. **Concurrent-edit control**: `queuePending` stamps every queued row (and the
   profile) with `updated_at` = now, ISO UTC — it is the *single* place that
   stamps, so an edit carries the moment it was made even if it sits in the
   offline queue for days. `/api/sync` refuses a row whose `updated_at` is
   **older** than the stored one and returns the refused ids in
   `{ success: true, conflicts: [{ table, id }], recusadas }`; ties are accepted so
   re-sending the queue stays idempotent. The client counts them, refetches and
   toasts. Rows with no stamp on either side keep the old last-write-wins path,
   so an older client (or legacy row) is never blocked. `recurring_skips` is
   exempt — it's an immutable marker.

### Recurring expenses/incomes

- Templates live in `recurring_expenses` / `recurring_incomes`; each month `fetchData`
  materialises one real row **per occurrence** of every active template, with a
  **deterministic id** (`rec_<templateId>_<chave>` / `recinc_<templateId>_<chave>`)
  so two devices generating the same month can't duplicate.
- **Frequency** (`frequency` + `interval_n` + `start_date`, all optional): a template
  with no `frequency` is monthly — legacy rows keep behaving exactly as before.
  `ocorrenciasNoMes(rec, ano, mes1)` in `src/lib/utils.ts` is the single source of
  truth for *which dates* a template produces in a given month (weekly/every N weeks
  step from `start_date`; every N months and yearly only fire on cycle months).
  `chaveOcorrencia(rec, dataISO)` gives the id/skip key: `yyyy-MM-dd` for weekly,
  `yyyy-MM` for everything else — never inline these rules at a call site.
  `isRecurringCovered` / `isRecurringIncomeCovered` match on the same key.
- Deleting a generated occurrence records a `recurring_skips` row so it isn't regenerated.
- `FutureExpenses` also renders **virtual** (not yet materialised) occurrences with
  ids `virtual-<recId>-<date>` — these are display-only. Marking a virtual occurrence
  as paid creates the real row **with the deterministic id** (never `generateId()`),
  so a repeated tap replaces the same row instead of duplicating it.
- **A paid occurrence counts as "covered"**: never pass `unpaidOnly: true` to
  `isRecurringCovered` when deciding whether to *show* a virtual row — that made paid
  months reappear and invited duplicate saves (real bug, fixed).
- Exact duplicate occurrences (same template/due date/value/description/responsible)
  are self-healed: the server dedups on every start (`dedupRecurringOccurrences`) and
  `fetchData` drops client-side copies via `findRecurringDuplicates()` + queued deletes.

### Informação e ações na interface

- **"Fluxo do período"** (Dashboard) breaks the period's expenses into *já pago* ×
  *a vencer* and states the projected leftover in words — a total alone doesn't
  answer "dá para pagar tudo?".
- **Budget warning at entry time**: `ExpenseModal` compares the category's budget
  for the entry's month with what's already booked (excluding the row being
  edited) and warns while the value is typed. It never blocks the save.
- **Bulk actions** in `ExpenseList`: checkbox column + a bar with "marcar pagas"
  (via `marcarPagas`, one batch) and "excluir selecionadas" (via `excluirVarias`,
  which takes real and previstas alike and shows a *single* toast whose undo
  restores the whole batch).
- **Undo delete**: `addToast(type, message, { label, run })` renders an action
  button in the toast; toasts with an action live 9 s instead of 4.5 s. Every
  deletion offers it, offline included. See "Lixeira, transferência e backup".
- **"Quem usa este aparelho"** is asked once, right after the lock screen
  (`QuemUsa.tsx`, gated by `device_user_asked` in localStorage) — answering is
  optional. The name lives in localStorage (`device_user`) and is **never
  synced**: it's per-device, and it's what fills `created_by`.
- **PWA shortcuts** (`manifest.shortcuts` in `vite.config.ts`) open
  `/?tela=<tab>&novo=1`; `App.tsx` consumes the query on mount and rewrites the
  URL so going back doesn't reopen the modal.
- **Green header, one per screen** (`App.tsx`). The gradient header is shared by
  every screen and is the **single** place a screen title is rendered — the map
  is `TITULO_TELA`. Screen components must not repeat their own title in the
  body. On the home it carries the time-of-day greeting (`saudacaoDoDia`:
  "Bom dia" before 12h, "Boa tarde" before 18h, "Boa noite" after — local
  clock) and is *not* sticky (the "Resumo
  Financeiro" card rises over it with a negative margin, dropped to `mt-1` when
  an offline/local banner is showing, so the banner is never covered); on the
  inner screens it is sticky so the back arrow stays reachable. It also hosts
  the connection state and the pending-queue badge (still a button that calls
  `forceSync`), and keeps `env(safe-area-inset-top)` so the back arrow doesn't
  land in the system gesture strip.
- **"Ocultar valores"** (👁 in the header of **every** screen): swaps money for
  `••••` across the whole app. State lives in `DataContext`
  (`valoresOcultos` / `alternarValores`), persisted per device in localStorage
  (`ocultar_valores`) and **never synced**.
  **Render every on-screen amount through `reais(valor, sinal?)` from `useData()`**
  (includes `R$` and the sign: `-R$ 10,00`); `moeda(valor)` is the same without the
  prefix. Two deliberate exceptions use `formatCurrency` / `formatarReais`:
  **what the user is typing** (`CurrencyInput`, `ExpenseModal`, budget fields in
  Settings) and **what the user exports** (PDF/CSV/WhatsApp in `ExpenseList`) —
  masking either would defeat the purpose. Percentages and chart bar *lengths*
  stay visible; only the amounts are hidden.

### Contas em aberto, lançamento rápido, painel e notificações
- **One rule for "open bills"**: `src/lib/vencimentos.ts` (pure). Home, Vencimentos,
  Dashboard and push notifications all use it; never re-implement the filter in a
  screen. An unpaid bill stays listed until paid, skipped or deleted; overdue bills show
  under every filter of Vencimentos except where "Recorrentes" narrows them.
- A **virtual** occurrence carries its final deterministic id: saving it materialises it.
  Trash on it skips that occurrence (`pularOcorrencia`), never the whole template.
  Turning a template off first materialises its unpaid past occurrences.
- `ExpenseList` defaults to one month (+ older overdue); "Todas" folds future
  instalments with `recolherParcelas`. Exports always use the full filtered set.
  It also merges `ocorrenciasPrevistas` up to the end of the period on screen (badge
  "Prevista"), so a future month shows its recurring bills. Virtual rows are paid with
  `materializar` + `lancarDespesas` and skipped with `pularOcorrencia`, in batch too.
- **Quick entry** (`LancamentoRapido.tsx`): voice or photo/screenshot → text → draft in
  `lib/interpretar.ts` (pure, tested) → the user always confirms before saving. Fields the
  parser is unsure of go in `conferir`: the field turns amber and saving stays blocked until
  it is edited or "Está certo" is tapped. Never guess silently, never save without the final tap.
  Voice doubts come from `decodificar` (`duvidas`, margin `EMPATE`) or the browser's
  `confidence`, through `marcarDuvidas`. Margin and rule were measured together: re-measure
  before changing either.
- **Voice on iPhone is our own** (`lib/escuta.ts` + `lib/voz.worker.ts`): iOS 27 speech
  recognition works only the first time and then opens the mic but receives silence, with no
  error (WebKit 326069). So on iOS never call `SpeechRecognition`: we record with
  `getUserMedia` and transcribe on device (Citrinet, `modelos-voz/`, published to `/voz` by
  `scripts/copiar-ocr.mjs`, 24 MB once, cached by name). Digital silence for 2.5 s reopens the
  mic. The level bar and live text must stay: they show the person they are being heard.
- `lib/decodificar.ts` turns model output into text with a lexicon (numbers, expense words,
  names already used in this app) and number grammar. Add new expense words to `DO_APP`,
  foreign brand names to `SOA_COMO`.
- **Voice elsewhere** (`lib/ditado.ts`): browser recognizer, with deadlines (`PRAZOS`), a new
  recognizer per session and the end decided by the TEXT standing still, never by silence.
  If it hangs, `LancamentoRapido` switches to our own.
- **Photo reader** (`lib/ocr.ts` in a Web Worker, `lib/leitorFoto.ts`): PP-OCRv5 ONNX models in
  `modelos-ocr/`, run on device with onnxruntime-web; images are never uploaded or stored. Finds the text, crops and straightens
  the receipt, detects again on the crop (in overlapping vertical chunks, scaled by letter
  height: long receipts lose the value column otherwise), groups boxes by the slope at each
  height (hand-held paper is curved), reads line by line. Files are published to `/ocr` by
  `scripts/copiar-ocr.mjs` and cached forever by name: bump the number when one changes.
- **Receipt value is cross-checked** in `interpretarRecibo`: never the discount, never below
  the dearest item; when it fails, the amount that repeats (a pagar, payment line) wins.
- **Entries open over the current screen** (`rapido`, `novaDespesa` in `App.tsx`): never
  navigate to open a form. Back gesture closes the form and keeps the screen beneath.
- **iPhone zoom**: touch fields are 16px (`index.css`, `pointer: coarse`); smaller text makes
  iOS zoom in and stay there. `maximum-scale=1` is added on iOS only (pinch still works).
- **iPhone microphone permission** is not kept between launches of a Home Screen app and there
  is no setting for it. So never reload the page needlessly (a notification tap posts
  `{tipo:"abrir"}` to the open app). The keyboard's microphone is offered per use, never remembered.
- **One inclusion bar everywhere** (`BotoesRapidos`: Falar · Foto · Digitar): Home, Visão
  Geral, Despesas, Entradas, Notas. No floating "+" buttons. The photo input has no
  `capture`, so the phone offers library, camera and files in one button. Simple lists in
  Settings use `BotaoIncluir` + `CadastroModal`, same look.
- **Income counts only from its own date** (`src/lib/entradas.ts`): before that it is "a
  receber". Saldo atual = received to date − expenses already paid; the forecast (all
  income − all expenses) is always labelled "previsto". Never add future income to a balance.
- **Notification text** (`lib/avisos.ts`): max 4 lines of ~36 characters, one bill per line,
  🔴 overdue / 🟡 due soon, so it reads on a locked iPhone.
- **Share target** (Android): `POST /compartilhar` is answered by `public/sw-extra.js`,
  which is imported into the generated service worker and also handles push.
- **Dashboard** layout and period: `lib/painel.ts`, saved per device (`painel_v1`).
- **Push**: `src/server/push.ts` is shared by both backends; routes `/api/push/chave`
  (GET), `/inscrever`, `/cancelar`, `/teste` (POST). VAPID keys are generated once into
  `app_config`; neither that table nor `push_subscriptions` goes into `/api/data` or
  backups. Daily send: `netlify/functions/avisos-vencimento.mts` (8h Brasília, retry 11h);
  `server.ts` uses an interval. One notice per device per day.
- `mutacoes` counter: a `/api/data` response that started before a local change is
  discarded and refetched, otherwise it would hide what was just saved.
- **Data state** (`estadoDados` in `DataContext`): `carregando` | `pronto` | `salvos` |
  `erro`. Never render an amount or an "empty" message while `carregando`/`erro`; `salvos`
  shows the local copy with `FaixaDados` saying when it was updated.
- **Indicators**: calculate only in `lib/indicadores.ts`, so Home, Visão Geral and
  Entradas agree. Each one needs an `Explicacao` (período, o que entra, como é calculado);
  a test fails if one is missing. Sums go through `soma()`/`centavos()`: no `-0,00`.
- **Exports**: disabled when the list is empty; always go through `ConfirmarEnvio`.
- **Menu**: only `TELAS` in `lib/menu.ts`, same for everybody and every state. "Baixar o
  app" lives in Settings and shows only when installing is really possible.
- No em dash in interface text (test-enforced).
- `npm test` runs indicator, export, menu, parser, due-date and Postgres (PGlite) tests.

### Other conventions in the data layer

- On mount and network failure, state falls back to localStorage (offline mode); when
  online but `/api/*` is unreachable (static hosting), the app runs in **local-only
  mode** (`serverReachable === false`) with a header banner.
- App-level rejections (JSON `{error}`) put the row back and toast; missing-backend
  responses switch to local-only.

### Validação dos lançamentos

- `src/lib/validar.ts` (puro, testado) é a única fonte das regras: formulários usam
  `errosDoFormulario`, `avisosDoFormulario` e `provavelDuplicada`; os dois backends usam
  `conferirLinhas` (`src/server/dados.ts`), que chama `errosDaLinha`.
- `/api/sync` recusa só a linha inválida e grava o resto: `recusadas: [{ table, id, nome,
  motivos }]`. O cliente avisa e busca os dados de novo. Dado antigo incompleto continua
  editável: um problema que já estava na linha gravada não é motivo de recusa.
- Linha que aponta para categoria ou responsável excluído em outro aparelho segue a
  transferência, ou traz o cadastro de volta; nunca derruba o lote.
- Peças visuais em `src/components/Campos.tsx` (erro ao lado do campo, `ResumoErros`,
  `EscolhaResponsavel`, `EscolhaCategoria`, `ConfirmarAvisos`). **Erro** impede salvar;
  **aviso** (duplicada, vencimento antes da compra, repetição no passado) pede confirmação.
- Categoria nunca vem escolhida: `sugerirCategoria` só vira botão. O responsável do aparelho
  vem marcado, sempre com o texto dizendo que foi sugerido (`responsavelDe`).
- Dinheiro digitado passa por `mascararMoeda` (`CurrencyInput`).

### Acessibilidade e toque

- **Botão só com ícone é `BotaoIcone`**: 44 × 44 px e `rotulo` obrigatório, que inclui o alvo
  ("Excluir Mercado"). Entre dois ícones de ação vão 8 px ou mais (`gap-2`/`gap-3`).
- `index.css` garante 44 px de altura para `button`, `select`, `summary` e campos, e o
  contorno de foco em duas cores. O contorno só aparece para quem usa teclado
  (`data-toque`, em `lib/janela.ts`); campo mostra sempre.
- **Toda janela usa `useJanela`** (`lib/janela.ts`): recebe o foco, prende o Tab e devolve o
  foco ao fechar. Passe `onEsc` só onde fechar não perde o que foi digitado.
- Texto cinza: `text-slate-600`, ou `text-slate-500` sobre branco. Nunca 400 ou 300.
- Letra colorida usa o tom **700** (`emerald`, `red`, `amber`, `teal`, `orange`); violeta, 600 ou 700.
  Letra branca pede fundo `emerald-700`, `red-600`, `amber-700` ou mais escuro. Os tons 400 a
  600 ficam para ícones, barras e gráficos. Cor escolhida pela família vira letra com
  `corDeTexto` (`lib/utils.ts`), que garante 4,5:1 sem mudar a cor guardada.
- **Nome nunca é cortado com `truncate`**: usa `break-words`, e as ações ficam numa linha própria.
- Fila que rola para o lado usa `FaixaRolavel`; lista que rola para baixo, `HaMais`. As duas
  mostram que há mais itens.
- **Duas datas lado a lado só a partir de 480 px**: o iPhone escreve "25 de dez. de 2026".

### Lixeira, transferência e backup

- **Nada é apagado de vez no toque.** `src/server/dados.ts` (usado pelos dois backends)
  move a linha para a tabela `lixeira` por `DIAS_LIXEIRA` (30) dias, com quem excluiu e
  quem restaurou. `COLUNAS` nesse arquivo é a única lista de colunas graváveis.
- No cliente, toda exclusão passa por `apagar` + `avisarExclusao` (DataContext), que dá o
  "Desfazer". Linha que o servidor ainda não conhecia (na fila, ou previsão ignorada) vai
  em `dados`, senão não chegaria à lixeira. Offline, "Desfazer" tira da fila `pendingDeletes`.
- Linha regravada pelo sync sai da lixeira sozinha (`marcarVivas`).
- Categoria, responsável e tipo de entrada **em uso** respondem 409; só saem com
  `transferir_para`. O vínculo antigo fica guardado, e restaurar o cadastro desfaz a
  transferência. Quem aponta para quem: `USOS` em `src/lib/lixeira.ts`.
- Rotas: `POST /api/delete/:tabela/:id`, `GET /api/lixeira`, `POST /api/lixeira/restaurar`,
  `GET /api/copias[/:id]`, `POST /api/restaurar`.
- **Backup** (`src/lib/backup.ts`, `BackupConfig.tsx`): o arquivo sai sempre cifrado
  (PBKDF2 + AES-256-GCM) e relido do servidor na hora (`dadosParaBackup`). Os antigos, sem
  senha, continuam abrindo. Restaurar exige validação, prévia e confirmação; roda em **uma
  transação**, que antes grava o estado atual em `copias_seguranca` (5 últimas).
- As sementes de categoria e tipo de entrada só entram com a tabela vazia; senão a padrão
  excluída voltaria a cada partida.
- Testes: `src/server/dados.test.ts` roda os mesmos cenários em Postgres (PGlite) e no
  `server.ts` real com SQLite.

- Photos are compressed client-side (`compressImage`, max 300 px, JPEG 0.75) before
  being stored as base64. JSON body limit for sync is `10mb`.

---

## Key Conventions

1. **All UI text is in Brazilian Portuguese.** Keep new UI strings in pt-BR.
2. **Currency is BRL (R$).** On screen use `reais()` from `useData()`; `formatCurrency()`/`formatarReais()` (`src/lib/utils.ts`) for typed and exported values.
3. **Dates are local-timezone ISO strings** (`yyyy-MM-dd`) in storage. Always derive
   "today" with `format(new Date(), "yyyy-MM-dd")` (date-fns, local) — **never
   `toISOString()`**, which is UTC and flips the date at 21:00 in Brazil (UTC-3).
   Display with `format(..., 'dd/MM/yyyy')`.
4. **`paid`/`active`/`recurring` are stored as `INTEGER` (0 or 1)**, not booleans.
5. **No test framework is configured.** Validate logic changes with `npm run lint`.
6. **State lives in `DataContext`, presentation in `src/components/`.** Don't add
   fetch/sync calls inside components — add a handler to the context instead.
7. **The `@/` path alias** resolves to the project root (not `src/`). Relative imports
   are the norm inside `src/`.
8. **Socket.IO client** is initialized once in `DataProvider`'s mount effect and
   disconnected on cleanup — mirror this pattern for any additional socket usage.
9. **`/api/sync` is a real upsert** (`ON CONFLICT(id) DO UPDATE`, never `REPLACE INTO`: REPLACE deletes the row first and `ON DELETE SET NULL` wiped the category of every linked expense) — re-sending rows is
   idempotent. Rows are replaced whole: always send full objects, never partial diffs.
10. **Do not add a separate frontend dev server** (`vite dev`). Always start via
    `npm run dev` (`tsx server.ts`) so the API and frontend run on the same port.
11. **New entity ids** come from `generateId()` (`src/lib/utils.ts`), except
    deterministic recurring ids (see above).
12. **Duplicate guards**: expense/income modals warn before saving an identical entry
    (description/value/date/responsible|type); Settings blocks duplicate names for
    categories, responsibles and income types. Trim user text before comparing.
13. **Navigation uses browser history** (no router): `App.tsx` pushes a `NavState`
    entry per screen and handles `popstate`, so the system/browser back button
    navigates menu ← tab ← notes editor instead of leaving the app. Full-screen
    overlays (Notes editor) push their own entry flagged `noteEditor: true` and must
    consume it (`history.back()`) when closed via UI buttons.

---

## Environment Variables

| Variable | Used by | Purpose |
|---|---|---|
| `DATABASE_PATH` | `server.ts` | SQLite file location (persistent volume in production; defaults to `expenses.db`) |
| `DISABLE_HMR` | `vite.config.ts` | Set to `"true"` to disable Vite HMR (used by AI Studio environment) |
| `NODE_ENV` | `server.ts` | `"production"` switches to static file serving |

Create a `.env` file at the project root to set these locally.

---

## Deploy (Railway) — workflow

Production is hosted on **Railway**, which **auto-deploys on every push to `main`**
(SQLite on a persistent volume at `/data`; see `RAILWAY.md` and `railway.json`).

**Standing instruction from the repo owner:** every code change must be committed
and pushed **directly to `main`** — pushing to `main` is what ships the deploy.
Do not park changes on a separate feature branch and wait; land them on `main`
so Railway publishes them. (Still run `npm run lint` before pushing.)
