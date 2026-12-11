// API publica (sem autenticacao, mesmo padrao da okr-public-api) que expoe
// o "resumo_estudo" da ultima execucao concluida do motor de previsao de
// arrecadacao - pensada pra consumo direto no Power BI ou outra ferramenta
// de BI, sem precisar entender o JSON tecnico completo (series dia a dia,
// coeficientes do SARIMAX, ACF/PACF etc.), que fica disponivel em
// `detalhe_categorias` pra quem quiser o nivel de detalhe.
//
// resumo_estudo e calculado dentro do proprio scripts/forecast.py
// (funcao montar_resumo_estudo) e gravado junto do resto do resultado em
// previsao_execucoes.resultado - esta function so busca a ultima execucao
// concluida e devolve o resumo (+ opcionalmente o detalhe, via ?detalhe=1).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// 11/12/2026: campos derivados do resultado (sem precisar re-rodar o motor):
// modelo da projecao por categoria (o "modelo_vencedor" e so o menor MAPE do
// backtest - no Extra Judicial e no Rendimento a projecao e fixada no Random
// Forest), totais por ano civil e o Simulado (Laboratorio de Modelos).
const META_ESTRATEGICA_2026 = 512971024.06;
const NOME_MODELO: Record<string, string> = {
  sarimax: "SARIMAX Padronizado",
  random_forest: "Random Forest",
  naive_sazonal: "Naive Sazonal",
};
type Serie = Record<string, number | null>;
type Cenarios = Record<string, { previsao?: Serie } | undefined>;
type Categoria = {
  historico?: Serie;
  cenarios_futuros?: Cenarios;
  modelos?: Record<string, { nome?: string; metricas?: { mape?: number; r2?: number } }>;
  modelo_vencedor_mape?: string;
  projecao_cenario_modelo?: string;
};
const r2 = (v: number) => Math.round(v * 100) / 100;

function totaisPorAno(cat: Categoria) {
  const cen = cat.cenarios_futuros ?? {};
  const base = cen.base?.previsao ?? {};
  const anos = [...new Set(Object.keys(base).map((m) => m.slice(0, 4)))].sort();
  return anos.map((ano) => {
    const meses = Object.keys(base).filter((m) => m.startsWith(ano));
    const soma = (n: string) => r2(meses.reduce((t, m) => t + (cen[n]?.previsao?.[m] ?? 0), 0));
    const hist = Object.entries(cat.historico ?? {}).filter(([m, v]) => m.startsWith(ano) && v !== null);
    return {
      ano: Number(ano),
      meses_realizados: hist.length,
      meses_previstos: meses.length,
      realizado: r2(hist.reduce((t, [, v]) => t + (v ?? 0), 0)),
      previsto_conservador: soma("conservador"),
      previsto_base: soma("base"),
      previsto_otimista: soma("otimista"),
    };
  });
}

function somarAnos(listas: ReturnType<typeof totaisPorAno>[]) {
  const mapa = new Map<number, ReturnType<typeof totaisPorAno>[number]>();
  for (const lista of listas) {
    for (const l of lista) {
      const a = mapa.get(l.ano);
      if (!a) { mapa.set(l.ano, { ...l }); continue; }
      a.meses_realizados = Math.max(a.meses_realizados, l.meses_realizados);
      a.meses_previstos = Math.max(a.meses_previstos, l.meses_previstos);
      a.realizado = r2(a.realizado + l.realizado);
      a.previsto_conservador = r2(a.previsto_conservador + l.previsto_conservador);
      a.previsto_base = r2(a.previsto_base + l.previsto_base);
      a.previsto_otimista = r2(a.previsto_otimista + l.previsto_otimista);
    }
  }
  return [...mapa.values()].sort((x, y) => x.ano - y.ano).map((l) => ({
    ...l,
    // ano fechado = realizado + previsto dos meses que faltam
    estimativa_fechamento_base: r2(l.realizado + l.previsto_base),
  }));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: execucao, error } = await supabase
      .from("previsao_execucoes")
      .select("id, created_at, concluido_em, meses_teste, horizonte_meses, resultado")
      .eq("status", "concluido")
      .order("concluido_em", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    if (!execucao || !execucao.resultado) {
      return new Response(
        JSON.stringify({ error: "Nenhuma execucao concluida encontrada" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const resultado = execucao.resultado as Record<string, unknown>;
    const url = new URL(req.url);
    const incluirDetalhe = url.searchParams.get("detalhe") === "1";

    const categorias = (resultado.categorias ?? {}) as Record<string, Categoria>;
    const resumo = (resultado.resumo_estudo ?? null) as { categorias?: Record<string, unknown>[] } | null;
    if (resumo?.categorias) {
      resumo.categorias = resumo.categorias.map((linha) => {
        const cat = categorias[String(linha.categoria)];
        const chave = cat?.projecao_cenario_modelo ?? cat?.modelo_vencedor_mape ?? "sarimax";
        const m = cat?.modelos?.[chave];
        return {
          ...linha,
          modelo_projecao: NOME_MODELO[chave] ?? m?.nome ?? chave,
          mape_modelo_projecao_pct: m?.metricas?.mape ?? null,
          r2_modelo_projecao: m?.metricas?.r2 ?? null,
        };
      });
    }

    const porCategoria = Object.fromEntries(
      Object.entries(categorias).map(([nome, cat]) => [nome, totaisPorAno(cat)]),
    );
    const lab = resultado.laboratorio as
      | { desafiante?: { totais_por_ano?: Record<string, Record<string, Record<string, number>>> } }
      | undefined;
    const simulado = lab?.desafiante?.totais_por_ano ?? null;

    const payload: Record<string, unknown> = {
      versao_api: "2026-12-11",
      execucao_id: execucao.id,
      disparada_em: execucao.created_at,
      concluida_em: execucao.concluido_em,
      meses_teste: execucao.meses_teste,
      horizonte_meses: execucao.horizonte_meses,
      meta_estrategica_2026: META_ESTRATEGICA_2026,
      resumo,
      totais_por_ano: {
        total: somarAnos(Object.values(porCategoria)),
        por_categoria: porCategoria,
      },
      simulado_por_ano: simulado
        ? Object.fromEntries(
            Object.entries(simulado).map(([cat, anos]) => [
              cat,
              Object.entries(anos).map(([ano, v]) => ({
                ano: Number(ano),
                conservador: r2(v.conservador),
                base: r2(v.base),
                otimista: r2(v.otimista),
              })),
            ]),
          )
        : null,
    };

    if (incluirDetalhe) {
      payload.detalhe_categorias = resultado.categorias ?? null;
    }

    return new Response(JSON.stringify(payload, null, 2), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
