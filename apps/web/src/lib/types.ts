/** Shapes returned by the API (see apps/server/src/services). */
import type { DailyObjective, ModeConfig, ModeId, DifficultyParams, SurvivalPhase } from '@flappy/core';

export interface Settings {
  musicVolume: number;
  sfxVolume: number;
  reducedMotion: boolean;
  aiCoach: boolean;
  showGhost: boolean;
  haptics: boolean;
  dayNightCycle: boolean;
}

export interface LevelProgress {
  level: number;
  current: number;
  needed: number;
  ratio: number;
}

export interface AiSummary {
  skill: number;
  tier: string;
  difficulty: DifficultyParams | null;
  intensity: number;
  explanation: string[] | null;
  insights: string[] | null;
  runsAnalysed: number;
  updatedAt: string | null;
}

export interface Bundle {
  profile: {
    id: string;
    displayName: string;
    avatarId: string;
    isGuest: boolean;
    xp: number;
    level: number;
    levelProgress: LevelProgress;
    coins: number;
    selected: { bird: string; theme: string; trail: string };
    settings: Settings;
    createdAt: string;
  };
  stats: {
    gamesTotal: number;
    pipesTotal: number;
    bestScore: number;
    bestByMode: Record<string, number>;
    averageScore: number;
    coinsCollectedTotal: number;
    coinsEarnedTotal: number;
    totalDurationMs: number;
    longestRunMs: number;
    totalFlaps: number;
    dailyCompletedTotal: number;
    dailyPerfectTotal: number;
    lastPlayedAt: string | null;
  };
  streak: { current: number; best: number; lastPlayDate: string | null; playedToday: boolean };
  inventory: Array<{ kind: 'bird' | 'theme' | 'trail'; id: string; source: string; acquiredAt: string }>;
  achievements: Array<{ id: string; unlockedAt: string }>;
  ai: AiSummary | null;
  isAdmin: boolean;
  adminRole: string | null;
  serverTime: string;
  resets: { daily: string; weekly: string };
}

export interface CatalogItem {
  id: string;
  name: string;
  description: string;
  rarity?: string;
  required_level: number;
  price: number;
  required_achievement: string | null;
  sort_order: number;
}

export interface AchievementRow {
  id: string;
  name: string;
  description: string;
  icon: string;
  metric: string;
  threshold: number;
  reward_coins: number;
  reward_xp: number;
  sort_order: number;
}

export interface ModeEntry {
  id: ModeId;
  name: string;
  tagline: string;
  description: string;
  ranked: boolean;
  enabled: boolean;
  config: ModeConfig;
}

export interface AppConfig {
  modes: ModeEntry[];
  daily: { day: string; name: string; courseLength: number; objectives: DailyObjective[] };
  levels: LevelSummary[];
  difficultyLimits: Record<string, { min: number; max: number }>;
  catalog: { birds: CatalogItem[]; themes: CatalogItem[]; trails: CatalogItem[]; achievements: AchievementRow[]; missions: unknown[] };
  auth: { mode: 'local' | 'supabase' };
  serverTime: string;
  resets: { daily: string; weekly: string; timezone: string };
}

export interface StartRunResponse {
  sessionId: string;
  mode: ModeId;
  seed: number;
  config: ModeConfig;
  difficulty: DifficultyParams | null;
  explanation: string[] | null;
  status: string;
  startedAt: string;
  daily: { day: string; name: string; courseLength: number; objectives: DailyObjective[] } | null;
  level: number | null;
}

export interface LevelSummary {
  level: number;
  name: string;
  theme: string;
  story: string;
  goal: number;
  twist: string;
  rival: { name: string; skill: number; brain: string };
}

export interface LevelProgress extends LevelSummary {
  rival: { name: string; skill: number; baseSkill: number; brain: string };
  unlocked: boolean;
  cleared: boolean;
  stars: number;
  bestPoints: number;
  bestScore: number;
  attempts: number;
  beatRival: boolean;
  clearedAt: string | null;
}

export interface LevelsResponse {
  playerSkill: number | null;
  unlockedUpTo: number;
  totalStars: number;
  maxStars: number;
  levels: LevelProgress[];
}

export interface PointsBreakdown {
  pipes: number;
  coins: number;
  lives: number;
  total: number;
}

export interface DuelOutcome {
  result: 'win' | 'lose' | 'draw';
  cleared: boolean;
  beatRival: boolean;
  flawless: boolean;
  stars: number | null;
  points: number;
  breakdown: PointsBreakdown;
  livesLost: number;
  livesLeft: number;
  rival: { name: string; skill: number; points: number; score: number; coinValue: number; livesLost: number; completed: boolean; breakdown: PointsBreakdown };
}

export interface Grant {
  label: string;
  coins: number;
  xp: number;
  type: string;
}

export interface SubmitResponse {
  resultId: string;
  sessionId: string;
  status: 'valid' | 'suspicious';
  reviewMessage: string | null;
  mode: ModeId;
  score: number;
  coinsCollected: number;
  coinValue: number;
  durationMs: number;
  flaps: number;
  endReason: string;
  completed: boolean;
  stars: number | null;
  starObjectives: boolean[] | null;
  newBest: boolean;
  previousBest: number;
  rewards: { coins: number; xp: number; granted: Grant[]; capped: boolean; notes: string[] };
  level: { before: number; after: number };
  achievements: Array<{ id: string; name: string; rewardCoins: number; rewardXp: number }>;
  unlocks: Array<{ kind: string; id: string; name: string }>;
  missions: Array<{ id: string; title: string; progress: number; target: number; completed: boolean }>;
  streak: { current: number; best: number; bonus: { coins: number; xp: number } | null } | null;
  balance: { coins: number; xp: number; level: number };
  coachTip: { tip: string; basis: string; polished: boolean } | null;
  coachEnabled: boolean;
  duplicate?: boolean;
  storyLevel?: number | null;
  livesLost?: number;
  livesLeft?: number;
  outcome?: DuelOutcome | null;
  nextLevelUnlocked?: number | null;
}

export interface Mission {
  id: string;
  missionId: string;
  period: 'daily' | 'weekly';
  periodKey: string;
  title: string;
  target: number;
  progress: number;
  rewardCoins: number;
  rewardXp: number;
  completedAt: string | null;
  claimedAt: string | null;
  metric: string;
  mode: string | null;
}

export interface MissionsResponse {
  daily: Mission[];
  weekly: Mission[];
  resets: { daily: string; weekly: string };
  timezone: string;
}

export interface LeaderboardResponse {
  board: string;
  mode: string;
  period: string;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  entries: Array<{ rank: number; displayName: string; avatarId: string; level: number; score: number; achievedAt: string; isMe: boolean }>;
  me: { rank: number; score: number; achievedAt: string } | null;
}

export interface AiProfile {
  skill: number;
  tier: string;
  analysis: {
    attempts: number;
    bestScore: number;
    averageScore: number;
    recentAverage: number;
    previousAverage: number;
    improvement: number;
    averageSurvivalMs: number;
    longestSurvivalMs: number;
    pipeAccuracy: number;
    deathBreakdown: Record<string, number>;
    dominantDeath: string | null;
    entryBias: number;
    entrySpread: number;
    retryGapMinutes: number | null;
  };
  difficulty: DifficultyParams;
  intensity: number;
  explanation: string[];
  insights: string[];
  updatedAt: string;
}

export interface Dashboard {
  stats: Bundle['stats'];
  streak: Bundle['streak'];
  level: LevelProgress;
  ai: AiProfile;
  recent: Array<{ mode: string; score: number; durationMs: number; coinValue: number; endReason: string; at: string }>;
  perDay: Array<{ day: string; runs: number; best: number; avg: number; pipes: number }>;
  byMode: Array<{ mode: string; runs: number; best: number; avg: number; longest: number }>;
  deaths: Record<string, number>;
}

export interface HistoryResponse {
  items: Array<{
    id: string;
    mode: string;
    score: number;
    coinValue: number;
    durationMs: number;
    endReason: string;
    completed: boolean;
    stars: number | null;
    newBest: boolean;
    status: string;
    coachTip: string | null;
    rewardCoins: number;
    rewardXp: number;
    createdAt: string;
  }>;
  nextCursor: string | null;
}

export interface UnlockResponse {
  ok: boolean;
  alreadyOwned: boolean;
  coins: number;
  spent?: number;
}

export type { SurvivalPhase };
