# Code Breaker AI

A colour-code deduction game: the AI hides a four-colour code, you guess it
in ten tries and read the black and white feedback pegs. Play against a
built-in dealer or let your own AI set the secret code.

**Live:** https://jctansg.github.io/codebreaker-ai/

## Features
- Classic code breaking — six colours, four slots, duplicates allowed, ten
  guesses per code, keys 1–6 or tap to play
- Instant black/white feedback after every guess, full guess history
- Optional AI code-setter on any OpenAI-compatible endpoint (BYOK): every
  reply is validated against the six colours — an invalid code is refused
  and the model is re-asked, then a local dealer takes over
- Works as a PWA — installable and cached for offline play
- Twelve languages, picked from the language selector in the topbar

## Languages

English, 中文, हिन्दी, Español, Français, Bahasa Indonesia, Português, Русский, العربية, 日本語, 한국어, Tiếng Việt — pick a language
in the topbar.

## Play

- Works instantly against the built-in local dealer — no setup needed
- Optional AI opponent: OpenAI-compatible endpoint in settings; every code
  reply is validated (invalid codes are refused and the model re-asked)
- Settings stay in this browser's localStorage (`codebreaker-ai.v1`)

## Run locally

Any static server from the repo root or this folder:

```bash
python3 -m http.server 8000
# → http://localhost:8000/codebreaker-ai/index.html
```

## Structure

```
codebreaker-ai/
├── index.html … vn.html   # one page per language
├── style.css              # all styles
├── app.js                 # game logic + AI calls (ES module)
├── i18n.js                # dictionaries + t()/applyStaticI18n()
├── sw.js                  # service worker (PWA offline cache)
├── manifest.webmanifest   # PWA manifest
└── icon.svg / og-image.png
```

## License

MIT
