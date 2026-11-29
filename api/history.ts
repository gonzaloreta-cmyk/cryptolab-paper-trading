export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  const allowed=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT'];
  const symbol=String(req.query?.symbol||'').toUpperCase();
  if(!allowed.includes(symbol))return res.status(400).json({error:'Símbolo no permitido'});
  const end=Date.now(), start=end-90*24*60*60*1000, interval=15*60*1000, chunk=1000*interval;
  const hosts=['https://api.binance.com','https://api1.binance.com','https://api2.binance.com','https://api3.binance.com'];
  const errors:string[]=[];
  for(const host of hosts){
    try{
      const starts:number[]=[];
      for(let t=start;t<end;t+=chunk)starts.push(t);
      const batches=await Promise.all(starts.map(async from=>{
        const to=Math.min(from+chunk-1,end);
        const response=await fetch(host+'/api/v3/klines?symbol='+symbol+'&interval=15m&startTime='+from+'&endTime='+to+'&limit=1000');
        if(!response.ok)throw new Error('HTTP '+response.status);
        return await response.json() as any[];
      }));
      const unique=new Map<number,any>();
      for(const batch of batches)for(const row of batch)unique.set(Number(row[0]),row);
      const candles=[...unique.values()].sort((a,b)=>Number(a[0])-Number(b[0])).map(row=>({time:Number(row[0]),open:Number(row[1]),high:Number(row[2]),low:Number(row[3]),close:Number(row[4]),volume:Number(row[5])}));
      if(candles.length<500)throw new Error('Historial insuficiente: '+candles.length+' velas');
      return res.status(200).json({symbol,source:'Binance Spot',days:90,interval:'15m',candles,updatedAt:Date.now()});
    }catch(e:any){errors.push(host+': '+(e?.message||'fallo'));}
  }
  return res.status(502).json({error:'No se pudo descargar el histórico de 90 días desde Binance',details:errors});
}