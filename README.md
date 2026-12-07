# ShopDesk | Bayline portfolio edition

I built ShopDesk for a working tire and auto shop using OpenAI Codex and Grok bots as development collaborators. I defined the workflows and tested them at the shop counter.

This separate copy shows the original app's interface under fictional **Bayline Auto Service** branding. The hub, service board, TV view, and numbers reports read sample records. Real sign-in, persistent writes, uploads, AutoFlow, AI, and other external integrations are not part of this demo.

## Run locally

Run `bun install --frozen-lockfile`, then `bun run dev`. Visit the local URL printed by Vite and choose **Open the demo**. No accounts or API keys are needed.

## What to explore

- The Hub brings jobs, reports, and day-to-day numbers together.
- TV Mode turns a desk workflow into a wall-friendly board.
- Numbers preserves prior-period comparisons and separates daily totals from broader reporting periods.
- Test cases document the behavior behind the views.

## Demo boundaries

This is a standalone, read-only portfolio copy. It does not contain the original Git history, deployment configuration, environment files, or customer data.

### Local checks

```sh
bun install --frozen-lockfile
bun run typecheck
bun run test:unit
bun run build
```
