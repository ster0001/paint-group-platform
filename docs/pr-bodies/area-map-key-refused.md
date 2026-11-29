# The "not in your area" map: fall back to the drawing when Google refuses the key

Found checking #513 live, 29 Nov 2026.

- **new.paintgroup.com.au:** the real Google map shows under the shading. Working.
- **painthome.com.au:** Google refuses the Maps browser key for that domain, and the page showed Google's grey error box in place of the map. The words above it were fine.

## Fix
`AreaMap.tsx` now listens for Google's "key refused" signal after the map is built and goes back to the plain drawing of the area. One file, no migration.

## For Tom (the lasting fix)
In Google Cloud → Credentials → the Maps browser key → Website restrictions, add `https://painthome.com.au/*` and `https://www.painthome.com.au/*`. Paint Home then gets the real map too.

## Proof
- Typecheck and lint clean.
- NOT verified: the fallback itself can only be seen on painthome.com.au after this deploys. I read the fault there through the page (`.gm-err-container` present, drawing hidden); I did not capture a screenshot of it.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
