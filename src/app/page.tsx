'use client';

import React, { useEffect, useState, useMemo, useRef } from 'react';
import { supabase } from './lib/supabase';
import {
  buildAnalytics,
  formatDateUK,
  getLeagueForScore,
  LEAGUE_TIERS,
  MatchSession,
  Player,
  ScoreEntry,
} from './lib/lowball';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import {
  Trophy,
  PlusCircle,
  TrendingDown,
  User,
  Calendar,
  ShieldCheck,
  X,
  Copy,
  Check,
  ChevronLeft,
  ChevronRight,
  Flame,
  Award,
  Sparkles,
  Crown,
  Trash2,
  Pencil,
  Swords,
  ArrowUpDown,
  Info,
  Target,
  Zap,
  AlertTriangle,
  Activity,
  RefreshCw,
} from 'lucide-react';

// Season 2+ (Jan 2027 onward) applies the -1 pt penalty for 550+ scores
const ENABLE_550_PENALTY = true;
const DANGER_ZONE_SCORE = 550;

// Season 2+ (Jan 2027 onward) applies a 65% dampened handicap updated twice per month
// (1st of the month from previous season, 16th of the month from days 1–15 of current season).
const HANDICAP_DAMPENING = 0.65;

// Season 1 runs from the very first game (including Nov 2026) through the end of Dec 2026.
// From Jan 2027 onward, each calendar month is its own season (Season 2 = Jan 2027, Season 3 = Feb 2027, etc.).
function getSeasonKey(dateStr: string): string {
  const ym = dateStr.slice(0, 7); // YYYY-MM
  if (ym <= '2026-12') return '2026-S1';
  return ym;
}

function getSeasonNumber(seasonKey: string): number {
  if (seasonKey === '2026-S1') return 1;
  const [y, m] = seasonKey.split('-').map(Number);
  if (!y || !m) return 1;
  return (y - 2027) * 12 + m + 1;
}

function formatSeasonLabel(seasonKey: string): string {
  if (seasonKey === 'ALL') return 'All-Time Archive';
  if (seasonKey === '2026-S1') return 'Season 1 (Nov–Dec 2026)';
  const [year, month] = seasonKey.split('-').map(Number);
  if (!year || !month) return seasonKey;
  const mLabel = new Date(year, month - 1, 1).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
  });
  return `Season ${getSeasonNumber(seasonKey)} (${mLabel})`;
}

function formatSeasonShortLabel(seasonKey: string): string {
  if (seasonKey === 'ALL') return 'All-Time';
  return `Season ${getSeasonNumber(seasonKey)}`;
}

function isNewRulesSeason(seasonKey: string): boolean {
  return seasonKey !== '2026-S1' && seasonKey >= '2027-01';
}

// Returns true when dateStr is the final calendar day of its month/season
// (e.g., 2026-12-31 for Season 1, 2027-01-31 for Season 2, 2027-02-28 for Season 3, etc.)
function isLastDayOfSeason(dateStr: string): boolean {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3) return false;
  const [y, m, d] = parts;
  if (!y || !m || !d) return false;
  const lastDay = new Date(y, m, 0).getDate();
  return d === lastDay;
}

function getPrevSeasonKey(seasonKey: string): string {
  if (seasonKey <= '2027-01') return '2026-S1';
  const [y, m] = seasonKey.split('-').map(Number);
  if (!y || !m) return '2026-S1';
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// Compute each player's locked handicap stroke deduction for a given dateStr.
// Season 1 is always 0. Season 2+ updates on the 1st (from prev season) and 16th (from days 1–15 of current month).
function computeHandicapsForDate(
  players: Player[],
  allSessions: MatchSession[],
  dateStr: string
): Record<string, number> {
  const zeroMap: Record<string, number> = {};
  for (const p of players) zeroMap[p.id] = 0;

  if (!dateStr) return zeroMap;
  const seasonKey = getSeasonKey(dateStr);
  if (!isNewRulesSeason(seasonKey)) return zeroMap;

  const ym = dateStr.slice(0, 7);
  const day = Number(dateStr.slice(8, 10));
  const prevKey = getPrevSeasonKey(seasonKey);

  const primaryWindow =
    day <= 15
      ? allSessions.filter((s) => getSeasonKey(s.played_date) === prevKey)
      : allSessions.filter(
          (s) => s.played_date >= `${ym}-01` && s.played_date <= `${ym}-15`
        );

  const fallbackWindow = allSessions.filter(
    (s) => getSeasonKey(s.played_date) === prevKey
  );

  const avgByPlayer: Record<string, number | null> = {};
  for (const p of players) {
    let scores = primaryWindow
      .map((s) => s.scoresByPlayer[p.id]?.score)
      .filter((v): v is number => v !== undefined);
    if (scores.length === 0) {
      scores = fallbackWindow
        .map((s) => s.scoresByPlayer[p.id]?.score)
        .filter((v): v is number => v !== undefined);
    }
    avgByPlayer[p.id] =
      scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  }

  const validAvgs = Object.values(avgByPlayer).filter((v): v is number => v !== null);
  if (validAvgs.length === 0) return zeroMap;
  const lowestAvg = Math.min(...validAvgs);

  const result: Record<string, number> = {};
  for (const p of players) {
    const avg = avgByPlayer[p.id];
    if (avg === null) {
      result[p.id] = 0;
    } else {
      result[p.id] = Math.max(0, Math.round(HANDICAP_DAMPENING * (avg - lowestAvg)));
    }
  }
  return result;
}

function getNextHandicapUpdate(dateStr: string): {
  daysLeft: number;
  targetLabel: string;
  windowLabel: string;
} {
  if (!dateStr) {
    return { daysLeft: 0, targetLabel: '-', windowLabel: 'Midseason (16th) & Monthly (1st)' };
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const current = new Date(y, m - 1, d);
  let target: Date;
  let windowLabel: string;

  if (d < 16) {
    target = new Date(y, m - 1, 16);
    windowLabel = '1st half of season (days 1–15)';
  } else {
    target = new Date(y, m, 1);
    windowLabel = 'Full current season';
  }

  const diffMs = target.getTime() - current.getTime();
  const daysLeft = Math.max(0, Math.round(diffMs / (1000 * 60 * 60 * 24)));
  const targetLabel = target.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return { daysLeft, targetLabel, windowLabel };
}

function formatPointsBadge(pts: number): string {
  const abs = Math.abs(pts);
  const unit = abs === 1 ? 'pt' : 'pts';
  return pts > 0 ? `+${pts} ${unit}` : `${pts} ${unit}`;
}

interface SeasonSnapshotRow {
  player: Player;
  pts: number;
  wins: number;
  seconds: number;
  thirds: number;
  zeros: number;
  penalties: number;
  avg: number | null;
  rankIndex: number;
  recentForm: Array<1 | 2 | 3 | 4 | '4p'>;
  winStreak: number;
}

interface SeasonAwardSummary {
  seasonKey: string;
  label: string;
  rulesLabel: string;
  championIds: string[];
  spoonIds: string[];
  utterGuffIds: string[];
  mostLowballs: { holders: string[]; value: number } | null;
  corker: { holders: string[]; value: number } | null;
  shocker: { holders: string[]; value: number } | null;
  mostConsistent: { name: string } | null;
}

type OverallSortKey = 'avg' | 'best' | 'worst' | 'over550Count' | 'wins' | 'played';

// Updated Season 2+ scoring:
// - Points (4-2-1-0) are ranked by Net Score = max(0, rawScore - handicap).
// - The 550+ penalty (-1 pt) stays strictly on RAW score (last place among raw scores >= 550).
function scoreSessionPoints(
  session: MatchSession,
  playerId: string,
  useNewRules: boolean,
  handicaps?: Record<string, number>
): { pts: number; place: 1 | 2 | 3 | 4 | 0; penalty: number; netScore: number; handicap: number } {
  const entry = session.scoresByPlayer[playerId];
  if (!entry) return { pts: 0, place: 0, penalty: 0, netScore: 0, handicap: 0 };

  const pids = Object.keys(session.scoresByPlayer);
  const myHandicap = useNewRules && handicaps ? handicaps[playerId] ?? 0 : 0;
  const myNet = Math.max(0, entry.score - myHandicap);

  const allNetScores = pids.map((pid) => {
    const h = useNewRules && handicaps ? handicaps[pid] ?? 0 : 0;
    return Math.max(0, session.scoresByPlayer[pid].score - h);
  });
  const rankedNet = [...allNetScores].sort((a, b) => a - b);
  const uniqueNet = Array.from(new Set(rankedNet));
  const rankIdx = uniqueNet.indexOf(myNet);

  const allRawScores = Object.values(session.scoresByPlayer).map((e) => e.score);
  const maxRawScore = Math.max(...allRawScores);

  let basePts = 0;
  let place: 1 | 2 | 3 | 4 | 0 = 0;

  if (useNewRules) {
    if (rankIdx === 0) {
      basePts = 4;
      place = 1;
    } else if (rankIdx === 1) {
      basePts = 2;
      place = 2;
    } else if (rankIdx === 2) {
      basePts = 1;
      place = 3;
    } else {
      basePts = 0;
      place = 4;
    }
  } else {
    if (rankIdx === 0) {
      basePts = 3;
      place = 1;
    } else if (rankIdx === 1) {
      basePts = 1;
      place = 2;
    } else {
      basePts = 0;
      place = rankIdx === 2 ? 3 : 4;
    }
  }

  const penalty =
    ENABLE_550_PENALTY &&
    useNewRules &&
    entry.score >= DANGER_ZONE_SCORE &&
    entry.score === maxRawScore
      ? -1
      : 0;

  return { pts: basePts + penalty, place, penalty, netScore: myNet, handicap: myHandicap };
}

function computeSeasonSnapshot(
  players: Player[],
  sessionsUpTo: MatchSession[],
  allSessionsForHandicap?: MatchSession[]
): SeasonSnapshotRow[] {
  const stats = players.map((player) => {
    let pts = 0;
    let wins = 0;
    let seconds = 0;
    let thirds = 0;
    let zeros = 0;
    let penalties = 0;
    let scoreSum = 0;
    let played = 0;
    const formHistory: Array<1 | 2 | 3 | 4 | '4p'> = [];

    for (const s of sessionsUpTo) {
      if (s.scoresByPlayer[player.id] === undefined) continue;
      const useNew = isNewRulesSeason(getSeasonKey(s.played_date));
      const hMap =
        useNew && allSessionsForHandicap
          ? computeHandicapsForDate(players, allSessionsForHandicap, s.played_date)
          : undefined;
      const { pts: gained, place, penalty } = scoreSessionPoints(s, player.id, useNew, hMap);

      pts += gained;
      penalties += penalty < 0 ? Math.abs(penalty) : 0;
      scoreSum += s.scoresByPlayer[player.id].score;
      played++;

      if (place === 1) wins++;
      else if (place === 2) seconds++;
      else if (place === 3) thirds++;
      else zeros++;

      if (place >= 1 && place <= 4) {
        formHistory.push(penalty < 0 ? '4p' : (place as 1 | 2 | 3 | 4));
      }
    }

    let winStreak = 0;
    for (let i = formHistory.length - 1; i >= 0; i--) {
      if (formHistory[i] === 1) winStreak++;
      else break;
    }

    return {
      player,
      pts,
      wins,
      seconds,
      thirds,
      zeros,
      penalties,
      avg: played > 0 ? scoreSum / played : null,
      rankIndex: 0,
      recentForm: formHistory.slice(-5),
      winStreak,
    };
  });

  const sorted = [...stats].sort((a, b) => {
    if (b.pts !== a.pts) return b.pts - a.pts;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return (a.avg ?? 9999) - (b.avg ?? 9999);
  });

  return stats.map((st) => ({
    ...st,
    rankIndex: sorted.findIndex((x) => x.player.id === st.player.id),
  }));
}

function getPlayerAvatar(name: string) {
  return `/${name.toLowerCase().trim()}.png`;
}

// talkSPORT-inspired bold italic broadcast text (no speech marks)
function GuffText({
  prefix = 'UTTER',
  size = 'sm',
}: {
  prefix?: 'UTTER' | 'ABSOLUTE';
  size?: 'xs' | 'sm' | 'md';
}) {
  const sizeClass =
    size === 'xs'
      ? 'text-[9px] px-1.5 py-0.5 tracking-tight'
      : size === 'md'
      ? 'text-sm sm:text-base px-2.5 py-0.5 tracking-tight'
      : 'text-[10px] sm:text-xs px-2 py-0.5 tracking-tight';

  return (
    <span
      className={`inline-flex items-center bg-slate-900 border border-yellow-400/70 -skew-x-12 shadow-sm uppercase font-black italic leading-none select-none ${sizeClass}`}
    >
      <span className="skew-x-6 flex items-center gap-0.5">
        <span className="text-white">{prefix}</span>
        <span className="text-yellow-300">GUFF!</span>
      </span>
    </span>
  );
}

// Custom dark-slate Recharts tooltip sorted by lowest score first
function CustomScoreTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number | string;
    color?: string;
    dataKey?: string;
  }>;
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;

  const sorted = [...payload]
    .filter((entry) => typeof entry.value === 'number' && !Number.isNaN(entry.value))
    .sort((a, b) => Number(a.value) - Number(b.value));

  return (
    <div className="bg-[#112633] text-[#F2ECD9] rounded-xl border-2 border-[#F8D258]/70 shadow-xl px-3.5 py-2.5 text-xs min-w-[180px]">
      <div className="font-bold text-slate-300 mb-1.5 pb-1 border-b border-[#264E5E]">
        {label}
      </div>
      <div className="space-y-1">
        {sorted.map((entry, idx) => {
          const val = Number(entry.value);
          const isTrendLine = entry.dataKey === 'groupAvg' || entry.dataKey === 'bestFit';
          const tier = !isTrendLine ? getLeagueForScore(val) : null;
          return (
            <div
              key={`${entry.name}-${idx}`}
              className="flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: entry.color || '#94A3B8' }}
                />
                <span className="font-semibold truncate">{entry.name}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-extrabold tabular-nums">
                  {Number.isInteger(val) ? val : val.toFixed(1)}
                </span>
                {tier && (
                  <span className="text-[10px] text-slate-400 hidden sm:inline">
                    {tier.name}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}


interface ApiTry {
  status: string;
  points: number;
  answer: string | null;
}

interface ApiAcceptedAnswer {
  name: string;
  points: number;
}

interface ApiRound {
  prompt: string;
  points: number;
  status: 'correct' | 'miss' | 'pass' | 'timeout' | string;
  answer: string | null;
  tries?: ApiTry[];
  acceptedAnswers?: ApiAcceptedAnswer[];
  sweep?: boolean;
}

interface ApiPlayerResult {
  memberId: string;
  name: string;
  result: {
    score: number;
    lowballs: number;
    wrongAnswers: number;
    rounds?: ApiRound[];
  } | null;
}

interface ApiDailyResponse {
  day: string;
  revealsAt: string;
  players: ApiPlayerResult[];
}

// Known Lowball username -> league player name overrides (case-insensitive).
const API_USERNAME_ALIASES: Record<string, string> = {
  bubbles: 'luke',
  adam09: 'adam',
  gilo1106: 'seb',
  booginator: 'jordan',
};

const LEAGUE_TO_USERNAME: Record<string, string> = {
  luke: 'bubbles',
  adam: 'adam09',
  seb: 'gilo1106',
  jordan: 'booginator',
};

function getPlayerUsername(name: string): string {
  return LEAGUE_TO_USERNAME[name.trim().toLowerCase()] || name.trim().toLowerCase();
}

// Helper for "Two/Three/Four peas in a pod" wording
function getPeasLabel(count: number): string {
  if (count === 2) return 'Two peas in a pod';
  if (count === 3) return 'Three peas in a pod';
  if (count === 4) return 'Four peas in a pod';
  return `${count} peas in a pod`;
}

// Detect "Bottled It" extra-try greedy misses/downgrades
function isBottledRound(round: ApiRound): boolean {
  if (!round.tries || round.tries.length < 2) return false;
  const hadCorrect = round.tries.slice(0, -1).some((t) => t.status === 'correct');
  if (!hadCorrect) return false;
  const bestPrior = Math.min(
    ...round.tries
      .slice(0, -1)
      .filter((t) => t.status === 'correct')
      .map((t) => t.points)
  );
  return round.status === 'miss' || round.points > bestPrior;
}

// Categorize a round prompt into a readable football topic
function categorizePrompt(prompt: string): string {
  const p = prompt.toLowerCase();
  if (p.includes('champions league') || p.includes('ucl') || p.includes('european cup')) return 'Champions League';
  if (p.includes('world cup')) return 'World Cup';
  if (p.includes('euro ') || p.includes('european championship') || p.includes('euros')) return 'Euros';
  if (p.includes('manager') || p.includes('boss') || p.includes('coach')) return 'Managers';
  if (p.includes('transfer') || p.includes('signed') || p.includes('fee')) return 'Transfers';
  if (p.includes('premier league') || p.includes('pl ')) return 'Premier League';
  if (p.includes('fa cup') || p.includes('league cup') || p.includes('carabao')) return 'Domestic Cups';
  if (p.includes('la liga') || p.includes('serie a') || p.includes('bundesliga') || p.includes('ligue 1')) return 'European Leagues';
  if (p.includes('goal') || p.includes('scorer') || p.includes('scored') || p.includes('hat-trick')) return 'Goalscorers';
  return 'General Football';
}

function matchApiPlayerToLeague(apiPlayer: ApiPlayerResult, leaguePlayers: Player[]): Player | null {
  const apiLower = apiPlayer.name.trim().toLowerCase();
  const mappedName = API_USERNAME_ALIASES[apiLower];

  if (mappedName) {
    const byAlias = leaguePlayers.find((p) => p.name.trim().toLowerCase() === mappedName);
    if (byAlias) return byAlias;
  }

  // Exact match
  const exact = leaguePlayers.find((p) => p.name.trim().toLowerCase() === apiLower);
  if (exact) return exact;

  // Contains match fallback (e.g. "jordan99" -> "Jordan")
  const partial = leaguePlayers.find((p) =>
    apiLower.includes(p.name.trim().toLowerCase())
  );
  return partial ?? null;
}

export default function LowballDashboard() {
  const [players, setPlayers] = useState<Player[]>([]);
  const [entries, setEntries] = useState<ScoreEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'today' | 'profile' | 'log' | 'api'>('today');
  const [selectedSeason, setSelectedSeason] = useState<string>('ALL');
  const [recordsSeason, setRecordsSeason] = useState<string>('ALL');
  const [groupChartSeason, setGroupChartSeason] = useState<string>('ALL');
  const [soloChartSeason, setSoloChartSeason] = useState<string>('ALL');
  const [h2hSeason, setH2hSeason] = useState<string>('ALL');
  const [currentCalendarSeason, setCurrentCalendarSeason] = useState<string>('2026-S1');
  const [todayStr, setTodayStr] = useState<string>('');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>('');
  const [selectedSessionIndex, setSelectedSessionIndex] = useState<number>(0);

  // Overall standings sort state
  const [overallSortKey, setOverallSortKey] = useState<OverallSortKey>('avg');
  const [overallSortAsc, setOverallSortAsc] = useState<boolean>(true);

  // Add / Edit / Delete modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [modalMode, setModalMode] = useState<'upsert' | 'delete'>('upsert');
  const [pinInput, setPinInput] = useState('');
  const [playedDate, setPlayedDate] = useState('');
  const [gameLabel, setGameLabel] = useState('');
  const [formScores, setFormScores] = useState<Record<string, { score: string; lowballs: string }>>({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Live Lowball API state
  const [apiDay, setApiDay] = useState<string>('');
  const [apiData, setApiData] = useState<ApiDailyResponse | null>(null);
  const [apiLoading, setApiLoading] = useState(false);
  const [apiSyncing, setApiSyncing] = useState(false);
  const [apiError, setApiError] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [expandedRoundIdx, setExpandedRoundIdx] = useState<number | null>(null);
  const [todayApiStatus, setTodayApiStatus] = useState<ApiDailyResponse | null>(null);

  // Animations & UI toggles
  const [podiumRevealed, setPodiumRevealed] = useState(false);
  const [seasonAfter, setSeasonAfter] = useState(false);
  const [hiddenPlayers, setHiddenPlayers] = useState<Record<string, boolean>>({});
  const [copiedRecap, setCopiedRecap] = useState(false);
  const [showStandingsInfo, setShowStandingsInfo] = useState(false);
  const [showTrophyInfo, setShowTrophyInfo] = useState(false);
  // Season Finale ceremony overlay (only on the last day of each season)
  const [showFinaleOverlay, setShowFinaleOverlay] = useState(false);
  const [finaleStep, setFinaleStep] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [dismissedFinaleKey, setDismissedFinaleKey] = useState<string | null>(null);

  // Touch swipe tracking on Today tab
  const touchStartX = useRef<number | null>(null);

  function showToast(msg: string) {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((cur) => (cur === msg ? null : cur));
    }, 3500);
  }

  async function fetchApiPreview(targetDay: string) {
    if (!targetDay) return;
    setApiLoading(true);
    setApiError('');
    setExpandedRoundIdx(null);
    try {
      const res = await fetch(`/api/lowball/daily?day=${encodeURIComponent(targetDay)}`, {
        cache: 'no-store',
      });
      const body = await res.json();
      if (!res.ok) {
        setApiData(null);
        setApiError(body.error || `Request failed (${res.status}).`);
      } else {
        setApiData(body);
        if (targetDay === todayStr) setTodayApiStatus(body);
      }
    } catch {
      setApiData(null);
      setApiError('Network error while contacting /api/lowball/daily.');
    } finally {
      setApiLoading(false);
    }
  }

  async function syncApiDayToSupabase(targetDay: string, silent = false) {
    if (!targetDay || players.length === 0) return;
    setApiSyncing(true);
    if (!silent) setApiError('');
    try {
      const res = await fetch(`/api/lowball/daily?day=${encodeURIComponent(targetDay)}`, {
        cache: 'no-store',
      });
      const body = await res.json();
      if (!res.ok) {
        if (!silent) setApiError(body.error || `API sync failed (${res.status}).`);
        return;
      }

      const data = body as ApiDailyResponse;
      if (targetDay === todayStr) setTodayApiStatus(data);
      if (activeTab === 'api' && apiDay === targetDay) setApiData(data);

      const existingForDay = entries.filter(
        (ex) => ex.played_date === targetDay && (ex.game_label || null) === null
      );

      let updated = 0;
      let inserted = 0;
      const unmatched: string[] = [];

      for (const ap of data.players) {
        if (!ap.result) continue;
        const leaguePlayer = matchApiPlayerToLeague(ap, players);
        if (!leaguePlayer) {
          unmatched.push(ap.name);
          continue;
        }

        const existing = existingForDay.find((ex) => ex.player_id === leaguePlayer.id);
        if (existing) {
          if (
            existing.score !== ap.result.score ||
            existing.lowballs !== ap.result.lowballs
          ) {
            const { error } = await supabase
              .from('daily_scores')
              .update({
                score: ap.result.score,
                lowballs: ap.result.lowballs,
              })
              .eq('id', existing.id);
            if (!error) updated++;
          }
        } else {
          const { error } = await supabase.from('daily_scores').insert({
            played_date: targetDay,
            game_label: null,
            player_id: leaguePlayer.id,
            score: ap.result.score,
            lowballs: ap.result.lowballs,
          });
          if (!error) inserted++;
        }
      }

      setLastSyncedAt(
        new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      );

      if (updated > 0 || inserted > 0) {
        await fetchData();
        if (!silent) {
          const parts: string[] = [];
          if (inserted > 0) parts.push(`${inserted} new`);
          if (updated > 0) parts.push(`${updated} updated`);
          showToast(`Synced ${formatDateUK(targetDay)}: ${parts.join(', ')}`);
        }
      } else if (!silent) {
        if (unmatched.length > 0) {
          showToast(`Already up to date (unmatched: ${unmatched.join(', ')})`);
        } else {
          showToast(`All scores for ${formatDateUK(targetDay)} are already up to date`);
        }
      }
    } catch {
      if (!silent) setApiError('Network error while syncing from Lowball API.');
    } finally {
      setApiSyncing(false);
    }
  }

  // Auto-load API Preview when switching to the API tab
  useEffect(() => {
    if (activeTab === 'api' && apiDay && !apiData && !apiLoading) {
      fetchApiPreview(apiDay);
    }
  }, [activeTab, apiDay]);

  // Background auto-sync for today every 15 minutes while tab is open (stops once everyone has played)
  useEffect(() => {
    if (!todayStr || players.length === 0) return;
    syncApiDayToSupabase(todayStr, true);
    const interval = setInterval(() => {
      const everyoneDone =
        todayApiStatus &&
        todayApiStatus.players.length >= players.length &&
        todayApiStatus.players.every((p) => p.result !== null);
      if (!everyoneDone) {
        syncApiDayToSupabase(todayStr, true);
      }
    }, 15 * 60 * 1000);
    return () => clearInterval(interval);
  }, [todayStr, players.length]);

  async function fetchData() {
    setLoading(true);
    const [{ data: pData }, { data: sData }] = await Promise.all([
      supabase.from('players').select('*').order('sort_order', { ascending: true }),
      supabase.from('daily_scores').select('*').order('played_date', { ascending: true }),
    ]);

    if (pData) {
      setPlayers(pData);
      if (!selectedPlayerId && pData.length > 0) setSelectedPlayerId(pData[0].id);
      const initForm: Record<string, { score: string; lowballs: string }> = {};
      pData.forEach((p) => {
        initForm[p.id] = { score: '', lowballs: '0' };
      });
      setFormScores(initForm);
    }
    if (sData) setEntries(sData);
    setLoading(false);
  }

  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    setPlayedDate(today);
    setTodayStr(today);
    setApiDay(today);
    const ym = today.slice(0, 7);
    setCurrentCalendarSeason(ym <= '2026-12' ? '2026-S1' : ym);
    fetchData();
  }, []);

  const analytics = useMemo(() => buildAnalytics(players, entries), [players, entries]);

  // Always include Season 1 ('2026-S1') and Season 2 ('2027-01') so the new season table is ready to view now
  const availableSeasons = useMemo(() => {
    const set = new Set<string>(['2026-S1', '2027-01']);
    for (const s of analytics.sessions) {
      set.add(getSeasonKey(s.played_date));
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [analytics.sessions]);

  // Default tables to the current calendar season once loaded (graphs & head-to-head stay on All-Time)
  useEffect(() => {
    if (availableSeasons.includes(currentCalendarSeason)) {
      setSelectedSeason(currentCalendarSeason);
      setRecordsSeason(currentCalendarSeason);
    }
  }, [availableSeasons, currentCalendarSeason]);

  // Keyboard arrow navigation on Today's Scores tab
  useEffect(() => {
    if (activeTab !== 'today' || analytics.sessions.length === 0) return;

    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (showAddModal) return;

      if (e.key === 'ArrowLeft') {
        setSelectedSessionIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight') {
        setSelectedSessionIndex((i) => Math.min(analytics.sessions.length - 1, i + 1));
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, analytics.sessions.length, showAddModal]);

  // Season awards & trophy cabinet tallies
  const seasonSummaries = useMemo<SeasonAwardSummary[]>(() => {
    const bySeason: Record<string, MatchSession[]> = {};
    for (const sk of availableSeasons) bySeason[sk] = [];
    for (const s of analytics.sessions) {
      const sk = getSeasonKey(s.played_date);
      if (!bySeason[sk]) bySeason[sk] = [];
      bySeason[sk].push(s);
    }

    return availableSeasons.map((sk) => {
      const seasonSessions = bySeason[sk] || [];
      const snap = computeSeasonSnapshot(players, seasonSessions, analytics.sessions);
      const topPts = Math.max(...snap.map((r) => r.pts), 0);
      const championIds =
        seasonSessions.length > 0 && topPts > 0
          ? snap.filter((r) => r.pts === topPts).map((r) => r.player.id)
          : [];

      // Wooden Spoon = highest single score in the season
      const activeSnap = snap.filter((r) => r.avg !== null);
      let spoonMaxScore = -1;
      const spoonIdSet = new Set<string>();
      for (const s of seasonSessions) {
        for (const p of players) {
          const sc = s.scoresByPlayer[p.id]?.score;
          if (sc !== undefined) {
            if (sc > spoonMaxScore) {
              spoonMaxScore = sc;
              spoonIdSet.clear();
              spoonIdSet.add(p.id);
            } else if (sc === spoonMaxScore) {
              spoonIdSet.add(p.id);
            }
          }
        }
      }
      const spoonIds: string[] = spoonMaxScore >= 0 ? Array.from(spoonIdSet) : [];

      // Utter Guff = last place in the season standings (lowest pts; tiebreak by worst avg)
      let utterGuffIds: string[] = [];
      if (seasonSessions.length > 0 && activeSnap.length > 0) {
        const minPts = Math.min(...activeSnap.map((r) => r.pts));
        const tiedLast = activeSnap.filter((r) => r.pts === minPts);
        const worstAvg = Math.max(...tiedLast.map((r) => r.avg!));
        utterGuffIds = tiedLast.filter((r) => r.avg === worstAvg).map((r) => r.player.id);
      }

      // Most lowballs in season
      const lbTotals = players.map((p) => ({
        id: p.id,
        name: p.name,
        lb: seasonSessions.reduce((acc, s) => acc + (s.scoresByPlayer[p.id]?.lowballs ?? 0), 0),
      }));
      const maxLb = Math.max(...lbTotals.map((x) => x.lb), 0);
      const mostLowballs =
        maxLb > 0
          ? { holders: lbTotals.filter((x) => x.lb === maxLb).map((x) => x.name), value: maxLb }
          : null;

      // Corker (lowest single score in season)
      let corkerMin = Infinity;
      let corkerHolders = new Set<string>();
      for (const s of seasonSessions) {
        for (const p of players) {
          const sc = s.scoresByPlayer[p.id]?.score;
          if (sc !== undefined) {
            if (sc < corkerMin) {
              corkerMin = sc;
              corkerHolders = new Set([p.name]);
            } else if (sc === corkerMin) {
              corkerHolders.add(p.name);
            }
          }
        }
      }

      // Shocker (highest single score in season)
      let shockerMax = -1;
      let shockerHolders = new Set<string>();
      for (const s of seasonSessions) {
        for (const p of players) {
          const sc = s.scoresByPlayer[p.id]?.score;
          if (sc !== undefined) {
            if (sc > shockerMax) {
              shockerMax = sc;
              shockerHolders = new Set([p.name]);
            } else if (sc === shockerMax) {
              shockerHolders.add(p.name);
            }
          }
        }
      }

      // Most consistent (lowest std dev for >= 3 games; displayed as name only)
      let bestCons: { name: string; stdDev: number } | null = null;
      for (const p of players) {
        const scores = seasonSessions
          .map((s) => s.scoresByPlayer[p.id]?.score)
          .filter((v): v is number => v !== undefined);
        if (scores.length >= 3) {
          const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
          const sd = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length);
          if (!bestCons || sd < bestCons.stdDev) {
            bestCons = { name: p.name, stdDev: sd };
          }
        }
      }

      return {
        seasonKey: sk,
        label: formatSeasonLabel(sk),
        rulesLabel: isNewRulesSeason(sk) ? '4-2-1-0 (-1)' : '3-1-0',
        championIds,
        spoonIds,
        utterGuffIds,
        mostLowballs,
        corker:
          corkerMin < Infinity ? { holders: Array.from(corkerHolders), value: corkerMin } : null,
        shocker:
          shockerMax >= 0 ? { holders: Array.from(shockerHolders), value: shockerMax } : null,
        mostConsistent: bestCons ? { name: bestCons.name } : null,
      };
    });
  }, [analytics.sessions, availableSeasons, players]);

  // Trophy Cabinet counts increment once a season has ended OR once its final day's game is logged.
  // Crown goes to the winner of the most recent completed season.
  const completedHonours = useMemo(() => {
    const completed = seasonSummaries.filter((m) => {
      if (m.championIds.length === 0) return false;
      if (m.seasonKey < currentCalendarSeason) return true;
      return analytics.sessions.some(
        (s) => getSeasonKey(s.played_date) === m.seasonKey && isLastDayOfSeason(s.played_date)
      );
    });

    const trophyCounts: Record<string, number> = {};
    const spoonCounts: Record<string, number> = {};
    const utterGuffCounts: Record<string, number> = {};
    for (const m of completed) {
      for (const id of m.championIds) trophyCounts[id] = (trophyCounts[id] || 0) + 1;
      for (const id of m.spoonIds) spoonCounts[id] = (spoonCounts[id] || 0) + 1;
      for (const id of m.utterGuffIds) utterGuffCounts[id] = (utterGuffCounts[id] || 0) + 1;
    }

    const reigningChampIds = new Set<string>(completed[0]?.championIds ?? []);
    const reigningGuffIds = new Set<string>(completed[0]?.utterGuffIds ?? []);

    return {
      completedCount: completed.length,
      reigningChampIds,
      reigningGuffIds,
      trophyCounts,
      spoonCounts,
      utterGuffCounts,
    };
  }, [seasonSummaries, currentCalendarSeason, analytics.sessions]);

  const currentHandicaps = useMemo(
    () => computeHandicapsForDate(players, analytics.sessions, todayStr || '2027-01-01'),
    [players, analytics.sessions, todayStr]
  );

  const nextHandicapUpdate = useMemo(
    () => getNextHandicapUpdate(todayStr || '2027-01-01'),
    [todayStr]
  );

  // Helper to filter sessions by any season key ('ALL', '2026-S1', '2027-01', etc.)
  const recordsSessions = useMemo(() => {
    if (recordsSeason === 'ALL') return analytics.sessions;
    return analytics.sessions.filter((s) => getSeasonKey(s.played_date) === recordsSeason);
  }, [analytics.sessions, recordsSeason]);

  // Lowball Records table (filtered by recordsSeason dropdown; defaults to All-Time)
  const allTimeRecords = useMemo(() => {
    const sessions = recordsSessions;
    if (sessions.length === 0 || players.length === 0) return [];

    // Lowest & Highest Single Score
    let minScore = Infinity;
    let minHolders: { name: string; date: string }[] = [];
    let maxScore = -Infinity;
    let maxHolders: { name: string; date: string }[] = [];
    let maxDayLB = -1;
    let maxDayLBHolders: { name: string; date: string }[] = [];

    // Lowest & Highest Group Average (1 Day)
    let minGroupAvg = Infinity;
    let minGroupAvgDates: string[] = [];
    let maxGroupAvg = -Infinity;
    let maxGroupAvgDates: string[] = [];

    for (const s of sessions) {
      const dateLabel = s.game_label
        ? `${formatDateUK(s.played_date)} (${s.game_label})`
        : formatDateUK(s.played_date);

      if (s.groupAvg !== null) {
        if (s.groupAvg < minGroupAvg) {
          minGroupAvg = s.groupAvg;
          minGroupAvgDates = [dateLabel];
        } else if (s.groupAvg === minGroupAvg) {
          minGroupAvgDates.push(dateLabel);
        }
        if (s.groupAvg > maxGroupAvg) {
          maxGroupAvg = s.groupAvg;
          maxGroupAvgDates = [dateLabel];
        } else if (s.groupAvg === maxGroupAvg) {
          maxGroupAvgDates.push(dateLabel);
        }
      }

      for (const p of players) {
        const sc = s.scoresByPlayer[p.id];
        if (!sc) continue;

        if (sc.score < minScore) {
          minScore = sc.score;
          minHolders = [{ name: p.name, date: dateLabel }];
        } else if (sc.score === minScore) {
          minHolders.push({ name: p.name, date: dateLabel });
        }

        if (sc.score > maxScore) {
          maxScore = sc.score;
          maxHolders = [{ name: p.name, date: dateLabel }];
        } else if (sc.score === maxScore) {
          maxHolders.push({ name: p.name, date: dateLabel });
        }

        if (sc.lowballs > maxDayLB) {
          maxDayLB = sc.lowballs;
          maxDayLBHolders = [{ name: p.name, date: dateLabel }];
        } else if (sc.lowballs === maxDayLB && maxDayLB > 0) {
          maxDayLBHolders.push({ name: p.name, date: dateLabel });
        }
      }
    }

    // Career Lowballs, Total Wins & Longest Win Streak
    let maxCareerLB = -1;
    let maxCareerLBHolders: string[] = [];
    let maxWins = -1;
    let maxWinsHolders: string[] = [];
    let maxStreak = -1;
    let maxStreakHolders: string[] = [];

    for (const p of players) {
      let careerLB = 0;
      let wins = 0;
      let curStreak = 0;
      let bestStreak = 0;

      for (const s of sessions) {
        const sc = s.scoresByPlayer[p.id];
        if (!sc) continue;
        careerLB += sc.lowballs;
        const useNew = isNewRulesSeason(getSeasonKey(s.played_date));
        const hMap = useNew ? computeHandicapsForDate(players, analytics.sessions, s.played_date) : undefined;
        const { place } = scoreSessionPoints(s, p.id, useNew, hMap);
        if (place === 1) {
          wins++;
          curStreak++;
          if (curStreak > bestStreak) bestStreak = curStreak;
        } else {
          curStreak = 0;
        }
      }

      if (careerLB > maxCareerLB) {
        maxCareerLB = careerLB;
        maxCareerLBHolders = [p.name];
      } else if (careerLB === maxCareerLB) {
        maxCareerLBHolders.push(p.name);
      }

      if (wins > maxWins) {
        maxWins = wins;
        maxWinsHolders = [p.name];
      } else if (wins === maxWins) {
        maxWinsHolders.push(p.name);
      }

      if (bestStreak > maxStreak) {
        maxStreak = bestStreak;
        maxStreakHolders = [p.name];
      } else if (bestStreak === maxStreak) {
        maxStreakHolders.push(p.name);
      }
    }

    const uniqueNames = (names: string[]) => Array.from(new Set(names)).join(', ');

    return [
      {
        title: 'Lowest Single Score',
        holder: uniqueNames(minHolders.map((h) => h.name)),
        value: minScore < Infinity ? String(minScore) : '-',
        accent: 'text-[#4ADE80]',
      },
      {
        title: 'Highest Single Score',
        holder: uniqueNames(maxHolders.map((h) => h.name)),
        value: maxScore > -Infinity ? String(maxScore) : '-',
        accent: 'text-[#FF6B6B]',
      },
      {
        title: 'Most Lowballs (1 Day)',
        holder: maxDayLB > 0 ? uniqueNames(maxDayLBHolders.map((h) => h.name)) : '-',
        value: maxDayLB > 0 ? String(maxDayLB) : '-',
        accent: 'text-[#F8D258]',
      },
      {
        title: 'Most Career Lowballs',
        holder: maxCareerLB > 0 ? uniqueNames(maxCareerLBHolders) : '-',
        value: maxCareerLB > 0 ? String(maxCareerLB) : '-',
        accent: 'text-[#F8D258]',
      },
      {
        title: 'Most Total Wins',
        holder: maxWins > 0 ? uniqueNames(maxWinsHolders) : '-',
        value: maxWins > 0 ? String(maxWins) : '-',
        accent: 'text-[#8FD3F4]',
      },
      {
        title: 'Longest Win Streak',
        holder: maxStreak > 0 ? uniqueNames(maxStreakHolders) : '-',
        value: maxStreak > 0 ? `${maxStreak} games` : '-',
        accent: 'text-[#F8D258]',
      },
      {
        title: 'Best Group Avg (1 Day)',
        holder: 'Group',
        value: minGroupAvg < Infinity ? minGroupAvg.toFixed(1) : '-',
        accent: 'text-[#4ADE80]',
      },
      {
        title: 'Worst Group Avg (1 Day)',
        holder: 'Group',
        value: maxGroupAvg > -Infinity ? maxGroupAvg.toFixed(1) : '-',
        accent: 'text-[#FF6B6B]',
      },
    ];
  }, [recordsSessions, players]);

  // Filtered sessions for active season dropdown
  const filteredSessions = useMemo(() => {
    if (selectedSeason === 'ALL') return analytics.sessions;
    return analytics.sessions.filter((s) => getSeasonKey(s.played_date) === selectedSeason);
  }, [analytics.sessions, selectedSeason]);

  // Progression chart data filtered by its own groupChartSeason dropdown
  const groupChartSessions = useMemo(() => {
    if (groupChartSeason === 'ALL') return analytics.sessions;
    return analytics.sessions.filter((s) => getSeasonKey(s.played_date) === groupChartSeason);
  }, [analytics.sessions, groupChartSeason]);

  const filteredChartData = useMemo(() => {
    return groupChartSessions.map((s) => {
      const dateStr = formatDateUK(s.played_date).slice(0, 5);
      const label = s.game_label ? `${dateStr} (${s.game_label})` : dateStr;
      const row: Record<string, string | number | null> = { label, groupAvg: s.groupAvg };
      players.forEach((p) => {
        const sc = s.scoresByPlayer[p.id];
        row[p.name] = sc !== undefined ? sc.score : null;
      });
      return row;
    });
  }, [groupChartSessions, players]);

  const seasonTableRows = useMemo(() => {
    const snap = computeSeasonSnapshot(players, filteredSessions, analytics.sessions);
    return [...snap].sort((a, b) => a.rankIndex - b.rankIndex);
  }, [players, filteredSessions]);

  function handleOverallSort(key: OverallSortKey) {
    if (overallSortKey === key) {
      setOverallSortAsc((prev) => !prev);
    } else {
      setOverallSortKey(key);
      // Lowest is better for avg & best; highest is better for wins/played/worst/550+
      setOverallSortAsc(key === 'avg' || key === 'best');
    }
  }

  const overallTableRows = useMemo(() => {
    const base = players.map((player) => {
      const scores = filteredSessions
        .map((s) => s.scoresByPlayer[player.id])
        .filter((x): x is { score: number; lowballs: number; id: string } => x !== undefined);
      const played = scores.length;
      const avg = played > 0 ? scores.reduce((a, b) => a + b.score, 0) / played : null;
      const best = played > 0 ? Math.min(...scores.map((x) => x.score)) : null;
      const worst = played > 0 ? Math.max(...scores.map((x) => x.score)) : null;
      const latest = played > 0 ? scores[scores.length - 1].score : null;
      const over550Count = scores.filter((x) => x.score >= DANGER_ZONE_SCORE).length;

      let wins = 0;
      for (const s of filteredSessions) {
        if (s.scoresByPlayer[player.id] === undefined) continue;
        const useNew = isNewRulesSeason(getSeasonKey(s.played_date));
        const hMap = useNew ? computeHandicapsForDate(players, analytics.sessions, s.played_date) : undefined;
        if (scoreSessionPoints(s, player.id, useNew, hMap).place === 1) wins++;
      }

      const commonLeague =
        played > 0
          ? (() => {
              const counts: Record<string, number> = {};
              scores.forEach((sc) => {
                const name = getLeagueForScore(sc.score).name;
                counts[name] = (counts[name] || 0) + 1;
              });
              return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
            })()
          : '-';

      return {
        player,
        played,
        avg,
        best,
        worst,
        latest,
        over550Count,
        wins,
        winRate: played > 0 ? (wins / played) * 100 : 0,
        commonLeague,
      };
    });

    const sorted = [...base].sort((a, b) => {
      const dir = overallSortAsc ? 1 : -1;
      const va = a[overallSortKey];
      const vb = b[overallSortKey];
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * dir;
    });

    return sorted.map((row, i) => ({ ...row, rank: i + 1 }));
  }, [players, filteredSessions, overallSortKey, overallSortAsc]);

  // Head-to-head matrix filtered by its own h2hSeason dropdown
  const h2hSessions = useMemo(() => {
    if (h2hSeason === 'ALL') return analytics.sessions;
    return analytics.sessions.filter((s) => getSeasonKey(s.played_date) === h2hSeason);
  }, [analytics.sessions, h2hSeason]);

  const headToHead = useMemo(() => {
    const matrix: Record<string, Record<string, { w: number; l: number; t: number }>> = {};
    for (const a of players) {
      matrix[a.id] = {};
      for (const b of players) {
        if (a.id !== b.id) matrix[a.id][b.id] = { w: 0, l: 0, t: 0 };
      }
    }

    for (const s of h2hSessions) {
      for (let i = 0; i < players.length; i++) {
        for (let j = i + 1; j < players.length; j++) {
          const a = players[i];
          const b = players[j];
          const sa = s.scoresByPlayer[a.id]?.score;
          const sb = s.scoresByPlayer[b.id]?.score;
          if (sa === undefined || sb === undefined) continue;
          if (sa < sb) {
            matrix[a.id][b.id].w++;
            matrix[b.id][a.id].l++;
          } else if (sb < sa) {
            matrix[b.id][a.id].w++;
            matrix[a.id][b.id].l++;
          } else {
            matrix[a.id][b.id].t++;
            matrix[b.id][a.id].t++;
          }
        }
      }
    }
    return matrix;
  }, [players, h2hSessions]);

  // Default selected session to latest game whenever sessions load/change
  useEffect(() => {
    if (analytics.sessions.length > 0) {
      setSelectedSessionIndex(analytics.sessions.length - 1);
    }
  }, [analytics.sessions.length]);

  // Replay podium & season animations on tab/date change
  useEffect(() => {
    if (activeTab !== 'today') {
      setPodiumRevealed(false);
      setSeasonAfter(false);
      return;
    }

    setPodiumRevealed(false);
    setSeasonAfter(false);

    const t1 = setTimeout(() => setPodiumRevealed(true), 80);
    const t2 = setTimeout(() => setSeasonAfter(true), 450);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [activeTab, selectedSessionIndex]);


  const activeProfile = useMemo(
    () => analytics.playerStats.find((p) => p.player.id === selectedPlayerId) || analytics.playerStats[0],
    [analytics, selectedPlayerId]
  );

  const soloChartSessions = useMemo(() => {
    if (soloChartSeason === 'ALL') return analytics.sessions;
    return analytics.sessions.filter((s) => getSeasonKey(s.played_date) === soloChartSeason);
  }, [analytics.sessions, soloChartSeason]);

  const soloChartData = useMemo(() => {
    if (!activeProfile) return [];
    const pId = activeProfile.player.id;
    const pName = activeProfile.player.name;

    if (soloChartSeason === 'ALL') {
      const trendArr = analytics.trendlines[pName] || [];
      return analytics.chartData.map((row, i) => ({
        ...row,
        bestFit: trendArr[i] ?? null,
      }));
    }

    const pts: Array<{ x: number; y: number }> = [];
    soloChartSessions.forEach((s, i) => {
      const sc = s.scoresByPlayer[pId];
      if (sc !== undefined) pts.push({ x: i, y: sc.score });
    });

    let slope = 0;
    let intercept = 0;
    const hasTrend = pts.length >= 2;
    if (hasTrend) {
      const n = pts.length;
      const sumX = pts.reduce((a, b) => a + b.x, 0);
      const sumY = pts.reduce((a, b) => a + b.y, 0);
      const sumXY = pts.reduce((a, b) => a + b.x * b.y, 0);
      const sumXX = pts.reduce((a, b) => a + b.x * b.x, 0);
      const denom = n * sumXX - sumX * sumX;
      slope = denom !== 0 ? (n * sumXY - sumX * sumY) / denom : 0;
      intercept = (sumY - slope * sumX) / n;
    }

    return soloChartSessions.map((s, i) => {
      const dateStr = formatDateUK(s.played_date).slice(0, 5);
      const label = s.game_label ? `${dateStr} (${s.game_label})` : dateStr;
      const sc = s.scoresByPlayer[pId];
      return {
        label,
        groupAvg: s.groupAvg,
        [pName]: sc !== undefined ? sc.score : null,
        bestFit: hasTrend ? Number((slope * i + intercept).toFixed(1)) : null,
      };
    });
  }, [analytics, activeProfile, soloChartSeason, soloChartSessions]);

  const dailyRecap = useMemo(() => {
    if (analytics.sessions.length === 0) return null;
    const safeIdx = Math.min(Math.max(0, selectedSessionIndex), analytics.sessions.length - 1);
    const session = analytics.sessions[safeIdx];
    const seasonKey = getSeasonKey(session.played_date);
    const useNewRules = isNewRulesSeason(seasonKey);

    const priorSeasonSessions = analytics.sessions.filter(
      (s, idx) => idx < safeIdx && getSeasonKey(s.played_date) === seasonKey
    );
    const seasonSessionsIncluding = analytics.sessions.filter(
      (s, idx) => idx <= safeIdx && getSeasonKey(s.played_date) === seasonKey
    );

    const sessionHandicaps = useNewRules
      ? computeHandicapsForDate(players, analytics.sessions, session.played_date)
      : undefined;

    const participants = players
      .filter((p) => session.scoresByPlayer[p.id] !== undefined)
      .map((p) => {
        const sc = session.scoresByPlayer[p.id];
        const ptInfo = scoreSessionPoints(session, p.id, useNewRules, sessionHandicaps);
        return {
          player: p,
          ...sc,
          rank: 1,
          pointsEarned: ptInfo.pts,
          penalty: ptInfo.penalty,
          netScore: ptInfo.netScore,
          handicap: ptInfo.handicap,
        };
      })
      .sort((a, b) => (useNewRules ? a.netScore - b.netScore : a.score - b.score));

    for (let i = 0; i < participants.length; i++) {
      const prevVal = useNewRules ? participants[i - 1]?.netScore : participants[i - 1]?.score;
      const curVal = useNewRules ? participants[i].netScore : participants[i].score;
      if (i > 0 && curVal === prevVal) {
        participants[i].rank = participants[i - 1].rank;
      } else {
        participants[i].rank = i + 1;
      }
    }

    const firstPlace = participants.filter((p) => p.rank === 1);
    const secondPlace = participants.filter((p) => p.rank === 2);
    const thirdPlace = participants.filter((p) => p.rank === 3);

    let utterGuffPlayers: typeof participants = [];
    if (participants.length >= 4) {
      const maxScore = Math.max(...participants.map((p) => p.score));
      utterGuffPlayers = participants.filter((p) => p.score === maxScore);
    }

    const beforeSnapshot = computeSeasonSnapshot(players, priorSeasonSessions, analytics.sessions);
    const afterSnapshot = computeSeasonSnapshot(players, seasonSessionsIncluding, analytics.sessions);

    // Group & personal records broken on this day vs prior sessions
    const priorSessions = analytics.sessions.slice(0, safeIdx);
    const groupRecordsBroken: { title: string; value: number; holders: string; prev: number }[] = [];
    if (priorSessions.length > 0 && participants.length > 0) {
      let prevLowest = Infinity;
      let prevHighest = -Infinity;
      let prevMostLB = -Infinity;
      for (const ps of priorSessions) {
        for (const pid of Object.keys(ps.scoresByPlayer)) {
          const sc = ps.scoresByPlayer[pid];
          if (sc.score < prevLowest) prevLowest = sc.score;
          if (sc.score > prevHighest) prevHighest = sc.score;
          if (sc.lowballs > prevMostLB) prevMostLB = sc.lowballs;
        }
      }
      const dayLowest = Math.min(...participants.map((p) => p.score));
      if (dayLowest < prevLowest) {
        groupRecordsBroken.push({
          title: 'New Lowest Single Score',
          value: dayLowest,
          holders: participants.filter((p) => p.score === dayLowest).map((p) => p.player.name).join(', '),
          prev: prevLowest,
        });
      }
      const dayHighest = Math.max(...participants.map((p) => p.score));
      if (dayHighest > prevHighest) {
        groupRecordsBroken.push({
          title: 'New Highest Single Score',
          value: dayHighest,
          holders: participants.filter((p) => p.score === dayHighest).map((p) => p.player.name).join(', '),
          prev: prevHighest,
        });
      }
      const dayMostLB = Math.max(...participants.map((p) => p.lowballs));
      if (dayMostLB > 0 && dayMostLB > prevMostLB) {
        groupRecordsBroken.push({
          title: 'Most Lowballs in 1 Day',
          value: dayMostLB,
          holders: participants.filter((p) => p.lowballs === dayMostLB).map((p) => p.player.name).join(', '),
          prev: prevMostLB,
        });
      }
    }

    const personalRecordsBroken: { playerName: string; color: string; title: string; value: number; prev: number }[] = [];
    for (const p of participants) {
      const myPrior = priorSessions
        .map((ps) => ps.scoresByPlayer[p.player.id])
        .filter((x) => x !== undefined);
      if (myPrior.length === 0) continue;
      const myPrevBest = Math.min(...myPrior.map((x) => x.score));
      const myPrevWorst = Math.max(...myPrior.map((x) => x.score));
      const myPrevLB = Math.max(...myPrior.map((x) => x.lowballs));
      if (p.score < myPrevBest) {
        personalRecordsBroken.push({
          playerName: p.player.name,
          color: p.player.color_hex,
          title: 'Personal Best (Lowest Score)',
          value: p.score,
          prev: myPrevBest,
        });
      }
      if (p.score > myPrevWorst) {
        personalRecordsBroken.push({
          playerName: p.player.name,
          color: p.player.color_hex,
          title: 'Personal Worst (Highest Score)',
          value: p.score,
          prev: myPrevWorst,
        });
      }
      if (p.lowballs > 0 && p.lowballs > myPrevLB) {
        personalRecordsBroken.push({
          playerName: p.player.name,
          color: p.player.color_hex,
          title: 'Personal Best Lowballs (1 Day)',
          value: p.lowballs,
          prev: myPrevLB,
        });
      }
    }

    const dnpPlayers = players.filter((p) => session.scoresByPlayer[p.id] === undefined);
    const isSeasonFinale = isLastDayOfSeason(session.played_date);

    // Compute season awards for the finale overlay (Spoon = highest single score -> Utter Guff = lowest pts -> Champion)
    const activeAfter = afterSnapshot.filter((r) => r.avg !== null);
    let finaleSpoonScore = -1;
    const finaleSpoonIdSet = new Set<string>();
    for (const s of seasonSessionsIncluding) {
      for (const p of players) {
        const sc = s.scoresByPlayer[p.id]?.score;
        if (sc !== undefined) {
          if (sc > finaleSpoonScore) {
            finaleSpoonScore = sc;
            finaleSpoonIdSet.clear();
            finaleSpoonIdSet.add(p.id);
          } else if (sc === finaleSpoonScore) {
            finaleSpoonIdSet.add(p.id);
          }
        }
      }
    }
    const finaleSpoonPlayers: SeasonSnapshotRow[] =
      finaleSpoonScore >= 0
        ? afterSnapshot.filter((r) => finaleSpoonIdSet.has(r.player.id))
        : [];
    let finaleGuffPlayers: SeasonSnapshotRow[] = [];
    if (activeAfter.length > 0) {
      const minPts = Math.min(...activeAfter.map((r) => r.pts));
      const tiedLast = activeAfter.filter((r) => r.pts === minPts);
      const worstAvg = Math.max(...tiedLast.map((r) => r.avg!));
      finaleGuffPlayers = tiedLast.filter((r) => r.avg === worstAvg);
    }
    const topPts = Math.max(...afterSnapshot.map((r) => r.pts), 0);
    const finaleChampionPlayers =
      topPts > 0 ? afterSnapshot.filter((r) => r.pts === topPts) : [];

    return {
      session,
      seasonKey,
      seasonLabel: formatSeasonLabel(seasonKey),
      seasonShortLabel: formatSeasonShortLabel(seasonKey),
      rulesLabel: useNewRules ? '4-2-1-0 (-1)' : '3-1-0',
      useNewRules,
      sessionIndex: safeIdx,
      totalSessions: analytics.sessions.length,
      seasonGameNumber: seasonSessionsIncluding.length,
      seasonTotalGames: (() => {
        const allInSeason = analytics.sessions.filter(
          (s) => getSeasonKey(s.played_date) === seasonKey
        ).length;
        if (seasonKey === '2026-S1') return allInSeason;
        const [y, m] = seasonKey.split('-').map(Number);
        const daysInMonth = y && m ? new Date(y, m, 0).getDate() : 30;
        return Math.max(daysInMonth, allInSeason);
      })(),
      participants,
      dnpPlayers,
      firstPlace,
      secondPlace,
      thirdPlace,
      utterGuffPlayers,
      beforeSnapshot,
      afterSnapshot,
      groupRecordsBroken,
      personalRecordsBroken,
      isSeasonFinale,
      finaleSpoonPlayers,
      finaleSpoonScore,
      finaleGuffPlayers,
      finaleChampionPlayers,
    };
  }, [analytics.sessions, players, selectedSessionIndex]);

  // Auto-trigger the Season Finale ceremony overlay when on Today's Scores for the last day of a season
  useEffect(() => {
    if (activeTab !== 'today' || !dailyRecap?.isSeasonFinale) {
      setShowFinaleOverlay(false);
      setFinaleStep(0);
      return;
    }
    if (dismissedFinaleKey === dailyRecap.session.sessionKey) return;

    setShowFinaleOverlay(true);
    setFinaleStep(1); // Wooden Spoon spotlight
    const tGuff = setTimeout(() => setFinaleStep(2), 2600); // Utter Guff spotlight (Spoon shrinks to bottom)
    const tCrown = setTimeout(() => setFinaleStep(3), 5200); // Crown spotlight (Spoon + Guff at bottom)
    const tAll = setTimeout(() => setFinaleStep(4), 7800); // All 3 parked at bottom / summary

    return () => {
      clearTimeout(tGuff);
      clearTimeout(tCrown);
      clearTimeout(tAll);
    };
  }, [activeTab, dailyRecap?.isSeasonFinale, dailyRecap?.session?.sessionKey, dismissedFinaleKey]);

  function openModalForDate(dateStr: string, mode: 'upsert' | 'delete' = 'upsert') {
    setModalMode(mode);
    setPlayedDate(dateStr);
    setFormError('');
    setFormSuccess('');

    const matchingEntries = entries.filter((e) => e.played_date === dateStr);
    setGameLabel(matchingEntries[0]?.game_label || '');

    const nextForm: Record<string, { score: string; lowballs: string }> = {};
    players.forEach((p) => {
      const existing = matchingEntries.find((e) => e.player_id === p.id);
      nextForm[p.id] = existing
        ? { score: String(existing.score), lowballs: String(existing.lowballs) }
        : { score: '', lowballs: '0' };
    });
    setFormScores(nextForm);
    setShowAddModal(true);
  }

  function togglePlayerLine(playerName: string) {
    setHiddenPlayers((prev) => ({ ...prev, [playerName]: !prev[playerName] }));
  }

  function handleTouchStart(e: React.TouchEvent) {
    touchStartX.current = e.touches[0].clientX;
  }

  function handleTouchEnd(e: React.TouchEvent) {
    if (touchStartX.current === null || analytics.sessions.length === 0) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(dx) < 50) return;
    if (dx > 0) {
      // Swipe right -> previous game
      setSelectedSessionIndex((i) => Math.max(0, i - 1));
    } else {
      // Swipe left -> next game
      setSelectedSessionIndex((i) => Math.min(analytics.sessions.length - 1, i + 1));
    }
  }

  async function handleCopyRecap() {
    const latest = analytics.sessions[analytics.sessions.length - 1];
    if (!latest) return;

    const seasonKey = getSeasonKey(latest.played_date);
    const useNew = isNewRulesSeason(seasonKey);

    const latestHandicaps = useNew
      ? computeHandicapsForDate(players, analytics.sessions, latest.played_date)
      : undefined;

    const participants = players
      .filter((p) => latest.scoresByPlayer[p.id] !== undefined)
      .map((p) => {
        const sc = latest.scoresByPlayer[p.id];
        const ptInfo = scoreSessionPoints(latest, p.id, useNew, latestHandicaps);
        return {
          name: p.name,
          ...sc,
          penalty: ptInfo.penalty,
          netScore: ptInfo.netScore,
          handicap: ptInfo.handicap,
        };
      })
      .sort((a, b) => (useNew ? a.netScore - b.netScore : a.score - b.score));

    const medals = ['🥇', '🥈', '🥉', '4️⃣'];
    const dateHeading = `${formatDateUK(latest.played_date)}${latest.game_label ? ` (${latest.game_label})` : ''}`;

    const seasonRowsForRecap = computeSeasonSnapshot(
      players,
      analytics.sessions.filter((s) => getSeasonKey(s.played_date) === seasonKey),
      analytics.sessions
    ).sort((a, b) => a.rankIndex - b.rankIndex);

    const lines = [
      `🏆 *LOWBALL RECAP — ${dateHeading}*`,
      '',
      ...participants.map((p, i) => {
        const tier = getLeagueForScore(p.score).name;
        const lbText = p.lowballs > 0 ? ` • ${p.lowballs} LB` : '';
        const penText = p.penalty < 0 ? ' • -1 pt (550+)' : '';
        const hText = useNew && p.handicap > 0 ? ` (${p.netScore})` : '';
        const apiPlayerMatch = todayApiStatus?.players.find(
          (x) => matchApiPlayerToLeague(x, players)?.name === p.name
        );
        const waText =
          apiPlayerMatch?.result && apiPlayerMatch.result.wrongAnswers > 0
            ? ` • ${apiPlayerMatch.result.wrongAnswers} WA`
            : '';
        return `${medals[i] || '•'} *${p.name}*: ${p.score}${hText} (${tier}${lbText}${waText}${penText})`;
      }),
      '',
      `📊 *Group Avg:* ${latest.groupAvg !== null ? latest.groupAvg.toFixed(1) : '-'}`,
      '',
      `📋 *${formatSeasonLabel(seasonKey)} Standings (${useNew ? '4-2-1-0, -1 for 550+ last' : '3-1-0'}):*`,
      ...seasonRowsForRecap.map((st) => {
        const recStr = useNew
          ? `${st.wins}-${st.seconds}-${st.thirds}-${st.zeros}`
          : `${st.wins}-${st.seconds}-${st.zeros}`;
        return `${st.rankIndex + 1}. ${st.player.name} — *${st.pts} pts* (${recStr})`;
      }),
    ];

    await navigator.clipboard.writeText(lines.join('\n'));
    setCopiedRecap(true);
    setTimeout(() => setCopiedRecap(false), 2500);
  }

  async function handleModalSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    const expectedPin = process.env.NEXT_PUBLIC_ADMIN_PIN || '2690';
    if (pinInput.trim() !== expectedPin) {
      setFormError('Incorrect Admin PIN.');
      return;
    }

    setSubmitting(true);

    const normalizedLabel = gameLabel.trim() || null;
    const existingForDate = entries.filter(
      (ex) =>
        ex.played_date === playedDate &&
        (ex.game_label || null) === normalizedLabel
    );

    if (modalMode === 'delete') {
      let query = supabase
        .from('daily_scores')
        .delete()
        .eq('played_date', playedDate);
      query = normalizedLabel
        ? query.eq('game_label', normalizedLabel)
        : query.is('game_label', null);

      const { error } = await query;
      setSubmitting(false);
      if (error) {
        setFormError(error.message);
        return;
      }
      setShowAddModal(false);
      await fetchData();
      showToast(`Deleted scores for ${formatDateUK(playedDate)}`);
      return;
    }

    const toUpdate = players
      .filter((p) => {
        const existing = existingForDate.find((ex) => ex.player_id === p.id);
        return existing && formScores[p.id]?.score !== '' && formScores[p.id]?.score !== undefined;
      })
      .map((p) => {
        const existing = existingForDate.find((ex) => ex.player_id === p.id)!;
        return {
          id: existing.id,
          score: Number(formScores[p.id].score),
          lowballs: Number(formScores[p.id].lowballs || 0),
          game_label: normalizedLabel,
        };
      });

    const toInsert = players
      .filter((p) => {
        const existing = existingForDate.find((ex) => ex.player_id === p.id);
        return !existing && formScores[p.id]?.score !== '' && formScores[p.id]?.score !== undefined;
      })
      .map((p) => ({
        played_date: playedDate,
        game_label: normalizedLabel,
        player_id: p.id,
        score: Number(formScores[p.id].score),
        lowballs: Number(formScores[p.id].lowballs || 0),
      }));

    const clearedIds = existingForDate
      .filter((ex) => formScores[ex.player_id]?.score === '')
      .map((ex) => ex.id);

    if (toUpdate.length === 0 && toInsert.length === 0 && clearedIds.length === 0) {
      setSubmitting(false);
      setFormError('Enter at least one player score.');
      return;
    }

    if (clearedIds.length > 0) {
      const { error: delError } = await supabase
        .from('daily_scores')
        .delete()
        .in('id', clearedIds);
      if (delError) {
        setSubmitting(false);
        setFormError(delError.message);
        return;
      }
    }

    for (const row of toUpdate) {
      const { error } = await supabase
        .from('daily_scores')
        .update({
          score: row.score,
          lowballs: row.lowballs,
          game_label: row.game_label,
        })
        .eq('id', row.id);
      if (error) {
        setSubmitting(false);
        setFormError(error.message);
        return;
      }
    }

    if (toInsert.length > 0) {
      const { error } = await supabase.from('daily_scores').insert(toInsert);
      if (error) {
        setSubmitting(false);
        setFormError(error.message);
        return;
      }
    }

    setSubmitting(false);
    setShowAddModal(false);
    setGameLabel('');
    await fetchData();
    const count = toUpdate.length + toInsert.length;
    showToast(
      `Saved ${count} ${count === 1 ? 'score' : 'scores'} for ${formatDateUK(playedDate)}`
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#102624] flex items-center justify-center text-[#F2ECD9] font-bold tracking-wide text-lg">
        Loading Lowball Tracker...
      </div>
    );
  }

  const ROW_HEIGHT = 56;
  const activeSeasonSummary = seasonSummaries.find((m) => m.seasonKey === selectedSeason);
  const showFourPlaceRecord =
    selectedSeason === 'ALL' ? false : isNewRulesSeason(selectedSeason);
  const isSelectedSeasonLive = selectedSeason === currentCalendarSeason;
  const formDotColor: Record<1 | 2 | 3 | 4 | '4p', string> = {
    1: 'bg-amber-400',
    2: 'bg-slate-400',
    3: 'bg-amber-700',
    4: 'bg-[#0B1218] ring-1 ring-inset ring-[#A7C4C8]/60',
    '4p': 'bg-red-600',
  };

  return (
    <div className="min-h-screen lowball-theme text-[#F2ECD9] pb-12">
      {/* Lowball App Typography & Theme Helpers */}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Barlow+Condensed:ital,wght@0,700;0,800;0,900;1,700;1,800;1,900&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');
        .lowball-theme {
          font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
          background: radial-gradient(ellipse at top, #183d39 0%, #102624 55%, #0b1a19 100%);
        }
        .font-lowball {
          font-family: 'Barlow Condensed', system-ui, sans-serif;
          letter-spacing: 0.02em;
        }
        .lowball-wordmark {
          font-family: 'Barlow Condensed', system-ui, sans-serif;
          font-style: italic;
          font-weight: 900;
          letter-spacing: 0.01em;
          text-shadow: 0 2px 0 #0B1F2A;
        }
        .btn-lowball-mint {
          background-color: #4ADE80;
          color: #0D281D;
          box-shadow: 0 3px 0 #1E7E46;
        }
        .btn-lowball-mint:hover {
          background-color: #5EE691;
        }
        .btn-lowball-mint:active {
          transform: translateY(1px);
          box-shadow: 0 2px 0 #1E7E46;
        }
        .btn-lowball-sky {
          background-color: #8FD3F4;
          color: #0E2533;
          box-shadow: 0 3px 0 #3C86A8;
        }
        .btn-lowball-sky:hover {
          background-color: #A6DDF7;
        }
        @keyframes goldConfettiFall {
          0% {
            transform: translate3d(0, -10vh, 0) rotate(0deg);
            opacity: 1;
          }
          80% {
            opacity: 1;
          }
          100% {
            transform: translate3d(var(--drift, 40px), 105vh, 0) rotate(720deg);
            opacity: 0;
          }
        }
        .finale-confetti-piece {
          position: absolute;
          top: -16px;
          border-radius: 2px;
          pointer-events: none;
          animation: goldConfettiFall var(--dur, 2.8s) cubic-bezier(0.22, 0.61, 0.36, 1) var(--delay, 0s) forwards;
        }
        .finale-stage-item {
          position: absolute;
          inset: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          transition: transform 850ms cubic-bezier(0.22, 1, 0.36, 1), opacity 600ms ease-out;
          will-change: transform, opacity;
        }
      `}</style>

      {/* Inline Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#112830] text-[#F2ECD9] text-xs sm:text-sm font-bold px-4 py-2.5 rounded-xl shadow-xl border-2 border-[#4ADE80] flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Lowball App Header (Compact on mobile) */}
      <header className="bg-[#112830] border-b border-[#F8D258]/30 text-[#F2ECD9] shadow-lg">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-3 sm:py-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <img
              src="/guff.jpeg"
              alt="Lowball Tracker"
              className="w-9 h-9 sm:w-12 sm:h-12 rounded-xl object-cover border-2 border-[#F8D258]/80 shadow-md shrink-0"
            />
            <div className="min-w-0">
              <h1 className="lowball-wordmark text-2xl sm:text-3xl leading-none truncate uppercase">
                <span className="text-[#F2ECD9]">LOW</span>
                <span className="text-[#F8D258]">BALL</span>
                <span className="text-[#8FD3F4] ml-1.5 text-xl sm:text-2xl">TRACKER</span>
              </h1>
              <p className="hidden sm:block text-xs text-[#A7C4C8] font-medium mt-0.5">
                Seasons, Podiums, Trophy Cabinet &amp; Profiles
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {analytics.sessions.length > 0 && (
              <button
                onClick={handleCopyRecap}
                aria-label="Copy WhatsApp Recap"
                title="Copy WhatsApp Recap"
                className="btn-lowball-sky text-xs sm:text-sm font-extrabold px-2.5 sm:px-3.5 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer"
              >
                {copiedRecap ? (
                  <Check className="w-4 h-4 text-[#0E2533]" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {copiedRecap ? 'Copied!' : 'WhatsApp Recap'}
                </span>
              </button>
            )}
            <button
              onClick={() => openModalForDate(new Date().toISOString().split('T')[0], 'upsert')}
              className="btn-lowball-mint text-xs sm:text-sm font-extrabold px-3 sm:px-4 py-2 rounded-xl flex items-center gap-1.5 sm:gap-2 transition cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              <span className="sm:hidden">Log</span>
              <span className="hidden sm:inline">Log / Edit</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-7xl mx-auto px-3 sm:px-4 flex gap-1.5 sm:gap-2 border-t border-[#224552] pt-2 pb-2 overflow-x-auto">
          {[
            { id: 'today', label: "Today's Scores", shortLabel: 'Today', icon: Flame },
            { id: 'overview', label: 'Leaderboard & Overview', shortLabel: 'Leaderboard', icon: Trophy },
            { id: 'profile', label: 'Solo Player Profiles', shortLabel: 'Profiles', icon: User },
            { id: 'api', label: 'Round Breakdown', shortLabel: 'Rounds', icon: Activity },
            { id: 'log', label: 'Match Log & Rules', shortLabel: 'Match Log', icon: Calendar },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as 'overview' | 'today' | 'profile' | 'log' | 'api')}
                className={`px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-bold rounded-xl flex items-center gap-1.5 sm:gap-2 transition whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-[#F8D258] text-[#112636] shadow-sm'
                    : 'text-[#B6CDD1] hover:text-[#F2ECD9] hover:bg-[#1A3B48]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">{tab.label}</span>
                <span className="sm:hidden">{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-3 sm:px-4 pt-5 sm:pt-6 space-y-6">
        {/* ================= TAB 1: LEADERBOARD & OVERVIEW ================= */}
        {activeTab === 'overview' && (
          <>
            {/* Season Selector Bar with Live Dot */}
            <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="text-xs font-bold uppercase text-[#8FB0BA]">Season:</span>
                <select
                  value={selectedSeason}
                  onChange={(e) => setSelectedSeason(e.target.value)}
                  className="border border-[#2E5E70] rounded-xl px-3 py-1.5 text-sm font-bold bg-[#112633] text-[#F2ECD9]"
                >
                  <option value="ALL">All-Time Archive</option>
                  {availableSeasons.map((sk) => (
                    <option key={sk} value={sk}>
                      {formatSeasonLabel(sk)}
                    </option>
                  ))}
                </select>
                {isSelectedSeasonLive && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 bg-[#4ADE80]/15 border border-[#4ADE80]/40 px-2 py-0.5 rounded-full text-[#4ADE80]">
                    <span className="w-2 h-2 rounded-full bg-[#4ADE80] animate-pulse" />
                    Live
                  </span>
                )}
              </div>

              <div className="text-xs font-semibold text-[#8FB0BA]">
                {ENABLE_550_PENALTY
                  ? '550+ last-place penalty: -1 pt (Season 2+)'
                  : '550+ Penalty Disabled'}
              </div>
            </div>

            {/* Swapped Layout: Season Standings FIRST (top on mobile, left on desktop) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-4 bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden">
                <div className="bg-[#112633] text-[#F2ECD9] font-lowball uppercase text-base sm:text-lg px-4 py-2.5 font-extrabold tracking-wide border-b border-[#264E5E] flex items-center justify-between gap-2">
                  <span>SEASON STANDINGS</span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-amber-300 font-semibold">
                      {selectedSeason === 'ALL'
                        ? 'All-Time'
                        : isNewRulesSeason(selectedSeason)
                        ? '4-2-1-0 (-1)'
                        : '3-1-0'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowStandingsInfo((v) => !v)}
                      aria-label="Icon key"
                      title="What the icons mean"
                      className="text-slate-300 hover:text-white transition cursor-pointer"
                    >
                      <Info className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {showStandingsInfo && (
                  <div className="bg-[#122B37] border-b border-[#264E5E] px-4 py-2.5 text-xs text-[#DCE9EC] flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                      1st
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
                      2nd
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-700" />
                      3rd
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-[#0B1218] ring-1 ring-inset ring-[#A7C4C8]/60" />
                      4th
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-red-600" />
                      4th (550+ / -1 pt)
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Flame className="w-3 h-3 text-amber-600" />
                      Win streak
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Crown className="w-3 h-3 text-amber-400 fill-amber-400" />
                      Reigning champ
                    </span>
                  </div>
                )}
                {filteredSessions.length === 0 ? (
                  <div className="p-8 text-center">
                    <div className="text-sm font-bold text-[#F2ECD9]">
                      {selectedSeason === '2027-01'
                        ? 'Starts 1 Jan 2027 • First match sets the pace'
                        : 'No matches logged in this season yet'}
                    </div>
                    <p className="text-xs text-[#A7C4C8] mt-1">
                      Standings will populate automatically once the first score is saved.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-[#1D4052] text-[#A7C4C8] text-[11px] font-bold uppercase tracking-wider">
                        <tr>
                          <th className="px-2.5 py-2.5 text-center">#</th>
                          <th className="px-2.5 py-2.5 text-left">Player</th>
                          <th className="px-2.5 py-2.5 text-center">Pts</th>
                          <th className="px-2.5 py-2.5 text-center">
                            {showFourPlaceRecord ? '1-2-3-4' : 'W-2nd-0'}
                          </th>
                          <th className="px-2.5 py-2.5 text-center">Pts/G</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#244A59]">
                        {seasonTableRows.map((row, idx) => {
                          const played = row.wins + row.seconds + row.thirds + row.zeros;
                          const isLeader = idx === 0 && played > 0;
                          const isLast =
                            idx === seasonTableRows.length - 1 &&
                            played > 0 &&
                            seasonTableRows.length >= 4;
                          const isReigningChamp = completedHonours.reigningChampIds.has(
                            row.player.id
                          );
                          return (
                            <tr
                              key={row.player.id}
                              className={
                                isLeader
                                  ? 'bg-[#4ADE80]/15 font-semibold'
                                  : isLast
                                  ? 'bg-[#FF6B6B]/15'
                                  : ''
                              }
                            >
                              <td className="px-2.5 py-3 text-center font-bold">
                                {row.rankIndex + 1}
                              </td>
                              <td className="px-2.5 py-2.5 font-bold">
                                <div className="flex items-center gap-2">
                                  <div className="relative shrink-0">
                                    <img
                                      src={getPlayerAvatar(row.player.name)}
                                      alt={row.player.name}
                                      className="w-8 h-8 rounded-full object-cover object-top border bg-slate-100"
                                      style={{ borderColor: row.player.color_hex }}
                                    />
                                    {isReigningChamp && (
                                      <Crown className="w-4 h-4 text-[#F8D258] fill-[#F8D258] absolute -top-2 -right-2 drop-shadow rotate-12" />
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="truncate">{row.player.name}</span>
                                      {completedHonours.reigningGuffIds.has(row.player.id) && (
                                        <span title="Reigning Utter Guff" className="shrink-0 leading-none">
                                          <GuffText prefix="UTTER" size="xs" />
                                        </span>
                                      )}
                                      {row.winStreak >= 2 && (
                                        <span
                                          title={`${row.winStreak} wins in a row`}
                                          className="inline-flex items-center gap-0.5 text-[10px] font-black bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full"
                                        >
                                          <Flame className="w-2.5 h-2.5 text-amber-600" />
                                          {row.winStreak}
                                        </span>
                                      )}
                                    </div>
                                    {row.recentForm.length > 0 && (
                                      <div
                                        className="flex items-center gap-1 mt-0.5"
                                        title="Last 5 finishes (gold=1st, silver=2nd, bronze=3rd, black=4th, red=4th 550+)"
                                      >
                                        {row.recentForm.map((pos, fIdx) => (
                                          <span
                                            key={fIdx}
                                            className={`w-2 h-2 rounded-full shrink-0 ${formDotColor[pos]}`}
                                          />
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td className="px-2.5 py-3 text-center font-extrabold text-base tabular-nums">
                                {row.pts}
                              </td>
                              <td className="px-2.5 py-3 text-center font-mono text-xs whitespace-nowrap">
                                {showFourPlaceRecord ? (
                                  <>
                                    <span className="text-[#4ADE80] font-bold">{row.wins}</span>-
                                    <span className="text-[#8FD3F4] font-bold">{row.seconds}</span>-
                                    <span className="text-[#F8D258] font-bold">{row.thirds}</span>-
                                    <span className="text-[#FF6B6B] font-bold">{row.zeros}</span>
                                  </>
                                ) : (
                                  <>
                                    <span className="text-[#4ADE80] font-bold">{row.wins}</span>-
                                    <span className="text-[#CBD5E1] font-bold">{row.seconds}</span>-
                                    <span className="text-[#FF6B6B] font-bold">
                                      {row.zeros + row.thirds}
                                    </span>
                                  </>
                                )}
                              </td>
                              <td className="px-2.5 py-3 text-center tabular-nums">
                                {played > 0 ? (row.pts / played).toFixed(2) : '-'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Overall Standings Ranked with Sortable Headers */}
              <div className="lg:col-span-8 bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden">
                <div className="bg-[#112633] text-[#F2ECD9] font-lowball uppercase text-base sm:text-lg px-4 py-2.5 font-extrabold tracking-wide border-b border-[#264E5E] flex items-center justify-between gap-2">
                  <span>OVERALL STANDINGS</span>
                  <span className="text-[11px] font-medium text-slate-300">
                    Tap column headers to sort
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-[#1D4052] text-[#A7C4C8] text-[11px] font-bold uppercase tracking-wider">
                      <tr>
                        <th className="px-2 py-2.5 text-center">#</th>
                        <th className="px-2 py-2.5">Player</th>
                        {(
                          [
                            ['played', 'GP'],
                            ['avg', 'Avg'],
                            ['best', 'Best'],
                            ['worst', 'Worst'],
                            ['over550Count', '550+'],
                            ['wins', 'Wins'],
                          ] as Array<[OverallSortKey, string]>
                        ).map(([key, label]) => (
                          <th
                            key={key}
                            onClick={() => handleOverallSort(key)}
                            className="px-2 py-2.5 text-center cursor-pointer select-none hover:bg-[#275166] transition whitespace-nowrap"
                          >
                            <span className="inline-flex items-center justify-center gap-0.5">
                              {label}
                              <ArrowUpDown
                                className={`w-3 h-3 ${
                                  overallSortKey === key ? 'text-amber-300' : 'opacity-40'
                                }`}
                              />
                            </span>
                          </th>
                        ))}
                        <th className="px-2 py-2.5 text-center">League</th>
                        <th className="px-2 py-2.5 text-center">Latest</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#244A59]">
                      {overallTableRows.map((st, idx) => {
                        const isReigningChamp = completedHonours.reigningChampIds.has(st.player.id);
                        return (
                          <tr
                            key={st.player.id}
                            onClick={() => {
                              setSelectedPlayerId(st.player.id);
                              setActiveTab('profile');
                            }}
                            className={`cursor-pointer hover:bg-[#1E4356] transition ${
                              idx === 0 && st.played > 0 ? 'bg-[#4ADE80]/15 font-semibold' : ''
                            }`}
                          >
                            <td className="px-2 py-3 text-center font-bold">{st.rank}</td>
                            <td className="px-2 py-2.5 font-bold whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <div className="relative shrink-0">
                                  <img
                                    src={getPlayerAvatar(st.player.name)}
                                    alt={st.player.name}
                                    className="w-8 h-8 rounded-full object-cover object-top border bg-slate-100"
                                    style={{ borderColor: st.player.color_hex }}
                                  />
                                  {isReigningChamp && (
                                    <Crown className="w-4 h-4 text-[#F8D258] fill-[#F8D258] absolute -top-2 -right-2 drop-shadow rotate-12" />
                                  )}
                                </div>
                                <span className="inline-flex items-center gap-1.5">
                                  <span>{st.player.name}</span>
                                  {completedHonours.reigningGuffIds.has(st.player.id) && (
                                    <span title="Reigning Utter Guff" className="shrink-0 leading-none">
                                      <GuffText prefix="UTTER" size="xs" />
                                    </span>
                                  )}
                                </span>
                              </div>
                            </td>
                            <td className="px-2 py-3 text-center tabular-nums">{st.played}</td>
                            <td className="px-2 py-3 text-center font-bold tabular-nums">
                              {st.avg !== null ? st.avg.toFixed(1) : '-'}
                            </td>
                            <td className="px-2 py-3 text-center tabular-nums">{st.best ?? '-'}</td>
                            <td className="px-2 py-3 text-center tabular-nums">{st.worst ?? '-'}</td>
                            <td className="px-2 py-3 text-center font-bold text-[#FF6B6B] tabular-nums">
                              {st.over550Count}
                            </td>
                            <td className="px-2 py-3 text-center tabular-nums">{st.wins}</td>
                            <td className="px-2 py-3 text-center text-xs whitespace-nowrap">{st.commonLeague}</td>
                            <td className="px-2 py-3 text-center font-semibold tabular-nums">
                              {st.latest ?? '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Trophy Cabinet & Season Awards */}
            <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden">
              <div className="bg-[#112633] text-[#F2ECD9] font-lowball uppercase text-base sm:text-lg px-4 py-2.5 font-extrabold tracking-wide border-b border-[#264E5E] flex items-center justify-between gap-2">
                <span>TROPHY CABINET &amp; SEASON HONOURS</span>
                <button
                  type="button"
                  onClick={() => setShowTrophyInfo((v) => !v)}
                  aria-label="Trophy cabinet key"
                  title="What the trophy cabinet icons mean"
                  className="text-slate-300 hover:text-white transition cursor-pointer"
                >
                  <Info className="w-4 h-4" />
                </button>
              </div>
              {showTrophyInfo && (
                <div className="bg-[#122B37] border-b border-[#264E5E] px-4 py-2.5 text-xs text-[#DCE9EC] flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <img src="/trophy.png" alt="Trophy" className="w-4 h-5 object-contain" />
                    <span><strong>Titles:</strong> 1st place in a completed season</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <img src="/spoon.png" alt="Spoon" className="w-3.5 h-4 object-contain" />
                    <span><strong>Spoons:</strong> Highest single score in a completed season</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <GuffText prefix="UTTER" size="xs" />
                    <span>Last place finish in a completed season</span>
                  </span>
                </div>
              )}
              <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {players.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border border-[#264E5E] bg-[#122B37] p-3 flex flex-col items-center text-center bg-[#122B37] border-[#264E5E]"
                    >
                      <div className="text-xs font-extrabold text-[#F2ECD9] mb-2">{p.name}</div>
                      <div className="flex items-center gap-2.5 mb-2">
                        <div className="flex items-center gap-0.5" title="Season titles">
                          <img src="/trophy.png" alt="Trophy" className="w-6 h-7 object-contain" />
                          <span className="text-sm font-black text-[#F8D258]">
                            {completedHonours.trophyCounts[p.id] || 0}
                          </span>
                        </div>
                        <div className="flex items-center gap-0.5" title="Wooden spoons">
                          <img src="/spoon.png" alt="Spoon" className="w-5 h-6 object-contain" />
                          <span className="text-sm font-black text-[#A7C4C8]">
                            {completedHonours.spoonCounts[p.id] || 0}
                          </span>
                        </div>
                      </div>
                      <div
                        className="flex items-center gap-1 pt-1.5 border-t border-[#244A59]/80 w-full justify-center"
                        title="Utter Guff finishes (last in season)"
                      >
                        <GuffText prefix="UTTER" size="xs" />
                        <span className="text-xs font-black text-[#F2ECD9]">
                          {completedHonours.utterGuffCounts[p.id] || 0}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {activeSeasonSummary && (
                  <div className="lg:col-span-5 rounded-xl border border-[#264E5E] bg-[#122B37] p-3.5 bg-[#122B37] border-[#264E5E] space-y-2 text-xs">
                    <div className="font-extrabold text-[#F8D258] text-sm mb-1.5">
                      {activeSeasonSummary.label} Awards
                    </div>
                    <div className="flex items-center justify-between gap-2 border-b border-[#244A59]/70 pb-1.5">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#A7C4C8]">
                        <Target className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        Most Lowballs
                      </span>
                      <span className="font-bold text-[#F2ECD9] text-right">
                        {activeSeasonSummary.mostLowballs
                          ? `${activeSeasonSummary.mostLowballs.holders.join(', ')} (${activeSeasonSummary.mostLowballs.value})`
                          : '-'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-b border-[#244A59]/70 pb-1.5">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#A7C4C8]">
                        <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        Corker (Lowest)
                      </span>
                      <span className="font-bold text-[#F2ECD9] text-right">
                        {activeSeasonSummary.corker
                          ? `${activeSeasonSummary.corker.holders.join(', ')} (${activeSeasonSummary.corker.value})`
                          : '-'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-b border-[#244A59]/70 pb-1.5">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#A7C4C8]">
                        <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                        Shocker (Highest)
                      </span>
                      <span className="font-bold text-[#F2ECD9] text-right">
                        {activeSeasonSummary.shocker
                          ? `${activeSeasonSummary.shocker.holders.join(', ')} (${activeSeasonSummary.shocker.value})`
                          : '-'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#A7C4C8]">
                        <Activity className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                        Most Consistent
                      </span>
                      <span className="font-bold text-[#F2ECD9] text-right">
                        {activeSeasonSummary.mostConsistent
                          ? activeSeasonSummary.mostConsistent.name
                          : '-'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* All-Time / Season Records Table */}
            <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden">
              <div className="bg-[#112633] text-[#F2ECD9] font-lowball uppercase text-base sm:text-lg px-4 py-2.5 font-extrabold tracking-wide border-b border-[#264E5E] flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2">
                  <Award className="w-4 h-4 text-[#F8D258]" />
                  {recordsSeason === 'ALL'
                    ? 'ALL-TIME LOWBALL RECORDS'
                    : `${formatSeasonShortLabel(recordsSeason).toUpperCase()} LOWBALL RECORDS`}
                </span>
                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] font-sans font-semibold normal-case text-[#A7C4C8] hidden sm:inline">
                    {recordsSessions.length} {recordsSessions.length === 1 ? 'game' : 'games'}
                  </span>
                  <select
                    value={recordsSeason}
                    onChange={(e) => setRecordsSeason(e.target.value)}
                    aria-label="Records season filter"
                    className="bg-[#112633] border border-[#2E5E70] text-[#F2ECD9] font-sans text-xs font-bold rounded-xl px-2.5 py-1 normal-case"
                  >
                    <option value="ALL">All-Time</option>
                    {availableSeasons.map((sk) => (
                      <option key={sk} value={sk}>
                        {formatSeasonLabel(sk)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {allTimeRecords.length === 0 ? (
                <div className="p-8 text-center text-sm font-semibold text-[#A7C4C8]">
                  No records logged for {formatSeasonLabel(recordsSeason)} yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-[#1D4052] text-[#A7C4C8] text-[11px] font-bold uppercase tracking-wider">
                      <tr>
                        <th className="px-4 py-2.5 text-left">Record</th>
                        <th className="px-4 py-2.5 text-left">Holder</th>
                        <th className="px-4 py-2.5 text-right">Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#244A59]">
                      {allTimeRecords.map((rec) => (
                        <tr key={rec.title} className="hover:bg-[#1E4356] transition">
                          <td className="px-4 py-2.5 font-bold text-[#F2ECD9] whitespace-nowrap">
                            {rec.title}
                          </td>
                          <td className="px-4 py-2.5 font-semibold text-[#DCE9EC]">
                            {rec.holder}
                          </td>
                          <td className={`px-4 py-2.5 text-right font-lowball text-xl font-extrabold tabular-nums whitespace-nowrap ${rec.accent}`}>
                            {rec.value}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Group Daily Score Progression Chart (Filtered by Season Dropdown + Custom Tooltip) */}
            <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] p-4 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-bold text-[#F2ECD9] font-lowball uppercase text-xl sm:text-2xl tracking-wide">
                    Daily Score Progression ({groupChartSeason === 'ALL' ? 'All-Time' : formatSeasonLabel(groupChartSeason)})
                  </h2>
                  <p className="text-xs text-[#A7C4C8]">
                    Click a player name in the legend to show/hide
                  </p>
                </div>
                <select
                  value={groupChartSeason}
                  onChange={(e) => setGroupChartSeason(e.target.value)}
                  aria-label="Progression chart season filter"
                  className="bg-[#112633] border border-[#2E5E70] text-[#F2ECD9] text-xs font-bold rounded-xl px-2.5 py-1.5"
                >
                  <option value="ALL">All-Time</option>
                  {availableSeasons.map((sk) => (
                    <option key={sk} value={sk}>
                      {formatSeasonLabel(sk)}
                    </option>
                  ))}
                </select>
              </div>
              {filteredChartData.length === 0 ? (
                <div className="h-56 flex items-center justify-center text-sm font-semibold text-slate-400 border-2 border-dashed border-[#264E5E] rounded-xl">
                  No scores plotted for this season yet.
                </div>
              ) : (
                <div className="h-80 sm:h-96 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={filteredChartData} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#244A59" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#A7C4C8" }} angle={-35} textAnchor="end" height={55} />
                      <YAxis domain={[0, 700]} tick={{ fontSize: 11, fill: "#A7C4C8" }} />
                      <Tooltip content={<CustomScoreTooltip />} />
                      <Legend
                        verticalAlign="top"
                        height={36}
                        wrapperStyle={{ cursor: 'pointer' }}
                        onClick={(e) => {
                          if (e && e.value) togglePlayerLine(String(e.value));
                        }}
                      />
                      {players.map((p) => (
                        <Line
                          key={p.id}
                          type="linear"
                          dataKey={p.name}
                          stroke={p.color_hex}
                          strokeWidth={2.5}
                          dot={{ r: 4 }}
                          hide={!!hiddenPlayers[p.name]}
                          connectNulls
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </>
        )}

        {/* ================= TAB 2: TODAY'S SCORES ================= */}
        {activeTab === 'today' && (
          <div className="space-y-6 max-w-3xl mx-auto">
            {!dailyRecap ? (
              <div className="bg-[#173342] rounded-2xl border border-[#264E5E] p-10 text-center text-[#A7C4C8] font-semibold">
                No games logged yet. Tap &ldquo;Log / Edit&rdquo; to add your first match!
              </div>
            ) : (
              <>
                {/* Date Stepper + Animated Podium Card (Swipe & Arrow Key Enabled) */}
                <div
                  className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden"
                  onTouchStart={handleTouchStart}
                  onTouchEnd={handleTouchEnd}
                >
                  <div className="bg-[#112633] text-[#F2ECD9] px-3 sm:px-5 py-3 border-b border-[#264E5E] flex items-center justify-between gap-2">
                    <button
                      onClick={() => setSelectedSessionIndex((i) => Math.max(0, i - 1))}
                      disabled={dailyRecap.sessionIndex === 0}
                      className="p-1.5 rounded-lg hover:bg-[#1F4252] disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                      aria-label="Previous game"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>

                    <div className="text-center flex flex-col items-center">
                      <div className="font-bold text-sm sm:text-base tracking-wide flex items-center justify-center gap-2">
                        <span>{formatDateUK(dailyRecap.session.played_date)}</span>
                        {dailyRecap.session.game_label && (
                          <span className="text-xs bg-indigo-500 text-white px-2 py-0.5 rounded-full font-semibold">
                            {dailyRecap.session.game_label}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-300">
                        {dailyRecap.seasonShortLabel} • Game {dailyRecap.seasonGameNumber} of{' '}
                        {dailyRecap.seasonTotalGames}
                      </div>
                      {dailyRecap.sessionIndex < dailyRecap.totalSessions - 1 && (
                        <button
                          onClick={() => setSelectedSessionIndex(dailyRecap.totalSessions - 1)}
                          className="mt-1.5 text-[11px] font-bold bg-[#4ADE80] hover:bg-[#5EE691] text-[#0D281D] font-extrabold px-2.5 py-0.5 rounded-full transition cursor-pointer"
                        >
                          Go to Today
                        </button>
                      )}
                      {dailyRecap.isSeasonFinale && (
                        <button
                          onClick={() => {
                            setDismissedFinaleKey(null);
                            setShowFinaleOverlay(true);
                            setFinaleStep(1);
                          }}
                          className="mt-1.5 text-[11px] font-extrabold bg-[#F8D258] hover:bg-[#FFE074] text-[#112633] px-2.5 py-0.5 rounded-full transition cursor-pointer inline-flex items-center gap-1"
                        >
                          <Crown className="w-3 h-3" /> Replay Season Finale
                        </button>
                      )}
                    </div>

                    <button
                      onClick={() =>
                        setSelectedSessionIndex((i) => Math.min(dailyRecap.totalSessions - 1, i + 1))
                      }
                      disabled={dailyRecap.sessionIndex >= dailyRecap.totalSessions - 1}
                      className="p-1.5 rounded-lg hover:bg-[#1F4252] disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                      aria-label="Next game"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Animated Podium Stage */}
                  <div className="px-4 pt-8 pb-6 bg-gradient-to-b from-[#132B38] to-[#173342]">
                    <div className="flex items-end justify-center gap-3 sm:gap-6 h-72 sm:h-80 max-w-md mx-auto">
                      {dailyRecap.secondPlace.length > 0 && (
                        <div className="flex-1 flex flex-col items-center justify-end h-full">
                          <div
                            className={`text-center mb-2 flex flex-col items-center transition-all duration-500 delay-300 ${
                              podiumRevealed ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
                            }`}
                          >
                            <div className="flex items-center justify-center -space-x-2 mb-1">
                              {dailyRecap.secondPlace.map((p) => (
                                <div key={p.player.id} className="relative">
                                  <img
                                    src={getPlayerAvatar(p.player.name)}
                                    alt={p.player.name}
                                    className="w-12 h-12 sm:w-14 sm:h-14 rounded-full object-cover object-top bg-slate-200 border-2 border-slate-400 shadow"
                                  />
                                  {completedHonours.reigningChampIds.has(p.player.id) && (
                                    <Crown className="w-5 h-5 text-[#F8D258] fill-[#F8D258] absolute -top-2.5 -right-2 drop-shadow rotate-12" />
                                  )}
                                </div>
                              ))}
                            </div>
                            <div className="font-extrabold text-sm sm:text-base text-[#F2ECD9] leading-tight">
                              {dailyRecap.secondPlace.map((p) => p.player.name).join(' & ')}
                            </div>
                            <div className="text-xs font-bold text-[#A7C4C8]">
                              {dailyRecap.secondPlace[0].score}
                              {dailyRecap.useNewRules && dailyRecap.secondPlace[0].handicap > 0 && (
                                <span className="block text-[10px] font-semibold opacity-80">
                                  ({dailyRecap.secondPlace[0].netScore})
                                </span>
                              )}
                            </div>
                          </div>
                          <div
                            className="w-full rounded-t-xl bg-gradient-to-b from-[#D9E4EC] to-[#9FB5C4] text-[#142B42] shadow-inner flex flex-col items-center justify-start pt-3 transition-all duration-700 ease-out"
                            style={{ height: podiumRevealed ? '44%' : '0%' }}
                          >
                            <span className="font-black text-lg sm:text-xl">2nd</span>
                            <span className="text-[11px] font-bold opacity-80">
                              {formatPointsBadge(dailyRecap.secondPlace[0].pointsEarned)}
                            </span>
                          </div>
                        </div>
                      )}

                      {dailyRecap.firstPlace.length > 0 && (
                        <div className="flex-1 flex flex-col items-center justify-end h-full">
                          <div
                            className={`text-center mb-2 flex flex-col items-center transition-all duration-500 delay-500 ${
                              podiumRevealed ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
                            }`}
                          >
                            <div className="flex items-center justify-center -space-x-2 mb-1">
                              {dailyRecap.firstPlace.map((p) => (
                                <div key={p.player.id} className="relative">
                                  <img
                                    src={getPlayerAvatar(p.player.name)}
                                    alt={p.player.name}
                                    className="w-14 h-14 sm:w-16 sm:h-16 rounded-full object-cover object-top bg-amber-100 border-2 border-amber-500 shadow-md"
                                  />
                                  {completedHonours.reigningChampIds.has(p.player.id) && (
                                    <Crown className="w-6 h-6 text-[#F8D258] fill-[#F8D258] absolute -top-3 -right-2.5 drop-shadow rotate-12" />
                                  )}
                                </div>
                              ))}
                            </div>
                            <div className="font-extrabold text-sm sm:text-base text-[#F2ECD9] leading-tight">
                              {dailyRecap.firstPlace.map((p) => p.player.name).join(' & ')}
                            </div>
                            <div className="text-xs font-bold text-[#4ADE80]">
                              {dailyRecap.firstPlace[0].score}
                              {dailyRecap.useNewRules && dailyRecap.firstPlace[0].handicap > 0 && (
                                <span className="block text-[10px] font-semibold text-[#A7C4C8] opacity-90">
                                  ({dailyRecap.firstPlace[0].netScore})
                                </span>
                              )}
                            </div>
                          </div>
                          <div
                            className="w-full rounded-t-xl bg-gradient-to-b from-[#FFE074] to-[#F5B72F] text-[#142B42] shadow-md flex flex-col items-center justify-start pt-3 transition-all duration-700 ease-out delay-150"
                            style={{ height: podiumRevealed ? '60%' : '0%' }}
                          >
                            <Trophy className="w-5 h-5 text-slate-900 mb-0.5" />
                            <span className="font-black text-lg sm:text-xl">1st</span>
                            <span className="text-[11px] font-bold opacity-85">
                              {formatPointsBadge(dailyRecap.firstPlace[0].pointsEarned)}
                            </span>
                          </div>
                        </div>
                      )}

                      {dailyRecap.thirdPlace.length > 0 && (
                        <div className="flex-1 flex flex-col items-center justify-end h-full">
                          <div
                            className={`text-center mb-2 flex flex-col items-center transition-all duration-500 delay-150 ${
                              podiumRevealed ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
                            }`}
                          >
                            <div className="flex items-center justify-center -space-x-2 mb-1">
                              {dailyRecap.thirdPlace.map((p) => (
                                <div key={p.player.id} className="relative">
                                  <img
                                    src={getPlayerAvatar(p.player.name)}
                                    alt={p.player.name}
                                    className="w-11 h-11 sm:w-12 sm:h-12 rounded-full object-cover object-top bg-orange-100 border-2 border-amber-700 shadow"
                                  />
                                  {completedHonours.reigningChampIds.has(p.player.id) && (
                                    <Crown className="w-5 h-5 text-[#F8D258] fill-[#F8D258] absolute -top-2.5 -right-2 drop-shadow rotate-12" />
                                  )}
                                </div>
                              ))}
                            </div>
                            <div className="font-extrabold text-sm sm:text-base text-[#F2ECD9] leading-tight">
                              {dailyRecap.thirdPlace.map((p) => p.player.name).join(' & ')}
                            </div>
                            <div className="text-xs font-bold text-[#A7C4C8]">
                              {dailyRecap.thirdPlace[0].score}
                              {dailyRecap.useNewRules && dailyRecap.thirdPlace[0].handicap > 0 && (
                                <span className="block text-[10px] font-semibold opacity-80">
                                  ({dailyRecap.thirdPlace[0].netScore})
                                </span>
                              )}
                            </div>
                          </div>
                          <div
                            className="w-full rounded-t-xl bg-gradient-to-b from-[#E5A97C] to-[#B86E35] text-[#142B42] shadow-inner flex flex-col items-center justify-start pt-3 transition-all duration-700 ease-out"
                            style={{ height: podiumRevealed ? '30%' : '0%' }}
                          >
                            <span className="font-black text-lg sm:text-xl">3rd</span>
                            <span className="text-[11px] font-bold opacity-85">
                              {formatPointsBadge(dailyRecap.thirdPlace[0].pointsEarned)}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Utter Guff Callout (Today tab only, for that day's last-place scores) */}
                    {dailyRecap.utterGuffPlayers.length > 0 && (
                      <div
                        className={`mt-5 pt-4 border-t border-[#244A59] flex items-center justify-center gap-2.5 flex-wrap transition-all duration-500 delay-700 ${
                          podiumRevealed ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
                        }`}
                      >
                        <div className="flex items-center -space-x-2 shrink-0">
                          {dailyRecap.utterGuffPlayers.map((p) => (
                            <img
                              key={p.player.id}
                              src={getPlayerAvatar(p.player.name)}
                              alt={p.player.name}
                              className="w-9 h-9 rounded-full object-cover object-top bg-red-100 border-2 border-red-400 shadow-sm"
                            />
                          ))}
                        </div>
                        <p className="text-sm sm:text-base font-bold text-[#DCE9EC] flex items-center gap-2 flex-wrap justify-center">
                          <span>
                            <span className="text-[#FF6B6B] font-extrabold">
                              {dailyRecap.utterGuffPlayers.map((p) => p.player.name).join(' & ')}
                            </span>{' '}
                            {dailyRecap.utterGuffPlayers.length > 1 ? 'were' : 'was'}
                          </span>
                          <GuffText prefix="UTTER" size="md" />
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Animated Season Table Impact */}
                <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden">
                  <div className="bg-[#112633] text-[#F2ECD9] px-4 py-3 border-b border-[#264E5E]">
                    <span className="font-bold text-sm tracking-wide">
                      SEASON TABLE IMPACT ({dailyRecap.seasonShortLabel} • {dailyRecap.rulesLabel})
                    </span>
                  </div>

                  <div className="bg-[#1D4052] text-[#A7C4C8] text-[11px] font-bold uppercase tracking-wider grid grid-cols-12 px-4 py-2">
                    <div className="col-span-2 text-center">Rank</div>
                    <div className="col-span-4">Player</div>
                    <div className="col-span-3 text-center">
                      {dailyRecap.useNewRules ? '1-2-3-4' : 'Record'}
                    </div>
                    <div className="col-span-3 text-center">Points</div>
                  </div>

                  <div className="relative w-full bg-[#173342]" style={{ height: `${players.length * ROW_HEIGHT}px` }}>
                    {players.map((p) => {
                      const beforeRow = dailyRecap.beforeSnapshot.find((r) => r.player.id === p.id)!;
                      const afterRow = dailyRecap.afterSnapshot.find((r) => r.player.id === p.id)!;
                      const activeRow = seasonAfter ? afterRow : beforeRow;
                      const earned = afterRow.pts - beforeRow.pts;

                      return (
                        <div
                          key={p.id}
                          className={`absolute left-0 right-0 grid grid-cols-12 items-center px-4 border-b border-[#244A59] transition-transform duration-700 ease-out ${
                            activeRow.rankIndex === 0 && afterRow.pts > 0
                              ? 'bg-[#4ADE80]/15'
                              : activeRow.rankIndex === players.length - 1 && afterRow.pts > 0 && players.length >= 4
                              ? 'bg-[#FF6B6B]/15'
                              : 'bg-[#173342]'
                          }`}
                          style={{
                            height: `${ROW_HEIGHT}px`,
                            transform: `translateY(${activeRow.rankIndex * ROW_HEIGHT}px)`,
                          }}
                        >
                          <div className="col-span-2 flex items-center justify-center gap-1 font-extrabold text-sm">
                            <span>{activeRow.rankIndex + 1}</span>
                            {seasonAfter && dailyRecap.beforeSnapshot.some((r) => r.wins + r.seconds + r.thirds + r.zeros > 0) && (() => {
                              const diff = beforeRow.rankIndex - afterRow.rankIndex;
                              if (diff > 0) return <span className="text-[10px] font-black text-[#4ADE80]">▲{diff}</span>;
                              if (diff < 0) return <span className="text-[10px] font-black text-red-600">▼{Math.abs(diff)}</span>;
                              return <span className="text-[10px] font-bold text-slate-400">—</span>;
                            })()}
                          </div>
                          <div className="col-span-4 font-bold text-sm flex items-center gap-2.5 min-w-0">
                            <div className="relative shrink-0">
                              <img
                                src={getPlayerAvatar(p.name)}
                                alt={p.name}
                                className="w-8 h-8 rounded-full object-cover object-top border bg-slate-100"
                                style={{ borderColor: p.color_hex }}
                              />
                              {completedHonours.reigningChampIds.has(p.id) && (
                                <Crown className="w-4 h-4 text-[#F8D258] fill-[#F8D258] absolute -top-2 -right-2 drop-shadow rotate-12" />
                              )}
                            </div>
                            <span className="inline-flex items-center gap-1.5 min-w-0 flex-wrap">
                              <span className="truncate">{p.name}</span>
                              {completedHonours.reigningGuffIds.has(p.id) && (
                                <span title="Reigning Utter Guff" className="shrink-0 leading-none">
                                  <GuffText prefix="UTTER" size="xs" />
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="col-span-3 text-center font-mono text-xs whitespace-nowrap">
                            {dailyRecap.useNewRules ? (
                              <>
                                <span className="text-[#4ADE80] font-bold">{activeRow.wins}</span>-
                                <span className="text-[#8FD3F4] font-bold">{activeRow.seconds}</span>-
                                <span className="text-[#F8D258] font-bold">{activeRow.thirds}</span>-
                                <span className="text-[#FF6B6B] font-bold">{activeRow.zeros}</span>
                              </>
                            ) : (
                              <>
                                <span className="text-[#4ADE80] font-bold">{activeRow.wins}</span>-
                                <span className="text-[#CBD5E1] font-bold">{activeRow.seconds}</span>-
                                <span className="text-[#FF6B6B] font-bold">
                                  {activeRow.zeros + activeRow.thirds}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="col-span-3 flex items-center justify-center gap-1.5">
                            <span className="w-7 text-right font-extrabold text-base text-[#F2ECD9] tabular-nums">
                              {activeRow.pts}
                            </span>
                            <span className="w-8 flex justify-start">
                              {earned !== 0 && (
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-extrabold transition-all duration-500 ${
                                    earned < 0
                                      ? 'bg-red-100 text-red-800'
                                      : earned >= 3
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-sky-100 text-sky-800'
                                  } ${seasonAfter ? 'opacity-100 scale-100' : 'opacity-0 scale-75'}`}
                                >
                                  {earned > 0 ? `+${earned}` : earned}
                                </span>
                              )}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Daily Scores Breakdown */}
                <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden">
                  <div className="bg-[#112633] text-[#F2ECD9] px-4 py-3 border-b border-[#264E5E] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="font-bold text-sm tracking-wide">DAILY BREAKDOWN</span>
                      {lastSyncedAt && (
                        <span className="text-[11px] font-medium text-[#8FB0BA]">
                          Updated {lastSyncedAt}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs bg-[#1E4356] border border-[#2C5A6E] px-2.5 py-1 rounded-full font-semibold text-[#F2ECD9]">
                        Group Avg: {dailyRecap.session.groupAvg !== null ? dailyRecap.session.groupAvg.toFixed(1) : '-'}
                      </span>
                      <button
                        onClick={() => openModalForDate(dailyRecap.session.played_date, 'upsert')}
                        className="text-xs bg-[#F8D258] hover:bg-[#FFE074] text-[#112633] px-2.5 py-1 rounded-full font-extrabold flex items-center gap-1 cursor-pointer transition"
                      >
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs sm:text-sm">
                      <thead className="bg-[#1D4052] text-[#A7C4C8] text-[11px] font-bold uppercase tracking-wider">
                        <tr>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">#</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-left">Name</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">Score</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">LB</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">WA</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">League</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#244A59]">
                        {dailyRecap.participants.map((p) => {
                          const tier = getLeagueForScore(p.score);
                          return (
                            <tr key={p.player.id} className="hover:bg-[#1E4356]">
                              <td className="px-1.5 sm:px-3 py-2.5 text-center font-bold">{p.rank}</td>
                              <td className="px-1.5 sm:px-3 py-2.5 font-bold">
                                <div className="flex items-center gap-1.5 sm:gap-2.5">
                                  <div className="relative shrink-0">
                                    <img
                                      src={getPlayerAvatar(p.player.name)}
                                      alt={p.player.name}
                                      className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-cover object-top border bg-slate-100"
                                      style={{ borderColor: p.player.color_hex }}
                                    />
                                    {completedHonours.reigningChampIds.has(p.player.id) && (
                                      <Crown className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#F8D258] fill-[#F8D258] absolute -top-2 -right-2 drop-shadow rotate-12" />
                                    )}
                                  </div>
                                  <span className="inline-flex items-center gap-1.5 flex-wrap">
                                    <span>{p.player.name}</span>
                                    {completedHonours.reigningGuffIds.has(p.player.id) && (
                                      <span title="Reigning Utter Guff" className="shrink-0 leading-none">
                                        <GuffText prefix="UTTER" size="xs" />
                                      </span>
                                    )}
                                  </span>
                                </div>
                              </td>
                              <td className="px-1.5 sm:px-3 py-2.5 text-center font-extrabold tabular-nums">
                                <span className="inline-flex items-center gap-1.5 flex-wrap justify-center">
                                  <span>{p.score}</span>
                                  {dailyRecap.useNewRules && p.handicap > 0 && (
                                    <span className="text-[10px] font-semibold text-[#8FD3F4]/90 tabular-nums">
                                      ({p.netScore})
                                    </span>
                                  )}
                                  {p.penalty < 0 && (
                                    <span className="text-[10px] bg-red-100 text-red-700 px-1 py-0.5 rounded font-black">
                                      {p.penalty}
                                    </span>
                                  )}
                                </span>
                              </td>
                              <td className="px-1.5 sm:px-3 py-2.5 text-center font-semibold tabular-nums">
                                {p.lowballs}
                              </td>
                              <td className="px-1.5 sm:px-3 py-2.5 text-center font-semibold text-[#FF8A8A] tabular-nums">
                                {(() => {
                                  const srcApi =
                                    dailyRecap.session.played_date === todayStr
                                      ? todayApiStatus
                                      : apiData?.day === dailyRecap.session.played_date
                                      ? apiData
                                      : null;
                                  const ap = srcApi?.players.find(
                                    (x) => matchApiPlayerToLeague(x, players)?.id === p.player.id
                                  );
                                  if (ap?.result && typeof ap.result.wrongAnswers === 'number') {
                                    return ap.result.wrongAnswers;
                                  }
                                  return (p as unknown as { wrong_answers?: number }).wrong_answers ?? '-';
                                })()}
                              </td>
                              <td className="px-1.5 sm:px-3 py-2.5 text-center whitespace-nowrap">
                                <span
                                  className={`px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[10px] sm:text-xs font-bold ${tier.bgClass} ${tier.textClass}`}
                                >
                                  {tier.name}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                        {dailyRecap.dnpPlayers.map((p) => (
                          <tr key={p.id} className="opacity-65 bg-[#122B37]/40">
                            <td className="px-1.5 sm:px-3 py-2.5 text-center font-bold text-[#6F93A1]">—</td>
                            <td className="px-1.5 sm:px-3 py-2.5 font-bold">
                              <div className="flex items-center gap-1.5 sm:gap-2.5">
                                <img
                                  src={getPlayerAvatar(p.name)}
                                  alt={p.name}
                                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-cover object-top border border-[#264E5E] bg-slate-100 grayscale"
                                />
                                <span className="text-[#A7C4C8]">{p.name}</span>
                              </div>
                            </td>
                            <td className="px-1.5 sm:px-3 py-2.5 text-center">
                              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-[#122B37] border border-[#264E5E] text-[#8FB0BA]">
                                {dailyRecap.session.played_date === todayStr ? 'Pending' : 'DNP'}
                              </span>
                            </td>
                            <td className="px-1.5 sm:px-3 py-2.5 text-center text-[#6F93A1]">-</td>
                            <td className="px-1.5 sm:px-3 py-2.5 text-center text-[#6F93A1]">-</td>
                            <td className="px-1.5 sm:px-3 py-2.5 text-center text-[#6F93A1]">-</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {todayStr &&
                    dailyRecap.session.played_date < todayStr &&
                    dailyRecap.dnpPlayers.length > 0 && (
                      <div className="px-4 py-2.5 bg-[#122B37] border-t border-[#244A59] text-xs font-semibold text-[#F8D258] italic text-center">
                        {dailyRecap.dnpPlayers.length === 1
                          ? `${dailyRecap.dnpPlayers[0].name} knew he was going to lose, so didn't bother`
                          : `${dailyRecap.dnpPlayers
                              .map((p) => p.name)
                              .join(', ')
                              .replace(/, ([^,]*)$/, ' and $1')} are pussies`}
                      </div>
                    )}
                </div>

                {/* Group & Personal Records Broken */}
                {dailyRecap.groupRecordsBroken.length > 0 && (
                  <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#F8D258]/60 overflow-hidden">
                    <div className="bg-amber-500 text-slate-900 px-4 py-3 font-extrabold text-sm tracking-wide flex items-center gap-2">
                      <Award className="w-5 h-5" /> GROUP RECORDS BROKEN
                    </div>
                    <div className="divide-y divide-[#F8D258]/20">
                      {dailyRecap.groupRecordsBroken.map((rec) => (
                        <div key={rec.title} className="px-4 py-3 flex items-center justify-between gap-2 bg-[#F8D258]/10">
                          <div>
                            <div className="font-bold text-[#F2ECD9] text-sm">{rec.title}</div>
                            <div className="text-xs text-[#B6CDD1]">
                              Set by <span className="font-bold text-[#F8D258]">{rec.holders}</span> (prev: {rec.prev})
                            </div>
                          </div>
                          <div className="text-xl font-black text-[#F8D258]">{rec.value}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {dailyRecap.personalRecordsBroken.length > 0 && (
                  <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#8FD3F4]/40 overflow-hidden">
                    <div className="bg-indigo-600 text-white px-4 py-2.5 font-bold text-xs uppercase tracking-wide flex items-center gap-2">
                      <Sparkles className="w-4 h-4" /> Personal Records
                    </div>
                    <div className="divide-y divide-[#8FD3F4]/20">
                      {dailyRecap.personalRecordsBroken.map((rec, idx) => (
                        <div
                          key={`${rec.playerName}-${rec.title}-${idx}`}
                          className="px-4 py-2.5 flex items-center justify-between gap-2 text-sm bg-[#8FD3F4]/10"
                        >
                          <div className="flex items-center gap-2.5">
                            <img
                              src={getPlayerAvatar(rec.playerName)}
                              alt={rec.playerName}
                              className="w-7 h-7 rounded-full object-cover object-top border shrink-0 bg-slate-100"
                              style={{ borderColor: rec.color }}
                            />
                            <div>
                              <span className="font-bold text-[#F2ECD9]">{rec.playerName}</span>{' '}
                              <span className="text-[#A7C4C8] text-xs">— {rec.title} (prev: {rec.prev})</span>
                            </div>
                          </div>
                          <div className="font-extrabold text-[#8FD3F4]">{rec.value}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================= TAB 3: SOLO PLAYER PROFILES ================= */}
        {activeTab === 'profile' && activeProfile && (
          <div className="space-y-6">
            <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase text-[#8FB0BA] mr-1">Select Player:</span>
                {players.map((p) => {
                  const selected = p.id === activeProfile.player.id;
                  return (
                    <button
                      key={p.id}
                      onClick={() => setSelectedPlayerId(p.id)}
                      className={`px-4 py-2 rounded-lg text-sm font-bold transition flex items-center gap-2 cursor-pointer ${
                        selected ? 'bg-[#F8D258] text-[#112633] shadow' : 'bg-[#122B37] text-[#DCE9EC] border border-[#264E5E] hover:bg-[#1E4356]'
                      }`}
                    >
                      <div className="relative shrink-0">
                        <img
                          src={getPlayerAvatar(p.name)}
                          alt={p.name}
                          className="w-6 h-6 rounded-full object-cover object-top bg-slate-200 border border-white/50"
                        />
                        {completedHonours.reigningChampIds.has(p.id) && (
                          <Crown className="w-3.5 h-3.5 text-[#F8D258] fill-[#F8D258] absolute -top-2 -right-1.5 drop-shadow rotate-12" />
                        )}
                      </div>
                      <span>{p.name}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase text-[#8FB0BA]">Season:</span>
                <select
                  value={selectedSeason}
                  onChange={(e) => setSelectedSeason(e.target.value)}
                  className="border border-[#2E5E70] rounded-xl px-2.5 py-1.5 text-xs font-bold bg-[#112633] text-[#F2ECD9]"
                >
                  <option value="ALL">All-Time Archive</option>
                  {availableSeasons.map((sk) => (
                    <option key={sk} value={sk}>
                      {formatSeasonLabel(sk)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="bg-[#F2ECD9] text-[#142B42] rounded-2xl shadow-lg border-2 border-[#F8D258] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="relative shrink-0">
                  <img
                    src={getPlayerAvatar(activeProfile.player.name)}
                    alt={activeProfile.player.name}
                    className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover object-top bg-slate-100 border-2 shadow-sm"
                    style={{ borderColor: activeProfile.player.color_hex }}
                  />
                  {completedHonours.reigningChampIds.has(activeProfile.player.id) && (
                    <Crown className="w-7 h-7 text-amber-400 fill-amber-400 absolute -top-3.5 -right-2.5 drop-shadow rotate-12" />
                  )}
                </div>
                <div>
                  <h2 className="font-lowball uppercase italic text-3xl sm:text-4xl font-black text-[#142B42] leading-none">
                    {activeProfile.player.name}
                  </h2>
                  <div className="text-xs font-mono font-semibold text-[#142B42]/60 mt-0.5">
                    @{getPlayerUsername(activeProfile.player.name)}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-1.5">
                    {activeProfile.currentLeague && (
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-bold ${activeProfile.currentLeague.bgClass} ${activeProfile.currentLeague.textClass}`}
                      >
                        {activeProfile.currentLeague.name}
                      </span>
                    )}
                    {completedHonours.reigningGuffIds.has(activeProfile.player.id) && (
                      <span title="Reigning Utter Guff" className="shrink-0 leading-none">
                        <GuffText prefix="UTTER" size="sm" />
                      </span>
                    )}
                    <span className="text-xs font-semibold text-[#142B42]/75">
                      Rank #{activeProfile.overallRank} Avg • #{activeProfile.seasonRank} Season •{' '}
                      {currentHandicaps[activeProfile.player.id] > 0
                        ? `Handicap -${currentHandicaps[activeProfile.player.id]}`
                        : 'Handicap 0'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Trophy Cabinet Mini-Strip */}
              <div className="flex flex-col items-end gap-2">
                <div className="relative flex items-center gap-4 bg-[#142B42]/10 border border-[#142B42]/20 rounded-xl pl-4 pr-9 py-2.5 text-[#142B42]">
                  <button
                    type="button"
                    onClick={() => setShowTrophyInfo((v) => !v)}
                    aria-label="Trophy cabinet key"
                    title="What the trophy cabinet icons mean"
                    className="absolute top-2 right-2 text-[#142B42]/55 hover:text-[#142B42] transition cursor-pointer"
                  >
                    <Info className="w-4 h-4" />
                  </button>
                  <div className="flex items-center gap-2">
                    <img src="/trophy.png" alt="Titles" className="w-7 h-8 object-contain" />
                    <div>
                      <div className="text-[10px] font-bold uppercase text-[#142B42]/70">Titles</div>
                      <div className="font-lowball text-2xl font-black text-[#142B42]">
                        {completedHonours.trophyCounts[activeProfile.player.id] || 0}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pl-4 border-l border-[#142B42]/20">
                    <img src="/spoon.png" alt="Spoons" className="w-6 h-7 object-contain" />
                    <div>
                      <div className="text-[10px] font-bold uppercase text-[#142B42]/70">Spoons</div>
                      <div className="font-lowball text-2xl font-black text-[#142B42]">
                        {completedHonours.spoonCounts[activeProfile.player.id] || 0}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pl-4 border-l border-[#142B42]/20">
                    <div>
                      <GuffText prefix="UTTER" size="xs" />
                      <div className="font-lowball text-2xl font-black text-[#142B42] text-center">
                        {completedHonours.utterGuffCounts[activeProfile.player.id] || 0}
                      </div>
                    </div>
                  </div>
                </div>
                {showTrophyInfo && (
                  <div className="bg-[#112633] border border-[#264E5E] rounded-lg px-3 py-2 text-xs text-[#DCE9EC] flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="inline-flex items-center gap-1.5">
                      <img src="/trophy.png" alt="Trophy" className="w-4 h-5 object-contain" />
                      <span><strong>Titles:</strong> 1st in season</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <img src="/spoon.png" alt="Spoon" className="w-3.5 h-4 object-contain" />
                      <span><strong>Spoons:</strong> Highest single score in season</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <GuffText prefix="UTTER" size="xs" />
                      <span>Last in season</span>
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Compact 4-Card Stat Strip */}
            {(() => {
              const pRow = overallTableRows.find((r) => r.player.id === activeProfile.player.id);
              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] p-3.5 text-center">
                    <div className="text-[11px] font-bold uppercase text-[#8FB0BA]">Played</div>
                    <div className="text-xl font-lowball text-3xl font-extrabold text-[#F8D258] mt-0.5 tabular-nums">
                      {pRow ? pRow.played : 0}
                    </div>
                  </div>
                  <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] p-3.5 text-center">
                    <div className="text-[11px] font-bold uppercase text-[#8FB0BA]">Average</div>
                    <div className="text-xl font-lowball text-3xl font-extrabold text-[#F8D258] mt-0.5 tabular-nums">
                      {pRow && pRow.avg !== null ? pRow.avg.toFixed(1) : '-'}
                    </div>
                  </div>
                  <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] p-3.5 text-center">
                    <div className="text-[11px] font-bold uppercase text-[#8FB0BA]">Best / Worst</div>
                    <div className="text-xl font-lowball text-3xl font-extrabold text-[#F8D258] mt-0.5 tabular-nums">
                      {pRow && pRow.best !== null ? `${pRow.best} / ${pRow.worst}` : '-'}
                    </div>
                  </div>
                  <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] p-3.5 text-center">
                    <div className="text-[11px] font-bold uppercase text-[#8FB0BA]">550+ Days</div>
                    <div className="font-lowball text-3xl font-extrabold text-[#FF6B6B] mt-0.5 tabular-nums">
                      {pRow ? pRow.over550Count : 0}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Head-to-Head Matrix */}
            <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden">
              <div className="bg-[#112633] text-[#F2ECD9] font-lowball uppercase text-base sm:text-lg px-4 py-2.5 font-extrabold tracking-wide border-b border-[#264E5E] flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2">
                  <Swords className="w-4 h-4 text-amber-400" />
                  HEAD-TO-HEAD &bull; {h2hSeason === 'ALL' ? 'ALL-TIME' : formatSeasonShortLabel(h2hSeason)}
                </span>
                <select
                  value={h2hSeason}
                  onChange={(e) => setH2hSeason(e.target.value)}
                  aria-label="Head-to-head season filter"
                  className="bg-[#112633] border border-[#2E5E70] text-[#F2ECD9] font-sans text-xs font-bold rounded-xl px-2.5 py-1 normal-case"
                >
                  <option value="ALL">All-Time</option>
                  {availableSeasons.map((sk) => (
                    <option key={sk} value={sk}>
                      {formatSeasonLabel(sk)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                {players
                  .filter((other) => other.id !== activeProfile.player.id)
                  .map((other) => {
                    const rec = headToHead[activeProfile.player.id]?.[other.id] || { w: 0, l: 0, t: 0 };
                    return (
                      <div
                        key={other.id}
                        className="rounded-xl border border-[#264E5E] bg-[#122B37] p-3 flex items-center justify-between"
                      >
                        <div className="flex items-center gap-2 font-bold text-sm">
                          <div className="relative shrink-0">
                            <img
                              src={getPlayerAvatar(other.name)}
                              alt={other.name}
                              className="w-7 h-7 rounded-full object-cover object-top border"
                              style={{ borderColor: other.color_hex }}
                            />
                            {completedHonours.reigningChampIds.has(other.id) && (
                              <Crown className="w-3.5 h-3.5 text-[#F8D258] fill-[#F8D258] absolute -top-2 -right-2 drop-shadow rotate-12" />
                            )}
                          </div>
                          <span className="inline-flex items-center gap-1.5 flex-wrap">
                            <span>vs {other.name}</span>
                            {completedHonours.reigningGuffIds.has(other.id) && (
                              <span title="Reigning Utter Guff" className="shrink-0 leading-none">
                                <GuffText prefix="UTTER" size="xs" />
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="font-mono text-xs font-extrabold">
                          <span className="text-[#4ADE80]">{rec.w}W</span> -{' '}
                          <span className="text-[#FF6B6B]">{rec.l}L</span>
                          {rec.t > 0 && <span className="text-[#A7C4C8]"> ({rec.t}T)</span>}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* Solo Progression Chart (Custom Tooltip) */}
            <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] p-4 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-[#F2ECD9] font-lowball uppercase text-xl sm:text-2xl tracking-wide flex items-center gap-2">
                  <TrendingDown className="w-5 h-5 text-emerald-600" />
                  {activeProfile.player.name}&apos;s Solo Progression ({soloChartSeason === 'ALL' ? 'All-Time' : formatSeasonShortLabel(soloChartSeason)})
                </h2>
                <select
                  value={soloChartSeason}
                  onChange={(e) => setSoloChartSeason(e.target.value)}
                  aria-label="Solo progression season filter"
                  className="bg-[#112633] border border-[#2E5E70] text-[#F2ECD9] text-xs font-bold rounded-xl px-2.5 py-1.5"
                >
                  <option value="ALL">All-Time</option>
                  {availableSeasons.map((sk) => (
                    <option key={sk} value={sk}>
                      {formatSeasonLabel(sk)}
                    </option>
                  ))}
                </select>
              </div>
              {soloChartData.length === 0 ? (
                <div className="h-56 flex items-center justify-center text-sm font-semibold text-[#A7C4C8] border-2 border-dashed border-[#264E5E] rounded-xl">
                  No scores plotted for this season yet.
                </div>
              ) : (
              <div className="h-80 sm:h-96 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={soloChartData} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#244A59" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#A7C4C8" }} angle={-35} textAnchor="end" height={55} />
                    <YAxis domain={[0, 700]} tick={{ fontSize: 11, fill: "#A7C4C8" }} />
                    <Tooltip content={<CustomScoreTooltip />} />
                    <Legend verticalAlign="top" height={36} />
                    <Line
                      type="linear"
                      name={`${activeProfile.player.name} Score`}
                      dataKey={activeProfile.player.name}
                      stroke={activeProfile.player.color_hex}
                      strokeWidth={3}
                      dot={{ r: 4 }}
                      connectNulls
                    />
                    <Line
                      type="linear"
                      name="Group Avg"
                      dataKey="groupAvg"
                      stroke="#94A3B8"
                      strokeWidth={2}
                      strokeDasharray="5 5"
                      dot={false}
                      connectNulls
                    />
                    <Line
                      type="linear"
                      name="Best Fit Trend"
                      dataKey="bestFit"
                      stroke="#F8D258"
                      strokeWidth={2}
                      strokeDasharray="8 4"
                      dot={false}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              )}
            </div>
          </div>
        )}

        {/* ================= TAB 4: MATCH LOG & RULES ================= */}
        {activeTab === 'log' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden">
              <div className="bg-[#112633] text-[#F2ECD9] font-lowball uppercase text-base sm:text-lg px-4 py-2.5 font-extrabold tracking-wide border-b border-[#264E5E] flex flex-wrap items-center justify-between gap-2">
                <span>DAILY SCORES HISTORY ({filteredSessions.length} GAMES)</span>
                <select
                  value={selectedSeason}
                  onChange={(e) => setSelectedSeason(e.target.value)}
                  className="bg-[#112633] border border-[#2E5E70] text-[#F2ECD9] text-xs font-bold rounded-xl px-2.5 py-1"
                >
                  <option value="ALL">All-Time</option>
                  {availableSeasons.map((sk) => (
                    <option key={sk} value={sk}>
                      {formatSeasonLabel(sk)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#1D4052] text-[#A7C4C8] text-[11px] font-bold uppercase tracking-wider">
                    <tr>
                      <th className="px-3 py-2.5 text-left">Date</th>
                      {players.map((p) => (
                        <th key={p.id} className="px-3 py-2.5 text-center">
                          {p.name}
                        </th>
                      ))}
                      <th className="px-3 py-2.5 text-center">Avg</th>
                      <th className="px-3 py-2.5 text-center">Edit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#244A59]">
                    {[...filteredSessions].reverse().map((s) => (
                      <tr key={s.sessionKey} className="hover:bg-[#1E4356]">
                        <td className="px-3 py-2.5 font-medium whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>{formatDateUK(s.played_date)}</span>
                            {s.game_label && (
                              <span className="text-[10px] font-bold bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded-full">
                                {s.game_label}
                              </span>
                            )}
                          </div>
                        </td>
                        {players.map((p) => {
                          const entry = s.scoresByPlayer[p.id];
                          const tier = entry ? getLeagueForScore(entry.score) : null;
                          return (
                            <td
                              key={p.id}
                              className={`px-2 sm:px-3 py-2.5 text-center whitespace-nowrap border-x border-slate-200/60 ${
                                tier ? `${tier.bgClass} ${tier.textClass}` : ''
                              }`}
                            >
                              {entry ? (
                                <span className="inline-flex items-center gap-1 font-bold">
                                  <span>{entry.score}</span>
                                  {entry.lowballs > 0 && (
                                    <span className="text-[10px] bg-white/85 text-slate-900 px-1.5 py-0.5 rounded-full font-extrabold">
                                      {entry.lowballs} LB
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="text-[#4A7180]">-</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2.5 text-center font-semibold text-[#A7C4C8]">
                          {s.groupAvg !== null ? s.groupAvg.toFixed(1) : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <button
                            onClick={() => openModalForDate(s.played_date, 'upsert')}
                            className="p-1 rounded hover:bg-[#244B5C] text-[#A7C4C8] hover:text-[#F8D258] cursor-pointer transition"
                            title="Edit date"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-4 bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden h-fit">
              <div className="bg-[#112633] text-[#F2ECD9] font-lowball uppercase text-base sm:text-lg px-4 py-2.5 font-extrabold tracking-wide border-b border-[#264E5E]">
                LEAGUE TIERS &amp; SEASON RULES
              </div>
              <div className="p-4 space-y-3 text-sm">
                {LEAGUE_TIERS.map((t) => (
                  <div key={t.name} className="flex items-center justify-between border-b border-[#244A59] pb-2">
                    <span className={`px-2.5 py-1 rounded font-bold text-xs ${t.bgClass} ${t.textClass}`}>
                      {t.name}
                    </span>
                    <span className="font-mono font-semibold text-[#DCE9EC]">{t.band}</span>
                  </div>
                ))}
                <div className="pt-2 text-xs text-[#B6CDD1] space-y-1.5">
                  <p>
                    <strong>Season 1 (Nov–Dec 2026):</strong> 3-1-0 points.
                  </p>
                  <p>
                    <strong>Season 2+ (Jan 2027 onward):</strong> 4-2-1-0 points, with{' '}
                    <strong>-1 pt</strong> for scoring <strong>550+</strong>.
                  </p>
                  <p>
                    <strong>Multiple 550+ scores:</strong> If multiple players (or everyone) hit
                    550+, only <strong>last place (raw)</strong> loses the point.
                  </p>
                </div>

                {/* Midseason 65% Handicap System & Countdown */}
                <div className="mt-3 pt-3 border-t border-[#244A59] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-lowball uppercase text-base font-extrabold text-[#F8D258] tracking-wide">
                      65% Handicap System
                    </span>
                    <span className="text-[10px] font-bold bg-[#112633] border border-[#F8D258]/50 text-[#F8D258] px-2 py-0.5 rounded-full whitespace-nowrap">
                      {nextHandicapUpdate.daysLeft === 0
                        ? 'Updates today'
                        : `Next update: ${nextHandicapUpdate.daysLeft}d (${nextHandicapUpdate.targetLabel})`}
                    </span>
                  </div>
                  <p className="text-xs text-[#B6CDD1] leading-relaxed">
                    Starting <strong>Season 2</strong>, handicaps update{' '}
                    <strong>twice a month</strong>: on the <strong>1st</strong> (using the
                    previous season&apos;s average) and <strong>midseason on the 16th</strong>{' '}
                    (using days 1–15). Each player&apos;s deduction is{' '}
                    <strong>65% of their gap</strong> to the lowest average (leader stays at{' '}
                    <strong>0</strong>), clamped at a <strong>0 minimum</strong> net score.
                  </p>
                  <p className="text-[11px] text-[#A7C4C8]">
                    Points (4-2-1-0) use <strong>Net Score</strong>. The <strong>550+ penalty</strong>,
                    League tiers, All-Time Records, Corker, Shocker, and Wooden Spoon stay strictly
                    on <strong>Raw Score</strong>.
                  </p>
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    {players.map((p) => {
                      const h = currentHandicaps[p.id] || 0;
                      return (
                        <div
                          key={p.id}
                          className="flex items-center justify-between bg-[#112633] border border-[#264E5E] rounded-lg px-2.5 py-1.5 text-xs"
                        >
                          <span className="font-bold text-[#F2ECD9] truncate">{p.name}</span>
                          <span
                            className={`font-mono font-extrabold ${
                              h > 0 ? 'text-[#8FD3F4]' : 'text-[#F8D258]'
                            }`}
                          >
                            {h > 0 ? `-${h}` : '0'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 5: API & ROUNDS ================= */}
        {activeTab === 'api' && (
          <div className="space-y-6">
            <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] p-4 sm:p-5 flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="font-lowball uppercase text-xl sm:text-2xl font-extrabold text-[#F8D258] tracking-wide">
                  Daily Round Breakdown
                </h2>
                <p className="text-xs text-[#A7C4C8] mt-0.5">
                  Full 7-round comparisons, extra-try highlights, and shared answers unlock after the daily reveal.
                </p>
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-[#8FB0BA] mb-1">
                    Matchday (UK)
                  </label>
                  <input
                    type="date"
                    min="2026-11-20"
                    value={apiDay}
                    onChange={(e) => setApiDay(e.target.value)}
                    className="border border-[#2E5E70] bg-[#112633] text-[#F2ECD9] rounded-xl px-3 py-1.5 text-sm font-bold"
                  />
                </div>
                <button
                  type="button"
                  disabled={apiLoading || !apiDay}
                  onClick={() => fetchApiPreview(apiDay)}
                  className="btn-lowball-sky text-xs sm:text-sm font-extrabold px-4 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                >
                  <Activity className="w-4 h-4" />
                  {apiLoading ? 'Loading...' : 'Fetch Day'}
                </button>
                <button
                  type="button"
                  disabled={apiSyncing || !apiDay}
                  onClick={() => syncApiDayToSupabase(apiDay, false)}
                  className="btn-lowball-mint text-xs sm:text-sm font-extrabold px-4 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${apiSyncing ? 'animate-spin' : ''}`} />
                  {apiSyncing ? 'Syncing...' : 'Sync Day to Site'}
                </button>
              </div>
            </div>

            {apiError && (
              <div className="bg-[#FF6B6B]/15 border border-[#FF6B6B]/60 text-[#F2ECD9] rounded-2xl p-4 text-sm font-semibold">
                {apiError}
              </div>
            )}

            {apiData && (
              <>
                <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-[#F2ECD9]">Day: {formatDateUK(apiData.day)}</span>
                    <span className="text-[#A7C4C8]">•</span>
                    <span className="text-[#A7C4C8]">
                      Players returned: <strong className="text-[#F2ECD9]">{apiData.players.length}</strong>
                    </span>
                    {lastSyncedAt && (
                      <>
                        <span className="text-[#A7C4C8]">•</span>
                        <span className="text-[#A7C4C8]">Last synced: {lastSyncedAt}</span>
                      </>
                    )}
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                      new Date() >= new Date(apiData.revealsAt)
                        ? 'bg-[#4ADE80]/20 text-[#4ADE80] border border-[#4ADE80]/40'
                        : 'bg-[#F8D258]/15 text-[#F8D258] border border-[#F8D258]/40'
                    }`}
                  >
                    {new Date() >= new Date(apiData.revealsAt)
                      ? 'Rounds Revealed'
                      : `Rounds unlock at ${new Date(apiData.revealsAt).toLocaleString('en-GB', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`}
                  </span>
                </div>

                {/* Summary Player Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {apiData.players.map((ap) => {
                    const matched = matchApiPlayerToLeague(ap, players);
                    return (
                      <div
                        key={ap.memberId}
                        className="bg-[#173342] rounded-2xl shadow border border-[#264E5E] p-3.5 flex flex-col justify-between gap-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <img
                              src={getPlayerAvatar(matched ? matched.name : ap.name)}
                              alt={matched ? matched.name : ap.name}
                              className="w-9 h-9 rounded-full object-cover object-top border bg-slate-100 shrink-0"
                              style={{ borderColor: matched ? matched.color_hex : '#264E5E' }}
                            />
                            <div className="min-w-0">
                              <div className="font-lowball uppercase text-xl font-extrabold text-[#F2ECD9] leading-none truncate">
                                {matched ? matched.name : ap.name}
                              </div>
                              <div className="text-[10px] font-mono text-[#8FB0BA] mt-0.5 truncate">
                                @{ap.name}
                                {!matched ? ' (unmatched)' : ''}
                              </div>
                            </div>
                          </div>
                          {ap.result ? (
                            <span className="font-lowball text-2xl font-black text-[#4ADE80] leading-none">
                              {ap.result.score}
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold bg-[#122B37] border border-[#264E5E] text-[#A7C4C8] px-2 py-0.5 rounded-full">
                              Pending
                            </span>
                          )}
                        </div>
                        {ap.result && (
                          <div className="text-[11px] font-semibold text-[#A7C4C8] border-t border-[#244A59] pt-1.5 flex items-center justify-between">
                            <span>{ap.result.lowballs} LB</span>
                            <span>{ap.result.wrongAnswers} wrong</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Side-by-Side 7-Round Head-to-Head Table (when revealed) */}
                {(() => {
                  const firstWithRounds = apiData.players.find(
                    (p) => p.result?.rounds && p.result.rounds.length > 0
                  );
                  if (!firstWithRounds || !firstWithRounds.result?.rounds) return null;
                  const roundsCount = firstWithRounds.result.rounds.length;

                  return (
                    <div className="bg-[#173342] rounded-2xl shadow-lg border border-[#264E5E] overflow-hidden">
                      <div className="bg-[#112633] text-[#F2ECD9] font-lowball uppercase text-base sm:text-lg px-4 py-2.5 font-extrabold tracking-wide border-b border-[#264E5E] flex items-center justify-between gap-2">
                        <span>ROUND-BY-ROUND COMPARISON</span>
                        <span className="text-[11px] font-sans font-semibold normal-case text-[#A7C4C8]">
                          Tap any round to view accepted answers
                        </span>
                      </div>

                      <div className="divide-y divide-[#244A59]">
                        {Array.from({ length: roundsCount }).map((_, rIdx) => {
                          const refRound = firstWithRounds.result!.rounds![rIdx];
                          const roundScores = apiData.players
                            .map((ap) => ap.result?.rounds?.[rIdx]?.points)
                            .filter((v): v is number => typeof v === 'number');
                          const bestPts =
                            roundScores.length > 0 ? Math.min(...roundScores) : null;
                          const isExpanded = expandedRoundIdx === rIdx;

                          return (
                            <div key={rIdx} className="bg-[#173342]">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedRoundIdx(isExpanded ? null : rIdx)
                                }
                                className="w-full text-left px-4 py-3 hover:bg-[#1E4356] transition cursor-pointer space-y-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="text-xs sm:text-sm font-bold text-[#F2ECD9]">
                                    <span className="text-[#F8D258] mr-1.5">R{rIdx + 1}:</span>
                                    {refRound.prompt}
                                    {refRound.sweep && (
                                      <span className="ml-2 px-1.5 py-0.5 rounded-full font-bold uppercase text-[9px] bg-[#8FD3F4]/20 text-[#8FD3F4]">
                                        Sweep
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[10px] font-bold text-[#8FB0BA] shrink-0">
                                    {isExpanded ? 'Hide answers' : 'Show answers'}
                                  </span>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                                  {apiData.players.map((ap) => {
                                    const pr = ap.result?.rounds?.[rIdx];
                                    const matched = matchApiPlayerToLeague(ap, players);
                                    const displayName = matched ? matched.name : ap.name;
                                    if (!pr) {
                                      return (
                                        <div
                                          key={ap.memberId}
                                          className="rounded-lg border border-[#244A59] bg-[#122B37] px-2.5 py-1.5 text-[11px] text-[#6F93A1]"
                                        >
                                          <strong className="text-[#A7C4C8]">{displayName}:</strong> —
                                        </div>
                                      );
                                    }

                                    const isBest = bestPts !== null && pr.points === bestPts;
                                    const isMiss = pr.status === 'miss';
                                    const bottled = isBottledRound(pr);
                                    const sharedCount = pr.answer
                                      ? apiData.players.filter(
                                          (other) =>
                                            other.result?.rounds?.[rIdx]?.answer &&
                                            other.result.rounds[rIdx].answer!.toLowerCase() ===
                                              pr.answer!.toLowerCase()
                                        ).length
                                      : 0;
                                    return (
                                      <div
                                        key={ap.memberId}
                                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] flex flex-col gap-1 ${
                                          isMiss
                                            ? 'bg-[#FF6B6B]/10 border-[#FF6B6B]/40'
                                            : isBest
                                            ? 'bg-[#4ADE80]/10 border-[#4ADE80]/40'
                                            : 'bg-[#122B37] border-[#264E5E]'
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-2">
                                          <div className="flex items-center gap-1.5 min-w-0">
                                            <img
                                              src={getPlayerAvatar(displayName)}
                                              alt={displayName}
                                              className="w-5 h-5 rounded-full object-cover object-top border shrink-0 bg-slate-100"
                                              style={{ borderColor: matched ? matched.color_hex : '#264E5E' }}
                                            />
                                            <span className="font-bold text-[#F2ECD9] truncate">
                                              {displayName}
                                            </span>
                                          </div>
                                          <span
                                            className={`font-mono font-extrabold shrink-0 ${
                                              isMiss
                                                ? 'text-[#FF8A8A]'
                                                : pr.points === 0
                                                ? 'text-[#4ADE80]'
                                                : 'text-[#F8D258]'
                                            }`}
                                          >
                                            {pr.points} pts
                                          </span>
                                        </div>
                                        <div className="text-[#DCE9EC] truncate">
                                          {pr.answer ? (
                                            pr.answer
                                          ) : (
                                            <span className="uppercase text-[10px] font-bold text-[#A7C4C8]">
                                              {pr.status}
                                            </span>
                                          )}
                                        </div>
                                        {(bottled || sharedCount >= 2) && (
                                          <div className="flex flex-wrap gap-1 pt-0.5">
                                            {bottled && (
                                              <span className="px-1.5 py-0.5 rounded bg-[#FF6B6B]/20 text-[#FF8A8A] font-bold text-[9px] uppercase">
                                                Bottled It
                                              </span>
                                            )}
                                            {sharedCount >= 2 && (
                                              <span className="px-1.5 py-0.5 rounded bg-[#F8D258]/20 text-[#F8D258] font-bold text-[9px]">
                                                {getPeasLabel(sharedCount)}
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </button>

                              {isExpanded &&
                                refRound.acceptedAnswers &&
                                refRound.acceptedAnswers.length > 0 && (
                                  <div className="px-4 pb-3 pt-1 bg-[#122B37] border-t border-[#244A59] text-[11px] text-[#A7C4C8] leading-relaxed">
                                    <span className="font-bold text-[#F2ECD9] mr-1">
                                      Accepted answers ({refRound.acceptedAnswers.length}):
                                    </span>
                                    {refRound.acceptedAnswers
                                      .map((a) => `${a.name} (${a.points})`)
                                      .join(', ')}
                                  </div>
                                )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </>
            )}

            {/* Backfill Note */}
            <div className="bg-[#173342] rounded-2xl shadow border border-[#264E5E] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-bold text-[#F2ECD9]">Need to check older matchdays?</div>
                <div className="text-[#A7C4C8]">
                  Pick any past date above (from 20/11/2026 onward) and hit <strong>Sync Day to Site</strong> to refresh scores and lowballs from official results.
                </div>
              </div>
              <span className="text-[11px] font-mono text-[#8FB0BA]">
                Auto-sync active every 15 mins
              </span>
            </div>
          </div>
        )}
      </main>

      {/* ================= SEASON FINALE CEREMONY OVERLAY ================= */}
      {showFinaleOverlay && activeTab === 'today' && dailyRecap?.isSeasonFinale && (
        <div
          className="fixed inset-0 z-50 bg-[#0b1a19]/92 backdrop-blur-md flex flex-col items-center justify-between p-4 sm:p-6 overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Season Finale Ceremony"
        >
          {/* Top Bar */}
          <div className="w-full max-w-4xl flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 bg-[#F8D258] text-[#112633] font-lowball uppercase italic font-black text-sm sm:text-base px-3 py-1 rounded-full shadow">
                <Trophy className="w-4 h-4" />
                {dailyRecap.seasonShortLabel} Finale
              </span>
              <span className="text-xs sm:text-sm font-semibold text-[#A7C4C8] hidden sm:inline">
                {formatDateUK(dailyRecap.session.played_date)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowFinaleOverlay(false);
                setDismissedFinaleKey(dailyRecap.session.sessionKey);
              }}
              className="inline-flex items-center gap-1.5 bg-[#173342] hover:bg-[#1E4356] border border-[#264E5E] text-[#F2ECD9] text-xs sm:text-sm font-bold px-3 py-1.5 rounded-xl cursor-pointer transition"
            >
              <X className="w-4 h-4" />
              Skip
            </button>
          </div>

          {/* Gold Confetti Burst for the Winner (Steps 3 & 4) */}
          {finaleStep >= 3 && (
            <div className="absolute inset-0 overflow-hidden pointer-events-none z-20" aria-hidden="true">
              {Array.from({ length: 42 }).map((_, i) => {
                const left = (i * 2.45 + (i % 5) * 1.1) % 100;
                const delay = (i % 7) * 0.14;
                const dur = 2.4 + (i % 5) * 0.35;
                const drift = ((i % 2 === 0 ? 1 : -1) * (20 + (i % 6) * 14));
                const colors = ['#F8D258', '#FFE074', '#EAB308', '#FDE68A', '#F59E0B', '#F2ECD9'];
                const color = colors[i % colors.length];
                const w = i % 3 === 0 ? 10 : 7;
                const h = i % 2 === 0 ? 14 : 9;
                return (
                  <span
                    key={i}
                    className="finale-confetti-piece"
                    style={{
                      left: `${left}%`,
                      width: `${w}px`,
                      height: `${h}px`,
                      backgroundColor: color,
                      '--dur': `${dur}s`,
                      '--delay': `${delay}s`,
                      '--drift': `${drift}px`,
                    } as React.CSSProperties}
                  />
                );
              })}
            </div>
          )}

          {/* Center Spotlight Stage (awards smoothly shrink & move down into their bottom dock slot) */}
          <div className="relative flex-1 w-full max-w-3xl flex flex-col items-center justify-center text-center my-4">
            {/* Step 1: Wooden Spoon Spotlight -> docks left */}
            {dailyRecap.finaleSpoonPlayers.length > 0 && (
              <div
                className="finale-stage-item"
                style={{
                  transform:
                    finaleStep === 1
                      ? 'translate3d(0, 0, 0) scale(1)'
                      : finaleStep >= 2
                      ? 'translate3d(-34%, 44vh, 0) scale(0.18)'
                      : 'translate3d(0, 24px, 0) scale(0.9)',
                  opacity: finaleStep === 1 ? 1 : 0,
                  pointerEvents: finaleStep === 1 ? 'auto' : 'none',
                }}
              >
                <span className="text-xs sm:text-sm font-extrabold uppercase tracking-widest text-[#A7C4C8] mb-2">
                  Award 1 of 3 &bull; Wooden Spoon
                </span>
                <img
                  src="/spoon.png"
                  alt="Wooden Spoon"
                  className="w-24 h-28 sm:w-32 sm:h-36 object-contain drop-shadow-[0_12px_24px_rgba(0,0,0,0.6)] mb-4"
                />
                <div className="flex items-center justify-center -space-x-3 mb-3">
                  {dailyRecap.finaleSpoonPlayers.map((r) => (
                    <img
                      key={r.player.id}
                      src={getPlayerAvatar(r.player.name)}
                      alt={r.player.name}
                      className="w-24 h-24 sm:w-28 sm:h-28 rounded-full object-cover object-top border-4 border-[#A7C4C8] shadow-2xl bg-slate-100"
                    />
                  ))}
                </div>
                <div className="font-lowball uppercase italic text-4xl sm:text-6xl font-black text-[#F2ECD9] leading-none">
                  {dailyRecap.finaleSpoonPlayers.map((r) => r.player.name).join(' & ')}
                </div>
                <div className="text-sm sm:text-base font-bold text-[#A7C4C8] mt-2">
                  Takes the Wooden Spoon &bull; {dailyRecap.finaleSpoonScore >= 0 ? `${dailyRecap.finaleSpoonScore} high score` : '-'}
                </div>
              </div>
            )}

            {/* Step 2: Utter Guff Spotlight -> docks center */}
            {dailyRecap.finaleGuffPlayers.length > 0 && (
              <div
                className="finale-stage-item"
                style={{
                  transform:
                    finaleStep === 2
                      ? 'translate3d(0, 0, 0) scale(1)'
                      : finaleStep >= 3
                      ? 'translate3d(0%, 44vh, 0) scale(0.18)'
                      : 'translate3d(0, 24px, 0) scale(0.9)',
                  opacity: finaleStep === 2 ? 1 : 0,
                  pointerEvents: finaleStep === 2 ? 'auto' : 'none',
                }}
              >
                <span className="text-xs sm:text-sm font-extrabold uppercase tracking-widest text-[#FF8A8A] mb-3">
                  Award 2 of 3 &bull; Season Last Place
                </span>
                <div className="scale-125 sm:scale-150 mb-5">
                  <GuffText prefix="UTTER" size="md" />
                </div>
                <div className="flex items-center justify-center -space-x-3 mb-3">
                  {dailyRecap.finaleGuffPlayers.map((r) => (
                    <img
                      key={r.player.id}
                      src={getPlayerAvatar(r.player.name)}
                      alt={r.player.name}
                      className="w-24 h-24 sm:w-28 sm:h-28 rounded-full object-cover object-top border-4 border-[#FF6B6B] shadow-2xl bg-slate-100"
                    />
                  ))}
                </div>
                <div className="font-lowball uppercase italic text-4xl sm:text-6xl font-black text-[#FF6B6B] leading-none">
                  {dailyRecap.finaleGuffPlayers.map((r) => r.player.name).join(' & ')}
                </div>
                <div className="text-sm sm:text-base font-bold text-[#DCE9EC] mt-2">
                  Officially <span className="text-[#F8D258]">Utter Guff</span> for {dailyRecap.seasonShortLabel}
                </div>
              </div>
            )}

            {/* Step 3: Champion Crown Spotlight -> docks right */}
            {dailyRecap.finaleChampionPlayers.length > 0 && (
              <div
                className="finale-stage-item"
                style={{
                  transform:
                    finaleStep === 3
                      ? 'translate3d(0, 0, 0) scale(1)'
                      : finaleStep >= 4
                      ? 'translate3d(34%, 44vh, 0) scale(0.18)'
                      : 'translate3d(0, 24px, 0) scale(0.9)',
                  opacity: finaleStep === 3 ? 1 : 0,
                  pointerEvents: finaleStep === 3 ? 'auto' : 'none',
                }}
              >
                <span className="text-xs sm:text-sm font-extrabold uppercase tracking-widest text-[#F8D258] mb-2">
                  Award 3 of 3 &bull; Season Champion
                </span>
                <div className="relative mb-3">
                  <Crown className="w-12 h-12 sm:w-16 sm:h-16 text-[#F8D258] fill-[#F8D258] mx-auto -mb-3 drop-shadow-[0_6px_16px_rgba(248,210,88,0.5)] relative z-10" />
                  <div className="flex items-center justify-center -space-x-3">
                    {dailyRecap.finaleChampionPlayers.map((r) => (
                      <img
                        key={r.player.id}
                        src={getPlayerAvatar(r.player.name)}
                        alt={r.player.name}
                        className="w-28 h-28 sm:w-32 sm:h-32 rounded-full object-cover object-top border-4 border-[#F8D258] shadow-2xl bg-slate-100"
                      />
                    ))}
                  </div>
                </div>
                <div className="font-lowball uppercase italic text-5xl sm:text-7xl font-black text-[#F8D258] leading-none">
                  {dailyRecap.finaleChampionPlayers.map((r) => r.player.name).join(' & ')}
                </div>
                <div className="text-base sm:text-lg font-bold text-[#4ADE80] mt-2">
                  {dailyRecap.seasonLabel} Champion &bull; {dailyRecap.finaleChampionPlayers[0].pts} pts
                </div>
              </div>
            )}

            {/* Step 4: Finale Complete Summary */}
            <div
              className="finale-stage-item gap-4"
              style={{
                transform: finaleStep === 4 ? 'translate3d(0, 0, 0) scale(1)' : 'translate3d(0, 16px, 0) scale(0.95)',
                opacity: finaleStep === 4 ? 1 : 0,
                pointerEvents: finaleStep === 4 ? 'auto' : 'none',
              }}
            >
              <img
                src="/trophy.png"
                alt="Season Trophy"
                className="w-24 h-28 sm:w-28 sm:h-32 object-contain drop-shadow-2xl"
              />
              <div className="font-lowball uppercase italic text-4xl sm:text-6xl font-black text-[#F2ECD9] leading-none">
                {dailyRecap.seasonShortLabel} Complete
              </div>
              <p className="text-sm text-[#A7C4C8] max-w-md">
                Honours are locked in the Trophy Cabinet below.
              </p>
              <button
                type="button"
                onClick={() => {
                  setShowFinaleOverlay(false);
                  setDismissedFinaleKey(dailyRecap.session.sessionKey);
                }}
                className="btn-lowball-mint text-sm sm:text-base font-extrabold px-6 py-2.5 rounded-xl cursor-pointer transition"
              >
                View Today&apos;s Scores
              </button>
            </div>
          </div>

          {/* Bottom Dock: Awards shrink down and collect here as each is announced */}
          <div className="w-full max-w-3xl grid grid-cols-3 gap-2 sm:gap-4 pt-3 border-t border-[#264E5E]">
            {/* Dock 1: Wooden Spoon */}
            <div
              className={`rounded-2xl border p-2.5 sm:p-3 flex items-center gap-2 sm:gap-3 transition-all duration-700 ease-out ${
                finaleStep >= 2
                  ? 'opacity-100 translate-y-0 scale-100 bg-[#173342] border-[#A7C4C8]/60'
                  : 'opacity-25 translate-y-3 scale-95 bg-[#112633] border-[#264E5E]'
              }`}
            >
              <img src="/spoon.png" alt="Spoon" className="w-7 h-9 sm:w-9 sm:h-11 object-contain shrink-0" />
              <div className="min-w-0 text-left">
                <div className="text-[10px] font-bold uppercase text-[#A7C4C8]">Spoon</div>
                <div className="font-bold text-xs sm:text-sm text-[#F2ECD9] truncate">
                  {finaleStep >= 2 && dailyRecap.finaleSpoonPlayers.length > 0
                    ? dailyRecap.finaleSpoonPlayers.map((r) => r.player.name).join(' & ')
                    : '—'}
                </div>
              </div>
            </div>

            {/* Dock 2: Utter Guff */}
            <div
              className={`rounded-2xl border p-2.5 sm:p-3 flex items-center gap-2 sm:gap-3 transition-all duration-700 ease-out ${
                finaleStep >= 3
                  ? 'opacity-100 translate-y-0 scale-100 bg-[#173342] border-[#FF6B6B]/70'
                  : 'opacity-25 translate-y-3 scale-95 bg-[#112633] border-[#264E5E]'
              }`}
            >
              <div className="shrink-0 hidden sm:block">
                <GuffText prefix="UTTER" size="xs" />
              </div>
              <div className="min-w-0 text-left">
                <div className="text-[10px] font-bold uppercase text-[#FF8A8A]">Utter Guff</div>
                <div className="font-bold text-xs sm:text-sm text-[#F2ECD9] truncate">
                  {finaleStep >= 3 && dailyRecap.finaleGuffPlayers.length > 0
                    ? dailyRecap.finaleGuffPlayers.map((r) => r.player.name).join(' & ')
                    : '—'}
                </div>
              </div>
            </div>

            {/* Dock 3: Champion Crown */}
            <div
              className={`rounded-2xl border p-2.5 sm:p-3 flex items-center gap-2 sm:gap-3 transition-all duration-700 ease-out ${
                finaleStep >= 4
                  ? 'opacity-100 translate-y-0 scale-100 bg-[#173342] border-[#F8D258]'
                  : 'opacity-25 translate-y-3 scale-95 bg-[#112633] border-[#264E5E]'
              }`}
            >
              <Crown className="w-6 h-6 sm:w-8 sm:h-8 text-[#F8D258] fill-[#F8D258] shrink-0" />
              <div className="min-w-0 text-left">
                <div className="text-[10px] font-bold uppercase text-[#F8D258]">Champion</div>
                <div className="font-bold text-xs sm:text-sm text-[#F2ECD9] truncate">
                  {finaleStep >= 4 && dailyRecap.finaleChampionPlayers.length > 0
                    ? dailyRecap.finaleChampionPlayers.map((r) => r.player.name).join(' & ')
                    : '—'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= LOG / EDIT / DELETE MODAL ================= */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-[#173342] border border-[#2A586B] text-[#F2ECD9] rounded-2xl max-w-md w-full shadow-2xl overflow-hidden">
            <div className="bg-[#112633] text-[#F2ECD9] px-5 py-4 border-b border-[#264E5E] flex items-center justify-between">
              <h3 className="font-bold flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                {modalMode === 'delete' ? 'Delete Match Day' : 'Log / Edit Daily Scores'}
              </h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-300 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleModalSubmit} className="p-5 space-y-4">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setModalMode('upsert')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    modalMode === 'upsert' ? 'bg-[#F8D258] text-[#112633]' : 'bg-[#122B37] text-[#A7C4C8] border border-[#264E5E]'
                  }`}
                >
                  Save / Update
                </button>
                <button
                  type="button"
                  onClick={() => setModalMode('delete')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 cursor-pointer ${
                    modalMode === 'delete' ? 'bg-[#FF6B6B] text-[#112633]' : 'bg-[#122B37] text-[#FF8A8A] border border-[#264E5E]'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Day
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-[#A7C4C8] mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={playedDate}
                    onChange={(e) => openModalForDate(e.target.value, modalMode)}
                    className="w-full border border-[#2E5E70] bg-[#112633] text-[#F2ECD9] rounded-xl px-3 py-2 text-sm placeholder:text-[#6F93A1]"
                  />
                </div>
                {modalMode === 'upsert' && (
                  <div>
                    <label className="block text-xs font-bold uppercase text-[#A7C4C8] mb-1">Note</label>
                    <input
                      type="text"
                      placeholder="Optional"
                      value={gameLabel}
                      onChange={(e) => setGameLabel(e.target.value)}
                      className="w-full border border-[#2E5E70] bg-[#112633] text-[#F2ECD9] rounded-xl px-3 py-2 text-sm placeholder:text-[#6F93A1]"
                    />
                  </div>
                )}
              </div>

              {modalMode === 'upsert' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-12 text-[11px] font-bold uppercase text-[#8FB0BA] px-1">
                    <div className="col-span-5">Player</div>
                    <div className="col-span-3">Score</div>
                    <div className="col-span-3">LB</div>
                    <div className="col-span-1 text-center">Clr</div>
                  </div>
                  {players.map((p) => (
                    <div key={p.id} className="grid grid-cols-12 gap-1.5 items-center">
                      <div className="col-span-5 font-bold text-sm flex items-center gap-2 min-w-0">
                        <img
                          src={getPlayerAvatar(p.name)}
                          alt={p.name}
                          className="w-6 h-6 rounded-full object-cover object-top border shrink-0"
                          style={{ borderColor: p.color_hex }}
                        />
                        <span className="truncate">{p.name}</span>
                      </div>
                      <div className="col-span-3">
                        <input
                          type="number"
                          min={0}
                          max={700}
                          placeholder="DNP"
                          value={formScores[p.id]?.score ?? ''}
                          onChange={(e) =>
                            setFormScores((prev) => ({
                              ...prev,
                              [p.id]: { ...prev[p.id], score: e.target.value },
                            }))
                          }
                          className="w-full border border-[#2E5E70] bg-[#112633] text-[#F2ECD9] rounded-lg px-2 py-1.5 text-sm placeholder:text-[#6F93A1]"
                        />
                      </div>
                      <div className="col-span-3">
                        <input
                          type="number"
                          min={0}
                          max={10}
                          value={formScores[p.id]?.lowballs ?? '0'}
                          onChange={(e) =>
                            setFormScores((prev) => ({
                              ...prev,
                              [p.id]: { ...prev[p.id], lowballs: e.target.value },
                            }))
                          }
                          className="w-full border border-[#2E5E70] bg-[#112633] text-[#F2ECD9] rounded-lg px-2 py-1.5 text-sm placeholder:text-[#6F93A1]"
                        />
                      </div>
                      <div className="col-span-1 flex justify-center">
                        <button
                          type="button"
                          title={`Clear ${p.name}'s score`}
                          onClick={() =>
                            setFormScores((prev) => ({
                              ...prev,
                              [p.id]: { score: '', lowballs: '0' },
                            }))
                          }
                          className="p-1 rounded hover:bg-red-100 text-slate-400 hover:text-red-600 transition cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold uppercase text-[#A7C4C8] mb-1">Admin PIN</label>
                <input
                  type="password"
                  required
                  placeholder="Enter PIN"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  className="w-full border border-[#2E5E70] bg-[#112633] text-[#F2ECD9] rounded-xl px-3 py-2 text-sm placeholder:text-[#6F93A1]"
                />
              </div>

              {formError && <p className="text-xs font-semibold text-red-600">{formError}</p>}
              {formSuccess && <p className="text-xs font-semibold text-[#4ADE80]">{formSuccess}</p>}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-sm font-semibold text-[#A7C4C8] hover:bg-[#1E4356] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`px-5 py-2 text-sm font-bold text-white rounded-lg shadow cursor-pointer disabled:opacity-50 ${
                    modalMode === 'delete' ? 'bg-[#FF6B6B] hover:bg-[#FF8080] text-[#112633]' : 'btn-lowball-mint'
                  }`}
                >
                  {submitting ? 'Working...' : modalMode === 'delete' ? 'Delete Day' : 'Save Scores'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
