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
