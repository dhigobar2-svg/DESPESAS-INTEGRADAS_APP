import React, { useState } from "react";
import { useData } from "../context/DataContext";
import { NA_LIXEIRA, USOS, usosDe } from "../lib/lixeira";
import ConfirmModal from "./ConfirmModal";
import Folha from "./Folha";

export interface Cadastro { tabela: string; id: string; nome: string }

/** Categoria, responsável ou tipo. Em uso, só sai depois de escolher quem recebe os lançamentos. */
export default function ExcluirCadastro({ alvo, onFechar }: { alvo: Cadastro; onFechar: () => void }) {
  const d = useData();
  const [destino, setDestino] = useState("");
  const [ocupado, setOcupado] = useState(false);
  // Congelado ao abrir: a lista some do estado assim que a exclusão termina.
  const [usos] = useState(() => usosDe(alvo.tabela, alvo.id, d));
  const { oQue } = USOS[alvo.tabela];
  const depois = () => {
    if (alvo.tabela === "responsibles" && d.deviceUser === alvo.nome) {
      d.setDeviceUser("");
      d.addToast("info", "Era quem usa este aparelho. Escolha de novo em Quem usa este aparelho.");
    }
  };

  if (!usos.length) return (
    <ConfirmModal open title={`Excluir "${alvo.nome}"?`} message={`Nenhum lançamento usa este cadastro (${oQue}). ${NA_LIXEIRA}`}
      onConfirm={() => { d.deleteItem(alvo.tabela, alvo.id); depois(); onFechar(); }} onCancel={onFechar} />
  );

  const outros = ({ categories: d.categories, responsibles: d.responsibles, income_types: d.incomeTypes } as Record<string, { id: string; name: string }[]>)[alvo.tabela]
    .filter(x => x.id !== alvo.id);
  const nomeDestino = outros.find(x => x.id === destino)?.name;
  const lista = usos.length > 1 ? `${usos.slice(0, -1).join(", ")} e ${usos[usos.length - 1]}` : usos[0];
  return (
    <Folha titulo={`"${alvo.nome}" está em uso`} onFechar={onFechar} travada={ocupado} rodape={<>
      <button onClick={onFechar} disabled={ocupado} className="btn-secondary flex-1 min-h-11">Cancelar</button>
      <button disabled={!destino || ocupado} className="flex-1 min-h-11 rounded-2xl bg-red-600 text-white font-bold text-xs uppercase tracking-widest disabled:opacity-40"
        onClick={async () => { setOcupado(true); const ok = await d.excluirTransferindo(alvo.tabela, alvo.id, destino); setOcupado(false); if (ok) { depois(); onFechar(); } }}>
        {ocupado ? "Transferindo" : "Transferir e excluir"}
      </button>
    </>}>
      <p className="text-sm text-slate-700">Este cadastro ({oQue}) aparece em <strong>{lista}</strong>. Para excluir, escolha quem recebe esses lançamentos. Assim nenhum fica solto.</p>
      {outros.length ? (
        <div>
          <label className="label" htmlFor="destino">Transferir tudo para</label>
          <select id="destino" value={destino} onChange={e => setDestino(e.target.value)} className="input">
            <option value="">Escolha</option>
            {outros.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>
      ) : <p className="text-sm font-bold text-amber-700">Não há outro cadastro para receber. Crie um antes de excluir.</p>}
      {nomeDestino && (
        <p className="text-xs text-slate-700 rounded-xl bg-amber-50 border border-amber-200 p-3">
          Os lançamentos de "{alvo.nome}" passam para "{nomeDestino}", e "{alvo.nome}" vai para a lixeira.
          {alvo.tabela === "categories" && d.budgets.some(b => b.category_id === alvo.id) && ` Se "${nomeDestino}" já tem orçamento no mesmo mês, vale o de "${nomeDestino}".`}
          {" "}Restaurar pela lixeira em até 30 dias desfaz a transferência.
        </p>
      )}
    </Folha>
  );
}
