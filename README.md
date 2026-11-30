# TRACE//ID setup

1. Install Node.js 18+ from nodejs.org
2. In this folder run:
   npm install
   cp .env.example .env     (Windows: copy .env.example .env)
3. Put your API keys in .env (optional, works without them)
4. npm start  ->  open http://localhost:3000

## Deploy
Render.com / Railway / any VPS: set the same env vars, start command `npm start`.
Use a persistent disk for data.db.

## Android app (android-app/)
Open the `android-app` folder in Android Studio, let Gradle sync, and run on a phone or emulator.
1. In the app: tick consent, tap "Allow permissions" (also grant "Display over other apps"), enter your server URL, tap Save & Enable.
2. "Sync my contacts" uploads names and numbers to your server.
3. When an unsaved number calls, a popup shows the name and spam count.
Use https on a real server. Edit public/privacy.html placeholders before going live.

## Live call feed (website only, no app)
1. Buy a voice number on Twilio. In its settings set "A call comes in" -> Webhook -> POST -> https://YOUR-DOMAIN/twilio/voice
2. Fill LIVE_KEY, PUBLIC_URL, TWILIO_TOKEN (and optionally FORWARD_TO) in .env, restart.
3. Open https://YOUR-DOMAIN/live.html, enter LIVE_KEY. Every call to the Twilio number now shows the caller's name there.
To use it for your own SIM, forward calls to the Twilio number (for example dial **61*TWILIO_NUMBER# for unanswered calls). Carrier support and charges vary.
