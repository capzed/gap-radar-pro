# LeveL Radar PRO — V1.0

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
- Top 20 pairs: 1m, 1w, 1d, 4h, 1h, 30m, 15m, 5m, 3m. Remaining 30 pairs: same list without 3m.
- Historical scan paginates Binance Futures klines in batches of up to 1,500, moving from the earliest available candle to the latest. There is no fixed 500-candle cap.
- Strict opening level: current candle opens above the previous candle high or below its low.
- IndexedDB local archive; active/partial/filled status is refreshed when a pair/timeframe is scanned again.
- Heuristic technical and proximity scores; these are not calibrated probabilities.
- Setup Studio with optional Tesseract OCR; verify all extracted fields manually.
- Signal text supports 2–5 take-profit levels and a required stop loss.
- PNG export at 1536 × 933, local history, and JSON level export.

## Important limitations
- Full-history backfill can require a very large number of API requests, especially on 1m. Keep the app open; Android may suspend the browser, network interruptions and Binance rate limits can pause a scan. Run SIGNAL again to continue building the local archive.
- Browser scans run while the app is open. Android may suspend background activity.
- Binance public API availability, CORS, rate limits, and regional network access can affect scanning.
- The technical model is a simple heuristic. It does not implement full ICT/SMC order blocks, market structure, delta, or volume profile.
- The generated image is a clean level-map template, not a pixel-perfect copy of a TradingView screenshot and does not draw real market candles.
- OCR may misread labels and prices. Manual verification is required.
- No order placement or automatic trading is performed.


<!-- GitHub Pages rebuild trigger: 2026-11-27 -->


## Confluence module
- Manual scan of the Top 10 from the same Binance USDⓈ-M Futures Top 50 market universe; BTC and ETH are forced into the selected ten when absent.
- Reads the existing local IndexedDB Saved Levels archive; no destructive migration or database reset.
- Uses 1w, 1d, 4h, 1h, 15m and 5m closed candles.
- Prioritizes BTC+ETH, then BTC+other assets, ETH+other assets, then remaining pairs (up to 45 asset pairs).
- Shows N1–N4 ATR-normalized proximity, same-TF/cross-TF/partial/divergent scenarios, and an estimated shared retest window when computable.
- Technical confluence score is a heuristic. Historical probability is explicitly unavailable until a validated outcome dataset exists.
