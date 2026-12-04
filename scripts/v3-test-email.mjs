const SUPABASE_URL=process.env.SUPABASE_URL?.replace(/\/$/,"");
const SERVICE_KEY=process.env.SUPABASE_SERVICE_ROLE_KEY;
const RESEND_API_KEY=process.env.RESEND_API_KEY;
const RESEND_FROM_EMAIL=process.env.RESEND_FROM_EMAIL;
const RUN_ID=process.env.GITHUB_RUN_ID||String(Date.now());
if(!SUPABASE_URL||!SERVICE_KEY||!RESEND_API_KEY||!RESEND_FROM_EMAIL)throw new Error("Faltan SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY o RESEND_FROM_EMAIL.");
const response=await fetch(SUPABASE_URL+"/rest/v1/paper_state?select=user_id&v3_alerts_enabled=eq.true&user_id=not.is.null",{headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,Accept:"application/json"}});
if(!response.ok)throw new Error("Supabase "+response.status+": "+await response.text());
const accounts=await response.json();
if(!accounts.length)throw new Error("No hay cuentas con avisos V3 activados. Iniciá sesión en CryptoLab y activá Avisos por correo.");
for(const account of accounts){
 const userResponse=await fetch(SUPABASE_URL+"/auth/v1/admin/users/"+encodeURIComponent(account.user_id),{headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,Accept:"application/json"}});
 if(!userResponse.ok)throw new Error("No se pudo consultar el usuario "+account.user_id);
 const user=await userResponse.json(),email=user.email;
 if(!email)continue;
 const mail=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"Authorization":"Bearer "+RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"cryptolab-v3-test/"+RUN_ID+"/"+account.user_id},body:JSON.stringify({from:RESEND_FROM_EMAIL,to:[email],subject:"CryptoLab V3 · Prueba de avisos por correo",text:"La configuración de correo de CryptoLab V3 funciona correctamente.\n\nEste es un mensaje de prueba. No hay ninguna orden de compra o venta y no se ejecutó ninguna operación.\n\nLas señales reales de COMPRA o VENTA llegarán con activo, importe, cantidad, precio de referencia, stop loss y objetivo." ,html:"<div style='font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#0f172a'><h2>CryptoLab V3 · Prueba de correo</h2><p>La configuración de avisos por correo funciona correctamente.</p><p style='padding:12px;background:#eff6ff;border-radius:8px'>Este es un mensaje de prueba. No hay ninguna orden de compra o venta y no se ejecutó ninguna operación.</p><p>Las señales reales incluirán activo, importe, cantidad, precio de referencia, stop loss y objetivo.</p></div>"})});
 if(!mail.ok)throw new Error("Resend "+mail.status+": "+await mail.text());
 console.log("Correo de prueba enviado a",email);
}
