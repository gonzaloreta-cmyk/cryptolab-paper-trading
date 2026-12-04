import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { supabase } from './AuthGate';
import { evaluateV3Signal, runV3Backtest, type V3BacktestResult } from './strategyV3';
import { Activity, ArrowDownRight, ArrowUpRight, RefreshCw, ShieldCheck, Wallet, RotateCcw, UserRound, Eye, EyeOff } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type Candle = { time:number; open:number; high:number; low:number; close:number; volume:number };
type Asset = { symbol:string; price:number; change:number; history:number[]; candles:Candle[]; candleTime:number; updated:number; source:string };
type Position = { qty:number; avg:number };
type Trade = { id:string; symbol:string; side:'COMPRA'|'VENTA'; price:number; qty:number; fee:number; time:string; reason:string };
const symbols = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT'];
const fmt = (n:number) => new Intl.NumberFormat('es-UY',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(n);
function ema(values:number[], period:number) { if(values.length<period)return 0; const k=2/(period+1); let value=values.slice(0,period).reduce((a,b)=>a+b,0)/period; for(const item of values.slice(period)) value=item*k+value*(1-k); return value; }
function rsi(values:number[], period=14) { if(values.length<=period)return 50; let gains=0,losses=0; for(let i=values.length-period;i<values.length;i++){const diff=values[i]-values[i-1];if(diff>0)gains+=diff;else losses-=diff;} if(losses===0)return 100; return 100-100/(1+gains/losses); }

type BacktestResult={symbol:string;trades:number;wins:number;winRate:number;returnPct:number;maxDrawdown:number;endingEquity:number;bars:number};
type PortfolioResult={trades:number;wins:number;winRate:number;returnPct:number;maxDrawdown:number;endingEquity:number;bars:number};
function runBacktest(symbol:string,prices:number[],initial=500):BacktestResult {
 let cash=initial,qty=0,entry=0,peak=initial,maxDrawdown=0,wins=0,closed=0;
 for(let i=30;i<prices.length;i++){
  const history=prices.slice(0,i+1),prev=prices.slice(0,i),fast=ema(history,9),slow=ema(history,21),fastPrev=ema(prev,9),slowPrev=ema(prev,21),strength=rsi(history,14),price=prices[i];
  const equity=cash+qty*price; peak=Math.max(peak,equity); maxDrawdown=Math.max(maxDrawdown,(peak-equity)/peak*100);
  if(equity<=peak*.85){if(qty>0){const fill=price*.9995,fee=fill*qty*.001;cash+=fill*qty-fee;closed++;qty=0;}break;}
  if(qty>0&&(price<=entry*.97||price>=entry*1.06||(fastPrev>=slowPrev&&fast<slow)||strength>=76)){const fill=price*.9995,fee=fill*qty*.001,pnl=(fill-entry)*qty-fee;cash+=fill*qty-fee;if(pnl>0)wins++;closed++;qty=0;entry=0;}
  else if(qty===0&&fastPrev<=slowPrev&&fast>slow&&strength>=45&&strength<=68){const fill=price*1.0005,spend=Math.min(cash*.2,cash),buyQty=spend/(fill*1.001);if(buyQty>0){cash-=fill*buyQty+fill*buyQty*.001;qty=buyQty;entry=fill;}}
 }
 const endingEquity=cash+qty*(prices[prices.length-1]||0);peak=Math.max(peak,endingEquity);maxDrawdown=Math.max(maxDrawdown,(peak-endingEquity)/peak*100);
 return {symbol,trades:closed,wins,winRate:closed?wins/closed*100:0,returnPct:(endingEquity/initial-1)*100,maxDrawdown,endingEquity,bars:prices.length};
}
function runPortfolioBacktest(series:Record<string,number[]>,initial=500):PortfolioResult {
 const names=Object.keys(series),length=Math.min(...names.map(n=>series[n].length));
 let cash=initial,peak=initial,maxDrawdown=0,closed=0,wins=0;
 const pos:Record<string,{qty:number;entry:number}>={}; for(const n of names)pos[n]={qty:0,entry:0};
 for(let i=30;i<length;i++){
  const equity=cash+names.reduce((sum,n)=>sum+pos[n].qty*series[n][i],0); peak=Math.max(peak,equity); maxDrawdown=Math.max(maxDrawdown,(peak-equity)/peak*100);
  if(equity<=peak*.85){for(const n of names){const p=pos[n],price=series[n][i];if(p.qty>0){const fill=price*.9995;cash+=fill*p.qty*.999;closed++;p.qty=0;}}break;}
  for(const n of names){const prices=series[n],price=prices[i],p=pos[n],hist=prices.slice(0,i+1),prev=prices.slice(0,i);
   const fast=ema(hist,9),slow=ema(hist,21),fastPrev=ema(prev,9),slowPrev=ema(prev,21),strength=rsi(hist,14);
   if(p.qty>0&&(price<=p.entry*.97||price>=p.entry*1.06||(fastPrev>=slowPrev&&fast<slow)||strength>=76)){const fill=price*.9995,proceeds=fill*p.qty*.999,cost=p.entry*p.qty*1.001;if(proceeds-cost>0)wins++;cash+=proceeds;closed++;p.qty=0;p.entry=0;}
   else if(p.qty===0&&fastPrev<=slowPrev&&fast>slow&&strength>=45&&strength<=68){const current=cash+names.reduce((sum,k)=>sum+pos[k].qty*series[k][i],0),allocation=Math.min(initial*.2,cash,current*.2),fill=price*1.0005,qty=allocation/(fill*1.001);if(qty>0){cash-=fill*qty*1.001;p.qty=qty;p.entry=fill;}}
  }
 }
 const last=length-1,endingEquity=cash+names.reduce((sum,n)=>sum+pos[n].qty*series[n][last],0);peak=Math.max(peak,endingEquity);maxDrawdown=Math.max(maxDrawdown,(peak-endingEquity)/peak*100);
 return {trades:closed,wins,winRate:closed?wins/closed*100:0,returnPct:(endingEquity/initial-1)*100,maxDrawdown,endingEquity,bars:length};
}


type AdaptiveResult={symbol:string;trades:number;wins:number;winRate:number;returnPct:number;maxDrawdown:number;endingEquity:number;bars:number;avgStopPct:number;buyHoldPct:number};
type StrategyComparison={symbol:string;v1Return:number;v2Return:number;v1Trades:number;v2Trades:number;v2WinRate:number;v2Drawdown:number;buyHold:number};
function atrPercent(candles:Candle[],index:number,period=14){
 const start=Math.max(1,index-period+1);let total=0,count=0;
 for(let i=start;i<=index;i++){const c=candles[i],prev=candles[i-1].close;const tr=Math.max(c.high-c.low,Math.abs(c.high-prev),Math.abs(c.low-prev));if(Number.isFinite(tr)){total+=tr;count++;}}
 return count?total/count/Math.max(candles[index].close,1e-12):0;
}
function runAdaptiveBacktest(symbol:string,candles:Candle[],initial:number):AdaptiveResult{
 const prices=candles.map(c=>c.close),fast=emaSeries(prices,20),slow=emaSeries(prices,50),trend=emaSeries(prices,200),strength=rsiSeries(prices,14);
 const rsiBands:Record<string,[number,number]>={BTC:[45,65],ETH:[45,68],SOL:[48,68],BNB:[45,65],XRP:[50,65]};
 const [rsiMin,rsiMax]=rsiBands[symbol]||[45,65];
 let cash=initial,qty=0,entry=0,stop=0,target=0,peak=initial,maxDD=0,closed=0,wins=0,stopTotal=0,stopCount=0;
 for(let i=201;i<candles.length;i++){
  const c=candles[i];
  if(qty>0){
   let exitPrice=0;
   // Si stop y objetivo se tocan en la misma vela, se aplica el stop primero (supuesto conservador).
   if(c.low<=stop)exitPrice=stop*.9995;
   else if(c.high>=target)exitPrice=target*.9995;
   else if(fast[i-1]<slow[i-1]||strength[i-1]>=75)exitPrice=c.close*.9995;
   if(exitPrice>0){
    const proceeds=exitPrice*qty*.999,cost=entry*qty*1.001;
    if(proceeds>cost)wins++;
    cash+=proceeds;closed++;qty=0;entry=0;stop=0;target=0;
   }
  }
  let equity=cash+qty*c.close;
  peak=Math.max(peak,equity);maxDD=Math.max(maxDD,(peak-equity)/peak*100);
  if(equity<=peak*.85){
   if(qty>0){const fill=c.close*.9995,proceeds=fill*qty*.999,cost=entry*qty*1.001;if(proceeds>cost)wins++;cash+=proceeds;closed++;qty=0;entry=0;}
   break;
  }
  if(qty===0){
   const crossed=fast[i-2]<=slow[i-2]&&fast[i-1]>slow[i-1];
   const trendOk=prices[i-1]>trend[i-1]&&trend[i-1]>0;
   const rsiOk=strength[i-1]>=rsiMin&&strength[i-1]<=rsiMax;
   if(crossed&&trendOk&&rsiOk){
    const volatility=atrPercent(candles,i-1,14);
    const stopPct=Math.max(.02,Math.min(.04,volatility*2));
    const targetPct=stopPct*2;
    const equityAtEntry=cash;
    const allocation=Math.min(cash,equityAtEntry*.20,(equityAtEntry*.01)/stopPct);
    const fill=c.open*1.0005,buyQty=allocation/(fill*1.001);
    if(buyQty>0&&Number.isFinite(buyQty)){
     cash-=fill*buyQty*1.001;qty=buyQty;entry=fill;stop=entry*(1-stopPct);target=entry*(1+targetPct);
     stopTotal+=stopPct;stopCount++;
    }
   }
  }
  equity=cash+qty*c.close;peak=Math.max(peak,equity);maxDD=Math.max(maxDD,(peak-equity)/peak*100);
 }
 const last=prices[prices.length-1]||0,endingEquity=cash+qty*last;
 peak=Math.max(peak,endingEquity);maxDD=Math.max(maxDD,(peak-endingEquity)/peak*100);
 const first=prices[201]||prices[0]||1,buyHoldPct=first>0?(last*.999/(first*1.001)-1)*100:0;
 return {symbol,trades:closed,wins,winRate:closed?wins/closed*100:0,returnPct:(endingEquity/initial-1)*100,maxDrawdown:maxDD,endingEquity,bars:candles.length,avgStopPct:stopCount?stopTotal/stopCount*100:0,buyHoldPct};
}

type VariantMetric={name:string;symbol:string;trainReturn:number;testReturn:number;testDrawdown:number;testTrades:number;testWinRate:number;buyHold:number;windows:number};
function emaSeries(values:number[],period:number){const out:number[]=Array(values.length).fill(0);if(values.length<period)return out;let v=values.slice(0,period).reduce((a,b)=>a+b,0)/period;out[period-1]=v;const k=2/(period+1);for(let i=period;i<values.length;i++){v=values[i]*k+v*(1-k);out[i]=v;}return out;}
function rsiSeries(values:number[],period=14){const out:number[]=Array(values.length).fill(50);if(values.length<=period)return out;let gain=0,loss=0;for(let i=1;i<=period;i++){const d=values[i]-values[i-1];if(d>0)gain+=d;else loss-=d;}let avgG=gain/period,avgL=loss/period;out[period]=avgL===0?100:100-100/(1+avgG/avgL);for(let i=period+1;i<values.length;i++){const d=values[i]-values[i-1];avgG=(avgG*(period-1)+Math.max(d,0))/period;avgL=(avgL*(period-1)+Math.max(-d,0))/period;out[i]=avgL===0?100:100-100/(1+avgG/avgL);}return out;}
function simulateVariant(prices:number[],initial:number,from:number,to:number,rsiMin:number,rsiMax:number,stopPct:number,targetPct:number){
 const fast=emaSeries(prices,20),slow=emaSeries(prices,50),trendLine=emaSeries(prices,200),strength=rsiSeries(prices);
 let cash=initial,qty=0,entry=0,peak=initial,maxDD=0,trades=0,wins=0;
 for(let i=Math.max(from,201);i<to;i++){
  const price=prices[i],equity=cash+qty*price;peak=Math.max(peak,equity);maxDD=Math.max(maxDD,(peak-equity)/peak*100);
  if(equity<=peak*.85){if(qty>0){const fill=price*.9995,proceeds=fill*qty*.999;cash+=proceeds;trades++;qty=0;}break;}
  const crossedDown=fast[i-1]>=slow[i-1]&&fast[i]<slow[i];
  if(qty>0&&(price<=entry*(1-stopPct)||price>=entry*(1+targetPct)||crossedDown||strength[i]>=76)){
   const fill=price*.9995,proceeds=fill*qty*.999,cost=entry*qty*1.001;if(proceeds>cost)wins++;cash+=proceeds;trades++;qty=0;entry=0;
  }else if(qty===0&&fast[i-1]<=slow[i-1]&&fast[i]>slow[i]&&strength[i]>=rsiMin&&strength[i]<=rsiMax&&price>trendLine[i]){
   const allocation=Math.min(cash*.2,(cash+qty*price)*.2),fill=price*1.0005,buyQty=allocation/(fill*1.001);if(buyQty>0){cash-=fill*buyQty*1.001;qty=buyQty;entry=fill;}
  }
 }
 const endEq=cash+qty*(prices[Math.max(from,to-1)]||0);peak=Math.max(peak,endEq);maxDD=Math.max(maxDD,(peak-endEq)/peak*100);
 return {returnPct:(endEq/initial-1)*100,maxDrawdown:maxDD,trades,winRate:trades?wins/trades*100:0};
}
function compareStrategies(symbol:string,prices:number[],initial:number):VariantMetric[]{
 const n=prices.length,trainEnd=Math.floor(n*.7),fold=Math.floor(n*.1);
 const configs=[{rsiMin:45,rsiMax:65,stop:.02,target:.04},{rsiMin:50,rsiMax:70,stop:.03,target:.06},{rsiMin:50,rsiMax:65,stop:.04,target:.08},{rsiMin:45,rsiMax:65,stop:.03,target:.06},{rsiMin:50,rsiMax:70,stop:.02,target:.04},{rsiMin:50,rsiMax:65,stop:.03,target:.06},{rsiMin:45,rsiMax:65,stop:.04,target:.08},{rsiMin:50,rsiMax:70,stop:.04,target:.08},{rsiMin:50,rsiMax:65,stop:.02,target:.04}];
 return configs.map(c=>{
  const train=simulateVariant(prices,initial,201,trainEnd,c.rsiMin,c.rsiMax,c.stop,c.target);
  const tests=[];for(let w=0;w<3;w++){const from=trainEnd+w*fold,to=w===2?n:Math.min(n,trainEnd+(w+1)*fold);if(to-from>210)tests.push(simulateVariant(prices,initial,from,to,c.rsiMin,c.rsiMax,c.stop,c.target));}
  const avgReturn=tests.reduce((a,x)=>a+x.returnPct,0)/(tests.length||1),avgDD=tests.reduce((a,x)=>a+x.maxDrawdown,0)/(tests.length||1),trades=tests.reduce((a,x)=>a+x.trades,0),wins=tests.reduce((a,x)=>a+x.winRate*x.trades/100,0);
  const hold=tests.map((_,w)=>{const from=trainEnd+w*fold,to=w===2?n:Math.min(n,trainEnd+(w+1)*fold);return prices[from]>0?((prices[to-1]*.999)/(prices[from]*1.001)-1)*100:0;});
  const buyHold=hold.reduce((a,x)=>a+x,0)/(hold.length||1);
  return {name:'RSI '+c.rsiMin+'–'+c.rsiMax+' · SL '+(c.stop*100)+'% / TP '+(c.target*100)+'%',symbol,trainReturn:train.returnPct,testReturn:avgReturn,testDrawdown:avgDD,testTrades:trades,testWinRate:trades?wins/trades*100:0,buyHold,windows:tests.length};
 });
}
export default function App() {
 const [capital,setCapital]=useState<number>(500);
 const [cash,setCash]=useState<number>(500);
 const [positions,setPositions]=useState<Record<string,Position>>({});
 const [trades,setTrades]=useState<Trade[]>([]);
 const [buyAmounts,setBuyAmounts]=useState<Record<string,string>>({});
 const [assets,setAssets]=useState<Asset[]>([]);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [marketSource,setMarketSource]=useState('—');
 const [tab,setTab]=useState('mercado');
 const [autoEnabled,setAutoEnabled]=useState<boolean>(false);
 const [v3AlertsEnabled,setV3AlertsEnabled]=useState<boolean>(true);
 const [peak,setPeak]=useState<number>(500);
 const [processed,setProcessed]=useState<Record<string,number>>({});
 const [decisions,setDecisions]=useState<string[]>([]);
 const [backtestResults,setBacktestResults]=useState<BacktestResult[]>([]);
 const [portfolioBacktest,setPortfolioBacktest]=useState<PortfolioResult|null>(null);
 const [backtestBusy,setBacktestBusy]=useState(false);
 const [backtestError,setBacktestError]=useState('');
 const [variantResults,setVariantResults]=useState<VariantMetric[]>([]);
 const [adaptiveResults,setAdaptiveResults]=useState<AdaptiveResult[]>([]);
 const [v3Results,setV3Results]=useState<V3BacktestResult[]>([]);
 const [strategyComparisons,setStrategyComparisons]=useState<StrategyComparison[]>([]);
 const [cloudReady,setCloudReady]=useState(false);
 const [cloudError,setCloudError]=useState('');
 const [userId,setUserId]=useState<string|null>(null);
 const [tradeSaving,setTradeSaving]=useState(false);
 const [profileOpen,setProfileOpen]=useState(false);
 const [accountEmail,setAccountEmail]=useState('');
 const [newEmail,setNewEmail]=useState('');
 const [showNewPassword,setShowNewPassword]=useState(false);
 const [showConfirmPassword,setShowConfirmPassword]=useState(false);
 const [displayName,setDisplayName]=useState('');
 const [newPassword,setNewPassword]=useState('');
 const [confirmPassword,setConfirmPassword]=useState('');
 const [profileMessage,setProfileMessage]=useState('');
 const [profileBusy,setProfileBusy]=useState(false);

 useEffect(()=>{ let active=true; (async()=>{ const {data:{user},error:userError}=await supabase.auth.getUser(); if(userError||!user){if(active){setCloudError('No se pudo verificar la sesión.');}return;} const uid=user.id; setAccountEmail(user.email||''); setDisplayName(String(user.user_metadata?.full_name||user.user_metadata?.name||'')); const [stateResult,tradesResult]=await Promise.all([supabase.from('paper_state').select('*').eq('user_id',uid).maybeSingle(),supabase.from('paper_trades').select('*').eq('user_id',uid).order('executed_at',{ascending:false})]); if(!active)return; if(stateResult.error||tradesResult.error){setCloudError(stateResult.error?.message||tradesResult.error?.message||'Error leyendo Supabase.');return;} const s=stateResult.data; if(s){setCapital(Number(s.capital));setCash(Number(s.cash));setPositions(s.positions||{});setPeak(Number(s.peak));setAutoEnabled(Boolean(s.auto_enabled));setProcessed(s.processed||{});setDecisions(s.decisions||[]);setV3AlertsEnabled(s.v3_alerts_enabled!==false);} else {setV3AlertsEnabled(true);setCapital(500);setCash(500);setPositions({});setPeak(500);setAutoEnabled(false);setProcessed({});setDecisions([]);} let remoteRows:any[]=tradesResult.data||[];
  // One-time recovery path for legacy browser history when the cloud table is still empty.
  if(remoteRows.length===0){
   try{
    const legacyRaw=localStorage.getItem('cl-trades');
    const legacy=legacyRaw?JSON.parse(legacyRaw):[];
    if(Array.isArray(legacy)&&legacy.length){
     const rows=legacy.filter((t:any)=>t&&typeof t.id==='string'&&['BTC','ETH','SOL','BNB','XRP'].includes(t.symbol)&&['COMPRA','VENTA'].includes(t.side)&&Number(t.price)>0&&Number(t.qty)>0&&Number(t.fee)>=0&&t.time).map((t:any)=>({id:t.id,user_id:uid,symbol:t.symbol,side:t.side,price:Number(t.price),qty:Number(t.qty),fee:Number(t.fee),executed_at:t.time,reason:String(t.reason||'Recuperada desde el historial local')}));
     if(rows.length){
      const {data:migrated,error:migrationError}=await supabase.from('paper_trades').upsert(rows,{onConflict:'id'}).select('*');
      if(migrationError){setCloudError('No se pudo recuperar el historial local: '+migrationError.message);return;}
      remoteRows=migrated||rows;
     }
    }
   }catch(migrationError:any){setCloudError('No se pudo leer el historial local: '+(migrationError?.message||'formato inválido'));return;}
  }
  const loaded:Trade[]=remoteRows.map((t:any)=>({id:t.id,symbol:t.symbol,side:t.side,price:Number(t.price),qty:Number(t.qty),fee:Number(t.fee),time:t.executed_at,reason:t.reason||''}));setTrades(loaded);setUserId(uid);setCloudReady(true); })(); return()=>{active=false;}; },[]);

 useEffect(()=>{ if(!cloudReady||!userId)return; const timer=setTimeout(async()=>{const {error:e}=await supabase.from('paper_state').upsert({user_id:userId,capital,cash,positions,peak,auto_enabled:autoEnabled,processed,decisions,v3_alerts_enabled:v3AlertsEnabled,updated_at:new Date().toISOString()},{onConflict:'user_id'}); if(e){setCloudError('No se pudo guardar la cartera: '+e.message);return;} if(trades.length){const rows=trades.map(t=>({id:t.id,user_id:userId,symbol:t.symbol,side:t.side,price:t.price,qty:t.qty,fee:t.fee,executed_at:t.time,reason:t.reason}));const {error:te}=await supabase.from('paper_trades').upsert(rows,{onConflict:'id'});if(te)setCloudError('No se pudo guardar el historial: '+te.message);} },700);return()=>clearTimeout(timer);},[cloudReady,userId,capital,cash,positions,peak,autoEnabled,processed,decisions,trades,v3AlertsEnabled]);



 async function refresh() {
  setBusy(true); setError('');
  try {
   const result=await Promise.all(symbols.map(async symbol=>{
    const response=await fetch('/api/market?symbol='+symbol);
    if(!response.ok) throw new Error('Feed no disponible (HTTP '+response.status+')');
    const payload=await response.json();
    const rows: Candle[]=payload.candles;
    if(!Array.isArray(rows)||rows.length<30) throw new Error('Datos insuficientes para '+symbol);
    const closed=rows.slice(0,-1);
    const closes=closed.map(c=>Number(c.close));
    const last=closes[closes.length-1], previous=closes[closes.length-2];
    if(!Number.isFinite(last)||!Number.isFinite(previous)||last<=0) throw new Error('Precio inválido para '+symbol);
    return {symbol:symbol.replace('USDT',''),price:last,change:(last/previous-1)*100,history:closes,candles:closed,candleTime:closed[closed.length-1].time,updated:Date.now(),source:payload.source||'Proveedor público'} as Asset;
   }));
   setAssets(result); setMarketSource([...new Set(result.map(a=>a.source))].join(' / '));
  } catch(e:any) { setError(e?.message||'No se pudieron actualizar los precios.'); setAutoEnabled(false); }
  finally { setBusy(false); }
 }
 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),60000);return()=>clearInterval(timer);},[]);

 const equity=useMemo(()=>cash+assets.reduce((sum,a)=>sum+(positions[a.symbol]?.qty||0)*a.price,0),[cash,assets,positions]);
 const invested=equity-cash;
 const pnl=equity-capital;
 const v3Signals=useMemo(()=>assets.map(asset=>evaluateV3Signal(asset.symbol,asset.candles,positions[asset.symbol]||null,capital)),[assets,positions,capital]);
 const chart=useMemo(()=>trades.slice().reverse().reduce((points,t)=>{const previous=points[points.length-1]?.value??capital;const delta=t.side==='VENTA'?t.price*t.qty-t.fee:-(t.price*t.qty+t.fee);return [...points,{time:new Date(t.time).toLocaleTimeString('es-UY',{hour:'2-digit',minute:'2-digit'}),value:previous+delta}];},[{time:'Inicio',value:capital}]),[trades,capital]);

 async function execute(symbol:string,side:'COMPRA'|'VENTA',price:number,reason:string,amount?:number) {
  if(tradeSaving||!userId||!cloudReady)return;
  const position=positions[symbol]||{qty:0,avg:0};
  if(side==='COMPRA'&&(!Number.isFinite(amount)||!amount||amount<=0||amount>cash)){
   setCloudError('Ingresá un monto válido que no supere el efectivo disponible.');
   return;
  }
  const fill=price*(side==='COMPRA'?1.0005:0.9995);
  const qty=side==='COMPRA'?Math.min((amount as number)/(fill*1.001),cash/(fill*1.001)):position.qty;
  if(qty<=0)return;
  const fee=fill*qty*.001;
  const trade:Trade={id:crypto.randomUUID(),symbol,side,price:fill,qty,fee,time:new Date().toISOString(),reason};
  setTradeSaving(true);
  setCloudError('');
  try {
   const {error:saveError}=await supabase.from('paper_trades').insert({
    id:trade.id,user_id:userId,symbol:trade.symbol,side:trade.side,price:trade.price,
    qty:trade.qty,fee:trade.fee,executed_at:trade.time,reason:trade.reason
   });
   if(saveError)throw saveError;
   if(side==='COMPRA'){
    setCash(v=>v-fill*qty-fee);
    setPositions(v=>({...v,[symbol]:{qty:position.qty+qty,avg:(position.avg*position.qty+fill*qty)/(position.qty+qty)}}));
   } else {
    setCash(v=>v+fill*qty-fee);
    setPositions(v=>({...v,[symbol]:{qty:0,avg:0}}));
   }
   setTrades(v=>[trade,...v]);
   if(side==='COMPRA')setBuyAmounts(v=>({...v,[symbol]:''}));
  } catch(saveError:any) {
   setCloudError('La operación no se ejecutó porque no pudo guardarse en la nube: '+(saveError?.message||'error desconocido'));
  } finally {
   setTradeSaving(false);
  }
 }
 async function reset(){
  if(!confirm('¿Borrar la simulación y volver al capital inicial?'))return;
  if(!userId)return;
  const {error:deleteError}=await supabase.from('paper_trades').delete().eq('user_id',userId);
  if(deleteError){setCloudError('No se pudo borrar el historial remoto: '+deleteError.message);return;}
  setCash(capital);setPositions({});setTrades([]);setPeak(capital);setProcessed({});setDecisions([]);setAutoEnabled(false);
 }

 useEffect(()=>{
  if(!cloudReady||!userId)return;
  const sync=async()=>{
   const [stateResult,tradesResult]=await Promise.all([
    supabase.from('paper_state').select('*').eq('user_id',userId).maybeSingle(),
    supabase.from('paper_trades').select('*').eq('user_id',userId).order('executed_at',{ascending:false})
   ]);
   if(stateResult.error||tradesResult.error){setCloudError(stateResult.error?.message||tradesResult.error?.message||'No se pudo sincronizar la cartera.');return;}
   const state=stateResult.data;
   if(state){
    setCapital(Number(state.capital));setCash(Number(state.cash));setPositions(state.positions||{});
    setPeak(Number(state.peak));setAutoEnabled(Boolean(state.auto_enabled));
    setProcessed(state.processed||{});setDecisions(state.decisions||[]);
   }
   setTrades((tradesResult.data||[]).map((t:any)=>({id:t.id,symbol:t.symbol,side:t.side,price:Number(t.price),qty:Number(t.qty),fee:Number(t.fee),time:t.executed_at,reason:t.reason||''})));
  };
  const timer=setInterval(()=>void sync(),30000);
  return()=>clearInterval(timer);
 },[cloudReady,userId]);

 async function startBacktest(){
  if(assets.length!==symbols.length||backtestBusy)return;
  setBacktestBusy(true);setBacktestError('');setBacktestResults([]);setPortfolioBacktest(null);setVariantResults([]);setAdaptiveResults([]);setStrategyComparisons([]);setV3Results([]);
  try{
   const series:Record<string,number[]>={},candleSeries:Record<string,Candle[]>={};
   for(const symbol of symbols){
    const response=await fetch('/api/history?symbol='+symbol);
    if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error((body.error||'No se pudo descargar el histórico de '+symbol+' (HTTP '+response.status+')')+(Array.isArray(body.details)?' · '+body.details.join(' | '):(body.details?' · '+body.details:''))+(body.candles!==undefined?' · velas recibidas: '+body.candles:'')+(body.coverageDays!==undefined?' · cobertura: '+body.coverageDays+' días':''));}
    const payload=await response.json();const candles:Candle[]=payload.candles;
    if(!Array.isArray(candles)||candles.length<8000)throw new Error('Histórico insuficiente para '+symbol);
    const closed=candles.slice(0,-1);
    candleSeries[symbol.replace('USDT','')]=closed;
    series[symbol.replace('USDT','')]=closed.map(c=>Number(c.close));
   }
   const v1=Object.entries(series).map(([symbol,prices])=>runBacktest(symbol,prices,capital));
   const v2=Object.entries(candleSeries).map(([symbol,candles])=>runAdaptiveBacktest(symbol,candles,capital/5));
   const v3=Object.entries(candleSeries).map(([symbol,candles])=>runV3Backtest(symbol,candles,capital/5));
   setBacktestResults(v1);
   setPortfolioBacktest(runPortfolioBacktest(series,capital));
   setVariantResults(Object.entries(series).flatMap(([symbol,prices])=>compareStrategies(symbol,prices,capital)));
   setAdaptiveResults(v2);
   setV3Results(v3);
   setStrategyComparisons(Object.entries(series).map(([symbol,prices])=>{
    const old=runBacktest(symbol,prices,capital/5),next=v2.find(x=>x.symbol===symbol)!;
    return {symbol,v1Return:old.returnPct,v2Return:next.returnPct,v1Trades:old.trades,v2Trades:next.trades,v2WinRate:next.winRate,v2Drawdown:next.maxDrawdown,buyHold:next.buyHoldPct};
   }));
  }catch(e:any){setBacktestError(e?.message||'Falló la prueba histórica.');}
  finally{setBacktestBusy(false);}
 }
 async function saveProfile(event:FormEvent<HTMLFormElement>) {
  event.preventDefault(); setProfileBusy(true); setProfileMessage('');
  try {
   const emailToSet=newEmail.trim().toLowerCase();
   const emailChanged=!!emailToSet&&emailToSet!==accountEmail.toLowerCase();
   if(newPassword||confirmPassword){
    if(newPassword.length<8){setProfileMessage('La contraseña debe tener al menos 8 caracteres.');return;}
    if(newPassword!==confirmPassword){setProfileMessage('Las contraseñas no coinciden.');return;}
   }
   const updates:{data:{full_name:string};email?:string;password?:string}={data:{full_name:displayName.trim()}};
   if(emailChanged)updates.email=emailToSet;
   if(newPassword)updates.password=newPassword;
   const {error}=await supabase.auth.updateUser(updates,{emailRedirectTo:'https://cryptolab-paper-trading-2tql-seven.vercel.app'});
   if(error){setProfileMessage(error.message);return;}
   setNewPassword('');setConfirmPassword('');setShowNewPassword(false);setShowConfirmPassword(false);
   if(emailChanged){setNewEmail('');setProfileMessage('Solicitud enviada. Revisá tu correo actual y el nuevo para confirmar el cambio de dirección.');}
   else if(newPassword)setProfileMessage('Perfil actualizado y contraseña cambiada.');
   else setProfileMessage('Nombre actualizado correctamente.');
  } catch(error) {setProfileMessage(error instanceof Error?error.message:'No se pudo actualizar el perfil.');}
  finally {setProfileBusy(false);}
 }
 const priceFor=(symbol:string)=>assets.find(a=>a.symbol===symbol)?.price||0;
 if(!cloudReady)return <main className="shell"><section className="panel">{cloudError||'Conectando cartera privada con Supabase…'}</section></main>;
 return <main className="shell">
  <header><div className="brand"><div className="brandicon"><Activity/></div><div><b>CryptoLab</b><small>PAPER TRADING LAB</small></div></div><div className="header-right"><div className="status"><span className="dot"/> SIMULACIÓN ACTIVA</div><button className="profile-toggle" onClick={()=>{setProfileOpen(v=>!v);setProfileMessage("");}}><UserRound size={15}/> Mi cuenta</button></div></header>
  {profileOpen&&<section className="panel profile-panel">
   <div className="panelhead"><div><h2>Mi cuenta</h2><p className="muted">Datos personales y seguridad de acceso</p></div><button className="profile-close" onClick={()=>setProfileOpen(false)}>Cerrar</button></div>
   <form className="profile-form" onSubmit={saveProfile}>
    <label htmlFor="profile-email">Correo electrónico actual</label>
    <input id="profile-email" type="email" value={accountEmail} readOnly/>
    <label htmlFor="profile-new-email">Cambiar correo electrónico</label>
    <input id="profile-new-email" type="email" autoComplete="email" placeholder="Nuevo correo electrónico (opcional)" value={newEmail} onChange={e=>setNewEmail(e.target.value)}/>
    <p className="muted">Supabase enviará mensajes de confirmación para validar el cambio de dirección.</p>
    <label htmlFor="profile-name">Nombre para mostrar</label>
    <input id="profile-name" type="text" maxLength={80} placeholder="Tu nombre" value={displayName} onChange={e=>setDisplayName(e.target.value)}/>
    <div className="profile-divider"/>
    <h3>Cambiar contraseña</h3>
    <p className="muted">Dejá estos campos vacíos si no querés cambiarla.</p>
    <label htmlFor="profile-password">Nueva contraseña</label>
    <div className="profile-password-wrap"><input id="profile-password" type={showNewPassword?"text":"password"} autoComplete="new-password" minLength={8} value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="Mínimo 8 caracteres"/><button type="button" className="profile-password-toggle" aria-label={showNewPassword?"Ocultar contraseña":"Mostrar contraseña"} aria-pressed={showNewPassword} onClick={()=>setShowNewPassword(v=>!v)}>{showNewPassword?<EyeOff size={17}/>:<Eye size={17}/>}</button></div>
    <label htmlFor="profile-password-confirm">Confirmar nueva contraseña</label>
    <div className="profile-password-wrap"><input id="profile-password-confirm" type={showConfirmPassword?"text":"password"} autoComplete="new-password" minLength={8} value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Repetí la nueva contraseña"/><button type="button" className="profile-password-toggle" aria-label={showConfirmPassword?"Ocultar contraseña":"Mostrar contraseña"} aria-pressed={showConfirmPassword} onClick={()=>setShowConfirmPassword(v=>!v)}>{showConfirmPassword?<EyeOff size={17}/>:<Eye size={17}/>}</button></div>
    {profileMessage&&<p className={profileMessage.includes("correctamente")||profileMessage.includes("cambiada")?"profile-success":"error"} role="status">{profileMessage}</p>}
    <button className="profile-save" type="submit" disabled={profileBusy}>{profileBusy?"Guardando…":"Guardar cambios"}</button>
   </form>
  </section>}
  {cloudError&&<section className="panel error" role="alert">{cloudError}</section>}
  <section className="hero"><div><p className="eyebrow">PANEL DE CONTROL · MERCADO SPOT</p><h1>Tu laboratorio<br/><span>de trading.</span></h1><p className="muted">Probá estrategias con datos públicos y capital virtual. Sin dinero real.</p></div><div className="capitalbox"><small>VALOR DE CARTERA</small><strong>{fmt(equity)}</strong><span className={pnl>=0?'positive':'negative'}>{pnl>=0?'+':''}{fmt(pnl)} ({capital?((pnl/capital)*100).toFixed(2):'0'}%) desde inicio</span></div></section>
  <section className="stats"><div className="stat"><small><Wallet size={15}/> EFECTIVO</small><b>{fmt(cash)}</b></div><div className="stat"><small>POSICIONES</small><b>{fmt(invested)}</b></div><div className="stat"><small>OPERACIONES</small><b>{trades.length}</b></div><div className="stat"><small>RESULTADO</small><b className={pnl>=0?'positive':'negative'}>{fmt(pnl)}</b></div></section>
  <nav><button className={tab==='mercado'?'active':''} onClick={()=>setTab('mercado')}>Mercado</button><button className={tab==='cartera'?'active':''} onClick={()=>setTab('cartera')}>Cartera</button><button className={tab==='historial'?'active':''} onClick={()=>setTab('historial')}>Operaciones</button></nav>
  {tab==='mercado'&&<section className="panel"><div className="panelhead"><div><h2>Mercado en vivo</h2><p className="muted">Velas cerradas de 15 minutos · Binance / Coinbase / Kraken</p></div><button className="iconbtn" onClick={()=>void refresh()} disabled={busy}><RefreshCw size={17} className={busy?'spin':''}/></button></div>{error&&<p className="error">{error} · Bot pausado. Reintentá actualizar.</p>}<div className="assetlist">{assets.map(a=>{const qty=positions[a.symbol]?.qty||0;return <article className="asset" key={a.symbol}><div className="coin">{a.symbol[0]}</div><div className="assetname"><b>{a.symbol}</b><small>{a.symbol==='BTC'?'Bitcoin':a.symbol==='ETH'?'Ethereum':a.symbol==='SOL'?'Solana':a.symbol==='BNB'?'BNB':'XRP'}</small></div><div className="assetprice"><b>{fmt(a.price)}</b><small className={a.change>=0?'positive':'negative'}>{a.change>=0?'+':''}{a.change.toFixed(2)}%</small></div><div className="actions"><input className="buy-amount" type="number" min="0.01" max={cash.toFixed(2)} step="0.01" inputMode="decimal" placeholder="Monto USD" aria-label={`Monto a invertir en ${a.symbol} en dólares`} value={buyAmounts[a.symbol]??''} onChange={e=>setBuyAmounts(v=>({...v,[a.symbol]:e.target.value}))} disabled={tradeSaving}/><button disabled={tradeSaving||!(Number(buyAmounts[a.symbol])>0)||Number(buyAmounts[a.symbol])>cash} onClick={()=>void execute(a.symbol,'COMPRA',a.price,'Compra manual paper',Number(buyAmounts[a.symbol]))}>{tradeSaving?'Guardando…':'Comprar'}</button><button className="sell" disabled={tradeSaving||!qty} onClick={()=>execute(a.symbol,'VENTA',a.price,'Venta manual paper')}>Vender</button></div></article>;})}{!assets.length&&!error&&<p className="muted">Cargando cotizaciones…</p>}</div><p className="footnote">Fuente: {marketSource}. Comisión virtual 0,10% y deslizamiento estimado 0,05%. Última actualización: {assets[0]?new Date(assets[0].updated).toLocaleTimeString('es-UY'):'—'}.</p></section>}
  {tab==='cartera'&&<section className="panel"><div className="panelhead"><div><h2>Tu cartera virtual</h2><p className="muted">Posiciones abiertas a precio de mercado</p></div></div>{Object.entries(positions).filter(([,p])=>p.qty>0).map(([symbol,p])=><div className="holding" key={symbol}><b>{symbol}</b><span>{p.qty.toFixed(6)}</span><span>{fmt(p.avg)} promedio</span><strong>{fmt(p.qty*priceFor(symbol))}</strong></div>)}{!Object.values(positions).some(p=>p.qty>0)&&<p className="muted">Todavía no hay posiciones abiertas.</p>}<div className="chart"><h3>Efectivo estimado tras cada operación</h3><p className="muted">No representa el patrimonio total: no incluye la valoración histórica de posiciones abiertas.</p><ResponsiveContainer width="100%" height={220}><AreaChart data={chart}><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#60a5fa" stopOpacity={.3}/><stop offset="100%" stopColor="#60a5fa" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#263249" strokeDasharray="3 3"/><XAxis dataKey="time" stroke="#8390a7"/><YAxis stroke="#8390a7" tickFormatter={v=>'$'+v}/><Tooltip formatter={(v:any)=>fmt(Number(v))}/><Area type="monotone" dataKey="value" stroke="#60a5fa" fill="url(#g)"/></AreaChart></ResponsiveContainer></div></section>}
  {tab==='historial'&&<section className="panel"><div className="panelhead"><div><h2>Historial</h2><p className="muted">Operaciones simuladas</p></div></div>{trades.map(t=><div className="trade" key={t.id}><div className={t.side==='COMPRA'?'buyicon':'sellicon'}>{t.side==='COMPRA'?<ArrowDownRight/>:<ArrowUpRight/>}</div><div><b>{t.side} {t.symbol}</b><small>{new Date(t.time).toLocaleString('es-UY')} · {t.reason}</small></div><strong>{fmt(t.price*t.qty)}</strong></div>)}{!trades.length&&<p className="muted">No hay operaciones registradas.</p>}</section>}
  <section className="panel settings"><div><h2>Configuración</h2><p className="muted">Capital virtual inicial (USD)</p></div><div className="settingrow"><input type="number" min="50" max="100000" value={capital} onChange={e=>setCapital(Math.max(50,Number(e.target.value)))}/><button className="reset" onClick={reset}><RotateCcw size={15}/> Reiniciar simulación</button></div></section>
  <section className="panel v3panel">
   <div className="panelhead"><div><h2>CryptoLab V3 · Radar de señales</h2><p className="muted">Estrategia experimental EMA 20/50 + EMA 200 + RSI + ATR · velas cerradas de 15 minutos</p></div><span className="botoff">PAPER · SIN ÓRDENES</span></div>
   <p className="muted">El radar no ejecuta operaciones ni modifica V1/V2. SOL es el único candidato inicial para entradas V3; los demás activos permanecen en observación. Las señales se confirman al cierre de vela y la entrada de prueba se calcula para la apertura siguiente. Si ya existe una posición en la cartera general, la alerta de salida es orientativa y no identifica si fue abierta por V1 o V2; los niveles se recalculan con la próxima apertura.</p>
   <div className="v3-alert-settings"><div><b>Avisos por correo</b><small>{accountEmail||'Correo de la cuenta'} · señales confirmadas de COMPRA y VENTA</small><small>Revisión automática cada 15 minutos. Sin órdenes reales.</small></div><button className={v3AlertsEnabled?'pausebot':'startbot'} onClick={()=>setV3AlertsEnabled(v=>!v)}>{v3AlertsEnabled?'Desactivar avisos':'Activar avisos'}</button></div>
   <div className="btgrid">{v3Signals.map(signal=><article className="btcard" key={'v3-signal-'+signal.symbol}><div className="panelhead"><b>{signal.symbol}</b><strong className={signal.action==='COMPRA PAPER'?'positive':signal.action==='VENTA PAPER'?'negative':''}>{signal.action}</strong></div><small>{signal.reason}</small><small>Cierre confirmado: {signal.price>0?fmt(signal.price):'—'}</small><small>RSI {signal.rsi.toFixed(1)} · EMA20 {signal.ema20>0?fmt(signal.ema20):'—'}</small><small>EMA50 {signal.ema50>0?fmt(signal.ema50):'—'} · EMA200 {signal.ema200>0?fmt(signal.ema200):'—'}</small>{signal.action==='COMPRA PAPER'||signal.action==='ESPERAR'?<div className="v3tradeplan"><b>Plan de compra PAPER · {signal.symbol==='SOL'?'candidato habilitado':'solo referencia; activo no habilitado'}</b><small>Entrada de referencia: {signal.entryReferencePrice?fmt(signal.entryReferencePrice):'—'} · usar apertura de la próxima vela solo si se confirma COMPRA PAPER</small><small>Importe sugerido: {signal.symbol==='SOL'?fmt(signal.suggestedInvestment||0):'No habilitado'} · cantidad aprox.: {signal.symbol==='SOL'?(signal.suggestedQuantity||0).toFixed(6)+' '+signal.symbol:'—'}</small><small>Stop loss estimado: {signal.stopPrice?fmt(signal.stopPrice):'—'} · objetivo de venta 2R: {signal.targetPrice?fmt(signal.targetPrice):'—'}</small><small>{signal.action==='COMPRA PAPER'?'Señal de compra confirmada; verificar precio de apertura antes de registrar la operación PAPER.':'No comprar todavía. Esperar una señal COMPRA PAPER confirmada al cierre de una vela.'}</small></div>:<div className="v3tradeplan"><b>{signal.action==='VENTA PAPER'?'SEÑAL DE VENTA PAPER':signal.action==='MANTENER'?'Plan de salida PAPER':'Sin compra habilitada'}</b><small>{signal.action==='VENTA PAPER'?'Salida confirmada al cierre: referencia '+fmt(signal.price)+'. La ejecución de prueba se estima en la apertura siguiente.':signal.action==='MANTENER'?'Mantener mientras no se active stop, objetivo o salida por tendencia.':'Este activo no está habilitado para nuevas entradas V3.'}</small><small>Stop loss: {signal.stopPrice?fmt(signal.stopPrice):'—'} · objetivo 2R: {signal.targetPrice?fmt(signal.targetPrice):'—'}</small></div>}<small>Salida adicional: cruce bajista EMA 20/50, cierre bajo EMA 50 o RSI ≥ 75. Stop ATR: {(signal.stopPct*100).toFixed(2)}% · vela: {signal.candleTime?new Date(signal.candleTime).toLocaleString('es-UY'):'sin datos'}</small></article>)}</div>
   <div className="variant-results"><h3>Validación histórica V3 · 70% desarrollo / 3 ventanas fuera de muestra</h3><p className="muted">Entrada en apertura posterior a la señal; stop dinámico = 2 × ATR(14), limitado entre 2% y 4%; objetivo 2R; riesgo presupuestado 1% y exposición máxima 20% por activo. Comisión 0,10% y deslizamiento 0,05% por ejecución. Si stop y objetivo se tocan en una misma vela, se contabiliza primero el stop.</p>
   {v3Results.length>0?<div className="variant-table"><table><thead><tr><th>Activo</th><th>Desarrollo</th><th>Validación media</th><th>Ventanas +</th><th>DD máximo</th><th>Operaciones</th><th>Aciertos</th><th>PF</th><th>Buy &amp; hold</th><th>Control</th></tr></thead><tbody>{v3Results.map(result=><tr key={'v3-result-'+result.symbol}><td><b>{result.symbol}</b></td><td className={result.trainReturnPct>=0?'positive':'negative'}>{result.trainReturnPct.toFixed(2)}%</td><td className={result.validationReturnPct>=0?'positive':'negative'}>{result.validationReturnPct.toFixed(2)}%</td><td>{result.positiveWindows}/{result.windows}</td><td>{result.validationDrawdownPct.toFixed(2)}%</td><td>{result.validationTrades}</td><td>{result.validationWinRate.toFixed(1)}%</td><td>{result.validationProfitFactor.toFixed(2)}</td><td className={result.buyHoldValidationPct>=0?'positive':'negative'}>{result.buyHoldValidationPct.toFixed(2)}%</td><td>{result.passed?'APTO SIGUIENTE ETAPA':result.sampleSufficient?'NO SUPERA UMBRALES':'MUESTRA INSUFICIENTE'}</td></tr>)}</tbody></table></div>:<p className="muted">Todavía no hay resultados V3. Ejecutá «Ejecutar prueba 90 días» en el bloque de backtesting para calcularlos.</p>}
   <p className="footnote">Puerta de validación propuesta: mínimo 30 operaciones cerradas en validación, al menos 2 de 3 ventanas positivas, factor de beneficio ≥ 1,20, retorno medio positivo y drawdown máximo ≤ 8%. Superar estos umbrales habilita una etapa adicional de paper trading, nunca el paso automático a dinero real.</p></div>
  </section>
  <section className="panel backtest"><div className="panelhead"><div><h2>Backtesting histórico</h2><p className="muted">Prueba EMA 9/21 + RSI 14 sobre histórico descargado · sin órdenes reales</p></div><button className="startbot" disabled={assets.length!==symbols.length||backtestBusy} onClick={()=>void startBacktest()}>{backtestBusy?'Descargando 90 días…':'Ejecutar prueba 90 días'}</button></div><p className="muted">Datos históricos de 90 días · velas de 15 minutos. Se calcula cada activo por separado y también una cartera conjunta de {fmt(capital)}. Comisión 0,10%, deslizamiento 0,05%, stop 3%, objetivo 6%, máximo 20% por activo y corte de drawdown 15%.</p>{backtestError&&<p className="error">{backtestError}</p>}{portfolioBacktest&&<div className="portfolio-result"><h3>Cartera conjunta · {fmt(capital)} iniciales</h3><strong className={portfolioBacktest.returnPct>=0?'positive':'negative'}>{portfolioBacktest.returnPct>=0?'+':''}{portfolioBacktest.returnPct.toFixed(2)}%</strong><span>Capital final {fmt(portfolioBacktest.endingEquity)} · {portfolioBacktest.trades} operaciones · {portfolioBacktest.winRate.toFixed(1)}% ganadoras · Drawdown máximo {portfolioBacktest.maxDrawdown.toFixed(2)}% · {portfolioBacktest.bars} velas por activo</span></div>}{backtestResults.length>0&&<div className="btgrid">{backtestResults.map(result=><div className="btcard" key={result.symbol}><b>{result.symbol}</b><strong className={result.returnPct>=0?"positive":"negative"}>{result.returnPct>=0?"+":""}{result.returnPct.toFixed(2)}%</strong><small>{result.trades} operaciones · {result.winRate.toFixed(0)}% ganadoras</small><small>Drawdown máx. {result.maxDrawdown.toFixed(2)}%</small><small>Capital final {fmt(result.endingEquity)}</small><small>{result.bars} velas de 15 min</small></div>)}</div>}{adaptiveResults.length>0&&<div className="variant-results"><h3>CryptoLab V2 · EMA 20/50 + EMA 200 + RSI adaptativo</h3><p className="muted">Prueba independiente con USD 100 virtuales por activo (USD 500 en total). Entrada en la apertura posterior a la señal; ATR de 14 velas para stop dinámico entre 2% y 4%, objetivo 2:1, riesgo presupuestado del 1% por operación y exposición máxima del 20%. Si stop y objetivo se alcanzan en la misma vela, se contabiliza primero el stop.</p><div className="btgrid">{adaptiveResults.map(result=><div className="btcard" key={'v2-'+result.symbol}><b>{result.symbol} · V2</b><strong className={result.returnPct>=0?'positive':'negative'}>{result.returnPct>=0?'+':''}{result.returnPct.toFixed(2)}%</strong><small>{result.trades} operaciones cerradas · {result.winRate.toFixed(1)}% ganadoras</small><small>Drawdown máximo {result.maxDrawdown.toFixed(2)}%</small><small>Capital final {fmt(result.endingEquity)}</small><small>Stop medio {result.avgStopPct.toFixed(2)}% · Buy &amp; hold {result.buyHoldPct.toFixed(2)}%</small></div>)}</div><h3>Comparación V1 vs V2 · mismo capital por activo</h3><p className="muted">Cada activo comienza con USD 100 en ambas versiones. La V1 original no se modifica; la V2 usa sus reglas adaptativas. La comparación no activa el bot ni modifica la cartera principal.</p><div className="variant-table"><table><thead><tr><th>Activo</th><th>V1 retorno</th><th>V2 retorno</th><th>V1 operaciones</th><th>V2 operaciones</th><th>V2 aciertos</th><th>V2 DD</th><th>Buy &amp; hold</th></tr></thead><tbody>{strategyComparisons.map(r=><tr key={'cmp-'+r.symbol}><td><b>{r.symbol}</b></td><td className={r.v1Return>=0?'positive':'negative'}>{r.v1Return.toFixed(2)}%</td><td className={r.v2Return>=0?'positive':'negative'}>{r.v2Return.toFixed(2)}%</td><td>{r.v1Trades}</td><td>{r.v2Trades}</td><td>{r.v2WinRate.toFixed(1)}%</td><td>{r.v2Drawdown.toFixed(2)}%</td><td className={r.buyHold>=0?'positive':'negative'}>{r.buyHold.toFixed(2)}%</td></tr>)}</tbody></table></div></div>}{variantResults.length>0&&<div className="variant-results"><h3>Optimización controlada · 70% desarrollo / 3 ventanas de validación</h3><p className="muted">EMA 20/50 con filtro EMA 200. Se comparan 9 combinaciones de RSI, stop y objetivo. El 30% final se divide en tres ventanas cronológicas consecutivas; cada ventana empieza con capital virtual independiente. Resultados exploratorios, no garantía de rendimiento.</p><div className="variant-table"><table><thead><tr><th>Activo / parámetros</th><th>Desarrollo</th><th>Validación media</th><th>DD medio</th><th>Operaciones</th><th>Win rate</th><th>Buy &amp; hold medio</th></tr></thead><tbody>{variantResults.map((r,i)=><tr key={r.symbol+i}><td><b>{r.symbol}</b><small>{r.name}</small></td><td className={r.trainReturn>=0?"positive":"negative"}>{r.trainReturn.toFixed(2)}%</td><td className={r.testReturn>=0?"positive":"negative"}>{r.testReturn.toFixed(2)}%</td><td>{r.testDrawdown.toFixed(2)}%</td><td>{r.testTrades}</td><td>{r.testWinRate.toFixed(0)}%</td><td className={r.buyHold>=0?"positive":"negative"}>{r.buyHold.toFixed(2)}%</td></tr>)}</tbody></table></div></div>}</section>

  <section className="panel botpanel"><div className="panelhead"><div><h2>Bot EMA 9/21 + RSI 14</h2><p className="muted">Señales evaluadas al cierre de cada vela de 15 minutos</p></div><span className={autoEnabled?'boton':'botoff'}>{autoEnabled?'BOT ACTIVO':'BOT PAUSADO'}</span></div><p className="muted">Compra: cruce alcista EMA 9/21 y RSI 45–68. Venta: cruce bajista o RSI ≥ 76. Stop loss 3%, take profit 6%, máximo 20% del equity por activo y corte global al -15% desde el máximo.</p><button className={autoEnabled?'pausebot':'startbot'} disabled={assets.length!==symbols.length||!!error} onClick={()=>setAutoEnabled(v=>!v)}>{autoEnabled?'Pausar bot':'Activar bot simulado'}</button><h3>Registro de decisiones</h3>{decisions.slice(0,8).map((decision,i)=><p className="decision" key={i}>{decision}</p>)}{!decisions.length&&<p className="muted">Todavía no hay decisiones registradas.</p>}</section>
  <footer><ShieldCheck size={16}/><span>Modo educativo. Nunca se ejecutan órdenes reales. Cartera e historial privados en Supabase. El motor automático independiente se ejecuta cada 15 minutos mediante GitHub Actions, cuando está configurado.</span></footer>
 </main>;
}