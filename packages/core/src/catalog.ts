/**
 * Content catalog: the single source of truth for cosmetics, achievements and
 * mission templates. `npm run gen:seed` writes these into the seed migration,
 * and a test asserts the migration never drifts from this file.
 * All artwork is original and drawn procedurally from these specs.
 */

export interface Requirement {
  level?: number;
  price?: number;
  achievement?: string;
}

export type BirdShape = 'round' | 'sleek' | 'chubby';
export type BirdAccessory =
  | 'none' | 'crest' | 'goggles' | 'crown' | 'mask' | 'horn' | 'antenna' | 'flame' | 'halo' | 'scarf' | 'bow' | 'headphones';
export type BirdPattern = 'plain' | 'stripes' | 'spots' | 'stars' | 'circuits' | 'pixel';

export interface BirdSkin {
  id: string;
  name: string;
  description: string;
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
  requirement: Requirement;
  sortOrder: number;
  look: {
    shape: BirdShape;
    body: number;
    belly: number;
    wing: number;
    beak: number;
    eye: number;
    accent: number;
    accessory: BirdAccessory;
    pattern: BirdPattern;
  };
}

export const BIRD_SKINS: BirdSkin[] = [
  { id: 'sunny', name: 'Sunny', description: 'A cheerful little flyer with a fluffy crest.', rarity: 'common', requirement: {}, sortOrder: 1,
    look: { shape: 'round', body: 0xffb627, belly: 0xfff1c1, wing: 0xff8a1f, beak: 0xff5a36, eye: 0x1d1b2f, accent: 0xff5a36, accessory: 'crest', pattern: 'plain' } },
  { id: 'bluebell', name: 'Bluebell', description: 'Quick, curious and always humming.', rarity: 'common', requirement: { level: 2 }, sortOrder: 2,
    look: { shape: 'sleek', body: 0x4f8cff, belly: 0xdbe8ff, wing: 0x2c5fd6, beak: 0xffc145, eye: 0x101828, accent: 0x90c2ff, accessory: 'crest', pattern: 'stripes' } },
  { id: 'mint', name: 'Mint Puff', description: 'Extra fluffy. Extra floaty. Not actually floatier.', rarity: 'common', requirement: { price: 150 }, sortOrder: 3,
    look: { shape: 'chubby', body: 0x5ee0b0, belly: 0xe9fff6, wing: 0x2fb487, beak: 0xff9f5a, eye: 0x173a32, accent: 0xff7aa8, accessory: 'bow', pattern: 'spots' } },
  { id: 'rosie', name: 'Rosie', description: 'Elegant wings and a stylish scarf.', rarity: 'rare', requirement: { level: 5 }, sortOrder: 4,
    look: { shape: 'sleek', body: 0xff7eb6, belly: 0xffe3f0, wing: 0xe2508f, beak: 0x2b2b44, eye: 0x2b2b44, accent: 0x7c4dff, accessory: 'scarf', pattern: 'plain' } },
  { id: 'captain', name: 'Captain Beak', description: 'Ace pilot. Never leaves the nest without goggles.', rarity: 'rare', requirement: { price: 400 }, sortOrder: 5,
    look: { shape: 'round', body: 0xe8453c, belly: 0xffe1c7, wing: 0xb3261e, beak: 0xffc145, eye: 0x1d1b2f, accent: 0x8a5a2b, accessory: 'goggles', pattern: 'plain' } },
  { id: 'shadow', name: 'Shadow', description: 'Silent, swift, unseen. Earned by scoring 50 in one run.', rarity: 'epic', requirement: { achievement: 'score_50' }, sortOrder: 6,
    look: { shape: 'sleek', body: 0x3b2a63, belly: 0x8f7cc4, wing: 0x23173f, beak: 0xff4d6d, eye: 0xfff7d6, accent: 0xff4d6d, accessory: 'mask', pattern: 'plain' } },
  { id: 'frosty', name: 'Frosty', description: 'Born in a snow globe. Wears headphones for the cold.', rarity: 'rare', requirement: { level: 10 }, sortOrder: 7,
    look: { shape: 'chubby', body: 0xd8f3ff, belly: 0xffffff, wing: 0x8fd3ff, beak: 0xff9f5a, eye: 0x1b3a57, accent: 0x5aa9ff, accessory: 'headphones', pattern: 'spots' } },
  { id: 'ember', name: 'Ember', description: 'A fiery spirit with a crest of living flame.', rarity: 'epic', requirement: { level: 15, price: 800 }, sortOrder: 8,
    look: { shape: 'sleek', body: 0xff5a1f, belly: 0xffd166, wing: 0xc81d25, beak: 0xffe066, eye: 0x2b0a0a, accent: 0xffd166, accessory: 'flame', pattern: 'stripes' } },
  { id: 'robo', name: 'Robo-Wren', description: 'Unit RW-7. Powered by sunshine and optimism.', rarity: 'epic', requirement: { price: 1200 }, sortOrder: 9,
    look: { shape: 'round', body: 0x9aa7b8, belly: 0xdfe6ee, wing: 0x627085, beak: 0xffb000, eye: 0x22e1ff, accent: 0x22e1ff, accessory: 'antenna', pattern: 'circuits' } },
  { id: 'royal', name: 'Royal Plume', description: 'Crowned for keeping a 7-day streak.', rarity: 'legendary', requirement: { achievement: 'streak_7' }, sortOrder: 10,
    look: { shape: 'chubby', body: 0xffd23f, belly: 0xfff6d6, wing: 0xe0a100, beak: 0xff6b35, eye: 0x2d1e00, accent: 0x9b5de5, accessory: 'crown', pattern: 'plain' } },
  { id: 'unicorn', name: 'Glimmer', description: 'Half bird, half dream, fully magical.', rarity: 'legendary', requirement: { level: 20, price: 1500 }, sortOrder: 11,
    look: { shape: 'round', body: 0xf5f0ff, belly: 0xffffff, wing: 0xc8b6ff, beak: 0xffb3c7, eye: 0x3a2a5d, accent: 0xff8ad8, accessory: 'horn', pattern: 'stars' } },
  { id: 'nebula', name: 'Nebula', description: 'Feathers full of distant galaxies.', rarity: 'legendary', requirement: { level: 30 }, sortOrder: 12,
    look: { shape: 'sleek', body: 0x2a1b5e, belly: 0x6a4cc2, wing: 0x150c38, beak: 0xffd166, eye: 0xffffff, accent: 0x7df9ff, accessory: 'halo', pattern: 'stars' } },
  { id: 'pixel', name: 'Bit Bird', description: 'An 8-bit legend. Earned by crossing 1,000 pipes.', rarity: 'epic', requirement: { achievement: 'pipes_1000' }, sortOrder: 13,
    look: { shape: 'round', body: 0x3ddc97, belly: 0xc7f9e3, wing: 0x1b9e6b, beak: 0xff9f1c, eye: 0x0b0b0b, accent: 0xff3864, accessory: 'none', pattern: 'pixel' } },
];

export type Skyline = 'hills' | 'mesas' | 'city' | 'peaks' | 'reef' | 'volcano' | 'planets';
export type PipeStyle = 'leafy' | 'stone' | 'neon' | 'ice' | 'coral' | 'basalt' | 'metal';
export type Ambient = 'pollen' | 'dust' | 'rain' | 'snow' | 'bubbles' | 'embers' | 'stars';

export interface Theme {
  id: string;
  name: string;
  description: string;
  requirement: Requirement;
  sortOrder: number;
  look: {
    skyTop: number;
    skyBottom: number;
    nightSkyTop: number;
    nightSkyBottom: number;
    far: number;
    mid: number;
    near: number;
    ground: number;
    groundTop: number;
    pipe: number;
    pipeDark: number;
    pipeLight: number;
    pipeAccent: number;
    pipeStyle: PipeStyle;
    skyline: Skyline;
    ambient: Ambient;
    night: boolean;
    cloud: number;
  };
}

export const THEMES: Theme[] = [
  { id: 'meadow', name: 'Sunny Meadow', description: 'Rolling hills, leafy towers and a warm breeze.', requirement: {}, sortOrder: 1,
    look: { skyTop: 0x5fb8ff, skyBottom: 0xc9ecff, nightSkyTop: 0x0b1a3a, nightSkyBottom: 0x27407a, far: 0x9bd3a6, mid: 0x6cc070, near: 0x3f9a4e, ground: 0xc98d4a, groundTop: 0x7bd35a,
      pipe: 0x4cbf56, pipeDark: 0x2e8a3b, pipeLight: 0x9ef08f, pipeAccent: 0xffe066, pipeStyle: 'leafy', skyline: 'hills', ambient: 'pollen', night: false, cloud: 0xffffff } },
  { id: 'canyon', name: 'Sunset Canyon', description: 'Glowing mesas under a peach sky.', requirement: { level: 3 }, sortOrder: 2,
    look: { skyTop: 0xff8a5b, skyBottom: 0xffd59e, nightSkyTop: 0x2a1033, nightSkyBottom: 0x6b2b4a, far: 0xe0846a, mid: 0xc4583f, near: 0x8f3a2c, ground: 0xb45a34, groundTop: 0xe8925a,
      pipe: 0xd9774a, pipeDark: 0x9c4a2a, pipeLight: 0xffb98a, pipeAccent: 0x6fd1c3, pipeStyle: 'stone', skyline: 'mesas', ambient: 'dust', night: false, cloud: 0xffe2cc } },
  { id: 'neon', name: 'Neon Night', description: 'A rain-slick city that never sleeps.', requirement: { price: 300 }, sortOrder: 3,
    look: { skyTop: 0x0d0628, skyBottom: 0x3a1361, nightSkyTop: 0x05020f, nightSkyBottom: 0x22093d, far: 0x2a1a5e, mid: 0x1c1145, near: 0x120a2e, ground: 0x1a1033, groundTop: 0xff3ea5,
      pipe: 0x1d1b4a, pipeDark: 0x0c0b24, pipeLight: 0x34f5ff, pipeAccent: 0xff3ea5, pipeStyle: 'neon', skyline: 'city', ambient: 'rain', night: true, cloud: 0x6b4fa8 } },
  { id: 'frost', name: 'Frost Peaks', description: 'Crisp air, snowy summits and crystal pillars.', requirement: { level: 8 }, sortOrder: 4,
    look: { skyTop: 0x7cc4ff, skyBottom: 0xeaf6ff, nightSkyTop: 0x0a1630, nightSkyBottom: 0x2b4d7a, far: 0xcfe3f5, mid: 0xa9c8e6, near: 0x7ea6cc, ground: 0xe9f3ff, groundTop: 0xffffff,
      pipe: 0x9fe3ff, pipeDark: 0x4ba3d6, pipeLight: 0xe8fbff, pipeAccent: 0xffffff, pipeStyle: 'ice', skyline: 'peaks', ambient: 'snow', night: false, cloud: 0xffffff } },
  { id: 'reef', name: 'Coral Lagoon', description: 'Sunbeams, bubbles and towering coral.', requirement: { price: 600 }, sortOrder: 5,
    look: { skyTop: 0x0f7fb3, skyBottom: 0x5fe0e6, nightSkyTop: 0x04223a, nightSkyBottom: 0x0b5170, far: 0x2aa6b8, mid: 0x1b8aa0, near: 0x116a80, ground: 0xf2d49b, groundTop: 0xffe7b8,
      pipe: 0xff7a8a, pipeDark: 0xd14a64, pipeLight: 0xffc2c9, pipeAccent: 0xffd166, pipeStyle: 'coral', skyline: 'reef', ambient: 'bubbles', night: false, cloud: 0xbff6ff } },
  { id: 'volcano', name: 'Ember Isle', description: 'Smouldering basalt and drifting embers.', requirement: { level: 18 }, sortOrder: 6,
    look: { skyTop: 0x2b0f1e, skyBottom: 0xb8402a, nightSkyTop: 0x140508, nightSkyBottom: 0x5a1a14, far: 0x4a1f2a, mid: 0x33141c, near: 0x1f0b10, ground: 0x2a1a1a, groundTop: 0xff6b1f,
      pipe: 0x3a2a2e, pipeDark: 0x1c1214, pipeLight: 0x6a5056, pipeAccent: 0xff7b1f, pipeStyle: 'basalt', skyline: 'volcano', ambient: 'embers', night: true, cloud: 0x5a3a3a } },
  { id: 'cosmos', name: 'Starfield', description: 'Fly among ringed planets and starlight.', requirement: { level: 28 }, sortOrder: 7,
    look: { skyTop: 0x05031a, skyBottom: 0x1b1450, nightSkyTop: 0x020110, nightSkyBottom: 0x0f0a33, far: 0x3d2f8f, mid: 0x2a2070, near: 0x1a1450, ground: 0x2c2a4a, groundTop: 0x8a7dff,
      pipe: 0x7d8bb0, pipeDark: 0x46526e, pipeLight: 0xd5def5, pipeAccent: 0x7df9ff, pipeStyle: 'metal', skyline: 'planets', ambient: 'stars', night: true, cloud: 0x3a3170 } },
];

export interface Trail {
  id: string;
  name: string;
  description: string;
  requirement: Requirement;
  sortOrder: number;
  look: { kind: 'none' | 'sparkle' | 'rainbow' | 'bubbles' | 'embers' | 'hearts' | 'stardust'; colors: number[] };
}

export const TRAILS: Trail[] = [
  { id: 'none', name: 'No Trail', description: 'Clean and classic.', requirement: {}, sortOrder: 1, look: { kind: 'none', colors: [] } },
  { id: 'sparkle', name: 'Sparkles', description: 'A twinkle behind every flap.', requirement: { level: 4 }, sortOrder: 2, look: { kind: 'sparkle', colors: [0xffffff, 0xfff3a0] } },
  { id: 'hearts', name: 'Hearts', description: 'Spread the love.', requirement: { price: 300 }, sortOrder: 3, look: { kind: 'hearts', colors: [0xff5c8a, 0xff9ec0] } },
  { id: 'bubbles', name: 'Bubbles', description: 'For veterans of 50 runs.', requirement: { achievement: 'games_50' }, sortOrder: 4, look: { kind: 'bubbles', colors: [0xbff6ff, 0x7fdcff] } },
  { id: 'rainbow', name: 'Rainbow', description: 'Leave a streak of colour.', requirement: { price: 500 }, sortOrder: 5,
    look: { kind: 'rainbow', colors: [0xff595e, 0xffca3a, 0x8ac926, 0x1982c4, 0x6a4c93] } },
  { id: 'embers', name: 'Embers', description: 'Hot on your tail.', requirement: { level: 12 }, sortOrder: 6, look: { kind: 'embers', colors: [0xff7b1f, 0xffd166, 0xff3d00] } },
  { id: 'stardust', name: 'Stardust', description: 'Shimmering cosmic dust.', requirement: { level: 25, price: 900 }, sortOrder: 7, look: { kind: 'stardust', colors: [0x7df9ff, 0xc8b6ff, 0xffffff] } },
];

export type StatMetric =
  | 'games_total' | 'pipes_total' | 'coins_collected_total' | 'best_score' | 'best_score_hardcore' | 'longest_run_ms'
  | 'streak_best' | 'daily_completed_total' | 'daily_perfect_total' | 'level';

export interface AchievementDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  metric: StatMetric;
  threshold: number;
  rewardCoins: number;
  rewardXp: number;
  sortOrder: number;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_flight', name: 'First Flight', description: 'Complete your first run.', icon: 'feather', metric: 'games_total', threshold: 1, rewardCoins: 20, rewardXp: 20, sortOrder: 1 },
  { id: 'score_10', name: 'Finding Rhythm', description: 'Score 10 in a single run.', icon: 'note', metric: 'best_score', threshold: 10, rewardCoins: 30, rewardXp: 40, sortOrder: 2 },
  { id: 'score_25', name: 'Sky Cadet', description: 'Score 25 in a single run.', icon: 'wing', metric: 'best_score', threshold: 25, rewardCoins: 60, rewardXp: 80, sortOrder: 3 },
  { id: 'score_50', name: 'Sky Ace', description: 'Score 50 in a single run.', icon: 'star', metric: 'best_score', threshold: 50, rewardCoins: 120, rewardXp: 150, sortOrder: 4 },
  { id: 'score_100', name: 'Legend of the Gaps', description: 'Score 100 in a single run.', icon: 'crown', metric: 'best_score', threshold: 100, rewardCoins: 300, rewardXp: 400, sortOrder: 5 },
  { id: 'pipes_100', name: 'Pipe Explorer', description: 'Cross 100 pipes in total.', icon: 'pipe', metric: 'pipes_total', threshold: 100, rewardCoins: 40, rewardXp: 50, sortOrder: 6 },
  { id: 'pipes_1000', name: 'Pipe Veteran', description: 'Cross 1,000 pipes in total.', icon: 'pipe', metric: 'pipes_total', threshold: 1000, rewardCoins: 150, rewardXp: 200, sortOrder: 7 },
  { id: 'pipes_10000', name: 'Pipe Master', description: 'Cross 10,000 pipes in total.', icon: 'pipe', metric: 'pipes_total', threshold: 10000, rewardCoins: 600, rewardXp: 800, sortOrder: 8 },
  { id: 'games_50', name: 'Dedicated', description: 'Play 50 runs.', icon: 'repeat', metric: 'games_total', threshold: 50, rewardCoins: 60, rewardXp: 80, sortOrder: 9 },
  { id: 'games_250', name: 'Relentless', description: 'Play 250 runs.', icon: 'repeat', metric: 'games_total', threshold: 250, rewardCoins: 200, rewardXp: 250, sortOrder: 10 },
  { id: 'coins_500', name: 'Treasure Hunter', description: 'Collect 500 coins from the sky.', icon: 'coin', metric: 'coins_collected_total', threshold: 500, rewardCoins: 80, rewardXp: 100, sortOrder: 11 },
  { id: 'survive_60', name: 'Endurance', description: 'Survive 60 seconds in a single run.', icon: 'clock', metric: 'longest_run_ms', threshold: 60000, rewardCoins: 50, rewardXp: 60, sortOrder: 12 },
  { id: 'survive_180', name: 'Marathon Flyer', description: 'Survive 3 minutes in a single run.', icon: 'clock', metric: 'longest_run_ms', threshold: 180000, rewardCoins: 200, rewardXp: 250, sortOrder: 13 },
  { id: 'streak_3', name: 'Habit Forming', description: 'Play 3 days in a row.', icon: 'flame', metric: 'streak_best', threshold: 3, rewardCoins: 50, rewardXp: 60, sortOrder: 14 },
  { id: 'streak_7', name: 'Week Warrior', description: 'Play 7 days in a row.', icon: 'flame', metric: 'streak_best', threshold: 7, rewardCoins: 150, rewardXp: 200, sortOrder: 15 },
  { id: 'hardcore_20', name: 'Hardened', description: 'Score 20 in Hardcore mode.', icon: 'skull', metric: 'best_score_hardcore', threshold: 20, rewardCoins: 120, rewardXp: 150, sortOrder: 16 },
  { id: 'daily_finish', name: 'Daily Finisher', description: 'Finish a Daily Challenge course.', icon: 'flag', metric: 'daily_completed_total', threshold: 1, rewardCoins: 50, rewardXp: 60, sortOrder: 17 },
  { id: 'daily_perfect', name: 'Three Stars', description: 'Earn all three stars on a Daily Challenge.', icon: 'stars', metric: 'daily_perfect_total', threshold: 1, rewardCoins: 100, rewardXp: 120, sortOrder: 18 },
  { id: 'level_10', name: 'Rising Star', description: 'Reach player level 10.', icon: 'up', metric: 'level', threshold: 10, rewardCoins: 100, rewardXp: 0, sortOrder: 19 },
  { id: 'level_25', name: 'Sky Veteran', description: 'Reach player level 25.', icon: 'up', metric: 'level', threshold: 25, rewardCoins: 300, rewardXp: 0, sortOrder: 20 },
];

export type MissionMetric = 'pipes' | 'coins' | 'runs' | 'score_single' | 'survive_single' | 'daily_finish' | 'days_played';

export interface MissionTemplate {
  id: string;
  period: 'daily' | 'weekly';
  metric: MissionMetric;
  mode: string | null;
  title: string; // uses {n}
  minTarget: number;
  maxTarget: number;
  baseCoins: number;
  coinsPerUnit: number;
  baseXp: number;
  xpPerUnit: number;
  weight: number;
}

export const MISSION_TEMPLATES: MissionTemplate[] = [
  { id: 'd_pipes', period: 'daily', metric: 'pipes', mode: null, title: 'Cross {n} pipes', minTarget: 10, maxTarget: 120, baseCoins: 10, coinsPerUnit: 0.6, baseXp: 20, xpPerUnit: 1, weight: 3 },
  { id: 'd_score', period: 'daily', metric: 'score_single', mode: null, title: 'Score {n} in a single run', minTarget: 5, maxTarget: 60, baseCoins: 15, coinsPerUnit: 2, baseXp: 25, xpPerUnit: 3, weight: 3 },
  { id: 'd_survive', period: 'daily', metric: 'survive_single', mode: null, title: 'Survive {n} seconds in one run', minTarget: 15, maxTarget: 150, baseCoins: 15, coinsPerUnit: 0.6, baseXp: 25, xpPerUnit: 1, weight: 2 },
  { id: 'd_runs', period: 'daily', metric: 'runs', mode: null, title: 'Play {n} runs', minTarget: 3, maxTarget: 8, baseCoins: 10, coinsPerUnit: 4, baseXp: 15, xpPerUnit: 5, weight: 2 },
  { id: 'd_coins', period: 'daily', metric: 'coins', mode: 'coin_rush', title: 'Collect {n} coins in Coin Rush', minTarget: 10, maxTarget: 80, baseCoins: 10, coinsPerUnit: 0.8, baseXp: 20, xpPerUnit: 1, weight: 2 },
  { id: 'd_hardcore', period: 'daily', metric: 'pipes', mode: 'hardcore', title: 'Cross {n} pipes in Hardcore', minTarget: 3, maxTarget: 40, baseCoins: 15, coinsPerUnit: 2, baseXp: 25, xpPerUnit: 3, weight: 1 },
  { id: 'd_daily', period: 'daily', metric: 'daily_finish', mode: 'daily', title: "Finish today's Daily Challenge", minTarget: 1, maxTarget: 1, baseCoins: 40, coinsPerUnit: 0, baseXp: 60, xpPerUnit: 0, weight: 2 },
  { id: 'w_pipes', period: 'weekly', metric: 'pipes', mode: null, title: 'Cross {n} pipes this week', minTarget: 100, maxTarget: 900, baseCoins: 60, coinsPerUnit: 0.3, baseXp: 100, xpPerUnit: 0.5, weight: 3 },
  { id: 'w_score', period: 'weekly', metric: 'score_single', mode: null, title: 'Reach a score of {n}', minTarget: 10, maxTarget: 120, baseCoins: 60, coinsPerUnit: 3, baseXp: 100, xpPerUnit: 4, weight: 2 },
  { id: 'w_runs', period: 'weekly', metric: 'runs', mode: null, title: 'Play {n} runs this week', minTarget: 15, maxTarget: 60, baseCoins: 50, coinsPerUnit: 2, baseXp: 80, xpPerUnit: 3, weight: 2 },
  { id: 'w_coins', period: 'weekly', metric: 'coins', mode: 'coin_rush', title: 'Collect {n} coins in Coin Rush', minTarget: 60, maxTarget: 400, baseCoins: 50, coinsPerUnit: 0.4, baseXp: 80, xpPerUnit: 0.6, weight: 2 },
  { id: 'w_survival', period: 'weekly', metric: 'survive_single', mode: 'survival', title: 'Survive {n} seconds in Survival', minTarget: 30, maxTarget: 240, baseCoins: 60, coinsPerUnit: 0.8, baseXp: 100, xpPerUnit: 1, weight: 2 },
  { id: 'w_days', period: 'weekly', metric: 'days_played', mode: null, title: 'Play on {n} different days', minTarget: 3, maxTarget: 6, baseCoins: 60, coinsPerUnit: 15, baseXp: 100, xpPerUnit: 20, weight: 2 },
  { id: 'w_daily', period: 'weekly', metric: 'daily_finish', mode: 'daily', title: 'Finish {n} Daily Challenges', minTarget: 2, maxTarget: 5, baseCoins: 60, coinsPerUnit: 25, baseXp: 100, xpPerUnit: 30, weight: 1 },
];

export function missionReward(t: Pick<MissionTemplate, 'baseCoins' | 'coinsPerUnit' | 'baseXp' | 'xpPerUnit'>, target: number) {
  return {
    coins: Math.round(t.baseCoins + t.coinsPerUnit * target),
    xp: Math.round(t.baseXp + t.xpPerUnit * target),
  };
}

export function missionTitle(title: string, target: number): string {
  return title.replace('{n}', String(target));
}

export type CosmeticKind = 'bird' | 'theme' | 'trail';
export function findCosmetic(kind: CosmeticKind, id: string): BirdSkin | Theme | Trail | undefined {
  const list = kind === 'bird' ? BIRD_SKINS : kind === 'theme' ? THEMES : TRAILS;
  return (list as Array<BirdSkin | Theme | Trail>).find((x) => x.id === id);
}
