# CryptoLab Paper Trading

PWA educativa de simulación de trading. No ejecuta órdenes reales ni requiere credenciales de exchanges.

## Desarrollo
- Node.js 20+
- `npm install`
- `npm run dev`

## Despliegue en Vercel
Importar este repositorio en Vercel. Framework: Vite. Build: `npm run build`. Output: `dist`.

## Estado actual
- Dashboard responsive.
- Feed público de velas de Binance Spot.
- Compras y ventas manuales simuladas con comisión y slippage.
- Persistencia local del navegador.
- Próxima etapa: estrategia EMA 9/21 + RSI 14, controles de riesgo, pruebas y persistencia remota opcional.

**Aviso:** los datos de mercado pueden fallar o retrasarse. Esto es una simulación educativa, no asesoramiento financiero.

## Avisos de señales CryptoLab V3 por correo

El flujo independiente `scripts/v3-email-alerts.mjs` revisa velas cerradas de 15 minutos y envía únicamente señales nuevas de COMPRA o VENTA. No ejecuta operaciones. Las preferencias por usuario se guardan en `paper_state`.

Antes de habilitarlo:
1. Ejecutar en Supabase SQL Editor la migración `supabase/migrations/202612040001_v3_email_alerts.sql`.
2. Verificar un dominio remitente en Resend y crear una API Key.
3. En GitHub → Settings → Secrets and variables → Actions, agregar:
   - `RESEND_API_KEY`: API Key de Resend.
   - `RESEND_FROM_EMAIL`: remitente verificado, por ejemplo `CryptoLab <alertas@tudominio.com>`.
   - Se reutilizan `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` ya configurados para el bot.
4. En el panel V3, dejar activada la opción Avisos por correo.
5. Para probar la entrega antes de esperar una señal, abrir GitHub → Actions → CryptoLab V3 Email Test → Run workflow. Ingresá el correo registrado en CryptoLab en el campo de la ejecución manual; el mensaje se envía únicamente a esa dirección.

El workflow principal ejecuta el chequeo cada 15 minutos. El correo de destino se obtiene del usuario autenticado en Supabase. Los avisos se deduplican mientras una misma condición permanezca activa.
