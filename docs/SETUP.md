# Setup & deployment (Google AI Studio)

## 1. Database (Supabase)
1. Create a Supabase project (a separate one from the Vercel version).
2. **SQL Editor**: run all of [`supabase/schema.sql`](../supabase/schema.sql).
3. **Project Settings → API Keys**: copy the URL, publishable key and secret key.
4. **Realtime → Settings**: keep public access on (change pings carry no data).

## 2. Google Drive
Reuse v1's `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and Drive refresh token. Files go into a private
**EnderChest Storage** folder (created automatically) and are never shared publicly.

## 3. Secrets
Add every variable from [`.env.example`](../.env.example) as a Secret in AI Studio.
Generate `APP_SECRET` with the command in that file and push keys with `npm run vapid`.

## 4. Deploy
Bring this code into the AI Studio app and deploy. AI Studio runs `npm run build` then `npm start` (port 3000).

## 5. Check
```bash
curl https://enderchest.ai.studio/api/health   # all true
npm run smoke -- https://enderchest.ai.studio   # 38 live checks
```
Then sign in at `/admin`.

## Notes
- Cleanup (expired chests, trash) runs at most hourly when the site gets traffic. For a fixed schedule,
  point Cloud Scheduler at `GET /api/cron/cleanup` with `Authorization: Bearer $CRON_SECRET`.
- Cloud Run doesn't provide visitor location, so analytics use the browser's time zone instead.
- Chests created with the old v1 are not migrated: the new version uses a new, safer database schema.
