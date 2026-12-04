const RESEND_API_KEY=process.env.RESEND_API_KEY;
const RESEND_FROM_EMAIL=process.env.RESEND_FROM_EMAIL;
const TEST_EMAIL=process.env.TEST_EMAIL;
const RUN_ID=process.env.GITHUB_RUN_ID||String(Date.now());
if(!RESEND_API_KEY||!RESEND_FROM_EMAIL||!TEST_EMAIL||!/^\S+@\S+\.\S+$/.test(TEST_EMAIL))throw new Error("Faltan RESEND_API_KEY, RESEND_FROM_EMAIL o TEST_EMAIL válido.");
const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"Authorization":"Bearer "+RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"cryptolab-v3-test/"+RUN_ID},body:JSON.stringify({from:RESEND_FROM_EMAIL,to:[TEST_EMAIL],subject:"CryptoLab V3 · Prueba de avisos por correo",text:"La configuración de correo de CryptoLab V3 funciona correctamente.\n\nEste es un mensaje de prueba. No hay ninguna orden de compra o venta y no se ejecutó ninguna operación.\n\nLas señales reales de COMPRA o VENTA incluirán activo, importe, cantidad, precio de referencia, stop loss y objetivo.",html:"<div style='font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#0f172a'><h2>CryptoLab V3 · Prueba de correo</h2><p>La configuración de avisos por correo funciona correctamente.</p><p style='padding:12px;background:#eff6ff;border-radius:8px'>Este es un mensaje de prueba. No hay ninguna orden de compra o venta y no se ejecutó ninguna operación.</p><p>Las señales reales incluirán activo, importe, cantidad, precio de referencia, stop loss y objetivo.</p></div>"})});
const body=await response.text();
if(!response.ok)throw new Error("Resend "+response.status+": "+body);
console.log("Correo de prueba aceptado por Resend para",TEST_EMAIL,body);
