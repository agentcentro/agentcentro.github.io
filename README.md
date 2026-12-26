# agentcentro.github.io

## Approve a Prestige signup

After the site and workflow are on main, sign in to GitHub as agentcentro.
Review the emailed application and verify the applicant owns the Roblox
account separately. The form only checks that the username exists.

1. Copy the single `ID | Username` line from the top of the email.
2. Open [Approve clan signup](https://github.com/agentcentro/agentcentro.github.io/actions/workflows/approve.yml).
3. Choose **Run workflow** on **main**, paste the line and run it.
4. Check the run succeeded. Refresh Clan IDs after GitHub's cache updates.

## Reject an application

In GitHub Actions, choose **reject pending application** to allow another
signup, or **reject+ban application** to block signup in the original browser
and list the ID on Unauthorized IDs. Run on main as agentcentro. Paste the ID
alone or the entire `ID | Username` line from the email. Check the ID
carefully because pending receipts exist only in the applicant's browser.
The workflow cannot verify whether an ID was actually submitted.

The public decisions.txt file stores IDs and decisions only. The account
page checks for updates on refresh. A ban is tied to that ID and the local
signup lock. Another browser or clearing site storage bypasses the lock.
Only approved IDs and usernames go into public members.txt. GitHub Actions must be enabled
and allowed to push to main. If two applications share a username or ID,
the workflow refuses the duplicate.

## Prestige sign-in

Deploy the API below before publishing the Join page. GitHub Pages alone
cannot register accounts or verify PINs. Join creates an account, signs the
applicant in for 30 days, and shows a private four-character PIN once.
Use the ID and PIN at /account on any device. The original browser keeps
the encrypted application draft. Existing password-based receipts still
work locally.

### Supabase with GitHub Pages

Apply supabase/migrations/202612260001_accounts.sql, set a stable private
ACCOUNT_SECRET, and deploy the accounts function with JWT verification
disabled for the custom PIN endpoints. Set accountApi in accounts.js to
https://PROJECT_REF.supabase.co/functions/v1/accounts before publishing.
Keep all private keys on the server.

### Local account service

With Node 24+, set ACCOUNT_DB to a private SQLite path outside this repo
and run `node account-server.cjs`. Open http://127.0.0.1:8787/join.
Run `node --test .github/accounts.test.cjs .github/pin.test.cjs` for local tests.
The optional pin-postgres.test.cjs suite requires @electric-sql/pglite.
