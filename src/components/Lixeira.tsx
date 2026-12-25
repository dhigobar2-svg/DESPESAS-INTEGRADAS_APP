import React, { useCallback, useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { apiFetch, useData } from "../context/DataContext";
import { nomeItem, TIPOS, type ItemLixeira } from "../lib/lixeira";
import Folha from "./Folha";

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", " às");
const dia = (v: unknown) => typeof v === "string" ? v.split("-").reverse().join("/") : "";

/** Tudo o que foi excluído nos últimos 30 dias, por qualquer aparelho da família. */
export default function Lixeira() {
  const [aberta, setAberta] = useState(false);
  return (
    <section className="card p-6">
      <h3 className="section-title"><Trash2 size={16} /> Lixeira</h3>
      <p className="text-sm text-slate-600 mb-4">Tudo o que alguém da família exclui fica aqui por 30 dias e pode voltar.</p>
      <button onClick={() => setAberta(true)} className="btn-secondary w-full min-h-11">Abrir a lixeira</button>
      {aberta && <FolhaLixeira onFechar={() => setAberta(false)} />}
    </section>
  );
}

function FolhaLixeira({ onFechar }: { onFechar: () => void }) {
  const { restaurarDaLixeira, reais, addToast } = useData();
  const [itens, setItens] = useState<ItemLixeira[] | null>(null);
  const [dias, setDias] = useState(30);
  const [falhou, setFalhou] = useState(false);
  const [ocupado, setOcupado] = useState("");
  const carregar = useCallback(async () => {
    setFalhou(false);
    try {
      const res = await apiFetch("/api/lixeira");
      const b = await res.json();
      if (!res.ok || !Array.isArray(b.itens)) throw new Error();
      setItens(b.itens); setDias(b.dias);
    } catch { setFalhou(true); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const restaurar = async (i: ItemLixeira) => {
    setOcupado(`${i.tabela}:${i.id}`);
    if (await restaurarDaLixeira(i.tabela, i.id)) addToast("success", `"${nomeItem(i.tabela, i.dados)}" voltou para o app.`);
    await carregar();
    setOcupado("");
  };
  const detalhe = (i: ItemLixeira) => [TIPOS[i.tabela] ?? "Item",
    typeof i.dados.value === "number" ? reais(i.dados.value) : "",
    i.dados.due_date ? `vencimento ${dia(i.dados.due_date)}` : i.dados.date ? dia(i.dados.date) : ""].filter(Boolean).join(" · ");
  const resta = (i: ItemLixeira) => Math.max(0, Math.ceil((Date.parse(i.excluido_em) + dias * 86_400_000 - Date.now()) / 86_400_000));
  const ativos = itens?.filter(i => !i.restaurado_em) ?? [], voltaram = itens?.filter(i => i.restaurado_em) ?? [];

  return (
    <Folha titulo="Lixeira" onFechar={onFechar}>
      {falhou ? (
        <div role="alert" className="text-center py-6 space-y-3">
          <p className="text-sm text-slate-700">A lixeira fica no servidor e não conseguimos abrir agora. Nada foi perdido.</p>
          <button onClick={carregar} className="btn-secondary min-h-11 px-6">Tentar de novo</button>
        </div>
      ) : !itens ? <p role="status" className="text-sm text-slate-600 text-center py-8">Abrindo a lixeira</p>
        : <>
          {!ativos.length && <p className="text-sm text-slate-600 text-center py-6">A lixeira está vazia.</p>}
          <ul className="space-y-2">
            {ativos.map(i => (
              <li key={`${i.tabela}:${i.id}`} className="rounded-2xl border border-slate-200 p-3 space-y-2">
                <div>
                  <p className="text-sm font-bold break-words">{nomeItem(i.tabela, i.dados)}</p>
                  <p className="text-xs text-slate-600">{detalhe(i)}</p>
                  <p className="text-xs text-slate-600">Excluído em {quando(i.excluido_em)}{i.excluido_por ? ` por ${i.excluido_por}` : ""}. Sai daqui em {resta(i)} {resta(i) === 1 ? "dia" : "dias"}.</p>
                </div>
                <button onClick={() => restaurar(i)} disabled={!!ocupado} aria-label={`Restaurar ${nomeItem(i.tabela, i.dados)}`}
                  className="btn-secondary w-full min-h-11 flex items-center justify-center gap-2 disabled:opacity-40">
                  <RotateCcw size={14} /> {ocupado === `${i.tabela}:${i.id}` ? "Restaurando" : "Restaurar"}
                </button>
              </li>
            ))}
          </ul>
          {voltaram.length > 0 && (
            <div>
              <p className="text-xs font-black text-slate-600 mb-1">Já restaurados</p>
              <ul className="text-xs text-slate-600 space-y-1">
                {voltaram.map(i => <li key={`${i.tabela}:${i.id}`} className="break-words"><strong>{nomeItem(i.tabela, i.dados)}</strong>: voltou em {quando(i.restaurado_em!)}{i.restaurado_por ? ` por ${i.restaurado_por}` : ""}.</li>)}
              </ul>
            </div>
          )}
        </>}
    </Folha>
  );
}
