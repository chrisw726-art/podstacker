Key grounding notes

Root layout: app/_layout.tsx

App shell (header + tabs row): src/components/AppShell.tsx

Tab routes live in: app/(tabs)/

Mini player is mounted in: app/(tabs)/_layout.tsx

Player system: src/state/player.tsx

Pin system: src/state/pins.tsx

Theme system: src/theme/*

Directory adapters: src/lib/directories/apple.ts, podcastIndex.ts

Non-tab screens: podcast detail, episode detail, now playing, settings


podstacker/
├─ .gitignore
├─ app.json
├─ package.json
├─ package-lock.json
├─ HOW_TO_COMMIT.md
├─ PodStacker_README.md
├─ PodStacker_MVP.md
├─ PodStacker_DESIGN.md
├─ PodStacker_DASHBOARD.md
├─ PodStacker_CONSOLE.md
├─ PodStacker_UI_MOTION.md

├─ app/
│  ├─ _layout.tsx
│  ├─ index.tsx
│  ├─ +html.tsx
│  ├─ +not-found.tsx
│  ├─ modal.tsx
│  ├─ settings.tsx
│  │
│  ├─ (tabs)/
│  │  ├─ _layout.tsx
│  │  ├─ library.tsx
│  │  ├─ search.tsx
│  │  └─ downloads.tsx
│  │
│  ├─ podcast/
│  │  └─ [podcastId]/
│  │     └─ index.tsx
│  │
│  ├─ episode/
│  │  └─ [episodeId]/
│  │     └─ index.tsx
│  │
│  └─ nowplaying/
│     └─ index.tsx

├─ assets/
│  └─ branding/
│     └─ podstacker-logo.png

├─ src/
│  ├─ components/
│  │  ├─ AppShell.tsx
│  │  ├─ MiniPlayer.tsx
│  │  ├─ PinModal.tsx
│  │  └─ (other presentational components)
│  │
│  ├─ lib/
│  │  ├─ rss.ts
│  │  ├─ storage.ts
│  │  └─ directories/
│  │     ├─ apple.ts
│  │     └─ podcastIndex.ts
│  │
│  ├─ state/
│  │  ├─ library.ts
│  │  ├─ search.ts
│  │  ├─ downloads.ts
│  │  ├─ settings.ts
│  │  ├─ player.tsx
│  │  └─ pins.tsx
│  │
│  ├─ theme/
│  │  ├─ ThemeProvider.tsx
│  │  └─ themes.ts
│  │
│  └─ types/
│     └─ podcast.ts


