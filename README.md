# Korea BizKit — MCP server

Korean business maths that an AI agent cannot guess: **사업자등록번호 validation**, **withholding
tax** (원천징수) in both directions, and **business-day arithmetic** that knows Korean public
holidays. Paid per call over **x402 (USDC on Base)**; no signup, no API key.

Published by **Make A Rich**. Every calculation runs inside the server — no upstream API, no stored
personal data, no rate limits to inherit.

| Tool | Price / call | What it answers |
|---|---|---|
| `validate_business_number` | $0.01 | Is this 10-digit 사업자등록번호 well-formed and checksum-valid? |
| `calc_withholding_tax` | $0.02 | For 1,100,000 KRW (VAT incl.), how much is 3.3% withheld and what is paid out? |
| `reverse_withholding_tax` | $0.02 | To pay out exactly 967,000 KRW net, what gross do I invoice? |
| `business_days` | $0.01 | What date is 5 business days after 2026-12-24 in Korea? How many business days in December? |

## Why this exists

Korea is one of the few large markets where an agent still has to ask a human for small arithmetic
facts: the 3.3% freelance withholding split, the 10-won rounding rule, 설날·추석 substitute holidays,
the 사업자등록번호 checksum. Each is trivial for a Korean accountant and a landmine for an LLM.
Korean processors and agencies invoice and pay out in KRW every day; agents that touch those
workflows need an authoritative answer per call, priced at a cent.

## Quick start (local)

```bash
npm ci
npm run build
npm start            # http://localhost:8080/mcp  (Streamable HTTP, stateless)
npm test             # 35 tests: unit maths + end-to-end MCP over HTTP
```

Point any MCP client at it:

```json
{
  "mcpServers": {
    "korea-bizkit": {
      "type": "http",
      "url": "http://localhost:8080/mcp"
    }
  }
}
```

Or try it without a client:

```bash
curl -s http://localhost:8080/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"calc_withholding_tax","arguments":{"amount":1100000,"incomeType":"business","amountIncludesVat":true}}}'
```

## What the tools return

`calc_withholding_tax` — 1,100,000 KRW invoice, VAT included, 사업소득 3.3%:

```json
{
  "supply_value": 1000000,
  "vat": 100000,
  "tax_base": 1000000,
  "income_tax": 30000,
  "local_income_tax": 3000,
  "total_withheld": 33000,
  "net_payment": 1067000,
  "rates": { "income_tax_rate": 0.03, "effective_withholding_rate": 3 }
}
```

`reverse_withholding_tax` — "the freelancer must receive 967,000 KRW":

```json
{ "amount_including_vat": 1000000, "total_withheld": 33000, "net_payment": 967000, "exact_match": true }
```

`business_days` — 5 business days after Christmas Eve 2026:

```json
{
  "result": "2027-01-04",
  "skipped": [
    { "date": "2026-12-25", "reason": "holiday: 기독탄신일" },
    { "date": "2027-01-01", "reason": "holiday: 신정" }
  ]
}
```

## Rules implemented

- **사업소득** 3% income tax + 0.3% local income tax (3.3%).
- **기타소득** 20% + 2% local on 40% of the payment (60% necessary expenses by default, adjustable) → 8.8%.
- **이자·배당소득** 14% + 1.4%.
- **일용근로** 150,000 KRW/day deducted, 6% on the rest, 55% credit → 2.7% of the excess.
- **VAT 10%**: when the amount includes VAT, tax is withheld on the supply value only.
- **Rounding**: withheld amounts floored below 10 KRW (10원 미만 절사), configurable to 1 KRW.
- **Holidays**: 2023–2027, including substitute (대체공휴일), temporary and election days. 2027 is
  provisional.
- **사업자등록번호**: 10 digits, weights 1·3·7·1·3·7·1·3·5 plus `floor(d9×5/10)`.

## Limits (stated on purpose)

- `validate_business_number` is an **offline format + checksum check**. It is **not** an NTS
  휴폐업 조회 and does not prove a business is registered or active.
- The tax tools are a calculator, not tax advice. Rates and expense ratios change with the tax law.
- Holiday data is reference data; temporary holidays can be declared at short notice.

## Publishing on MCPize (pay-per-call)

`mcpize.yaml` in the repo root holds the deployment config **and** the x402 pricing block, so the
dashboard and the repo stay in sync:

- `recipient`: `0xB4f3D21411F00911c82faAD9C807294Bf2a838eD` (Make A Rich, Base USDC, receive-only wallet)
- `network`: `base` for production; switch to `base-sepolia` for the first free test with testnet USDC
- `asset`: `usdc` · revenue share 80% developer / 20% platform

```bash
npx mcpize login          # once, with the MCPize account
npx mcpize deploy         # builds from this repo and serves POST /mcp
npx mcpize logs           # watch the first agent calls
```

Test order: deploy with `network: base-sepolia`, call each tool once with testnet USDC from
`faucet.circle.com`, confirm USDC arrives on Base Sepolia, then set `network: base` and redeploy.
Prices are live the moment the dashboard saves; the YAML is the record of what was intended.

## Layout

```
mcpize.yaml          deployment + x402 pricing (Base USDC recipient)
src/index.ts         HTTP entry: POST /mcp, GET /health, GET /
src/server.ts        MCP tool definitions and input schemas
src/lib/brn.ts       사업자등록번호 format + checksum
src/lib/withholding.ts  원천징수 계산 / 역산
src/lib/businessDays.ts 영업일 계산
src/lib/dates.ts     KST date parsing
src/data/holidays.ts 2023–2027 Korean holidays (dataset 2026-12-12)
test/                35 tests (unit + end-to-end MCP)
```

## License

MIT © Make A Rich
