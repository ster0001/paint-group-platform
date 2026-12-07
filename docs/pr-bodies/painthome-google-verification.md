# Search Console ownership file for painthome.com.au

Tom needs to verify painthome.com.au in Google Search Console by the HTML-file method.

- `public/googlee99f103535a0d5cc.html` — the file Google gave Tom, byte for byte. Served at `https://painthome.com.au/googlee99f103535a0d5cc.html`.
- `lib/marketing/audience.test.ts` — pins that the Paint Home host neither redirects (old WordPress map) nor rewrites the file.
- `docs/ARCHITECTURE.md` — one paragraph. The file must stay in place for the property to remain verified.

No migration. No customer-facing screen changes, so no help file.

## Proof
- Unit: `lib/marketing/audience.test.ts` 10/10.
- Not run locally through a server. After the deploy: `curl https://painthome.com.au/googlee99f103535a0d5cc.html` returns the one line, then Tom clicks Verify.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
