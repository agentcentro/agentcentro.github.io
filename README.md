# agentcentro.github.io

## Door notifications

After sign-in, choose **Turn on** and allow site notifications. The bell beside
Account settings toggles alerts for this account in the current browser. A red
slashed bell means muted. On mobile, open the channels drawer to find it.

Door alerts on new messages from other people in the open channel, at most
once every 20 seconds. The browser may require a tap before playing audio.
System banners omit message contents. Alerts depend on an open, running Door
tab and may pause when a device suspends it. No push subscription is stored.
On iOS or iPadOS, add Door to the Home Screen and open it there for notification
support. Sound-only mode is available when system notifications are blocked.

## Special chat roles

Apply `supabase/migrations/202612280013_special_roles.sql` after the single-session
migration, redeploy the accounts function, then publish the site. The migration
assigns the existing account ending in 9T4N the white **♥ Mother** tag.

As Owner, open **Account → Manage clan → Special role** under a player.
Choose a saved role or **Create a new role…**. Enter a unique lowercase key,
the visible label and an icon, then choose **Create and assign**. To restore
the usual badge, save **No special role**. Tags never change room permissions.

## Approve a Prestige signup

After the site and workflow are on main, sign in to GitHub as agentcentro.
Review the emailed application and verify the applicant owns the Roblox
account separately. The form only checks that the username exists.

1. Copy the single `ID | Username` line from the top of the email.
2. Open [Approve clan signup](https://github.com/agentcentro/agentcentro.github.io/actions/workflows/approve.yml).
3. Choose **Run workflow** on **main**, paste the line and run it.
4. Check the run succeeded. Refresh Clan IDs after GitHub's cache updates.

## Remove or ban a player

Sign in as `3EPE-A88B-HUHY-2JP2` and open **Account → Manage clan**.
Check the full ID and status before confirming, especially when a player has
more than one application. Supabase verifies the owner's session for every
request. Both actions remove the selected ID from the website roster and
block it from Door across devices.

- **Remove** lets the player reapply with a new ID.
- **Ban** also blocks future registrations under the same Roblox username,
  ignoring capitalization. It leaves other existing IDs alone. A different
  username can still register because Prestige does not verify Roblox ownership.

The website checks Supabase on each roster load. The next successful approval
syncs these removals to `members.txt`. If decisions are unavailable, approval
stops until the service is available. These controls require the Supabase API.
The buttons on Door messages apply to chat only.

## Reject a pending application through GitHub Actions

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
To add a browser, enter the Roblox username on Account and choose Verify.
If more than one record matches, enter the Prestige ID too. Keep a signed-in
Prestige page open. Compare the six digits on both screens and choose Yes
only for the request you recognize. The first answer wins. Requests expire
after five minutes and can only be redeemed by the requesting browser once.

No blocks requests from that browser for that account for 72 hours. This
identifier lives in browser storage. Clearing site data or using another
browser creates a different identifier. Open pages check for alerts every
ten seconds. Background browsers may suspend checks. PIN recovery works
when no session is active. Sign-out only ends the current session.

For an existing project with the single-session and role migrations already
applied, run only 202612290001_login_approval.sql and redeploy accounts.
Do not replay 202612280012_single_session.sql on a live database.

### Connecting older accounts

Every new signup creates a Supabase account and stores a session shared by
Account and Door on the same origin. The Account page verifies the session
using `POST /session` and shows Enter Door when connected. Apply
`supabase/migrations/202612270002_session.sql` before deploying that route.

For a verified older member, a private one-time link opens /account,
signs in automatically and replaces the old PIN. Save the new PIN with
the Prestige ID for later use. The same browser keeps its original draft
key. New signups already get their PIN on Join and do not need links.

Apply `supabase/migrations/202612270003_invites.sql` before deploying
the redeem route. Only a trusted administrator can issue links. A link
contains a random 32-byte base64url code in the URL fragment. The server
stores only its HMAC (ACCOUNT_SECRET, "invite:" followed by the code),
the verified account ID and expiry. Redemption consumes the invite and
creates the session atomically. Treat unused links like credentials.
Never commit them or send the full set of links to a player.

Only approved names and IDs were recorded centrally before Supabase.
An older, still pending receipt needs owner verification against the original
application before an account can be issued. A browser receipt alone cannot
claim an ID.

### Supabase with GitHub Pages

Apply supabase/migrations/202612260001_accounts.sql, set a stable private
ACCOUNT_SECRET, and deploy the accounts function with JWT verification
disabled for the custom PIN endpoints. Set accountApi in accounts.js to
https://PROJECT_REF.supabase.co/functions/v1/accounts before publishing.
Keep all private keys on the server.

Keep ACCOUNT_SECRET stable across deployments.

For clan controls, apply `202612280001_clan.sql` after the password migration.
Deploy the accounts function before publishing the site and approval workflow.
The public `POST /decisions` route returns only ID and decision. The owner
list and changes use `POST /clan` with the signed-in session. Keep the
Supabase URL in `.github/approve.cjs` in sync with `accounts.js`.

### Door chat

Open `/door` from Join Clan or Account. Old `/join#door` links redirect
to the full page. New applicants sign in automatically. Anonymous visitors cannot enter.

- **@general** includes the original chat. Waiting, Guest and Approved players can use it.
  Waiting players can send text and react. Images, GIFs and links require Guest
  or Approved status.
- **@Meeting-corridor** is restricted to approved members. Supabase checks
  the signed-in ID and username against the server's roster on every request.
  The `hanah` role blocks private text even with roster approval. Only Hanahx
  has a voice exception for this role. She joins from General when voice is enabled.
  Apply `202612290007_door_permissions.sql` after the voice switch migrations.
  Then apply `202612290008_hanah_voice.sql`.

After the clan migration, apply `202612280002_door_topics.sql` followed by
`202612280003_door_profiles.sql`. Deploy the accounts function before
publishing the new page. Door requests use `topic` values
`general` and `meeting-corridor`. Older clients that omit the topic receive
general only. Unsent drafts stay in memory separately for each topic.

Select your name at the bottom of the channel list to edit your picture,
display name and bio. Profile saves have a ten-second cooldown. The browser
crops pictures to a square JPEG, using a still frame for animated uploads.
Door profiles do not change the Roblox username or clan permissions.

Door searches GIPHY directly from the browser with a G rating. The browser
API key in door.html is visible to visitors. Selecting a GIF previews it
in the draft. Sending stores the GIPHY share link alongside any caption.
GIFs and YouTube thumbnails load from their providers. Other link cards show
the domain and path without requesting the linked page.

### Door image attachments

Use the plus button or paste a picture in the message box. The browser converts
PNG, WebP and JPEG files up to 10 MB to one still JPEG, at most 1024 pixels
on its longest side and 144 KiB. Door validates the file format and size and
checks room access before saving. Uploads have no automated content review
or daily review quota. Use the owner menu for manual moderation.

Photos are stored with messages in the private database.
The same room and block checks apply when fetching them. Photos remain
stored with their messages even after they leave the 60-message view.

After retiring the guest endpoint, apply
`supabase/migrations/202612270004_retire_guests.sql` to block the IDs
previously issued by that endpoint, including existing sessions and PINs.

Apply `supabase/migrations/202612270001_door.sql` after the accounts migration
in the same Supabase project. Redeploy with `supabase functions deploy accounts`
from the linked project, keeping the existing ACCOUNT_SECRET. If your site
proxies /api/accounts, forward POST and OPTIONS for /api/accounts/door to
/functions/v1/accounts/door with X-Account-Session intact. The local SQLite
server only serves the chat assets. Door needs the Supabase backend.

The moderator needs a real Prestige PIN account with ID
`3EPE-A88B-HUHY-2JP2`. A roster entry or browser-only receipt cannot sign in
to Door. The function reads members.txt, decisions.txt and unauthID.html
from main and caches them for 30 seconds. Waiting, Guest and Approved players
can chat in general. Search covers the latest 60 visible posts in the
selected topic. Door refreshes every 3.5 seconds while visible. Older
posts remain stored in Supabase.

Apply `supabase/migrations/202612280004_door_repeat_limit.sql` after the
profile migration. Ordinary messages have no fixed delay. Three copies of
the same text within ten seconds trigger a ten-second pause after the third
post. This applies per account across both rooms, ignoring case and extra
whitespace. Other people can still post.

The server assigns the red Owner and blue Co-owner sword badges by Prestige ID.
The Co-owner badge is cosmetic. Only the owner has moderation controls.
Every signed-in player can delete their own posts. Only the owner can
delete someone else's. In **•••**, Delete message removes the post and its attached
photo. Remove image keeps the caption. Mute prevents posting in both rooms
until the owner selects Unmute on a post or in Participants. Muted players
retain their existing reading permissions.

Use the smiley beside a message to search reactions or browse categories.
Click a reaction to add it, or click your highlighted reaction to remove it.
Door stores counts per message and keeps frequently used emoji in this
browser. Each message supports up to 20 distinct emoji. Muted players can
remove existing reactions but cannot add new ones. Apply
`supabase/migrations/202612280009_door_reactions.sql` after the co-owner
badge migration and deploy the updated accounts function.

Door shows a green dot for participants active on any visible
Prestige page. Signed-in pages check in about every 20 seconds until five
minutes of inactivity. A gray ring means offline or unknown. The dot goes
gray 45 seconds after the last check-in from any tab. Apply
`supabase/migrations/202612280010_door_presence.sql` after reactions and
deploy the accounts function before publishing the pages.

## Persistent participants and Meeting voice

Apply `202612290002_door_participants_voice.sql` after login approval,
redeploy the accounts function, then publish Door. General includes all
eligible accounts, even offline players and people who have never posted.
Meeting-corridor includes only approved accounts. Hanah stays in General.
Blocked accounts are excluded. Only the online indicator depends on presence.

Open Meeting-corridor and click **Join voice**. Allow microphone access and
choose **Unmute** to speak. Leaving the room, signing out, or losing access
ends voice. Door mutes also prevent joining. The server checks access on each
signaling request. The browser sends audio directly to the other callers.
Peers may see each other's IP addresses. WebRTC uses Google STUN for address
discovery. Some networks require TURN, which is not configured.

Apply `supabase/migrations/202612280011_guest_role.sql` after presence and
redeploy accounts. Only the Owner can choose **Make Guest** from a post's
menu or **Account → Manage clan**. Guest takes precedence over roster
approval and limits the signed-in player to @general. **Restore status**
uses the current roster. Neither action edits the application or lifts a block.

The owner's **•••** menu also contains Reject and Ban. Both block
that ID across sessions and hide its posts in both topics. A ban cannot
be downgraded by rejecting the same account.
Neither action changes the clan application. Blocks apply to IDs and cannot
prevent someone from registering another applicant account.
Only a database administrator can remove a block in prestige_account.door_blocks.

Run `node --test .github/door.test.cjs .github/door-ui.test.cjs` with
`@electric-sql/pglite` and `jsdom` installed for local checks.

### Local account service

With Node 24+, set ACCOUNT_DB to a private SQLite path outside this repo
and run `node account-server.cjs`. Open http://127.0.0.1:8787/join.
Run `node --test .github/accounts.test.cjs .github/pin.test.cjs` for local tests.
The optional pin-postgres.test.cjs suite requires @electric-sql/pglite.
