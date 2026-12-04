import nodemailer from "nodemailer";

const GMAIL_USER=process.env.GMAIL_USER;
const GMAIL_APP_PASSWORD=process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g,"");
const GMAIL_FROM_EMAIL=process.env.GMAIL_FROM_EMAIL||GMAIL_USER;
const TEST_EMAIL=process.env.TEST_EMAIL;
if(!GMAIL_USER||!GMAIL_APP_PASSWORD||!GMAIL_FROM_EMAIL||!TEST_EMAIL||!/^\S+@\S+\.\S+$/.test(TEST_EMAIL)) {
  throw new Error("Faltan GMAIL_USER, GMAIL_APP_PASSWORD, GMAIL_FROM_EMAIL o TEST_EMAIL válido.");
}
const mailer=nodemailer.createTransport({
  host:"smtp.gmail.com",port:465,secure:true,
  auth:{user:GMAIL_USER,pass:GMAIL_APP_PASSWORD}
});
const info=await mailer.sendMail({
  from:GMAIL_FROM_EMAIL,
  to:TEST_EMAIL,
  subject:"CryptoLab V3 · Prueba de avisos por correo",
  text:"La configuración de Gmail de CryptoLab V3 funciona correctamente.\n\nEste es un mensaje de prueba. No hay ninguna orden de compra o venta y no se ejecutó ninguna operación.\n\nLas señales reales de COMPRA o VENTA incluirán activo, importe, cantidad, precio de referencia, stop loss y objetivo.",
  html:"<div style='font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#0f172a'><h2>CryptoLab V3 · Prueba de correo</h2><p>La configuración de Gmail para los avisos funciona correctamente.</p><p style='padding:12px;background:#eff6ff;border-radius:8px'>Este es un mensaje de prueba. No hay ninguna orden de compra o venta y no se ejecutó ninguna operación.</p><p>Las señales reales incluirán activo, importe, cantidad, precio de referencia, stop loss y objetivo.</p></div>"
});
console.log("Correo de prueba enviado por Gmail a",TEST_EMAIL,"ID:",info.messageId);
