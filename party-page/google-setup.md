# Google account setup

Use the Google account knockknockox@gmail.com. Enable the Gmail API and Google Calendar API in the OAuth client's Google Cloud project. For a web OAuth client, add the authorised redirect URI https://developers.google.com/oauthplayground. Add the team address as a test user while the app is in Testing.

In Google's [OAuth Playground](https://developers.google.com/oauthplayground/), open the gear, enable **Use your own OAuth credentials**, enter your client ID and newly rotated client secret, and select offline access with consent. Request these three scopes together:

```
https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy
```

Authorise as the team account. Exchange the code for tokens. In the knockknock Worker settings, add three encrypted secrets named GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN. Use the refresh token from the exchange. Stage all three together on the same Worker version after validating the token refresh. Keep these values out of Git and chat. Do not replace live secrets with placeholders or deploy an unverified version.

External OAuth apps in Testing generally receive seven-day refresh tokens for these scopes. For ongoing unattended operation, configure the appropriate production consent status and complete any Google requirements for your app. Reauthorise and replace the refresh token afterwards.

The five-minute trigger processes all saved entries in ID order, including existing entries, with up to five website submissions and five promoter support requests per run. It emails the team for newsletter registrations, surveys, promoter and DJ applications, venue enquiries and support requests. Venue requests attempt a private 30-minute hold on the team's calendar in UK time. Conflicts or expired times are flagged in the team email for follow-up. No invitation is sent to the requester. The Monday 09:00 UTC trigger sends a JSON export of all entries saved in the site's Cloudflare D1 database. Local Python preview submissions remain in local SQLite.

Failed sends retry. A Calendar failure is reported in the venue email. The private organiser endpoint `POST /api/crew/access/notification-status` returns aggregate delivery counts. Check the first delivery in Gmail and Calendar after activation. Check Worker invocation errors if a delivery is missing. Google authentication failures leave entries queued. Mail delivery is at least once if a run stops between sending and marking the entry delivered.
