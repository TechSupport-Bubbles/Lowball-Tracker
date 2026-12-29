'use client';

import React, { useEffect, useState, useMemo } from 'react';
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
} from 'lucide-react';

// Season 2+ (Jan 2027 onward) applies the -1 pt penalty for 550+ scores
const ENABLE_550_PENALTY = true;
const DANGER_ZONE_SCORE = 550;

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
}

interface SeasonAwardSummary {
  seasonKey: string;
  label: string;
  rulesLabel: string;
  championIds: string[];
  spoonIds: string[];
  mostLowballs: { holders: string[]; value: number } | null;
  corker: { holders: string[]; value: number } | null;
  shocker: { holders: string[]; value: number } | null;
  mostConsistent: { name: string } | null;
}

function scoreSessionPoints(
  session: MatchSession,
  playerId: string,
  useNewRules: boolean
): { pts: number; place: 1 | 2 | 3 | 4 | 0; penalty: number } {
  const entry = session.scoresByPlayer[playerId];
  if (!entry) return { pts: 0, place: 0, penalty: 0 };

  const rankedScores = Object.values(session.scoresByPlayer)
    .map((e) => e.score)
    .sort((a, b) => a - b);

  const uniqueScores = Array.from(new Set(rankedScores));
  const rankIdx = uniqueScores.indexOf(entry.score);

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
    ENABLE_550_PENALTY && useNewRules && entry.score >= DANGER_ZONE_SCORE ? -1 : 0;

  return { pts: basePts + penalty, place, penalty };
}

function computeSeasonSnapshot(
  players: Player[],
  sessionsUpTo: MatchSession[]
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

    for (const s of sessionsUpTo) {
      if (s.scoresByPlayer[player.id] === undefined) continue;
      const useNew = isNewRulesSeason(getSeasonKey(s.played_date));
      const { pts: gained, place, penalty } = scoreSessionPoints(s, player.id, useNew);

      pts += gained;
      penalties += penalty < 0 ? Math.abs(penalty) : 0;
      scoreSum += s.scoresByPlayer[player.id].score;
      played++;

      if (place === 1) wins++;
      else if (place === 2) seconds++;
      else if (place === 3) thirds++;
      else zeros++;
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

export default function LowballDashboard() {
  const [players, setPlayers] = useState<Player[]>([]);
  const [entries, setEntries] = useState<ScoreEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'today' | 'profile' | 'log'>('today');
  const [selectedSeason, setSelectedSeason] = useState<string>('2026-S1');
  const [currentSeasonKey, setCurrentSeasonKey] = useState<string>('2026-S1');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>('');
  const [selectedSessionIndex, setSelectedSessionIndex] = useState<number>(0);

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

  // Animations & UI toggles
  const [podiumRevealed, setPodiumRevealed] = useState(false);
  const [seasonAfter, setSeasonAfter] = useState(false);
  const [hiddenPlayers, setHiddenPlayers] = useState<Record<string, boolean>>({});
  const [copiedRecap, setCopiedRecap] = useState(false);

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
    const ym = today.slice(0, 7);
    setCurrentSeasonKey(ym <= '2026-12' ? '2026-S1' : ym);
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

  // Default to the current calendar season once loaded
  useEffect(() => {
    if (availableSeasons.includes(currentSeasonKey)) {
      setSelectedSeason(currentSeasonKey);
    }
  }, [availableSeasons, currentSeasonKey]);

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
      const snap = computeSeasonSnapshot(players, seasonSessions);
      const topPts = Math.max(...snap.map((r) => r.pts), 0);
      const championIds =
        seasonSessions.length > 0 && topPts > 0
          ? snap.filter((r) => r.pts === topPts).map((r) => r.player.id)
          : [];

      // Spoon / Utter Guff = last place in the season standings (lowest pts; tiebreak by worst avg)
      const activeSnap = snap.filter((r) => r.avg !== null);
      let spoonIds: string[] = [];
      if (seasonSessions.length > 0 && activeSnap.length > 0) {
        const minPts = Math.min(...activeSnap.map((r) => r.pts));
        const tiedLast = activeSnap.filter((r) => r.pts === minPts);
        const worstAvg = Math.max(...tiedLast.map((r) => r.avg!));
        spoonIds = tiedLast.filter((r) => r.avg === worstAvg).map((r) => r.player.id);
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
        mostLowballs,
        corker:
          corkerMin < Infinity ? { holders: Array.from(corkerHolders), value: corkerMin } : null,
        shocker:
          shockerMax >= 0 ? { holders: Array.from(shockerHolders), value: shockerMax } : null,
        mostConsistent: bestCons ? { name: bestCons.name } : null,
      };
    });
  }, [analytics.sessions, availableSeasons, players]);

  // Trophy Cabinet counts only increment once a season has ended (seasonKey < currentSeasonKey).
  // Titles = 1st in season, Spoons = last in season, Utter Guff = last in season (new trophy).
  // Crown goes to the winner of the previous completed season.
  const completedHonours = useMemo(() => {
    const completed = seasonSummaries.filter(
      (m) => m.seasonKey < currentSeasonKey && m.championIds.length > 0
    );

    const trophyCounts: Record<string, number> = {};
    const spoonCounts: Record<string, number> = {};
    const utterGuffCounts: Record<string, number> = {};
    for (const m of completed) {
      for (const id of m.championIds) trophyCounts[id] = (trophyCounts[id] || 0) + 1;
      for (const id of m.spoonIds) {
        spoonCounts[id] = (spoonCounts[id] || 0) + 1;
        utterGuffCounts[id] = (utterGuffCounts[id] || 0) + 1;
      }
    }

    const reigningChampIds = new Set<string>(completed[0]?.championIds ?? []);

    return {
      completedCount: completed.length,
      reigningChampIds,
      trophyCounts,
      spoonCounts,
      utterGuffCounts,
    };
  }, [seasonSummaries, currentSeasonKey]);

  // Filtered sessions for active season dropdown
  const filteredSessions = useMemo(() => {
    if (selectedSeason === 'ALL') return analytics.sessions;
    return analytics.sessions.filter((s) => getSeasonKey(s.played_date) === selectedSeason);
  }, [analytics.sessions, selectedSeason]);

  const seasonTableRows = useMemo(() => {
    const snap = computeSeasonSnapshot(players, filteredSessions);
    return [...snap].sort((a, b) => a.rankIndex - b.rankIndex);
  }, [players, filteredSessions]);

  const overallTableRows = useMemo(() => {
    return players
      .map((player) => {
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
          if (scoreSessionPoints(s, player.id, useNew).place === 1) wins++;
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
      })
      .sort((a, b) => (a.avg ?? 9999) - (b.avg ?? 9999))
      .map((row, i) => ({ ...row, rank: i + 1 }));
  }, [players, filteredSessions]);

  // Head-to-head matrix across filtered sessions
  const headToHead = useMemo(() => {
    const matrix: Record<string, Record<string, { w: number; l: number; t: number }>> = {};
    for (const a of players) {
      matrix[a.id] = {};
      for (const b of players) {
        if (a.id !== b.id) matrix[a.id][b.id] = { w: 0, l: 0, t: 0 };
      }
    }

    for (const s of filteredSessions) {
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
  }, [players, filteredSessions]);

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

  const soloChartData = useMemo(() => {
    if (!activeProfile) return [];
    const pName = activeProfile.player.name;
    const trendArr = analytics.trendlines[pName] || [];
    return analytics.chartData.map((row, i) => ({
      ...row,
      bestFit: trendArr[i] ?? null,
    }));
  }, [analytics, activeProfile]);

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

    const participants = players
      .filter((p) => session.scoresByPlayer[p.id] !== undefined)
      .map((p) => {
        const sc = session.scoresByPlayer[p.id];
        const ptInfo = scoreSessionPoints(session, p.id, useNewRules);
        return {
          player: p,
          ...sc,
          rank: 1,
          pointsEarned: ptInfo.pts,
          penalty: ptInfo.penalty,
        };
      })
      .sort((a, b) => a.score - b.score);

    for (let i = 0; i < participants.length; i++) {
      if (i > 0 && participants[i].score === participants[i - 1].score) {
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

    const beforeSnapshot = computeSeasonSnapshot(players, priorSeasonSessions);
    const afterSnapshot = computeSeasonSnapshot(players, seasonSessionsIncluding);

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

    return {
      session,
      seasonLabel: formatSeasonLabel(seasonKey),
      seasonShortLabel: formatSeasonShortLabel(seasonKey),
      rulesLabel: useNewRules ? '4-2-1-0 (-1)' : '3-1-0',
      useNewRules,
      sessionIndex: safeIdx,
      totalSessions: analytics.sessions.length,
      participants,
      firstPlace,
      secondPlace,
      thirdPlace,
      utterGuffPlayers,
      beforeSnapshot,
      afterSnapshot,
      groupRecordsBroken,
      personalRecordsBroken,
    };
  }, [analytics.sessions, players, selectedSessionIndex]);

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

  async function handleCopyRecap() {
    const latest = analytics.sessions[analytics.sessions.length - 1];
    if (!latest) return;

    const seasonKey = getSeasonKey(latest.played_date);
    const useNew = isNewRulesSeason(seasonKey);

    const participants = players
      .filter((p) => latest.scoresByPlayer[p.id] !== undefined)
      .map((p) => ({ name: p.name, ...latest.scoresByPlayer[p.id] }))
      .sort((a, b) => a.score - b.score);

    const medals = ['🥇', '🥈', '🥉', '4️⃣'];
    const dateHeading = `${formatDateUK(latest.played_date)}${latest.game_label ? ` (${latest.game_label})` : ''}`;

    const seasonRowsForRecap = computeSeasonSnapshot(
      players,
      analytics.sessions.filter((s) => getSeasonKey(s.played_date) === seasonKey)
    ).sort((a, b) => a.rankIndex - b.rankIndex);

    const lines = [
      `🏆 *LOWBALL RECAP — ${dateHeading}*`,
      '',
      ...participants.map((p, i) => {
        const tier = getLeagueForScore(p.score).name;
        const lbText = p.lowballs > 0 ? ` • ${p.lowballs} LB` : '';
        const penText = useNew && ENABLE_550_PENALTY && p.score >= DANGER_ZONE_SCORE ? ' • -1 pt (550+)' : '';
        return `${medals[i] || '•'} *${p.name}*: ${p.score} (${tier}${lbText}${penText})`;
      }),
      '',
      `📊 *Group Avg:* ${latest.groupAvg !== null ? latest.groupAvg.toFixed(1) : '-'}`,
      '',
      `📋 *${formatSeasonLabel(seasonKey)} Standings (${useNew ? '4-2-1-0, -1 for 550+' : '3-1-0'}):*`,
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

    const expectedPin = process.env.NEXT_PUBLIC_ADMIN_PIN || '1234';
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
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center text-slate-700 font-semibold">
        Loading Lowball Tracker...
      </div>
    );
  }

  const ROW_HEIGHT = 56;
  const activeSeasonSummary = seasonSummaries.find((m) => m.seasonKey === selectedSeason);
  const showFourPlaceRecord =
    selectedSeason === 'ALL' ? false : isNewRulesSeason(selectedSeason);

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 pb-12">
      {/* Top Dark Slate Header */}
      <header className="bg-slate-800 text-white shadow-md">
        <div className="max-w-7xl mx-auto px-4 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/guff.jpeg"
              alt="Lowball Tracker"
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl object-cover border border-slate-600 shadow-sm shrink-0"
            />
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight leading-tight">
                Lowball Tracker
              </h1>
              <p className="text-xs sm:text-sm text-slate-300">
                Seasons, Podiums, Trophy Cabinet &amp; Profiles
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {analytics.sessions.length > 0 && (
              <button
                onClick={handleCopyRecap}
                className="bg-slate-700 hover:bg-slate-600 text-white text-sm font-semibold px-3.5 py-2 rounded-lg flex items-center gap-2 border border-slate-600 transition cursor-pointer"
              >
                {copiedRecap ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                {copiedRecap ? 'Copied!' : 'WhatsApp Recap'}
              </button>
            )}
            <button
              onClick={() => openModalForDate(new Date().toISOString().split('T')[0], 'upsert')}
              className="bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold px-4 py-2 rounded-lg flex items-center gap-2 shadow transition cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              Log / Edit
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-7xl mx-auto px-4 flex gap-1.5 sm:gap-2 border-t border-slate-700 pt-2 overflow-x-auto">
          {[
            { id: 'today', label: "Today's Scores", shortLabel: 'Today', icon: Flame },
            { id: 'overview', label: 'Leaderboard & Overview', shortLabel: 'Leaderboard', icon: Trophy },
            { id: 'profile', label: 'Solo Player Profiles', shortLabel: 'Profiles', icon: User },
            { id: 'log', label: 'Match Log & Rules', shortLabel: 'Match Log', icon: Calendar },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as 'overview' | 'today' | 'profile' | 'log')}
                className={`px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-t-lg flex items-center gap-1.5 sm:gap-2 transition whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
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

      <main className="max-w-7xl mx-auto px-4 pt-6 space-y-6">
        {/* ================= TAB 1: LEADERBOARD & OVERVIEW ================= */}
        {activeTab === 'overview' && (
          <>
            {/* Season Selector Bar */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="text-xs font-bold uppercase text-slate-500">Season:</span>
                <select
                  value={selectedSeason}
                  onChange={(e) => setSelectedSeason(e.target.value)}
                  className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-bold bg-slate-50 text-slate-900"
                >
                  <option value="ALL">All-Time Archive</option>
                  {availableSeasons.map((sk) => (
                    <option key={sk} value={sk}>
                      {formatSeasonLabel(sk)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="text-xs font-semibold text-slate-500">
                {ENABLE_550_PENALTY
                  ? '550+ Penalty Active (-1 pt from Season 2)'
                  : '550+ Penalty Disabled'}
              </div>
            </div>

            {/* Swapped Layout: Season Standings FIRST (top on mobile, left on desktop) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm tracking-wide flex items-center justify-between">
                  <span>SEASON STANDINGS</span>
                  <span className="text-xs text-amber-300 font-semibold">
                    {selectedSeason === 'ALL'
                      ? 'All-Time'
                      : isNewRulesSeason(selectedSeason)
                      ? '4-2-1-0 (-1)'
                      : '3-1-0'}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-700 text-white text-xs uppercase">
                      <tr>
                        <th className="px-3 py-2.5 text-center">#</th>
                        <th className="px-3 py-2.5 text-left">Player</th>
                        <th className="px-3 py-2.5 text-center">Pts</th>
                        <th className="px-3 py-2.5 text-center">
                          {showFourPlaceRecord ? '1st-2nd-3rd-4th' : 'W-2nd-0'}
                        </th>
                        <th className="px-3 py-2.5 text-center">Pts/G</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {seasonTableRows.map((row, idx) => {
                        const played = row.wins + row.seconds + row.thirds + row.zeros;
                        const isReigningChamp = completedHonours.reigningChampIds.has(row.player.id);
                        return (
                          <tr
                            key={row.player.id}
                            className={idx === 0 && played > 0 ? 'bg-emerald-50/80 font-semibold' : ''}
                          >
                            <td className="px-3 py-3 text-center font-bold">{row.rankIndex + 1}</td>
                            <td className="px-3 py-2.5 font-bold">
                              <div className="flex items-center gap-2">
                                <div className="relative shrink-0">
                                  <img
                                    src={getPlayerAvatar(row.player.name)}
                                    alt={row.player.name}
                                    className="w-8 h-8 rounded-full object-cover object-top border bg-slate-100"
                                    style={{ borderColor: row.player.color_hex }}
                                  />
                                  {isReigningChamp && (
                                    <Crown className="w-3.5 h-3.5 text-amber-400 fill-amber-400 absolute -top-2 left-1/2 -translate-x-1/2 drop-shadow" />
                                  )}
                                </div>
                                <span>{row.player.name}</span>
                              </div>
                            </td>
                            <td className="px-3 py-3 text-center font-extrabold text-base tabular-nums">
                              {row.pts}
                            </td>
                            <td className="px-3 py-3 text-center font-mono text-xs whitespace-nowrap">
                              {showFourPlaceRecord ? (
                                <>
                                  <span className="text-emerald-700 font-bold">{row.wins}</span>-
                                  <span className="text-sky-700 font-bold">{row.seconds}</span>-
                                  <span className="text-amber-700 font-bold">{row.thirds}</span>-
                                  <span className="text-red-600 font-bold">{row.zeros}</span>
                                </>
                              ) : (
                                <>
                                  <span className="text-emerald-700 font-bold">{row.wins}</span>-
                                  <span className="text-slate-600 font-bold">{row.seconds}</span>-
                                  <span className="text-red-600 font-bold">{row.zeros + row.thirds}</span>
                                </>
                              )}
                            </td>
                            <td className="px-3 py-3 text-center">
                              {played > 0 ? (row.pts / played).toFixed(2) : '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Overall Standings Ranked by Average Score */}
              <div className="lg:col-span-7 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm tracking-wide">
                  OVERALL STANDINGS (LOWER AVG IS BETTER)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-700 text-white text-xs uppercase">
                      <tr>
                        <th className="px-3 py-2.5 text-center">Rank</th>
                        <th className="px-3 py-2.5">Player</th>
                        <th className="px-3 py-2.5 text-center">Played</th>
                        <th className="px-3 py-2.5 text-center">Avg</th>
                        <th className="px-3 py-2.5 text-center">Best</th>
                        <th className="px-3 py-2.5 text-center">Worst</th>
                        <th className="px-3 py-2.5 text-center">550+</th>
                        <th className="px-3 py-2.5 text-center">Wins</th>
                        <th className="px-3 py-2.5 text-center">League</th>
                        <th className="px-3 py-2.5 text-center">Latest</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {overallTableRows.map((st, idx) => {
                        const isReigningChamp = completedHonours.reigningChampIds.has(st.player.id);
                        return (
                          <tr
                            key={st.player.id}
                            onClick={() => {
                              setSelectedPlayerId(st.player.id);
                              setActiveTab('profile');
                            }}
                            className={`cursor-pointer hover:bg-blue-50/70 transition ${
                              idx === 0 && st.played > 0 ? 'bg-emerald-50/80 font-semibold' : ''
                            }`}
                          >
                            <td className="px-3 py-3 text-center font-bold">{st.rank}</td>
                            <td className="px-3 py-2.5 font-bold">
                              <div className="flex items-center gap-2">
                                <div className="relative shrink-0">
                                  <img
                                    src={getPlayerAvatar(st.player.name)}
                                    alt={st.player.name}
                                    className="w-8 h-8 rounded-full object-cover object-top border bg-slate-100"
                                    style={{ borderColor: st.player.color_hex }}
                                  />
                                  {isReigningChamp && (
                                    <Crown className="w-3.5 h-3.5 text-amber-400 fill-amber-400 absolute -top-2 left-1/2 -translate-x-1/2 drop-shadow" />
                                  )}
                                </div>
                                <span>{st.player.name}</span>
                              </div>
                            </td>
                            <td className="px-3 py-3 text-center">{st.played}</td>
                            <td className="px-3 py-3 text-center font-bold">
                              {st.avg !== null ? st.avg.toFixed(1) : '-'}
                            </td>
                            <td className="px-3 py-3 text-center">{st.best ?? '-'}</td>
                            <td className="px-3 py-3 text-center">{st.worst ?? '-'}</td>
                            <td className="px-3 py-3 text-center font-bold text-red-600 tabular-nums">
                              {st.over550Count}
                            </td>
                            <td className="px-3 py-3 text-center">{st.wins}</td>
                            <td className="px-3 py-3 text-center text-xs">{st.commonLeague}</td>
                            <td className="px-3 py-3 text-center font-semibold">{st.latest ?? '-'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Trophy Cabinet & Season Awards */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm tracking-wide">
                TROPHY CABINET &amp; SEASON HONOURS
              </div>
              <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {players.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border border-slate-200 p-3 flex flex-col items-center text-center bg-slate-50/70"
                    >
                      <div className="text-xs font-extrabold text-slate-900 mb-2">{p.name}</div>
                      <div className="flex items-center gap-2.5 mb-2">
                        <div className="flex items-center gap-0.5" title="Season titles">
                          <img src="/trophy.png" alt="Trophy" className="w-6 h-7 object-contain" />
                          <span className="text-sm font-black text-amber-700">
                            {completedHonours.trophyCounts[p.id] || 0}
                          </span>
                        </div>
                        <div className="flex items-center gap-0.5" title="Wooden spoons">
                          <img src="/spoon.png" alt="Spoon" className="w-5 h-6 object-contain" />
                          <span className="text-sm font-black text-slate-600">
                            {completedHonours.spoonCounts[p.id] || 0}
                          </span>
                        </div>
                      </div>
                      <div
                        className="flex items-center gap-1 pt-1.5 border-t border-slate-200/80 w-full justify-center"
                        title="Utter Guff finishes (last in season)"
                      >
                        <GuffText prefix="UTTER" size="xs" />
                        <span className="text-xs font-black text-slate-800">
                          {completedHonours.utterGuffCounts[p.id] || 0}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {activeSeasonSummary && (
                  <div className="lg:col-span-5 rounded-xl border border-slate-200 p-3.5 bg-slate-50/60 space-y-1.5 text-xs">
                    <div className="font-extrabold text-slate-900 text-sm mb-2">
                      {activeSeasonSummary.label} Awards
                    </div>
                    <div>
                      <span className="font-bold text-slate-600">Most Lowballs:</span>{' '}
                      {activeSeasonSummary.mostLowballs
                        ? `${activeSeasonSummary.mostLowballs.holders.join(', ')} (${activeSeasonSummary.mostLowballs.value})`
                        : '-'}
                    </div>
                    <div>
                      <span className="font-bold text-slate-600">Corker (Lowest Score):</span>{' '}
                      {activeSeasonSummary.corker
                        ? `${activeSeasonSummary.corker.holders.join(', ')} (${activeSeasonSummary.corker.value})`
                        : '-'}
                    </div>
                    <div>
                      <span className="font-bold text-slate-600">Shocker (Highest Score):</span>{' '}
                      {activeSeasonSummary.shocker
                        ? `${activeSeasonSummary.shocker.holders.join(', ')} (${activeSeasonSummary.shocker.value})`
                        : '-'}
                    </div>
                    <div>
                      <span className="font-bold text-slate-600">Most Consistent:</span>{' '}
                      {activeSeasonSummary.mostConsistent
                        ? activeSeasonSummary.mostConsistent.name
                        : '-'}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Group Daily Score Progression Chart */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-6">
              <div className="mb-4">
                <h2 className="font-bold text-slate-900 text-base sm:text-lg">
                  Daily Score Progression (All Players)
                </h2>
                <p className="text-xs text-slate-500">
                  Click a player name in the legend to show/hide
                </p>
              </div>
              <div className="h-80 sm:h-96 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={analytics.chartData} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} angle={-35} textAnchor="end" height={55} />
                    <YAxis domain={[0, 700]} tick={{ fontSize: 11 }} />
                    <Tooltip />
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
            </div>
          </>
        )}

        {/* ================= TAB 2: TODAY'S SCORES ================= */}
        {activeTab === 'today' && (
          <div className="space-y-6 max-w-3xl mx-auto">
            {!dailyRecap ? (
              <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-slate-500 font-semibold">
                No games logged yet. Tap &ldquo;Log / Edit&rdquo; to add your first match!
              </div>
            ) : (
              <>
                {/* Date Stepper + Animated Podium Card */}
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="bg-slate-800 text-white px-3 sm:px-5 py-3 flex items-center justify-between gap-2">
                    <button
                      onClick={() => setSelectedSessionIndex((i) => Math.max(0, i - 1))}
                      disabled={dailyRecap.sessionIndex === 0}
                      className="p-1.5 rounded-lg hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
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
                        {dailyRecap.seasonShortLabel} • Game {dailyRecap.sessionIndex + 1} of{' '}
                        {dailyRecap.totalSessions}
                      </div>
                      {dailyRecap.sessionIndex < dailyRecap.totalSessions - 1 && (
                        <button
                          onClick={() => setSelectedSessionIndex(dailyRecap.totalSessions - 1)}
                          className="mt-1.5 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 text-white px-2.5 py-0.5 rounded-full transition cursor-pointer"
                        >
                          Go to Today
                        </button>
                      )}
                    </div>

                    <button
                      onClick={() =>
                        setSelectedSessionIndex((i) => Math.min(dailyRecap.totalSessions - 1, i + 1))
                      }
                      disabled={dailyRecap.sessionIndex >= dailyRecap.totalSessions - 1}
                      className="p-1.5 rounded-lg hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                      aria-label="Next game"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Animated Podium Stage */}
                  <div className="px-4 pt-8 pb-6 bg-gradient-to-b from-slate-50 to-white">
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
                                    <Crown className="w-5 h-5 text-amber-400 fill-amber-400 absolute -top-3 left-1/2 -translate-x-1/2 drop-shadow" />
                                  )}
                                </div>
                              ))}
                            </div>
                            <div className="font-extrabold text-sm sm:text-base text-slate-900 leading-tight">
                              {dailyRecap.secondPlace.map((p) => p.player.name).join(' & ')}
                            </div>
                            <div className="text-xs font-bold text-slate-500">
                              {dailyRecap.secondPlace[0].score}
                            </div>
                          </div>
                          <div
                            className="w-full rounded-t-xl bg-gradient-to-b from-slate-300 to-slate-400 text-slate-900 shadow-inner flex flex-col items-center justify-start pt-3 transition-all duration-700 ease-out"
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
                                    <Crown className="w-6 h-6 text-amber-400 fill-amber-400 absolute -top-3.5 left-1/2 -translate-x-1/2 drop-shadow" />
                                  )}
                                </div>
                              ))}
                            </div>
                            <div className="font-extrabold text-sm sm:text-base text-slate-900 leading-tight">
                              {dailyRecap.firstPlace.map((p) => p.player.name).join(' & ')}
                            </div>
                            <div className="text-xs font-bold text-emerald-700">
                              {dailyRecap.firstPlace[0].score}
                            </div>
                          </div>
                          <div
                            className="w-full rounded-t-xl bg-gradient-to-b from-amber-300 to-amber-500 text-slate-900 shadow-md flex flex-col items-center justify-start pt-3 transition-all duration-700 ease-out delay-150"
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
                                    <Crown className="w-5 h-5 text-amber-400 fill-amber-400 absolute -top-3 left-1/2 -translate-x-1/2 drop-shadow" />
                                  )}
                                </div>
                              ))}
                            </div>
                            <div className="font-extrabold text-sm sm:text-base text-slate-900 leading-tight">
                              {dailyRecap.thirdPlace.map((p) => p.player.name).join(' & ')}
                            </div>
                            <div className="text-xs font-bold text-slate-500">
                              {dailyRecap.thirdPlace[0].score}
                            </div>
                          </div>
                          <div
                            className="w-full rounded-t-xl bg-gradient-to-b from-orange-300 to-amber-700 text-white shadow-inner flex flex-col items-center justify-start pt-3 transition-all duration-700 ease-out"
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
                        className={`mt-5 pt-4 border-t border-slate-200 flex items-center justify-center gap-2.5 flex-wrap transition-all duration-500 delay-700 ${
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
                        <p className="text-sm sm:text-base font-bold text-slate-700 flex items-center gap-2 flex-wrap justify-center">
                          <span>
                            <span className="text-red-700 font-extrabold">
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
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="bg-slate-800 text-white px-4 py-3">
                    <span className="font-bold text-sm tracking-wide">
                      SEASON TABLE IMPACT ({dailyRecap.seasonShortLabel} • {dailyRecap.rulesLabel})
                    </span>
                  </div>

                  <div className="bg-slate-700 text-white text-[11px] font-bold uppercase grid grid-cols-12 px-4 py-2">
                    <div className="col-span-2 text-center">Rank</div>
                    <div className="col-span-4">Player</div>
                    <div className="col-span-3 text-center">
                      {dailyRecap.useNewRules ? '1-2-3-4' : 'Record'}
                    </div>
                    <div className="col-span-3 text-center">Points</div>
                  </div>

                  <div className="relative w-full bg-white" style={{ height: `${players.length * ROW_HEIGHT}px` }}>
                    {players.map((p) => {
                      const beforeRow = dailyRecap.beforeSnapshot.find((r) => r.player.id === p.id)!;
                      const afterRow = dailyRecap.afterSnapshot.find((r) => r.player.id === p.id)!;
                      const activeRow = seasonAfter ? afterRow : beforeRow;
                      const earned = afterRow.pts - beforeRow.pts;

                      return (
                        <div
                          key={p.id}
                          className={`absolute left-0 right-0 grid grid-cols-12 items-center px-4 border-b border-slate-200 transition-transform duration-700 ease-out ${
                            activeRow.rankIndex === 0 && afterRow.pts > 0 ? 'bg-emerald-50/70' : 'bg-white'
                          }`}
                          style={{
                            height: `${ROW_HEIGHT}px`,
                            transform: `translateY(${activeRow.rankIndex * ROW_HEIGHT}px)`,
                          }}
                        >
                          <div className="col-span-2 text-center font-extrabold text-sm">
                            {activeRow.rankIndex + 1}
                          </div>
                          <div className="col-span-4 font-bold text-sm flex items-center gap-2.5">
                            <img
                              src={getPlayerAvatar(p.name)}
                              alt={p.name}
                              className="w-8 h-8 rounded-full object-cover object-top border shrink-0 bg-slate-100"
                              style={{ borderColor: p.color_hex }}
                            />
                            <span className="truncate">{p.name}</span>
                          </div>
                          <div className="col-span-3 text-center font-mono text-xs whitespace-nowrap">
                            {dailyRecap.useNewRules ? (
                              <>
                                <span className="text-emerald-700 font-bold">{activeRow.wins}</span>-
                                <span className="text-sky-700 font-bold">{activeRow.seconds}</span>-
                                <span className="text-amber-700 font-bold">{activeRow.thirds}</span>-
                                <span className="text-red-600 font-bold">{activeRow.zeros}</span>
                              </>
                            ) : (
                              <>
                                <span className="text-emerald-700 font-bold">{activeRow.wins}</span>-
                                <span className="text-slate-600 font-bold">{activeRow.seconds}</span>-
                                <span className="text-red-600 font-bold">
                                  {activeRow.zeros + activeRow.thirds}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="col-span-3 flex items-center justify-center gap-1.5">
                            <span className="w-7 text-right font-extrabold text-base text-slate-900 tabular-nums">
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
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="bg-slate-800 text-white px-4 py-3 flex items-center justify-between gap-2">
                    <span className="font-bold text-sm tracking-wide">DAILY BREAKDOWN</span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs bg-slate-700 px-2.5 py-1 rounded-full font-semibold text-slate-100">
                        Group Avg: {dailyRecap.session.groupAvg !== null ? dailyRecap.session.groupAvg.toFixed(1) : '-'}
                      </span>
                      <button
                        onClick={() => openModalForDate(dailyRecap.session.played_date, 'upsert')}
                        className="text-xs bg-slate-700 hover:bg-slate-600 px-2.5 py-1 rounded-full font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs sm:text-sm">
                      <thead className="bg-slate-700 text-white text-[11px] sm:text-xs uppercase">
                        <tr>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">#</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-left">Name</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">Score</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">LB</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">League</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {dailyRecap.participants.map((p) => {
                          const tier = getLeagueForScore(p.score);
                          return (
                            <tr key={p.player.id} className="hover:bg-slate-50">
                              <td className="px-1.5 sm:px-3 py-2.5 text-center font-bold">{p.rank}</td>
                              <td className="px-1.5 sm:px-3 py-2.5 font-bold">
                                <div className="flex items-center gap-1.5 sm:gap-2.5">
                                  <img
                                    src={getPlayerAvatar(p.player.name)}
                                    alt={p.player.name}
                                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-cover object-top border shrink-0 bg-slate-100"
                                    style={{ borderColor: p.player.color_hex }}
                                  />
                                  <span>{p.player.name}</span>
                                </div>
                              </td>
                              <td className="px-1.5 sm:px-3 py-2.5 text-center font-extrabold tabular-nums">
                                <span className="inline-flex items-center gap-1">
                                  <span>{p.score}</span>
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
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Group & Personal Records Broken */}
                {dailyRecap.groupRecordsBroken.length > 0 && (
                  <div className="bg-white rounded-xl shadow-sm border border-amber-300 overflow-hidden">
                    <div className="bg-amber-500 text-slate-900 px-4 py-3 font-extrabold text-sm tracking-wide flex items-center gap-2">
                      <Award className="w-5 h-5" /> GROUP RECORDS BROKEN
                    </div>
                    <div className="divide-y divide-amber-100">
                      {dailyRecap.groupRecordsBroken.map((rec) => (
                        <div key={rec.title} className="px-4 py-3 flex items-center justify-between gap-2 bg-amber-50/40">
                          <div>
                            <div className="font-bold text-slate-900 text-sm">{rec.title}</div>
                            <div className="text-xs text-slate-600">
                              Set by <span className="font-bold text-slate-900">{rec.holders}</span> (prev: {rec.prev})
                            </div>
                          </div>
                          <div className="text-xl font-black text-amber-700">{rec.value}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {dailyRecap.personalRecordsBroken.length > 0 && (
                  <div className="bg-white rounded-xl shadow-sm border border-indigo-200 overflow-hidden">
                    <div className="bg-indigo-600 text-white px-4 py-2.5 font-bold text-xs uppercase tracking-wide flex items-center gap-2">
                      <Sparkles className="w-4 h-4" /> Personal Records
                    </div>
                    <div className="divide-y divide-indigo-100">
                      {dailyRecap.personalRecordsBroken.map((rec, idx) => (
                        <div
                          key={`${rec.playerName}-${rec.title}-${idx}`}
                          className="px-4 py-2.5 flex items-center justify-between gap-2 text-sm bg-indigo-50/30"
                        >
                          <div className="flex items-center gap-2.5">
                            <img
                              src={getPlayerAvatar(rec.playerName)}
                              alt={rec.playerName}
                              className="w-7 h-7 rounded-full object-cover object-top border shrink-0 bg-slate-100"
                              style={{ borderColor: rec.color }}
                            />
                            <div>
                              <span className="font-bold text-slate-900">{rec.playerName}</span>{' '}
                              <span className="text-slate-600 text-xs">— {rec.title} (prev: {rec.prev})</span>
                            </div>
                          </div>
                          <div className="font-extrabold text-indigo-800">{rec.value}</div>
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
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase text-slate-500 mr-1">Select Player:</span>
              {players.map((p) => {
                const selected = p.id === activeProfile.player.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => setSelectedPlayerId(p.id)}
                    className={`px-4 py-2 rounded-lg text-sm font-bold transition flex items-center gap-2 cursor-pointer ${
                      selected ? 'bg-slate-800 text-white shadow' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <img
                      src={getPlayerAvatar(p.name)}
                      alt={p.name}
                      className="w-6 h-6 rounded-full object-cover object-top bg-slate-200 border border-white/50 shrink-0"
                    />
                    {p.name}
                  </button>
                );
              })}
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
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
                  <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900">
                    {activeProfile.player.name}
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 mt-1.5">
                    {activeProfile.currentLeague && (
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-bold ${activeProfile.currentLeague.bgClass} ${activeProfile.currentLeague.textClass}`}
                      >
                        {activeProfile.currentLeague.name}
                      </span>
                    )}
                    <span className="text-xs font-semibold text-slate-500">
                      Rank #{activeProfile.overallRank} Avg • #{activeProfile.seasonRank} Season
                    </span>
                  </div>
                </div>
              </div>

              {/* Trophy Cabinet Mini-Strip */}
              <div className="flex items-center gap-4 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <img src="/trophy.png" alt="Titles" className="w-7 h-8 object-contain" />
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-500">Titles</div>
                    <div className="text-lg font-black text-amber-700">
                      {completedHonours.trophyCounts[activeProfile.player.id] || 0}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <img src="/spoon.png" alt="Spoons" className="w-6 h-7 object-contain" />
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-500">Spoons</div>
                    <div className="text-lg font-black text-slate-700">
                      {completedHonours.spoonCounts[activeProfile.player.id] || 0}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
                  <div>
                    <GuffText prefix="UTTER" size="xs" />
                    <div className="text-lg font-black text-slate-800 text-center">
                      {completedHonours.utterGuffCounts[activeProfile.player.id] || 0}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Head-to-Head Matrix */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm flex items-center gap-2">
                <Swords className="w-4 h-4 text-amber-400" />
                HEAD-TO-HEAD ({selectedSeason === 'ALL' ? 'ALL-TIME' : formatSeasonLabel(selectedSeason)})
              </div>
              <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                {players
                  .filter((other) => other.id !== activeProfile.player.id)
                  .map((other) => {
                    const rec = headToHead[activeProfile.player.id]?.[other.id] || { w: 0, l: 0, t: 0 };
                    return (
                      <div
                        key={other.id}
                        className="rounded-xl border border-slate-200 p-3 flex items-center justify-between"
                      >
                        <div className="flex items-center gap-2 font-bold text-sm">
                          <img
                            src={getPlayerAvatar(other.name)}
                            alt={other.name}
                            className="w-7 h-7 rounded-full object-cover object-top border"
                            style={{ borderColor: other.color_hex }}
                          />
                          <span>vs {other.name}</span>
                        </div>
                        <div className="font-mono text-xs font-extrabold">
                          <span className="text-emerald-700">{rec.w}W</span> -{' '}
                          <span className="text-red-600">{rec.l}L</span>
                          {rec.t > 0 && <span className="text-slate-500"> ({rec.t}T)</span>}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* Solo Progression Chart */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-6">
              <div className="mb-4">
                <h2 className="font-bold text-slate-900 text-base sm:text-lg flex items-center gap-2">
                  <TrendingDown className="w-5 h-5 text-emerald-600" />
                  {activeProfile.player.name}&apos;s Solo Progression vs. Group Average &amp; Best Fit
                </h2>
              </div>
              <div className="h-80 sm:h-96 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={soloChartData} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} angle={-35} textAnchor="end" height={55} />
                    <YAxis domain={[0, 700]} tick={{ fontSize: 11 }} />
                    <Tooltip />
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
                      stroke="#0F172A"
                      strokeWidth={2}
                      strokeDasharray="8 4"
                      dot={false}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 4: MATCH LOG & RULES ================= */}
        {activeTab === 'log' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm">
                DAILY SCORES HISTORY ({analytics.sessions.length} GAMES)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-700 text-white text-xs uppercase">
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
                  <tbody className="divide-y divide-slate-200">
                    {[...analytics.sessions].reverse().map((s) => (
                      <tr key={s.sessionKey} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-medium whitespace-nowrap">
                          {formatDateUK(s.played_date)}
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
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2.5 text-center font-semibold text-slate-600">
                          {s.groupAvg !== null ? s.groupAvg.toFixed(1) : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <button
                            onClick={() => openModalForDate(s.played_date, 'upsert')}
                            className="p-1 rounded hover:bg-slate-200 text-slate-700 cursor-pointer"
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

            <div className="lg:col-span-4 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden h-fit">
              <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm">
                LEAGUE TIERS &amp; SEASON RULES
              </div>
              <div className="p-4 space-y-3 text-sm">
                {LEAGUE_TIERS.map((t) => (
                  <div key={t.name} className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className={`px-2.5 py-1 rounded font-bold text-xs ${t.bgClass} ${t.textClass}`}>
                      {t.name}
                    </span>
                    <span className="font-mono font-semibold text-slate-700">{t.band}</span>
                  </div>
                ))}
                <div className="pt-2 text-xs text-slate-600 space-y-1">
                  <p>
                    <strong>Season 1 (Nov–Dec 2026):</strong> 3-1-0 points.
                  </p>
                  <p>
                    <strong>Season 2+ (Jan 2027 onward):</strong> 4-2-1-0 points, with{' '}
                    <strong>-1 pt</strong> for any score of <strong>550+</strong>.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ================= LOG / EDIT / DELETE MODAL ================= */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl overflow-hidden">
            <div className="bg-slate-800 text-white px-5 py-4 flex items-center justify-between">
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
                    modalMode === 'upsert' ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  Save / Update
                </button>
                <button
                  type="button"
                  onClick={() => setModalMode('delete')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 cursor-pointer ${
                    modalMode === 'delete' ? 'bg-red-600 text-white' : 'bg-slate-100 text-red-700'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Day
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-600 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={playedDate}
                    onChange={(e) => openModalForDate(e.target.value, modalMode)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                {modalMode === 'upsert' && (
                  <div>
                    <label className="block text-xs font-bold uppercase text-slate-600 mb-1">Note</label>
                    <input
                      type="text"
                      placeholder="Optional"
                      value={gameLabel}
                      onChange={(e) => setGameLabel(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                )}
              </div>

              {modalMode === 'upsert' && (
                <div className="space-y-2.5">
                  {players.map((p) => (
                    <div key={p.id} className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-5 font-bold text-sm flex items-center gap-2">
                        <img
                          src={getPlayerAvatar(p.name)}
                          alt={p.name}
                          className="w-6 h-6 rounded-full object-cover object-top border shrink-0"
                          style={{ borderColor: p.color_hex }}
                        />
                        {p.name}
                      </div>
                      <div className="col-span-4">
                        <input
                          type="number"
                          min={0}
                          max={700}
                          placeholder="DNP / blank"
                          value={formScores[p.id]?.score ?? ''}
                          onChange={(e) =>
                            setFormScores((prev) => ({
                              ...prev,
                              [p.id]: { ...prev[p.id], score: e.target.value },
                            }))
                          }
                          className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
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
                          className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 mb-1">Admin PIN</label>
                <input
                  type="password"
                  required
                  placeholder="Enter PIN"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              {formError && <p className="text-xs font-semibold text-red-600">{formError}</p>}
              {formSuccess && <p className="text-xs font-semibold text-emerald-700">{formSuccess}</p>}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`px-5 py-2 text-sm font-bold text-white rounded-lg shadow cursor-pointer disabled:opacity-50 ${
                    modalMode === 'delete' ? 'bg-red-600 hover:bg-red-500' : 'bg-emerald-600 hover:bg-emerald-500'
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
