/** Public runtime settings for the browser (all safe to expose). Read at request time so AI Studio secrets apply without a rebuild. */
export function GET() {
  return Response.json(
    {
      supabaseUrl: process.env.SUPABASE_URL?.trim() || null,
      supabasePublishableKey: (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY)?.trim() || null,
      vapidPublicKey: process.env.VAPID_PUBLIC_KEY?.trim() || null,
      accountsEnabled: process.env.ENABLE_ACCOUNTS === 'true',
    },
    { headers: { 'Cache-Control': 'public, max-age=60' } },
  );
}
