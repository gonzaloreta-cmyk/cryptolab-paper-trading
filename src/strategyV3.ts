export type V3Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
};

export type V3Position = { qty: number; avg: number } | null;

export type V3Signal = {
  symbol: string;
  action: 'COMPRA PAPER' | 'VENTA PAPER' | 'MANTENER' | 'ESPERAR' | 'OBSERVAR' | 'SIN DATOS';
  reason: string;
  price: number;
  rsi: number;
  ema20: number;
  ema50: number;
  ema200: number;
  stopPrice: number | null;
  targetPrice: number | null;
  stopPct: number;
  entryReferencePrice?: number;
  suggestedInvestment?: number;
  suggestedQuantity?: number;
  candleTime: number | null;
};

export type V3BacktestResult = {
  symbol: string;
  trainReturnPct: number;
  validationReturnPct: number;
  validationDrawdownPct: number;
  validationTrades: number;
  validationWinRate: number;
  validationProfitFactor: number;
  positiveWindows: number;
  windows: number;
  buyHoldValidationPct: number;
  sampleSufficient: boolean;
  passed: boolean;
};

type Simulation = {
  returnPct: number;
  maxDrawdown: number;
  trades: number;
  wins: number;
  grossProfit: number;
  grossLoss: number;
};

const FEE = 0.001;
const SLIPPAGE = 0.0005;
const RISK_PER_TRADE = 0.01;
const MAX_EXPOSURE = 0.20;
const MIN_STOP = 0.02;
const MAX_STOP = 0.04;

const RSI_BANDS: Record<string, [number, number]> = {
  BTC: [45, 65],
  ETH: [45, 68],
  SOL: [50, 70],
  BNB: [45, 65],
  XRP: [50, 65],
};

function emaSeries(values: number[], period: number): number[] {
  const output = Array<number>(values.length).fill(0);
  if (values.length < period) return output;
  let value = values.slice(0, period).reduce((sum, item) => sum + item, 0) / period;
  output[period - 1] = value;
  const multiplier = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    value = values[i] * multiplier + value * (1 - multiplier);
    output[i] = value;
  }
  return output;
}

function rsiSeries(values: number[], period = 14): number[] {
  const output = Array<number>(values.length).fill(50);
  if (values.length <= period) return output;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const difference = values[i] - values[i - 1];
    if (difference > 0) gains += difference;
    else losses -= difference;
  }
  let averageGain = gains / period;
  let averageLoss = losses / period;
  output[period] = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);
  for (let i = period + 1; i < values.length; i++) {
    const difference = values[i] - values[i - 1];
    averageGain = (averageGain * (period - 1) + Math.max(difference, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-difference, 0)) / period;
    output[i] = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);
  }
  return output;
}

function atrPercent(candles: V3Candle[], index: number, period = 14): number {
  const start = Math.max(1, index - period + 1);
  let total = 0;
  let count = 0;
  for (let i = start; i <= index; i++) {
    const candle = candles[i];
    const previousClose = candles[i - 1].close;
    const trueRange = Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - previousClose),
      Math.abs(candle.low - previousClose),
    );
    if (Number.isFinite(trueRange) && trueRange >= 0) {
      total += trueRange;
      count++;
    }
  }
  const close = candles[index]?.close || 0;
  return count && close > 0 ? total / count / close : 0;
}

function clampStop(value: number): number {
  return Math.max(MIN_STOP, Math.min(MAX_STOP, value));
}

function buyHoldReturn(candles: V3Candle[], from: number, to: number): number {
  if (to <= from || !candles[from] || !candles[to - 1]) return 0;
  const entry = candles[from].open * (1 + SLIPPAGE);
  const exit = candles[to - 1].close * (1 - SLIPPAGE);
  if (entry <= 0) return 0;
  const netEntry = entry * (1 + FEE);
  const netExit = exit * (1 - FEE);
  return (netExit / netEntry - 1) * 100;
}

function simulateRange(
  candles: V3Candle[],
  fast: number[],
  slow: number[],
  trend: number[],
  strength: number[],
  from: number,
  to: number,
  initial: number,
  rsiBand: [number, number],
): Simulation {
  let cash = initial;
  let quantity = 0;
  let entryPrice = 0;
  let entryCost = 0;
  let stopPrice = 0;
  let targetPrice = 0;
  let peak = initial;
  let maxDrawdown = 0;
  let trades = 0;
  let wins = 0;
  let grossProfit = 0;
  let grossLoss = 0;

  const start = Math.max(from, 201);
  const end = Math.min(to, candles.length);

  for (let i = start; i < end; i++) {
    const candle = candles[i];
    let exited = false;

    if (quantity > 0) {
      let referenceExit = 0;

      // Conservative intrabar assumption: if stop and target both trade in one candle,
      // count the stop first because OHLC data does not reveal the true path.
      if (candle.low <= stopPrice) {
        referenceExit = stopPrice;
      } else if (candle.high >= targetPrice) {
        referenceExit = targetPrice;
      } else {
        const previousTrendExit =
          fast[i - 1] < slow[i - 1] ||
          candles[i - 1].close < slow[i - 1] ||
          strength[i - 1] >= 75;
        if (previousTrendExit) referenceExit = candle.open;
      }

      if (referenceExit > 0) {
        const fill = referenceExit * (1 - SLIPPAGE);
        const proceeds = fill * quantity * (1 - FEE);
        const netPnl = proceeds - entryCost;
        cash += proceeds;
        trades++;
        if (netPnl > 0) {
          wins++;
          grossProfit += netPnl;
        } else {
          grossLoss += Math.abs(netPnl);
        }
        quantity = 0;
        entryPrice = 0;
        entryCost = 0;
        stopPrice = 0;
        targetPrice = 0;
        exited = true;
      }
    }

    if (!exited && quantity === 0 && i >= 202) {
      // Signal is confirmed on candle i-1; execution is at the next candle open.
      const crossedUp = fast[i - 2] <= slow[i - 2] && fast[i - 1] > slow[i - 1];
      const trendRising = trend[i - 1] > trend[i - 6];
      const trendOk = candles[i - 1].close > trend[i - 1] && trendRising;
      const rsiOk = strength[i - 1] >= rsiBand[0] && strength[i - 1] <= rsiBand[1];

      if (crossedUp && trendOk && rsiOk) {
        const stopPct = clampStop(atrPercent(candles, i - 1, 14) * 2);
        const riskBudget = cash * RISK_PER_TRADE;
        const allocation = Math.min(cash * MAX_EXPOSURE, riskBudget / stopPct, cash);
        const fill = candle.open * (1 + SLIPPAGE);
        const buyQuantity = allocation / (fill * (1 + FEE));

        if (buyQuantity > 0 && Number.isFinite(buyQuantity) && fill > 0) {
          entryPrice = fill;
          entryCost = fill * buyQuantity * (1 + FEE);
          cash -= entryCost;
          quantity = buyQuantity;
          stopPrice = entryPrice * (1 - stopPct);
          targetPrice = entryPrice * (1 + stopPct * 2);
        }
      }
    }

    const equity = cash + quantity * candle.close;
    peak = Math.max(peak, equity);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, ((peak - equity) / peak) * 100);
  }

  if (quantity > 0 && end > start) {
    const finalClose = candles[end - 1].close;
    const fill = finalClose * (1 - SLIPPAGE);
    const proceeds = fill * quantity * (1 - FEE);
    const netPnl = proceeds - entryCost;
    cash += proceeds;
    trades++;
    if (netPnl > 0) {
      wins++;
      grossProfit += netPnl;
    } else {
      grossLoss += Math.abs(netPnl);
    }
  }

  const returnPct = initial > 0 ? (cash / initial - 1) * 100 : 0;
  peak = Math.max(peak, cash);
  if (peak > 0) maxDrawdown = Math.max(maxDrawdown, ((peak - cash) / peak) * 100);

  return { returnPct, maxDrawdown, trades, wins, grossProfit, grossLoss };
}

export function evaluateV3Signal(
  symbol: string,
  candles: V3Candle[],
  position: V3Position = null,
  paperCapital = 500,
): V3Signal {
  if (!Array.isArray(candles) || candles.length < 206) {
    return {
      symbol, action: 'SIN DATOS', reason: 'Se necesitan al menos 206 velas cerradas de 15 minutos.',
      price: 0, rsi: 50, ema20: 0, ema50: 0, ema200: 0,
      stopPrice: null, targetPrice: null, stopPct: 0, candleTime: null,
    };
  }

  const prices = candles.map(candle => candle.close);
  const fast = emaSeries(prices, 20);
  const slow = emaSeries(prices, 50);
  const trend = emaSeries(prices, 200);
  const strength = rsiSeries(prices, 14);
  const lastIndex = candles.length - 1;
  const last = candles[lastIndex];
  const band = RSI_BANDS[symbol] || [45, 65];
  const stopPct = clampStop(atrPercent(candles, lastIndex, 14) * 2);
  const entryReferencePrice = last.close * (1 + SLIPPAGE);
  const riskBudget = Math.max(0, paperCapital) * RISK_PER_TRADE;
  const suggestedInvestment = Math.min(Math.max(0, paperCapital) * MAX_EXPOSURE, riskBudget / stopPct, Math.max(0, paperCapital));
  const suggestedQuantity = entryReferencePrice > 0 ? suggestedInvestment / (entryReferencePrice * (1 + FEE)) : 0;
  const entryPlan = { entryReferencePrice, suggestedInvestment, suggestedQuantity };
  const crossedUp = fast[lastIndex - 1] <= slow[lastIndex - 1] && fast[lastIndex] > slow[lastIndex];
  const crossedDown = fast[lastIndex - 1] >= slow[lastIndex - 1] && fast[lastIndex] < slow[lastIndex];
  const trendRising = trend[lastIndex] > trend[Math.max(0, lastIndex - 5)];
  const trendOk = last.close > trend[lastIndex] && trendRising;
  const rsiOk = strength[lastIndex] >= band[0] && strength[lastIndex] <= band[1];

  if (position && position.qty > 0 && position.avg > 0) {
    const stop = position.avg * (1 - stopPct);
    const target = position.avg * (1 + stopPct * 2);
    if (last.close <= stop) {
      return { symbol, action: 'VENTA PAPER', reason: 'Cierre por debajo del stop dinámico basado en ATR.', price: last.close, rsi: strength[lastIndex], ema20: fast[lastIndex], ema50: slow[lastIndex], ema200: trend[lastIndex], stopPrice: stop, targetPrice: target, stopPct, candleTime: last.time };
    }
    if (last.close >= target) {
      return { symbol, action: 'VENTA PAPER', reason: 'Objetivo 2:1 alcanzado; señal de toma de beneficio.', price: last.close, rsi: strength[lastIndex], ema20: fast[lastIndex], ema50: slow[lastIndex], ema200: trend[lastIndex], stopPrice: stop, targetPrice: target, stopPct, candleTime: last.time };
    }
    if (crossedDown || last.close < slow[lastIndex] || strength[lastIndex] >= 75) {
      return { symbol, action: 'VENTA PAPER', reason: 'Señal de salida: cruce bajista, pérdida de EMA 50 o RSI ≥ 75.', price: last.close, rsi: strength[lastIndex], ema20: fast[lastIndex], ema50: slow[lastIndex], ema200: trend[lastIndex], stopPrice: stop, targetPrice: target, stopPct, candleTime: last.time };
    }
    return { symbol, action: 'MANTENER', reason: 'La posición sigue dentro de los límites; continuar verificando cada vela cerrada.', price: last.close, rsi: strength[lastIndex], ema20: fast[lastIndex], ema50: slow[lastIndex], ema200: trend[lastIndex], stopPrice: stop, targetPrice: target, stopPct, candleTime: last.time };
  }

  if (symbol !== 'SOL') {
    return { symbol, action: 'OBSERVAR', reason: 'Activo en observación. SOL es el único candidato inicial de V3; no se habilita entrada en este activo.', price: last.close, rsi: strength[lastIndex], ema20: fast[lastIndex], ema50: slow[lastIndex], ema200: trend[lastIndex], stopPrice: last.close * (1 - stopPct), targetPrice: last.close * (1 + stopPct * 2), stopPct, candleTime: last.time };
  }

  if (crossedUp && trendOk && rsiOk) {
    return { symbol, action: 'COMPRA PAPER', reason: 'Señal confirmada al cierre: cruce alcista EMA 20/50, precio sobre EMA 200 ascendente y RSI dentro de la banda 50–70. La entrada se estima en la apertura de la próxima vela; confirmar el precio antes de simularla.', price: last.close, rsi: strength[lastIndex], ema20: fast[lastIndex], ema50: slow[lastIndex], ema200: trend[lastIndex], stopPrice: entryReferencePrice * (1 - stopPct), targetPrice: entryReferencePrice * (1 + stopPct * 2), stopPct, ...entryPlan, candleTime: last.time };
  }

  const reason = !trendOk
    ? 'Esperar: el precio no está por encima de una EMA 200 ascendente.'
    : !rsiOk
      ? 'Esperar: RSI fuera de la banda 50–70.'
      : crossedDown
        ? 'Esperar: cruce bajista EMA 20/50.'
        : 'Esperar: no se confirmó un cruce alcista EMA 20/50 en una vela cerrada.';

  return { symbol, action: 'ESPERAR', reason, price: last.close, rsi: strength[lastIndex], ema20: fast[lastIndex], ema50: slow[lastIndex], ema200: trend[lastIndex], stopPrice: entryReferencePrice * (1 - stopPct), targetPrice: entryReferencePrice * (1 + stopPct * 2), stopPct, ...entryPlan, candleTime: last.time };
}

export function runV3Backtest(symbol: string, candles: V3Candle[], initial = 100): V3BacktestResult {
  const prices = candles.map(candle => candle.close);
  if (candles.length < 220 || initial <= 0) {
    return {
      symbol, trainReturnPct: 0, validationReturnPct: 0, validationDrawdownPct: 0,
      validationTrades: 0, validationWinRate: 0, validationProfitFactor: 0,
      positiveWindows: 0, windows: 0, buyHoldValidationPct: 0,
      sampleSufficient: false, passed: false,
    };
  }

  const fast = emaSeries(prices, 20);
  const slow = emaSeries(prices, 50);
  const trend = emaSeries(prices, 200);
  const strength = rsiSeries(prices, 14);
  const rsiBand: [number, number] = RSI_BANDS[symbol] || [45, 65];
  const trainEnd = Math.floor(candles.length * 0.70);
  const train = simulateRange(candles, fast, slow, trend, strength, 201, trainEnd, initial, rsiBand);

  const fold = Math.floor(candles.length * 0.10);
  const tests: Simulation[] = [];
  const holds: number[] = [];
  for (let window = 0; window < 3; window++) {
    const from = trainEnd + window * fold;
    const to = window === 2 ? candles.length : Math.min(candles.length, trainEnd + (window + 1) * fold);
    if (to - from <= 210) continue;
    tests.push(simulateRange(candles, fast, slow, trend, strength, from, to, initial, rsiBand));
    holds.push(buyHoldReturn(candles, from, to));
  }

  const validationReturnPct = tests.length ? tests.reduce((sum, result) => sum + result.returnPct, 0) / tests.length : 0;
  const validationDrawdownPct = tests.length ? Math.max(...tests.map(result => result.maxDrawdown)) : 0;
  const validationTrades = tests.reduce((sum, result) => sum + result.trades, 0);
  const validationWins = tests.reduce((sum, result) => sum + result.wins, 0);
  const grossProfit = tests.reduce((sum, result) => sum + result.grossProfit, 0);
  const grossLoss = tests.reduce((sum, result) => sum + result.grossLoss, 0);
  const validationProfitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;
  const positiveWindows = tests.filter(result => result.returnPct > 0).length;
  const buyHoldValidationPct = holds.length ? holds.reduce((sum, value) => sum + value, 0) / holds.length : 0;
  const sampleSufficient = validationTrades >= 30;
  const passed =
    sampleSufficient &&
    tests.length === 3 &&
    positiveWindows >= 2 &&
    validationReturnPct > 0 &&
    validationProfitFactor >= 1.2 &&
    validationDrawdownPct <= 8;

  return {
    symbol,
    trainReturnPct: train.returnPct,
    validationReturnPct,
    validationDrawdownPct,
    validationTrades,
    validationWinRate: validationTrades ? validationWins / validationTrades * 100 : 0,
    validationProfitFactor,
    positiveWindows,
    windows: tests.length,
    buyHoldValidationPct,
    sampleSufficient,
    passed,
  };
}
