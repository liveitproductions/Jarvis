# COLETO Google Workspace integration

This feature is opt-in, single-owner, and read-only. No Google data is requested until an authenticated user selects Load; no retrieved records are sent to the model, saved to business memory, or included in scheduled jobs.

## Supabase

Apply `supabase/phase6.sql` to the existing production project. This adds a separate encrypted credential table and does not modify existing tables. Keep RLS enabled; only the existing server-side service role has access.

## Google Cloud

1. Use a Google Cloud project you own. Enable Gmail API, Google Calendar API, and Google Drive API.
2. Configure Google Auth Platform branding, audience (your intended personal or Workspace user), and data access. The requested scopes are:
   - `https://www.googleapis.com/auth/gmail.metadata`
   - `https://www.googleapis.com/auth/calendar.events.readonly`
   - `https://www.googleapis.com/auth/drive.metadata.readonly`
3. Create an OAuth client with application type **Web application**. Add the exact authorized redirect URI:
   `https://jarvis-executive.vercel.app/api/google`
4. In Vercel project environment variables (Production), set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to the values from the OAuth client. Set `COLETO_GOOGLE_ENCRYPTION_KEY` to a randomly generated 32-byte key encoded as 64 hex characters (e.g. generated privately using `openssl rand -hex 32`). Never commit these values or paste them into chat. Back up the encryption key in a secure password manager; rotation requires reconnecting.
5. Redeploy the production project. Unlock COLETO using its existing secure session, open Integrations, select the services, and approve only the desired read-only scopes in Google's consent screen. Select Complete connection after Google redirects back.
6. Confirm each selected service loads; use Disconnect Google to revoke the connection if desired. Disconnecting does not delete any Google records.

Gmail metadata and Drive metadata may be subject to Google's restricted-scope requirements; Workspace administrator restrictions may also apply. External apps in Testing may have seven-day refresh tokens. Do not weaken Google or COLETO protections to bypass verification. Keep scope approvals and publishing status appropriate to your account.

## Security behavior

OAuth state and PKCE use a short-lived encrypted HttpOnly cookie. The callback captures the authorization code; a same-origin POST from the original authenticated COLETO session completes the exchange. Refresh credentials are encrypted by AES-256-GCM with an independent server-only key. User-selected records are returned without tokens or credential material. The app does not request write scopes. Google account revocation is requested before the stored record is removed.

Live Google OAuth validation requires the owner's configured client ID/secret, encryption key, and their direct consent, and must be tested after setup.
