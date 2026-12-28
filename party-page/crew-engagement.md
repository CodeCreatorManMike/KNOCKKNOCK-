# Promoter missions and Sales 01

## Release checklist

Use a clean checkout based on the promoter release. The existing D1 binding is named DB and the checked-in database name contains “test”. Confirm the target environment, database ID, active release, backup and recovery point before any remote operation. The migration requires the existing crew, operations, rewards and FIXR schemas. It adds tables, views and triggers and backfills eligible account and sales awards. It does not replace sales, finance, account or password records.

Local verification

```sh
npm ci
node --test party-page/*.test.mjs
npx wrangler deploy --dry-run --outdir /tmp/kk-missions-build
```

For a local preview use Node 24 and run `node party-page/preview.mjs`. Use the local Backstage password printed by the preview and create an invitation link for a test account. Assign the test account an event and a personal FIXR URL. Use test data only.

After explicit release approval, run the migration first against the verified target. Verify the new tables, existing registration and a repeated FIXR report before deploying the Worker and assets together. For the configured production target the commands are

```sh
npx wrangler d1 execute DB --remote --file party-page/crew-engagement.sql
npx wrangler deploy --keep-vars
```

Check Mission Control, a promoter account, an assigned event, the quiz and the ledger. Verify the scheduled job and the mail provider using a consenting test inbox. For a rollback, restore the preceding Worker version and keep the additive tables and triggers so engagement records remain intact.

## Operating notes

- POST /api/crew/missions uses the promoter session. It reads progress, accepts self-reports and evidence, stores reminder preferences and validates quiz answers. POST /api/crew/access/missions requires the existing Backstage session. It manages missions, approvals, awards, reversals, settings, templates, playbooks and reports. Admin audit IDs identify a session, since the existing admin login uses a shared password.
- Only assigned events from crew_links are available. A FIXR organiser reference is not a personal sharing URL. Assign personal links through Backstage. The QR image is generated locally by the Worker. The existing FIXR feed currently imports Night Shift. Further events need their own verified rep feed in crew_fixr_reps for automatic sales awards.
- Account registration counts as profile setup. Rep activation requires evidence. Sales milestones use raw FIXR counts, not spreadsheet corrections. The first sale is enabled. Create further milestones with a minimum verified sales count. The quiz is a single account-level award for version 1. The default is 50 XP. XP is independent of monetary rewards.
- Mission periods start at midnight in London. Weeks start Monday. The first occurrence of a repeated autumn time is used and nonexistent spring times are rejected. Expired items remain in the library with history. Archive or unpublish with a reason. Duplicate a mission to change its verification or scope. Countdown templates need explicit publication. Only use the supplied designs for Night Shift.
- Evidence images are stored privately in D1. Browser uploads are resized to JPEG. The API accepts PNG and JPEG up to 500 KB. Provide an evidence URL if needed. Admins review submissions in Mission Control. Set an evidence retention policy before production. There is no automated deletion.
- Leaderboards default to off. They show the top 50 using application names or anonymous labels. Reminders default to off. Daily and Monday weekly digests run at 10:00 London time using the configured promoter sender. No automatic WhatsApp sends. A failed or unconfirmed delivery can be checked in the scheduled Worker logs.
- The global playbook supplies defaults. Saving an event playbook stores an event-specific copy. Check the date, venue, music, dress code and factual FAQ before publishing. Unconfirmed details stay marked for team confirmation. Use the admin preview to inspect the copy. Personal links only resolve for the authenticated promoter.
- The ledger is authoritative. Current status, rankings, achievement thresholds and activity summaries are derived from stored records. Concurrent writes use unique occurrence keys and revision checks. The admin report loads the current roster and historical engagement records into memory. Review performance before scaling to substantially larger rosters.
