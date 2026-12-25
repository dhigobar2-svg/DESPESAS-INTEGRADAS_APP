// Do som para o texto: escolhe a frase mais provável juntando o que o modelo
// ouviu com o que se costuma dizer ao lançar uma despesa. Ouvir "noventos" e
// escrever "noventa" depende disto, não do modelo. Puro e testado.
import { normal } from "./interpretar";

/** Custo por palavra, em log: comum no app < comum na língua < desconhecida. */
const CUSTO = { app: 0, lingua: 2.2, fora: 9, numero: 0 };
const FEIXE = 48, POR_QUADRO = 14;

const UNIDADES = "um uma dois duas três quatro cinco seis sete oito nove";
const DEZ_A_19 = "dez onze doze treze quatorze catorze quinze dezesseis dezessete dezoito dezenove";
const DEZENAS  = "vinte trinta quarenta cinquenta sessenta setenta oitenta noventa";
const CENTENAS = "cem cento duzentos trezentos quatrocentos quinhentos seiscentos setecentos oitocentos novecentos";
const DO_APP = `real reais centavo centavos e de do da dos das no na nos nas em com para pra por a o os as ao à até meu minha
gastei gastamos paguei pagamos pago paga pagar comprei compramos lançar lança adicionar anotar foi foram deu custou já recebi recebemos ganhei entrou caiu receber vou
hoje ontem anteontem amanhã depois dia dias mês semana ano que vem próximo próxima todo toda todos cada passado passada
segunda terça quarta quinta sexta sábado domingo feira janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro primeiro
vence vencimento venceu vez vezes parcela parcelas parcelado dividido entrada mensal semanal quinzenal anual total valor
cartão crédito débito pix dinheiro boleto fatura conta contas banco empréstimo financiamento juros tarifa imposto seguro multa
mercado supermercado mercadinho atacadão atacado padaria açougue hortifruti feira peixaria restaurante lanche lanchonete pizza pizzaria hambúrguer churrasco almoço jantar café sorvete açaí bebida cerveja água refrigerante pão leite carne frango peixe queijo fruta frutas verdura bolo doce marmita comida ifood
uber táxi ônibus metrô passagem gasolina combustível etanol álcool diesel posto estacionamento pedágio oficina mecânico pneu carro moto bicicleta lavagem revisão troca óleo licenciamento ipva iptu itbi
farmácia drogaria remédio remédios médico consulta dentista exame hospital plano saúde psicólogo terapia óculos vacina
aluguel condomínio luz energia gás internet telefone celular casa apartamento reforma pedreiro pintor eletricista encanador faxina diarista empregada móvel móveis sofá cama colchão mesa cadeira geladeira fogão televisão máquina lavar ventilador panela tinta material construção cimento limpeza
escola faculdade curso livro livros mensalidade colégio creche caderno uniforme escolar inglês natação futebol
cinema netflix spotify show viagem hotel bar parque jogo festa ingresso presente aniversário natal brinquedo passeio
academia cabeleireiro cabelo salão barbeiro barbearia manicure unha cosmético perfume maquiagem
roupa roupas sapato tênis camisa camiseta calça vestido bolsa relógio loja shopping
pet ração veterinário cachorro gato computador notebook impressora assinatura doação igreja dízimo oferta
salário aposentadoria pensão comissão venda bônus férias décimo terceiro freela aluguéis reembolso rendimento
filho filha mãe pai esposa marido irmão irmã crianças bebê fralda fraldas`;

/** O modelo escreve nomes estrangeiros como soam em português. */
const SOA_COMO: Record<string, string> = {
  ber: "uber", úber: "uber", uba: "uber", pisa: "pizza", pitza: "pizza", ifud: "ifood", aifud: "ifood", aifude: "ifood",
  netflics: "netflix", netflicis: "netflix", espotifai: "spotify", xopin: "shopping", xópin: "shopping", pics: "pix",
  piquis: "pix", picos: "pix", nubanc: "nubank", nubanque: "nubank", xou: "show", rámburguer: "hambúrguer",
};

interface No { filhos: Map<string, No>; palavra?: string; custo: number }
const novoNo = (): No => ({ filhos: new Map(), custo: Infinity });
export interface Lexico { raiz: No }

/** `daCasa`: descrições, pessoas e categorias já cadastradas neste app. */
export function montarLexico(lingua: string[], daCasa: string[] = []): Lexico {
  const raiz = novoNo();
  const por = (som: string, custo: number, w = som) => {
    let no = raiz;
    for (const c of normal(som)) { let f = no.filhos.get(c); if (!f) no.filhos.set(c, f = novoNo()); no = f; }
    if (custo < no.custo) { no.custo = custo; no.palavra = w; }
  };
  const soltas = (s: string) => s.toLowerCase().match(/\p{L}{2,}|\b[aeoà]\b/gu) ?? [];
  // A ordem importa no empate: a grafia da lista do app (com acento) fica.
  for (const w of `${UNIDADES} ${DEZ_A_19} ${DEZENAS} ${CENTENAS} mil`.split(" ")) por(w, CUSTO.numero);
  for (const w of soltas(DO_APP)) por(w, CUSTO.app);
  for (const s of daCasa) for (const w of soltas(s)) por(w, CUSTO.app);
  for (const [som, w] of Object.entries(SOA_COMO)) por(som, 1, w);
  for (const w of lingua) por(w, CUSTO.lingua);
  return { raiz };
}

// ─── Gramática dos números ────────────────────────────────────────────────────

const ORDEM = new Map<string, number>();
for (const [lista, o] of [[UNIDADES, 1], [DEZ_A_19, 2], [DEZENAS, 3], [CENTENAS, 4]] as const) {
  for (const w of lista.split(" ")) ORDEM.set(normal(w), o);
}
const ordem = (w: string) => w === "mil" ? 5 : ORDEM.get(w) ?? 0;

/** Custo de `w` vir depois de `a` (e, antes dele, `b`): só barra o que ninguém diz. */
function transicao(b: string, a: string, w: string): number {
  const oa = ordem(a), ow = ordem(w);
  if (a === "cento" && w !== "e") return 5;
  if (a === w && !oa) return 3;
  if (oa && ow) return ow === 5 || oa === 5 ? 0.2 : 3.5;         // "vinte cinco" não; "dois mil", "mil cem" sim
  if (a === "e" && ow) return ordem(b) ? 0 : 0.8;
  if (/^(o|a|os|as|de)$/.test(a) && ow && w !== "um" && w !== "uma") return ordem(b) ? 5 : 2.5; // "nove DE noventa", "O trinta"
  if (oa && a !== "um" && a !== "uma" && /^(reais|centavos|vezes|e|parcelas)$/.test(w)) return 0;
  if (/^(reais|centavos)$/.test(w)) return 4;                     // "reais" pede um número antes
  if (/^(dia|em)$/.test(a) && ow) return 0;
  return 0.4;
}

// ─── Busca ────────────────────────────────────────────────────────────────────

interface Hip {
  pb: number; pn: number;      // log-prob. terminando em branco / em letra
  ultimo: number;              // último símbolo
  no: No | null;               // posição no léxico; null = palavra desconhecida
  parcial: string;
  palavras: string[]; ante: string; anteante: string;
  custo: number;
}
const soma = (a: number, b: number) => a === -Infinity ? b : b === -Infinity ? a :
  a > b ? a + Math.log1p(Math.exp(b - a)) : b + Math.log1p(Math.exp(a - b));

/** Outra leitura a menos disto da vencedora (em log) quase empatou. */
const EMPATE = 2.5; // medido em 168 frases, junto da regra do valor em `marcarDuvidas`

/**
 * `logp`: quadros × símbolos (o último símbolo é o branco). `▁` abre palavra.
 * `duvidas`: palavras que ele não conhece ou que quase viraram outra.
 */
export function decodificar(logp: Float32Array, simbolos: string[], lex: Lexico): { texto: string; duvidas: string[] } {
  const V = simbolos.length, B = V - 1, T = Math.floor(logp.length / V);
  const letras = simbolos.map(s => normal(s));

  const fechar = (h: Hip): Hip => {
    if (!h.parcial) return h;
    const sabida = h.no?.palavra;
    const w = sabida ? normal(sabida) : normal(h.parcial);
    return { ...h, no: lex.raiz, parcial: "", palavras: [...h.palavras, sabida ?? h.parcial], ante: w, anteante: h.ante,
      custo: h.custo + (h.no ? sabida ? h.no.custo : CUSTO.fora : 0) + transicao(h.anteante, h.ante, w) };
  };
  const estender = (h: Hip, k: number): Hip => {
    let r = h, l = letras[k], texto = simbolos[k];
    if (l[0] === "▁") { r = fechar(h); l = l.slice(1); texto = texto.slice(1); }
    let no = r.no;
    for (const c of l) no = no?.filhos.get(c) ?? null;
    return { ...r, ultimo: k, parcial: r.parcial + texto, no, custo: r.custo + (r.no && !no ? CUSTO.fora : 0) };
  };

  let feixe = new Map<string, Hip>([["", { pb: 0, pn: -Infinity, ultimo: -1, no: lex.raiz, parcial: "", palavras: [], ante: "", anteante: "", custo: 0 }]]);
  for (let t = 0; t < T; t++) {
    const q = logp.subarray(t * V, t * V + V);
    const melhores = Array.from(q.keys()).filter(k => k !== B && q[k] > -9).sort((a, b) => q[b] - q[a]).slice(0, POR_QUADRO);
    const novo = new Map<string, Hip>();
    const por = (chave: string, base: () => Hip, pb: number, pn: number) => {
      let h = novo.get(chave);
      if (!h) novo.set(chave, h = { ...base(), pb: -Infinity, pn: -Infinity });
      h.pb = soma(h.pb, pb); h.pn = soma(h.pn, pn);
    };
    for (const [chave, h] of feixe) {
      const p = soma(h.pb, h.pn);
      por(chave, () => h, p + q[B], h.ultimo >= 0 ? h.pn + q[h.ultimo] : -Infinity);
      for (const k of melhores) {
        const de = k === h.ultimo ? h.pb : p;
        if (de > -Infinity) por(chave + String.fromCharCode(k + 1), () => estender(h, k), -Infinity, de + q[k]);
      }
    }
    feixe = new Map([...novo].sort((a, b) => nota(b[1]) - nota(a[1])).slice(0, FEIXE));
  }
  const [fim, ...outras] = [...feixe.values()].map(fechar).sort((a, b) => nota(b) - nota(a));
  if (!fim) return { texto: "", duvidas: [] };
  const conhece = (w: string) => { let no: No | undefined = lex.raiz; for (const c of normal(w)) no = no?.filhos.get(c); return !!no?.palavra; };
  const duvidas = new Set(fim.palavras.filter(w => !conhece(w)));
  for (const o of outras) {
    if (nota(fim) - nota(o) > EMPATE) break;
    for (const w of fim.palavras) if (!o.palavras.includes(w)) duvidas.add(w);
  }
  return { texto: fim.palavras.join(" "), duvidas: [...duvidas] };
}
const nota = (h: Hip) => soma(h.pb, h.pn) - h.custo;
