// Transforma texto livre (fala transcrita, texto de foto/print, SMS do banco
// compartilhado) em rascunhos de despesa já preenchidos. Roda inteiro no
// aparelho: nenhuma foto ou áudio é enviado ao servidor do app.
import type { Category, Expense, Responsible } from "../types";
import { recurringDueDate, somarMeses } from "./utils";
import { diasEntre, somarDias } from "./vencimentos";

export interface Rascunho {
  description: string;
  /** Valor da compra inteira, ou de cada parcela quando `valorEhTotal` é false. */
  value?: number;
  date: string;
  due_date: string;
  paid: number;
  category_id: string;
  responsible_id: string;
  parcelas: number;
  valorEhTotal: boolean;
  /** "monthly-1", "weekly-1"… no formato do formulário; vazio = não repete. */
  repetir: string;
  notes?: string;
}

export interface Contexto {
  hoje: string;
  categories: Category[];
  responsibles: Responsible[];
  expenses: Expense[];
  deviceUser: string;
  /**
   * Interpretar como ENTRADA (receita). `categories` traz os tipos de entrada e
   * `expenses` as entradas já lançadas; `category_id` do rascunho é o tipo.
   */
  entrada?: boolean;
}

/** Minúsculas e sem acento. Mantém o comprimento (1 caractere → 1 caractere). */
export const normal = (s: string) =>
  s.normalize("NFC").toLowerCase().replace(/[áàâãä]/g, "a").replace(/[éèêë]/g, "e").replace(/[íìîï]/g, "i")
    .replace(/[óòôõö]/g, "o").replace(/[úùûü]/g, "u").replace(/ç/g, "c");

const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho",
               "agosto", "setembro", "outubro", "novembro", "dezembro"];
const SEMANA = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];

// ─── Números por extenso ──────────────────────────────────────────────────────

const NUM: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9,
  dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16,
  dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50,
  sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100, duzentos: 200,
  trezentos: 300, quatrocentos: 400, quinhentos: 500, seiscentos: 600, setecentos: 700,
  oitocentos: 800, novecentos: 900,
};

const ordem = (n: number) => n >= 100 ? 3 : n >= 10 ? 2 : 1;

/** "cinquenta e dois reais" → "52 reais"; "vinte e nove e noventa" → "29,90". */
export function numerosPorExtenso(texto: string): string {
  const t = texto.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < t.length; i++) {
    const limpo = (k: number) => normal(t[k] ?? "").replace(/[.,;!?]+$/, "");
    const ehNum = (k: number) => limpo(k) in NUM || limpo(k) === "mil";
    // "2 mil", "1,5 mil": o multiplicador é tratado no fim, junto do algarismo.
    if (!ehNum(i) || (limpo(i) === "mil" && /\d$/.test(out[out.length - 1] ?? ""))) { out.push(t[i]); continue; }

    const grupos: number[] = [];       // [inteiro, centavos]
    let total = 0, parte = 0, ultima = 9, j = i, usados = 0;
    while (j < t.length) {
      if (limpo(j) === "e" && usados && ehNum(j + 1)) { j++; continue; }
      if (!ehNum(j)) break;
      const w = limpo(j);
      if (w === "mil") { total += (parte || 1) * 1000; parte = 0; ultima = 9; }
      else {
        const n = NUM[w], o = ordem(n);
        // 10–19 fecham a dezena e a unidade; a ordem precisa cair a cada palavra.
        if (o >= ultima) { grupos.push(total + parte); total = 0; parte = 0; }
        parte += n;
        ultima = n >= 10 && n < 20 ? 1 : o;
      }
      usados++; j++;
      if (/[.,;!?]$/.test(t[j - 1])) break;
    }
    grupos.push(total + parte);

    // "um"/"uma" sozinho costuma ser artigo ("comprei uma pizza").
    const seguinte = limpo(j);
    if (usados === 1 && /^(um|uma)$/.test(limpo(i)) && !/^(real|reais|vez|parcela)$/.test(seguinte)) {
      out.push(t[i]); continue;
    }
    const pont = /[.,;!?]+$/.exec(t[j - 1])?.[0] ?? "";
    out.push((grupos.length === 2 && grupos[1] < 100
      ? `${grupos[0]},${String(grupos[1]).padStart(2, "0")}` : grupos.join(" ")) + pont);
    i = j - 1;
  }
  return out.join(" ")
    .replace(/\b(\d+)(?:,(\d))? mil(?: e (\d{1,3}))?\b/gi, (_m, a, dec, r) =>
      String(Number(a) * 1000 + (dec ? Number(dec) * 100 : 0) + (r ? Number(r) : 0)));
}

// ─── Valores ──────────────────────────────────────────────────────────────────

const VALOR = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?`;

const paraNumero = (s: string): number => {
  if (s.includes(",")) return Number(s.replace(/\./g, "").replace(",", "."));
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, ""));
  return Number(s);
};

// ─── Datas ────────────────────────────────────────────────────────────────────

const iso = (a: number, m: number, d: number): string | undefined =>
  m >= 1 && m <= 12 && d >= 1 && d <= 31 ? recurringDueDate(a, m, d) : undefined;

const ano4 = (a: string) => a.length === 2 ? 2000 + Number(a) : Number(a);

type Achado = { data: string; ini: number; fim: number };

/**
 * Procura uma data no texto normalizado. `futuro` decide o mês de "dia 10":
 * true = a próxima (conta), false = a última (gasto), null = a mais perto.
 */
function acharData(n: string, hoje: string, futuro: boolean | null): Achado | undefined {
  const [A, M, D] = hoje.split("-").map(Number);
  const tenta = (re: RegExp, f: (m: RegExpExecArray) => string | undefined): Achado | undefined => {
    const m = re.exec(n);
    const data = m ? f(m) : undefined;
    return m && data ? { data, ini: m.index, fim: m.index + m[0].length } : undefined;
  };
  const maisPerto = (ds: (string | undefined)[]) => ds.filter((x): x is string => !!x)
    .sort((a, b) => Math.abs(diasEntre(hoje, a)) - Math.abs(diasEntre(hoje, b)))[0];
  const doMes = (m: number, d: number, a?: string) => {
    if (a) return iso(ano4(a), m, d);
    // Sem ano: o mais próximo no sentido esperado (conta → frente; gasto → trás).
    const base = iso(A, m, d);
    if (!base) return undefined;
    if (futuro === null) return maisPerto([iso(A - 1, m, d), base, iso(A + 1, m, d)]);
    if (futuro && base < somarDias(hoje, -90)) return iso(A + 1, m, d);
    if (!futuro && base > hoje) return iso(A - 1, m, d);
    return base;
  };
  return tenta(/\bdepois de amanha\b/, () => somarDias(hoje, 2))
    ?? tenta(/\bamanha\b/,   () => somarDias(hoje, 1))
    ?? tenta(/\banteontem\b/, () => somarDias(hoje, -2))
    ?? tenta(/\bontem\b/,    () => somarDias(hoje, -1))
    ?? tenta(/\bhoje\b/,     () => hoje)
    ?? tenta(/\bdaqui a (\d{1,3}) dias\b/, m => somarDias(hoje, Number(m[1])))
    ?? tenta(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/, m => doMes(Number(m[2]), Number(m[1]), m[3]))
    ?? tenta(/\b(\d{1,2})\/(\d{1,2})\b/, m => doMes(Number(m[2]), Number(m[1])))
    ?? tenta(new RegExp(String.raw`\b(?:dia )?(\d{1,2}|primeiro) (?:de )?(${MESES.join("|")})(?: (?:de )?(\d{4}))?\b`),
             m => doMes(MESES.indexOf(m[2]) + 1, m[1] === "primeiro" ? 1 : Number(m[1]), m[3]))
    ?? tenta(/\bdia (\d{1,2}|primeiro)(?: do mes que vem| do proximo mes)\b/, m => {
         const x = somarMeses(`${hoje.slice(0, 7)}-01`, 1);
         return iso(Number(x.slice(0, 4)), Number(x.slice(5, 7)), m[1] === "primeiro" ? 1 : Number(m[1]));
       })
    ?? tenta(/\bdia (\d{1,2}|primeiro)\b/, m => {
         const d = m[1] === "primeiro" ? 1 : Number(m[1]);
         if (d < 1 || d > 31) return undefined;
         if (futuro === null) return maisPerto([-1, 0, 1].map(k => {
           const x = new Date(A, M - 1 + k, 1);
           return iso(x.getFullYear(), x.getMonth() + 1, d);
         }));
         const x = new Date(A, M - 1 + (futuro && d < D ? 1 : !futuro && d > D ? -1 : 0), 1);
         return iso(x.getFullYear(), x.getMonth() + 1, d);
       })
    ?? tenta(/\b(?:no )?(?:mes que vem|proximo mes)\b/, () => somarMeses(hoje, 1))
    ?? tenta(/\b(?:na )?(?:semana que vem|proxima semana)\b/, () => somarDias(hoje, 7))
    ?? tenta(new RegExp(String.raw`\b(?:(?:n[ao] )?(?:proxim[ao] |ultim[ao] )?)(${SEMANA.join("|")})(?:[- ]feira)?\b`), m => {
         const alvo = SEMANA.indexOf(m[1]), agora = new Date(A, M - 1, D).getDay();
         return futuro ? somarDias(hoje, ((alvo - agora + 7) % 7) || 7)
                       : somarDias(hoje, -(((agora - alvo + 7) % 7) || 7));
       });
}

// ─── Palpites: categoria e responsável ────────────────────────────────────────

// Palavras → nomes de categoria prováveis. A categoria só é usada se existir no
// cadastro do usuário (comparação sem acento, por trecho).
const PISTAS: [RegExp, string[]][] = [
  [/mercad|padaria|acougue|hortifruti|feira|restaurante|lanch|pizza|ifood|almoco|jantar|cafe|comida|hamburg|sorvete|bebida|atacad|carrefour|assai|pao/, ["aliment", "mercado", "comida", "restaurante"]],
  [/uber|\b99\b|gasolina|combustivel|etanol|\bposto\b|estaciona|pedagio|onibus|metro\b|passagem|oficina|pneu|ipva|carro|moto\b|licenciamento/, ["transporte", "carro", "veiculo", "combustivel"]],
  [/farmacia|drogaria|droga|remedio|medico|consulta|dentista|exame|hospital|plano de saude|unimed|psicolog/, ["saude", "farmacia", "medic"]],
  [/aluguel|condominio|\bluz\b|energia|\bagua\b|saneamento|\bgas\b|internet|iptu|enel|cemig|copel|sabesp|embasa|coelba|light|equatorial|neoenergia|reforma|faxina|diarista/, ["moradia", "casa", "contas", "habitacao"]],
  [/celular|telefone|\bvivo\b|\bclaro\b|\btim\b/, ["telefone", "comunica", "contas", "moradia", "casa"]],
  [/escola|faculdade|curso|livro|material escolar|mensalidade|colegio|creche/, ["educa", "escola", "estudo"]],
  [/cinema|netflix|spotify|show\b|viagem|hotel|\bbar\b|parque|jogo|disney|prime video|festa|ingresso/, ["lazer", "entreten", "assinatura", "viagem"]],
  [/academia|cabeleireiro|salao|barbe|cosmetic|perfum/, ["pessoal", "beleza", "cuidado", "saude"]],
  [/roupa|sapato|tenis|camisa|calca|renner|riachuelo|\bcea\b|shein/, ["roupa", "vestuario", "compras", "pessoal"]],
  [/\bpet\b|racao|veterinari|cachorro|gato/, ["pet", "animal"]],
  [/cartao|fatura|emprestimo|financiamento|\bjuros\b|tarifa/, ["cartao", "financ", "banco", "divida"]],
];

const PALAVRAS_VAZIAS = new Set(["de", "da", "do", "das", "dos", "no", "na", "em", "para", "com", "conta", "compra", "pagamento"]);
const chaves = (s: string) => normal(s).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !PALAVRAS_VAZIAS.has(w));

/** Lançamento anterior mais parecido (o app aprende com o que já foi lançado). */
function parecida(desc: string, expenses: Expense[]): Expense | undefined {
  const alvo = new Set(chaves(desc));
  if (!alvo.size) return undefined;
  let melhor: Expense | undefined, nota = 0;
  for (const e of expenses) {
    const ks = new Set(chaves(e.description ?? ""));
    if (!ks.size) continue;
    let comuns = 0;
    for (const k of ks) if (alvo.has(k)) comuns++;
    const s = comuns / Math.max(alvo.size, ks.size);
    if (s > nota || (s === nota && s > 0 && (e.due_date ?? "") > (melhor?.due_date ?? ""))) { nota = s; melhor = e; }
  }
  return nota >= 0.5 ? melhor : undefined;
}

function maisUsado(expenses: Expense[], campo: "category_id" | "responsible_id", validos: Set<string>): string | undefined {
  const n = new Map<string, number>();
  for (const e of expenses) if (validos.has(e[campo])) n.set(e[campo], (n.get(e[campo]) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function palpites(desc: string, textoTodo: string, ctx: Contexto) {
  const anterior = parecida(desc, ctx.expenses);
  const cats  = new Set(ctx.categories.map(c => c.id));
  const resps = new Set(ctx.responsibles.map(r => r.id));
  const n = normal(`${desc} ${textoTodo}`);

  const citada = ctx.categories.find(c => normal(textoTodo).includes(`categoria ${normal(c.name)}`));
  const porPista = () => {
    if (ctx.entrada) {
      const ditas = new Set(chaves(n));
      return ctx.categories.find(c => n.includes(normal(c.name)))?.id
        ?? ctx.categories.find(c => chaves(c.name).some(k => ditas.has(k)))?.id;
    }
    for (const fonte of [normal(desc), n]) {
      for (const [re, nomes] of PISTAS) {
        if (!re.test(fonte)) continue;
        for (const nome of nomes) {
          const c = ctx.categories.find(x => normal(x.name).includes(nome));
          if (c) return c.id;
        }
      }
    }
    return undefined;
  };
  const outros = ctx.categories.find(c => /outr|divers|geral/.test(normal(c.name)));

  return {
    category_id: citada?.id
      ?? (anterior && cats.has(anterior.category_id) ? anterior.category_id : undefined)
      ?? porPista()
      ?? outros?.id
      ?? maisUsado(ctx.expenses, "category_id", cats)
      ?? ctx.categories[0]?.id ?? "",
    // Quem está com o aparelho na mão é o palpite mais provável.
    responsible_id: ctx.responsibles.find(r => ctx.deviceUser && r.name === ctx.deviceUser)?.id
      ?? (anterior && resps.has(anterior.responsible_id) ? anterior.responsible_id : undefined)
      ?? maisUsado(ctx.expenses, "responsible_id", resps)
      ?? ctx.responsibles[0]?.id ?? "",
  };
}

const maiuscula = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s;

// ─── Fala ─────────────────────────────────────────────────────────────────────

const VERBOS = /\b(?:eu |a gente |nos )?(?:gastei|gastamos|paguei|pagamos|pago|comprei|compramos|lanc[ae]r?|adicion[ae]r?|registr[ae]r?|anot[ae]r?|coloc[ae]r?|cadastr[ae]r?|inclui[r]?|foi|foram|custou|deu|ja|tenho que pagar|preciso pagar|pagar|nova|novo)\b/g;
const VERBOS_ENTRADA = /\b(?:eu |a gente |nos )?(?:recebi|recebemos|recebeu|vou receber|vamos receber|a receber|receber|ganhei|ganhamos|entrou|entraram|vai entrar|caiu|vai cair|lanc[ae]r?|adicion[ae]r?|registr[ae]r?|anot[ae]r?|cadastr[ae]r?|nova entrada|entrada|nova receita|receita)\b/g;
const MEIOS: [RegExp, string][] = [
  [/\b(?:no|com o|pelo|via|em|de)? ?cartao de credito\b|\bno credito\b/, "Cartão de crédito"],
  [/\b(?:no|com o|pelo|via|em|de)? ?cartao de debito\b|\bno debito\b/,   "Débito"],
  [/\b(?:no|com o|pelo|via) cartao\b/, "Cartão"],
  [/\b(?:no|com|pelo|via|por|em) pix\b/, "Pix"],
  [/\b(?:em|no|com) dinheiro\b/, "Dinheiro"],
];

/** Interpreta um trecho com UMA despesa. */
function interpretarTrecho(original: string, ctx: Contexto): Rascunho {
  // Trabalha em paralelo no texto original (para a descrição manter os acentos)
  // e no normalizado: apagar um trecho apaga nos dois, na mesma posição.
  let o = original.normalize("NFC"), n = normal(o);
  const apagar = (ini: number, fim: number) => {
    const vao = " ".repeat(fim - ini);
    o = o.slice(0, ini) + vao + o.slice(fim);
    n = n.slice(0, ini) + vao + n.slice(fim);
  };
  const tirar = (re: RegExp) => {
    const m = re.exec(n);
    if (m) apagar(m.index, m.index + m[0].length);
    return m;
  };
  const inteiro = n;

  // Repetição (antes das datas: "todo dia 10" também dá o dia).
  let repetir = "";
  if      (tirar(/\b(?:a cada 15 dias|quinzenal(?:mente)?|quinzena)\b/)) repetir = "weekly-2";
  else if (tirar(/\b(?:toda semana|semanal(?:mente)?)\b/)) repetir = "weekly-1";
  else if (tirar(/\b(?:todo ano|anual(?:mente)?)\b/)) repetir = "yearly-1";
  else if (tirar(/\b(?:todo mes|todos os meses|mensal(?:mente)?)\b/)) repetir = "monthly-1";
  else if (/\btodo dia \d/.test(n)) { tirar(/\btodo(?= dia \d)/); repetir = "monthly-1"; }
  else {
    const m = new RegExp(String.raw`\btod[ao] (?=${SEMANA.join("|")})`).exec(n);
    if (m) { apagar(m.index, m.index + m[0].length); repetir = "weekly-1"; }
  }

  // Parcelas: "em 3 vezes", "3x de 100", "10 parcelas".
  let parcelas = 1, valorEhTotal = true, value: number | undefined;
  const mp = ctx.entrada ? null : tirar(new RegExp(String.raw`\b(?:parcelad[ao] |dividid[ao] )?(?:em )?(\d{1,2}) ?(?:x|vezes|parcelas)\b(?: (?:iguais )?de (?:r\$ ?)?(${VALOR})(?: ?reais)?)?`));
  if (mp && Number(mp[1]) >= 2 && Number(mp[1]) <= 60) {
    parcelas = Number(mp[1]);
    if (mp[2]) { value = paraNumero(mp[2]); valorEhTotal = false; }
  }

  // Conta a pagar ou gasto já feito? Decide o sentido das datas e o "pago".
  const verboPago = ctx.entrada
    ? /\b(?:recebi|recebemos|ganhei|ganhamos|entrou|entraram|caiu)\b/.test(inteiro)
    : /\b(?:gastei|gastamos|paguei|pagamos|comprei|compramos|ja (?:esta )?pag[oa])\b/.test(inteiro);
  const ehConta   = !verboPago && (!!repetir || (ctx.entrada
    ? /\b(?:vou|vamos|a receber|vai (?:cair|entrar))\b/
    : /\b(?:venc\w*|a pagar|pagar|boleto|fatura|conta de|aluguel|condominio|mensalidade|ate (?:o )?dia)\b/).test(inteiro));

  const data = acharData(n, ctx.hoje, ehConta ? true : verboPago ? false : null);
  if (data) apagar(data.ini, data.fim);
  tirar(/\b(?:que )?(?:com )?(?:venc(?:e|eu|imento|endo|er)|para pagar|ate)\b(?: (?:no|em|ate|para))?/);

  // Valor: com "R$"/"reais" tem preferência sobre número solto.
  if (value === undefined) {
    const re = [
      new RegExp(String.raw`\br\$ ?(${VALOR})`), new RegExp(String.raw`r\$ ?(${VALOR})`),
      new RegExp(String.raw`(?:\bde |\bpor )?\b(${VALOR}) ?(?:reais|real|contos?|pilas?)\b`),
      new RegExp(String.raw`(?:\bde |\bpor )?\b(${VALOR})\b`),
    ];
    for (const r of re) {
      const m = tirar(r);
      if (m) { value = paraNumero(m[1]); break; }
    }
  }

  let notes: string | undefined;
  for (const [re, nome] of MEIOS) if (tirar(re)) { notes = nome; break; }

  // Responsável citado: "da Maria", "para o João", "responsável Ana".
  let resp: string | undefined;
  for (const r of [...ctx.responsibles].sort((a, b) => b.name.length - a.name.length)) {
    const nome = normal(r.name).replace(/[^a-z0-9 ]/g, "").trim();
    const curto = nome.split(" ")[0];
    if (curto.length < 2) continue;
    const m = new RegExp(String.raw`\b(?:(?:o )?responsavel(?: e| eh)? |(?:para|pra|pro|do|da|de) (?:o |a )?)(?:${nome}|${curto})\b`).exec(n);
    if (m) { apagar(m.index, m.index + m[0].length); resp = r.id; break; }
  }
  const mc = /\bcategoria ([a-z0-9 ]+)$/.exec(n.trimEnd());
  if (mc) apagar(mc.index, mc.index + mc[0].length);

  // O que sobrou é a descrição.
  for (const m of n.matchAll(ctx.entrada ? VERBOS_ENTRADA : VERBOS)) apagar(m.index!, m.index! + m[0].length);
  const PONTA = /^(?:e|de|do|da|dos|das|no|na|nos|nas|em|um|uma|uns|umas|o|a|os|as|com|por|para|pra|pro|que|reais|despesa|gasto|valor)$/;
  const pal = o.replace(/[.,;:!?]+(?=\s|$)/g, " ").split(/\s+/).filter(Boolean);
  while (pal.length && PONTA.test(normal(pal[0]))) pal.shift();
  while (pal.length && PONTA.test(normal(pal[pal.length - 1]))) pal.pop();
  const description = maiuscula(pal.join(" "));

  const g = palpites(description, inteiro, ctx);
  const due = data?.data ?? ctx.hoje;
  return {
    description, value,
    date: ehConta || due > ctx.hoje ? ctx.hoje : due,
    due_date: due,
    // Sem sinal de conta a pagar e sem data futura, narrar é registrar um gasto.
    paid: ehConta || due > ctx.hoje || parcelas > 1 ? 0 : 1,
    category_id: g.category_id,
    responsible_id: resp ?? g.responsible_id,
    parcelas, valorEhTotal, repetir, notes,
  };
}

/** Junta os centavos ditos à parte: "52 reais e 90 (centavos)" → "R$ 52,90". */
function juntarCentavos(t: string): string {
  return t.replace(
    /(\d[\d.]*) (reais|real) e (\d{1,2})( centavos)?(?=([^]*))(?! ?(?:reais|real|x|vezes))/gi,
    (tudo, inteiro, _r, cent, dito, _resto, pos: number) => {
      const depois = t.slice(pos + tudo.length).trim();
      // "mercado 50 reais e 30 na farmácia" são duas despesas; "gastei 50 reais
      // e 30 no mercado" é uma. Decide se já havia descrição antes do valor.
      const antes = normal(t.slice(0, pos)).split(/[,;]| e /).pop()!.replace(VERBOS, " ")
        .replace(/\b(?:de|r\$|uma?|no|na|o|a)\b/g, " ").trim();
      if (dito || !depois || !antes) return `R$ ${inteiro},${String(cent).padStart(2, "0")}`;
      return tudo;
    });
}

/** Interpreta a narração; devolve uma ou mais despesas. */
export function interpretarFala(texto: string, ctx: Contexto): Rascunho[] {
  const t = juntarCentavos(numerosPorExtenso(texto.normalize("NFC").trim()));
  if (!t) return [];
  const tem = (s: string) => interpretarTrecho(s, ctx).value !== undefined;

  // Quebra em separadores e só abre uma nova despesa quando o pedaço seguinte
  // traz o próprio valor — "pão e leite 20 reais" continua sendo uma.
  const pedacos = t.split(/(\s*[;\n]\s*|,\s+(?:e\s+)?|\.\s+|\s+e\s+(?:também\s+|mais\s+)?|\s+(?:mais|depois)\s+)/i);
  const trechos: string[] = [];
  let atual = pedacos[0];
  for (let i = 1; i < pedacos.length; i += 2) {
    const seguinte = pedacos[i + 1] ?? "";
    if (tem(atual) && tem(seguinte)) { trechos.push(atual); atual = seguinte; }
    else atual += pedacos[i] + seguinte;
  }
  trechos.push(atual);
  return trechos.filter(s => s.trim()).map(s => interpretarTrecho(s, ctx));
}

// ─── Foto / print / SMS ───────────────────────────────────────────────────────

/** Linha digitável do boleto (47 dígitos): valor e vencimento sem adivinhação. */
export function lerBoleto(texto: string, hoje: string): { value?: number; due_date?: string } | undefined {
  // O OCR costuma trocar O por 0 e perder a pontuação; o tamanho confirma.
  const m = /\d[\d .\-]{45,75}\d/g;
  for (const achado of texto.replace(/[oO](?=[\d.])/g, "0").matchAll(m)) {
    const d = achado[0].replace(/\D/g, "");
    if (d.length !== 47 || d[0] === "8") continue;
    // Dígito verificador dos três primeiros campos: descarta leitura errada.
    const mod10 = (s: string) => {
      let soma = 0;
      [...s].reverse().forEach((c, i) => { const x = Number(c) * (i % 2 ? 1 : 2); soma += x > 9 ? x - 9 : x; });
      return (10 - (soma % 10)) % 10;
    };
    if (mod10(d.slice(0, 9)) !== +d[9] || mod10(d.slice(10, 20)) !== +d[20] || mod10(d.slice(21, 31)) !== +d[31]) continue;
    const fator = Number(d.slice(33, 37)), centavos = Number(d.slice(37));
    let due: string | undefined;
    if (fator >= 1000) {
      // O fator reiniciou em 1000 no dia 22/02/2025; escolhe a data mais próxima.
      const a = somarDias("1997-10-07", fator), b = somarDias("2025-02-22", fator - 1000);
      due = a >= somarDias(hoje, -400) ? a : b;
    }
    return { value: centavos ? centavos / 100 : undefined, due_date: due };
  }
  return undefined;
}

const RUIDO = /^(?:comprovante|recibo|pix|transferencia|pagamento|valor|total|data|hora|cnpj|cpf|agencia|conta|banco|instituicao|chave|id\b|autenticacao|protocolo|cupom|documento|nota fiscal|extrato|nfc-?e|danfe|consumidor|via |sac|ouvidoria|compartilhar|detalhes|qr ?code|item|qtd|codigo|endereco|rua |av[. ]|tel|obrigad|boleto|beneficiario|pagador|r\$)/;

const limparNome = (s: string) =>
  s.replace(/\s{2,}.*$/, "").replace(/\b(?:cnpj|cpf)\b.*$/i, "").replace(/[\d.\/-]{8,}.*$/, "")
    .replace(/^[\s:•\-–—|]+|[\s:•\-–—|.,]+$/g, "").trim();

const titulo = (s: string) => s === s.toUpperCase()
  ? s.toLowerCase().replace(/(^|\s)(\p{L})(?=\p{L}{2})/gu, (_m, a, b) => a + b.toUpperCase()) : s;

/** Interpreta o texto lido de um comprovante, cupom, boleto ou aviso do banco. */
export function interpretarRecibo(texto: string, ctx: Contexto): Rascunho {
  const linhas = texto.normalize("NFC").split(/\n+/).map(l => l.trim()).filter(Boolean);
  const ns = linhas.map(normal);
  const tudo = ns.join("\n");
  const boleto = lerBoleto(texto, ctx.hoje);

  // ── Valor ──
  const DIN = /(?:r ?[$s5] ?)?(\d{1,3}(?:[. ]\d{3})+,\d{2}|\d+,\d{2})\b/g;
  const valores = (s: string) => [...s.matchAll(DIN)].map(m => paraNumero(m[1].replace(/ /g, "."))).filter(v => v > 0);
  let value = boleto?.value;
  const ROTULOS = [
    /valor (?:total|pago|a pagar|do documento|cobrado|da compra|do pagamento|da transferencia|do pix)|total (?:a pagar|pago|geral|da compra|r\$|da fatura)|valor r\$/,
    /\b(?:no )?valor\b(?! (?:unit|un\b|do desconto|troco))/,
    /\btotal\b(?! (?:de itens|de tributos|itens|desconto))/,
  ];
  for (const rot of ROTULOS) {
    if (value) break;
    for (let i = 0; i < ns.length && !value; i++) {
      const m = rot.exec(ns[i]);
      if (!m || /subtotal|tribut|desconto|troco/.test(ns[i])) continue;
      // Na mesma linha, depois do rótulo; senão, na linha seguinte.
      const v = valores(ns[i].slice(m.index)); const w = v.length ? v : valores(ns[i + 1] ?? "");
      if (w.length) value = w[0];
    }
  }
  if (!value) {
    const comCifrao = [...tudo.matchAll(/r ?[$s] ?(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})/g)].map(m => paraNumero(m[1]));
    const todos = comCifrao.length ? comCifrao : valores(tudo);
    if (todos.length) value = Math.max(...todos);
  }

  // ── Situação ──
  const jaPago = /comprovante|pagamento (?:realizado|efetuado|aprovado|concluido)|pix (?:enviado|realizado)|transferencia (?:realizada|enviada)|voce (?:pagou|enviou|transferiu)|compra (?:aprovada|realizada|no)|cupom fiscal|nfc-?e|\bpago\b|valor pago|debito aprovad/.test(tudo);
  const aPagar = !ctx.entrada && !jaPago && (!!boleto || /vencimento|vence|boleto|fatura|pagar ate|beneficiario|total a pagar/.test(tudo));

  // ── Datas ──
  let due = boleto?.due_date, data: string | undefined;
  for (let i = 0; i < ns.length; i++) {
    if (!due && /\bvenc/.test(ns[i])) {
      due = (acharData(ns[i], ctx.hoje, true) ?? acharData(ns[i + 1] ?? "", ctx.hoje, true))?.data;
    }
    if (!data && !/\bvenc/.test(ns[i])) {
      const d = /\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2} (?:de )?(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)/.exec(ns[i]);
      if (d) {
        const abrev = d[0].replace(/(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)$/,
          (a: string) => MESES.find(m => m.startsWith(a))!);
        const ano = /^ ?(?:\w+)?\.? ?(?:de )?(20\d{2})/.exec(ns[i].slice(d.index + d[0].length))?.[1];
        const achada = acharData(ano ? `${abrev} ${ano}` : abrev, ctx.hoje, false)?.data;
        // OCR troca dígitos: data absurda é pior que nenhuma.
        if (achada && achada <= ctx.hoje && achada > somarDias(ctx.hoje, -730)) data = achada;
      }
    }
  }
  if (due && (due < somarDias(ctx.hoje, -730) || due > somarDias(ctx.hoje, 730))) due = undefined;

  // ── Descrição ──
  let description = "";
  const aviso = /compra (?:aprovada|realizada|no)?[^\n]*?\b(?:em|no estabelecimento|estabelecimento:?|local:?) ([^\n]+?)(?: (?:as|no dia|em \d|dia|para o cartao|cartao|final)\b|[.;]|$)/m.exec(tudo);
  if (aviso) {
    const k = linhas.findIndex((_l, i) => ns[i].includes(aviso[1]));
    if (k >= 0) { const p = ns[k].indexOf(aviso[1]); description = limparNome(linhas[k].slice(p, p + aviso[1].length)); }
  }
  const recebido = ctx.entrada &&
    /\b(?:recebeu|recebid[oa])\b[^\n]*?\bde (?!r ?\$)([^\n]+?)(?: (?:em|no dia|as|via)\b|[.;]|$)/m.exec(tudo);
  if (recebido) {
    const k = linhas.findIndex((_l, i) => ns[i].includes(recebido[1]));
    if (k >= 0) { const p = ns[k].lastIndexOf(recebido[1]); description = limparNome(linhas[k].slice(p, p + recebido[1].length)); }
  }
  // Na despesa interessa para quem foi; na entrada, de quem veio.
  const DESTINO = ctx.entrada
    ? /^(?:de|pagador|quem pagou|quem enviou|remetente|origem|enviado por|recebido de|nome do pagador|empresa|empregador)\b[\s:]*/
    : /^(?:para|destino|destinatario|recebedor|favorecido|beneficiario|quem recebeu|nome do (?:recebedor|favorecido|beneficiario)|estabelecimento|loja|nome fantasia|razao social|empresa)\b(?: final)?[\s:]*/;
  for (let i = 0; i < ns.length && !description; i++) {
    const m = DESTINO.exec(ns[i]);
    if (!m) continue;
    for (const [bruto, nn] of [[linhas[i].slice(m[0].length), ns[i].slice(m[0].length)],
                               [linhas[i + 1] ?? "", ns[i + 1] ?? ""], [linhas[i + 2] ?? "", ns[i + 2] ?? ""]]) {
      const semNome = nn.replace(/^nome[\s:]*/, "");
      const c = limparNome(bruto.slice(bruto.length - semNome.length));
      if (c.length > 2 && /\p{L}{3}/u.test(c) && !RUIDO.test(normal(c))) { description = c; break; }
    }
  }
  if (!description) {
    // Cupom: o nome da loja costuma ser a primeira linha "de verdade".
    description = linhas.map(limparNome).find((l, i) =>
      l.length > 3 && /\p{L}{3,}/u.test(l) && !RUIDO.test(ns[i]) &&
      (l.match(/\p{L}/gu)?.length ?? 0) > l.length * 0.6) ?? "";
  }
  description = titulo(description).slice(0, 60);

  const mp = /\b(?:em |parcelad[ao] em )?(\d{1,2}) ?x\b(?: (?:de )?(?:r\$ ?)?(\d+,\d{2}))?/.exec(tudo);
  const n = mp ? Number(mp[1]) : 1;
  const parcelas = n >= 2 && n <= 24 && (!!mp![2] || /parcel|credito/.test(tudo)) ? n : 1;

  const vencimento = due ?? data ?? ctx.hoje;
  return {
    description, value,
    date: data ?? ctx.hoje,
    due_date: aPagar ? vencimento : data ?? ctx.hoje,
    paid: aPagar || parcelas > 1 ? 0 : 1,
    ...palpites(description, tudo, ctx),
    parcelas, valorEhTotal: true, repetir: "",
  };
}
