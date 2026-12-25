import React, { useState, useEffect, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Trash2, NotebookPen, Search, ChevronLeft } from "lucide-react";
import { useData } from "../context/DataContext";
import { generateId } from "../lib/utils";
import { NA_LIXEIRA } from "../lib/lixeira";
import { Note } from "../types";
import LancamentoRapido, { BotoesRapidos, type EntradaRapida } from "./LancamentoRapido";

// Always shows full dd/MM/yyyy; adds time for today
function formatDate(iso: string): string {
  const d = new Date(iso);
  const dateStr = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
  const timeStr = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString()
    ? `Hoje às ${timeStr} · ${dateStr}`
    : dateStr;
}

// Auto-resize a textarea to fit its content
function autoResize(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

export default function Notes() {
  const { notes, saveNote, deleteItem } = useData();
  const [editing,   setEditing]   = useState<Note | null>(null);
  const [isNew,     setIsNew]     = useState(false);
  const [search,    setSearch]    = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  // Whether the open editor pushed a history entry that still needs consuming.
  const editorHistoryRef = useRef(false);

  useEffect(() => { window.scrollTo(0, 0); }, []);

  // Re-size textarea whenever an existing note is opened (pre-filled content)
  useEffect(() => {
    if (editing && taRef.current) {
      // Defer to next frame so the DOM has rendered the content
      requestAnimationFrame(() => autoResize(taRef.current));
    }
  }, [editing?.id]);

  const filtered = notes
    .filter(n =>
      n.title.toLowerCase().includes(search.toLowerCase()) ||
      n.content.toLowerCase().includes(search.toLowerCase()),
    )
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  const [rapido, setRapido] = useState<EntradaRapida | null>(null);
  const openNew = (content = "") => {
    setEditing({ id: generateId(), title: "", content, updated_at: new Date().toISOString() });
    setIsNew(true);
  };

  const openEdit = (note: Note) => {
    setEditing({ ...note });
    setIsNew(false);
  };

  const closeEditor = () => {
    setEditing(null);
    setIsNew(false);
    // Closing via a UI button must consume the history entry pushed when the
    // editor opened, or the next back press would pop a stale entry.
    if (editorHistoryRef.current) {
      editorHistoryRef.current = false;
      try { history.back(); } catch { /* ignore */ }
    }
  };

  const saveEditing = useCallback(() => {
    if (!editing) return;
    const trimmedTitle   = editing.title.trim();
    const trimmedContent = editing.content.trim();
    if (!trimmedTitle && !trimmedContent) { closeEditor(); return; }
    saveNote({
      ...editing,
      title:      trimmedTitle || "Sem título",
      content:    trimmedContent,
      updated_at: new Date().toISOString(),
    });
    closeEditor();
  }, [editing, saveNote]);

  // System/browser back button: close the editor (keeping the note) instead of
  // leaving the app. The editor gets its own history entry while it's open.
  const saveEditingRef = useRef(saveEditing);
  saveEditingRef.current = saveEditing;
  const editorOpen = !!editing;
  useEffect(() => {
    if (!editorOpen) return;
    if (!editorHistoryRef.current) {
      editorHistoryRef.current = true;
      try { history.pushState({ ...(history.state ?? {}), noteEditor: true }, ""); } catch { /* ignore */ }
    }
    const onPop = () => {
      editorHistoryRef.current = false;
      saveEditingRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [editorOpen]);

  const deleteNote = (id: string) => {
    deleteItem("notes", id);
    setConfirmId(null);
    if (editing?.id === id) closeEditor();
  };

  return (
    <motion.div
      key="notes"
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
      className="pb-24"
    >
      <div className="mb-5"><BotoesRapidos onRapido={setRapido} onManual={() => openNew()} /></div>
      {rapido && <LancamentoRapido entrada={rapido} destino="nota" onTexto={t => { if (t) openNew(t); }} onClose={() => setRapido(null)} />}

      {/* Contagem — o título da tela vive no cabeçalho verde do App */}
      <div className="flex items-center justify-end mb-5">
        <span className="text-[11px] font-bold text-slate-600 uppercase tracking-widest">
          {notes.length} nota{notes.length !== 1 ? "s" : ""}
        </span>
      </div>

      {/* Search */}
      {notes.length > 0 && (
        <div className="relative mb-5">
          <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-600" />
          <input
            type="text"
            placeholder="Buscar notas…" aria-label="Buscar notas"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-200 rounded-2xl text-sm text-slate-800 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400/50 focus:border-amber-400 transition-all"
          />
        </div>
      )}

      {/* Notes list */}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-20 h-20 rounded-3xl bg-amber-100 flex items-center justify-center mb-4">
            <NotebookPen size={36} className="text-amber-500" />
          </div>
          <p className="text-slate-600 font-bold text-base mb-1">
            {notes.length === 0 ? "Nenhuma nota ainda" : "Nenhuma nota encontrada"}
          </p>
          <p className="text-slate-600 text-sm">
            {notes.length === 0 ? "Use Falar, Foto ou Digitar para criar a primeira" : "Tente outro termo de busca"}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <AnimatePresence initial={false}>
            {filtered.map(note => (
              <motion.div
                key={note.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.15 }}
              >
                <div
                  onClick={() => openEdit(note)}
                  className="relative bg-amber-50 border border-amber-200/70 rounded-2xl px-5 py-4 cursor-pointer hover:shadow-md hover:border-amber-300 transition-all active:scale-[0.99]"
                >
                  {/* Decorative lined paper effect */}
                  <div className="absolute inset-x-0 top-0 bottom-0 rounded-2xl pointer-events-none overflow-hidden opacity-20" aria-hidden>
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} className="border-b border-amber-400" style={{ height: 28, marginTop: i === 0 ? 20 : 0 }} />
                    ))}
                  </div>
                  <div className="relative">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-black text-slate-800 break-words leading-snug">
                          {/* Botão de verdade no título: o cartão inteiro só responde ao toque. */}
                          <button type="button" className="text-left font-black min-w-11 max-w-full break-words" onClick={e => { e.stopPropagation(); openEdit(note); }}>{note.title || "Sem título"}</button>
                        </p>
                        {note.content && (
                          <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">{note.content}</p>
                        )}
                      </div>
                      {/* Delete — always visible, works on touch */}
                      <button
                        onClick={e => { e.stopPropagation(); setConfirmId(note.id); }}
                        className="w-11 h-11 -mt-2 -mr-2 shrink-0 flex items-center justify-center text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                        title="Excluir" aria-label={`Excluir a nota ${note.title || "sem título"}`}
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                    <p className="text-[11px] font-bold text-amber-700 uppercase tracking-widest mt-2">
                      {formatDate(note.updated_at)}
                    </p>
                  </div>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      {/* ── Full-screen editor ───────────────────────────────────────────────── */}
      <AnimatePresence>
        {editing && (
          <motion.div
            key="editor"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 32, stiffness: 320 }}
            className="fixed inset-0 z-50 bg-amber-50 flex flex-col"
          >
            {/* Toolbar — mesmo respiro do cabeçalho principal: área segura do
                aparelho + folga extra, senão o "Voltar" cai na faixa de gestos
                do sistema e não dá para tocar no celular. */}
            <div
              className="flex items-center justify-between px-5 pb-4 border-b border-amber-200 bg-amber-50 shrink-0"
              style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 1.5rem)" }}
            >
              {/* Voltar salva a nota (nada se perde) e fecha o editor */}
              <button
                onClick={saveEditing}
                title="Voltar"
                className="flex items-center gap-0.5 py-1 text-sm font-bold text-amber-700 hover:text-amber-800 active:scale-95 transition-all min-w-[64px]"
              >
                <ChevronLeft size={20} />
                Voltar
              </button>
              <span className="text-xs font-black uppercase tracking-widest text-slate-600">
                {isNew ? "Nova nota" : "Editar nota"}
              </span>
              <div className="flex items-center gap-3 min-w-[64px] justify-end">
                {!isNew && (
                  <button
                    onClick={() => setConfirmId(editing.id)}
                    className="w-11 h-11 flex items-center justify-center text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                    title="Excluir nota" aria-label="Excluir nota"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
                <button
                  onClick={saveEditing}
                  className="text-sm font-black text-amber-700 hover:text-amber-800 transition-colors"
                >
                  Salvar
                </button>
              </div>
            </div>

            {/* Scrollable writing area — takes remaining full height */}
            <div className="flex-1 overflow-y-auto px-5 pt-5 pb-12 bg-amber-50">
              <input
                autoFocus
                type="text"
                placeholder="Título" aria-label="Título da nota"
                value={editing.title}
                onChange={e => setEditing(prev => prev ? { ...prev, title: e.target.value } : prev)}
                className="sem-contorno w-full bg-transparent text-2xl font-black text-slate-800 placeholder:text-slate-500 focus:outline-none leading-tight pb-3 mb-4 border-b border-amber-200"
              />
              <textarea
                ref={taRef}
                placeholder="Comece a escrever…" aria-label="Texto da nota"
                value={editing.content}
                onChange={e => {
                  autoResize(e.target);
                  setEditing(prev => prev ? { ...prev, content: e.target.value } : prev);
                }}
                className="sem-contorno w-full min-w-0 bg-transparent text-base text-slate-700 placeholder:text-slate-500 focus:outline-none resize-none leading-7"
                style={{
                  minHeight: "60vh",
                  height: "auto",
                  overflowY: "hidden",     // prevents internal scroll; outer div scrolls
                  wordBreak: "break-word",
                  whiteSpace: "pre-wrap",
                  overflowWrap: "break-word",
                }}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Delete confirmation ───────────────────────────────────────────────── */}
      <AnimatePresence>
        {confirmId && (
          <motion.div
            key="confirm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-2xl"
            >
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-2xl bg-red-100 flex items-center justify-center shrink-0">
                  <Trash2 size={18} className="text-red-500" />
                </div>
                <div>
                  <p className="text-sm font-black text-slate-800 break-words">Excluir "{notes.find(n => n.id === confirmId)?.title || "nota sem título"}"?</p>
                  <p className="text-xs text-slate-500 mt-0.5">{NA_LIXEIRA}</p>
                </div>
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => setConfirmId(null)}
                  className="flex-1 py-2.5 rounded-2xl border border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-50 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  onClick={() => deleteNote(confirmId)}
                  className="flex-1 py-2.5 rounded-2xl bg-red-600 text-white text-sm font-bold hover:bg-red-700 transition-colors"
                >
                  Excluir
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
