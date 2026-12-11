import { useState } from 'react';
import MainLayout from '@/components/layout/MainLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Copy, Check, Play, ExternalLink, Code2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

interface EndpointDef {
  chave: string;
  titulo: string;
  descricao: string;
  url: string;
  exemploJson: string;
}

const ENDPOINTS: EndpointDef[] = [
  {
    chave: 'okr',
    titulo: 'API Pública — OKRs',
    descricao: 'Objetivos, Key Results e Ações, aninhados. Não requer autenticação.',
    url: `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/okr-public-api`,
    exemploJson: `{
  "objetivos": [
    {
      "id": "uuid",
      "objetivo": "Melhorar governança...",
      "ciclo": "2026.1",
      "responsavel": "João",
      "status": "Em andamento",
      "key_results": [
        {
          "id": "uuid",
          "kr": "Reduzir tempo de resposta...",
          "codigo": "KR-01",
          "tipo": "Quantitativo",
          "meta": 100,
          "percentual": 45,
          "acoes": [
            {
              "id": "uuid",
              "acao": "Mapear processos...",
              "responsavel": "Maria",
              "prazo": "2026-06-30",
              "status": "Em andamento"
            }
          ]
        }
      ]
    }
  ]
}`,
  },
  {
    chave: 'previsao',
    titulo: 'API Pública — Previsão de Arrecadação',
    descricao:
      'Última execução concluída da previsão. Não requer autenticação. Traz: resumo por categoria (modelo da projeção — Random Forest no Extra Judicial e no Rendimento, SARIMAX no Judicial — com MAPE e R², além do modelo de menor MAPE no backtest só para comparação); totais por ano civil (realizado, previsto por cenário e estimativa de fechamento), no total e por categoria; meta estratégica de 2026; e o Simulado (Laboratório de Modelos) por ano. Adicione ?detalhe=1 na URL para incluir o JSON técnico completo por categoria (séries, coeficientes, ACF/PACF).',
    url: `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/previsao-public-api`,
    exemploJson: `{
  "versao_api": "2026-12-11",
  "execucao_id": "uuid",
  "disparada_em": "2026-12-11T10:56:21Z",
  "concluida_em": "2026-12-11T10:59:03Z",
  "meses_teste": 10,
  "horizonte_meses": 74,
  "meta_estrategica_2026": 512971024.06,
  "resumo": {
    "categorias": [
      {
        "categoria": "Extra Judicial",
        "modelo_projecao": "Random Forest",
        "mape_modelo_projecao_pct": 26.34,
        "r2_modelo_projecao": -5.7427,
        "modelo_vencedor": "SARIMAX Padronizado",
        "mape_vencedor_pct": 18.42,
        "projecao_usa_modelo_vencedor": false,
        "ultimo_mes_historico": "2026-11-01",
        "valor_ultimo_mes_historico": 7977165.53
      }
    ]
  },
  "totais_por_ano": {
    "total": [
      {
        "ano": 2026,
        "meses_realizados": 11,
        "meses_previstos": 1,
        "realizado": 480686643.94,
        "previsto_conservador": 42069370.47,
        "previsto_base": 42233868.67,
        "previsto_otimista": 42398553.79,
        "estimativa_fechamento_base": 522920512.61
      },
      {
        "ano": 2027,
        "meses_realizados": 0,
        "meses_previstos": 12,
        "realizado": 0,
        "previsto_conservador": 587182258.57,
        "previsto_base": 607613855.65,
        "previsto_otimista": 628511334.47,
        "estimativa_fechamento_base": 607613855.65
      }
    ],
    "por_categoria": { "Judicial": [], "Extra Judicial": [], "Rendimento": [] }
  },
  "simulado_por_ano": {
    "Total": [
      { "ano": 2027, "conservador": 499524545.91, "base": 591551565.65, "otimista": 719407634.11 }
    ]
  }
}`,
  },
];

function EndpointCard({ endpoint }: { endpoint: EndpointDef }) {
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<string | null>(null);
  const { toast } = useToast();

  const handleCopy = async () => {
    await navigator.clipboard.writeText(endpoint.url);
    setCopied(true);
    toast({ title: 'URL copiada!' });
    setTimeout(() => setCopied(false), 2000);
  };

  const handleTest = async () => {
    setLoading(true);
    setResponse(null);
    try {
      const res = await fetch(endpoint.url);
      const data = await res.json();
      setResponse(JSON.stringify(data, null, 2));
    } catch (err) {
      setResponse(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }, null, 2));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <ExternalLink className="h-5 w-5" />
            {endpoint.titulo}
          </CardTitle>
          <CardDescription>{endpoint.descricao}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-2">
            <code className="flex-1 bg-muted px-4 py-3 rounded-lg text-sm font-mono break-all">
              {endpoint.url}
            </code>
            <Button variant="outline" size="icon" onClick={handleCopy}>
              {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
            </Button>
          </div>
          <div className="mt-4">
            <Button onClick={handleTest} disabled={loading}>
              <Play className="h-4 w-4 mr-2" />
              {loading ? 'Consultando...' : 'Testar Endpoint'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {response && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Resposta ao Vivo</CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="bg-muted p-4 rounded-lg text-xs font-mono overflow-auto max-h-[500px]">
              {response}
            </pre>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Code2 className="h-5 w-5" />
            Estrutura do JSON
          </CardTitle>
          <CardDescription>Exemplo da estrutura retornada pelo endpoint</CardDescription>
        </CardHeader>
        <CardContent>
          <pre className="bg-muted p-4 rounded-lg text-xs font-mono overflow-auto max-h-[400px]">
            {endpoint.exemploJson}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}

export default function Endpoint() {
  return (
    <MainLayout>
      <div className="space-y-8">
        <div>
          <h1 className="text-2xl font-bold text-foreground">APIs Públicas</h1>
          <p className="text-muted-foreground mt-1">
            Endpoints públicos (sem autenticação) para integração com Power BI ou outra ferramenta de BI.
          </p>
        </div>

        {ENDPOINTS.map((endpoint) => (
          <EndpointCard key={endpoint.chave} endpoint={endpoint} />
        ))}
      </div>
    </MainLayout>
  );
}
