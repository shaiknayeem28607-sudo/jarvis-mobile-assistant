# JARVIS Mobile

An installable Android web app for on-device AI chat, tasks, reminders, voice input, and locally saved conversation history. It does not control Windows PCs.

Open the published HTTPS address in Chrome on Android, then choose **Install app** or **Add to Home screen** from the browser menu. The app shell is cached for offline use after the first visit; tasks, reminders, preferences, and history are stored in that phone's browser and are not synced. The first AI use downloads a model to the device and requires WebGPU.

Google Calendar is optional and read-only. To connect it:

1. In Google Cloud Console, enable the Google Calendar API and configure the OAuth consent screen.
2. Create an OAuth client ID for a **Web application** and add `https://shaiknayeem28607-sudo.github.io` as an authorized JavaScript origin.
3. Enter that client ID in JARVIS under Tasks & reminders, then connect and approve read-only calendar access.

The client ID is public; do not enter a client secret. Access tokens are kept in memory only. Voice input and notifications depend on Android browser support and permissions; reminders alert while the app is open. The PWA provides launcher shortcuts, not native Android home-screen widgets.
