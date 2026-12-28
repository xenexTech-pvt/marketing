# Setting up TikTok, LinkedIn, YouTube, X and Threads

Prachaar posts to each platform through that platform's own API, with an app registered by us. The code is built and tested against stand-ins; none of it has run against a real account yet. Until a platform's settings are on the server, its Connect button says so and its accounts are posted to by hand.

Read in each platform's documentation on 2026-12-27. Rules and prices change: check the page before you act on a number.

Drafted answers for the LinkedIn and TikTok forms, and the icons, are in [platform-apps/](platform-apps/application-answers.md). X is on hold (2026-12-27): its settings stay unset and it is posted to by hand.

## What to expect

| Platform | First real post | What stands in the way | Cost |
|---|---|---|---|
| Threads | Same day | Nothing for our own brands: add each profile as a Threads Tester. Outside brands need Meta's review | Free |
| YouTube | Same day | An "unverified app" warning until Google verifies us (up to 100 people may connect before that) | Free, 100 uploads a day for all brands together |
| X | Same day | Prepaid credit | About USD 0.015 a post, 0.20 with a link |
| LinkedIn, a person's profile | Same day | Nothing | Free. The login ends every 60 days |
| LinkedIn, a company Page | 2 to 4 weeks, longer if refused | LinkedIn's approval of a second app | Free |
| TikTok | About a week | TikTok's approval of the company, then of the app | Free, 15 posts a day per account |

Do Threads, YouTube, X and the LinkedIn profile app first. Send the LinkedIn Page and TikTok applications the same day, since those wait on other people.

## Before any of them

- **One company everywhere.** Use the registered company: the same legal name (**Xenex Tech Education Pvt. Ltd.**, Traffic Chowk, Butwal-6, Rupandehi 32907, as on xenextech.com), `xenextech.com`, an email on that domain and the company's own LinkedIn Page. A mismatch is the usual reason for a refusal. Prachaar is the product's name, not the applicant.
- **Privacy policy:** `https://pr.xenextech.com/privacy`. **Data deletion:** `https://pr.xenextech.com/data-deletion`. **Website of the product:** `https://pr.xenextech.com`.
- **Terms of service:** we have no page for this yet. YouTube's audit and LinkedIn's second tier ask for one.
- **Icon:** the mascot's head on white, 1024 x 1024.
- **What we say Prachaar does** (true, and use it everywhere):

> Prachaar is a web application for marketing teams. A brand connects its own accounts, its team writes and uploads posts, a person at the brand approves each one, and Prachaar publishes it to that brand's own account at the time they chose. Nothing is published without a person's approval, and a brand can disconnect an account at any time.

Do not describe it as "automatic posting": LinkedIn's terms forbid automating posts, and X and TikTok watch for it.

**Redirect addresses**, to be typed exactly:

| Platform | Redirect address |
|---|---|
| TikTok | `https://pr.xenextech.com/api/publish/connect/tiktok/callback/` (with the slash at the end) |
| LinkedIn | `https://pr.xenextech.com/api/publish/connect/linkedin/callback` |
| YouTube | `https://pr.xenextech.com/api/publish/connect/youtube/callback` |
| X | `https://pr.xenextech.com/api/publish/connect/x/callback` |
| Threads | `https://pr.xenextech.com/api/publish/connect/threads/callback` |

**Putting the keys on the server.** Add them to `/opt/marketing/server/shared/.env.production`, never to the repo or a chat, and note each in `/opt/marketing/secrets.env`. Then reload the API with `pm2 startOrReload /opt/marketing/ecosystem.config.js --only marketing-api --update-env`. Each platform's settings are all or none: the API refuses to start on a partial set, so add a platform's lines together.

## Threads

1. In the Meta app: **Use cases → Add use cases → Access the Threads API**. A use case cannot be removed later. If it is not offered, make a new Meta app with only this one.
2. In its settings, add the redirect address. The form also wants a deauthorize and a deletion address: use the data deletion page for both.
3. Permissions: `threads_basic` and `threads_content_publish`.
4. **App roles → Add people → Threads Tester**, with each brand's Threads username. That profile then accepts at threads.com under Settings → Account → Website permissions → Invites.
5. Server: `THREADS_APP_ID` and `THREADS_APP_SECRET`. These are the **Threads** app id and secret, shown in the use case's settings, not the Meta app's.

The profile must be public: Meta closes the API to private profiles on 2027-03-22. Review for outside brands also needs business verification and a screen in Prachaar that lists the profile's own posts, which is not built.

## YouTube

1. In Google Cloud, make a project for production. Enable **YouTube Data API v3**.
2. Verify `xenextech.com` in Google Search Console with an account that owns the project.
3. **Google Auth Platform:** name Prachaar, the icon, support email, home page and privacy policy. Audience: External. **Publish it to production**; left in Testing, every login ends after 7 days.
4. **Data access:** add exactly `youtube.upload` and `youtube.readonly`.
5. Make a **Web application** client with the redirect address.
6. Server: `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`.

**The channel's owner must connect it.** Google gives a person invited in YouTube Studio no access through the API. On the warning page choose Advanced, then continue.

First test: post one video as **Unlisted**, then one as **Public**, and open the second while signed out. Google lifted its rule that kept such uploads private on 2026-11-02, but one of its help pages still describes it.

Then send the app for verification (about two weeks). Reasons to give:

> `youtube.upload`: Prachaar uploads a video that the user wrote, approved and scheduled to the user's own channel. No narrower scope permits uploading.

> `youtube.readonly`: Prachaar shows the name of the connected channel so the user can confirm it is the right one, and checks that a video it uploaded arrived. `youtube.upload` does not permit either read.

The video for Google: in English, unlisted on YouTube, showing the product's address, the whole consent page with both permissions, the browser's address bar with the client id, an upload from start to finish, and the video on YouTube. More than 100 uploads a day needs a separate audit; before it, copy the notice of section 9.1 of the YouTube API Services Terms word for word beside the Post button.

## X

1. Sign in at `console.x.com` with the **company's** X account: credit cannot be moved to another later.
2. New app, type **Web App**, OAuth 2.0 on, with the redirect address.
3. Buy credit, set a **spending limit**, and turn on auto-recharge well above zero. One balance pays for every brand: when it is empty, every brand's X posts stop and say so.
4. Server: `X_CLIENT_ID` and `X_CLIENT_SECRET`.

Use case, which X treats as binding:

> Prachaar is a web application that lets a company's marketing team write, approve and schedule posts for its own X account. Each company connects its own account through OAuth 2.0 with PKCE. A person approves every post, sees exactly what will be published, and can disconnect at any time. We use POST /2/tweets and media upload to publish, GET /2/users/me to show the connected account, and GET /2/users/:id/tweets to confirm that a post was published. We do not send automated replies, mentions, likes, follows or Direct Messages, and we do not sell X data or use it to train models.

**Before selling X posting to outside brands, ask X** through its Enterprise form. Its agreement forbids running the API as a managed service for others, and says pay-per-use is for limited end users. Our own brands fit that; clients may not. One X account can be connected to one brand only: a second sign-in ends the first.

## LinkedIn

**Profiles, now.** Make an app at `developer.linkedin.com`, tied to the company's Page. Add the products **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect**; neither is reviewed. Add the redirect address. Server: `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`.

**Company Pages, after approval.**

1. Make a **second** app with no other product on it. Its name must not contain "Linked" or "In".
2. A super admin of Xenextech's Page verifies it. The link to that Page is permanent, and does not limit which Pages it can post to.
3. Verify the business email, then request **Community Management API** and send the form within 21 days.
4. Use case: the platform one ("a self-service SaaS platform"), not direct advertiser. Tick **Page management** and **Profile management** only.
5. When it is approved, put its id and secret on the server and set `LINKEDIN_PAGES=true`. Profiles connected with the first app are then connected again.

The first tier posts publicly and allows about 100 posts a day in all. The second tier is due within 12 months and needs a video and a test login. If it is refused, appeal at `linkedin.com/help/linkedin/ask/dsapi` ("Vetting Appeal").

LinkedIn retires API versions yearly. Ours (`202611`, in `connectors/linkedin.ts`) ends on 2027-11-16.

## TikTok

We use the **Accounts API** of TikTok API for Business. TikTok's other one, the Content Posting API, refuses tools for accounts a team manages and keeps posts private until an audit.

1. At `business-api.tiktok.com`, with an email on `xenextech.com`, choose **Become a developer**, type Technology company. About 3 business days.
2. Fill in the **Accounts API access form** linked from its overview page: legal name, website, registration document, use case and a screen recording.
3. Create the app with the redirect address (with the slash), and ask for the **TikTok Accounts** permission. 2 to 3 business days.
4. Verify `pr.xenextech.com` as a URL property: TikTok fetches the photos and videos from there. It is done through their API and one DNS record; ask for help with this step.
5. Server: `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET`, and `TIKTOK_AUTHORIZE_URL`, which is the whole "TikTok account holder authorization URL" from the app's page.

Not confirmed: whether a company in Nepal may register. If TikTok refuses that, the Content Posting API is the way left, and it needs outside brands to be able to sign up first. The account must be a Business Account in TikTok.

## First post on each

Connect the account in Posts → Channels, make one post, and check three things: the link opens while signed out, the caption and hashtags read as written, and Posts shows it once. Also check, since the documentation does not say: a Nepali hashtag on LinkedIn, hashtags as links on TikTok, and a 500-character Nepali text on Threads.
