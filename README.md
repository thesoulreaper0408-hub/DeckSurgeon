# DECKSURGEON

The home page explains how DeckSurgeon reviews pitch decks, landing pages and sales copy. **Start a review** opens the workspace. **Explore a sample** opens the finding shown on the home page without using an API key. The DeckSurgeon wordmark returns home. In **New audit**, switch the sample between the original wording, suggested edit and source image. **Open sample report** takes you to the matching finding. Adding your own document switches the workspace to its preview and opens the brief. Samples work without an API key. Use the speaker button in the header to turn on interface sounds.

## Local Setup

1. Use Node.js 24 and install dependencies:
   ```bash
   npm install
   ```
2. For live AI audits, configure environment variables in `.env.local` (or `.env`; `.env.local` overrides `.env`):
   ```bash
   GEMINI_API_KEY="your-gemini-api-key"
   DECKSURGEON_PLAN_SECRET="<random 32-byte or longer secret>"
   DECKSURGEON_QUOTA_STORE_PATH="/persistent-volume/decksurgeon.sqlite"
   VITE_PRO_CHECKOUT_URL="<your verified $29/month checkout link>"
   ```
3. Run the full-stack development server (Express API + Vite middleware on port 3000):
   ```bash
   npm run dev
   ```
4. Build and preview the production full-stack server (serves `dist/` and `/api/*` together):
   ```bash
   npm run build
   npm run preview
   ```

## Tests & Checks

```bash
npm test
npm run lint
npm run build
```

## Interrupted audits

**Retry Now** retrieves the original operation. If a browser crashed before authorizing a charge, open **Saved reports → Interrupted teardowns**. **Finish & use 1 credit** saves a ready report. **Cancel teardown** cancels the pending work. Already-paid reports recover automatically while their server copies are retained.

## Quota ledger location

The server and repair command resolve a relative `DECKSURGEON_QUOTA_STORE_PATH` from the project directory, including values exported by the shell. If a previous installation started outside the project directory with a relative setting, set that variable to the absolute path of its existing ledger before upgrading. An explicit CLI `--ledger` path resolves from the directory where you run the command.

```bash
node scripts/repair-quota-ledger.mjs --dry-run --json
```

Inventory exits with status 2 if the SQLite file is absent and prints the resolved target. A damaged report blocks a charge. Restore the matching report file from a trusted backup and retry the original operation, or cancel an uncommitted teardown to release it.

## Fulfill the $29 monthly plan

Use Node 24, a single durable local disk for SQLite and its adjacent recovery files, and a shared signing key across restarts. The container's temporary filesystem cannot retain paid usage. Generate the secret once with `openssl rand -hex 32`. Keep it in server secrets and the operator environment. Update the actual recurring price in your merchant dashboard and configure its checkout URL before building. A payment link alone does not activate service.

After verifying a successful payment in your merchant dashboard, issue a pass with the subscription ID and the exact UTC start and end of its paid billing period:

```sh
node --env-file-if-exists=.env.local scripts/issue-paid-pass.mjs monthly "$SUBSCRIPTION_ID" "$PERIOD_START_UTC" "$PERIOD_END_UTC"
```

Deliver the printed bearer pass privately to that buyer. They paste it under Plans → Settings & Pro Access Code. Use the same subscription ID and provider timestamps for redelivery. Reissuing the same period does not refill it. Issue the next period only after renewal payment settles. Canceled subscriptions expire at period end. For a five-audit pack use `pack`, a unique paid order ID, its purchase time and the communicated redemption expiry. This version uses manual fulfillment. A previously shared Pro code no longer grants paid access; issue individual passes to verified existing buyers. Leave the legacy PRO_ACCESS_CODE environment value in place during migration to preserve old quota-cookie signatures. For a live receipt, set DECKSURGEON_RECEIPT_PASS to an operator pass.

Each paid month includes 20 audit starts and 20 separate rewrite starts. A pack includes five of each. Saved reports and exports are local and unmetered; users should back up important reports. Paid starts count at provider dispatch, including an interrupted run. One automatic validation retry shares that start. Oversize and invalid inputs rejected before dispatch consume no start. The default public experience offers interactive samples without paid AI calls. Optional anonymous trials incur separate costs.

Standard Gemini 4 Hydrogen pricing used for the launch estimate: $1.50/M input and $7.50/M output tokens including thinking. Each audit call budgets 64,000 input and 16,384 output tokens; each rewrite 16,000 and 2,048. At two calls per start the model budget estimate is $10.33 per fully used month. A $13 per-period reservation ceiling also reconciles returned usage metadata. Missing receipts retain the reservation. This is a dispatch guard, not a Google billing cap. Verify a live invoice including thinking, fees, hosting, taxes and any refund costs before scaling. Revisit limits if model pricing changes.
