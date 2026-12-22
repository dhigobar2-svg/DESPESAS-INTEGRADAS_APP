import React, { useEffect, useState } from "react";
import { Bell, BellOff, Loader2, Send } from "lucide-react";
import { apiFetch, useData } from "../context/DataContext";
import { ativarAvisos, desativarAvisos, estaInscrito, lerPref, situacao, testarAvisos } from "../lib/pushCliente";

const MOTIVO: Record<string, string> = {
  "instalar-ios": "No iPhone, os avisos só funcionam com o app instalado: no Safari, toque em Compartilhar → “Adicionar à Tela de Início” e abra por lá.",
  "sem-suporte": "Este navegador não oferece notificações. No Android use o Chrome; no iPhone, instale o app pelo Safari.",
  "bloqueado": "As notificações deste app estão bloqueadas no aparelho. Libere nas configurações do navegador (ou do app) e volte aqui.",
};

/** Notificações com o app fechado: liga, escolhe o que avisar e testa. */
export default function NotificacoesConfig() {
  const { deviceUser, addToast } = useData();
  const [ativo,   setAtivo]   = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [pref,    setPref]    = useState(lerPref);
  const sit = situacao();

  useEffect(() => { estaInscrito().then(setAtivo).catch(() => {}); }, []);

  const fazer = async (f: () => Promise<void>, ok: string, depois?: () => void) => {
    setOcupado(true);
    try { await f(); depois?.(); addToast("success", ok); }
    catch (e) { addToast("error", (e as Error).message || "Não consegui concluir."); }
    setOcupado(false);
  };
  const mudar = (nova: typeof pref) => {
    setPref(nova);
    if (ativo) fazer(() => ativarAvisos(nova, deviceUser, apiFetch), "Preferência salva.");
  };

  return (
    <section className="card p-6">
      <h3 className="section-title"><Bell size={16} /> Notificações</h3>
      <p className="text-sm text-slate-500 mb-4">
        Todo dia às 8h, mesmo com o app fechado, um aviso com o nome, o valor e o
        prazo de cada conta vencida ou perto de vencer. O aviso aparece também na
        tela bloqueada.
      </p>
      {sit !== "ok" ? (
        <p className="text-sm font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl p-3">{MOTIVO[sit]}</p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="label" htmlFor="aviso-dias">Antecedência</label>
              <select id="aviso-dias" className="input" value={pref.dias} disabled={ocupado}
                onChange={e => mudar({ ...pref, dias: Number(e.target.value) })}>
                {[0, 1, 2, 3, 5, 7, 15].map(d => (
                  <option key={d} value={d}>{d === 0 ? "Só no dia" : d === 1 ? "1 dia antes" : `${d} dias antes`}</option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label className="label" htmlFor="aviso-escopo">Quais contas</label>
              <select id="aviso-escopo" className="input" value={pref.escopo} disabled={ocupado}
                onChange={e => mudar({ ...pref, escopo: e.target.value as "todas" | "minhas" })}>
                <option value="todas">Todas da família</option>
                <option value="minhas" disabled={!deviceUser}>
                  {deviceUser ? `Só de ${deviceUser}` : "Só as minhas (escolha quem usa, abaixo)"}
                </option>
              </select>
            </div>
          </div>
          {ativo ? (
            <div className="flex gap-2">
              <button disabled={ocupado} className="btn-primary flex-1 flex items-center justify-center gap-1.5 disabled:opacity-50"
                onClick={() => fazer(() => testarAvisos(apiFetch), "Aviso enviado — deve chegar em instantes.")}>
                {ocupado ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Enviar teste
              </button>
              <button disabled={ocupado} className="btn-secondary flex items-center justify-center gap-1.5 disabled:opacity-50"
                onClick={() => fazer(() => desativarAvisos(apiFetch), "Notificações desativadas.", () => setAtivo(false))}>
                <BellOff size={14} /> Desativar
              </button>
            </div>
          ) : (
            <button disabled={ocupado} className="btn-primary w-full flex items-center justify-center gap-1.5 disabled:opacity-50"
              onClick={() => fazer(() => ativarAvisos(pref, deviceUser, apiFetch), "Notificações ativadas!", () => setAtivo(true))}>
              {ocupado ? <Loader2 size={14} className="animate-spin" /> : <Bell size={14} />} Ativar neste aparelho
            </button>
          )}
        </div>
      )}
    </section>
  );
}
