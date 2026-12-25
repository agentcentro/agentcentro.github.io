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
