/**
 * Plain-Spanish teaching content for the laboratory: what each strategy does, where it comes from,
 * when it tends to work, and why a given result can or cannot be adopted.
 * Written by hand (not generated) so it is reliable and free.
 */
import type { Segments, StrategyResult } from "./types";

export interface StrategyGuide {
  idea: string; // what it does, one paragraph
  basis: string; // what it relies on and where it comes from
  works: string; // when it tends to work
  fails: string; // when it tends to fail
}

export const STRATEGY_GUIDES: Record<string, StrategyGuide> = {
  BuyAndHold: {
    idea: "Compra todos los activos el primer día, a partes iguales, y no vuelve a tocar nada.",
    basis: "Es la idea de la inversión pasiva, que popularizó John Bogle con los fondos indexados en los años 70. Los informes SPIVA muestran año tras año que la mayoría de los gestores profesionales no consiguen superar a su índice a largo plazo, sobre todo después de costes.",
    works: "En mercados que suben a largo plazo, que es lo que han hecho históricamente las bolsas grandes. Casi no paga comisiones.",
    fails: "No te protege de nada: si el mercado cae un 30 %, tú caes un 30 %. Hay que aguantar sin vender.",
  },
  SmaCross: {
    idea: "Calcula dos medias del precio, una rápida (últimos 20 días) y una lenta (últimos 50). Está dentro mientras la rápida va por encima de la lenta y sale cuando la cruza hacia abajo.",
    basis: "Es seguimiento de tendencia: la idea de que lo que sube tiende a seguir subiendo durante un tiempo. Es de las técnicas más antiguas del análisis técnico; el cruce de 50 y 200 días se conoce como \"cruce dorado\" o \"cruce de la muerte\".",
    works: "En tendencias largas y claras, hacia arriba o hacia abajo: evita buena parte de las caídas grandes.",
    fails: "En mercados que van de lado: entra y sale muchas veces seguidas perdiendo un poco cada vez (los \"latigazos\"). Además siempre llega tarde, porque una media necesita tiempo para girar.",
  },
  RsiMeanReversion: {
    idea: "El RSI mide de 0 a 100 cuánto ha subido o bajado el precio últimamente. Compra cuando baja de 30 (ha caído \"demasiado\") y vende cuando pasa de 70 (ha subido \"demasiado\").",
    basis: "Lo inventó J. Welles Wilder en 1978. Es reversión a la media: la idea de que tras un movimiento exagerado el precio tiende a volver a su nivel normal.",
    works: "En activos que oscilan dentro de un rango, sin una tendencia fuerte.",
    fails: "En caídas fuertes: algo que ha caído mucho puede seguir cayendo mucho más, y la estrategia compra en mitad del desplome. También vende demasiado pronto en las subidas fuertes.",
  },
  MacdTrend: {
    idea: "El MACD es la diferencia entre una media rápida y otra lenta, comparada con su propia media (la \"línea de señal\"). Está dentro mientras el MACD va por encima de su señal.",
    basis: "Lo creó Gerald Appel a finales de los años 70. Como el cruce de medias, es seguimiento de tendencia, pero reacciona antes porque da más peso a los días recientes.",
    works: "Cuando empieza una tendencia fuerte y se mantiene.",
    fails: "Da muchas señales: en mercados sin dirección opera muchísimo y las comisiones y los latigazos se comen la rentabilidad.",
  },
  BollingerReversion: {
    idea: "Dibuja una banda alrededor de la media de 20 días: dos desviaciones típicas por encima y por debajo. Compra cuando el precio cierra por debajo de la banda inferior y vende cuando vuelve a la media.",
    basis: "Las bandas las creó John Bollinger en los años 80. La idea es estadística: si el precio se aleja mucho de lo habitual, lo más probable es que vuelva. Es otra forma de reversión a la media.",
    works: "En mercados tranquilos, con sustos puntuales que se recuperan rápido. Suele tener caídas pequeñas porque está fuera del mercado casi siempre.",
    fails: "En crisis de verdad, cuando lo \"inusual\" pasa a ser normal y el precio no vuelve. Y como pasa mucho tiempo fuera, se pierde buena parte de las subidas.",
  },
  Momentum12_1: {
    idea: "Una vez al mes ordena los activos por lo que han subido en el último año (sin contar el último mes) y compra los 3 mejores a partes iguales.",
    basis: "Es una de las anomalías más estudiadas en finanzas: Jegadeesh y Titman (1993) mostraron que los ganadores de los últimos 3-12 meses tienden a seguir ganando. Se salta el último mes porque a muy corto plazo pasa lo contrario: lo que más subió tiende a corregir un poco.",
    works: "En mercados con líderes claros y duraderos (por ejemplo, tecnología en los últimos años).",
    fails: "En giros bruscos del mercado: cuando los perdedores rebotan de golpe, la estrategia lo pasa muy mal (los \"crashes del momentum\", como en 2009). Al concentrar en 3 activos, las caídas son grandes.",
  },
  DualMomentum: {
    idea: "Una vez al mes elige el activo que más ha subido en el último año y pone todo en él. Si incluso el mejor ha bajado, se queda en efectivo.",
    basis: "Lo popularizó Gary Antonacci en su libro \"Dual Momentum Investing\" (2014). Combina momentum relativo (elegir el mejor) con momentum absoluto (solo invertir si va subiendo), para evitar las grandes caídas del mercado.",
    works: "En tendencias largas y en mercados bajistas prolongados, donde el paso a efectivo le salva.",
    fails: "Todo en un solo activo: si ese activo cae de golpe antes del siguiente cambio mensual, la caída es enorme. Además opera muy poco, así que su resultado depende de muy pocas decisiones.",
  },
};

export interface GlossaryEntry { term: string; short: string; long: string }

export const GLOSSARY: Record<string, GlossaryEntry> = {
  score: { term: "Puntos", short: "Nota de 0 a 100 que combina las métricas.", long: "Mezcla Sharpe (40 %), rentabilidad anual (30 %), factor de beneficio (15 %) y % de operaciones ganadoras (15 %). Sirve para ordenar, pero una estrategia con buena nota puede quedar descalificada si cae demasiado o opera muy poco." },
  cagr: { term: "Rentabilidad anual", short: "Cuánto ganó de media cada año.", long: "Si una estrategia convierte 100.000 $ en 161.000 $ en 5 años, su rentabilidad anual es del 10 %: es lo que habría ganado cada año si hubiera crecido de forma constante." },
  sharpe: { term: "Sharpe", short: "Ganancia por cada unidad de susto.", long: "Lo creó William Sharpe (premio Nobel). Divide la rentabilidad entre lo mucho que sube y baja por el camino. Por encima de 1 es bueno; por debajo de 0,5, el camino es muy movido para lo que se gana. Dos estrategias que ganan lo mismo no son iguales si una te hace pasar el doble de miedo." },
  maxDrawdown: { term: "Caída máxima", short: "La peor bajada desde un máximo.", long: "Si la cartera llega a 120.000 $ y luego baja a 90.000 $, la caída es del 25 %. Es la métrica que más se parece a lo que se siente: con caídas grandes casi todo el mundo abandona la estrategia justo en el peor momento. Aquí el límite es 20 %." },
  winRate: { term: "% ganadoras", short: "Qué parte de las operaciones acabó en beneficio.", long: "Por sí solo engaña: se puede ganar el 90 % de las veces poco y perder el 10 % mucho. Por eso se mira junto al factor de beneficio." },
  profitFactor: { term: "Factor de beneficio", short: "Lo ganado entre lo perdido.", long: "Suma de lo ganado en las operaciones buenas dividida entre lo perdido en las malas. 1,5 significa que por cada dólar perdido se ganaron 1,5. Por debajo de 1, pierde dinero. \"∞\" significa que no tuvo ninguna operación perdedora." },
  trades: { term: "Operaciones", short: "Cuántas veces entró y salió.", long: "Con menos de 20 en 5 años no hay suficientes casos para distinguir habilidad de suerte, por eso se descalifica. Con muchísimas, las comisiones y el deslizamiento pesan más." },
  outOfSample: { term: "Fuera de muestra", short: "Resultado con datos que la estrategia no había \"visto\".", long: "Los datos se parten en dos: el 70 % más antiguo (dentro de muestra) y el 30 % más reciente (fuera de muestra). Lo importante es cómo va con datos nuevos: si solo va bien en el pasado conocido, probablemente está \"sobreajustada\", es decir, encaja con el pasado por casualidad. Para adoptarla debe ganar a SPY fuera de muestra." },
  walkForward: { term: "Walk-forward", short: "Examen repetido con datos que la estrategia no ha visto.", long: "Elige los mejores parámetros con 2 años de datos y los prueba en los 6 meses siguientes, que no ha visto; avanza 6 meses y repite. Solo cuenta el resultado de esos periodos de prueba, pegados uno tras otro. Es mucho más exigente que un único backtest, porque no puede \"memorizar\" el pasado." },
  degradation: { term: "Degradación", short: "Lo que prometía menos lo que hizo de verdad.", long: "Cuando un torneo termina, el diario sigue a cada estrategia día a día con datos reales nuevos. Si prometía ganar un 2 % en un mes y ganó un 0,5 %, la degradación es de 1,5 puntos. Las que se degradan mucho pierden puntos en los torneos siguientes (2 puntos por cada punto de degradación, máximo 20)." },
  benchmark: { term: "SPY comprar y mantener", short: "La referencia: comprar el S&P 500 y no hacer nada.", long: "Si una estrategia, con todo su trabajo, no gana a simplemente comprar SPY y esperar, no compensa: es más arriesgada y más complicada para ganar menos." },
};

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const pct = (x: number) => `${(x * 100).toFixed(1).replace(".", ",")} %`;
const usd = (x: number) => `${Math.round(x).toLocaleString("es-ES")} $`;

/** Why this result can or cannot be adopted, in plain Spanish with its own numbers. */
export function explainVerdict(r: StrategyResult, benchmark: Segments, benchmarkWf?: { totalReturn: number } | null): string[] {
  const out: string[] = [];
  const wf = r.walkForward && benchmarkWf ? r.walkForward.metrics : null;
  const oos = wf ? wf.totalReturn : r.metrics.outOfSample.totalReturn;
  const spyOos = wf ? benchmarkWf!.totalReturn : benchmark.outOfSample.totalReturn;
  const beats = wf ? !!r.beatsBenchmarkWf : r.beatsBenchmarkOos;
  const where = wf ? "en las ventanas de prueba del walk-forward (datos que no usó para elegir sus parámetros)" : "con datos nuevos (fuera de muestra)";
  for (const d of r.disqualified) {
    if (d.code === "max_drawdown") {
      out.push(`En su peor momento llegó a perder un ${pct(d.value)} desde su máximo: con 100.000 $ habrías llegado a ver ${usd(100_000 * (1 - d.value))}. El límite es ${pct(d.limit)}, porque con caídas así casi todo el mundo abandona la estrategia justo en el peor momento.`);
    } else {
      out.push(`Solo hizo ${d.value} operaciones en 5 años. Con tan pocos casos el resultado puede ser pura suerte; el mínimo para fiarse es ${d.limit}.`);
    }
  }
  if (!beats) {
    out.push(`${cap(where)} ganó un ${pct(oos)}, mientras que SPY sin hacer nada ganó un ${pct(spyOos)}. Si no gana a simplemente comprar SPY, no compensa.`);
  } else if (r.disqualified.length) {
    out.push(`Ojo: ${where} sí ganó a SPY (${pct(oos)} frente a ${pct(spyOos)}), pero eso no basta si el camino es demasiado arriesgado o hay muy pocos casos.`);
  }
  const gap = r.metrics.inSample.cagr - r.metrics.outOfSample.cagr;
  if (gap > 0.1) {
    out.push(`Rindió bastante peor con datos nuevos que con los antiguos (${pct(r.metrics.inSample.cagr)} frente a ${pct(r.metrics.outOfSample.cagr)} al año): es una señal típica de que el pasado le favoreció por casualidad.`);
  }
  if (r.penalty) {
    out.push(`Pierde ${String(r.penalty).replace(".", ",")} puntos porque en torneos anteriores rindió de media un ${pct(r.degradation?.avgDegradation ?? 0)} peor de lo que prometía (degradación).`);
  }
  if (!out.length || r.adoptable) {
    out.unshift(`Pasa los filtros y ${where} gana a SPY (${pct(oos)} frente a ${pct(spyOos)}). Se puede adoptar: a partir de entonces el diario comparará lo que prometía con lo que pase de verdad.`);
  }
  return out;
}
