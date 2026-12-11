import { useCallback, useEffect, useState } from 'react';
import {
  Line,
  LineChart,
  Area,
  ComposedChart,
  Bar,
  BarChart,
  ReferenceLine,
  CartesianGrid,
  XAxis,
  YAxis,
  Scatter,
} from 'recharts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ChartContainer, ChartTooltip, ChartTooltipContent, ChartLegend, ChartLegendContent, type ChartConfig } from '@/components/ui/chart';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { AlertTriangle, FlaskConical, Loader2, Play, StickyNote, TrendingUp, Trash2 } from 'lucide-react';
import LaboratorioView, { type Laboratorio } from '@/components/previsao/LaboratorioView';
import { useAuth } from '@/hooks/useAuth';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import MetaVsProjecaoView from '@/components/previsao/MetaVsProjecaoView';
import {
  MarcadorNota, NotasExplicativasView, NotasHubProvider, TooltipNotas, notasDoMes, useNotasArrecadacao,
} from '@/components/previsao/NotasExplicativas';
import GraficoRolavel, { tetoEixo } from '@/components/previsao/GraficoRolavel';
import RealVsPrevistoView, { montarSerieReal, type LinhaSerieReal, type SerieReal } from '@/components/previsao/RealVsPrevistoView';

// ---------------------------------------------------------------------------
// Tela de resultado do motor de previsao multi-modelo (Naive Sazonal,
// SARIMAX padronizado, Random Forest), rodando as 3 categorias fixas
// (Judicial, Extra Judicial, Rendimento). Dispara uma execucao via
// previsao-disparar -> GitHub Actions roda scripts/forecast.py -> o
// resultado inteiro volta em previsao_execucoes.resultado (jsonb), gravado
// pela previsao-callback. Aqui so lemos/exibimos; nenhuma logica de
// modelagem existe neste arquivo.
// ---------------------------------------------------------------------------

// Paleta categorica validada (dataviz skill) - ordem fixa, nunca ciclada.
const COR_REAL = '#0b0b0b';
const COR_NAIVE = '#eda100'; // slot 4 amarelo
const COR_SARIMAX = '#2a78d6'; // slot 1 azul
const COR_RF = '#eb6834'; // slot 2 laranja
const COR_CONSERVADOR = '#eda100'; // slot 4 amarelo
const COR_BASE = '#2a78d6'; // slot 1 azul
const COR_OTIMISTA = '#1baf7a'; // slot 3 agua
// Cores pro comparativo entre categorias (slots 5/6/7) - deliberadamente
// diferentes das cores usadas pra comparar modelos/cenarios acima, pra nao
// confundir os dois contextos.
const PALETA_CATEGORIA = ['#4a3aa7', '#e87ba4', '#008300']; // violeta, magenta, verde

interface Metricas {
  mae: number;
  mape: number;
  rmse: number;
  r2: number | null;
}

interface Coeficiente {
  termo: string;
  e_exogena: boolean;
  coeficiente: number;
  erro_padrao: number;
  estatistica_z: number;
  p_valor: number;
  significante_5pct: boolean;
}

interface Importancia {
  variavel: string;
  importancia_pct_inc_mse: number;
}

interface ModeloResultado {
  nome: string;
  descricao: string;
  previsao_teste: Record<string, number | null>;
  metricas: Metricas;
  ranking_mape: number;
  coeficientes?: Coeficiente[];
  importancia_variaveis?: Importancia[];
  ordem?: [number, number, number, number, number, number, number] | null;
}

interface DieboldMariano {
  estatistica: number | null;
  p_valor: number | null;
  conclusao: string;
}

interface Cenario {
  taxa_crescimento_anual: number;
  previsao: Record<string, number>;
  intervalo_confianca_95: Record<string, [number, number]>;
}

interface TesteDiagnostico {
  estatistica: number;
  p_valor: number;
  conclusao: string;
  lags?: number;
}

interface DiagnosticoResiduos {
  n_observacoes: number;
  ljung_box: TesteDiagnostico | null;
  shapiro_wilk: TesteDiagnostico | null;
}

interface JanelaRobustez {
  origem_teste: string;
  vencedor: string;
  metricas: Record<string, Metricas>;
}

interface ValidacaoRobustez {
  n_janelas: number;
  janelas: JanelaRobustez[];
  resumo_por_modelo: Record<string, { mape_medio: number; mape_desvio: number; n_janelas: number }>;
  vencedor_por_janela: string[];
  vencedor_estavel: boolean;
}

interface EstatisticasDescritivas {
  media: number;
  mediana: number;
  desvio_padrao: number;
  minimo: number;
  maximo: number;
  coeficiente_variacao: number | null;
}

interface AcfPacfPonto {
  lag: number;
  valor: number;
}

interface AnaliseDescritiva {
  estatisticas: EstatisticasDescritivas;
  stl: {
    tendencia: Record<string, number | null>;
    sazonalidade_log: Record<string, number | null>;
    residuo_log: Record<string, number | null>;
  } | null;
  acf: AcfPacfPonto[] | null;
  pacf: AcfPacfPonto[] | null;
  limite_significancia_95pct: number | null;
  kpss: TesteDiagnostico | null;
}

export interface CategoriaResultado {
  categoria: string;
  alvo: string;
  variaveis_exogenas: string[];
  meses_teste: number;
  horizonte_meses: number;
  historico: Record<string, number | null>;
  // Campos abaixo foram adicionados nas Fases 2/3/4 (02/10/2026) - opcionais
  // porque execucoes salvas antes dessa data nao tem esses campos no JSON
  // gravado em previsao_execucoes.resultado.
  variaveis_historico?: Record<string, Record<string, number | null>>;
  modelos: {
    naive_sazonal: ModeloResultado;
    sarimax: ModeloResultado;
    random_forest?: ModeloResultado;
  };
  diebold_mariano_sarimax_vs_rf: DieboldMariano | null;
  modelo_vencedor_mape: string;
  diagnostico_residuos_vencedor?: DiagnosticoResiduos;
  validacao_robustez?: ValidacaoRobustez | null;
  analise_descritiva?: AnaliseDescritiva;
  cenarios_futuros: Record<string, Cenario>;
  projecao_cenario_modelo?: string;
  /** Presente quando o horizonte passou de 18 meses (extensao por taxa anual). */
  longo_prazo?: {
    inicio: string;
    meses_modelo: number;
    taxas_anuais: { conservador: number; base: number; otimista: number };
    descricao: string;
  };
  projecao_usa_modelo_vencedor?: boolean;
  nota_consistencia_vencedor?: string;
}

export interface ResultadoPrevisao {
  meses_teste: number;
  horizonte_meses: number;
  categorias: Record<string, CategoriaResultado>;
  /** Laboratorio de Modelos (26/11/2026): projecao desafiante, nao oficial. */
  laboratorio?: Laboratorio;
}

interface Execucao {
  id: string;
  status: string;
  meses_teste: number;
  horizonte_meses: number;
  created_at: string;
  concluido_em: string | null;
  erro: string | null;
}

const NOME_MODELO_COR: Record<string, string> = {
  naive_sazonal: COR_NAIVE,
  sarimax: COR_SARIMAX,
  random_forest: COR_RF,
};

function formatBRL(v: number | null | undefined) {
  if (v === null || v === undefined) return '—';
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
}

const NOME_MODELO_PROJECAO: Record<string, string> = {
  sarimax: 'SARIMAX',
  random_forest: 'Random Forest',
  naive_sazonal: 'Naive Sazonal',
};

// Total previsto por ano civil (13/11/2026), por cenario. O primeiro ano
// costuma ser parcial (a projecao comeca no mes seguinte ao fim do
// historico), entao cada linha diz quais meses foram previstos e quanto ja
// e realizado no historico daquele ano - "fechamento" = realizado + base.
const MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
interface TotalAno {
  ano: string;
  meses: string;
  nMeses: number;
  conservador: number;
  base: number;
  otimista: number;
  realizado: number;
  nRealizado: number;
}
function totaisPorAno(dados: CategoriaResultado): TotalAno[] {
  const cen = dados.cenarios_futuros;
  const base = cen.base?.previsao ?? {};
  const anos = Array.from(new Set(Object.keys(base).map((m) => m.slice(0, 4)))).sort();
  return anos.map((ano) => {
    const meses = Object.keys(base).filter((m) => m.startsWith(ano)).sort();
    const soma = (nome: 'conservador' | 'base' | 'otimista') =>
      meses.reduce((t, m) => t + (cen[nome]?.previsao?.[m] ?? 0), 0);
    const histAno = Object.entries(dados.historico).filter(([m, v]) => m.startsWith(ano) && v !== null);
    const mi = (m: string) => MESES_ABREV[parseInt(m.slice(5, 7), 10) - 1];
    return {
      ano,
      meses: meses.length === 12 ? 'jan–dez' : `${mi(meses[0])}–${mi(meses[meses.length - 1])}`,
      nMeses: meses.length,
      conservador: soma('conservador'),
      base: soma('base'),
      otimista: soma('otimista'),
      realizado: histAno.reduce((t, [, v]) => t + (v ?? 0), 0),
      nRealizado: histAno.length,
    };
  });
}

function formatPct(v: number | null | undefined) {
  if (v === null || v === undefined) return '—';
  return `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
}

function formatOrdem(ordem: ModeloResultado['ordem']) {
  if (!ordem || ordem.length !== 7) return null;
  const [p, d, q, P, D, Q, m] = ordem;
  return `(${p},${d},${q})(${P},${D},${Q})${m}`;
}

function formatMes(chaveISO: string) {
  const [ano, mes] = chaveISO.split('-');
  const nomes = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return `${nomes[parseInt(mes, 10) - 1]}/${ano.slice(2)}`;
}

// Execucao 'pendente'/'executando' ha mais de 10 min (um run normal leva
// 1-3 min) e tratada como travada: nao bloqueia o botao nem o polling, e
// pode ser excluida. Acontecia quando o disparo no GitHub falhava antes do
// fix de 12/11 (a execucao nunca era marcada como erro).
const LIMITE_TRAVADA_MS = 10 * 60 * 1000;
function estaTravada(e: { status: string; created_at: string }) {
  return ['pendente', 'executando'].includes(e.status) && Date.now() - new Date(e.created_at).getTime() > LIMITE_TRAVADA_MS;
}
function emAndamento(e: { status: string; created_at: string }) {
  return ['pendente', 'executando'].includes(e.status) && !estaTravada(e);
}

function statusBadge(status: string) {
  switch (status) {
    case 'concluido':
      return <Badge className="bg-green-600 hover:bg-green-600">Concluído</Badge>;
    case 'erro':
      return <Badge variant="destructive">Erro</Badge>;
    case 'executando':
      return <Badge variant="secondary"><Loader2 className="mr-1 h-3 w-3 animate-spin" />Executando</Badge>;
    default:
      return <Badge variant="outline">Pendente</Badge>;
  }
}

export default function PrevisaoResultados() {
  const { toast } = useToast();
  const { isAdmin } = useAuth();
  // Execucao que o admin pediu pra excluir (abre a confirmacao).
  const [paraExcluir, setParaExcluir] = useState<Execucao | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const [execucoes, setExecucoes] = useState<Execucao[]>([]);
  const [execucaoSelecionadaId, setExecucaoSelecionadaId] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoPrevisao | null>(null);
  const [carregandoResultado, setCarregandoResultado] = useState(false);
  const [disparando, setDisparando] = useState(false);
  // 10 = backtest em jan-out/2026: o modelo treina ate dez/2025 e "preve"
  // 2026, que e comparado com o realizado (a base vai ate out/2026).
  const [mesesTeste, setMesesTeste] = useState(10);
  // 74 meses = nov/2026 a dez/2032 (historico do motor termina em out/2026
  // desde a atualizacao da base de 13/11/2026).
  const [horizonteMeses, setHorizonteMeses] = useState(74);
  // Crescimento nominal anual (cenario base) depois dos 18 primeiros meses.
  const [taxaLongoPrazo, setTaxaLongoPrazo] = useState(6);
  // Realizado (aba Consolidado importada em "Importar dados") pra aba Real x Previsto.
  const [serieReal, setSerieReal] = useState<SerieReal | null>(null);
  const [carregandoReal, setCarregandoReal] = useState(true);
  const [erroReal, setErroReal] = useState<string | null>(null);

  useEffect(() => {
    const buscar = (colunas: string) =>
      supabase.from('previsao_serie_historica').select(colunas).gte('data', '2025-01-01').order('data');
    (async () => {
      // Tenta com a coluna da restituicao (migration de 13/11); se o banco
      // ainda nao tiver a coluna, busca sem ela em vez de quebrar a aba.
      let { data, error } = await buscar('data, tipo_judicial, tipo_extra_judicial, tipo_rendimento, extra_judicial_restituicao');
      if (error && /extra_judicial_restituicao/.test(error.message)) {
        ({ data, error } = await buscar('data, tipo_judicial, tipo_extra_judicial, tipo_rendimento'));
      }
      if (error) setErroReal(error.message);
      else setSerieReal(montarSerieReal((data || []) as unknown as LinhaSerieReal[]));
      setCarregandoReal(false);
    })();
  }, []);

  const carregarExecucoes = useCallback(async () => {
    const { data, error } = await supabase
      .from('previsao_execucoes')
      .select('id, status, meses_teste, horizonte_meses, created_at, concluido_em, erro')
      .order('created_at', { ascending: false })
      .limit(10);
    if (!error && data) {
      setExecucoes(data as Execucao[]);
      if (!execucaoSelecionadaId && data.length > 0) {
        setExecucaoSelecionadaId(data[0].id);
      }
    }
  }, [execucaoSelecionadaId]);

  useEffect(() => {
    carregarExecucoes();
  }, [carregarExecucoes]);

  // Enquanto houver execucao pendente/executando, faz polling a cada 8s
  useEffect(() => {
    const temPendente = execucoes.some(emAndamento);
    if (!temPendente) return;
    const intervalo = setInterval(carregarExecucoes, 8000);
    return () => clearInterval(intervalo);
  }, [execucoes, carregarExecucoes]);

  useEffect(() => {
    if (!execucaoSelecionadaId) {
      setResultado(null);
      return;
    }
    const execucao = execucoes.find((e) => e.id === execucaoSelecionadaId);
    if (!execucao || execucao.status !== 'concluido') {
      setResultado(null);
      return;
    }
    setCarregandoResultado(true);
    supabase
      .from('previsao_execucoes')
      .select('resultado')
      .eq('id', execucaoSelecionadaId)
      .single()
      .then(({ data, error }) => {
        setCarregandoResultado(false);
        const row = data as { resultado?: unknown } | null;
        if (!error && row?.resultado) {
          setResultado(row.resultado as ResultadoPrevisao);
        }
      });
  }, [execucaoSelecionadaId, execucoes]);

  const handleDisparar = async () => {
    setDisparando(true);
    try {
      const { data, error } = await supabase.functions.invoke('previsao-disparar', {
        body: { meses_teste: mesesTeste, horizonte_meses: horizonteMeses, taxa_longo_prazo: taxaLongoPrazo / 100 },
      });
      if (error) {
        // FunctionsHttpError so diz "non-2xx": a mensagem real (ex. erro do
        // GitHub ao disparar o workflow) vem no corpo da resposta.
        let detalhe = String(error);
        const ctx = (error as { context?: Response }).context;
        if (ctx && typeof ctx.json === 'function') {
          const corpo = await ctx.clone().json().catch(() => null);
          if (corpo?.error) detalhe = `${corpo.error} (HTTP ${ctx.status})`;
        }
        throw new Error(detalhe);
      }
      toast({ title: 'Previsão disparada', description: 'Rodando as 3 categorias com os 3 modelos no GitHub Actions (1-3 min).' });
      setExecucaoSelecionadaId(data?.execucao_id ?? null);
      await carregarExecucoes();
    } catch (err) {
      toast({ title: 'Falha ao disparar', description: err instanceof Error ? err.message : String(err), variant: 'destructive' });
      // A execucao pode ter sido registrada antes da falha (ficou 'erro' com o detalhe)
      carregarExecucoes();
    } finally {
      setDisparando(false);
    }
  };

  const excluirExecucao = async () => {
    if (!paraExcluir) return;
    setExcluindo(true);
    // .select() devolve as linhas apagadas: lista vazia = RLS bloqueou
    // (usuario sem permissao ou migration de DELETE ainda nao aplicada).
    const { data, error } = await supabase.from('previsao_execucoes').delete().eq('id', paraExcluir.id).select('id');
    setExcluindo(false);
    if (error || !data || data.length === 0) {
      toast({
        title: 'Não foi possível excluir',
        description: error?.message ?? 'Sem permissão para excluir. A permissão de exclusão precisa estar aplicada no banco.',
        variant: 'destructive',
      });
      return;
    }
    toast({ title: 'Previsão excluída', description: new Date(paraExcluir.created_at).toLocaleString('pt-BR') });
    const restantes = execucoes.filter((e) => e.id !== paraExcluir.id);
    setExecucoes(restantes);
    if (execucaoSelecionadaId === paraExcluir.id) {
      setExecucaoSelecionadaId(restantes.find((e) => e.status === 'concluido')?.id ?? null);
    }
    setParaExcluir(null);
    carregarExecucoes();
  };

  const execucaoEmAndamento = execucoes.some(emAndamento);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><TrendingUp className="h-5 w-5" />Nova previsão</CardTitle>
          <CardDescription>
            Roda as 3 categorias (Judicial, Extra Judicial, Rendimento) com os 3 modelos (Naive Sazonal, SARIMAX, Random Forest) de uma vez, via GitHub Actions.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="meses-teste">Meses de backtest</Label>
            <Input id="meses-teste" type="number" min={6} max={24} className="w-32" value={mesesTeste} onChange={(e) => setMesesTeste(Number(e.target.value))} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="horizonte">Meses futuros a projetar</Label>
            <Input id="horizonte" type="number" min={1} max={120} className="w-32" value={horizonteMeses} onChange={(e) => setHorizonteMeses(Number(e.target.value))} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="taxa-lp">Crescimento a.a. após 18 meses (%)</Label>
            <Input
              id="taxa-lp"
              type="number"
              step={0.5}
              min={-10}
              max={30}
              className="w-32"
              value={taxaLongoPrazo}
              disabled={horizonteMeses <= 18}
              onChange={(e) => setTaxaLongoPrazo(Number(e.target.value))}
            />
          </div>
          <p className="basis-full text-xs text-muted-foreground">
            Os modelos projetam no máximo os 18 primeiros meses (até dez/2027). Depois disso, cada categoria cresce à taxa anual informada no cenário
            base (conservador −3 p.p., otimista +3 p.p.) sobre o padrão mensal do último ano projetado. 74 meses = até dez/2032 (a base vai até out/2026). Padrão 6% ≈ IPCA + 1% real.
          </p>
          <Button onClick={handleDisparar} disabled={disparando || execucaoEmAndamento}>
            {disparando || execucaoEmAndamento ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
            {execucaoEmAndamento ? 'Rodando...' : 'Gerar previsão'}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Execuções recentes</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Disparada em</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Backtest / Horizonte</TableHead>
                <TableHead />
                {isAdmin && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {execucoes.map((e) => (
                <TableRow key={e.id} className={e.id === execucaoSelecionadaId ? 'bg-muted/50' : ''}>
                  <TableCell>{new Date(e.created_at).toLocaleString('pt-BR')}</TableCell>
                  <TableCell>
                    {estaTravada(e) ? (
                      <Badge variant="outline" className="border-amber-400 text-amber-700" title="Não respondeu em 10 min; o disparo provavelmente falhou. Pode excluir.">Travada</Badge>
                    ) : statusBadge(e.status)}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-sm">{e.meses_teste}m / {e.horizonte_meses}m</TableCell>
                  <TableCell>
                    {e.status === 'concluido' && (
                      <Button size="sm" variant={e.id === execucaoSelecionadaId ? 'default' : 'outline'} onClick={() => setExecucaoSelecionadaId(e.id)}>
                        Ver resultado
                      </Button>
                    )}
                    {e.status === 'erro' && e.erro && (
                      <span className="text-xs text-destructive">{e.erro}</span>
                    )}
                  </TableCell>
                  {isAdmin && (
                    <TableCell className="w-10 text-right">
                      {!emAndamento(e) && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          title="Excluir esta previsão"
                          onClick={() => setParaExcluir(e)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
              {execucoes.length === 0 && (
                <TableRow><TableCell colSpan={isAdmin ? 5 : 4} className="text-center text-muted-foreground">Nenhuma execução ainda.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <AlertDialog open={!!paraExcluir} onOpenChange={(aberto) => !aberto && !excluindo && setParaExcluir(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir esta previsão?</AlertDialogTitle>
            <AlertDialogDescription>
              Execução de {paraExcluir ? new Date(paraExcluir.created_at).toLocaleString('pt-BR') : ''} ({paraExcluir?.meses_teste}m de backtest / {paraExcluir?.horizonte_meses}m de horizonte).
              O resultado é apagado de vez e não pode ser recuperado. Se for a previsão mais recente, a API do Power BI e o link público passam a mostrar a anterior.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={excluindo}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={excluindo}
              onClick={(ev) => { ev.preventDefault(); excluirExecucao(); }}
            >
              {excluindo && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {carregandoResultado && (
        <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      )}

      {resultado && (
        <Tabs defaultValue="comparativo">
          <TabsList className="h-auto max-w-full flex-wrap justify-start gap-y-1">
            <TabsTrigger value="comparativo">Comparativo</TabsTrigger>
            <TabsTrigger value="real-previsto">Real × Previsto</TabsTrigger>
            {Object.keys(resultado.categorias).map((cat) => (
              <TabsTrigger key={cat} value={cat}>{cat}</TabsTrigger>
            ))}
            <TabsTrigger value="notas"><StickyNote className="h-3.5 w-3.5 mr-1.5" />Notas Explicativas</TabsTrigger>
            {resultado.laboratorio && <TabsTrigger value="laboratorio"><FlaskConical className="h-3.5 w-3.5 mr-1.5" />Laboratório</TabsTrigger>}
          </TabsList>
          <TabsContent value="comparativo" className="space-y-6">
            <ComparativoCategoriasView categorias={resultado.categorias} />
          </TabsContent>
          <TabsContent value="real-previsto" className="space-y-6">
            <RealVsPrevistoView categorias={resultado.categorias} real={serieReal} carregandoReal={carregandoReal} erroReal={erroReal} />
          </TabsContent>
          {Object.entries(resultado.categorias).map(([cat, dados]) => (
            <TabsContent key={cat} value={cat} className="space-y-6">
              <CategoriaResultadoView dados={dados} />
            </TabsContent>
          ))}
          <TabsContent value="notas">
            <NotasExplicativasView />
          </TabsContent>
          {resultado.laboratorio && (
            <TabsContent value="laboratorio">
              <LaboratorioView lab={resultado.laboratorio} categorias={resultado.categorias} />
            </TabsContent>
          )}
        </Tabs>
      )}
    </div>
  );
}

// Visao comparativa entre as 3 categorias (Fase 4 do roteiro): serie
// historica das 3 sobreposta no mesmo grafico, e um resumo lado a lado dos
// numeros-chave de cada uma (modelo vencedor, MAPE, R², estabilidade entre
// janelas, crescimento e total previsto no cenario base). So usa dados ja
// presentes em `categorias` - nao busca nada novo.
export function ComparativoCategoriasView({ categorias }: { categorias: Record<string, CategoriaResultado> }) {
  const entradas = Object.entries(categorias);

  const corPorCategoria: Record<string, string> = {};
  entradas.forEach(([cat], i) => {
    corPorCategoria[cat] = PALETA_CATEGORIA[i % PALETA_CATEGORIA.length];
  });

  // Uniao de todos os meses do historico das categorias - elas podem ter
  // recortes de historico diferentes (ex. Rendimento comeca depois).
  const todosMeses = Array.from(
    new Set(entradas.flatMap(([, dados]) => Object.keys(dados.historico)))
  ).sort();

  // Notas Explicativas: marcador no topo do mes + texto no tooltip
  const ctxNotas = useNotasArrecadacao();
  const notasMes = (iso: string) => (ctxNotas ? notasDoMes(ctxNotas.notas, iso) : []);
  const yMaxHist = tetoEixo(todosMeses.flatMap((m) => entradas.map(([, d]) => d.historico[m])));
  const dadosHistorico = todosMeses.map((m) => {
    const qtd = notasMes(m).length;
    const linha: Record<string, string | number | null | undefined> = { mes: formatMes(m), iso: m, qtdNotas: qtd, nota: qtd ? yMaxHist * 0.96 : undefined };
    entradas.forEach(([cat, dados]) => {
      linha[cat] = dados.historico[m] ?? null;
    });
    return linha;
  });
  const temNotasHist = dadosHistorico.some((d) => Number(d.qtdNotas) > 0);

  const configHistorico: ChartConfig = Object.fromEntries(
    entradas.map(([cat]) => [cat, { label: cat, color: corPorCategoria[cat] }])
  );

  // Previsao (cenario base) por categoria, com 12 meses de historico real
  // antes pra dar contexto - cada categoria vira UMA linha continua que sai
  // do realizado e entra na projecao, igual o grafico "Projecao de cenarios"
  // de cada categoria isolada, so que sobrepondo as 3.
  const mesesHistRecentesPorCategoria = Object.fromEntries(
    entradas.map(([cat, dados]) => [cat, Object.keys(dados.historico).sort().slice(-12)])
  );
  const todosMesesHistRecentes = Array.from(
    new Set(Object.values(mesesHistRecentesPorCategoria).flat())
  ).sort();
  const todosMesesFuturos = Array.from(
    new Set(entradas.flatMap(([, dados]) => Object.keys(dados.cenarios_futuros.base?.previsao ?? {})))
  ).sort();
  const ultimoMesReal = todosMesesHistRecentes[todosMesesHistRecentes.length - 1];

  const dadosPrevisao = [...todosMesesHistRecentes, ...todosMesesFuturos].map((m) => {
    const linha: Record<string, string | number | null> = { mes: formatMes(m) };
    entradas.forEach(([cat, dados]) => {
      const ehFuturo = todosMesesFuturos.includes(m);
      linha[cat] = ehFuturo ? (dados.cenarios_futuros.base?.previsao[m] ?? null) : (dados.historico[m] ?? null);
    });
    return linha;
  });

  const configPrevisao: ChartConfig = Object.fromEntries(
    entradas.map(([cat, dados]) => {
      const nomeProj = NOME_MODELO_PROJECAO[dados.projecao_cenario_modelo ?? 'sarimax'] ?? dados.projecao_cenario_modelo;
      return [cat, { label: `${cat} (${nomeProj ?? '—'})`, color: corPorCategoria[cat] }];
    })
  );

  // Anos cobertos pela projecao (o primeiro costuma ser parcial).
  const anosHorizonte = entradas.length ? totaisPorAno(entradas[0][1]) : [];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Histórico das 3 categorias</CardTitle>
          <CardDescription>
            Série completa de Judicial, Extra Judicial e Rendimento sobrepostas, pra comparar nível e comportamento ao longo do tempo (não é a previsão - é só o realizado).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChartContainer config={configHistorico} className="h-[340px] w-full">
            <ComposedChart data={dadosHistorico}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="mes" tickLine={false} axisLine={false} minTickGap={40} />
              <YAxis tickLine={false} axisLine={false} width={48} domain={[0, yMaxHist]} tickFormatter={(v) => `${(Number(v) / 1_000_000).toFixed(0)}M`} />
              <ChartTooltip content={(props) => {
                const iso = (props.payload?.[0]?.payload as { iso?: string } | undefined)?.iso;
                return (
                  <div>
                    <ChartTooltipContent active={props.active} label={props.label} payload={props.payload?.filter((p) => p.dataKey !== 'nota')} />
                    {props.active && iso && <TooltipNotas notas={notasMes(iso)} />}
                  </div>
                );
              }} />
              <ChartLegend content={<ChartLegendContent />} />
              {entradas.map(([cat]) => (
                <Line key={cat} type="monotone" dataKey={cat} stroke={corPorCategoria[cat]} strokeWidth={2} dot={false} connectNulls />
              ))}
              {temNotasHist && <Scatter dataKey="nota" shape={<MarcadorNota />} legendType="none" isAnimationActive={false} />}
            </ComposedChart>
          </ChartContainer>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Previsão (cenário base) por categoria</CardTitle>
          <CardDescription>
            Melhor previsão de cada categoria (modelo vencedor no backtest, cenário base) sobreposta, com 12 meses de histórico real antes pra dar contexto. A partir da linha vertical ("Início da previsão") os valores são projeção, não realizado.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChartContainer config={configPrevisao} className="h-[340px] w-full">
            <LineChart data={dadosPrevisao}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="mes" tickLine={false} axisLine={false} minTickGap={40} />
              <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={(v) => `${(Number(v) / 1_000_000).toFixed(0)}M`} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <ChartLegend content={<ChartLegendContent />} />
              {ultimoMesReal && (
                <ReferenceLine
                  x={formatMes(ultimoMesReal)}
                  stroke="hsl(var(--muted-foreground))"
                  strokeDasharray="3 3"
                  label={{ value: 'Início da previsão', position: 'insideTopLeft', fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                />
              )}
              {entradas.map(([cat]) => (
                <Line
                  key={cat}
                  type="monotone"
                  dataKey={cat}
                  stroke={corPorCategoria[cat]}
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                />
              ))}
            </LineChart>
          </ChartContainer>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Resumo por categoria</CardTitle>
          <CardDescription>Números-chave da execução selecionada, lado a lado. &quot;Modelo da projeção&quot; é o que gera os valores futuros; MAPE e R² são desse modelo no teste com os meses já realizados. A última coluna só mostra qual modelo errou menos nesse teste, para comparação.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Categoria</TableHead>
                <TableHead>Modelo da projeção</TableHead>
                <TableHead>MAPE</TableHead>
                <TableHead>R²</TableHead>
                <TableHead>Robustez</TableHead>
                <TableHead>Menor erro no teste (comparação)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entradas.map(([cat, dados]) => {
                const vencedor = dados.modelos[dados.modelo_vencedor_mape as keyof typeof dados.modelos];
                const chaveProj = dados.projecao_cenario_modelo ?? 'sarimax';
                const proj = dados.modelos[chaveProj as keyof typeof dados.modelos] ?? vencedor;
                return (
                  <TableRow key={cat}>
                    <TableCell className="font-medium" style={{ color: corPorCategoria[cat] }}>{cat}</TableCell>
                    <TableCell className="font-semibold">{NOME_MODELO_PROJECAO[chaveProj] ?? chaveProj}</TableCell>
                    <TableCell>{proj ? `${proj.metricas.mape.toFixed(2)}%` : '—'}</TableCell>
                    <TableCell>{proj?.metricas.r2 !== null && proj?.metricas.r2 !== undefined ? proj.metricas.r2.toFixed(3) : '—'}</TableCell>
                    <TableCell>
                      {dados.validacao_robustez ? (
                        dados.validacao_robustez.vencedor_estavel
                          ? <Badge className="bg-green-600 hover:bg-green-600">Estável</Badge>
                          : <Badge variant="destructive">Muda entre janelas</Badge>
                      ) : (
                        <span className="text-muted-foreground text-xs">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{vencedor?.nome ?? '—'}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <MetaVsProjecaoView categorias={categorias} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Total previsto por ano (cenário base)</CardTitle>
          <CardDescription>
            Soma da projeção em cada ano civil, por categoria.
            {entradas[0]?.[1].longo_prazo
              ? ` Até ${formatMes(Object.keys(entradas[0][1].cenarios_futuros.base?.previsao ?? {}).sort()[entradas[0][1].longo_prazo.meses_modelo - 1] ?? '')} vem dos modelos; depois, crescimento de ${formatPct(entradas[0][1].longo_prazo.taxas_anuais.base)} ao ano (taxa de longo prazo).`
              : ''}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ano</TableHead>
                {entradas.map(([cat]) => (
                  <TableHead key={cat} className="text-right" style={{ color: corPorCategoria[cat] }}>{cat}</TableHead>
                ))}
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {anosHorizonte.map((a) => {
                const valores = entradas.map(([, d]) => totaisPorAno(d).find((t) => t.ano === a.ano)?.base ?? 0);
                const lp = entradas[0]?.[1].longo_prazo;
                return (
                  <TableRow key={a.ano}>
                    <TableCell className="font-medium whitespace-nowrap">
                      {a.ano}
                      {a.meses !== 'jan–dez' && <span className="ml-1 text-xs font-normal text-muted-foreground">({a.meses})</span>}
                      {lp && a.ano >= lp.inicio.slice(0, 4) && (
                        <Badge variant="outline" className="ml-2 text-[10px] font-normal border-amber-400 text-amber-700">taxa a.a.</Badge>
                      )}
                    </TableCell>
                    {valores.map((v, i) => (
                      <TableCell key={entradas[i][0]} className="text-right tabular-nums">{formatBRL(v)}</TableCell>
                    ))}
                    <TableCell className="text-right tabular-nums font-semibold">{formatBRL(valores.reduce((t, v) => t + v, 0))}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

export function CategoriaResultadoView({ dados }: { dados: CategoriaResultado }) {
  const meses = Object.keys(dados.historico).sort();
  const mesesTeste = Object.keys(dados.modelos.sarimax.previsao_teste).length;
  const contextoBacktest = meses.slice(-(mesesTeste + 12));

  const dadosBacktest = contextoBacktest.map((m) => ({
    mes: formatMes(m),
    real: dados.historico[m],
    naive: dados.modelos.naive_sazonal.previsao_teste[m] ?? undefined,
    sarimax: dados.modelos.sarimax.previsao_teste[m] ?? undefined,
    random_forest: dados.modelos.random_forest?.previsao_teste[m] ?? undefined,
  }));

  const configBacktest: ChartConfig = {
    real: { label: 'Real', color: COR_REAL },
    naive: { label: 'Naive Sazonal', color: COR_NAIVE },
    sarimax: { label: 'SARIMAX', color: COR_SARIMAX },
    ...(dados.modelos.random_forest ? { random_forest: { label: 'Random Forest', color: COR_RF } } : {}),
  };

  const mesesHistRecentes = meses.slice(-12);
  const mesesFuturos = Object.keys(dados.cenarios_futuros.base?.previsao ?? {}).sort();
  const dadosCenario = [
    ...mesesHistRecentes.map((m) => ({ mes: formatMes(m), real: dados.historico[m] })),
    ...mesesFuturos.map((m) => ({
      mes: formatMes(m),
      conservador: dados.cenarios_futuros.conservador?.previsao[m],
      base: dados.cenarios_futuros.base?.previsao[m],
      otimista: dados.cenarios_futuros.otimista?.previsao[m],
      banda_base: dados.cenarios_futuros.base?.intervalo_confianca_95[m],
    })),
  ];

  const yMaxCenario = tetoEixo(
    dadosCenario.flatMap((d) => [
      'real' in d ? d.real : undefined,
      'otimista' in d ? d.otimista : undefined,
      'banda_base' in d ? d.banda_base?.[1] : undefined,
    ])
  );

  const configCenario: ChartConfig = {
    real: { label: 'Real', color: COR_REAL },
    // Com o Random Forest projetando, a taxa do cenario so afeta as exogenas
    // (o RF quase nao reage) - entao a legenda mostra o deslocamento (±5 p.p.)
    // em vez de sugerir que a arrecadacao cresce aquela taxa.
    conservador: { label: dados.projecao_cenario_modelo === 'random_forest' ? 'Conservador (−5 p.p.)' : `Conservador (${formatPct(dados.cenarios_futuros.conservador?.taxa_crescimento_anual)})`, color: COR_CONSERVADOR },
    base: { label: dados.projecao_cenario_modelo === 'random_forest' ? 'Base (Random Forest)' : `Base (${formatPct(dados.cenarios_futuros.base?.taxa_crescimento_anual)})`, color: COR_BASE },
    otimista: { label: dados.projecao_cenario_modelo === 'random_forest' ? 'Otimista (+5 p.p.)' : `Otimista (${formatPct(dados.cenarios_futuros.otimista?.taxa_crescimento_anual)})`, color: COR_OTIMISTA },
  };

  const modelosOrdenados = Object.entries(dados.modelos).sort((a, b) => a[1].ranking_mape - b[1].ranking_mape);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Alvo: <strong>{dados.alvo}</strong></span>
        {dados.variaveis_exogenas.length > 0 && (
          <span className="text-sm text-muted-foreground">· Exógenas: {dados.variaveis_exogenas.join(', ')}</span>
        )}
        <Badge>Projeção: {NOME_MODELO_PROJECAO[dados.projecao_cenario_modelo ?? 'sarimax'] ?? dados.projecao_cenario_modelo}</Badge>
        <Badge variant="secondary">Menor MAPE no backtest: {dados.modelos[dados.modelo_vencedor_mape as keyof typeof dados.modelos]?.nome}</Badge>
      </div>

      <Tabs defaultValue="previsao">
        <TabsList>
          <TabsTrigger value="previsao">Resultados da previsão</TabsTrigger>
          <TabsTrigger value="descritiva">Análise descritiva</TabsTrigger>
        </TabsList>
        <TabsContent value="previsao" className="space-y-6 mt-4">
          <ResultadosPrevisaoView dados={dados} dadosBacktest={dadosBacktest} configBacktest={configBacktest} dadosCenario={dadosCenario} configCenario={configCenario} yMaxCenario={yMaxCenario} modelosOrdenados={modelosOrdenados} mesesTeste={mesesTeste} />
        </TabsContent>
        <TabsContent value="descritiva" className="space-y-6 mt-4">
          <AnaliseDescritivaView dados={dados} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ResultadosPrevisaoView({
  dados,
  dadosBacktest,
  configBacktest,
  dadosCenario,
  configCenario,
  yMaxCenario,
  modelosOrdenados,
  mesesTeste,
}: {
  dados: CategoriaResultado;
  dadosBacktest: Array<Record<string, unknown>>;
  configBacktest: ChartConfig;
  dadosCenario: Array<Record<string, unknown>>;
  configCenario: ChartConfig;
  yMaxCenario: number;
  modelosOrdenados: [string, ModeloResultado][];
  mesesTeste: number;
}) {
  // Card do RF: vem antes do SARIMAX quando o RF e o modelo da projecao.
  const cartaoRF = dados.modelos.random_forest?.importancia_variaveis && dados.modelos.random_forest.importancia_variaveis.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2 flex-wrap">
              Importância de variáveis (Random Forest)
              {dados.projecao_cenario_modelo === 'random_forest' && (
                <Badge className="text-xs font-normal">modelo usado na projeção</Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {(() => {
              const imps = dados.modelos.random_forest.importancia_variaveis;
              const max = Math.max(...imps.map((i) => Math.abs(i.importancia_pct_inc_mse)), 1);
              return imps.map((i) => (
                <div key={i.variavel} className="flex items-center gap-3">
                  <span className="w-40 shrink-0 text-sm text-muted-foreground truncate">{i.variavel}</span>
                  <div className="h-2.5 flex-1 rounded-full bg-muted overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(4, (Math.abs(i.importancia_pct_inc_mse) / max) * 100)}%`, background: COR_RF }} />
                  </div>
                </div>
              ));
            })()}
          </CardContent>
        </Card>
      );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Backtest: real vs. cada modelo</CardTitle>
          <CardDescription>Últimos {mesesTeste} meses fechados, com 12 meses de contexto antes.</CardDescription>
        </CardHeader>
        <CardContent>
          <ChartContainer config={configBacktest} className="aspect-auto h-[320px] w-full">
            <LineChart data={dadosBacktest} margin={{ left: 8, right: 8 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="mes" tickLine={false} axisLine={false} fontSize={12} />
              <YAxis tickLine={false} axisLine={false} fontSize={12} tickFormatter={(v) => `${(v / 1e6).toFixed(0)}M`} />
              <ChartTooltip content={<ChartTooltipContent formatter={(value) => formatBRL(value as number)} />} />
              <ChartLegend content={<ChartLegendContent />} />
              <Line dataKey="real" stroke={COR_REAL} strokeWidth={2} dot={false} />
              <Line dataKey="naive" stroke={COR_NAIVE} strokeWidth={2} strokeDasharray="4 3" dot={false} />
              <Line dataKey="sarimax" stroke={COR_SARIMAX} strokeWidth={2} strokeDasharray="4 3" dot={false} />
              {dados.modelos.random_forest && <Line dataKey="random_forest" stroke={COR_RF} strokeWidth={2} strokeDasharray="4 3" dot={false} />}
            </LineChart>
          </ChartContainer>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Métricas do backtest (menor = melhor, exceto R²)</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Modelo</TableHead>
                <TableHead>MAPE</TableHead>
                <TableHead>MAE</TableHead>
                <TableHead>RMSE</TableHead>
                <TableHead>R²</TableHead>
                <TableHead>Ranking</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {modelosOrdenados.map(([chave, m]) => (
                <TableRow key={chave}>
                  <TableCell className="font-medium"><span className="inline-block h-2.5 w-2.5 rounded-full mr-2" style={{ background: NOME_MODELO_COR[chave] }} />{m.nome}</TableCell>
                  <TableCell>{m.metricas.mape.toFixed(2)}%</TableCell>
                  <TableCell>{formatBRL(m.metricas.mae)}</TableCell>
                  <TableCell>{formatBRL(m.metricas.rmse)}</TableCell>
                  <TableCell>{m.metricas.r2 !== null ? m.metricas.r2.toFixed(3) : '—'}</TableCell>
                  <TableCell>{m.ranking_mape}º</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {dados.diebold_mariano_sarimax_vs_rf && (
            <Alert className="mt-4">
              <AlertTitle>Teste de Diebold-Mariano (SARIMAX vs. Random Forest)</AlertTitle>
              <AlertDescription>
                Estatística {dados.diebold_mariano_sarimax_vs_rf.estatistica ?? '—'}, p-valor {dados.diebold_mariano_sarimax_vs_rf.p_valor ?? '—'} — {dados.diebold_mariano_sarimax_vs_rf.conclusao}.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Projeção de cenários</CardTitle>
          <CardDescription>
            {dados.projecao_cenario_modelo === 'random_forest'
              ? 'Projeção do Random Forest (vencedor do backtest com diferença significante sobre o SARIMAX), mês a mês, com as exógenas no padrão dos últimos 12 meses. Conservador e otimista: ±5 p.p. de crescimento anual sobre o cenário base. Faixa sombreada = faixa empírica de 95% a partir dos erros do Random Forest no backtest.'
              : 'Projeção do SARIMAX com o padrão sazonal dos últimos 12 meses aplicado sobre a taxa de crescimento histórica desta categoria (±5 p.p. entre conservador e otimista). Faixa sombreada = intervalo de confiança de 95% do cenário base.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {dados.projecao_usa_modelo_vencedor === false && dados.nota_consistencia_vencedor && (
            <Alert className="mb-4">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>
                {dados.nota_consistencia_vencedor.includes('escolha da equipe')
                  ? `Projeção fixada no ${dados.projecao_cenario_modelo === 'random_forest' ? 'Random Forest' : 'SARIMAX'} (escolha da equipe)`
                  : 'Cenário futuro não usa o modelo vencedor do backtest'}
              </AlertTitle>
              <AlertDescription>{dados.nota_consistencia_vencedor}</AlertDescription>
            </Alert>
          )}
          {dados.longo_prazo && (
            <p className="mb-3 text-xs text-amber-700 dark:text-amber-400">
              A partir de {formatMes(dados.longo_prazo.inicio)} (depois da linha tracejada) não é mais o modelo: cada cenário cresce{' '}
              {formatPct(dados.longo_prazo.taxas_anuais.conservador)} / {formatPct(dados.longo_prazo.taxas_anuais.base)} /{' '}
              {formatPct(dados.longo_prazo.taxas_anuais.otimista)} ao ano (conservador / base / otimista) sobre o padrão mensal do último ano projetado pelo modelo.
            </p>
          )}
          <GraficoRolavel
            config={configCenario}
            legenda={['real', 'conservador', 'base', 'otimista']}
            tracejado={['conservador', 'otimista']}
            nPontos={dadosCenario.length}
            pxPorPonto={40}
            altura={340}
            alturaEixoX={24}
            margemTopo={5}
            yMax={yMaxCenario}
          >
            <ChartContainer config={configCenario} className="aspect-auto h-[340px] w-full">
            <ComposedChart data={dadosCenario} margin={{ left: 8, right: 8, top: 5, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="mes" tickLine={false} axisLine={false} fontSize={11} interval={dadosCenario.length * 40 > 640 ? 0 : 'preserveStartEnd'} height={24} />
              <YAxis hide domain={[0, yMaxCenario]} />
              <ChartTooltip content={<ChartTooltipContent formatter={(value) => (Array.isArray(value) ? `${formatBRL(Number(value[0]))} – ${formatBRL(Number(value[1]))}` : formatBRL(Number(value)))} />} />
              
              <Area dataKey="banda_base" fill={COR_BASE} fillOpacity={0.12} stroke="none" />
              <Line dataKey="real" stroke={COR_REAL} strokeWidth={2} dot={false} />
              <Line dataKey="conservador" stroke={COR_CONSERVADOR} strokeWidth={2} strokeDasharray="4 3" dot={false} />
              <Line dataKey="base" stroke={COR_BASE} strokeWidth={2} dot={false} />
              <Line dataKey="otimista" stroke={COR_OTIMISTA} strokeWidth={2} strokeDasharray="4 3" dot={false} />
              {dados.longo_prazo && (
                <ReferenceLine x={formatMes(dados.longo_prazo.inicio)} stroke="#94a3b8" strokeDasharray="4 4" label={{ value: 'Taxa de longo prazo', position: 'insideTopLeft', fontSize: 11, fill: '#64748b' }} />
              )}
            </ComposedChart>
          </ChartContainer>
          </GraficoRolavel>

          <div className="mt-6">
            <h4 className="text-sm font-semibold mb-1">Total previsto por ano</h4>
            <p className="text-xs text-muted-foreground mb-2">
              Soma da projeção em cada ano. Quando o ano começa antes da projeção, &quot;Realizado&quot; é o que já está no histórico desta execução e
              &quot;Fechamento (base)&quot; = realizado + previsto no cenário base.
            </p>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ano</TableHead>
                    <TableHead>Meses previstos</TableHead>
                    <TableHead className="text-right">Conservador</TableHead>
                    <TableHead className="text-right">Base</TableHead>
                    <TableHead className="text-right">Otimista</TableHead>
                    <TableHead className="text-right">Realizado</TableHead>
                    <TableHead className="text-right">Fechamento (base)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {totaisPorAno(dados).map((t) => (
                    <TableRow key={t.ano}>
                      <TableCell className="font-medium">{t.ano}</TableCell>
                      <TableCell className="text-muted-foreground whitespace-nowrap">
                        {t.meses} ({t.nMeses} {t.nMeses === 1 ? 'mês' : 'meses'})
                        {dados.longo_prazo && t.ano >= dados.longo_prazo.inicio.slice(0, 4) && (
                          <Badge variant="outline" className="ml-2 text-[10px] font-normal border-amber-400 text-amber-700">taxa a.a.</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{formatBRL(t.conservador)}</TableCell>
                      <TableCell className="text-right tabular-nums font-semibold">{formatBRL(t.base)}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{formatBRL(t.otimista)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {t.nRealizado ? `${formatBRL(t.realizado)} (${t.nRealizado}m)` : '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums font-semibold">
                        {t.nRealizado ? formatBRL(t.realizado + t.base) : formatBRL(t.base)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        </CardContent>
      </Card>

      {dados.projecao_cenario_modelo === 'random_forest' && cartaoRF}
      {dados.modelos.sarimax.coeficientes && dados.modelos.sarimax.coeficientes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2 flex-wrap">
              Coeficientes do SARIMAX
              {(dados.projecao_cenario_modelo ?? 'sarimax') !== 'sarimax' && (
                <Badge variant="outline" className="text-xs font-normal">modelo de comparação — não usado na projeção</Badge>
              )}
              {formatOrdem(dados.modelos.sarimax.ordem) && (
                <Badge variant="outline" className="font-mono text-xs font-normal">
                  ordem {formatOrdem(dados.modelos.sarimax.ordem)}
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              Termos com p-valor &lt; 0,05 são estatisticamente significantes a 5%. Ordem = (p,d,q)(P,D,Q)m escolhida pelo auto_arima via teste KPSS/OCSB — não é mais fixada em d=1 D=1.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Termo</TableHead>
                  <TableHead>Coeficiente</TableHead>
                  <TableHead>Erro padrão</TableHead>
                  <TableHead>z</TableHead>
                  <TableHead>p-valor</TableHead>
                  <TableHead>Significante</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados.modelos.sarimax.coeficientes.map((c) => (
                  <TableRow key={c.termo}>
                    <TableCell>{c.termo}{c.e_exogena && <Badge variant="outline" className="ml-2 text-xs">exógena</Badge>}</TableCell>
                    <TableCell>{c.coeficiente}</TableCell>
                    <TableCell>{c.erro_padrao}</TableCell>
                    <TableCell>{c.estatistica_z}</TableCell>
                    <TableCell>{c.p_valor}</TableCell>
                    <TableCell>{c.significante_5pct ? <Badge className="bg-green-600 hover:bg-green-600">Sim</Badge> : <Badge variant="outline">Não</Badge>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {dados.projecao_cenario_modelo !== 'random_forest' && cartaoRF}
    </div>
  );
}

const NOME_MODELO_LABEL: Record<string, string> = {
  naive_sazonal: 'Naive Sazonal',
  sarimax: 'SARIMAX',
  random_forest: 'Random Forest',
};

function AnaliseDescritivaView({ dados }: { dados: CategoriaResultado }) {
  if (!dados.analise_descritiva) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          Esta execução foi rodada antes da análise descritiva existir. Gere uma nova previsão pra ver estatísticas, histórico das variáveis, STL, ACF/PACF e diagnóstico de robustez desta categoria.
        </CardContent>
      </Card>
    );
  }

  const { estatisticas, stl, acf, pacf, limite_significancia_95pct, kpss } = dados.analise_descritiva;
  const robustez = dados.validacao_robustez;
  const diagnostico = dados.diagnostico_residuos_vencedor;
  const variaveisHistorico = dados.variaveis_historico ?? {};

  const meses = Object.keys(dados.historico).sort();
  const dadosSerie = meses.map((m) => ({ mes: formatMes(m), valor: dados.historico[m] }));
  const configSerie: ChartConfig = { valor: { label: dados.categoria, color: COR_SARIMAX } };

  const dadosStl = stl
    ? meses.map((m) => ({ mes: formatMes(m), tendencia: stl.tendencia[m], sazonalidade: stl.sazonalidade_log[m] }))
    : [];
  const configStl: ChartConfig = {
    tendencia: { label: 'Tendência', color: COR_SARIMAX },
    sazonalidade: { label: 'Sazonalidade (escala log)', color: COR_RF },
  };

  const dadosAcf = (acf ?? []).map((p) => ({ lag: p.lag, valor: p.valor }));
  const dadosPacf = (pacf ?? []).map((p) => ({ lag: p.lag, valor: p.valor }));
  const configAcfPacf: ChartConfig = { valor: { label: 'Correlação', color: COR_SARIMAX } };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Estatísticas descritivas — {dados.categoria}</CardTitle>
          <CardDescription>Série completa usada no modelo (desde o corte de histórico da categoria).</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-4">
            {[
              ['Média', formatBRL(estatisticas.media)],
              ['Mediana', formatBRL(estatisticas.mediana)],
              ['Desvio padrão', formatBRL(estatisticas.desvio_padrao)],
              ['Mínimo', formatBRL(estatisticas.minimo)],
              ['Máximo', formatBRL(estatisticas.maximo)],
              ['Coef. de variação', estatisticas.coeficiente_variacao !== null ? estatisticas.coeficiente_variacao.toFixed(2) : '—'],
            ].map(([label, valor]) => (
              <div key={label}>
                <div className="text-xs text-muted-foreground">{label}</div>
                <div className="text-sm font-medium">{valor}</div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Histórico — {dados.categoria}</CardTitle>
          <CardDescription>Série completa, sem recorte de backtest.</CardDescription>
        </CardHeader>
        <CardContent>
          <ChartContainer config={configSerie} className="aspect-auto h-[260px] w-full">
            <LineChart data={dadosSerie} margin={{ left: 8, right: 8 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="mes" tickLine={false} axisLine={false} fontSize={11} interval="preserveStartEnd" />
              <YAxis tickLine={false} axisLine={false} fontSize={12} tickFormatter={(v) => `${(v / 1e6).toFixed(0)}M`} />
              <ChartTooltip content={<ChartTooltipContent formatter={(value) => formatBRL(value as number)} />} />
              <Line dataKey="valor" stroke={COR_SARIMAX} strokeWidth={2} dot={false} />
            </LineChart>
          </ChartContainer>
        </CardContent>
      </Card>

      {dados.variaveis_exogenas.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Histórico das variáveis exógenas</CardTitle>
            <CardDescription>Mesmas variáveis usadas como exógenas no SARIMAX e no Random Forest desta categoria.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {dados.variaveis_exogenas.map((variavel) => {
              const serieVar = variaveisHistorico[variavel] ?? {};
              const mesesVar = Object.keys(serieVar).sort();
              const dadosVar = mesesVar.map((m) => ({ mes: formatMes(m), valor: serieVar[m] }));
              return (
                <div key={variavel}>
                  <div className="text-sm font-medium mb-2">{variavel}</div>
                  <ChartContainer config={{ valor: { label: variavel, color: COR_RF } }} className="aspect-auto h-[180px] w-full">
                    <LineChart data={dadosVar} margin={{ left: 8, right: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="mes" tickLine={false} axisLine={false} fontSize={10} interval="preserveStartEnd" />
                      <YAxis tickLine={false} axisLine={false} fontSize={10} width={40} />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <Line dataKey="valor" stroke={COR_RF} strokeWidth={2} dot={false} />
                    </LineChart>
                  </ChartContainer>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {stl && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Decomposição STL (tendência e sazonalidade)</CardTitle>
            <CardDescription>Decomposição sobre log(y), período 12 meses. A sazonalidade fica em escala log (oscilação relativa em torno da tendência).</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={configStl} className="aspect-auto h-[280px] w-full">
              <LineChart data={dadosStl} margin={{ left: 8, right: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="mes" tickLine={false} axisLine={false} fontSize={11} interval="preserveStartEnd" />
                <YAxis yAxisId="tendencia" tickLine={false} axisLine={false} fontSize={11} tickFormatter={(v) => `${(v / 1e6).toFixed(0)}M`} />
                <YAxis yAxisId="sazonalidade" orientation="right" tickLine={false} axisLine={false} fontSize={11} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <ChartLegend content={<ChartLegendContent />} />
                <Line yAxisId="tendencia" dataKey="tendencia" stroke={COR_SARIMAX} strokeWidth={2} dot={false} />
                <Line yAxisId="sazonalidade" dataKey="sazonalidade" stroke={COR_RF} strokeWidth={2} dot={false} />
              </LineChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      {(dadosAcf.length > 0 || dadosPacf.length > 0) && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">ACF / PACF</CardTitle>
            <CardDescription>
              Autocorrelação (ACF) e autocorrelação parcial (PACF) da série transformada, mesma transformação usada no SARIMAX. Linhas tracejadas = limite de significância a 95% (±{limite_significancia_95pct ?? '—'}).
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <div className="text-sm font-medium mb-2">ACF</div>
              <ChartContainer config={configAcfPacf} className="aspect-auto h-[220px] w-full">
                <BarChart data={dadosAcf} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="lag" tickLine={false} axisLine={false} fontSize={10} />
                  <YAxis tickLine={false} axisLine={false} fontSize={10} width={36} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  {limite_significancia_95pct !== null && (
                    <>
                      <ReferenceLine y={limite_significancia_95pct} stroke={COR_NAIVE} strokeDasharray="3 3" />
                      <ReferenceLine y={-limite_significancia_95pct} stroke={COR_NAIVE} strokeDasharray="3 3" />
                    </>
                  )}
                  <Bar dataKey="valor" fill={COR_SARIMAX} radius={2} />
                </BarChart>
              </ChartContainer>
            </div>
            <div>
              <div className="text-sm font-medium mb-2">PACF</div>
              <ChartContainer config={configAcfPacf} className="aspect-auto h-[220px] w-full">
                <BarChart data={dadosPacf} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="lag" tickLine={false} axisLine={false} fontSize={10} />
                  <YAxis tickLine={false} axisLine={false} fontSize={10} width={36} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  {limite_significancia_95pct !== null && (
                    <>
                      <ReferenceLine y={limite_significancia_95pct} stroke={COR_NAIVE} strokeDasharray="3 3" />
                      <ReferenceLine y={-limite_significancia_95pct} stroke={COR_NAIVE} strokeDasharray="3 3" />
                    </>
                  )}
                  <Bar dataKey="valor" fill={COR_RF} radius={2} />
                </BarChart>
              </ChartContainer>
            </div>
          </CardContent>
        </Card>
      )}

      {kpss && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Teste de estacionariedade (KPSS)</CardTitle>
          </CardHeader>
          <CardContent>
            <Alert>
              <AlertTitle>Estatística {kpss.estatistica}, p-valor {kpss.p_valor}</AlertTitle>
              <AlertDescription>{kpss.conclusao}</AlertDescription>
            </Alert>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2 flex-wrap">
            Robustez da validação (rolling-origin)
            {robustez && (
              robustez.vencedor_estavel
                ? <Badge className="bg-green-600 hover:bg-green-600">Vencedor estável entre janelas</Badge>
                : <Badge variant="destructive">Vencedor muda entre janelas</Badge>
            )}
          </CardTitle>
          <CardDescription>
            Repete o backtest em janelas deslizantes anteriores (não só os últimos {dados.meses_teste ?? ''} meses), pra checar se o vencedor por MAPE é estável ou só sorte de corte.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!robustez && (
            <p className="text-sm text-muted-foreground">Histórico insuficiente pra abrir mais de uma janela de teste nesta categoria.</p>
          )}
          {robustez && (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Janela (início do teste)</TableHead>
                    <TableHead>Vencedor</TableHead>
                    {Object.keys(robustez.resumo_por_modelo).map((modelo) => (
                      <TableHead key={modelo}>{NOME_MODELO_LABEL[modelo] ?? modelo} (MAPE)</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {robustez.janelas.map((j) => (
                    <TableRow key={j.origem_teste}>
                      <TableCell>{formatMes(j.origem_teste)}</TableCell>
                      <TableCell><Badge variant="outline">{NOME_MODELO_LABEL[j.vencedor] ?? j.vencedor}</Badge></TableCell>
                      {Object.keys(robustez.resumo_por_modelo).map((modelo) => (
                        <TableCell key={modelo}>{j.metricas[modelo] ? `${j.metricas[modelo].mape.toFixed(2)}%` : '—'}</TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="text-xs text-muted-foreground mt-3">
                MAPE médio entre janelas: {Object.entries(robustez.resumo_por_modelo).map(([modelo, r]) => `${NOME_MODELO_LABEL[modelo] ?? modelo} ${r.mape_medio.toFixed(1)}% (±${r.mape_desvio.toFixed(1)})`).join(' · ')}.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      {diagnostico && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Diagnóstico de resíduos do vencedor</CardTitle>
            <CardDescription>
              Resíduos (real − previsto) do modelo vencedor no backtest principal, {diagnostico.n_observacoes} observações. Informativo — em séries curtas não é critério automático de descarte.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {diagnostico.ljung_box && (
              <Alert>
                <AlertTitle>Ljung-Box (autocorrelação) — estatística {diagnostico.ljung_box.estatistica}, p-valor {diagnostico.ljung_box.p_valor}</AlertTitle>
                <AlertDescription>{diagnostico.ljung_box.conclusao}</AlertDescription>
              </Alert>
            )}
            {diagnostico.shapiro_wilk && (
              <Alert>
                <AlertTitle>Shapiro-Wilk (normalidade) — estatística {diagnostico.shapiro_wilk.estatistica}, p-valor {diagnostico.shapiro_wilk.p_valor}</AlertTitle>
                <AlertDescription>{diagnostico.shapiro_wilk.conclusao}</AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
