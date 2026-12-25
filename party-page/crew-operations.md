# Promoter club

The Cloudflare Worker serves the portal at `/crew/`. The public applications page remains at `/promoters.html`.

## Before inviting promoters

Apply `party-page/crew.sql` to the Worker’s D1 binding `DB` in the intended environment. The checked-in database name includes “test”. Confirm the production database before applying the schema or enabling a real event.

```sh
wrangler d1 execute DB --remote --file party-page/crew.sql
wrangler d1 execute DB --remote --file party-page/crew-rewards.sql
wrangler d1 execute DB --remote --file party-page/crew-fixr-reps.sql
wrangler d1 execute DB --remote --file party-page/crew-sales-sheet.sql
wrangler secret put CREW_ADMIN_TOKEN
wrangler secret put CREW_BANK_KEY
wrangler secret put MONDAY_API_TOKEN
```

Set a random organiser token and a separate base64-encoded 32-byte AES key. Store these in the team secret manager. Keep the encryption key available until all bank transfers encrypted under it have been completed. The monday token needs permission to create a private board, groups, columns and items. Deploy the Worker and static assets together to the intended HTTPS hostname. The existing five-minute cron handles queue delivery.

## Invite and assign a link

The following operations use JSON POST requests to `/api/crew/admin/` with the organiser token in the Authorization Bearer header. Keep the token on the operator’s machine or integration server. Example payloads use fictional data.

| Operation | Example JSON body | Result |
| --- | --- | --- |
| `invite` | `{"email":"rep@example.com"}` | Returns a single-use invite code tied to this address. Give the promoter the code and portal URL privately. |
| `sales` | `{"email":"rep@example.com","event":"night-shift-01","name":"Night Shift","url":"https://fixr.co/replace-with-issued-link","sold":0,"settled":0,"revision":1}` | Assigns the actual FIXR tracking link. Use a different link for every promoter and event. |
| `bank` | `{"id":"payout-reference-from-monday"}` | Returns the account holder, sort code and account number for a pending transfer. |
| `paid` | `{"id":"payout-reference-from-monday"}` | Confirms a completed transfer, clears the stored bank details and queues the board update. |

## Reconcile ticket sales

The hosted FIXR report runs from 08:00 UTC daily. A skipped run is picked up by the next five-minute trigger. Failed attempts retry after five minutes and then one hour. Check Backstage → Bonus requests for reports and pending mail. If the session is expired, renew it using setup-fixr-browser.mjs. Manual fallback is an all-time Night Shift rep CSV. Compare the total, check refunds and exclude complimentary tickets.

FIXR handles the £1 commission. Sales determine the lifetime tier and amount a promoter can request. The team must verify paid, settled counts on each promoter profile before payment. At 10, 25, 50 and 100 tickets, incremental bonuses are £3, £7, £10 and £20. A request reserves the full available bonus. Cancel an unpaid request if a correction invalidates it. Never reissue a payment without checking the bank reference.

Deploy the independent missed-run monitor using wrangler deploy --config wrangler-watchdog.jsonc. It checks the sync, email and payout board queues at 08:30, 10:30, 14:30, 18:30 and 22:30 UTC.

## Make a manual payment

The private staff board receives the status and amount. The team inbox receives the amount and an encrypted attachment. Access bank details only in Backstage → Bonus requests. One designated payer checks bank history, pays and marks the request paid after confirmation. This clears the bank data and adds one expense to Finances. Use the request ID to reconcile a dropped connection.

## Verify locally

Run `node --test party-page/*.test.mjs` using Node 24. For a full local preview with a throwaway database, run `node party-page/preview.mjs`. It prints the address and the preview admin password. It uses the real Worker code and never connects to Cloudflare. (`serve.py` previews the public pages and forms only.) Apply the D1 schema with `--local` and use `wrangler dev --local` for a local portal. Use test secrets in the ignored local development environment for account and payout testing.

## Promoter help

The help form accepts account-access, sales, payout and reward questions before or after sign-in. Requests are saved in D1. The organiser can read the latest 100 with a JSON POST to `/api/crew/admin/help` using the existing organiser bearer token. Use the reply email to follow up and arrange merchandise or guest-list entry manually.

Apply `party-page/crew-access-history.sql` and `party-page/crew-invite-delivery.sql` after the base schema in each environment. Gmail acceptance records the provider message ID. A failed send leaves the previous invitation usable. For an unconfirmed send, check the team’s Sent mail before issuing another link. The secure admin roster combines registered accounts and outstanding invitations. Historical invitations replaced before tracking began have no recoverable timestamp or count. For a pending account, choose **Prepare replacement invite**, then email or copy the new invitation. Registration requires the invited email and the most recently issued link.

## Backstage operations workspace

Before deploying the updated admin and promoter dashboard, apply `party-page/crew-operations.sql` to the same D1 database as the crew tables. Verify the target database first; the configured database name includes `test`. Deploy the Worker and static assets together. The new admin sections use the existing access password and session.

The automatic lifetime sales thresholds are 10, 25, 50 and 100 tickets. The fan page shows website newsletter entries and promoter-attributed ticket counts only; FIXR buyer data and total event sales are not connected. DJ contacts are read from the configured monday.com DJ board; scheduled sets are stored in D1. Event assets use HTTPS links to already-hosted files, or pasted messages. Venue images likewise use hosted HTTPS URLs. No file-upload service is configured.

## Finances

The finance page is at `/crew/finance`, behind the same admin password as invitations (`CREW_ACCESS_PASSWORD`). Anyone with that password can see and change the finances. Apply the tables **before** deploying the code that uses them:

```sh
npx wrangler d1 execute DB --remote --file party-page/finance.sql
npx wrangler deploy
```

The migration only adds three tables (`finance_entries`, `finance_subscriptions`, `finance_manual`) and four starter subscriptions with no price. It doesn't touch existing tables, and running it again is safe. The starter rows come back only if the subscription list is empty.

How the figures work:

- Money is stored as whole pence. All sums are done in `buildBooks()` in `finance.mjs`.
- Years run 1 Sep to 31 Aug, Europe/London. Anything dated before 1 Sep 2026 counts in Year 1. The page covers dates up to 31 Aug 2029.
- Subscriptions count on each payment date up to today, when active or cancelled. A payment due on the 31st falls on the last day of shorter months. If a price changes, end the old subscription and add a new one, otherwise past payments are recalculated at the new price.
- Forecasts are added on top of logged amounts in the P&L only. Clear a forecast once the real figures are in, or both will count.
- Log ticket sales at full price, then log discounts and free entry on their own line.
- Promoter commission goes under Marketing & ads. It isn't copied across from promoter payouts.
