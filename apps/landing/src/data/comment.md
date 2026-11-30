## Yomorai review

Commit `fb091a7` compared with base `0d2edd1` · production matches the base commit

**● No blocking findings** — No confirmed regression or unintended change at or above the failing threshold in the 8 scenarios compared.

■ 0 confirmed regressions · ▲ 13 unintended changes · ◌ 0 inconclusive · ● 8 intended changes · ≈ 10 environmental differences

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
  - **Observed:** region "Order summary" moved 40px down; also spacing change (selector `body/div[1]/main[1]/div[1]/div[2]/section[2]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-002` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** p "Free delivery on orders over £40." \(position absolute\) overlaps 1 control\(s\) in preview that it does not overlap in production; also layout shift, size change (selector `body/div[1]/main[1]/div[1]/div[2]/section[1]/form[1]/p[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-003` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** Pixels differ at 774,643 \(32×11\) with no structural difference accounting for it
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-005` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** &lt;div&gt; moved 8px up; also layout shift (selector `body/div[1]/footer[1]/div[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-007` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** p "Free delivery on orders over £40." \(position absolute\) overlaps 1 control\(s\) in preview that it does not overlap in production; also layout shift, size change (selector `body/div[1]/main[1]/div[1]/div[2]/section[1]/form[1]/p[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-008` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** &lt;svg&gt; moved 66.53px up and 80px right (selector `body/div[1]/main[1]/div[1]/div[2]/section[1]/form[1]/p[1]/svg[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-009` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** Pixels differ at 349,849 \(24×12\) with no structural difference accounting for it
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-010` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** region "Order summary" moved 15.68px up; also spacing change (selector `body/div[1]/main[1]/div[1]/div[2]/section[2]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-012` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** &lt;div&gt; moved 7.69px up; also layout shift (selector `body/div[1]/footer[1]/div[1]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-014` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** Pixels differ at 774,643 \(32×11\) with no structural difference accounting for it
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-016` · visual · route `/checkout` · viewport `desktop-1440` · confidence 80%
  - **Observed:** Pixels differ at 774,643 \(32×11\) with no structural difference accounting for it
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-017` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** Pixels differ at 349,849 \(24×12\) with no structural difference accounting for it
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

- `F-019` · visual · route `/checkout` · viewport `mobile-390` · confidence 80%
  - **Observed:** Pixels differ at 349,849 \(24×12\) with no structural difference accounting for it
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
  - **AI suggested action (fixture-reasoning-model):** Check whether this change was meant; if so, describe it in the pull request.

<details>
<summary>Intended, environmental and informational items (18)</summary>

- ● Intended change · Info · visual · `F-004` · route `/checkout` · viewport `desktop-1440` — **Observed:** &lt;footer&gt; moved 16px up; also size change, spacing change (selector `body/div[1]/footer[1]`)
  - **AI assessment (fixture-reasoning-model):** The footer padding change is the stated purpose of the pull request.
- ● Intended change · Info · visual · `F-011` · route `/checkout` · viewport `mobile-390` — **Observed:** &lt;footer&gt; moved 15.69px up; also size change, spacing change (selector `body/div[1]/footer[1]`)
  - **AI assessment (fixture-reasoning-model):** The footer padding change is the stated purpose of the pull request.
- ● Intended change · Info · visual · `F-020` · route `/checkout` · viewport `desktop-1440` — **Observed:** Page size changed from 1440×1927 to 1440×1943 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-022` · route `/checkout` · viewport `mobile-390` — **Observed:** Page size changed from 390×2773 to 390×2789 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-024` · route `/checkout` · viewport `desktop-1440` — **Observed:** Page size changed from 1440×1636 to 1440×1652 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-026` · route `/checkout` · viewport `mobile-390` — **Observed:** Page size changed from 390×2652 to 390×2668 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-028` · route `/checkout` · viewport `desktop-1440` — **Observed:** Page size changed from 1440×1306 to 1440×1322 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ● Intended change · Info · visual · `F-030` · route `/checkout` · viewport `mobile-390` — **Observed:** Page size changed from 390×1910 to 390×1926 CSS pixels
  - **AI assessment (fixture-reasoning-model):** A taller footer makes the page taller.
- ≈ Environmental difference · Info · DOM · `F-006` · route `/checkout` · viewport `desktop-1440` — **Observed:** Text of \[data\-testid="now"\] changed from "14:03:37" to "14:03:16" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-013` · route `/checkout` · viewport `mobile-390` — **Observed:** Text of \[data\-testid="now"\] changed from "14:03:40" to "14:03:17" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-015` · route `/checkout` · viewport `desktop-1440` — **Observed:** Text of \[data\-testid="now"\] changed from "14:03:43" to "14:03:19" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-018` · route `/checkout` · viewport `mobile-390` — **Observed:** Text of \[data\-testid="now"\] changed from "14:03:47" to "14:03:22" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-021` · route `/checkout` · viewport `desktop-1440` — **Observed:** Text of \[data\-testid="now"\] changed from "14:03:50" to "14:03:24" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-023` · route `/checkout` · viewport `mobile-390` — **Observed:** Text of \[data\-testid="now"\] changed from "14:03:54" to "14:03:25" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-025` · route `/checkout` · viewport `desktop-1440` — **Observed:** Text of \[data\-testid="now"\] changed from "14:03:58" to "14:03:31" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-027` · route `/checkout` · viewport `mobile-390` — **Observed:** Text of \[data\-testid="now"\] changed from "14:04:00" to "14:03:32" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-029` · route `/checkout` · viewport `desktop-1440` — **Observed:** Text of \[data\-testid="now"\] changed from "14:04:04" to "14:03:33" (selector `[data-testid="now"]`)
  - **AI assessment (fixture-reasoning-model):** The pull request says only the footer padding changes; this difference is elsewhere.
- ≈ Environmental difference · Info · DOM · `F-031` · route `/checkout` · viewport `mobile-390` — **Observed:** Text of \[data\-testid="now"\] changed from "14:04:07" to "14:03:36" (selector `[data-testid="now"]`)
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
- Cost: $0.1253
- Analyses: visual completed · DOM completed · accessibility completed · functional completed · performance skipped (no performance provider is configured) · runtime completed

Review `rev_1m8pc8pn5sg312d2j00` · generated 2026\-11\-30T14:04:17.558Z