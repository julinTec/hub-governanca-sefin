import { useState, useEffect } from 'react';
import MainLayout from '@/components/layout/MainLayout';
import ModuleHeader from '@/components/shared/ModuleHeader';
import FormDialog from '@/components/shared/FormDialog';
import StatusBadge from '@/components/shared/StatusBadge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { Plus, Pencil, Trash2, ChevronDown, Target, ClipboardList, X, Upload, LayoutDashboard, BarChart3, Download, Search, Ban, RotateCcw, Loader2, FileImage } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ImportarPlanilhaDialog from '@/components/okrs/ImportarPlanilhaDialog';
import OKRDashboardGerencial, { progressoDoKr } from '@/components/okrs/OKRDashboardGerencial';
import OKRResumoExecutivo from '@/components/okrs/OKRResumoExecutivo';
import OKRPainelBI from '@/components/okrs/OKRPainelBI';
import { exportOkrWorkbook } from '@/lib/okrExport';
import OKRAcoesPorData from '@/components/okrs/OKRAcoesPorData';
import { fmtDateBr } from '@/lib/utils';
import { DIRETORIAS, diretoriaDaEquipe } from '@/lib/okrDiretoria';
import { krCancelado } from '@/lib/okrStatus';
import { CalendarDays } from 'lucide-react';

interface OKRObjetivo {
  id: string;
  objetivo: string;
  ciclo: string;
  responsavel: string | null;
  status: string | null;
  observacoes: string | null;
  observacao_reuniao: string | null;
  created_at: string;
}

interface KeyResult {
  id: string;
  objetivo_id: string;
  kr: string;
  codigo: string | null;
  tipo: string | null;
  responsavel: string | null;
  status: string | null;
  meta: number | null;
  valor_atual: number | null;
  percentual: number | null;
  periodicidade: string | null;
  baseline: string | null;
  fonte_dados: string | null;
  lider: string | null;
  equipe: string | null;
  entregas_esperadas: string | null;
  datas_revisao: string | null;
  // 19/11/2026: observacoes e cancelamento (KR cancelado fica registrado, nao e excluido)
  observacoes?: string | null;
  cancelado_em?: string | null;
  cancelado_por_nome?: string | null;
  motivo_cancelamento?: string | null;
  status_anterior?: string | null;
}

interface Acao {
  id: string;
  key_result_id: string;
  user_id: string;
  numero: number | null;
  acao: string;
  responsavel: string | null;
  prazo: string | null;
  status: string | null;
}

const defaultObjForm = {
  objetivo: '', ciclo: '2026.1', responsavel: '', status: 'Em andamento',
  observacoes: '', observacao_reuniao: '',
};

const defaultKrForm = {
  kr: '', codigo: '', tipo: '', responsavel: '', status: 'Em andamento',
  meta: '', valor_atual: '', periodicidade: '', baseline: '',
  fonte_dados: '', lider: '', equipe: '', entregas_esperadas: '', datas_revisao: '',
  observacoes: '',
};

const defaultAcaoForm = {
  acao: '', responsavel: '', prazo: '', status: 'A iniciar', numero: '',
};

const extractCodigoParts = (codigo: string | null) =>
  (codigo?.match(/\d+/g) || []).map(Number);

const compareKrCodigo = (a: KeyResult, b: KeyResult) => {
  const aCodigo = a.codigo?.trim();
  const bCodigo = b.codigo?.trim();

  if (!aCodigo && !bCodigo) return a.kr.localeCompare(b.kr, 'pt-BR');
  if (!aCodigo) return 1;
  if (!bCodigo) return -1;

  const aParts = extractCodigoParts(aCodigo);
  const bParts = extractCodigoParts(bCodigo);
  const maxLength = Math.max(aParts.length, bParts.length);

  for (let index = 0; index < maxLength; index += 1) {
    const aPart = aParts[index] ?? -1;
    const bPart = bParts[index] ?? -1;

    if (aPart !== bPart) return aPart - bPart;
  }

  return aCodigo.localeCompare(bCodigo, 'pt-BR', { numeric: true, sensitivity: 'base' });
};

export default function OKRs() {
  const [objetivos, setObjetivos] = useState<OKRObjetivo[]>([]);
  const [keyResults, setKeyResults] = useState<KeyResult[]>([]);
  const [acoes, setAcoes] = useState<Acao[]>([]);
  const [loading, setLoading] = useState(true);

  // Dialogs
  const [objDialogOpen, setObjDialogOpen] = useState(false);
  const [krDialogOpen, setKrDialogOpen] = useState(false);
  const [acaoDialogOpen, setAcaoDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // Forms
  const [objForm, setObjForm] = useState(defaultObjForm);
  const [krForm, setKrForm] = useState(defaultKrForm);
  const [acaoForm, setAcaoForm] = useState(defaultAcaoForm);

  // Editing IDs
  const [editingObjId, setEditingObjId] = useState<string | null>(null);
  const [editingKrId, setEditingKrId] = useState<string | null>(null);
  const [editingAcaoId, setEditingAcaoId] = useState<string | null>(null);

  // Context for creating KR/Acao
  const [selectedObjetivoId, setSelectedObjetivoId] = useState<string | null>(null);
  const [selectedKrId, setSelectedKrId] = useState<string | null>(null);

  // Controlled accordion states (persist after CRUD reloads)
  const [openObjetivos, setOpenObjetivos] = useState<string[]>([]);
  const [openKrs, setOpenKrs] = useState<string[]>([]);
  const [krDestaque, setKrDestaque] = useState<string | null>(null);
  useEffect(() => {
    if (!krDestaque) return;
    const rolar = setTimeout(() => {
      document.getElementById(`kr-card-${krDestaque}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 350);
    const apagar = setTimeout(() => setKrDestaque(null), 2600);
    return () => { clearTimeout(rolar); clearTimeout(apagar); };
  }, [krDestaque]);


  // Filters
  const [filterLider, setFilterLider] = useState<string>('all');
  const [filterResponsavelAcao, setFilterResponsavelAcao] = useState<string>('all');
  const [filterEquipe, setFilterEquipe] = useState<string>('all');
  const [filterDiretoria, setFilterDiretoria] = useState<string>('all');
  const [searchKr, setSearchKr] = useState<string>('');
  const [importOpen, setImportOpen] = useState(false);
  const [dashboardOpen, setDashboardOpen] = useState(false);
  const [resumoOpen, setResumoOpen] = useState(false);
  const [biOpen, setBiOpen] = useState(false);
  const [acoesDataOpen, setAcoesDataOpen] = useState(false);
  const [mostrarCancelados, setMostrarCancelados] = useState(true);

  // Cancelar KR (com motivo) / Reativar
  const [krParaCancelar, setKrParaCancelar] = useState<KeyResult | null>(null);
  const [motivoCancelamento, setMotivoCancelamento] = useState('');
  const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  // Data da retirada: padrao hoje; da pra informar uma data passada (KR recadastrado depois de excluido).
  const [dataCancelamento, setDataCancelamento] = useState(hojeIso);
  const [cancelando, setCancelando] = useState(false);
  const [krParaReativar, setKrParaReativar] = useState<KeyResult | null>(null);
  const [krParaExcluir, setKrParaExcluir] = useState<KeyResult | null>(null);

  const { toast } = useToast();
  const { user } = useAuth();

  const fetchAll = async (showLoading = false) => {
    if (showLoading) setLoading(true);
    const [objRes, krRes, acaoRes] = await Promise.all([
      supabase.from('okr_objetivos').select('*').order('created_at', { ascending: false }),
      supabase.from('okr_key_results').select('*').order('created_at', { ascending: true }),
      supabase.from('okr_acoes').select('*').order('numero', { ascending: true }),
    ]);
    if (objRes.error) toast({ title: 'Erro', description: objRes.error.message, variant: 'destructive' });
    else setObjetivos(objRes.data || []);
    if (krRes.error) toast({ title: 'Erro', description: krRes.error.message, variant: 'destructive' });
    else setKeyResults(krRes.data || []);
    if (acaoRes.error) toast({ title: 'Erro', description: acaoRes.error.message, variant: 'destructive' });
    else setAcoes(acaoRes.data || []);
    if (showLoading) setLoading(false);
  };

  useEffect(() => { fetchAll(true); }, []);

  // ---- OBJETIVO CRUD ----
  const handleAddObj = () => { setObjForm(defaultObjForm); setEditingObjId(null); setObjDialogOpen(true); };
  const handleEditObj = (obj: OKRObjetivo) => {
    setObjForm({
      objetivo: obj.objetivo, ciclo: obj.ciclo, responsavel: obj.responsavel || '',
      status: obj.status || 'Em andamento', observacoes: obj.observacoes || '',
      observacao_reuniao: obj.observacao_reuniao || '',
    });
    setEditingObjId(obj.id);
    setObjDialogOpen(true);
  };
  const handleDeleteObj = async (id: string) => {
    const { error } = await supabase.from('okr_objetivos').delete().eq('id', id);
    if (error) toast({ title: 'Erro', description: error.message, variant: 'destructive' });
    else { toast({ title: 'Sucesso', description: 'Objetivo excluído' }); fetchAll(); }
  };
  const handleSubmitObj = async () => {
    if (!objForm.objetivo || !objForm.ciclo) { toast({ title: 'Erro', description: 'Preencha os campos obrigatórios', variant: 'destructive' }); return; }
    setSaving(true);
    const payload = { ...objForm };
    if (editingObjId) {
      const { error } = await supabase.from('okr_objetivos').update(payload).eq('id', editingObjId);
      if (error) toast({ title: 'Erro', description: error.message, variant: 'destructive' });
      else { toast({ title: 'Sucesso', description: 'Objetivo atualizado' }); setObjDialogOpen(false); fetchAll(); }
    } else {
      const { data, error } = await supabase.from('okr_objetivos').insert({ ...payload, user_id: user?.id }).select().single();
      if (error) toast({ title: 'Erro', description: error.message, variant: 'destructive' });
      else {
        toast({ title: 'Sucesso', description: 'Objetivo criado' });
        setObjDialogOpen(false);
        if (data?.id) setOpenObjetivos((prev) => prev.includes(data.id) ? prev : [...prev, data.id]);
        fetchAll();
      }
    }
    setSaving(false);
  };

  // ---- KR CRUD ----
  const handleAddKr = (objetivoId: string) => {
    setKrForm(defaultKrForm); setEditingKrId(null); setSelectedObjetivoId(objetivoId); setKrDialogOpen(true);
  };
  const handleEditKr = (kr: KeyResult) => {
    setKrForm({
      kr: kr.kr, codigo: kr.codigo || '', tipo: kr.tipo || '', responsavel: kr.responsavel || '',
      status: kr.status || 'Em andamento', meta: kr.meta?.toString() || '', valor_atual: kr.valor_atual?.toString() || '',
      periodicidade: kr.periodicidade || '',
      baseline: kr.baseline || '', fonte_dados: kr.fonte_dados || '', lider: kr.lider || '',
      equipe: kr.equipe || '', entregas_esperadas: kr.entregas_esperadas || '', datas_revisao: kr.datas_revisao || '',
      observacoes: kr.observacoes || '',
    });
    setEditingKrId(kr.id); setSelectedObjetivoId(kr.objetivo_id); setKrDialogOpen(true);
  };
  const handleDeleteKr = async (id: string) => {
    const { error } = await supabase.from('okr_key_results').delete().eq('id', id);
    if (error) toast({ title: 'Erro', description: error.message, variant: 'destructive' });
    else { toast({ title: 'Sucesso', description: 'KR excluído' }); fetchAll(); }
  };
  const handleSubmitKr = async () => {
    if (!krForm.kr) { toast({ title: 'Erro', description: 'Preencha a descrição do KR', variant: 'destructive' }); return; }
    setSaving(true);
    const payload: any = {
      kr: krForm.kr, codigo: krForm.codigo || null, tipo: krForm.tipo || null,
      responsavel: krForm.responsavel || null, status: krForm.status || null,
      meta: krForm.meta ? parseFloat(krForm.meta) : null,
      valor_atual: krForm.valor_atual ? parseFloat(krForm.valor_atual) : null,
      periodicidade: krForm.periodicidade || null, baseline: krForm.baseline || null,
      fonte_dados: krForm.fonte_dados || null, lider: krForm.lider || null,
      equipe: krForm.equipe || null, entregas_esperadas: krForm.entregas_esperadas || null,
      datas_revisao: krForm.datas_revisao || null,
      observacoes: krForm.observacoes.trim() || null,
    };
    if (editingKrId) {
      const { error } = await supabase.from('okr_key_results').update(payload).eq('id', editingKrId);
      if (error) toast({ title: 'Erro', description: error.message, variant: 'destructive' });
      else {
        toast({ title: 'Sucesso', description: 'KR atualizado' });
        setKrDialogOpen(false);
        if (selectedObjetivoId) setOpenObjetivos((prev) => prev.includes(selectedObjetivoId) ? prev : [...prev, selectedObjetivoId]);
        fetchAll();
      }
    } else {
      payload.objetivo_id = selectedObjetivoId;
      const { error } = await supabase.from('okr_key_results').insert(payload);
      if (error) toast({ title: 'Erro', description: error.message, variant: 'destructive' });
      else {
        toast({ title: 'Sucesso', description: 'KR criado' });
        setKrDialogOpen(false);
        if (selectedObjetivoId) setOpenObjetivos((prev) => prev.includes(selectedObjetivoId) ? prev : [...prev, selectedObjetivoId]);
        fetchAll();
      }
    }
    setSaving(false);
  };

  // ---- CANCELAR / REATIVAR KR ----
  // Em vez de excluir um KR que deixou de valer, marca como Cancelado e
  // guarda quando, quem e por que. O status de antes fica em status_anterior.
  const abrirCancelamento = (kr: KeyResult) => { setMotivoCancelamento(''); setDataCancelamento(hojeIso()); setKrParaCancelar(kr); };

  const nomeDoUsuario = async () => {
    if (!user) return null;
    const { data } = await supabase.from('profiles').select('nome').eq('user_id', user.id).maybeSingle();
    return (data as { nome?: string | null } | null)?.nome || user.email || null;
  };

  const confirmarCancelamento = async () => {
    const kr = krParaCancelar;
    if (!kr) return;
    if (motivoCancelamento.trim().length < 3) {
      toast({ title: 'Informe o motivo', description: 'Descreva por que o KR foi cancelado (quem pediu, quando).', variant: 'destructive' });
      return;
    }
    setCancelando(true);
    const { error } = await supabase.from('okr_key_results').update({
      status: 'Cancelado',
      status_anterior: krCancelado(kr) ? kr.status_anterior ?? null : kr.status,
      cancelado_em: dataCancelamento === hojeIso() ? new Date().toISOString() : new Date(`${dataCancelamento}T12:00:00`).toISOString(),
      cancelado_por: user?.id ?? null,
      cancelado_por_nome: await nomeDoUsuario(),
      motivo_cancelamento: motivoCancelamento.trim(),
    } as any).eq('id', kr.id);
    setCancelando(false);
    if (error) { toast({ title: 'Erro', description: error.message, variant: 'destructive' }); return; }
    toast({ title: 'KR cancelado', description: `${kr.codigo || kr.kr} continua registrado, marcado como cancelado.` });
    setKrParaCancelar(null);
    fetchAll();
  };

  const confirmarReativacao = async () => {
    const kr = krParaReativar;
    if (!kr) return;
    setCancelando(true);
    // O historico do cancelamento nao se perde: vai pras Observacoes do KR.
    const hoje = new Date().toLocaleDateString('pt-BR');
    const quando = kr.cancelado_em ? new Date(kr.cancelado_em).toLocaleDateString('pt-BR') : '?';
    const historico = `[Cancelado em ${quando}${kr.cancelado_por_nome ? ` por ${kr.cancelado_por_nome}` : ''}${kr.motivo_cancelamento ? ` — motivo: ${kr.motivo_cancelamento.replace(/[.\s]+$/, "")}` : ''}. Reativado em ${hoje}${user ? ` por ${await nomeDoUsuario()}` : ''}.]`;
    const { error } = await supabase.from('okr_key_results').update({
      status: kr.status_anterior || 'Em andamento',
      status_anterior: null, cancelado_em: null, cancelado_por: null, cancelado_por_nome: null, motivo_cancelamento: null,
      observacoes: kr.observacoes ? `${kr.observacoes}\n${historico}` : historico,
    } as any).eq('id', kr.id);
    setCancelando(false);
    if (error) { toast({ title: 'Erro', description: error.message, variant: 'destructive' }); return; }
    toast({ title: 'KR reativado', description: `Voltou para "${kr.status_anterior || 'Em andamento'}".` });
    setKrParaReativar(null);
    fetchAll();
  };

  // ---- ACAO CRUD ----
  const handleAddAcao = (krId: string) => {
    const krAcoes = acoes.filter(a => a.key_result_id === krId);
    const nextNum = krAcoes.length > 0 ? Math.max(...krAcoes.map(a => a.numero || 0)) + 1 : 1;
    setAcaoForm({ ...defaultAcaoForm, numero: nextNum.toString() });
    setEditingAcaoId(null); setSelectedKrId(krId); setAcaoDialogOpen(true);
  };
  const handleEditAcao = (acao: Acao) => {
    setAcaoForm({
      acao: acao.acao, responsavel: acao.responsavel || '', prazo: acao.prazo || '',
      status: acao.status || 'A iniciar', numero: acao.numero?.toString() || '',
    });
    setEditingAcaoId(acao.id); setSelectedKrId(acao.key_result_id); setAcaoDialogOpen(true);
  };
  const handleDeleteAcao = async (id: string) => {
    const { error } = await supabase.from('okr_acoes').delete().eq('id', id);
    if (error) toast({ title: 'Erro', description: error.message, variant: 'destructive' });
    else { toast({ title: 'Sucesso', description: 'Ação excluída' }); fetchAll(); }
  };
  const handleSubmitAcao = async () => {
    if (!acaoForm.acao) { toast({ title: 'Erro', description: 'Preencha a descrição da ação', variant: 'destructive' }); return; }
    setSaving(true);
    const payload: any = {
      acao: acaoForm.acao, responsavel: acaoForm.responsavel || null,
      prazo: acaoForm.prazo || null, status: acaoForm.status || 'A iniciar',
      numero: acaoForm.numero ? parseInt(acaoForm.numero) : null,
    };
    const krIdToOpen = selectedKrId;
    const parentKr = keyResults.find((k) => k.id === krIdToOpen);
    const parentObjId = parentKr?.objetivo_id;

    if (editingAcaoId) {
      const { error } = await supabase.from('okr_acoes').update(payload).eq('id', editingAcaoId);
      if (error) toast({ title: 'Erro', description: error.message, variant: 'destructive' });
      else {
        toast({ title: 'Sucesso', description: 'Ação atualizada' });
        setAcaoDialogOpen(false);
        if (krIdToOpen) setOpenKrs((prev) => prev.includes(krIdToOpen) ? prev : [...prev, krIdToOpen]);
        if (parentObjId) setOpenObjetivos((prev) => prev.includes(parentObjId) ? prev : [...prev, parentObjId]);
        fetchAll();
      }
    } else {
      payload.key_result_id = selectedKrId;
      payload.user_id = user?.id;
      const { error } = await supabase.from('okr_acoes').insert(payload);
      if (error) toast({ title: 'Erro', description: error.message, variant: 'destructive' });
      else {
        toast({ title: 'Sucesso', description: 'Ação criada' });
        setAcaoDialogOpen(false);
        if (krIdToOpen) setOpenKrs((prev) => prev.includes(krIdToOpen) ? prev : [...prev, krIdToOpen]);
        if (parentObjId) setOpenObjetivos((prev) => prev.includes(parentObjId) ? prev : [...prev, parentObjId]);
        fetchAll();
      }
    }
    setSaving(false);
  };

  const getKrsForObj = (objId: string) => keyResults.filter(kr => kr.objetivo_id === objId).sort(compareKrCodigo);
  const getAcoesForKr = (krId: string) => acoes.filter(a => a.key_result_id === krId);

  // ----- Filtros -----
  const lideresOptions = Array.from(new Set(keyResults.map(k => k.lider).filter((v): v is string => !!v && v.trim() !== ''))).sort();
  // Com uma diretoria escolhida, o filtro Equipe so lista as equipes dela.
  const equipesOptions = Array.from(new Set(keyResults.map(k => k.equipe).filter((v): v is string => !!v && v.trim() !== ''))).sort()
    .filter((e) => filterDiretoria === 'all' || diretoriaDaEquipe(e) === filterDiretoria);
  const responsaveisAcaoOptions = Array.from(new Set(acoes.map(a => a.responsavel).filter((v): v is string => !!v && v.trim() !== ''))).sort();

  const searchKrNormalized = searchKr.trim().toLowerCase().replace(/\s+/g, '');

  const hasActiveFilters = filterLider !== 'all' || filterDiretoria !== 'all' || filterResponsavelAcao !== 'all' || filterEquipe !== 'all' || searchKrNormalized !== '';

  const filteredAcoes = acoes.filter(a =>
    filterResponsavelAcao === 'all' || a.responsavel === filterResponsavelAcao
  );

  const totalCancelados = keyResults.filter(krCancelado).length;
  const filteredKrs = keyResults
    .filter(kr => {
      if (!mostrarCancelados && krCancelado(kr)) return false;
      if (filterLider !== 'all' && kr.lider !== filterLider) return false;
      if (filterDiretoria !== 'all' && diretoriaDaEquipe(kr.equipe) !== filterDiretoria) return false;
      if (filterEquipe !== 'all' && kr.equipe !== filterEquipe) return false;
      if (filterResponsavelAcao !== 'all') {
        const krHasMatchingAcao = filteredAcoes.some(a => a.key_result_id === kr.id);
        if (!krHasMatchingAcao) return false;
      }
      if (searchKrNormalized) {
        const codigoMatch = (kr.codigo || '').toLowerCase().replace(/\s+/g, '').includes(searchKrNormalized);
        const descMatch = kr.kr.toLowerCase().includes(searchKrNormalized);
        if (!codigoMatch && !descMatch) return false;
      }
      return true;
    })
    // cancelados vao pro fim do objetivo, na ordem do codigo
    .sort((a, b) => Number(krCancelado(a)) - Number(krCancelado(b)) || compareKrCodigo(a, b));

  const filteredObjetivos = hasActiveFilters
    ? objetivos.filter(obj => filteredKrs.some(kr => kr.objetivo_id === obj.id))
    : objetivos;

  // When filters active, auto-expand all matching items
  const effectiveOpenObjetivos = hasActiveFilters
    ? filteredObjetivos.map(o => o.id)
    : openObjetivos;
  const effectiveOpenKrs = hasActiveFilters
    ? filteredKrs.map(k => k.id)
    : openKrs;

  // Clique no grafico "% de Conclusao por KR" do Dashboard Gerencial: fecha o
  // dashboard, abre o objetivo e o plano de acao do KR e rola ate a ficha dele,
  // com um destaque rapido. Se os filtros da tela esconderem o KR, limpa os filtros.
  // (function declaration: e chamada so no clique, depois do render inteiro.)
  function abrirKr(krId: string) {
    const alvo = keyResults.find((k) => k.id === krId);
    if (!alvo) return;
    setDashboardOpen(false);
    if (!filteredKrs.some((k) => k.id === krId)) {
      setFilterLider('all');
      setFilterEquipe('all');
      setFilterDiretoria('all');
      setFilterResponsavelAcao('all');
      setSearchKr('');
    }
    setOpenObjetivos((prev) => (prev.includes(alvo.objetivo_id) ? prev : [...prev, alvo.objetivo_id]));
    setOpenKrs((prev) => (prev.includes(krId) ? prev : [...prev, krId]));
    setKrDestaque(krId);
  }

  const clearFilters = () => {
    setFilterLider('all');
    setFilterResponsavelAcao('all');
    setFilterEquipe('all');
    setFilterDiretoria('all');
    setSearchKr('');
  };

  const handleExport = () => {
    if (keyResults.length === 0) {
      toast({ title: 'Nada para exportar', description: 'Não há KRs cadastrados.', variant: 'destructive' });
      return;
    }
    try {
      exportOkrWorkbook(objetivos, keyResults, acoes);
      toast({ title: 'Exportado', description: 'Planilha gerada com sucesso.' });
    } catch (e: any) {
      toast({ title: 'Erro ao exportar', description: e?.message || String(e), variant: 'destructive' });
    }
  };

  const headerActions = (
    <>
      <Button variant="outline" onClick={() => setDashboardOpen(true)}>
        <LayoutDashboard className="h-4 w-4 mr-2" /> Dashboard Gerencial
      </Button>
      <Button variant="outline" onClick={() => setResumoOpen(true)}>
        <FileImage className="h-4 w-4 mr-2" /> Resumo Executivo
      </Button>
      <Button variant="outline" onClick={() => setAcoesDataOpen(true)}>
        <CalendarDays className="h-4 w-4 mr-2" /> Ações por Data
      </Button>
      <Button variant="outline" onClick={() => setBiOpen(true)}>
        <BarChart3 className="h-4 w-4 mr-2" /> Painel BI
      </Button>
      <Button variant="outline" onClick={() => setImportOpen(true)}>
        <Upload className="h-4 w-4 mr-2" /> Importar Planilha
      </Button>
      <Button variant="outline" onClick={handleExport}>
        <Download className="h-4 w-4 mr-2" /> Exportar Planilha
      </Button>
    </>
  );

  if (loading) {
    return (
      <MainLayout>
        <ModuleHeader title="OKRs" description="Objetivos e Resultados-Chave" onAdd={handleAddObj} addLabel="Novo Objetivo">
          {headerActions}
        </ModuleHeader>
        <div className="text-center py-12 text-muted-foreground">Carregando...</div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <ModuleHeader title="OKRs" description="Objetivos e Resultados-Chave" onAdd={handleAddObj} addLabel="Novo Objetivo">
        {headerActions}
      </ModuleHeader>
      <OKRResumoExecutivo open={resumoOpen} onClose={() => setResumoOpen(false)} />
      <OKRDashboardGerencial open={dashboardOpen} onClose={() => setDashboardOpen(false)} onAbrirKr={abrirKr} />
      <OKRPainelBI open={biOpen} onClose={() => setBiOpen(false)} />
      <OKRAcoesPorData
        open={acoesDataOpen}
        onOpenChange={(o) => { setAcoesDataOpen(o); if (!o) fetchAll(); }}
        acoes={acoes.filter((a) => !keyResults.some((k) => k.id === a.key_result_id && krCancelado(k)))}
        keyResults={keyResults}
        onStatusChanged={(id, status) => { setAcoes((prev) => prev.map((a) => (a.id === id ? { ...a, status } : a))); setTimeout(() => fetchAll(), 600); }}
      />
      <ImportarPlanilhaDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={fetchAll}
        userId={user?.id}
      />


      {/* Filtros */}
      <Card className="mb-4">
        <CardContent className="pt-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <Label className="text-xs text-muted-foreground mb-1 block">Buscar por KR</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={searchKr}
                  onChange={(e) => setSearchKr(e.target.value)}
                  placeholder="Ex: KR1.1, resultado..."
                  className="pl-9"
                />
              </div>
            </div>
            <div className="flex-1 min-w-[180px]">
              <Label className="text-xs text-muted-foreground mb-1 block">Líder</Label>
              <Select value={filterLider} onValueChange={setFilterLider}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {lideresOptions.map((l) => (
                    <SelectItem key={l} value={l}>{l}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex-1 min-w-[180px]">
              <Label className="text-xs text-muted-foreground mb-1 block">Responsável pela ação</Label>
              <Select value={filterResponsavelAcao} onValueChange={setFilterResponsavelAcao}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {responsaveisAcaoOptions.map((r) => (
                    <SelectItem key={r} value={r}>{r}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex-1 min-w-[180px]">
              <Label className="text-xs text-muted-foreground mb-1 block">Diretoria</Label>
              <Select
                value={filterDiretoria}
                onValueChange={(v) => {
                  setFilterDiretoria(v);
                  setFilterEquipe('all');
                }}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas</SelectItem>
                  {DIRETORIAS.map((d) => (
                    <SelectItem key={d} value={d}>{d}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex-1 min-w-[180px]">
              <Label className="text-xs text-muted-foreground mb-1 block">Equipe</Label>
              <Select value={filterEquipe} onValueChange={setFilterEquipe}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {equipesOptions.map((e) => (
                    <SelectItem key={e} value={e}>{e}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {totalCancelados > 0 && (
              <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer select-none">
                <Checkbox checked={mostrarCancelados} onCheckedChange={(v) => setMostrarCancelados(v === true)} />
                Mostrar KRs cancelados ({totalCancelados})
              </label>
            )}
            {hasActiveFilters && (
              <Button variant="outline" size="sm" onClick={clearFilters}>
                <X className="h-3 w-3 mr-1" /> Limpar filtros
              </Button>
            )}
          </div>
          {hasActiveFilters && (
            <p className="text-xs text-muted-foreground mt-2">
              Mostrando {filteredObjetivos.length} objetivo(s) · {filteredKrs.length} KR(s)
            </p>
          )}
        </CardContent>
      </Card>

      {filteredObjetivos.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          {objetivos.length === 0 ? 'Nenhum objetivo cadastrado' : 'Nenhum resultado para os filtros aplicados'}
        </div>
      ) : (
        <Accordion
          type="multiple"
          className="space-y-4"
          value={effectiveOpenObjetivos}
          onValueChange={hasActiveFilters ? undefined : setOpenObjetivos}
        >
          {filteredObjetivos.map((obj) => {
            const krs = filteredKrs.filter(kr => kr.objetivo_id === obj.id);
            return (
              <AccordionItem key={obj.id} value={obj.id} className="border rounded-lg bg-card">
                <AccordionTrigger className="px-4 py-3 hover:no-underline">
                  <div className="flex items-center gap-3 flex-1 text-left">
                    <Target className="h-5 w-5 text-primary shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-foreground">{obj.objetivo}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        Ciclo: {obj.ciclo} · Responsável: {obj.responsavel || '—'} · KRs: {krs.filter((k) => !krCancelado(k)).length}
                        {krs.some(krCancelado) && ` (+ ${krs.filter(krCancelado).length} cancelado${krs.filter(krCancelado).length > 1 ? 's' : ''})`}
                      </div>
                    </div>
                    <StatusBadge status={obj.status || ''} />
                  </div>
                </AccordionTrigger>
                <AccordionContent className="px-4 pb-4">
                  {/* Objetivo actions */}
                  <div className="flex gap-2 mb-4">
                    <Button size="sm" variant="outline" onClick={() => handleEditObj(obj)}>
                      <Pencil className="h-3 w-3 mr-1" /> Editar Objetivo
                    </Button>
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => handleDeleteObj(obj.id)}>
                      <Trash2 className="h-3 w-3 mr-1" /> Excluir
                    </Button>
                    <Button size="sm" onClick={() => handleAddKr(obj.id)}>
                      <Plus className="h-3 w-3 mr-1" /> Novo KR
                    </Button>
                  </div>

                  {obj.observacoes && (
                    <p className="text-sm text-muted-foreground mb-4">📝 {obj.observacoes}</p>
                  )}

                  {/* Key Results */}
                  {krs.length === 0 ? (
                    <p className="text-sm text-muted-foreground italic">Nenhum Key Result cadastrado para este objetivo.</p>
                  ) : (
                    <div className="space-y-4">
                      {krs.map((kr) => {
                        const krAcoes = filterResponsavelAcao !== 'all'
                          ? filteredAcoes.filter(a => a.key_result_id === kr.id)
                          : getAcoesForKr(kr.id);
                        const cancelado = krCancelado(kr);
                        return (
                          <Card
                            key={kr.id}
                            id={`kr-card-${kr.id}`}
                            className={`border-l-4 scroll-mt-20 transition-shadow duration-500 ${cancelado ? 'border-l-muted-foreground/40 bg-muted/40' : 'border-l-primary/50'} ${krDestaque === kr.id ? 'ring-2 ring-primary ring-offset-2' : ''}`}
                          >
                            <CardHeader className="pb-2">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <CardTitle className={`text-sm font-semibold ${cancelado ? 'text-muted-foreground' : ''}`}>
                                    {kr.codigo && <span className={`mr-2 ${cancelado ? 'line-through' : 'text-primary'}`}>{kr.codigo}</span>}
                                    <span className={cancelado ? 'line-through decoration-muted-foreground/60' : ''}>{kr.kr}</span>
                                  </CardTitle>
                                  {kr.tipo && <span className="text-xs text-muted-foreground">{kr.tipo}</span>}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {cancelado ? (
                                    <span className="status-badge bg-muted-foreground/15 text-muted-foreground inline-flex items-center gap-1"><Ban className="h-3 w-3" />Cancelado</span>
                                  ) : (
                                    <StatusBadge status={kr.status || ''} />
                                  )}
                                  <Button size="icon" variant="ghost" className="h-7 w-7" title="Editar" onClick={() => handleEditKr(kr)}>
                                    <Pencil className="h-3 w-3" />
                                  </Button>
                                  {cancelado ? (
                                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" title="Reativar KR" onClick={() => setKrParaReativar(kr)}>
                                      <RotateCcw className="h-3 w-3 mr-1" /> Reativar
                                    </Button>
                                  ) : (
                                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" title="Cancelar KR (fica registrado)" onClick={() => abrirCancelamento(kr)}>
                                      <Ban className="h-3 w-3 mr-1" /> Cancelar
                                    </Button>
                                  )}
                                  <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" title="Excluir definitivamente" onClick={() => setKrParaExcluir(kr)}>
                                    <Trash2 className="h-3 w-3" />
                                  </Button>
                                </div>
                              </div>
                            </CardHeader>
                            <CardContent className="pt-0">
                              {cancelado && (
                                <div className="mb-3 rounded-md border border-dashed border-muted-foreground/40 bg-background px-3 py-2 text-xs">
                                  <p className="font-medium text-foreground flex items-center gap-1.5">
                                    <Ban className="h-3.5 w-3.5" /> KR cancelado
                                    {kr.cancelado_em && ` em ${new Date(kr.cancelado_em).toLocaleDateString('pt-BR')}`}
                                    {kr.cancelado_por_nome && ` por ${kr.cancelado_por_nome}`}
                                  </p>
                                  {kr.motivo_cancelamento && <p className="mt-1 text-muted-foreground whitespace-pre-line"><span className="font-medium">Motivo:</span> {kr.motivo_cancelamento}</p>}
                                  <p className="mt-1 text-muted-foreground">Não entra nos indicadores do Dashboard Gerencial nem nas Ações por Data.</p>
                                </div>
                              )}
                              {/* KR details grid */}
                              <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-2 text-xs mb-4">
                                {kr.lider && <div><span className="text-muted-foreground">Líder:</span> {kr.lider}</div>}
                                {kr.equipe && <div><span className="text-muted-foreground">Equipe:</span> {kr.equipe}</div>}
                                {kr.periodicidade && <div><span className="text-muted-foreground">Periodicidade:</span> {kr.periodicidade}</div>}
                                {kr.baseline && <div><span className="text-muted-foreground">Baseline:</span> {kr.baseline}</div>}
                                {kr.meta != null && <div><span className="text-muted-foreground">Meta:</span> {kr.meta}</div>}
                                {kr.valor_atual != null && <div><span className="text-muted-foreground">Valor Atual:</span> {kr.valor_atual}</div>}
                                <div className="col-span-full mt-1">
                                  <div className="flex items-center gap-2">
                                    <span className="text-muted-foreground text-xs">Progresso:</span>
                                    <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                                      <div className="h-full bg-primary rounded-full transition-all" style={{ width: `${progressoDoKr(kr, getAcoesForKr(kr.id)).pct}%` }} />
                                    </div>
                                    <span className="text-xs font-medium">{progressoDoKr(kr, getAcoesForKr(kr.id)).pct}%</span>
                                  </div>
                                </div>
                                {kr.fonte_dados && <div><span className="text-muted-foreground">Fonte:</span> {kr.fonte_dados}</div>}
                                {kr.datas_revisao && <div><span className="text-muted-foreground">Revisão:</span> {kr.datas_revisao}</div>}
                              </div>
                              {kr.entregas_esperadas && (
                                <p className="text-xs text-muted-foreground mb-4">
                                  <span className="font-medium">Entregas esperadas:</span> {kr.entregas_esperadas}
                                </p>
                              )}
                              {kr.observacoes && (
                                <div className="mb-4 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 px-3 py-2 text-xs">
                                  <span className="font-medium">📝 Observações:</span>{' '}
                                  <span className="whitespace-pre-line">{kr.observacoes}</span>
                                </div>
                              )}

                              {/* Plano de Ação */}
                              <div className="mt-2">
                                <div className="flex items-center justify-between mb-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenKrs((prev) =>
                                        prev.includes(kr.id) ? prev.filter((id) => id !== kr.id) : [...prev, kr.id]
                                      );
                                    }}
                                    className="flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
                                  >
                                    <ChevronDown
                                      className={`h-3 w-3 transition-transform ${effectiveOpenKrs.includes(kr.id) ? '' : '-rotate-90'}`}
                                    />
                                    <ClipboardList className="h-3 w-3" /> Plano de Ação ({krAcoes.length})
                                  </button>
                                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleAddAcao(kr.id)}>
                                    <Plus className="h-3 w-3 mr-1" /> Ação
                                  </Button>
                                </div>
                                {effectiveOpenKrs.includes(kr.id) && krAcoes.length > 0 && (
                                  <div className="rounded-md border overflow-hidden">
                                    <Table>
                                      <TableHeader>
                                        <TableRow className="text-xs">
                                          <TableHead className="w-10">Nº</TableHead>
                                          <TableHead>Ação</TableHead>
                                          <TableHead className="w-28">Responsável</TableHead>
                                          <TableHead className="w-24">Prazo</TableHead>
                                          <TableHead className="w-28">Status</TableHead>
                                          <TableHead className="w-16"></TableHead>
                                        </TableRow>
                                      </TableHeader>
                                      <TableBody>
                                        {krAcoes.map((acao) => (
                                          <TableRow key={acao.id} className="text-xs">
                                            <TableCell>{acao.numero}</TableCell>
                                            <TableCell>{acao.acao}</TableCell>
                                            <TableCell>{acao.responsavel || '—'}</TableCell>
                                            <TableCell>{fmtDateBr(acao.prazo)}</TableCell>
                                            <TableCell><StatusBadge status={acao.status || ''} /></TableCell>
                                            <TableCell>
                                              <div className="flex gap-1">
                                                <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => handleEditAcao(acao)}>
                                                  <Pencil className="h-3 w-3" />
                                                </Button>
                                                <Button size="icon" variant="ghost" className="h-6 w-6 text-destructive" onClick={() => handleDeleteAcao(acao.id)}>
                                                  <Trash2 className="h-3 w-3" />
                                                </Button>
                                              </div>
                                            </TableCell>
                                          </TableRow>
                                        ))}
                                      </TableBody>
                                    </Table>
                                  </div>
                                )}
                              </div>
                            </CardContent>
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </AccordionContent>
              </AccordionItem>
            );
          })}
        </Accordion>
      )}

      {/* Dialog: Objetivo */}
      <FormDialog open={objDialogOpen} onOpenChange={setObjDialogOpen} title={editingObjId ? 'Editar Objetivo' : 'Novo Objetivo'} onSubmit={handleSubmitObj} loading={saving}>
        <div className="grid gap-4">
          <div>
            <Label>Objetivo *</Label>
            <Input value={objForm.objetivo} onChange={(e) => setObjForm({ ...objForm, objetivo: e.target.value })} placeholder="Descreva o objetivo" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Ciclo *</Label>
              <Select value={objForm.ciclo} onValueChange={(v) => setObjForm({ ...objForm, ciclo: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="2025.1">2025.1</SelectItem>
                  <SelectItem value="2025.2">2025.2</SelectItem>
                  <SelectItem value="2026.1">2026.1</SelectItem>
                  <SelectItem value="2026.2">2026.2</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Status</Label>
              <Select value={objForm.status} onValueChange={(v) => setObjForm({ ...objForm, status: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Em andamento">Em andamento</SelectItem>
                  <SelectItem value="Concluído">Concluído</SelectItem>
                  <SelectItem value="Atrasado">Atrasado</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div>
            <Label>Responsável</Label>
            <Input value={objForm.responsavel} onChange={(e) => setObjForm({ ...objForm, responsavel: e.target.value })} />
          </div>
          <div>
            <Label>Observações</Label>
            <Textarea value={objForm.observacoes} onChange={(e) => setObjForm({ ...objForm, observacoes: e.target.value })} />
          </div>
          <div>
            <Label>Observação da Reunião</Label>
            <Textarea value={objForm.observacao_reuniao} onChange={(e) => setObjForm({ ...objForm, observacao_reuniao: e.target.value })} />
          </div>
        </div>
      </FormDialog>

      {/* Dialog: Key Result */}
      <FormDialog open={krDialogOpen} onOpenChange={setKrDialogOpen} title={editingKrId ? 'Editar Key Result' : 'Nova Ficha de KR'} onSubmit={handleSubmitKr} loading={saving}>
        <div className="grid gap-4 max-h-[60vh] overflow-y-auto pr-2">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Código (ex: KR1.1)</Label>
              <Input value={krForm.codigo} onChange={(e) => setKrForm({ ...krForm, codigo: e.target.value })} placeholder="KR1.1" />
            </div>
            <div>
              <Label>Tipo</Label>
              <Select value={krForm.tipo} onValueChange={(v) => setKrForm({ ...krForm, tipo: v })}>
                <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Entrega/Implementação">Entrega/Implementação</SelectItem>
                  <SelectItem value="Resultado">Resultado</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div>
            <Label>Descrição do KR *</Label>
            <Textarea value={krForm.kr} onChange={(e) => setKrForm({ ...krForm, kr: e.target.value })} placeholder="Descreva o resultado-chave" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Líder</Label>
              <Input value={krForm.lider} onChange={(e) => setKrForm({ ...krForm, lider: e.target.value })} />
            </div>
            <div>
              <Label>Responsável</Label>
              <Input value={krForm.responsavel} onChange={(e) => setKrForm({ ...krForm, responsavel: e.target.value })} />
            </div>
          </div>
          <div>
            <Label>Equipe</Label>
            <Input value={krForm.equipe} onChange={(e) => setKrForm({ ...krForm, equipe: e.target.value })} placeholder="Membros da equipe" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Meta</Label>
              <Input type="number" value={krForm.meta} onChange={(e) => setKrForm({ ...krForm, meta: e.target.value })} />
            </div>
            <div>
              <Label>Valor Atual</Label>
              <Input type="number" value={krForm.valor_atual} onChange={(e) => setKrForm({ ...krForm, valor_atual: e.target.value })} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">ℹ️ O % de progresso é calculado automaticamente com base na conclusão das ações do plano de ação.</p>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Periodicidade</Label>
              <Select value={krForm.periodicidade} onValueChange={(v) => setKrForm({ ...krForm, periodicidade: v })}>
                <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Mensal">Mensal</SelectItem>
                  <SelectItem value="Bimestral">Bimestral</SelectItem>
                  <SelectItem value="Trimestral">Trimestral</SelectItem>
                  <SelectItem value="Semestral">Semestral</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Status</Label>
              {krForm.status === 'Cancelado' ? (
                <p className="text-sm text-muted-foreground h-10 flex items-center">Cancelado — use “Reativar” no card do KR.</p>
              ) : (
                <Select value={krForm.status} onValueChange={(v) => setKrForm({ ...krForm, status: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Em andamento">Em andamento</SelectItem>
                    <SelectItem value="Concluído">Concluído</SelectItem>
                    <SelectItem value="Atrasado">Atrasado</SelectItem>
                    <SelectItem value="A iniciar">A iniciar</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>
          <div>
            <Label>Baseline</Label>
            <Input value={krForm.baseline} onChange={(e) => setKrForm({ ...krForm, baseline: e.target.value })} placeholder="Valor de referência inicial" />
          </div>
          <div>
            <Label>Fonte de Dados</Label>
            <Input value={krForm.fonte_dados} onChange={(e) => setKrForm({ ...krForm, fonte_dados: e.target.value })} />
          </div>
          <div>
            <Label>Entregas Finais Esperadas</Label>
            <Textarea value={krForm.entregas_esperadas} onChange={(e) => setKrForm({ ...krForm, entregas_esperadas: e.target.value })} />
          </div>
          <div>
            <Label>Datas de Revisão</Label>
            <Input value={krForm.datas_revisao} onChange={(e) => setKrForm({ ...krForm, datas_revisao: e.target.value })} placeholder="Ex: Mar, Jun, Set" />
          </div>
          <div>
            <Label>Observações</Label>
            <Textarea
              value={krForm.observacoes}
              onChange={(e) => setKrForm({ ...krForm, observacoes: e.target.value })}
              placeholder="Contexto, combinados de reunião, pendências, mudanças de escopo…"
              rows={3}
            />
          </div>
        </div>
      </FormDialog>

      {/* Dialog: Cancelar KR */}
      <Dialog open={!!krParaCancelar} onOpenChange={(o) => { if (!o && !cancelando) setKrParaCancelar(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancelar KR</DialogTitle>
            <DialogDescription>
              {krParaCancelar && <><strong>{krParaCancelar.codigo || 'KR'}</strong> — {krParaCancelar.kr}<br /></>}
              O KR não é excluído: fica registrado no Hub como <strong>cancelado</strong>, com o motivo, a data e quem cancelou, e sai dos indicadores do Dashboard. Dá para reativar depois.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="data-cancelamento">Data da retirada</Label>
            <Input
              id="data-cancelamento"
              type="date"
              className="w-44"
              max={hojeIso()}
              value={dataCancelamento}
              onChange={(e) => setDataCancelamento(e.target.value || hojeIso())}
            />
            <p className="text-xs text-muted-foreground">Deixe hoje, ou informe quando o KR foi de fato retirado.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="motivo-cancelamento">Motivo do cancelamento *</Label>
            <Textarea
              id="motivo-cancelamento"
              rows={4}
              value={motivoCancelamento}
              onChange={(e) => setMotivoCancelamento(e.target.value)}
              placeholder="Ex.: Exclusão solicitada pela Diretoria na reunião de 18/11 — KR incorporado ao KR2.3."
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setKrParaCancelar(null)} disabled={cancelando}>Voltar</Button>
            <Button onClick={confirmarCancelamento} disabled={cancelando}>
              {cancelando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Ban className="h-4 w-4 mr-2" />}
              Cancelar KR
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Excluir KR (definitivo) */}
      <Dialog open={!!krParaExcluir} onOpenChange={(o) => { if (!o) setKrParaExcluir(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Excluir KR definitivamente?</DialogTitle>
            <DialogDescription>
              {krParaExcluir && <><strong>{krParaExcluir.codigo || 'KR'}</strong> — {krParaExcluir.kr}<br /></>}
              A exclusão apaga o KR e todas as ações do plano, sem deixar registro. Se a exclusão foi pedida mas vocês querem manter o histórico, use <strong>Cancelar KR</strong>.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setKrParaExcluir(null)}>Voltar</Button>
            {krParaExcluir && !krCancelado(krParaExcluir) && (
              <Button variant="secondary" onClick={() => { const k = krParaExcluir; setKrParaExcluir(null); abrirCancelamento(k); }}>
                <Ban className="h-4 w-4 mr-2" /> Cancelar KR em vez disso
              </Button>
            )}
            <Button variant="destructive" onClick={() => { const id = krParaExcluir!.id; setKrParaExcluir(null); handleDeleteKr(id); }}>
              <Trash2 className="h-4 w-4 mr-2" /> Excluir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Reativar KR */}
      <Dialog open={!!krParaReativar} onOpenChange={(o) => { if (!o && !cancelando) setKrParaReativar(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reativar KR?</DialogTitle>
            <DialogDescription>
              {krParaReativar && <><strong>{krParaReativar.codigo || 'KR'}</strong> volta para o status “{krParaReativar.status_anterior || 'Em andamento'}” e para os indicadores. O registro do cancelamento (data, autor e motivo) é guardado nas Observações do KR.</>}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setKrParaReativar(null)} disabled={cancelando}>Voltar</Button>
            <Button onClick={confirmarReativacao} disabled={cancelando}>
              {cancelando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RotateCcw className="h-4 w-4 mr-2" />}
              Reativar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Ação */}
      <FormDialog open={acaoDialogOpen} onOpenChange={setAcaoDialogOpen} title={editingAcaoId ? 'Editar Ação' : 'Nova Ação'} onSubmit={handleSubmitAcao} loading={saving}>
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Nº</Label>
              <Input type="number" value={acaoForm.numero} onChange={(e) => setAcaoForm({ ...acaoForm, numero: e.target.value })} />
            </div>
            <div>
              <Label>Status</Label>
              <Select value={acaoForm.status} onValueChange={(v) => setAcaoForm({ ...acaoForm, status: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="A iniciar">A iniciar</SelectItem>
                  <SelectItem value="Em andamento">Em andamento</SelectItem>
                  <SelectItem value="Concluído">Concluído</SelectItem>
                  <SelectItem value="Atrasado">Atrasado</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div>
            <Label>Descrição da Ação *</Label>
            <Textarea value={acaoForm.acao} onChange={(e) => setAcaoForm({ ...acaoForm, acao: e.target.value })} placeholder="Descreva a ação" />
          </div>
          <div>
            <Label>Responsável</Label>
            <Input value={acaoForm.responsavel} onChange={(e) => setAcaoForm({ ...acaoForm, responsavel: e.target.value })} />
          </div>
          <div>
            <Label>Prazo</Label>
            <Input type="date" value={acaoForm.prazo} onChange={(e) => setAcaoForm({ ...acaoForm, prazo: e.target.value })} />
          </div>
        </div>
      </FormDialog>
    </MainLayout>
  );
}
