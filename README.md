# Sweet Notes

Private letters for long-distance couples.

## Features

- Private accounts and authentication

- Partner invitations and account linking

- Personal letter inbox

- Write, save, and send letters

- Scheduled and time-locked letters

- Voice notes and photo attachments

- Distance sharing

- Push notifications

- Account settings and account deletion

## Screens
![Main Screens](main.png)

![Connect Partner](connectpartner.png)

![Onboarding and Sign In](onboarding-signin.png)

## Files
- `index.html`, `style.css`: the screens and design
- `core.js`: helpers, Supabase client, shared data
- `auth.js`: onboarding, sign in, sign up, password reset
- `app.js`: connect/invite flow, home, settings, boot
- `letters.js`: inbox, sent, drafts, editor, review and send, letter reader
- `distance.js`: distance line, city picker, units
- `attach.js`: voice notes and photos in letters
- `account.js`: notifications, data download, account deletion
- `push.js`, `sw.js`, `manifest.webmanifest`, icons: push notifications and installing to the Home Screen
- `supabase/functions/send-push`: the push-sending function (deployed in Supabase)
- `cities.json`: city list for the picker (GeoNames, CC BY 4.0)
- `config.js`: YOUR Supabase URL and publishable key (never the sb_secret_ key)
- `supabase/`: SQL for each milestone plus `permissions.sql`, run once each in the Supabase SQL Editor

## Updating the site
    git add .
    git commit -m "what changed"
    git push

Netlify redeploys on each push.
