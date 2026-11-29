export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control','s-maxage=300, stale-while-revalidate=600');
  const allowed=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT'];
  const symbol=String(req.query?.symbol||'').toUpperCase();
  if(!allowed.includes(symbol))return res.status(400).json({error:'Símbolo no permitido'});
  const instId=symbol.replace('USDT','-USDT');
  const end=Date.now(),start=end-90*24*60*60*1000;
  const candles=new Map<number,any>();
  let after:string|undefined;
  let pages=0;
  try{
    while(pages<40){
      const params=new URLSearchParams({instId,bar:'15m',limit:'300'});
      if(after)params.set('after',after);
      const response=await fetch('https://www.okx.com/api/v5/market/history-candles?'+params.toString(),{headers:{'Accept':'application/json'}});
      if(!response.ok)throw new Error('OKX HTTP '+response.status);
      const body=await response.json() as any;
      if(body.code!=='0')throw new Error('OKX '+body.code+': '+body.msg);
      const rows:any[]=Array.isArray(body.data)?body.data:[];
      if(!rows.length)break;
      let oldest=Number.POSITIVE_INFINITY;
      for(const row of rows){
        const ts=Number(row[0]);oldest=Math.min(oldest,ts);
        if(ts>=start&&ts<end&&row[8]==='1'){
          candles.set(ts,{time:ts,open:Number(row[1]),high:Number(row[2]),low:Number(row[3]),close:Number(row[4]),volume:Number(row[5])});
        }
      }
      pages++;
      if(oldest<=start)break;
      const next=String(oldest);
      if(next===after)break;
      after=next;
    }
    const result=[...candles.values()].sort((a,b)=>a.time-b.time);
    const coverage=result.length?result[result.length-1].time-result[0].time:0;
    if(result.length<8000||coverage<89*24*60*60*1000){
      return res.status(502).json({error:'OKX no entregó 90 días completos para '+symbol,source:'OKX',candles:result.length,pages,coverageDays:Number((coverage/86400000).toFixed(1))});
    }
    return res.status(200).json({symbol,source:'OKX Spot',days:90,interval:'15m',candles:result,updatedAt:Date.now(),pages});
  }catch(e:any){
    return res.status(502).json({error:'Falló la descarga histórica desde OKX para '+symbol,details:e?.message||'Error desconocido',pages});
  }
}