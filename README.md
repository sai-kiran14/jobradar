# JobRadar

Free and open source. A personal job monitor that runs on Google's servers for free. It checks job sources on a schedule, keeps the ones that match your search profiles, and sends new matches to Telegram. Your laptop can be off.

- **Dashboard** you can open on your phone or laptop and add to your home screen
- **Search profiles** with job titles, skills, locations, remote/hybrid, employment type, minimum salary, maximum years of experience asked, and visa sponsorship filters
- **Telegram alerts** with View, Save and Dismiss buttons
- **Resume check**: upload your resume (PDF, Word or text) to see a resume match score on every job and in every alert, what matched, what's missing, and what to add before you apply. Works for any pasted job description too, including LinkedIn's
- **Duplicate detection** across sources
- **LinkedIn and Indeed shortcuts** for each profile (past hour / past 24h, newest first)
- **Everything stored in a private Google Sheet** in your own Drive

Cost: $0. It uses Google Apps Script (hosting, scheduler), Google Sheets (storage) and the Telegram Bot API.

## Job sources

| Source | What it covers | How often |
| --- | --- | --- |
| Greenhouse, Lever, Ashby | Careers pages of companies you choose to watch. Freshest jobs, straight from the company | Every scan |
| Remote OK | Remote jobs | Hourly |
| Remotive | Remote software jobs (Remotive delays them 24h) | 4× a day, as Remotive asks |
| Adzuna | Broad search across US job boards; needs a free API key | Hourly per profile |
| Arbeitnow | Mostly Europe; off by default | Hourly |

LinkedIn is not scraped. LinkedIn does not allow automated access, so JobRadar gives you one-tap LinkedIn search links per profile. You can also keep LinkedIn's own job alerts on alongside JobRadar.

Jobs from Remote OK, Remotive, Arbeitnow and Adzuna always link back to the listing on that site, as their terms require.

## Setup (about 10 minutes)

### 1. Create the Apps Script project

**Option A: copy and paste (no tools needed)**

1. Go to [script.google.com](https://script.google.com) and click **New project**. Rename it `JobRadar`.
2. Open **Project Settings** (gear icon) and tick **Show "appsscript.json" manifest file in editor**.
3. Back in the editor, replace the contents of `appsscript.json` with [`src/appsscript.json`](src/appsscript.json).
4. Delete the default `Code.gs`. For each file in [`src/`](src), click **+** and add it with the same name (no extension):
   - **Script** files: `Match`, `Links`, `Sources`, `Pipeline`, `Resume`, `ResumeFiles`, `Store`, `Telegram`, `Scan`, `Main`
   - **HTML** files: `Index`, `Styles`, `App`
5. Click **Save**.

**Option B: clasp (command line)**

```sh
npm install -g @google/clasp
# Turn on "Google Apps Script API" at https://script.google.com/home/usersettings first
clasp login
clasp create --type standalone --title JobRadar --rootDir src
clasp push
clasp open
```

### 2. Authorize and start

1. In the editor, choose the `setup` function in the toolbar and click **Run**.
2. Google asks for permission. Because this is your own unpublished script, it shows "Google hasn't verified this app": click **Advanced → Go to JobRadar (unsafe)** and **Allow**. The permissions are: your spreadsheets (to store jobs), external requests (to read job sources and talk to Telegram), triggers (to run on a schedule), email (only used if you turn on the email digest) and Drive files it creates (only the temporary copy used to read an uploaded resume).
3. `setup` creates the **JobRadar Data** sheet in your Drive and turns on monitoring every 30 minutes.

### 3. Deploy the web app

1. Click **Deploy → New deployment**. Select type **Web app**.
2. **Execute as:** Me. **Who has access:** Only myself.
3. Click **Deploy** and copy the web app URL (ends in `/exec`).
4. Open the URL on your phone, sign in to Google, and use **Share → Add to Home Screen** (iPhone) or **⋮ → Add to Home screen** (Android).

### 4. Connect Telegram

1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, and follow the prompts.
2. In JobRadar, go to **Settings → Telegram alerts** and paste the bot token. It is stored in your script's private properties and never shown again. Don't paste it anywhere else.
3. Tap the link to open your bot, press **Start**, then press **Connect** in JobRadar. You'll get a confirmation message.
4. Press **Send test alert** to see what alerts look like.

### 5. Add search profiles

On the dashboard, tap **+ Add**. Start from a preset (Full Stack, AI, Backend) and adjust. A new profile's first scan fills your dashboard with the last 30 days of matches **without** sending alerts. After that, you're alerted only about new jobs.

Then go to **Settings → Companies to watch** and add the companies you care about. Paste careers page links from Greenhouse, Lever or Ashby (for example `https://jobs.ashbyhq.com/openai` or `https://boards.greenhouse.io/figma`). This is the best source of fresh jobs. Optionally add a free [Adzuna](https://developer.adzuna.com/signup) key for broad US coverage.

## Updating the code

After changing files (paste again, or `clasp push`), go to **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**. The `/exec` URL keeps serving the old version until you do. The scheduled scan always uses the latest saved code.

## Resume check

Upload your resume in the **Resume** tab, or paste its text. JobRadar then:

- scores each saved job and new alert against your resume ("📄 Resume match 72% · missing Kubernetes, Kafka");
- shows, under **📄 Check resume** on any job, what matched, what's missing, and what the posting marks as *required* vs *nice to have*;
- compares the years of experience and degree asked with what your resume shows;
- lists other tools the posting names that your resume never mentions;
- gives concrete suggestions with example bullet points to adapt.

It works without any AI service: about 200 tech skills with their aliases (k8s → Kubernetes, Postgres → PostgreSQL), plus the posting's own headings ("Requirements", "Nice to have"). Your resume stays in your own data sheet. PDF and Word files are converted to text through a temporary Google Doc in your Drive, which is deleted right after.

## How matching works

- **Job titles**: the title must contain at least one (whole-word match, so `java` does not match `JavaScript`).
- **Skip if title has**: e.g. `manager, staff, intern`.
- **Locations**: `Remote, United States` means remote jobs open to the US, plus US jobs. `United States` also recognizes states (`Austin, TX`), major US cities, "US only" and "North America".
- **Salary, experience, sponsorship**: these only drop jobs that state the value. A job that doesn't mention salary is kept.
- **Sponsorship** is read from the description: phrases like "unable to sponsor", "without the need for sponsorship", "US citizen" or "security clearance" count as no; "visa sponsorship available" or "H-1B" count as yes.
- **Score**: 40% for passing the filters, plus up to 60% for the share of your skills mentioned.

## Limits

Google's free quotas for a personal account allow 90 minutes of scheduled run time per day. A scan usually takes 5–30 seconds, so a 15 or 30 minute interval fits easily. Alerts arrive within one interval of a job appearing at its source.

## Development

```sh
npm test   # unit tests + an end-to-end scan against recorded API responses
```

`Match.gs`, `Links.gs`, `Sources.gs`, `Pipeline.gs` and `Resume.gs` are pure functions and run in Node. The tests run the rest of the code against in-memory fakes of the Apps Script services (`test/gas-mocks.js`).

## Contributing

Issues and pull requests are welcome. Run `npm test` before sending a change; new matching rules or sources should come with a test.

## License

Copyright (C) 2026 sai-kiran14

JobRadar is free software under the [GNU Affero General Public License v3.0](LICENSE). You can use, change and share it. If you run a changed version as a service for others, you must share your source code under the same license.
