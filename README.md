# Prayer Match - Secret Prayer Partners

This repository contains a Node.js + Express app to run a "Secret Prayer Partners" pairing system.
Participants register, verify their email, optionally submit a prayer request, and are matched
in a circular fashion so each person prays for someone else. Matches are anonymous (the recipient
does not see who is praying for them).

## Features
- Email verification before inclusion
- Optional prayer requests shared only with the assigned prayer partner
- Circular one-to-one pairings
- Admin endpoints to run matching and list participants
- Quarterly reassignment supported via external scheduler (cron-job.org or GitHub Actions)

## Files
- `app.js` - main Express server
- `package.json` - dependencies
- `.env.example` - environment variables example
- `README.md` - this file

## Setup (local)
1. Copy `.env.example` to `.env` and fill values.
2. `npm install`
3. `node app.js`
4. Use Postman / curl to interact with endpoints.

## Endpoints (overview)
- `POST /register` - register with `{ email, name, prayer_request }`
- `GET /verify` - verification link params: `token`, `email`, `secret`
- `POST /update-request` - update prayer request with `{ email, prayer_request }`
- `GET /unsubscribe?email=...` - unsubscribe
- `POST /admin/run-matching?key=ADMIN_KEY` - perform matching & send emails
- `GET /admin/participants?key=ADMIN_KEY` - list participants

## Deploying to Render
See Render instructions in the project README or use Render's docs. Make sure to set environment variables
(DATABASE_URL, SMTP credentials, HOST_URL, VERIFICATION_SECRET, ADMIN_KEY, NODE_ENV=production).

## Notes
- Use a transactional email provider (SendGrid, Mailgun, Amazon SES) for production.
- Protect ADMIN_KEY: treat it as a secret.
- Configure SPF/DKIM for better deliverability.

