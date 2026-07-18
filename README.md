# CarbonGate

**CBAM without the spreadsheet panic.**

CarbonGate is a compliance workspace for SME importers under the EU Carbon Border Adjustment Mechanism (definitive regime live since Jan 1, 2026): goods register, 50-tonne threshold watch, no-login supplier emissions-data links, certificate cost estimates, and a declaration-ready summary.

- Live demo workspace: `/w/demo` (includes a submitted supplier data request)
- Whitepaper: [WHITEPAPER.md](WHITEPAPER.md) (served at `/whitepaper`)

## Run

```bash
npm install && npm start   # http://localhost:3002
```

Node >= 22.5 (built-in `node:sqlite`, zero native deps). Deploys to Vercel out of the box (`/tmp` DB — demo data reseeds on cold start). Demo uses illustrative default emission factors; not tax or customs advice.

Built July 2026 as part of a three-team SaaS codeathon. MIT licensed.
