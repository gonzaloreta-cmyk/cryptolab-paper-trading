const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
import nodemailer from "nodemailer";

const GMAIL_USER = process.env.GMAIL_USER;
const GMAIL_APP_PASSWORD = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
const GMAIL_FROM_EMAIL = process.env.GMAIL_FROM_EMAIL || GMAIL_USER;
// Destinatario fijo opcional para conservar el usuario de CryptoLab sin depender de su email de acceso.
const GMAIL_ALERT_RECIPIENT = process.env.GMAIL_ALERT_RECIPIENT;
const SYMBOLS = ["BTC", "ETH", "SOL", "BNB", "XRP"];
const FEE = 0.001;
const SLIPPAGE = 0.0005;
const RISK_PER_TRADE = 0.01;
const MAX_EXPOSURE = 0.20;
const MIN_STOP = 0.02;
const MAX_STOP = 0.04;
const RSI_BANDS = { BTC:[45,65], ETH:[45,68], SOL:[50,70], BNB:[45,65], XRP:[50,65] };

if (!SUPABASE_URL || !SERVICE_KEY || !GMAIL_USER || !GMAIL_APP_PASSWORD || !GMAIL_FROM_EMAIL) {
  throw new Error("Faltan SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GMAIL_USER, GMAIL_APP_PASSWORD o GMAIL_FROM_EMAIL.");
}

const mailer = nodemailer.createTransport({
  host: "smtp.gmail.com", port: 465, secure: true,
  auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD },
});

async function db(path, options = {}) {
  const response = await fetch(SUPABASE_URL + "/rest/v1/" + path, {
    ...options,
    headers: { apikey:SERVICE_KEY, Authorization:"Bearer "+SERVICE_KEY, "Content-Type":"application/json", ...(options.headers||{}) },
  });
  const body = await response.text();
  if (!response.ok) throw new Error("Supabase "+response.status+": "+body);
  return body ? JSON.parse(body) : null;
}
async function getUserEmail(userId) {
  const response = await fetch(SUPABASE_URL+"/auth/v1/admin/users/"+encodeURIComponent(userId), {
    headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,Accept:"application/json"},
  });
  if (!response.ok) throw new Error("No se pudo obtener el correo del usuario "+userId+": HTTP "+response.status);
  const user=await response.json();
  return user.email || "";
}
async function candlesFor(symbol) {
  const pair=symbol+"USDT";
  // data-api.binance.vision is Binance's public market-data-only endpoint;
  // the standard and regional API hosts remain as fallbacks.
  const hosts=["https://data-api.binance.vision","https://api.binance.com","https://api1.binance.com","https://api2.binance.com","https://api3.binance.com"];
  const failures=[];
  for (const host of hosts) {
    try {
      const url=host+"/api/v3/klines?symbol="+pair+"&interval=15m&limit=500";
      const response=await fetch(url,{headers:{Accept:"application/json"}});
      if(!response.ok){failures.push(host+" HTTP "+response.status);continue;}
      const rows=await response.json();
      if(!Array.isArray(rows)){failures.push(host+" respuesta no es una lista");continue;}
      if(rows.length<220){failures.push(host+" histórico insuficiente: "+rows.length+" velas");continue;}
      // La última vela puede estar abierta: se excluye siempre.
      return rows.slice(0,-1).map(r=>({time:Number(r[0]),open:Number(r[1]),high:Number(r[2]),low:Number(r[3]),close:Number(r[4])}));
    } catch(error) {
      failures.push(host+" "+(error instanceof Error?error.message:String(error)));
    }
  }
  throw new Error("No se pudieron descargar velas cerradas de "+symbol+". Fuentes: "+failures.join(" | "));
}
function ema(values,period) {
  if(values.length<period)return Array(values.length).fill(0);
  const out=Array(values.length).fill(0);
  let value=values.slice(0,period).reduce((a,b)=>a+b,0)/period;
  out[period-1]=value;const k=2/(period+1);
  for(let i=period;i<values.length;i++){value=values[i]*k+value*(1-k);out[i]=value;}
  return out;
}
function rsi(values,period=14) {
  const out=Array(values.length).fill(50);if(values.length<=period)return out;
  let gain=0,loss=0;
  for(let i=1;i<=period;i++){const d=values[i]-values[i-1];if(d>0)gain+=d;else loss-=d;}
  let ag=gain/period,al=loss/period;out[period]=al===0?100:100-100/(1+ag/al);
  for(let i=period+1;i<values.length;i++){const d=values[i]-values[i-1];ag=(ag*(period-1)+Math.max(d,0))/period;al=(al*(period-1)+Math.max(-d,0))/period;out[i]=al===0?100:100-100/(1+ag/al);}
  return out;
}
function atrPct(candles,index,period=14) {
  const start=Math.max(1,index-period+1);let total=0,count=0;
  for(let i=start;i<=index;i++){const c=candles[i],prev=candles[i-1].close;const tr=Math.max(c.high-c.low,Math.abs(c.high-prev),Math.abs(c.low-prev));if(Number.isFinite(tr)&&tr>=0){total+=tr;count++;}}
  return count&&candles[index].close>0?total/count/candles[index].close:0;
}
function clampStop(value){return Math.max(MIN_STOP,Math.min(MAX_STOP,value));}
function evaluate(symbol,candles,position,capital,cash) {
  if(candles.length<206)return null;
  const prices=candles.map(c=>c.close),fast=ema(prices,20),slow=ema(prices,50),trend=ema(prices,200),strength=rsi(prices,14);
  const i=candles.length-1,last=candles[i],band=RSI_BANDS[symbol]||[45,65],stopPct=clampStop(atrPct(candles,i,14)*2);
  const crossedUp=fast[i-1]<=slow[i-1]&&fast[i]>slow[i];
  const crossedDown=fast[i-1]>=slow[i-1]&&fast[i]<slow[i];
  const trendRising=trend[i]>trend[Math.max(0,i-5)];
  const trendOk=last.close>trend[i]&&trendRising;
  const rsiOk=strength[i]>=band[0]&&strength[i]<=band[1];
  const held=Number(position?.qty)||0,avg=Number(position?.avg)||0;
  const entry=last.close*(1+SLIPPAGE);
  const riskBudget=Math.max(0,capital)*RISK_PER_TRADE;
  const amount=Math.min(Math.max(0,cash),Math.max(0,capital)*MAX_EXPOSURE,riskBudget/stopPct);
  const qty=entry>0?amount/(entry*(1+FEE)):0;
  const stop=held>0&&avg>0?avg*(1-stopPct):entry*(1-stopPct);
  const target=held>0&&avg>0?avg*(1+stopPct*2):entry*(1+stopPct*2);
  if(held>0&&avg>0){
    let reason="";
    if(last.close<=stop)reason="Cierre confirmado por debajo del stop dinámico ATR.";
    else if(last.close>=target)reason="Objetivo de toma de ganancias 2R alcanzado.";
    else if(crossedDown||last.close<slow[i]||strength[i]>=75)reason="Salida por cruce bajista, pérdida de EMA 50 o RSI ≥ 75.";
    if(reason)return {action:"VENTA",reason,price:last.close,qty:held,amount:held*last.close,stop,target,stopPct,candleTime:last.time};
    return null;
  }
  if(symbol!=="SOL"||!crossedUp||!trendOk||!rsiOk||amount<=0||qty<=0)return null;
  return {action:"COMPRA",reason:"Cruce alcista EMA 20/50 confirmado, precio sobre EMA 200 ascendente y RSI dentro de banda.",price:last.close,entry,qty,amount,stop:entry*(1-stopPct),target:entry*(1+stopPct*2),stopPct,candleTime:last.time};
}
function money(n){return "USD "+Number(n).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function sendEmail(to,symbol,signal,idempotencyKey) {
  const buying=signal.action==="COMPRA";
  const subject="CryptoLab V3 · "+(buying?"SEÑAL DE COMPRA ":"SEÑAL DE VENTA ")+symbol;
  const action=buying?"COMPRAR":"VENDER";
  const reference=buying?signal.entry:signal.price;
  const amount=buying?signal.amount:signal.amount;
  const quantity=signal.qty;
  const details=[
    ["Acción",action+" "+symbol],
    [buying?"Importe sugerido":"Valor estimado de salida",money(amount)],
    ["Cantidad",quantity.toFixed(8)+" "+symbol],
    [buying?"Entrada estimada":"Precio de salida de referencia",money(reference)],
    ["Stop loss",money(signal.stop)],
    ["Objetivo de venta 2R",money(signal.target)],
    ["Stop dinámico ATR",(signal.stopPct*100).toFixed(2)+"%"],
    ["Vela confirmada",new Date(signal.candleTime).toLocaleString("es-UY",{timeZone:"America/Montevideo"})],
  ];
  const rows=details.map(([k,v])=>"<tr><td style='padding:8px;border-bottom:1px solid #e5e7eb;color:#475569'>"+escapeHtml(k)+"</td><td style='padding:8px;border-bottom:1px solid #e5e7eb;font-weight:600'>"+escapeHtml(v)+"</td></tr>").join("");
  const html="<div style='font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#0f172a'><h2>CryptoLab V3 · "+action+" "+symbol+"</h2><p style='padding:12px;background:#eff6ff;border-radius:8px'>Señal PAPER confirmada al cierre de una vela de 15 minutos. No se ejecutó ninguna orden.</p><table style='width:100%;border-collapse:collapse'>"+rows+"</table><h3>Motivo</h3><p>"+escapeHtml(signal.reason)+"</p><p style='font-size:12px;color:#64748b'>Aviso informativo de simulación. Verificá el precio de apertura siguiente antes de registrar una operación PAPER. Si la posición fue abierta por V1, V2 o manualmente, esta señal de salida puede ser solo orientativa.</p></div>";
  const textBody=["CryptoLab V3 · "+action+" "+symbol,"Señal PAPER confirmada. No se ejecutó ninguna orden.",...details.map(([k,v])=>k+": "+v),"Motivo: "+signal.reason,"Aviso informativo de simulación."].join("\n");
  return await mailer.sendMail({from:GMAIL_FROM_EMAIL,to,subject,html,text:textBody,headers:{"X-CryptoLab-Idempotency-Key":idempotencyKey}});
}

const enabledAccounts=await db("paper_state?select=user_id,capital,cash,positions,v3_alerts_enabled,v3_alerts_sent&v3_alerts_enabled=eq.true&user_id=not.is.null");
console.log("Cuentas con alertas V3 activadas:",enabledAccounts.length);
const accountCandidates=[];
for(const account of enabledAccounts){
  const email=await getUserEmail(account.user_id);
  if(!email)continue;
  // Si hay un destinatario explícito, procesar únicamente la cuenta cuyo
  // correo de acceso coincide. Evita mezclar carteras de otros usuarios
  // (por ejemplo, la cuenta institucional) en el Gmail personal.
  if(GMAIL_ALERT_RECIPIENT && email.trim().toLowerCase()!==GMAIL_ALERT_RECIPIENT.trim().toLowerCase()){
    console.log("Cuenta omitida: el correo de acceso no coincide con el destinatario autorizado:",email);
    continue;
  }
  accountCandidates.push({account,email});
}
if(accountCandidates.length===0){
  console.log("No hay cuentas PAPER con alertas activadas y correo registrado. No se enviaron alertas.");
  process.exit(0);
}
console.log("Cuentas PAPER con destinatario validado:",accountCandidates.length);
const market={};
for(const symbol of SYMBOLS)market[symbol]=await candlesFor(symbol);
let accountErrors=0;
for(const {account,email} of accountCandidates){
  const recipient=GMAIL_ALERT_RECIPIENT || email;
  try{
    const sent=account.v3_alerts_sent&&typeof account.v3_alerts_sent==="object"?{...account.v3_alerts_sent}:{};
    let changed=false;
    const capital=Number(account.capital)||500,cash=Number(account.cash)||0,positions=account.positions&&typeof account.positions==="object"?account.positions:{};
    const positionSummary=SYMBOLS.map(symbol=>symbol+":"+(Number(positions[symbol]?.qty)||0)).join(", ");
    console.log("Cuenta PAPER validada. Correo de acceso:",email,"Destinatario de alerta:",recipient,"Posiciones:",positionSummary,"Efectivo:",cash);
    for(const symbol of SYMBOLS){
      const signal=evaluate(symbol,market[symbol],positions[symbol],capital,cash);
      if(!signal){
        if(sent[symbol]){delete sent[symbol];changed=true;}
        continue;
      }
      // Enviar una sola vez por episodio de señal, no repetir cada 15 minutos
      // mientras la misma condición siga activa.
      if(sent[symbol]===signal.action)continue;
      await sendEmail(recipient,symbol,signal,"cryptolab-v3/"+account.user_id+"/"+symbol+"/"+signal.action+"/"+signal.candleTime);
      sent[symbol]=signal.action;changed=true;
      console.log("Alerta enviada",signal.action,symbol,email,"vela",signal.candleTime);
    }
    if(changed){
      await db("paper_state?user_id=eq."+encodeURIComponent(account.user_id),{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({v3_alerts_sent:sent,updated_at:new Date().toISOString()})});
    }
  }catch(error){accountErrors++;console.error("Error en alertas para cuenta",account.user_id,error instanceof Error?error.message:String(error));}
}
console.log("Ciclo de alertas V3 finalizado. Cuentas con error:",accountErrors);
if(accountErrors>0)throw new Error("El ciclo V3 terminó con "+accountErrors+" cuenta(s) con error.");
