# Insta Cleaning OS

Local-first website and operations app built with Node.js, Express, SQLite and plain HTML/CSS/JavaScript.

## Run locally

Requirements: Node.js 20 or newer and npm.

```sh
npm install
npm run setup
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The first setup creates a private `.env` containing a random administrator password and signing secret. Use that initial password at `/admin.html`; if the administrator password is later changed in the portal, use the new password stored in the database. Keep `.env`, `insta.db` and uploaded files private; they are excluded from Git.

`npm run dev` starts Node's watch mode. `npm run check` performs syntax checks.

The app binds to `127.0.0.1` by default. To expose it on a trusted network, set `HOST=0.0.0.0` in `.env`; do not expose this development deployment directly to the public internet.

Administrators sign in at `/admin.html` and can change the administrator password from Staff & Commissions. That password is stored as a salted password hash in the local database; the `.env` value is used to bootstrap a fresh database. Changing it invalidates existing administrator sessions. Administrators can create staff accounts, assign and disable logins, and reset staff passwords. Share each generated temporary password privately; it is displayed only once. Staff sign in separately at `/staff.html` and can see/update only jobs assigned to their account.

## Existing data

The SQLite database is stored as `insta.db` in the project directory unless `INSTA_DB_PATH` is set. Schema initialization uses non-destructive `CREATE TABLE IF NOT EXISTS` statements. Keep independent backups before operating on business data.

## External services

M-Pesa Daraja, WhatsApp Business Platform and hosted AI features require valid provider credentials and callback configuration. They must not be treated as active based on local UI messages. Keep provider secrets in local environment configuration, never in browser code.

## Current scope

The project includes the existing service catalog, cleaning and car-wash booking/tracking, kitchen and water order surfaces, separate administrator and staff portals, reviews/stories, and the Absurdity Lab campaign experience. Customer accounts, specialized laundry/carpet workflows, inventory, supplier procurement, full accounting, and verified external integrations still require implementation and should not be considered production-ready. The carpet collection-to-delivery turnaround shown on the homepage is a business promise; confirm service availability and fulfillment capacity before advertising it as a guaranteed service level.
