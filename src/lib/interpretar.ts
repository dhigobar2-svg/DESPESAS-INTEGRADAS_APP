// Transforma texto livre (fala transcrita, texto de foto/print, SMS do banco
// compartilhado) em rascunhos de despesa já preenchidos. Roda inteiro no
// aparelho: nenhuma foto ou áudio é enviado ao servidor do app.
import type { Category, Expense, Responsible } from "../types";
import { recurringDueDate, somarMeses } from "./utils";
import { diasEntre, somarDias } from "./vencimentos";

export type Duvida = "valor" | "descricao" | "data" | "parcelas";

export interface Rascunho {
  description: string;
  /** Valor da compra inteira, ou de cada parcela quando `valorEhTotal` é false. */
  value?: number;
  date: string;
  due_date: string;
  paid: number;
  /** Só vem preenchida quando a pessoa DISSE a categoria. */
  category_id: string;
  /** Palpite de categoria: a tela mostra, e só vale depois de um toque. */
  sugestao?: string;
  /** Vazio quando ninguém foi citado e o aparelho não tem dono. */
  responsible_id: string;
  /** De onde veio o responsável, para a tela contar. */
  responsavelDe?: "citado" | "aparelho";
  parcelas: number;
  valorEhTotal: boolean;
  /** "monthly-1", "weekly-1"… no formato do formulário; vazio = não repete. */
  repetir: string;
  notes?: string;
  /** Campos lidos sem certeza: a tela pede para conferir. */
  conferir?: Duvida[];
  /** A data não apareceu na fala ou na imagem: usamos a de hoje. */
  semData?: boolean;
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
  [/mercad|padaria|acougue|hortifruti|feira|restaurante|lanch|pizza|ifood|almoco|jantar|cafe|comida|hamburg|sorvete|bebida|atacad|carrefour|assai|pao|arroz|feijao|\bleite\b|\bcarne|presunto|queijo|banana|tomate|biscoito|frango|cerveja|refrigerante/, ["aliment", "mercado", "comida", "restaurante"]],
  [/uber|(?<![\d.,])\b99(?:pop|app|taxi)?\b(?! ?(?:reais|[\d.,]))|gasolina|combustivel|etanol|\bposto\b|estaciona|pedagio|onibus|metro\b|passagem|oficina|pneu|ipva|carro|moto\b|licenciamento/, ["transporte", "carro", "veiculo", "combustivel"]],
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

function palpites(desc: string, textoTodo: string, ctx: Contexto) {
  const anterior = parecida(desc, ctx.expenses);
  const cats  = new Set(ctx.categories.map(c => c.id));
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
  const anteriorVale = anterior && cats.has(anterior.category_id) ? anterior.category_id : undefined;
  const dono = ctx.responsibles.find(r => ctx.deviceUser && r.name === ctx.deviceUser)?.id;
  return {
    category_id: citada?.id ?? "",
    sugestao: citada ? undefined : anteriorVale ?? porPista(),
    // Quem está com o aparelho na mão. Sem dono, a pessoa escolhe: chutar pelo
    // histórico lançava no nome de outro sem ninguém perceber.
    responsible_id: dono ?? "",
    responsavelDe: dono ? "aparelho" as const : undefined,
  };
}

/** Categoria (ou tipo de entrada) provável para uma descrição digitada. */
export const sugerirCategoria = (descricao: string, ctx: Omit<Contexto, "hoje" | "deviceUser" | "responsibles">): string | undefined =>
  descricao.trim().length < 3 ? undefined
    : palpites(descricao, descricao, { ...ctx, hoje: "", deviceUser: "", responsibles: [] }).sugestao;

/**
 * Marca o que a escuta não ouviu com clareza. `duvidas`: palavras incertas, ou
 * "tudo" quando o reconhecedor só dá uma nota para a frase inteira.
 */
export function marcarDuvidas(itens: Rascunho[], texto: string, duvidas: Set<string> | "tudo"): Rascunho[] {
  const ditas = new Set(normal(texto).match(/[\p{L}\d]+/gu) ?? []);
  const incertas = duvidas === "tudo" ? null : [...duvidas].map(normal).filter(p => ditas.has(p));
  const numero = !incertas || incertas.some(p => p in NUM || /^(?:mil|reais|real|centavos|\d+)$/.test(p));
  return itens.map(i => {
    const nome = i.description && (!incertas || (normal(i.description).match(/[\p{L}\d]+/gu) ?? []).some(p => incertas.includes(p)));
    // Qualquer palavra incerta pede conferência do valor: medido em 168 frases, só
    // olhar os números avisava 15 de 31 valores errados; assim, avisa 28.
    const novas: Duvida[] = [
      ...(nome ? ["descricao" as const] : []),
      ...(i.value !== undefined && (!incertas || incertas.length) ? ["valor" as const] : []),
      ...(numero && !i.semData ? ["data" as const] : []),
      ...(numero && i.parcelas > 1 ? ["parcelas" as const] : []),
    ];
    return novas.length ? { ...i, conferir: [...new Set([...(i.conferir ?? []), ...novas])] } : i;
  });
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
    ...g, ...(resp ? { responsible_id: resp, responsavelDe: "citado" as const } : {}),
    parcelas, valorEhTotal, repetir, notes, conferir: [], semData: !data,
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

const RUIDO = /^(?:comprovante|recibo|pix|transferencia|pagamento|valor|total|data|hora|cnpj|cpf|ie\b|im\b|insc|agencia|conta|banco|instituicao|chave|id\b|autenticacao|protocolo|cupom|documento|de consumidor|nota fiscal|extrato|nfc-?e|danfe|consumidor|cliente|\d+a? ?via|via |sac|ouvidoria|compartilhar|detalhes|qr ?code|item|itens|qtd|qtde|codigo|cod\b|endereco|rua |r\. |av[. ]|avenida|rod[. ]|rodovia|travessa|praca|alameda|quadra|loja \d|cep|fone|tel|whats|obrigad|volte sempre|bem.vindo|boleto|beneficiario|pagador|r\$|mesa|garcom|caixa|operador|vendedor|emissao|serie|subtotal|desconto|troco|dinheiro|cartao|credito|debito|visa|master|elo\b|hipercard|amex|cielo|rede\b|stone|getnet|pagseguro|pagbank|sumup|mercado pago|terminal|nsu|aut\b|doc\b|www|http|referencia|vencimento|assinatura|segunda via|homologa|extrato|pedido|senha|venda|parcelad|aprovad|autorizad|simulad)/;

const limparNome = (s: string) =>
  s.replace(/\s{2,}.*$/, "").replace(/\b(?:cnpj|cpf)\b.*$/i, "").replace(/[\d.\/-]{8,}.*$/, "")
    .replace(/^[\s:•\-–—|]+|[\s:•\-–—|.,]+$/g, "").trim();

/** Logotipo sem espaço: "NovaEstrela" → "Nova Estrela" ("iFood" fica como está). */
const separar = (s: string) => s.replace(/(\p{Ll}{3})(\p{Lu}\p{Ll}{2})/gu, "$1 $2");

const titulo = (s: string) => s === s.toUpperCase()
  ? maiuscula(s.toLowerCase().replace(/(^|\s)(?!d[aeo]s? )(\p{L})(?=\p{L}{2})/gu, (_m, a, b) => a + b.toUpperCase())) : s;

/** "SUPERMERCADO BOM PREÇO LTDA ME" → sem o tipo de empresa, que não ajuda ninguém. */
const semRazao = (s: string) =>
  s.replace(/[\s,.-]+(?:ltda|eireli|epp|me|mei|s[./ ]?a|cia)\b\.?(?=[\s.,-]*(?:ltda|eireli|epp|me|mei)?\.?$).*$/i, "").trim() || s;

/** Ramo do negócio: sozinho não identifica a loja, mas confirma que é ela. */
const RAMO = /super ?mercado|mercad|mercearia|atacad|hortifruti|acougue|padaria|panificadora|confeitaria|restaurante|pizzaria|lanchonete|churrascaria|cantina|\bbar\b|cafe\b|drogaria|farmacia|\bposto\b|combustive|magazine|\blojas?\b|papelaria|livraria|hotel|pousada|clinica|laboratorio|hospital|otica|pet ?shop|oficina|auto pecas|material de construcao|materiais|academia|salao|barbearia|distribuidora|sorveteria|doceria|energia|saneamento/;
const SO_RAMO = /^(?:(?:super ?mercado|mercado|mercearia|padaria|panificadora|confeitaria|restaurante|pizzaria|lanchonete|bar|drogaria|farmacia|auto|posto|comercio|industria|distribuidora|loja|lojas|alimentos|bebidas|produtos|servicos|varejista|combustiveis|medicamentos|de|da|do|e|em|geral)\b[\s,&-]*)+$/;

/**
 * Nome do estabelecimento no cabeçalho do cupom. Junta três sinais: vem antes do
 * CNPJ, costuma ter a letra maior e não é endereço, telefone nem texto fiscal.
 */
function nomeDaLoja(linhas: string[], ns: string[], alturas: number[]): { nome: string; certo: boolean } {
  const iCnpj = ns.findIndex(n => /\bc ?n ?p ?j\b|\d{2}\.?\d{3}\.?\d{3}\/\d{4}/.test(n));
  // O CNPJ pode vir na mesma linha do nome, ou acima dele.
  const fim = iCnpj < 0 ? 8 : iCnpj + (iCnpj < 2 ? 4 : 1);
  const tipica = [...alturas].filter(Boolean).sort((a, b) => a - b)[alturas.filter(Boolean).length >> 1] ?? 0;
  const cand = linhas.map((l, i) => ({ i, nome: limparNome(l), n: ns[i] }))
    .filter(({ i, nome, n }) => i < Math.max(fim, 3) && nome.length > 2 && !RUIDO.test(n) && /\p{L}{3}/u.test(nome) &&
      (nome.match(/\p{L}/gu)?.length ?? 0) > nome.length * 0.6 && !/- ?[a-z]{2}$|\d,\d{2}/.test(n))
    .map(c => ({ ...c, pontos:
      (tipica && alturas[c.i] ? Math.min(2, Math.max(0, alturas[c.i] / tipica - 1) * 4) : 0)
      + (RAMO.test(c.n) ? 1 : 0) + (/\b(?:ltda|eireli|s[./]a)\b/.test(c.n) ? 0.5 : 0)
      - (/^(?:comercio|industria|companhia|distribuidora) (?:de|e)\b/.test(c.n) ? 1 : 0)
      + (iCnpj >= 0 && c.i <= iCnpj ? 0.7 : 0) - c.i * 0.35 }))
    .sort((a, b) => b.pontos - a.pontos);
  const m = cand[0];
  if (!m) return { nome: "", certo: false };
  let nome = m.nome;
  // Nome quebrado em duas linhas: "PANIFICADORA E CONFEITARIA / PÃO DOURADO".
  const prox = cand.find(c => c.i === m.i + 1);
  if (prox && SO_RAMO.test(normal(nome))) nome += ` ${prox.nome}`;
  // Letra bem maior que a do resto só pode ser o letreiro da loja.
  const letreiro = !!tipica && alturas[m.i] > tipica * 1.8 && m.i < 3;
  return { nome: separar(semRazao(nome)), certo: iCnpj >= 0 || RAMO.test(m.n) || letreiro };
}

/** Escrita quase igual a uma já lançada: usa a do usuário (corrige letra trocada). */
function comoJaLancada(nome: string, expenses: Expense[]): string {
  const a = normal(nome);
  if (a.length < 5) return nome;
  for (const d of new Set(expenses.map(e => (e.description ?? "").trim()))) {
    const b = normal(d);
    if (Math.abs(a.length - b.length) > 3 || b.length < 5) continue;
    let ant = Array.from({ length: b.length + 1 }, (_, k) => k);
    for (let i = 1; i <= a.length; i++) {
      const at = [i];
      for (let j = 1; j <= b.length; j++) at[j] = Math.min(ant[j] + 1, at[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      ant = at;
    }
    if (ant[b.length] <= Math.floor(Math.max(a.length, b.length) * 0.15)) return d;
  }
  return nome;
}

const PAGOU: [RegExp, string][] = [
  [/cartao (?:de )?credito|\bcredito\b(?! consignado)/, "Cartão de crédito"], [/cartao (?:de )?debito|\bdebito\b/, "Débito"],
  [/\bpix\b/, "Pix"], [/\bdinheiro\b/, "Dinheiro"],
];

/** Itens do cupom, para o detalhamento: "Arroz Tipo 1 5kg, Feijão Carioca". */
function itensDoCupom(linhas: string[], ns: string[]): string[] {
  const fim = ns.findIndex((n, i) => i > 2 && /sub ?total|valor total|^total|total de itens|valor a pagar/.test(n));
  if (fim < 0) return [];
  return linhas.slice(0, fim).flatMap((l, i) => {
    if (RUIDO.test(ns[i]) || !/\d[,.]\d{2}\b/.test(l)) return [];
    const nome = l.replace(/^[\d\s.*#-]+(?=\p{L})/u, "")
      .replace(/\s+(?:\d+(?:[.,]\d+)?\s*)?(?:(?:un|und|kg|pc|pct|cx|lt|l|g)\b\s*)?(?:[x×*]\s*)?(?:r\$\s*)?\d+[.,]\d{2,3}\b.*$/i, "")
      .replace(/\s+\d+(?:\s*(?:un|und|kg|pc|x|×))?$/i, "").replace(/[\s.,:*-]+$/, "").trim();
    return /\p{L}{3}/u.test(nome) ? [titulo(nome)] : [];
  });
}

const ROTULOS_CUPOM = ["valor", "total", "pagar", "troco", "pagamento", "subtotal", "desconto", "dinheiro", "credito",
  "debito", "cartao", "vencimento", "consumidor", "eletronica", "documento", "auxiliar", "supermercado", "supermercados"];
/**
 * "Ualor a Pegar" → "valor a pagar": conserta letra trocada nas palavras que
 * orientam a leitura. Só troca letra por letra, para manter as posições.
 */
const consertar = (n: string) => n.replace(/\bp[1l]x\b/g, "pix").replace(/[a-z0-9]{5,}/g, w => {
  if (!/[a-z]{3}/.test(w)) return w;
  return ROTULOS_CUPOM.find(r => r.length === w.length &&
    [...r].filter((c, i) => c !== w[i]).length <= (r.length >= 8 ? 2 : 1)) ?? w;
});

/** Linha de uma foto, com o tamanho da letra e a certeza da leitura (0 a 1). */
export interface LinhaLida { texto: string; altura?: number; confianca?: number }

/** Interpreta o texto lido de um comprovante, cupom, boleto ou aviso do banco. */
export function interpretarRecibo(lido: string | LinhaLida[], ctx: Contexto): Rascunho {
  const fonte: LinhaLida[] = (typeof lido === "string" ? lido.split(/\n+/).map(texto => ({ texto })) : lido)
    .map(l => ({ ...l, texto: l.texto.normalize("NFC").trim() })).filter(l => l.texto);
  const linhas = fonte.map(l => l.texto), texto = linhas.join("\n");
  const ns = linhas.map(l => consertar(normal(l)));
  const tudo = ns.join("\n");
  const boleto = lerBoleto(texto, ctx.hoje);

  // ── Valor ──
  const DIN = /(\d{1,3}(?:\.\d{3})+ ?, ?\d{2}|\d+ ?, ?\d{2})(?!\d)/g;
  // Sem vírgula nenhuma na linha, o ponto pode ser a vírgula mal lida.
  const DIN_PONTO = /(?<![\d./-])(\d+\.\d{2})(?![\d./-])/g;
  const valores = (s: string) => {
    const v = [...s.matchAll(DIN)];
    return (v.length ? v : [...s.matchAll(DIN_PONTO)]).map(m => paraNumero(m[1].replace(/ /g, ""))).filter(x => x > 0);
  };
  let value = boleto?.value, duvidaValor = false;
  // Do mais específico para o mais vago: "a pagar" já vem com o desconto.
  const ROTULOS = [
    /(?:valor|total) (?:a pagar|cobrado|liquido)|valor (?:do documento|da compra|do pagamento|da transferencia|do pix)|total da (?:compra|fatura)/,
    /valor (?:total|pago)|total (?:pago|geral|r[$s5])|valor r[$s5]/,
    /\btotal\b/,
    /\b(?:no )?valor\b(?! (?:unit|un\b))/,
  ];
  for (const rot of ROTULOS) {
    if (value) break;
    for (let i = 0; i < ns.length && !value; i++) {
      const m = rot.exec(ns[i]);
      if (!m || /sub ?total|tribut|imposto|desconto|troco|unit|total de itens|total itens|descricao|forma de/.test(ns[i])) continue;
      // Na mesma linha, depois do rótulo; senão, na linha seguinte.
      let k = i, v = valores(ns[i].slice(m.index));
      if (!v.length && !/desconto|troco|tribut|dinheiro/.test(ns[i + 1] ?? "")) { k = i + 1; v = valores(ns[k] ?? ""); }
      // Rótulo e valor em colunas: "VENCIMENTO  TOTAL A PAGAR" / "05/01  R$ 243,18".
      if (v.length) { value = v[v.length - 1]; duvidaValor = (fonte[k].confianca ?? 1) < 0.8; }
    }
  }
  // Prova real. Um total menor que o item mais caro, ou igual ao desconto, é
  // valor da linha vizinha: papel torto engana até a leitura certa.
  const iTotal = ns.findIndex((n, i) => i > 2 && /sub ?total|valor total|^total|total de itens|a pagar/.test(n));
  if (!boleto && value && iTotal > 0) {
    const tabela = ns.slice(0, iTotal).map(valores).filter(v => v.length);
    const maiorItem = tabela.length >= 2 ? Math.max(...tabela.map(v => v[v.length - 1])) : 0;
    const iDesc = ns.findIndex((n, i) => i >= iTotal && /desconto/.test(n));
    const lido = iDesc < 0 ? 0 : valores(ns[iDesc])[0] ?? 0;
    // Desconto maior que o próprio total também é sinal de linha trocada.
    const desconto = lido > value ? 0 : lido;
    // "Valor a pagar" ilegível: vale o total menos o desconto, se ele aparece.
    const liquido = Math.round((value - desconto) * 100) / 100;
    if (desconto && value > desconto && ns.slice(iTotal).flatMap(valores).includes(liquido)) value = liquido;
    if (value < maiorItem - desconto || (desconto && value === desconto)) {
      // O valor pago se repete na nota (a pagar, forma de pagamento, via do Pix).
      const vezes = new Map<number, number>();
      for (const v of ns.slice(iTotal).filter(n => !/troco|recebid/.test(n)).flatMap(valores)) {
        if (v >= maiorItem) vezes.set(v, (vezes.get(v) ?? 0) + 1);
      }
      const [melhor] = [...vezes].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
      value = melhor?.[0];
      duvidaValor = (melhor?.[1] ?? 0) < 2;
    }
  }
  if (!value) {
    const comCifrao = ns.flatMap(n => [...n.matchAll(/r ?[$s] ?(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})/g)].map(m => paraNumero(m[1])));
    const todos = comCifrao.length ? comCifrao : ns.flatMap(valores);
    // Dinheiro entregue menos o troco é o que foi gasto.
    const de = (re: RegExp) => { const k = ns.findIndex(n => re.test(n)); return k < 0 ? 0 : valores(ns[k])[0] ?? 0; };
    const troco = de(/\btroco\b/), entregue = de(/\bdinheiro\b|valor recebido/);
    if (troco && entregue > troco) value = Math.round((entregue - troco) * 100) / 100;
    else if (todos.length) value = Math.max(...todos);
    duvidaValor = !(troco && value === Math.round((entregue - troco) * 100) / 100) && comCifrao.length !== 1;
  }

  // ── Situação ──
  const jaPago = /comprovante|pagamento (?:realizado|efetuado|aprovado|concluido)|pix (?:enviado|realizado)|transferencia (?:realizada|enviada)|voce (?:pagou|enviou|transferiu)|compra (?:aprovada|realizada|no)|cupom|nfc-?e|consumidor eletronic|\btroco\b|via (?:do )?(?:cliente|estabelecimento)|\bpago\b|valor pago|debito aprovad/.test(tudo);
  const aPagar = !ctx.entrada && !jaPago && (!!boleto || /vencimento|vence|boleto|fatura|pagar ate|beneficiario|total a pagar/.test(tudo));

  // ── Datas ──
  // "20 de dezembro" → "20 de dez": assim "14 Nova Estrela" não vira 14 de novembro.
  const semMes = (n: string) => n.replace(new RegExp(`\\b(${MESES.join("|")})\\b`, "g"), m => m.slice(0, 3));
  let due = boleto?.due_date, data: string | undefined, duvidaData = false;
  const incerta = (i: number) => (fonte[i]?.confianca ?? 1) < 0.8;
  for (let i = 0; i < ns.length; i++) {
    if (!due && /\bvenc/.test(ns[i])) {
      due = (acharData(ns[i], ctx.hoje, true) ?? acharData(ns[i + 1] ?? "", ctx.hoje, true))?.data;
      if (due) duvidaData = incerta(i) || incerta(i + 1);
    }
    if (!data && !/\bvenc/.test(ns[i])) {
      const d = /\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\b\d{1,2} (?:de )?(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)(?![a-z])/.exec(semMes(ns[i]));
      if (d) {
        const abrev = d[0].replace(/(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)$/,
          (a: string) => MESES.find(m => m.startsWith(a))!);
        const ano = /^ ?(?:\w+)?\.? ?(?:de )?(20\d{2})/.exec(semMes(ns[i]).slice(d.index + d[0].length))?.[1];
        const achada = acharData(ano ? `${abrev} ${ano}` : abrev, ctx.hoje, false)?.data;
        // OCR troca dígitos: data absurda é pior que nenhuma.
        if (achada && achada <= ctx.hoje && achada > somarDias(ctx.hoje, -730)) { data = achada; if (!due) duvidaData = incerta(i); }
      }
    }
  }
  if (due && (due < somarDias(ctx.hoje, -730) || due > somarDias(ctx.hoje, 730))) due = undefined;
  const semData = aPagar ? !due : !data;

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
  let duvidaNome = false;
  if (!description) {
    const loja = nomeDaLoja(linhas, ns, fonte.map(l => l.altura ?? 0));
    description = loja.nome;
    duvidaNome = !loja.certo;
  }
  description = comoJaLancada(titulo(semRazao(description)).slice(0, 60), ctx.expenses);

  // Parcelas: só com sinal claro. "2 x 6,00" num item é quantidade, não parcela.
  let parcelas = 1, duvidaParcela = false;
  for (const n of ns) {
    const m = /\b(\d{1,2}) ?[x×]\b(?: ?(?:de )?(?:r ?[$s] ?)?(\d+,\d{2}))?/.exec(n)
      ?? /\b(\d{1,2}) (?:parcelas|vezes)\b(?: de (?:r ?[$s] ?)?(\d+,\d{2}))?/.exec(n);
    const q = m ? Number(m[1]) : 0;
    if (q < 2 || q > 24) continue;
    const bate = !!m![2] && !!value && Math.abs(q * paraNumero(m![2]) - value) < q * 0.02 + 0.01;
    if (bate || /parcel|sem juros|vezes/.test(n)) { parcelas = q; duvidaParcela = !bate; break; }
  }

  const itens = ctx.entrada ? [] : itensDoCupom(linhas, ns);
  const meio = ctx.entrada || aPagar ? undefined : PAGOU.find(([re]) => re.test(tudo))?.[1];
  const notes = [
    itens.slice(0, 6).join(", ") + (itens.length > 6 ? ` e mais ${itens.length - 6}` : ""), meio,
  ].filter(Boolean).join(" · ").slice(0, 300) || undefined;
  const g = palpites(description, `${itens.join(" ")} ${tudo}`, ctx);
  const conferir: Rascunho["conferir"] = [
    ...(duvidaNome && description ? ["descricao" as const] : []), ...(duvidaValor && value ? ["valor" as const] : []),
    ...(semData && fonte.length || duvidaData ? ["data" as const] : []), ...(duvidaParcela ? ["parcelas" as const] : []),
  ];

  const vencimento = due ?? data ?? ctx.hoje;
  return {
    description, value,
    date: data ?? ctx.hoje,
    due_date: aPagar ? vencimento : data ?? ctx.hoje,
    paid: aPagar || parcelas > 1 ? 0 : 1,
    ...g, parcelas, valorEhTotal: true, repetir: "", notes, conferir, semData,
  };
}
