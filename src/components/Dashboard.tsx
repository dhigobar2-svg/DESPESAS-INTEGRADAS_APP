import React, { useMemo, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, Cell, ResponsiveContainer, LabelList } from "recharts";
import { format } from "date-fns";
import {
  ChevronLeft, ChevronRight, ArrowUpRight, ArrowDownRight, Minus, AlertCircle, CheckCircle2, SlidersHorizontal,
} from "lucide-react";
import { motion } from "motion/react";
import { useData } from "../context/DataContext";
import { buildSkipSet, cn, rotuloMes } from "../lib/utils";
import { contasEmAberto, diasEntre, ocorrenciasPrevistas, somarDias, type Conta } from "../lib/vencimentos";
import {
  CARTOES, SECOES, faixas, normalizarPainel, periodo, periodoAnterior,
  type CartaoId, type Modo, type Painel, type Periodo, type SecaoId,
} from "../lib/painel";
import { entradasPrevistas, resumoEntradas, type Entrada } from "../lib/entradas";
import ExpenseModal from "./ExpenseModal";
import { BotoesRapidos, type EntradaRapida } from "./LancamentoRapido";
import FilterBar from "./FilterBar";
import PersonalizarPainel from "./PersonalizarPainel";

const MODOS: [Modo, string][] = [["month", "Mês"], ["quarter", "Trim."], ["year", "Ano"], ["all", "Tudo"], ["custom", "Período"]];
const CHAVE = "painel_v1";
// Par validado para daltonismo e contraste (≥ 3:1) sobre o cartão branco.
const COR_ENTRADA = "#0d9488", COR_SAIDA = "#e5484d", COR_UNICA = "#6366f1";

const soma = (l: { value: number }[]) => l.reduce((s, x) => s + x.value, 0);
const na   = (d: string | undefined, p: Periodo) => !!d && d >= p.de && d <= p.ate;
const pct  = (a: number, b: number): number | null => b > 0 ? ((a - b) / b) * 100 : null;
const br   = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

function Secao({ id, children, nota }: { id: SecaoId; children: React.ReactNode; nota?: string }) {
  return (
    <section className="card p-5">
      <h3 className="text-sm font-black text-slate-800">{SECOES[id]}</h3>
      {nota && <p className="text-xs text-slate-500 mt-0.5">{nota}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export default function Dashboard({ onRapido }: { onRapido: (e: EntradaRapida) => void }) {
  const { expenses, categories, responsibles, budgets, incomes, recurring, recurringIncomes, recurringSkips, moeda } = useData();
  const hoje = format(new Date(), "yyyy-MM-dd");

  const [painel, setPainelState] = useState<Painel>(() => {
    try { return normalizarPainel(JSON.parse(localStorage.getItem(CHAVE) ?? "null"), hoje); }
    catch { return normalizarPainel(null, hoje); }
  });
  const setPainel = (p: Painel) => {
    setPainelState(p);
    try { localStorage.setItem(CHAVE, JSON.stringify(p)); } catch { /* quota */ }
  };
  const { modo } = painel;
  const [anchor,       setAnchor]       = useState(new Date());
  const [filterCat,    setFilterCat]    = useState<string[]>([]);
  const [filterResp,   setFilterResp]   = useState<string[]>([]);
  const [showModal,    setShowModal]    = useState(false);
  const [personalizar, setPersonalizar] = useState(false);

  const p        = useMemo(() => periodo(modo, anchor, painel.de, painel.ate), [modo, anchor, painel.de, painel.ate]);
  const anterior = useMemo(() => periodoAnterior(modo, anchor, p), [modo, anchor, p]);
  const mover = (d: number) => {
    if (modo === "custom") {
      const n = (diasEntre(p.de, p.ate) + 1) * d;
      setPainel({ ...painel, de: somarDias(p.de, n), ate: somarDias(p.ate, n) });
      return;
    }
    const passo = modo === "month" ? 1 : modo === "quarter" ? 3 : 12;
    setAnchor(a => new Date(a.getFullYear(), a.getMonth() + passo * d, 1));
  };

  // ── Base: despesas lançadas + recorrências previstas ainda não lançadas ─────
  // Sem as previstas, o mês que vem parecia folgado e "sobrava" dinheiro que já
  // tinha dono (aluguel, luz, escola…).
  const passaCat  = (id: string) => !filterCat.length || filterCat.includes(id);
  const passaResp = (id?: string) => !filterResp.length || filterResp.includes(id ?? "");
  const fim6 = format(new Date(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) + 6, 0), "yyyy-MM-dd");

  const base = useMemo(() => {
    const ate = p.ate > fim6 ? p.ate : fim6;
    const skips = buildSkipSet(recurringSkips);
    const f = (e: Conta) => passaCat(e.category_id) && passaResp(e.responsible_id);
    return {
      todas:   ([...expenses, ...ocorrenciasPrevistas(expenses, recurring, skips, hoje, ate)] as Conta[]).filter(f),
      abertas: contasEmAberto(expenses, recurring, skips, hoje, somarDias(hoje, 7)).filter(f),
      entradas: ([...incomes, ...entradasPrevistas(incomes, recurringIncomes, skips, hoje, ate)] as Entrada[])
        .filter(i => passaResp(i.responsible_id)),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expenses, recurring, recurringIncomes, recurringSkips, incomes, hoje, p.ate, fim6, filterCat, filterResp]);

  const d = useMemo(() => {
    const doPeriodo = base.todas.filter(e => na(e.due_date, p));
    const antes     = anterior ? base.todas.filter(e => na(e.due_date, anterior)) : [];
    const saidas    = soma(doPeriodo), { recebido, aReceber, total: entradas } = resumoEntradas(base.entradas.filter(i => na(i.date, p)), hoje);
    const pago      = soma(doPeriodo.filter(e => e.paid));
    const abertasP  = doPeriodo.filter(e => !e.paid);
    const vencidasP = soma(abertasP.filter(e => e.due_date < hoje));
    const vencidas  = base.abertas.filter(e => e.due_date < hoje);
    const prox      = base.abertas.filter(e => e.due_date >= hoje);

    // Média só sobre os dias que já passaram: dividir dezembro por 31 no dia 5
    // fazia o ritmo de gasto parecer seis vezes menor.
    const ateMedia  = p.ate < hoje ? p.ate : hoje;
    const primeira  = base.todas.reduce((m, e) => e.due_date && e.due_date < m ? e.due_date : m, hoje);
    const deMedia   = p.de < primeira ? primeira : p.de;
    const diasMedia = deMedia <= ateMedia ? diasEntre(deMedia, ateMedia) + 1 : 0;
    const gastoAteHoje = soma(doPeriodo.filter(e => e.due_date <= ateMedia));

    const porCat = categories.map(c => {
      const v = soma(doPeriodo.filter(e => e.category_id === c.id));
      const a = soma(antes.filter(e => e.category_id === c.id));
      return { id: c.id, name: c.name, color: c.color, value: v, antes: a, dif: v - a };
    });
    const conhecidas = new Set(categories.map(c => c.id));
    const semCat = soma(doPeriodo.filter(e => !conhecidas.has(e.category_id)));
    if (semCat > 0) porCat.push({ id: "", name: "Sem categoria", color: "#94a3b8", value: semCat, antes: 0, dif: 0 });

    // Compras parceladas ainda em aberto (independe do período).
    const grupos = new Map<string, Conta[]>();
    for (const e of base.todas) if (e.installment_id) grupos.set(e.installment_id, [...(grupos.get(e.installment_id) ?? []), e]);
    const parceladas = [...grupos.entries()].map(([id, l]) => {
      const falta = l.filter(e => !e.paid);
      const total = l[0].installment_total ?? l.length;
      return { id, nome: l[0].description, falta: soma(falta), restam: falta.length, total, pagas: total - falta.length,
               fim: falta.reduce((m, e) => e.due_date > m ? e.due_date : m, "") };
    }).filter(g => g.restam > 0).sort((a, b) => b.falta - a.falta);

    return {
      doPeriodo, saidas, entradas, recebido, aReceber, pago, aberto: saidas - pago, vencidasP, saldo: entradas - saidas,
      saidasAntes: soma(antes), entradasAntes: anterior ? soma(base.entradas.filter(i => na(i.date, anterior))) : 0,
      vencidas, prox, media: diasMedia ? gastoAteHoje / diasMedia : 0, diasMedia,
      fixas: soma(doPeriodo.filter(e => e.recurring_id)),
      maior: [...doPeriodo].sort((a, b) => b.value - a.value),
      porCat: porCat.filter(c => c.value > 0).sort((a, b) => b.value - a.value),
      variacao: porCat.filter(c => anterior && c.id && Math.abs(c.dif) >= 1).sort((a, b) => Math.abs(b.dif) - Math.abs(a.dif)).slice(0, 6),
      porResp: [...responsibles.map(r => ({ name: r.name, value: soma(doPeriodo.filter(e => e.responsible_id === r.id)) })),
        { name: "Sem responsável", value: soma(doPeriodo.filter(e => !responsibles.some(r => r.id === e.responsible_id))) }]
        .filter(x => x.value > 0).sort((a, b) => b.value - a.value),
      parceladas, primeira,
    };
  }, [base, p, anterior, categories, responsibles, hoje]);

  const tendencia = useMemo(() => faixas(modo, anchor, p, d.primeira).map(f => ({
    name: f.rotulo, Entradas: soma(base.entradas.filter(i => na(i.date, f))), Saídas: soma(base.todas.filter(e => na(e.due_date, f))),
  })), [base, modo, anchor, p, d.primeira]);

  // Já comprometido nos próximos meses: parcelas, recorrentes e contas lançadas.
  const projecao = useMemo(() => Array.from({ length: 6 }, (_, i) => {
    const mes = format(new Date(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) + i, 1), "yyyy-MM");
    const l = base.todas.filter(e => e.due_date.startsWith(mes) && !e.paid);
    const parc = soma(l.filter(e => e.installment_id)), rec = soma(l.filter(e => !e.installment_id && e.recurring_id));
    return { name: rotuloMes(mes).replace("/20", "/"), value: soma(l), parc, rec };
  }), [base, hoje]);

  const mesOrc = modo === "month" ? p.de.slice(0, 7) : hoje.slice(0, 7);
  const orcamentos = useMemo(() => budgets.filter(b => b.month === mesOrc && b.limit_value > 0 && passaCat(b.category_id)).map(b => {
    const cat = categories.find(c => c.id === b.category_id);
    // O orçamento é da família: não encolhe com o filtro de responsável.
    const gasto = soma(expenses.filter(e => e.category_id === b.category_id && e.due_date?.startsWith(mesOrc)));
    return { ...b, nome: cat?.name ?? "—", cor: cat?.color ?? "#94a3b8", gasto, pct: gasto / b.limit_value * 100 };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }).sort((a, b) => b.pct - a.pct), [budgets, categories, expenses, mesOrc, filterCat]);

  // ── Atenção: só o que pede uma decisão, do mais urgente ao menos ─────────────
  const avisos: { tom: "bom" | "ruim" | "atencao"; texto: string }[] = [];
  if (d.vencidas.length) avisos.push({ tom: "ruim", texto: `${d.vencidas.length} conta(s) vencida(s), R$ ${moeda(soma(d.vencidas))}. A mais antiga é ${d.vencidas[0].description}, de ${br(d.vencidas[0].due_date)}.` });
  if (d.prox.length) avisos.push({ tom: "atencao", texto: `Separe R$ ${moeda(soma(d.prox))} para ${d.prox.length} conta(s) dos próximos 7 dias. A primeira: ${d.prox[0].description}, ${br(d.prox[0].due_date)}.` });
  if (d.entradas > 0 && d.saldo < 0) avisos.push({ tom: "ruim", texto: `As saídas passam das entradas em R$ ${moeda(-d.saldo)} neste período.` });
  for (const o of orcamentos.filter(x => x.pct >= 80).slice(0, 3)) avisos.push(o.pct > 100
    ? { tom: "ruim", texto: `${o.nome} passou R$ ${moeda(o.gasto - o.limit_value)} do orçamento.` }
    : { tom: "atencao", texto: `${o.nome} já usou ${o.pct.toFixed(0)}% do orçamento; restam R$ ${moeda(o.limit_value - o.gasto)}.` });
  const alta = d.variacao.find(v => v.dif > 0 && v.antes > 0 && v.dif / v.antes >= 0.2);
  if (alta) avisos.push({ tom: "atencao", texto: `${alta.name} subiu R$ ${moeda(alta.dif)}${alta.dif / alta.antes <= 3 ? ` (${(alta.dif / alta.antes * 100).toFixed(0)}%)` : ""} sobre o período anterior.` });
  if (d.entradas === 0 && d.saidas > 0) avisos.push({ tom: "atencao", texto: "Nenhuma entrada lançada no período: saldo e renda comprometida ficam sem base." });
  if (!avisos.length && d.saidas > 0) avisos.push({ tom: "bom", texto: "Nada vencido, nada vencendo em 7 dias e contas dentro das entradas." });

  // ── Cartões ──────────────────────────────────────────────────────────────────
  const delta = (v: number | null, bomSeCai = false) => {
    if (v === null) return null;
    const neutro = Math.abs(v) < 0.5, bom = bomSeCai ? v < 0 : v > 0;
    const Icone = neutro ? Minus : v > 0 ? ArrowUpRight : ArrowDownRight;
    return (
      <span className={cn("flex items-center gap-1 font-bold", neutro ? "text-slate-500" : bom ? "text-emerald-700" : "text-red-600")}>
        <Icone size={12} className="shrink-0" />{v > 300 ? "bem acima do anterior" : `${v > 0 ? "+" : ""}${v.toFixed(0)}% sobre o anterior`}
      </span>
    );
  };
  const comp = d.entradas > 0 ? d.saidas / d.entradas * 100 : null;
  const totalParcelas = soma(d.parceladas.map(x => ({ value: x.falta })));
  const R = (v: number) => `${v < 0 ? "−" : ""}R$ ${moeda(Math.abs(v))}`;
  const cartao: Record<CartaoId, { v: string; cor?: string; sub?: React.ReactNode }> = {
    entradas:     { v: R(d.recebido), cor: "text-teal-700", sub: d.aReceber > 0 ? `recebido; + ${R(d.aReceber)} a receber` : delta(pct(d.entradas, d.entradasAntes)) },
    saidas:       { v: R(d.saidas), sub: delta(pct(d.saidas, d.saidasAntes), true) },
    saldo:        { v: R(d.recebido - d.pago), cor: d.recebido >= d.pago ? "text-emerald-700" : "text-red-600",
                    sub: `recebido − pago; previsto ${R(d.saldo)}` },
    areceber:     { v: R(d.aReceber), cor: "text-violet-700", sub: d.aReceber > 0 ? "entra no saldo na data marcada" : "nada programado no período" },
    comprometida: { v: comp === null ? "—" : `${comp.toFixed(0)}%`, cor: comp === null ? "text-slate-400" : comp > 90 ? "text-red-600" : comp > 70 ? "text-amber-600" : "text-emerald-700",
                    sub: comp === null ? "sem entradas no período" : comp > 90 ? "acima do seguro" : comp > 70 ? "perto do limite" : "nível saudável" },
    vencidas:     { v: R(soma(d.vencidas)), cor: d.vencidas.length ? "text-red-600" : "text-emerald-700", sub: d.vencidas.length ? `${d.vencidas.length} em atraso, hoje` : "nenhuma em atraso" },
    proximos7:    { v: R(soma(d.prox)), cor: d.prox.length ? "text-amber-600" : undefined, sub: `${d.prox.length} conta(s) até ${br(somarDias(hoje, 7))}` },
    abertas:      { v: R(d.aberto), sub: `${d.doPeriodo.filter(e => !e.paid).length} conta(s) não pagas` },
    pago:         { v: R(d.pago), cor: "text-emerald-700", sub: d.saidas > 0 ? `${(d.pago / d.saidas * 100).toFixed(0)}% das saídas` : undefined },
    mediaDia:     { v: R(d.media), sub: d.diasMedia ? `em ${d.diasMedia} dia(s) corridos` : "período ainda não começou" },
    maior:        { v: R(d.maior[0]?.value ?? 0), sub: d.maior[0]?.description },
    fixas:        { v: R(d.fixas), sub: d.saidas > 0 ? `${(d.fixas / d.saidas * 100).toFixed(0)}% das saídas são recorrentes` : undefined },
    parcelado:    { v: R(totalParcelas), sub: `${d.parceladas.length} compra(s) em aberto` },
  };

  // ── Seções ───────────────────────────────────────────────────────────────────
  const vazio = (t: string) => <p className="text-center text-slate-400 text-sm py-6">{t}</p>;
  const barras = (dados: { name: string; value: number; color?: string }[], largura = 104) => (
    <div style={{ height: Math.max(80, dados.length * 38) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={dados} layout="vertical" margin={{ top: 0, right: 92, left: 0, bottom: 0 }}>
          <XAxis type="number" hide />
          <YAxis dataKey="name" type="category" fontSize={12} fontWeight={600} axisLine={false} tickLine={false} width={largura} />
          <Tooltip cursor={{ fill: "#f1f5f9" }} formatter={(v: number) => [`R$ ${moeda(v)}`, "Total"]} />
          <Bar isAnimationActive={false} dataKey="value" radius={[0, 4, 4, 0]} barSize={16} fill={COR_UNICA}>
            {dados.map((x, i) => <Cell key={i} fill={x.color ?? COR_UNICA} />)}
            <LabelList dataKey="value" position="right" fontSize={11} fontWeight={700} fill="#334155" formatter={(v: number) => `R$ ${moeda(v)}`} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );

  const secao: Record<SecaoId, () => React.ReactNode> = {
    diagnostico: () => !!avisos.length && (
      <Secao id="diagnostico">
        <ul className="space-y-2.5">
          {avisos.map((a, i) => (
            <li key={i} className="flex items-start gap-2.5 text-[13px] font-medium text-slate-700 leading-snug">
              {a.tom === "bom" ? <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                : <AlertCircle size={16} className={cn("shrink-0 mt-0.5", a.tom === "ruim" ? "text-red-600" : "text-amber-500")} />}
              {a.texto}
            </li>
          ))}
        </ul>
      </Secao>
    ),
    fluxo: () => {
      const partes = [
        { r: "Pago",     v: d.pago,                 c: "bg-emerald-500", t: "text-emerald-700" },
        { r: "Vencido",  v: d.vencidasP,            c: "bg-red-500",     t: "text-red-600" },
        { r: "A vencer", v: d.aberto - d.vencidasP, c: "bg-amber-400",   t: "text-amber-600" },
      ];
      return (
        <Secao id="fluxo" nota={d.entradas > 0
          ? `${d.aReceber > 0 ? "Recebendo e pagando" : "Pagando"} tudo, ${d.saldo >= 0 ? "sobram" : "faltam"} R$ ${moeda(Math.abs(d.saldo))}.` : `Total de saídas: R$ ${moeda(d.saidas)}.`}>
          <div className="flex gap-0.5 h-2.5 rounded-full overflow-hidden bg-slate-100 mb-3">
            {d.saidas > 0 && partes.filter(x => x.v > 0).map(x => <div key={x.r} className={x.c} style={{ width: `${x.v / d.saidas * 100}%` }} />)}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {partes.map(x => (
              <div key={x.r} className="min-w-0">
                <p className="text-[11px] font-bold text-slate-500 flex items-center gap-1.5"><span className={cn("w-2 h-2 rounded-full", x.c)} />{x.r}</p>
                <p className={cn("text-sm min-[400px]:text-base font-black tracking-tight", x.t)}>R$ {moeda(x.v)}</p>
              </div>
            ))}
          </div>
        </Secao>
      );
    },
    tendencia: () => (
      <Secao id="tendencia" nota="Inclui o que está previsto para entrar e sair até o fim de cada período.">
        <div style={{ height: tendencia.length * 46 + 34 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={tendencia} layout="vertical" barGap={2} margin={{ top: 0, right: 74, left: 0, bottom: 0 }}>
              <XAxis type="number" hide />
              <YAxis dataKey="name" type="category" fontSize={11} fontWeight={600} axisLine={false} tickLine={false} width={52} />
              <Tooltip cursor={{ fill: "#f1f5f9" }} formatter={(v: number) => `R$ ${moeda(v)}`} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} formatter={v => <span className="text-slate-600">{v}</span>} />
              {([["Entradas", COR_ENTRADA], ["Saídas", COR_SAIDA]] as const).map(([k, cor]) => (
                <Bar isAnimationActive={false} key={k} dataKey={k} fill={cor} radius={[0, 4, 4, 0]} barSize={13}>
                  <LabelList dataKey={k} position="right" fontSize={10} fontWeight={700} fill="#334155" formatter={(v: number) => v > 0 ? moeda(v) : ""} />
                </Bar>
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Secao>
    ),
    categorias: () => (
      <Secao id="categorias" nota={d.porCat[0] && `${d.porCat[0].name} responde por ${(d.porCat[0].value / d.saidas * 100).toFixed(0)}% das saídas.`}>
        {d.porCat.length ? barras(d.porCat) : vazio("Nenhuma despesa no período.")}
      </Secao>
    ),
    variacao: () => anterior && (
      <Secao id="variacao" nota="Por categoria, em relação ao período anterior.">
        {d.variacao.length ? (
          <ul className="divide-y divide-slate-100">
            {d.variacao.map(v => (
              <li key={v.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: v.color }} />
                <span className="flex-1 min-w-0">
                  <span className="block font-bold text-slate-800 truncate">{v.name}</span>
                  <span className="block text-xs text-slate-500">R$ {moeda(v.antes)} → R$ {moeda(v.value)}</span>
                </span>
                <span className={cn("font-black flex items-center gap-1 whitespace-nowrap", v.dif > 0 ? "text-red-600" : "text-emerald-700")}>
                  {v.dif > 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />} R$ {moeda(Math.abs(v.dif))}
                </span>
              </li>
            ))}
          </ul>
        ) : vazio("Sem mudanças relevantes.")}
      </Secao>
    ),
    orcamentos: () => (
      <Secao id="orcamentos" nota={rotuloMes(mesOrc)}>
        {orcamentos.length ? (
          <div className="space-y-3">
            {orcamentos.map(b => {
              const cheio = b.pct > 100, perto = !cheio && b.pct >= 80;
              return (
                <div key={b.id}>
                  <div className="flex items-baseline justify-between gap-2 mb-1 text-xs">
                    <span className="font-bold text-slate-700 flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: b.cor }} />
                      <span className="truncate">{b.nome}</span>
                      {cheio && <span className="text-[10px] font-black text-red-700 bg-red-100 px-1.5 py-0.5 rounded-full">Estourado</span>}
                    </span>
                    <span className={cn("font-bold whitespace-nowrap", cheio ? "text-red-600" : perto ? "text-amber-600" : "text-slate-500")}>
                      R$ {moeda(b.gasto)} de {moeda(b.limit_value)}
                    </span>
                  </div>
                  <div className="bg-slate-100 rounded-full h-2">
                    <div className={cn("h-2 rounded-full", cheio ? "bg-red-500" : perto ? "bg-amber-400" : "bg-emerald-500")} style={{ width: `${Math.min(b.pct, 100)}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        ) : vazio("Defina limites por categoria em Configurações.")}
      </Secao>
    ),
    projecao: () => (
      <Secao id="projecao" nota="O que já está comprometido: parcelas, recorrentes e contas lançadas.">
        {projecao.some(x => x.value > 0) ? barras(projecao, 56) : vazio("Nada comprometido nos próximos meses.")}
      </Secao>
    ),
    parcelamentos: () => (
      <Secao id="parcelamentos" nota={d.parceladas.length ? `Faltam R$ ${moeda(totalParcelas)} no total.` : undefined}>
        {d.parceladas.length ? (
          <ul className="space-y-3">
            {d.parceladas.slice(0, 8).map(g => (
              <li key={g.id}>
                <div className="flex justify-between gap-3 text-sm">
                  <span className="font-bold text-slate-800 truncate">{g.nome}</span>
                  <span className="font-black whitespace-nowrap">R$ {moeda(g.falta)}</span>
                </div>
                <div className="bg-slate-100 rounded-full h-1.5 my-1">
                  <div className="h-1.5 rounded-full bg-indigo-500" style={{ width: `${g.pagas / g.total * 100}%` }} />
                </div>
                <p className="text-xs text-slate-500">{g.pagas} de {g.total} pagas · termina em {rotuloMes(g.fim.slice(0, 7))}</p>
              </li>
            ))}
            {d.parceladas.length > 8 && <li className="text-xs font-bold text-slate-500">e mais {d.parceladas.length - 8} compra(s)</li>}
          </ul>
        ) : vazio("Nenhuma compra parcelada em aberto.")}
      </Secao>
    ),
    maiores: () => (
      <Secao id="maiores">
        {d.maior.length ? (
          <ol className="divide-y divide-slate-100">
            {d.maior.slice(0, 7).map(e => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0"><span className="block font-bold text-slate-800 truncate">{e.description}</span>
                  <span className="block text-xs text-slate-500">{br(e.due_date)} · {categories.find(c => c.id === e.category_id)?.name ?? "Sem categoria"}</span></span>
                <span className="font-black whitespace-nowrap">R$ {moeda(e.value)}</span>
              </li>
            ))}
          </ol>
        ) : vazio("Nenhuma despesa no período.")}
      </Secao>
    ),
    responsaveis: () => <Secao id="responsaveis">{d.porResp.length ? barras(d.porResp) : vazio("Nenhuma despesa no período.")}</Secao>,
  };

  const atalhos: [string, string, string][] = [
    ["7 dias", somarDias(hoje, -6), hoje], ["30 dias", somarDias(hoje, -29), hoje], ["90 dias", somarDias(hoje, -89), hoje],
    ["Próximos 30", hoje, somarDias(hoje, 29)], ["Ano até hoje", `${hoje.slice(0, 4)}-01-01`, hoje],
  ];

  return (
    <motion.div key="overview" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="space-y-4 pb-10">
      <BotoesRapidos onRapido={onRapido} onManual={() => setShowModal(true)} />
      <div className="grid grid-cols-5 gap-1 bg-slate-100 p-1 rounded-2xl">
        {MODOS.map(([m, nome]) => (
          <button key={m} aria-pressed={modo === m} onClick={() => { setPainel({ ...painel, modo: m }); setAnchor(new Date()); }}
            className={cn("py-2.5 rounded-xl text-xs font-bold transition-all", modo === m ? "bg-white text-emerald-700 shadow-sm" : "text-slate-500")}>
            {nome}
          </button>
        ))}
      </div>

      {modo === "custom" && (
        <div className="card p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0"><label className="label" htmlFor="p-de">De</label>
              <input id="p-de" type="date" className="input" value={painel.de} onChange={e => e.target.value && setPainel({ ...painel, de: e.target.value })} /></div>
            <div className="min-w-0"><label className="label" htmlFor="p-ate">Até</label>
              <input id="p-ate" type="date" className="input" value={painel.ate} onChange={e => e.target.value && setPainel({ ...painel, ate: e.target.value })} /></div>
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {atalhos.map(([nome, de, ate]) => (
              <button key={nome} onClick={() => setPainel({ ...painel, de, ate })}
                className={cn("shrink-0 px-3 py-1.5 rounded-full text-xs font-bold border",
                  painel.de === de && painel.ate === ate ? "bg-emerald-600 text-white border-emerald-600" : "bg-white text-slate-600 border-slate-200")}>{nome}</button>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-1">
        {modo !== "all" && <button onClick={() => mover(-1)} aria-label="Período anterior" className="p-2 -ml-2 rounded-xl hover:bg-slate-100"><ChevronLeft size={18} /></button>}
        <span className={cn("font-black first-letter:uppercase", modo === "custom" ? "text-xs" : "text-sm")}>{p.rotulo}</span>
        {modo !== "all" && <button onClick={() => mover(1)} aria-label="Próximo período" className="p-2 rounded-xl hover:bg-slate-100"><ChevronRight size={18} /></button>}
        <span className="flex-1" />
        <button onClick={() => setPersonalizar(true)} className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700">
          <SlidersHorizontal size={14} /> Personalizar
        </button>
      </div>

      <FilterBar categories={categories} responsibles={responsibles} category={filterCat} onCategory={setFilterCat}
        responsible={filterResp} onResponsible={setFilterResp} />
      {filterCat.length > 0 && <p className="text-xs text-slate-500 px-1">Entradas não têm categoria: saldo e renda comprometida comparam só as categorias escolhidas com toda a entrada.</p>}

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {painel.cartoes.filter(c => c.on).map(({ id }) => {
          const c = cartao[id];
          return (
            <div key={id} className="card p-4 min-w-0">
              <p className="text-xs font-bold text-slate-500">{CARTOES[id]}</p>
              <p className={cn("text-lg min-[400px]:text-xl font-black tracking-tight mt-0.5", c.cor ?? "text-slate-900")}>{c.v}</p>
              <div className="text-[11px] text-slate-500 mt-1 leading-tight break-words">{c.sub}</div>
            </div>
          );
        })}
      </div>

      {painel.secoes.filter(s => s.on).map(({ id }) => <React.Fragment key={id}>{secao[id]()}</React.Fragment>)}

      <ExpenseModal open={showModal} editing={null} onClose={() => setShowModal(false)} />
      {personalizar && <PersonalizarPainel painel={painel} onMudar={setPainel} onClose={() => setPersonalizar(false)} hoje={hoje} />}
    </motion.div>
  );
}
