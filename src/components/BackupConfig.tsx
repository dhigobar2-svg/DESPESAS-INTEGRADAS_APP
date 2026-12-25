import React, { useCallback, useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { DatabaseBackup, Download, History, ShieldCheck, Undo2, Upload } from "lucide-react";
import { apiFetch, useData } from "../context/DataContext";
import { abrir, comparar, lerArquivo, proteger, SENHA_MINIMA, validarBackup, type Backup, type Linha, type Modo } from "../lib/backup";
import { cn } from "../lib/utils";
import Folha from "./Folha";

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", " às");
interface Copia { id: string; criado_em: string; por: string | null; backup_de: string | null }
interface Previa { backup: Backup; origem: string; volta?: boolean }
const TAMANHO_MAX = 5 * 1024 * 1024; // o servidor recebe no máximo cerca de 6 MB

export default function BackupConfig() {
  const { addToast, estadoDados } = useData();
  const [exportar, setExportar] = useState(false);
  const [protegido, setProtegido] = useState<Linha | null>(null);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [automaticos, setAutomaticos] = useState<{ chave: string; data: string }[]>([]);
  const [copias, setCopias] = useState<Copia[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const arquivo = useRef<HTMLInputElement>(null);

  const carregar = useCallback(async () => {
    const ler = async (caminho: string) => { try { const r = await apiFetch(caminho); return r.ok ? await r.json() : {}; } catch { return {}; } };
    const [a, c] = await Promise.all([ler("/api/backups"), ler("/api/copias")]);
    if (Array.isArray(a.backups)) setAutomaticos(a.backups);
    if (Array.isArray(c.copias)) setCopias(c.copias);
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  /** Confere tudo antes de mostrar a prévia. Aqui ainda não muda nada. */
  const conferir = (conteudo: unknown, origem: string, volta?: boolean): boolean => {
    const v = validarBackup(conteudo);
    if (v.ok === false) { setErro(`${v.erro} Nada foi alterado.`); return false; }
    setPrevia({ backup: v.backup, origem, volta });
    return true;
  };
  const podeComparar = () => {
    setErro("");
    if (estadoDados === "pronto" && navigator.onLine) return true;
    setErro("Para restaurar é preciso estar com internet, com os dados de hoje já carregados. Nada foi alterado.");
    return false;
  };

  const escolher = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = ""; // permite escolher o mesmo arquivo de novo
    if (!f || !podeComparar()) return;
    if (f.size > TAMANHO_MAX * 1.4) { setErro("O arquivo é grande demais para ser um backup deste app. Nada foi alterado."); return; }
    const a = lerArquivo(await f.text());
    if (a.tipo === "invalido") setErro(`${a.erro} Nada foi alterado.`);
    else if (a.tipo === "protegido") setProtegido(a.conteudo);
    else conferir(a.conteudo, `Arquivo ${f.name}, sem senha`);
  };
  const doServidor = async (caminho: string, origem: string, volta?: boolean) => {
    if (!podeComparar()) return;
    setOcupado(true);
    try {
      const r = await apiFetch(caminho);
      if (!r.ok) throw new Error();
      conferir(await r.json(), origem, volta);
    } catch { setErro("Não conseguimos abrir essa cópia agora. Nada foi alterado."); }
    setOcupado(false);
  };
  const agora = async () => {
    setOcupado(true);
    try {
      const r = await apiFetch("/api/backups", { method: "POST" });
      if (!r.ok) throw new Error();
      addToast("success", "Cópia de hoje guardada no servidor.");
      await carregar();
    } catch { addToast("error", "Não conseguimos fazer a cópia agora. Tente de novo."); }
    setOcupado(false);
  };

  const linha = "flex items-center justify-between gap-3 px-3 py-1 bg-slate-50 rounded-xl border border-slate-100";
  const acao = "min-h-11 px-2 text-xs font-bold text-emerald-700 hover:underline disabled:opacity-40 shrink-0";
  return (
    <section className="card p-6 space-y-4">
      <div>
        <h3 className="section-title"><DatabaseBackup size={16} /> Backup dos dados</h3>
        <p className="text-sm text-slate-600">O arquivo leva todos os dados da família e só abre com a senha que você criar. Antes de restaurar, você vê o que vai mudar.</p>
      </div>
      <div className="flex flex-col sm:flex-row gap-2">
        <button onClick={() => { setErro(""); setExportar(true); }} disabled={estadoDados !== "pronto"} className="btn-primary flex-1 min-h-12 flex items-center justify-center gap-1.5 disabled:opacity-40">
          <Download size={14} /> Fazer backup com senha
        </button>
        <button onClick={() => arquivo.current?.click()} className="btn-secondary flex-1 min-h-12 flex items-center justify-center gap-1.5">
          <Upload size={14} /> Restaurar de um arquivo
        </button>
        <input ref={arquivo} type="file" accept="application/json,.json" className="hidden" aria-label="Arquivo de backup" onChange={escolher} />
      </div>
      {estadoDados !== "pronto" && <p className="text-xs text-slate-600">O backup fica disponível quando os dados terminarem de carregar do servidor.</p>}
      {erro && <p role="alert" className="text-sm font-bold text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">{erro}</p>}

      {copias.length > 0 && (
        <div>
          <p className="text-sm font-black flex items-center gap-1.5"><Undo2 size={14} /> Voltar atrás numa restauração</p>
          <p className="text-xs text-slate-600 mb-2">Como o app estava antes de cada restauração. Guardamos as 5 últimas.</p>
          <div className="space-y-2">
            {copias.map(c => (
              <div key={c.id} className={linha}>
                <span className="text-xs text-slate-700"><strong>{quando(c.criado_em)}</strong>{c.por ? `, por ${c.por}` : ""}</span>
                <button disabled={ocupado} className={acao} aria-label={`Voltar a como estava em ${quando(c.criado_em)}`}
                  onClick={() => doServidor(`/api/copias/${c.id}`, `Como o app estava em ${quando(c.criado_em)}, antes de uma restauração`, true)}>Ver e voltar</button>
              </div>
            ))}
          </div>
        </div>
      )}
      {automaticos.length > 0 && (
        <div>
          <p className="text-sm font-black flex items-center gap-1.5"><History size={14} /> Backups automáticos</p>
          <p className="text-xs text-slate-600 mb-2">O servidor guarda uma cópia por dia, dos últimos 30 dias.</p>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {automaticos.map(b => {
              const dia = b.data.split("-").reverse().join("/");
              return (
                <div key={b.chave} className={linha}>
                  <span className="text-sm font-bold text-slate-700">{dia}</span>
                  <button disabled={ocupado} className={acao} aria-label={`Ver e restaurar a cópia de ${dia}`}
                    onClick={() => doServidor(`/api/backups/${encodeURIComponent(b.chave)}`, "Cópia automática do servidor")}>Ver e restaurar</button>
                </div>
              );
            })}
          </div>
          <button onClick={agora} disabled={ocupado} className="btn-secondary w-full min-h-11 mt-2 disabled:opacity-50">Guardar cópia de hoje</button>
        </div>
      )}

      {exportar && <Exportar onFechar={() => setExportar(false)} />}
      {protegido && <Senha arquivo={protegido} onFechar={() => setProtegido(null)}
        onAbrir={c => { setProtegido(null); conferir(c, "Arquivo protegido por senha"); }} />}
      {previa && <FolhaPrevia {...previa} onFechar={() => { setPrevia(null); carregar(); }} />}
    </section>
  );
}

function CampoSenha({ id, rotulo, valor, onChange, nova }: { id: string; rotulo: string; valor: string; onChange: (v: string) => void; nova?: boolean }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{rotulo}</label>
      <input id={id} type="password" className="input" value={valor} onChange={e => onChange(e.target.value)} autoComplete={nova ? "new-password" : "current-password"} />
    </div>
  );
}

function Exportar({ onFechar }: { onFechar: () => void }) {
  const { dadosParaBackup, deviceUser, addToast } = useData();
  const [senha, setSenha] = useState(""), [repete, setRepete] = useState(""), [ciente, setCiente] = useState(false), [ocupado, setOcupado] = useState(false);
  const curta = senha.length > 0 && senha.length < SENHA_MINIMA, diferente = repete.length > 0 && repete !== senha;
  const pronto = senha.length >= SENHA_MINIMA && repete === senha && ciente;
  const gerar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pronto || ocupado) return;
    setOcupado(true);
    try {
      const texto = await proteger({
        app: "despesas-integradas", version: 1, exported_at: new Date().toISOString(), origem: "arquivo", exportado_por: deviceUser || undefined,
        ...await dadosParaBackup(),
      }, senha);
      const url = URL.createObjectURL(new Blob([texto], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url; a.download = `backup-protegido-${format(new Date(), "yyyy-MM-dd")}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      addToast("success", "Backup protegido gerado. Guarde a senha em lugar seguro.");
      onFechar();
    } catch { addToast("error", "Não conseguimos gerar o backup neste aparelho."); setOcupado(false); }
  };
  return (
    <Folha titulo="Fazer backup com senha" onFechar={onFechar} travada={ocupado} rodape={<>
      <button type="button" onClick={onFechar} disabled={ocupado} className="btn-secondary flex-1 min-h-11">Cancelar</button>
      <button type="submit" form="form-backup" disabled={!pronto || ocupado} className="btn-primary flex-1 min-h-11 disabled:opacity-40">{ocupado ? "Protegendo" : "Gerar backup"}</button>
    </>}>
      <form id="form-backup" onSubmit={gerar} className="space-y-4">
        <p className="text-sm text-slate-700">A senha deve ser criada por quem administra as contas da família. É só deste arquivo e não muda a senha do app.</p>
        <CampoSenha id="bkp-senha" rotulo={`Senha do backup (pelo menos ${SENHA_MINIMA} caracteres)`} valor={senha} onChange={setSenha} nova />
        {curta && <p className="text-xs font-bold text-red-700">Faltam {SENHA_MINIMA - senha.length} caracteres.</p>}
        <CampoSenha id="bkp-repete" rotulo="Repita a senha" valor={repete} onChange={setRepete} nova />
        {diferente && <p className="text-xs font-bold text-red-700">As senhas estão diferentes.</p>}
        <label className="flex items-start gap-3 rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
          <input type="checkbox" checked={ciente} onChange={e => setCiente(e.target.checked)} className="mt-0.5 w-5 h-5 shrink-0 accent-emerald-600" />
          <span>Anotei a senha. Se ela for esquecida, <strong>ninguém consegue abrir este arquivo</strong>.</span>
        </label>
      </form>
    </Folha>
  );
}

function Senha({ arquivo, onAbrir, onFechar }: { arquivo: Linha; onAbrir: (c: unknown) => void; onFechar: () => void }) {
  const [senha, setSenha] = useState(""), [ocupado, setOcupado] = useState(false), [errou, setErrou] = useState(false);
  const tentar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!senha || ocupado) return;
    setOcupado(true); setErrou(false);
    const c = await abrir(arquivo, senha);
    setOcupado(false);
    if (c === null) setErrou(true); else onAbrir(c);
  };
  return (
    <Folha titulo="Abrir backup protegido" onFechar={onFechar} rodape={<>
      <button type="button" onClick={onFechar} className="btn-secondary flex-1 min-h-11">Cancelar</button>
      <button type="submit" form="form-senha" disabled={!senha || ocupado} className="btn-primary flex-1 min-h-11 disabled:opacity-40">{ocupado ? "Abrindo" : "Ver o conteúdo"}</button>
    </>}>
      <form id="form-senha" onSubmit={tentar} className="space-y-3">
        <p className="text-sm text-slate-700">Digite a senha criada quando este arquivo foi feito. Nada muda no app ainda.</p>
        <CampoSenha id="bkp-abrir" rotulo="Senha do backup" valor={senha} onChange={setSenha} />
        {errou && <p role="alert" className="text-sm font-bold text-red-700">A senha não confere ou o arquivo foi alterado. Nada mudou no app.</p>}
      </form>
    </Folha>
  );
}

const PRINCIPAIS = ["expenses", "incomes", "categories", "responsibles", "notes"];

function FolhaPrevia({ backup, origem, volta, onFechar }: Previa & { onFechar: () => void }) {
  const dados = useData();
  const [modo, setModo] = useState<Modo>(volta ? "substituir" : "juntar");
  const [conferi, setConferi] = useState(false), [ocupado, setOcupado] = useState(false), [erro, setErro] = useState("");
  // Congelada ao abrir: a pessoa confirma exatamente os números que leu.
  const [tabela] = useState(() => comparar(dados as unknown as Parameters<typeof comparar>[0], backup));
  const saem = tabela.reduce((s, l) => s + l.saem, 0), voltam = tabela.reduce((s, l) => s + l.voltam, 0), mudam = tabela.reduce((s, l) => s + l.mudam, 0);
  const itens = (n: number) => `${n} ${n === 1 ? "item" : "itens"}`;
  const visiveis = tabela.filter(l => PRINCIPAIS.includes(l.chave) || l.voltam || l.mudam || l.saem);
  const aplicar = async () => {
    setOcupado(true); setErro("");
    const e = await dados.restaurarBackup(backup, modo);
    setOcupado(false);
    if (e) { setErro(e); return; }
    dados.addToast("success", "Pronto. Se quiser voltar atrás, use Voltar atrás numa restauração, aqui em Backup.");
    onFechar();
  };
  const opcao = (m: Modo, titulo: string, texto: string) => (
    <label className={cn("flex items-start gap-3 rounded-xl border p-3 cursor-pointer", modo === m ? "border-emerald-600 bg-emerald-50" : "border-slate-200")}>
      <input type="radio" name="modo" checked={modo === m} onChange={() => { setModo(m); setConferi(false); }} className="mt-0.5 w-5 h-5 shrink-0 accent-emerald-600" />
      <span className="text-sm"><strong className="block">{titulo}</strong><span className="text-xs text-slate-700">{texto}</span></span>
    </label>
  );
  return (
    <Folha titulo="Confira antes de restaurar" onFechar={onFechar} travada={ocupado} rodape={<>
      <button onClick={onFechar} disabled={ocupado} className="btn-secondary flex-1 min-h-11">Cancelar</button>
      <button onClick={aplicar} disabled={!conferi || ocupado} className="btn-primary flex-1 min-h-11 disabled:opacity-40">{ocupado ? "Restaurando" : modo === "substituir" ? "Substituir" : "Juntar"}</button>
    </>}>
      <dl className="space-y-1.5 text-sm">
        {[["Data do backup", quando(backup.exported_at)], ["Origem", origem], ...(backup.exportado_por ? [["Feito por", backup.exportado_por]] : [])].map(([t, v]) => (
          <div key={t} className="flex justify-between gap-4"><dt className="text-slate-600 shrink-0">{t}</dt><dd className="font-bold text-right break-words min-w-0">{v}</dd></div>
        ))}
      </dl>
      <table className="w-full text-sm">
        <caption className="sr-only">Comparação entre o backup e os dados atuais</caption>
        <thead><tr className="text-xs text-slate-600 text-right"><th className="text-left font-bold py-1">O que tem</th><th className="font-bold">No backup</th><th className="font-bold">No app hoje</th></tr></thead>
        <tbody>
          {visiveis.map(l => (
            <tr key={l.chave} className="border-t border-slate-100 text-right">
              <th scope="row" className="text-left font-medium py-1.5">{l.nome}</th>
              <td className="font-bold">{l.backup ?? "não tem"}</td>
              <td className={cn("font-bold", l.backup !== null && l.backup !== l.atual && "text-amber-700")}>{l.atual}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!volta && (
        <fieldset className="space-y-2" disabled={ocupado}>
          <legend className="text-sm font-black mb-1">Como restaurar</legend>
          {opcao("juntar", "Juntar com os dados atuais", "Traz de volta o que falta. Nada é retirado do app.")}
          {opcao("substituir", "Substituir os dados atuais", "O app fica igual ao backup. O que foi lançado depois dele sai.")}
        </fieldset>
      )}
      <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm space-y-1">
        <p className="font-black">O que vai acontecer</p>
        <ul className="list-disc pl-5 text-slate-700">
          <li>{voltam ? `${itens(voltam)} do backup ${voltam === 1 ? "entra" : "entram"} no app.` : "Nenhum item novo entra."}</li>
          <li>{mudam ? `${itens(mudam)} ${mudam === 1 ? "volta" : "voltam"} à versão do backup.` : "Nenhum item atual muda de versão."}</li>
          <li className={modo === "substituir" && saem ? "font-bold text-red-700" : ""}>{modo === "substituir" && saem ? `${itens(saem)} ${saem === 1 ? "sai" : "saem"} do app, porque não ${saem === 1 ? "está" : "estão"} no backup.` : "Nenhum item é retirado."}</li>
        </ul>
        <p className="flex gap-2 pt-1 text-xs text-slate-700"><ShieldCheck size={16} className="shrink-0 text-emerald-700" /> Antes, guardamos sozinhos uma cópia de como está agora. Se algo falhar, nada muda.</p>
      </div>
      <label className="flex items-start gap-3 text-sm font-bold">
        <input type="checkbox" checked={conferi} disabled={ocupado} onChange={e => setConferi(e.target.checked)} className="mt-0.5 w-5 h-5 shrink-0 accent-emerald-600" />
        {modo === "substituir" ? "Conferi os números e quero substituir os dados atuais." : "Conferi os números e quero juntar o backup."}
      </label>
      {erro && <p role="alert" className="text-sm font-bold text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">{erro}</p>}
    </Folha>
  );
}
