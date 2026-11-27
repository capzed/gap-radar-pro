# GAP RADAR PRO — V1.0

Standalone, local-first Progressive Web App. Independent from AUTOMATET.com.

## Deploy free with GitHub Pages
1. Open the repository Settings.
2. Open Pages in the left menu.
3. Under Build and deployment, choose Deploy from a branch.
4. Select branch main and folder /(root), then Save.
5. Wait for GitHub Pages to publish. The public URL will be https://capzed.github.io/gap-radar-pro/ .

## Install on Android
Open the published HTTPS URL in Chrome, open the browser menu, and choose Install app or Add to Home screen.

## V1.0 features
- Top 50 USDT-margined perpetual futures by 24h quote volume; excludes stablecoin base assets.
- Progressive scan across 13 timeframes, with 500 recent candles per market/timeframe.
- Strict opening gap: current candle opens above the previous candle high or below its low.
- IndexedDB local archive; active/partial/filled status is refreshed when a pair/timeframe is scanned again.
- Heuristic technical and proximity scores; these are not calibrated probabilities.
- Setup Studio with optional Tesseract OCR; verify all extracted fields manually.
- Signal text supports 2–5 take-profit levels and a required stop loss.
- PNG export at 1536 × 933, local history, and JSON gap export.

## Important limitations
- The scan is bounded to the most recent 500 candles on each first pass; it does not backfill full exchange history.
- Browser scans run while the app is open. Android may suspend background activity.
- Binance public API availability, CORS, rate limits, and regional network access can affect scanning.
- The technical model is a simple heuristic. It does not implement full ICT/SMC order blocks, market structure, delta, or volume profile.
- The generated image is a clean level-map template, not a pixel-perfect copy of a TradingView screenshot and does not draw real market candles.
- OCR may misread labels and prices. Manual verification is required.
- No order placement or automatic trading is performed.


<!-- GitHub Pages rebuild trigger: 2026-11-27 -->
