import React, { useState } from "react";
import { motion } from "motion/react";
import { Camera, Check, X } from "lucide-react";
import { useJanela } from "../lib/janela";
import { useData } from "../context/DataContext";

export interface DadosCadastro { nome: string; cor: string; foto?: string }

/** Cadastro simples (nome + cor, ou nome + foto), igual para todas as listas. */
export default function CadastroModal({ titulo, comFoto, onSalvar, onClose }: {
  titulo: string; comFoto?: boolean;
  /** Devolve false quando não salvou (nome repetido): o formulário continua aberto. */
  onSalvar: (d: DadosCadastro) => boolean; onClose: () => void;
}) {
  const { readPhoto } = useData();
  const [nome, setNome] = useState("");
  const [cor,  setCor]  = useState("#10b981");
  const [foto, setFoto] = useState<string>();
  const caixa = useJanela<HTMLFormElement>(true, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label={titulo}>
      <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={onClose} />
      <motion.form ref={caixa} tabIndex={-1} initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        onSubmit={e => { e.preventDefault(); if (nome.trim() && onSalvar({ nome: nome.trim(), cor, foto })) onClose(); }}
        className="relative w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl p-5 space-y-4"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1.25rem)" }}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-black tracking-tight">{titulo}</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="w-11 h-11 -mr-2 shrink-0 flex items-center justify-center text-slate-600"><X size={20} /></button>
        </div>
        <div className="flex gap-3 items-end">
          <div className="flex-1 min-w-0">
            <label className="label" htmlFor="cad-nome">Nome</label>
            <input id="cad-nome" className="input" required autoFocus value={nome} onChange={e => setNome(e.target.value)} />
          </div>
          {comFoto ? (
            <label className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer overflow-hidden shrink-0">
              {foto ? <img src={foto} alt="Foto escolhida" className="w-full h-full object-cover" /> : <Camera size={20} />}
              <input type="file" accept="image/*" className="sr-only" aria-label="Foto do responsável"
                onChange={async e => { const a = e.target.files?.[0]; if (a) setFoto(await readPhoto(a)); }} />
            </label>
          ) : (
            <input type="color" aria-label="Cor" value={cor} onChange={e => setCor(e.target.value)}
              className="w-12 h-12 p-1 bg-slate-50 border border-slate-200 rounded-2xl cursor-pointer shrink-0" />
          )}
        </div>
        <button type="submit" disabled={!nome.trim()} className="btn-primary w-full py-4 flex items-center justify-center gap-2 disabled:opacity-40">
          <Check size={18} /> Salvar
        </button>
      </motion.form>
    </div>
  );
}
