const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT"];
const FEE = 0.001;
const SLIPPAGE = 0.0005;
const STOP_LOSS = 0.03;
const TAKE_PROFIT = 0.06;
const MAX_EXPOSURE = 0.20;
const MAX_DRAWDOWN = 0.15;

if (!SUPABASE_URL || !SERVICE_KEY) {
  throw new Error("Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en los secrets.");
}

async function db(path, options = {}) {
  const response = await fetch(SUPABASE_URL + "/rest/v1/" + path, {
    ...options,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: "Bearer " + SERVICE_KEY,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const body = await response.text();
  if (!response.ok) throw new Error("Supabase " + response.status + ": " + body);
  return body ? JSON.parse(body) : null;
}

async function candlesFor(symbol) {
  const hosts = ["https://api.binance.com", "https://api1.binance.com", "https://api2.binance.com"];
  let lastError = "No hubo respuesta de Binance.";
  for (const host of hosts) {
    try {
      const response = await fetch(host + "/api/v3/klines?symbol=" + symbol + "&interval=15m&limit=100");
      if (!response.ok) throw new Error("Binance HTTP " + response.status);
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length < 30) throw new Error("Histórico insuficiente para " + symbol);
      // Binance incluye la vela en curso al final: se excluye y solo se evalúan velas cerradas.
      return rows.slice(0, -1).map(row => ({
        time: Number(row[0]),
        close: Number(row[4]),
      }));
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(lastError);
}

function ema(values, period) {
  if (values.length < period) return 0;
  const k = 2 / (period + 1);
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (const item of values.slice(period)) value = item * k + value * (1 - k);
  return value;
}

function rsi(values, period = 14) {
  if (values.length <= period) return 50;
  let gains = 0, losses = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return 100;
  return 100 - 100 / (1 + gains / losses);
}

function appendDecision(decisions, text) {
  return [text, ...(Array.isArray(decisions) ? decisions : [])].slice(0, 100);
}

async function saveState(state) {
  await db("paper_state?user_id=eq." + encodeURIComponent(state.user_id), {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      capital: state.capital,
      cash: state.cash,
      positions: state.positions,
      peak: state.peak,
      auto_enabled: state.auto_enabled,
      processed: state.processed,
      decisions: state.decisions,
      updated_at: new Date().toISOString(),
    }),
  });
}

async function processAccount(state, market) {
  const userId = state.user_id;
  let cash = Number(state.cash);
  const capital = Number(state.capital);
  let positions = state.positions && typeof state.positions === "object" ? { ...state.positions } : {};
  let peak = Number(state.peak) || capital;
  let processed = state.processed && typeof state.processed === "object" ? { ...state.processed } : {};
  let decisions = Array.isArray(state.decisions) ? [...state.decisions] : [];
  let autoEnabled = true;

  const equityNow = cash + Object.entries(positions).reduce((sum, [symbol, p]) => {
    const marketPrice = market[symbol]?.last?.close || 0;
    return sum + (Number(p?.qty) || 0) * marketPrice;
  }, 0);
  peak = Math.max(peak, equityNow);

  if (equityNow <= peak * (1 - MAX_DRAWDOWN)) {
    autoEnabled = false;
    decisions = appendDecision(decisions, "Corte global: drawdown del 15%; bot pausado automáticamente.");
    await saveState({ ...state, cash, positions, peak, auto_enabled: autoEnabled, processed, decisions });
    console.log("PAUSADO por drawdown:", userId);
    return;
  }

  for (const symbol of SYMBOLS) {
    const ticker = symbol.replace("USDT", "");
    const bars = market[ticker];
    if (!bars || bars.length < 30) throw new Error("No hay velas cerradas suficientes para " + ticker);
    const candle = bars[bars.length - 1];
    const previousCandle = bars[bars.length - 2];
    const candleKey = String(candle.time);
    if (String(processed[ticker] || "") === candleKey) continue;

    const values = bars.map(bar => bar.close);
    const fast = ema(values, 9);
    const slow = ema(values, 21);
    const fastPrev = ema(values.slice(0, -1), 9);
    const slowPrev = ema(values.slice(0, -1), 21);
    const strength = rsi(values, 14);
    const position = positions[ticker] || { qty: 0, avg: 0 };
    const qtyHeld = Number(position.qty) || 0;
    const avg = Number(position.avg) || 0;

    let side = null;
    let reason = "Sin señal: condiciones EMA/RSI no cumplidas.";
    if (qtyHeld > 0 && candle.close <= avg * (1 - STOP_LOSS)) {
      side = "VENTA"; reason = "Stop loss 3% alcanzado.";
    } else if (qtyHeld > 0 && candle.close >= avg * (1 + TAKE_PROFIT)) {
      side = "VENTA"; reason = "Take profit 6% alcanzado.";
    } else if (qtyHeld > 0 && fastPrev >= slowPrev && fast < slow) {
      side = "VENTA"; reason = "Cruce bajista EMA 9/21.";
    } else if (qtyHeld > 0 && strength >= 76) {
      side = "VENTA"; reason = "RSI igual o superior a 76.";
    } else if (qtyHeld === 0 && fastPrev <= slowPrev && fast > slow && strength >= 45 && strength <= 68) {
      side = "COMPRA"; reason = "Cruce alcista EMA 9/21 y RSI entre 45 y 68.";
    }

    if (side) {
      const fill = candle.close * (side === "COMPRA" ? 1 + SLIPPAGE : 1 - SLIPPAGE);
      const amount = side === "COMPRA" ? Math.min(equityNow * MAX_EXPOSURE, cash) : 0;
      const tradeQty = side === "COMPRA" ? amount / (fill * (1 + FEE)) : qtyHeld;
      if (tradeQty > 0) {
        const tradeId = "bot-" + userId + "-" + ticker + "-" + candleKey;
        const existing = await db("paper_trades?id=eq." + encodeURIComponent(tradeId) + "&select=id,user_id,symbol,side,price,qty,fee,reason");
        let recordedTrade = existing[0];
        if (!recordedTrade) {
          const feeToRecord = fill * tradeQty * FEE;
          await db("paper_trades", {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({
              id: tradeId,
              user_id: userId,
              symbol: ticker,
              side,
              price: fill,
              qty: tradeQty,
              fee: feeToRecord,
              executed_at: new Date(candle.time).toISOString(),
              reason: "BOT: " + reason,
            }),
          });
          recordedTrade = { side, price: fill, qty: tradeQty, fee: feeToRecord, reason: "BOT: " + reason };
        }

        // Si una ejecución anterior guardó la operación pero falló al actualizar paper_state,
        // se reconstruye el saldo desde el registro existente sin duplicar la orden.
        const executedSide = recordedTrade.side;
        const executedPrice = Number(recordedTrade.price);
        const executedQty = Number(recordedTrade.qty);
        const executedFee = Number(recordedTrade.fee);
        if (executedSide === "COMPRA") {
          cash -= executedPrice * executedQty + executedFee;
          positions[ticker] = {
            qty: qtyHeld + executedQty,
            avg: ((avg * qtyHeld) + executedPrice * executedQty) / (qtyHeld + executedQty),
          };
        } else {
          cash += executedPrice * executedQty - executedFee;
          positions[ticker] = { qty: 0, avg: 0 };
        }
        decisions = appendDecision(decisions, ticker + ": " + (recordedTrade.reason || reason));
      }
    } else {
      decisions = appendDecision(decisions, ticker + ": " + reason + " (RSI " + strength.toFixed(1) + ")");
    }
    processed[ticker] = candleKey;
  }

  await saveState({ ...state, cash, positions, peak, auto_enabled: autoEnabled, processed, decisions });
  console.log("Cuenta procesada:", userId, "efectivo:", cash.toFixed(2), "bot activo:", autoEnabled);
}

const activeAccounts = await db("paper_state?select=user_id,capital,cash,positions,peak,auto_enabled,processed,decisions&auto_enabled=eq.true");
console.log("Cuentas con bot activo:", activeAccounts.length);
if (!activeAccounts.length) process.exit(0);

const market = {};
for (const symbol of SYMBOLS) {
  const ticker = symbol.replace("USDT", "");
  market[ticker] = await candlesFor(symbol);
}

for (const state of activeAccounts) {
  try {
    await processAccount(state, market);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Error procesando cuenta", state.user_id, message);
    await saveState({
      ...state,
      auto_enabled: false,
      decisions: appendDecision(state.decisions, "Bot pausado por error de ejecución: " + message),
    });
  }
}
