# Hackathon checklist: where each requirement lives

Theme: **a playable game with AI at its core.** The game itself stays simple: tap to fly through the
gaps. The work goes into the AI. It has three parts: **CIRRUS**, an AI rival that plans its flight by
simulating the real game physics; the **AI Game Brain**, which measures how you play; and the
adaptive systems the Brain drives (CIRRUS's strength, Evolve mode's difficulty, coach tips).

| # | Requirement | In the game | Where in the code |
| --- | --- | --- | --- |
| 1 | **Concept and theme** (must) | *The Great Sky Race*: you are Sunny, racing CIRRUS, a self-taught robot bird, across six worlds to win the Sky Crown. Shown on the welcome screen and in every level's intro. | [Story.tsx](../apps/web/src/screens/Story.tsx), [levels.ts](../packages/core/src/levels.ts) |
| 2 | **Objective** (must) | Reach the finish line of each level; clear all 6 to win the Sky Crown. Versus: score more points than CIRRUS over 40 pipes. | `HowToPlay` in [Story.tsx](../apps/web/src/screens/Story.tsx) |
| 3 | **Player mode** (must) | **Human vs AI**: CIRRUS races you on the same course in every Story level, flying ahead of you while it leads on points and behind you when you overtake, and head-to-head in **Versus AI** (Easier / Matched to me / Harder). | [rival.ts](../packages/core/src/rival.ts), [GameScene.ts](../apps/web/src/game/GameScene.ts) |
| 4 | **Levels, each harder** (must) | 6 levels, from Meadow Takeoff to Volcano Crown. Each one is longer (10 → 30 pipes), faster, has tighter gaps and a smarter CIRRUS, and adds a twist (moving gaps, speed-up, deadly ceiling, shrinking gaps). Levels unlock in order. A test proves each level is harder than the one before and can be finished. | `LEVELS` in [levels.ts](../packages/core/src/levels.ts), [levels-rival.test.ts](../packages/core/test/levels-rival.test.ts) |
| 5 | **Lives** (must) | 3 lives. A crash costs one; you respawn in the next gap, blinking and safe for 1.5 s. Hearts in the HUD. Hardcore mode has one life. | `die()` / `respawn()` in [sim.ts](../packages/core/src/sim.ts) |
| 6 | **Scoring** (must) | +10 per pipe, +5 per coin value, +25 per life left at the finish; the HUD shows your points vs CIRRUS live. Stars: finish, beat CIRRUS, lose no lives. Coins and XP rewards. | `duelPoints` in [rival.ts](../packages/core/src/rival.ts), `levelStars` in [levels.ts](../packages/core/src/levels.ts) |
| 7 | **Win and lose conditions** (must) | Win: cross the finish line (Story), or out-score CIRRUS (Versus). Lose: last life lost before the finish. Results show **LEVEL COMPLETE / YOU WIN / GAME OVER / CIRRUS WINS** with a points table. The server decides the outcome by re-flying CIRRUS from the same seed. | `judgeDuel` in [levels.ts (server)](../apps/server/src/services/levels.ts), `DuelBanner` in [Play.tsx](../apps/web/src/screens/Play.tsx) |
| 8 | **Replay or restart** (must) | Results screen: **Next level**, **Replay level (beat your best)**, **Try again**, **Rematch**; Restart from the pause menu; best points per level saved and shown on the Levels screen. | [Play.tsx](../apps/web/src/screens/Play.tsx), `level_progress` table in [migration 4](../supabase/migrations/20261211000004_story_versus.sql) |
| 9 | **Mobile-friendly** (must) | Tap anywhere to flap; large buttons; layouts tested at phone size (375 × 812); the game fills phone screens without letterboxing; deploys as a single Vercel link. | [controller.ts](../apps/web/src/game/controller.ts), [styles.css](../apps/web/src/styles.css) |
| 10 | **AI integration** (must) | **Smart opponent:** CIRRUS looks ahead by simulating the real physics, searching possible flap sequences and rejecting any that would cost a life. Stronger levels look further ahead, check more futures and misjudge fewer gaps. **Adaptive difficulty:** the AI Game Brain rates your skill from your runs; CIRRUS adapts to it (up to 12 points sharper, at most 4 easier, so levels stay in order and every race is a fight) and so does Evolve mode. **AI coach:** a tip after each run based on how you crashed (optionally polished by Claude). | [rival.ts](../packages/core/src/rival.ts), [ai.ts](../packages/core/src/ai.ts), [brain.ts](../apps/server/src/services/brain.ts), [llm.ts](../apps/server/src/llm.ts) |
| 11 | **Instructions** (must) | **Welcome / How to play** screen opens on the first visit, with the story, objective, controls (tap / click / Space, pause), lives, scoring, win/lose and how the AI works. Reachable any time from Home and the Levels screen. | `HowToPlay` in [Story.tsx](../apps/web/src/screens/Story.tsx) |
| 12 | Timer (optional, done) | Run timer in the HUD (game time; it stops while paused); run duration on every result. | [Play.tsx](../apps/web/src/screens/Play.tsx) |
| 13 | Rewards and power-ups (optional, done) | **Hearts** (extra life) appear from level 2; coins and gems; first-clear, beat-CIRRUS and flawless bonuses; unlockable birds, worlds and trails; achievements, missions, streaks. | heart spawns in [sim.ts](../packages/core/src/sim.ts), `applyDuel` in [levels.ts (server)](../apps/server/src/services/levels.ts) |

## How CIRRUS thinks

- Every few frames, CIRRUS copies the real game state and searches ahead: flap now or not, then again,
  and so on. It rejects any future where it would lose a life and prefers flights that keep it near its
  chosen spot in the next gap.
- Its **skill** (0–100%) sets how far ahead it looks (0.25–0.8 s), how many futures it may check per
  decision (about 40–260), how often it re-plans, how precisely it aims, and how often it misjudges a
  gap (about 1 in 5 at the lowest skill, almost never at the top).
- It's deterministic: the same course and skill always produce the same flight. That is how the server
  can re-fly the race to check every result.
- The Levels screen and the start of each run show CIRRUS's strength, how it was adapted to you, and a
  plain-language description of how it thinks.

## Suggested 4-minute demo

1. Open the link on a phone. The welcome screen shows the story and rules. Tap **Start the Sky Race**.
2. Level 1: point out the hearts (lives), timer, the live **You vs CIRRUS** points, and CIRRUS flying
   ahead of you while it leads. Overtake it on points and it drops behind you. Crash once to show losing a life and respawning.
3. Finish: **LEVEL COMPLETE**, the points table against CIRRUS, stars, **Next level**.
4. Levels screen: locked levels, each CIRRUS stronger, and the "AI-measured skill" line.
5. **Versus AI** on *Harder*: a head-to-head on points.
6. **Stats & AI**: the AI Game Brain's analysis and the coach tip.

## Checks

```powershell
npm test
```

```powershell
npm run typecheck
```

```powershell
node scripts/build-vercel.mjs
```
