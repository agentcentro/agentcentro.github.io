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
Use the ID and PIN at /account on any device. Pending applicants can chat
immediately. Rejected and banned IDs lose read and write access, including
existing sessions. Five wrong PIN attempts lock that ID for 15 minutes,
with longer delays after further failures.

Only the original browser has the encrypted application draft for email
retries. Approved members with older password-based receipts can open
Door in their original browser. The Node server can exchange a previously
paired private key for a PIN. Otherwise, add the temporary code shown in
Door to the matching Roblox profile's About section, then return to Door.
The server checks the public profile via users.roblox.com and issues a PIN
once. Remove the temporary code afterwards. Never put the PIN on Roblox.
Keep the same server process running during the ten-minute verification.

## Door text chat

Open `/door` on any signed-in device. Door uses the existing
Prestige sign-in. Pending names carry a "(pending)" label. Each channel
shows its latest 100 messages and refreshes every four seconds while visible.
Older messages remain in the database until the operator removes them.

### Supabase with GitHub Pages

1. Apply `supabase/migrations/202612260001_door.sql` in the project's SQL editor.
2. Deploy the `door` Edge Function from this repo with
   `supabase functions deploy door --project-ref PROJECT_REF --no-verify-jwt`.
   Door checks its own session tokens. Only the function can call the SQL RPC.
   Set a stable random DOOR_SECRET in the function secrets before launch.
   Without it, rotating the service role key will invalidate PINs and drafts.
3. Set `doorApi` in accounts.js to `https://PROJECT_REF.supabase.co/functions/v1/door`
   and publish the site. Never put server keys in the website.

The function refreshes the GitHub roster and moderation files on demand
with a ten-second cache. GitHub propagation may add delay. Decisions are
per application ID and persist once observed. Applicants have unverified
usernames, so a new application under another ID is a separate account.
Run the PostgreSQL integration test with `@electric-sql/pglite` installed
using `node --test .github/door-postgres.test.cjs`.

### Run locally

From the repository root with Node 24+ in PowerShell, run

```powershell
$env:DOOR_DB = Join-Path $HOME 'prestige-door.sqlite'
node door-server.cjs
```

Visit http://127.0.0.1:8787/door. Localhost and the live domain have
separate receipts. Use the local Join flow with a test roster for local testing.
Run `node --test .github/door.test.cjs .github/accounts.test.cjs` to test
without creating real accounts.

### Alternative Node hosting at prestigeclan.com/door

GitHub Pages serves the HTML but cannot run the API. Run the Node service
on a persistent host with a private writable DOOR_DB path outside the site.
Route HTTPS requests for `/api/door/*` on prestigeclan.com through a reverse
proxy to `http://127.0.0.1:8787`, preserving the path and X-Door-Session and
X-Prestige-ID headers. Keep the other routes on Pages. Disable API caching
and avoid logging credentials. Update members.txt, decisions.txt and
unauthID.html on that host with every roster change. The service reads
these files on each authenticated request.

Set DOOR_SECRET to a persistent random secret (32 bytes or more, encoded
as hex) in the server environment and keep it separate from database backups.
For local use the service generates a private .secret file beside the database
when DOOR_SECRET is unset. Keep the same secret across restarts and CLI calls.
Losing it invalidates PINs and prevents reopening encrypted drafts.

### Issue or reset a PIN for an approved member

Verify the member privately. Run this on the server with the same DOOR_DB
and secret, replacing the example ID.

```powershell
node door-server.cjs issue XXXX-XXXX-XXXX-XXXX
```

Deliver the new PIN privately to the verified member. This revokes their
previous PIN and all existing device sessions. Never commit the database,
private secret or PINs.
