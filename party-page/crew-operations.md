# Promoter club

The Cloudflare Worker serves the portal at `/crew/`. The public applications page remains at `/promoters.html`.

## Before inviting promoters

Apply `party-page/crew.sql` to the Worker’s D1 binding `DB` in the intended environment. The checked-in database name includes “test”. Confirm the production database before applying the schema or enabling a real event.

```sh
wrangler d1 execute DB --remote --file party-page/crew.sql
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

Create a Tracking Link in the FIXR organiser dashboard for each promoter and event. Give it a stable reference. FIXR provides a CSV breakdown by channel. Count eligible paid tickets, exclude complimentary tickets and reconcile refunds. Configure this campaign to pay through Knock Knock only so promoters receive each commission once. [FIXR tracking links](https://organiser-help.fixr.co/en/articles/12183092-how-do-i-create-a-tracking-link)

Send the `sales` operation again with the **current totals**. Use a strictly increasing revision per promoter and event, including corrections. Replays and older revisions leave the accepted snapshot in place. `sold` drives the progress display. `settled` is the count approved for payout after refund and settlement checks. It must be no greater than `sold`. The importer accepts organiser-verified snapshots today. An automated FIXR feed needs account access and a confirmed attribution and refund mapping.

Bonuses accumulate across the promoter’s account at 10 (+£3), 25 (+£7), 50 (+£10) and 100 (+£20). The base rate stays £1 per paid ticket above 100. Cash-outs reserve the whole available balance across events in one database operation. A downward correction after a request reduces future availability. Reconcile corrections affecting an outstanding transfer before sending money.

## Make a manual payment

The first cash-out queues creation of the private monday board **KNOCK KNOCK · Promoter payouts**. Give finance staff access to that board. One designated payer checks the pending request against the bank’s transfer history using its payout reference, retrieves its bank details with the organiser operation, then makes the transfer manually. Only after bank confirmation, submit `paid` using the same reference. The portal reflects the change immediately and the next successful queue run moves the monday item into **Paid**. If the network drops after sending a transfer, verify the bank reference before retrying.

## Verify locally

Run `node --test party-page/*.test.mjs` using Node 24. For a full local preview with a throwaway database, run `node party-page/preview.mjs`. It prints the address and the preview admin password. It uses the real Worker code and never connects to Cloudflare. (`serve.py` previews the public pages and forms only.) Apply the D1 schema with `--local` and use `wrangler dev --local` for a local portal. Use test secrets in the ignored local development environment for account and payout testing.

## Promoter help

The help form accepts account-access, sales, payout and reward questions before or after sign-in. Requests are saved in D1. The organiser can read the latest 100 with a JSON POST to `/api/crew/admin/help` using the existing organiser bearer token. Use the reply email to follow up and arrange merchandise or guest-list entry manually.

Apply `party-page/crew-access-history.sql` and `party-page/crew-invite-delivery.sql` after the base schema in each environment. Gmail acceptance records the provider message ID. A failed send leaves the previous invitation usable. For an unconfirmed send, check the team’s Sent mail before issuing another link. The secure admin roster combines registered accounts and outstanding invitations. Historical invitations replaced before tracking began have no recoverable timestamp or count. For a pending account, choose **Prepare replacement invite**, then email or copy the new invitation. Registration requires the invited email and the most recently issued link.

## Backstage operations workspace

Before deploying the updated admin and promoter dashboard, apply `party-page/crew-operations.sql` to the same D1 database as the crew tables. Verify the target database first; the configured database name includes `test`. Deploy the Worker and static assets together. The new admin sections use the existing access password and session.

The default lifetime-sales tier thresholds are 10, 25 and 50 tickets. These are initial settings, not agreed scheme rules: change them under Promoters, or set an individual manual override. Ticket counts continue to come from the existing organiser-verified FIXR sales snapshots. The fan page shows website newsletter entries and promoter-attributed ticket counts only; FIXR buyer data and total event sales are not connected. DJ contacts are read from the configured monday.com DJ board; scheduled sets are stored in D1. Event assets use HTTPS links to already-hosted files, or pasted messages. Venue images likewise use hosted HTTPS URLs. No file-upload service is configured.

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
