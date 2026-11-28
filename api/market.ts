export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
  const allowed = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT'];
  const symbol = String(req.query?.symbol || '').toUpperCase();
  if (!allowed.includes(symbol)) return res.status(400).json({ error: 'Símbolo no permitido' });
  try {
    const upstream = await fetch('https://api.binance.com/api/v3/klines?symbol=' + symbol + '&interval=15m&limit=100');
    if (!upstream.ok) throw new Error('Proveedor de mercado respondió ' + upstream.status);
    const rows: any[] = await upstream.json();
    const candles = rows.map(row => ({ time: Number(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), volume: Number(row[5]) }));
    return res.status(200).json({ symbol, source: 'Binance Spot', candles, updatedAt: Date.now() });
  } catch (error: any) {
    return res.status(502).json({ error: 'No se pudo obtener el mercado público', detail: error?.message || 'Error de conexión' });
  }
}