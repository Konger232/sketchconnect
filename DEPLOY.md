# Deploying SketchConnect

The backend runs on Google Cloud Run in Tokyo (`asia-northeast1`, next to
Supabase). The frontend is a static build on Firebase Hosting. Images live in
the private Supabase Storage bucket `sketch-images`.

In the commands below, replace:

- `PROJECT_ID`: sketchconnect-app-2026
- `PROJECT_NUMBER`: 799683070133
- `SUPABASE_URL_VALUE`: https://vsjfzoljlpvctrepxbde.supabase.co

Secrets are typed into your own terminal. They never go in a file in the repo.

## 0. Before you start (once)

1. Images are in the bucket: `STORAGE_BUCKET=sketch-images` in `backend/.env`,
   `python tools/upload_to_supabase.py` has run, and the app works locally.
2. Install the Google Cloud CLI (`gcloud`): `brew install --cask google-cloud-sdk`,
   or the macOS installer from cloud.google.com/sdk. Check with `gcloud --version`.
3. The Firebase CLI runs through `npx`, with no global install (a global
   `npm install -g` fails with a permission error on this Mac; don't use
   `sudo`). Check with `npx firebase-tools --version` and answer `y` the first
   time. Everywhere below, `npx firebase-tools` is the `firebase` command.
4. Sign in, then find the project ID and number with `gcloud projects list`
   (the ID is the lowercase name with dashes, not the display name):

   ```
   gcloud auth login
   gcloud config set project PROJECT_ID
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
     artifactregistry.googleapis.com secretmanager.googleapis.com
   ```

## 1. Secrets (once)

Five values go in Secret Manager: the table below lists them. Each takes two
commands. Run them **one at a time**: paste one line, press Enter, wait for
its answer, then the next. Two lines pasted together run as one broken
command ("unrecognized arguments"), and the second then fails with
"NOT_FOUND".

| NAME | Value |
|---|---|
| `GEMINI_API_KEY` | from backend/.env |
| `DATABASE_URL` | from backend/.env. Must be Supabase's **Session pooler** string (it contains `pooler.supabase.com`): Cloud Run can't reach the direct connection. |
| `SUPABASE_SERVICE_ROLE_KEY` | from backend/.env |
| `MEDIA_SIGNING_KEY` | from backend/.env. None yet: make one with `openssl rand -hex 32` and add it to backend/.env too |
| `OPENAI_API_KEY` | from backend/.env. The content-safety checks (app/core/moderation.py). Made at platform.openai.com/api-keys; it expires (see "The OpenAI key" in step 2) |

**First command: create the empty secret.** Replace NAME:

```
gcloud secrets create NAME --replication-policy=automatic
```

Answer: `Created secret [NAME].`

**Second command: store its value.** Replace NAME, and replace `[VALUE]` with
the value after `=` in backend/.env. Keep the single quotes around it:

```
printf '%s' '[VALUE]' | gcloud secrets versions add NAME --data-file=-
```

Answer: `Created version [1] of the secret [NAME].`

For example, if backend/.env has `GEMINI_API_KEY=abc123`, the two commands are:

```
gcloud secrets create GEMINI_API_KEY --replication-policy=automatic
```

```
printf '%s' 'abc123' | gcloud secrets versions add GEMINI_API_KEY --data-file=-
```

What the second command does: `printf '%s' '[VALUE]'` writes the value
exactly as it is, without the line break that pressing Enter would add (a
line break at the end can break `DATABASE_URL`). The `|` passes it to gcloud,
and `--data-file=-` tells gcloud to read the value from there.

- A wrong value: run the second command again with the right one. The deploy
  uses the newest version (`:latest`).
- "already exists" on the first command: the secret is there; just run the
  second.
- Check the five names with `gcloud secrets list` (it never shows values).
- The values stay in your terminal history (`~/.zsh_history`, on your Mac
  only). Delete those `printf` lines there if you like.

**Then let Cloud Run read them.** PROJECT_NUMBER is the number column in
`gcloud projects list` (it also shows in gcloud's messages, as
`projects/<number>/…`):

```
gcloud projects add-iam-policy-binding PROJECT_ID \
  --member=serviceAccount:PROJECT_NUMBER-compute@developer.gserviceaccount.com \
  --role=roles/secretmanager.secretAccessor
```

## 2. The backend

**First deploy only.** From the `backend` folder:

```
gcloud run deploy sketchconnect-api --source . --region asia-northeast1 \
  --allow-unauthenticated --memory 1Gi --cpu 1 --no-cpu-throttling \
  --min-instances 0 --max-instances 1 --timeout 300 \
  --set-env-vars STORAGE_BUCKET=sketch-images,SUPABASE_URL=SUPABASE_URL_VALUE \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest,DATABASE_URL=DATABASE_URL:latest,SUPABASE_SERVICE_ROLE_KEY=SUPABASE_SERVICE_ROLE_KEY:latest,MEDIA_SIGNING_KEY=MEDIA_SIGNING_KEY:latest,OPENAI_API_KEY=OPENAI_API_KEY:latest
```

The first build takes a few minutes. It ends with a Service URL like
`https://sketchconnect-api-….asia-northeast1.run.app`. Open `<that URL>/health`:
it should answer.

Why these settings:

- `--no-cpu-throttling`: the critique runs in the background after the upload
  answers. Without this, Cloud Run nearly stops the CPU once the answer is sent.
- `--max-instances 1`: one server, so its caches never disagree.
- `--min-instances 0`: no cost when nobody uses it (for testing and reviews,
  set it to 1: step 6). The first visit after a
  quiet spell waits about 10 seconds. For the committee's review week, set it
  to 1 (step 6).
- `.dockerignore` keeps `.env` and `uploads/` out of the image.

**Every deploy after that:**

1. **Database first.** If the change added SQL at the end of
   `backend/db/schema.sql`, run that new SQL in Supabase (SQL Editor)
   **before** deploying. New code that reads a column the database doesn't
   have yet makes every list fail, and the site shows no sketches. This has
   happened three times.
2. Then deploy from the `backend` folder:

```
gcloud run deploy sketchconnect-api --source . --region asia-northeast1
```

It builds the new code and keeps every setting the service already has,
`FRONTEND_ORIGINS` included. Don't run the first-deploy command again:
`--set-env-vars` replaces **all** the plain settings with the ones it lists,
which erases `FRONTEND_ORIGINS` (step 4), and the site then shows no sketches
because the browser blocks every request to the backend. To change one
setting, use `gcloud run services update … --update-env-vars …`, which keeps
the rest.

3. Check the database matches the code. Open the backend's `/health`:

   ```
   curl https://sketchconnect-api-799683070133.asia-northeast1.run.app/health
   ```

   `"schema": "ok"` means every table and column the code needs is there.
   `"schema": "missing"` lists what isn't: run the new SQL, then reload the
   site (no redeploy). `"unchecked"` means the check hasn't finished yet a few
   seconds after a restart: try again. The same result is printed in the
   Cloud Run log at startup as `schema check: ok` or `SCHEMA CHECK: the
   database is missing …`.

**The content-safety release (branch `content-safety`, December 2026).**
It needs SQL before and after the deploy, in this order:

1. Before: run the `content_checks` SQL and **Step A** of "Admired sketchers
   without personas" (both at the end of `backend/db/schema.sql`). Step A
   copies the admired names to the new `admired_sketchers` table; the live
   server keeps working on the old one.
2. Deploy, and add the OpenAI key (below).
3. After it is live: run **Step B**. It copies any name added in between,
   then drops `personas` and `sketches.persona_id`. Running Step B before
   the deploy would break the live server's admired list.

**The OpenAI key (content safety).** The photo and text checks use OpenAI's
moderation endpoint, which is free. Without the key every check passes (the
mock), so the service must have it before the content-safety code goes live.

*Once, in the same deploy that first ships the content-safety code:*

1. Make the secret as in step 1: `gcloud secrets create OPENAI_API_KEY …`,
   then `printf '%s' '[VALUE]' | gcloud secrets versions add OPENAI_API_KEY --data-file=-`.
   This can be done any time before; it does nothing until the next command.
2. Run the SQL for `content_checks` (end of `backend/db/schema.sql`).
3. Deploy, then give the service the secret. `--update-secrets` adds this one
   and keeps the other four:

   ```
   gcloud run deploy sketchconnect-api --source . --region asia-northeast1
   ```

   ```
   gcloud run services update sketchconnect-api --region asia-northeast1 \
     --update-secrets OPENAI_API_KEY=OPENAI_API_KEY:latest
   ```

   Don't use `--set-secrets` here: it replaces all five with the one it lists.
4. Check it: in the Cloud Run log, a check that fails prints
   `moderation: check failed (HTTP 401)` (a wrong or expired key).

*When it expires.* The key made on December 1, 2026 runs for 180 days and
expires on **May 30, 2027**. After that every check fails, and Done stops
with "Can't check this photo right now. Try again." Before then:

1. Make a new key at platform.openai.com/api-keys (project SketchConnect,
   the same permissions), and put it in backend/.env.
2. Store it as a new version (no new secret needed):

   ```
   printf '%s' '[NEW VALUE]' | gcloud secrets versions add OPENAI_API_KEY --data-file=-
   ```

3. Restart the service so it reads `:latest`:

   ```
   gcloud run services update sketchconnect-api --region asia-northeast1 \
     --update-secrets OPENAI_API_KEY=OPENAI_API_KEY:latest
   ```

4. Delete the old key on the OpenAI page.

Check the settings at any time (secrets show by name only):

```
gcloud run services describe sketchconnect-api --region asia-northeast1 --format="yaml(spec.template.spec.containers[0].env)"
```

## 3. The frontend

**Once: sign in to Firebase and add it to the project.**

```
npx firebase-tools login
```

Then add Firebase on the website (the `projects:addfirebase` command fails the
first time, before Firebase's terms are accepted):

1. Open console.firebase.google.com, signed in with the account that owns the
   project.
2. Click "Get started by setting up a Firebase project".
3. Choose the existing Google Cloud project from the list. The list shows
   display names, not IDs: `gcloud projects list` gives the NAME that goes with
   PROJECT_ID. Don't create a new project.
4. Confirm the pay-as-you-go (Blaze) plan: the project's billing is already
   linked, and hosting stays within the free allowance. Turn Google Analytics
   off. Finish.

**Once: the backend's address.** `frontend/.env.production` holds it (not a
secret, and committed):

```
VITE_API_URL=https://sketchconnect-api-799683070133.asia-northeast1.run.app
```

`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` come from `frontend/.env` as
they are.

**Build and publish**, from the `frontend` folder, one command at a time:

```
npm run build
```

```
npx firebase-tools deploy --only hosting --project sketchconnect-app-2026
```

It ends with `Hosting URL: https://sketchconnect.web.app`: the public site.
`firebase.json` sends it to the `sketchconnect` site, made once with
`npx firebase-tools hosting:sites:create sketchconnect --project PROJECT_ID`
(the project's own `PROJECT_ID.web.app` site stays, unused).

## 4. Connect the two (once)

Let the site talk to the backend:

```
gcloud run services update sketchconnect-api --region asia-northeast1 --update-env-vars "^@^FRONTEND_ORIGINS=https://sketchconnect.web.app,https://sketchconnect.firebaseapp.com,https://PROJECT_ID.web.app"
```

The `^@^` at the start is needed: gcloud otherwise reads the comma as the start
of another variable ("Bad syntax for dict arg").

In Supabase, Authentication > URL Configuration:

- Site URL: `https://sketchconnect.web.app`
- Redirect URLs: add `https://sketchconnect.web.app/**` (keep the localhost one)

Google sign-in goes through Supabase's own callback, so the Google client
needs no change.

## 5. Check it

Two links to keep at hand:

- **Health** (anyone can open it; it shows no data):
  https://sketchconnect-api-799683070133.asia-northeast1.run.app/health
  `"schema": "ok"` means the database has every table and column the code
  needs. `"missing"` names what to add.
- **Logs** (Google sign-in required, your account only):
  https://console.cloud.google.com/run/detail/asia-northeast1/sketchconnect-api/logs?project=sketchconnect-app-2026
  Errors show as `Traceback`, `storage refused` or `SCHEMA CHECK`. The same
  from the terminal: `gcloud run services logs read sketchconnect-api --region asia-northeast1 --limit 60`.

On your phone, on mobile data (not your Wi-Fi):

1. Open the site as a visitor: Explore, the map and the teasers load.
2. Sign in with Google: you come back signed in.
3. Open one of your sketches: the reference photo, plan and final sketch show.
4. Start a new sketch: upload a photo, draw strokes, get the AI guide.
5. Upload a progress shot and a final: the critique arrives.
6. Share > Instagram on the phone: the share sheet opens.

If something fails, read the server's log:
Cloud Run > sketchconnect-api > Logs.

## 6. Day to day

- Database changes first: run any new SQL at the end of `backend/db/schema.sql` in Supabase before deploying the backend.
- Backend changes, from `backend`: `gcloud run deploy sketchconnect-api --source . --region asia-northeast1` (the short command in step 2, never the first-deploy one). Then open `/health` and look for `"schema": "ok"`.
- Frontend changes, from `frontend`: `npm run build` then
  `npx firebase-tools deploy --only hosting --project PROJECT_ID`.
- **One server always on, for user testing, advisor reviews and presentations.**
  With 0 (the default, no cost while idle) the first visit after a quiet spell
  waits about 10 seconds while Cloud Run starts a server: testers saw slow
  pages (user test, December 3, 2026). With 1, a server stays running and
  every page answers at once. It is billed while idle too, more so with
  `--no-cpu-throttling`: check the Cloud Run line in Billing a day after.
  It takes effect in under a minute, needs no redeploy, and stays through
  later deploys. Any folder:

  ```
  gcloud run services update sketchconnect-api --region asia-northeast1 --min-instances 1
  ```

  **On since December 3, 2026, through the advisor review and the
  presentation.** Afterwards, set it back to 0:

  ```
  gcloud run services update sketchconnect-api --region asia-northeast1 --min-instances 0
  ```

  Check which is on: `gcloud run services describe sketchconnect-api --region asia-northeast1 --format="value(spec.template.metadata.annotations)"`
  shows `autoscaling.knative.dev/minScale` (no entry means 0).
- Set a budget alert in Billing > Budgets & alerts, for example US$20 a month.
  With one server always on, raise it (US$60, say) so the alert means
  something unusual, not the warm server.
- The older Cloud Run service from the first prototype can be deleted once
  this one works.

## 7. Link previews (Facebook, WhatsApp, LINE)

Shared links are `https://sketchconnect.web.app/s/<sketch id>`. `firebase.json`
sends `/s/**` to the backend (`app/features/share/router.py`), which answers with
the preview tags, then forwards people to the sketch page. Deploy the backend
before the frontend when this part changes.

Facebook keeps a preview for a while. To see a new one, paste the link into
Facebook's Sharing Debugger (developers.facebook.com/tools/debug) and press
"Scrape Again".
