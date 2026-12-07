# Certificate Games

Arcade games for professional certification exams. Each exam is a cabinet, each exam domain is a stage, and every outcome in a game comes from a real rule of the services the exam covers.

**Playable now:** SAA-C03 · *Breach* · Domain 2 (Design Resilient Architectures): three missions.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # rules-engine tests (Vitest)
npm run build    # static site in dist/
```

## Deploy on Cloudflare Pages (free)

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → pick `arvindsoni2/Certificate_Games`.
2. Framework preset **None**. Build command `npm run build`. Build output directory `dist`.
3. Save and deploy. Every push to `main` redeploys, and every pull request gets its own preview URL.

The site is fully static. Progress and high scores are saved in the browser, so no database is needed yet.

## Layout

```
index.html                      Arcade Hall (homepage)
saa-c03/breach/index.html       Breach game page
src/hall/                       Homepage script and styles
src/games/breach/engine.ts      Pure, deterministic rules engine
src/games/breach/missions.ts    Authored missions (threats per turn, budgets, par)
src/games/breach/rules.ts       Exam rules shown as rule cards, with AWS doc links
src/games/breach/main.ts        UI, animation and input
src/shared/                     Arcade styles, chiptune audio, local progress
tests/                          Engine tests
docs/design/                    Game design notes and sources
```

Not affiliated with AWS, GitHub, HashiCorp or any exam provider.
