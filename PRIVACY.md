# Privacy Policy for DubAiEx

**Last Updated:** December 2026

DubAiEx ("we", "our", or "the extension") respects your privacy and is designed to operate with complete transparency and local-first security.

## 1. Data We Collect and Store Locally
DubAiEx does **not** collect, transmit, or store any personal data on developer-owned servers. All configuration settings are stored locally in your browser using `chrome.storage.local`:
- Your Google AI Studio (Gemini) API key(s)
- Selected target translation language, voice style, UI language, and audio mixer levels

## 2. Audio Processing & Third-Party Services
- When you actively click **Start Live Dubbing**, DubAiEx captures audio from your currently active browser tab (`tabCapture` + `offscreen` document) solely to provide real-time speech translation and voice dubbing.
- Captured tab audio is streamed directly from your browser over encrypted WebSockets (`wss://`) to Google's Gemini Live API (`generativelanguage.googleapis.com`) using **your own API key**.
- DubAiEx does not record, archive, or send audio streams or transcripts to any third-party or developer backend.

## 3. Permissions Justification
- **`tabCapture` & `activeTab`:** Required to capture the audio stream of the active tab only when initiated by the user.
- **`offscreen`:** Required by Chrome Manifest V3 to process Web Audio streams and maintain the live WebSocket audio session while the popup is closed.
- **`storage`:** Required to save your preferences and API keys locally on your device.

## 4. Contact
For questions or support regarding DubAiEx, please contact the developer via the Chrome Web Store support tab or repository issues.
