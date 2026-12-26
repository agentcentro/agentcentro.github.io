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

## Local sign-in

Serve the site over HTTPS or localhost. Sign-in unlocks a receipt on the same
browser and origin. It grants no server privileges. Clearing site data or
switching browsers bypasses the lock and removes access to the local receipt.
Existing roster entries without receipts cannot sign in. Approval is checked
against members.txt when opening Join or signing in. Unconfirmed email
delivery can be retried from the unlocked receipt with the same ID.

Sign-in persists across visits using a non-exportable receipt key in IndexedDB.
Anyone using that browser profile can reopen the receipt until sign-out.
Sign-out deletes the remembered key and keeps the encrypted receipt.

Run the receipt tests with Node 22 or newer using node --test .github/accounts.test.cjs.

## Door text chat

Open `/door` on the same origin where you applied. Door uses the existing
Prestige sign-in. Only approved usernames appear in Accounts. Each channel
shows its latest 100 messages and refreshes every four seconds while visible.
SQLite keeps older messages until the operator removes them.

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

### Host at prestigeclan.com/door

GitHub Pages serves the HTML but cannot run the API. Run the Node service
on a persistent host with a private writable DOOR_DB path outside the site.
Route HTTPS requests for `/api/door/*` on prestigeclan.com through a reverse
proxy to `http://127.0.0.1:8787`, preserving the path and Authorization and
X-Prestige-ID headers. Keep the other routes on Pages. Disable API caching
and avoid logging credentials. Update members.txt, decisions.txt and
unauthID.html on that host with every roster change. The service reads
these files on each authenticated request.

### Give a member access

The existing sign-in is browser-only and public IDs cannot authenticate
API users. After verifying the member privately, run the following on the
server with the same DOOR_DB value, replacing the example ID.

```powershell
node door-server.cjs issue XXXX-XXXX-XXXX-XXXX
```

Send the resulting private key only to that member through a trusted private
channel. The member enters it once after sign-in. Door encrypts the key
with the local receipt key. Anyone with the private key and public ID can
use the API directly. Run the command again to invalidate the old key.
Never commit the database or keys.
