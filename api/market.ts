export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 's-maxage=20, stale-while-revalidate=40');
  const allowed = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT'];
  const symbol = String(req.query?.symbol || '').toUpperCase();
  if (!allowed.includes(symbol)) return res.status(400).json({ error: 'Símbolo no permitido' });

  const providers: string[] = [];
  const binanceHosts = ['https://api.binance.com','https://api1.binance.com','https://api2.binance.com','https://api3.binance.com'];
  for (const host of binanceHosts) {
    try {
      const response = await fetch(host + '/api/v3/klines?symbol=' + symbol + '&interval=15m&limit=100', { headers: { 'Accept': 'application/json' } });
      if (!response.ok) { providers.push('Binance ' + response.status); continue; }
      const rows: any[] = await response.json();
      if (!Array.isArray(rows) || rows.length < 30) { providers.push('Binance datos insuficientes'); continue; }
      const candles = rows.map(row => ({ time: Number(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), volume: Number(row[5]) }));
      return res.status(200).json({ symbol, source: 'Binance Spot', candles, updatedAt: Date.now() });
    } catch (e: any) { providers.push('Binance: ' + (e?.message || 'conexión fallida')); }
  }

  const product = symbol.replace('USDT','-USD');
  try {
    const response = await fetch('https://api.exchange.coinbase.com/products/' + product + '/candles?granularity=900', { headers: { 'Accept': 'application/json', 'User-Agent': 'CryptoLab-PaperTrading/1.0' } });
    if (response.ok) {
      const rows: any[] = await response.json();
      if (Array.isArray(rows) && rows.length >= 30) {
        const candles = rows.slice(0,100).reverse().map(row => ({ time: Number(row[0])*1000, low: Number(row[1]), high: Number(row[2]), open: Number(row[3]), close: Number(row[4]), volume: Number(row[5]) }));
        return res.status(200).json({ symbol, source: 'Coinbase Exchange', candles, updatedAt: Date.now() });
      }
      providers.push('Coinbase datos insuficientes');
    } else providers.push('Coinbase ' + response.status);
  } catch (e: any) { providers.push('Coinbase: ' + (e?.message || 'conexión fallida')); }

  const krakenPair: Record<string,string> = { BTCUSDT:'XBTUSD', ETHUSDT:'ETHUSD', SOLUSDT:'SOLUSD', BNBUSDT:'BNBUSD', XRPUSDT:'XRPUSD' };
  try {
    const response = await fetch('https://api.kraken.com/0/public/OHLC?pair=' + krakenPair[symbol] + '&interval=15', { headers: { 'Accept': 'application/json' } });
    if (response.ok) {
      const body: any = await response.json();
      const key = body.result && Object.keys(body.result).find(k => k !== 'last');
      const rows: any[] = key ? body.result[key] : [];
      if (!body.error?.length && rows.length >= 30) {
        const candles = rows.slice(-100).map(row => ({ time: Number(row[0])*1000, open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), volume: Number(row[6]) }));
        return res.status(200).json({ symbol, source: 'Kraken', candles, updatedAt: Date.now() });
      }
      providers.push('Kraken datos insuficientes o par no disponible');
    } else providers.push('Kraken ' + response.status);
  } catch (e: any) { providers.push('Kraken: ' + (e?.message || 'conexión fallida')); }

  return res.status(502).json({ error: 'Ningún proveedor de mercado respondió correctamente', providers });
}