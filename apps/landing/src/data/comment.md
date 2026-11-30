## Yomorai review

Commit `bbbbbbb` compared with base `aaaaaaa` · production matches the base commit

**● No blocking findings** — No confirmed regression or unintended change at or above the failing threshold in the 8 scenarios compared.

■ 0 confirmed regressions · ▲ 15 unintended changes · ◌ 0 inconclusive · ● 15 intended changes · ≈ 10 environmental differences

### What this PR intends

The footer gets more vertical padding.

- `I-1` (intended change) Tidy footer spacing
- `I-2` (expected visual change) The appearance of the affected components is expected to change wherever rendered, following the change to stylesheets src/styles/base.css: "Tidy footer spacing"
- `I-3` (must remain unchanged) Behaviour of / outside the described change must remain unchanged
- `I-4` (must remain unchanged) Behaviour of /\* outside the described change must remain unchanged
- `I-5` (must remain unchanged) Behaviour of /account outside the described change must remain unchanged
- `I-6` (must remain unchanged) Behaviour of /account/mfa outside the described change must remain unchanged
- `I-7` (must remain unchanged) Behaviour of /captcha\-login outside the described change must remain unchanged
- `I-8` (must remain unchanged) Behaviour of /checkout outside the described change must remain unchanged
- `I-9` (must remain unchanged) Behaviour of /contact outside the described change must remain unchanged
- `I-10` (must remain unchanged) Behaviour of /login outside the described change must remain unchanged
- `I-11` (must remain unchanged) Behaviour of /pricing outside the described change must remain unchanged
- `I-12` (must remain unchanged) Behaviour of /products outside the described change must remain unchanged
- `I-13` (must remain unchanged) Behaviour of /products/:id outside the described change must remain unchanged
- `I-14` (must remain unchanged) Behaviour of /search outside the described change must remain unchanged
- `I-15` (expected visual change) Footer vertical padding increases from 24px to 32px
- `I-16` (must remain unchanged) Nothing else on the page changes

### Findings

#### Medium

**▲ Unintended change**

- `F-001` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** region "Order summary" moved 40px down (selector `body/div[1]/main[1]/div[1]/div[1]/section[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-002` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** Spacing of region "Order summary" changed: margin\-top 0px → 40px (selector `body/div[1]/main[1]/div[1]/div[1]/section[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-003` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** p "Free delivery on orders over £40." moved 53px up and 80px right (selector `body/div[1]/main[1]/div[1]/div[1]/form[1]/p[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-004` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** p "Free delivery on orders over £40." \(position absolute\) overlaps 1 control\(s\) in preview that it does not overlap in production (selector `body/div[1]/main[1]/div[1]/div[1]/form[1]/p[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-005` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** p "Free delivery on orders over £40." changed size from 480×37 to 237.64×37 (selector `body/div[1]/main[1]/div[1]/div[1]/form[1]/p[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-009` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** &lt;div&gt; moved 8px up (selector `body/div[1]/footer[1]/div[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-011` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** p "Free delivery on orders over £40." moved 53px up and 80px right (selector `body/div[1]/main[1]/div[1]/div[1]/form[1]/p[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-012` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** p "Free delivery on orders over £40." \(position absolute\) overlaps 1 control\(s\) in preview that it does not overlap in production (selector `body/div[1]/main[1]/div[1]/div[1]/form[1]/p[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-013` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** p "Free delivery on orders over £40." changed size from 358×37 to 237.64×37 (selector `body/div[1]/main[1]/div[1]/div[1]/form[1]/p[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-014` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** region "Order summary" moved 13px up \(and 1 more element with the same change\) (selector `body/div[1]/main[1]/div[1]/div[1]/section[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-015` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** Spacing of region "Order summary" changed: margin\-top 0px → 40px (selector `body/div[1]/main[1]/div[1]/div[1]/section[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-018` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** &lt;div&gt; moved 5px up (selector `body/div[1]/footer[1]/div[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-025` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** &lt;main&gt; changed size from 1440×755 to 1440×743.28 (selector `body/div[1]/main[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-029` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** &lt;div&gt; moved 8px down (selector `body/div[1]/footer[1]/div[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-032` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** &lt;div&gt; moved 8px down (selector `body/div[1]/footer[1]/div[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

<details>
<summary>Intended, environmental and informational items (25)</summary>

- ● Intended change · Info · visual · `F-006` · route `/checkout` · viewport `desktop-1440` — **Observed:** &lt;footer&gt; moved 16px up (selector `body/div[1]/footer[1]`)
  - **AI assessment (fixture-reasoning-model):** The footer padding change is the stated purpose of the pull request.
- ● Intended change · Info · visual · `F-007` · route `/checkout` · viewport `desktop-1440` — **Observed:** &lt;footer&gt; changed size from 1440×78 to 1440×94 (selector `body/div[1]/footer[1]`)
  - **AI assessment (fixture-reasoning-model):** The footer padding change is the stated purpose of the pull request.
- ● Intended change · Info · visual · `F-008` · route `/checkout` · viewport `desktop-1440` — **Observed:** Spacing of &lt;footer&gt; changed: padding\-bottom 24px → 32px; padding\-top 24px → 32px (selector `body/div[1]/footer[1]`)
  - **AI assessment (fixture-reasoning-model):** The footer padding change is the stated purpose of the pull request.
- ● Intended change · Info · visual · `F-016` · route `/checkout` · viewport `mobile-390` — **Observed:** &lt;footer&gt; changed size from 390×107 to 390×123 (selector `body/div[1]/footer[1]`)
  - **AI assessment (fixture-reasoning-model):** The footer padding change is the stated purpose of the pull request.
- ● Intended change · Info · visual · `F-017` · route `/checkout` · viewport `mobile-390` — **Observed:** Spacing of &lt;footer&gt; changed: padding\-bottom 24px → 32px; padding\-top 24px → 32px (selector `body/div[1]/footer[1]`)
  - **AI assessment (fixture-reasoning-model):** The footer padding change is the stated purpose of the pull request.
- ● Intended change · Info · visual · `F-019` · route `/checkout` · viewport `mobile-390` — **Observed:** Page size changed from 390×1094 to 390×1097 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-022` · route `/checkout` · viewport `mobile-390` — **Observed:** Page size changed from 390×1094 to 390×1097 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-024` · route `/checkout` · viewport `mobile-390` — **Observed:** Page size changed from 390×1094 to 390×1097 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-026` · route `/checkout` · viewport `desktop-1440` — **Observed:** &lt;footer&gt; moved 11.72px up (selector `body/div[1]/footer[1]`)
  - **AI assessment (fixture-reasoning-model):** The footer padding change is the stated purpose of the pull request.
- ● Intended change · Info · visual · `F-027` · route `/checkout` · viewport `desktop-1440` — **Observed:** Page size changed from 1440×900 to 1440×904 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-030` · route `/checkout` · viewport `mobile-390` — **Observed:** Page size changed from 390×2310 to 390×2326 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-033` · route `/checkout` · viewport `desktop-1440` — **Observed:** Page size changed from 1440×1395 to 1440×1411 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-035` · route `/checkout` · viewport `mobile-390` — **Observed:** Page size changed from 390×2352 to 390×2368 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-037` · route `/checkout` · viewport `desktop-1440` — **Observed:** Page size changed from 1440×1023 to 1440×1039 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-039` · route `/checkout` · viewport `mobile-390` — **Observed:** Page size changed from 390×3740 to 390×3756 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ≈ Environmental difference · Info · DOM · `F-010` · route `/checkout` · viewport `desktop-1440` — **Observed:** Text of \[data\-testid="now"\] changed from "10:57:00" to "10:56:45" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-020` · route `/checkout` · viewport `mobile-390` — **Observed:** Text of \[data\-testid="now"\] changed from "10:57:02" to "10:56:46" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-021` · route `/checkout` · viewport `desktop-1440` — **Observed:** Text of \[data\-testid="now"\] changed from "10:57:05" to "10:56:48" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-023` · route `/checkout` · viewport `mobile-390` — **Observed:** Text of \[data\-testid="now"\] changed from "10:57:08" to "10:56:50" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-028` · route `/checkout` · viewport `desktop-1440` — **Observed:** Text of \[data\-testid="now"\] changed from "10:57:11" to "10:56:51" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-031` · route `/checkout` · viewport `mobile-390` — **Observed:** Text of \[data\-testid="now"\] changed from "10:57:14" to "10:56:53" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-034` · route `/checkout` · viewport `desktop-1440` — **Observed:** Text of \[data\-testid="now"\] changed from "10:57:17" to "10:56:54" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-036` · route `/checkout` · viewport `mobile-390` — **Observed:** Text of \[data\-testid="now"\] changed from "10:57:20" to "10:56:55" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-038` · route `/checkout` · viewport `desktop-1440` — **Observed:** Text of \[data\-testid="now"\] changed from "10:57:22" to "10:56:57" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-040` · route `/checkout` · viewport `mobile-390` — **Observed:** Text of \[data\-testid="now"\] changed from "10:57:25" to "10:56:58" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.

</details>

### Scenarios

8 scenarios compared in both environments; 2 not fully compared.

- ◌ **Reduced for safety (state-changing steps were not run in production)** — Fill and submit: Place order · route `/checkout` · viewport `desktop-1440` — steps 6 activate a destructive control and are not executed in production
- ◌ **Reduced for safety (state-changing steps were not run in production)** — Fill and submit: Place order · route `/checkout` · viewport `mobile-390` — steps 6 activate a destructive control and are not executed in production

### Run details

- Ignored runtime events: 0 (matched configured ignore rules)
- Masked regions: 2 (excluded from visual comparison)
- Test candidates: 0
- Cost: $0.1516
- Analyses: visual completed · DOM completed · accessibility completed · functional completed · performance skipped (no performance provider is configured) · runtime completed

Review `rev_1m8p1k5en90jwjdr42c` · generated 2026\-11\-30T10:57:34.017Z