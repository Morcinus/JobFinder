# JobFinder

JobFinder is a local dashboard for discovering Jobs.cz postings, reviewing them against your preferences, and drafting applications with your ChatGPT subscription.

## Start locally

Run this from the repository root with Docker Desktop running.

```powershell
docker compose up --build
```

Open [JobFinder](http://localhost:3000). Sign in to Codex once from a second terminal.

```powershell
docker compose exec app codex login --device-auth
```

If prompted, enable device code authentication in your ChatGPT security settings. The Docker volume keeps the sign-in across container restarts. The app uses the Codex app-server and lists the models available to that ChatGPT account in Settings. [Codex authentication](https://learn.chatgpt.com/docs/auth)

Use the original Git checkout as the Compose build directory so the app can write data and create commits on its current branch. On Linux, the container runs as UID 1000 and needs write access to this checkout and its Git metadata. Set `JOBFINDER_GIT_NAME` and `JOBFINDER_GIT_EMAIL` in a local `.env` to change the app’s commit identity.

## Daily workflow

1. In **Settings**, paste the HTTPS search results URL after setting filters on Jobs.cz. The initial search covers five software engineering keywords in Prague.
2. Set your daily goals, classification model, ranking preferences, private profile, and cover letter template.
3. Choose 25, 50, 75, or 100 and click **Scan jobs**. JobFinder spends that many classification attempts at most, working through previously downloaded jobs before visiting Jobs.cz. A search reads up to 10 public result pages and downloads details only for new postings. If a listing needs its description pasted, the next scan can classify it after you supply the text.
4. In **Job Tinder**, swipe right or select **To apply** to queue an application draft. Swipe left or select **Not interested** to pass. Use the handle at the top of the card to drag.
5. In **Job Applying**, open the application link, copy the draft or form values into the employer’s website, and submit it yourself. Select **Mark applied** to count it toward your daily goal.

Open **Applications** to see your sent jobs. New submissions are **Waiting for reply**. Move a job to **Active** when you enter the interview process, or **Declined** after a rejection. JobFinder automatically moves unanswered applications to **Declined** 14 days after submission.

Under **Settings → CV versions**, upload English or Czech PDFs for Full-Stack and Backend roles. Set one uploaded version as the **Primary CV** to give Codex its extracted text for ranking and application drafts. Each application recommends a CV by role and language and offers a download when that version has been uploaded. PDFs stay in `.private/cvs/`. Image-only PDFs can be downloaded but need a selectable text layer to provide Codex context.

Alma Career’s user terms restrict automated reading and reuse of its site data. [Alma Career user terms, sections 4.7 and 4.11](https://data.eu.cntmbr.com/almacareer/almacareer/a4030c68-cd9f-449d-bf70-632dd75a1703.pdf)

## Files and templates

- `data/jobs.json` holds tracked settings, job records, classifications, notes, and progress. JobFinder creates local commits for scans and edits. When Git rejects a commit, the changes are saved on disk and **Retry commit** reattempts the pending commit.
- `config/preferences.json` holds your free-form Markdown ranking criteria. `config/cover-letter.md` holds your template. Saving either in Settings creates a local commit.
- `.private/` holds source descriptions, the private profile, drafts, and background progress. Add profile details through Settings or use `config/profile.example.json` as a starting point for `.private/profile.json`. Codex receives relevant posting text and preferences for ranking and relevant profile details when drafting.

Use `{{company}}` and `{{position}}` for posting values, `{{choose: first option | second option}}` for alternative wording, `{{optional: text}}` for an optional passage, and `{{tailor: instruction}}` for a short passage Codex writes for the posting.

## Develop and test

Use Node.js 24 and the Yarn version in `package.json`.

```powershell
corepack enable
yarn install --immutable
yarn dev
```

The development frontend is at [localhost:5173](http://localhost:5173). To use an existing host Codex sign-in on Windows, set `JOBFINDER_CODEX_BIN` to the native `codex.exe` path. On Linux and macOS the app uses `codex` on PATH by default.

```powershell
yarn test
yarn build
yarn playwright install chromium
yarn test:e2e
```

The Gherkin scenarios run in Chromium against the real HTTP app and an isolated Git checkout. Jobs.cz responses and Codex outputs come from fixtures, so tests run without a subscription or live provider requests.
