<p align="center">
  <img src="assets/banner.png" alt="DubAiEx — Live Video Dubbing & AI Translator" width="100%" />
</p>

<h1 align="center">DubAiEx — Live Video Dubbing & AI Voice Translator</h1>

<p align="center">
  <strong>Real-time, unlimited simultaneous video dubbing & live captions for YouTube, streams, courses, and any browser tab — powered by Google's Gemini Live Translate API with your own API keys.</strong>
</p>

<p align="center">
  <a href="https://github.com/Unknown37841/DubAiEx/releases/latest">
    <img src="https://img.shields.io/badge/Download-Latest%20Release-0ea5e9?style=for-the-badge&logo=github" alt="Download Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/Manifest-V3-22c55e?style=for-the-badge" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Browsers-Chrome%20%7C%20Edge%20%7C%20Brave%20%7C%20Opera-6366f1?style=for-the-badge" alt="Supported Browsers" />
  <img src="https://img.shields.io/badge/License-MIT-f59e0b?style=for-the-badge" alt="MIT License" />
</p>

<p align="center">
  <a href="#-installation-0-to-100-all-browsers">Installation (All Browsers)</a> •
  <a href="#-get-a-free-api-key">Get Free API Key</a> •
  <a href="#-features">Features</a> •
  <a href="#-راهنمای-فارسی-نصب-و-استفاده-۰-تا-۱۰۰">🇮🇷 راهنمای کامل فارسی</a> •
  <a href="#-support--donate">Donate</a>
</p>

---

## ✨ Why DubAiEx?

Most live dubbing extensions lock you behind strict 30–45 minute limits or route your audio through paid proxy servers. **DubAiEx** runs **100% locally in your browser**, connects directly to Google's **Gemini Live Translate (`gemini-3.5-live-translate-preview`)** WebSocket using your own free Google AI Studio API keys, and includes **automatic multi-key failover** so your watching experience never stops.

## 🚀 Features

- **Real-Time Simultaneous Dubbing:** Translates and voices speech on-the-fly with low latency — no waiting for long pauses.
- **No Time Limits:** Session resumption & proactive reconnect (`goAway` handling) keep dubbing smoothly even through multi-hour videos or streams.
- **Multi-API Key Auto-Failover:** Add multiple Google AI Studio API keys; if one hits a rate/quota limit, DubAiEx automatically switches to the next key without stopping playback.
- **🎭 Auto Multi-Speaker Voice Matching:** Preserves the original speaker's tone and distinguishes multiple speakers automatically, or choose from 8 preset voices (`🌸 Aoede`, `🎙️ Kore`, `🌷 Leda`, `🌬️ Zephyr`, `⚡ Puck`, `🎩 Charon`, `🐺 Fenrir`, `🏛️ Orus`) with built-in **1-click audio preview**.
- **Smart Audio Mixer & Adaptive Speed (`1x–3x` + `Auto`):** Adjust Original Video Volume (`Mute / 15% / 40%` presets), Dubbed Voice Volume (`50%–150%`), **Auto-dip video during speech**, and **Dubbing Speed (`1x` to `3x`)** with pitch-preserving WSOLA time-stretching. Enable **`Auto`** mode so DubAiEx automatically speeds up smoothly when translation falls behind and eases back to `1x` once caught up — without ever skipping or cutting words!
- **Live Transcripts & Instant Language Switch:** View real-time translated captions in the popup and switch target languages (`35+` languages) without restarting.
- **Multilingual UI + RTL Support:** Built-in UI switcher (`EN`, `FA`, `AR`, `TR`, `ES`, `FR`, `DE`, `RU`) with automatic RTL layout for Persian and Arabic.
- **100% Private:** API keys are stored strictly in `chrome.storage.local` and audio streams directly from your browser to Google (`generativelanguage.googleapis.com`). See [PRIVACY.md](PRIVACY.md).

---

## 📦 Installation 0 to 100 (All Browsers)

### Step 1: Download DubAiEx
1. Go to the [**Latest Release**](https://github.com/Unknown37841/DubAiEx/releases/latest) page.
2. Download **`DubAiEx-v1.4.0.zip`**.
3. **Extract (Unzip)** the archive into a permanent folder on your computer (for example: `Documents/DubAiEx`).  
   > ⚠️ **Important:** Do not delete this folder after installing — your browser reads the extension directly from it.

*(Alternatively, developers can clone the repository: `git clone https://github.com/Unknown37841/DubAiEx.git`)*

---

### Step 2: Load in Your Browser

#### 🌐 Google Chrome
1. Open Chrome and go to `chrome://extensions` in the address bar.
2. Enable **Developer mode** (toggle switch in the top-right corner).
3. Click **Load unpacked** (top-left).
4. Select the extracted **`DubAiEx`** folder (the folder containing `manifest.json`).
5. Click the 🧩 **Extensions** icon in Chrome's toolbar and pin **DubAiEx** for quick access.

#### 🔷 Microsoft Edge
1. Open Edge and go to `edge://extensions` in the address bar.
2. Enable **Developer mode** (toggle switch on the left sidebar or top-right).
3. Click **Load unpacked**.
4. Select the extracted **`DubAiEx`** folder.
5. Click the 🧩 **Extensions** icon in the toolbar and click the eye/pin icon to keep **DubAiEx** visible.

#### 🦁 Brave Browser
1. Open Brave and go to `brave://extensions`.
2. Turn ON **Developer mode** (top-right).
3. Click **Load unpacked** and select the extracted **`DubAiEx`** folder.
4. Pin **DubAiEx** from the toolbar Extensions menu.

#### 🔴 Opera / Opera GX
1. Open Opera and go to `opera://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the extracted **`DubAiEx`** folder.
4. Click the cube icon in the top-right toolbar and pin **DubAiEx**.

#### 🎨 Vivaldi / Ungoogled Chromium
1. Open `vivaldi://extensions` (or `chrome://extensions`).
2. Enable **Developer mode**, click **Load unpacked**, and select the extracted **`DubAiEx`** folder.

---

## 🔑 Get a Free API Key

1. Click the **DubAiEx** icon in your browser toolbar.
2. Click the **`Get API Key ↗`** button (or visit [Google AI Studio API Keys](https://aistudio.google.com/apikey)).
3. Sign in with your Google account and click **Create API key**.
4. Paste the key (`AIzaSy...`) into DubAiEx and click **`+ Add`**.
5. *(Optional)* Create extra keys under separate Google Cloud projects and add them all to DubAiEx — if one hits a quota limit, DubAiEx automatically rotates to the next key!

---

## 🎬 How to Use

1. Open any tab playing a video, lecture, livestream, or podcast (e.g., **YouTube**, **Twitch**, **Coursera**, **Udemy**).
2. Click the **DubAiEx** icon in your toolbar.
3. Choose **Translate To** (target language) and **Voice Style** (`🎭 Auto` preserves original multi-speaker voices, or pick a specific voice and click 🔊 to preview it).
4. Adjust the **Original Video Audio** slider (recommended: `15%` with `Auto-dip` enabled).
5. Click **Start Live Dubbing** — a green `LIVE` badge appears on the icon and real-time dubbed audio begins immediately!

---

## 🔄 How to Update (Without Losing API Keys)

Because unpacked extensions keep your API keys and preferences inside your browser's local storage, updating is fast and keeps everything intact:

1. Download the newest **`DubAiEx-vX.Y.Z.zip`** from [**Releases**](https://github.com/Unknown37841/DubAiEx/releases/latest).
2. Extract the ZIP and **replace/overwrite** the files inside your **existing** `DubAiEx` folder *(do NOT delete the extension from your browser — keep the same folder path!)*.
   - *(If you installed via `git clone`, simply run `git pull` inside the folder.)*
3. Open your browser's extensions page (`chrome://extensions`, `edge://extensions`, `brave://extensions`, or `opera://extensions`).
4. Click the **Reload (`↻`)** icon on the **DubAiEx** card — the new version number appears immediately and all your API keys remain saved!

---

## 🛠️ Troubleshooting

- **No sound / Cannot start on current tab:** Chrome extensions cannot capture system pages (`chrome://`, `edge://`, or Chrome Web Store pages). Switch to a normal webpage like YouTube and click Start.
- **API Key Quota / Rate Limit:** Add 2–3 Google AI Studio keys in **Manage Keys** so DubAiEx automatically fails over when one key hits a limit.
- **Network / Region Restrictions:** If `generativelanguage.googleapis.com` is restricted in your region, ensure your browser traffic is routed through an unrestricted proxy/VPN before starting.

---

<div dir="rtl">

## 🇮🇷 راهنمای فارسی نصب و استفاده (۰ تا ۱۰۰)

**DubAiEx** یک اکستنشن رایگان و نامحدود برای **دوبله همزمان و زنده ویدیوها** (یوتیوب، توییچ، دوره‌های آموزشی، پادکست و هر تب مرورگر) به زبان فارسی و بیش از ۳۵ زبان دیگر است که مستقیماً به API رسمی گوگل (`Gemini Live Translate`) متصل می‌شود.

### ویژگی‌های اصلی
- **دوبله همزمان بدون مکث و بدون محدودیت زمانی** (برخلاف اکستنشن‌های پولی ۴۵ دقیقه‌ای)
- **پشتیبانی از چند API Key همزمان:** اگر یک کلید به محدودیت خورد، خودکار روی کلید بعدی سوییچ می‌کند
- **حالت خودکار چندگوینده (`🎭 Auto`):** صدای هر گوینده در ویدیو را تشخیص می‌دهد و در ویدیوهای چندنفره برای هر نفر صدای متمایز می‌سازد (+ ۸ صدای آماده همراه با ایموجی و دکمه‌ی پیش‌نمایش صدا)
- **میکسر هوشمند صدا و سرعت گفتار (`1x` تا `3x` + حالت `Auto`):** تنظیم مجزای صدای ویدیو و صدای گوینده، کم شدن خودکار صدای ویدیو هنگام دوبله، و تنظیم سرعت گفتار گوینده بین ۱ تا ۳ برابر بدون تغییر زیر و بمی صدا! در حالت **`خودکار` (`Auto`)** اگر دوبله از تصویر عقب بیفتد، سرعت به نرمی بالا می‌رود تا بدون جا انداختن یا بریده شدن کلمات به ویدیو برسد.
- **زیرنویس زنده (Live Transcript)** همراه با کپی سریع
- **رابط کاربری فارسی کامل (راست‌به‌چپ)** + ۷ زبان دیگر

### آموزش نصب ۰ تا ۱۰۰ روی همه مرورگرها

#### مرحله ۱: دانلود فایل اکستنشن
1. وارد بخش [**Latest Release**](https://github.com/Unknown37841/DubAiEx/releases/latest) همین صفحه شو.
2. فایل **`DubAiEx-v1.4.0.zip`** را دانلود کن.
3. فایل زیپ را از حالت فشرده خارج (Extract) کن و در یک پوشه‌ی ثابت (مثلاً `Documents/DubAiEx`) نگه دار (بعد از نصب این پوشه را پاک نکن).

#### مرحله ۲: نصب در مرورگر دلخواه
1. آدرس زیر را در نوار آدرس مرورگرت باز کن:
   - **گوگل کروم (Chrome):** `chrome://extensions`
   - **مایکروسافت اج (Edge):** `edge://extensions`
   - **بریو (Brave):** `brave://extensions`
   - **اپرا (Opera / Opera GX):** `opera://extensions`
   - **ویوالدی (Vivaldi):** `vivaldi://extensions`
2. گزینه‌ی **Developer mode** (حالت توسعه‌دهنده) را روشن کن.
3. روی دکمه‌ی **Load unpacked** کلیک کن و پوشه‌ی اکسترکت‌شده (همان پوشه‌ای که داخلش فایل `manifest.json` هست) را انتخاب کن.
4. از آیکون پازل بالای مرورگر، **DubAiEx** را پین (Pin) کن تا همیشه در دسترس باشد.

#### مرحله ۳: دریافت API Key رایگان از گوگل
1. روی آیکون **DubAiEx** کلیک کن و دکمه‌ی **دریافت کلید ↗** (`Get API Key`) را بزن (یا به [aistudio.google.com/apikey](https://aistudio.google.com/apikey) برو).
2. با اکانت گوگل وارد شو و یک کلید بساز (`Create API key`).
3. کلید را در کادر اکستنشن وارد کن و **`+ افزودن`** را بزن.  
   *(نکته: اگر چند کلید بسازی و اضافه کنی، هنگام اتمام سهمیه‌ی هر کلید، اکستنشن خودکار سراغ کلید بعدی می‌رود!)*

#### مرحله ۴: شروع دوبله زنده
1. یک ویدیو در یوتیوب یا هر سایت دیگری پخش کن.
2. روی آیکون **DubAiEx** بزن، زبان مقصد (مثلاً فارسی) و صدای دلخواه (`🎭 خودکار`) را انتخاب کن.
3. دکمه‌ی **شروع دوبله زنده** را بزن و لذت ببر!

### 🔄 آموزش آپدیت کردن اکستنشن (بدون پاک شدن API Keyها)
برای اینکه هنگام آپدیت کردن به نسخه‌های جدیدتر، کلیدهای API و تنظیماتت پاک نشود:
1. نسخه‌ی جدید (`DubAiEx-vX.Y.Z.zip`) را از بخش [**Releases**](https://github.com/Unknown37841/DubAiEx/releases/latest) دانلود کن.
2. فایل‌های داخل زیپ را روی **همان پوشه‌ی قبلی** Extract و جایگزین (**Replace / Overwrite**) کن *(اکستنشن را از مرورگر Remove نکن!)*.
   - *(اگر با `git clone` نصب کرده‌ای، فقط دستور `git pull` را بزن.)*
3. وارد صفحه‌ی اکستنشن‌های مرورگرت شو (`chrome://extensions` یا `edge://extensions`).
4. روی آیکون رفرش (**Reload `↻`**) کنار کارت **DubAiEx** کلیک کن تا نسخه جدید بلافاصله فعال شود!

</div>

---

## 💖 Support & Donate

If **DubAiEx** saves you time and helps you learn or watch content in your language, you can support ongoing development:

- **EVM Wallet Address (Ethereum, Base, Polygon, BSC / BNB Smart Chain & all compatible EVM networks):**
  ```text
  0xe78becBFd5822e5972beE19D6De8ea437a852768
  ```
- **Supported Assets:** ETH, BNB, POL, USDC, USDT, and all popular EVM tokens.

---

## 📄 License

Released under the [MIT License](LICENSE).
