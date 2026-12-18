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
  ReferenceLine,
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
} from 'lucide-react';

interface SeasonSnapshotRow {
  player: Player;
  pts: number;
  wins: number;
  seconds: number;
  zeros: number;
  avg: number | null;
  rankIndex: number; // 0-based position
}

function computeSeasonSnapshot(players: Player[], sessionsUpTo: MatchSession[]): SeasonSnapshotRow[] {
  const stats = players.map((player) => {
    let pts = 0;
    let wins = 0;
    let seconds = 0;
    let zeros = 0;
    let scoreSum = 0;
    let played = 0;

    for (const s of sessionsUpTo) {
      const pids = Object.keys(s.scoresByPlayer);
      if (!pids.includes(player.id)) continue;

      const ranked = pids
        .map((pid) => ({ pid, score: s.scoresByPlayer[pid].score }))
        .sort((a, b) => a.score - b.score);

      const lowest = ranked[0].score;
      const secondObj = ranked.find((r) => r.score > lowest);
      const second = secondObj ? secondObj.score : null;

      const myScore = s.scoresByPlayer[player.id].score;
      scoreSum += myScore;
      played++;

      if (myScore === lowest) {
        pts += 3;
        wins++;
      } else if (second !== null && myScore === second) {
        pts += 1;
        seconds++;
      } else {
        zeros++;
      }
    }

    return {
      player,
      pts,
      wins,
      seconds,
      zeros,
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

export default function LowballDashboard() {
  const [players, setPlayers] = useState<Player[]>([]);
  const [entries, setEntries] = useState<ScoreEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'today' | 'profile' | 'log'>('today');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>('');
  const [selectedSessionIndex, setSelectedSessionIndex] = useState<number>(0);
  const [showAddModal, setShowAddModal] = useState(false);

  // Animation states for Today's Scores tab
  const [podiumRevealed, setPodiumRevealed] = useState(false);
  const [seasonAfter, setSeasonAfter] = useState(false);

  // Add-score form state
  const [pinInput, setPinInput] = useState('');
  const [playedDate, setPlayedDate] = useState('');
  const [gameLabel, setGameLabel] = useState('');
  const [formScores, setFormScores] = useState<Record<string, { score: string; lowballs: string }>>({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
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
    setPlayedDate(new Date().toISOString().split('T')[0]);
    fetchData();
  }, []);

  const analytics = useMemo(() => buildAnalytics(players, entries), [players, entries]);

  // Default selected session to latest game whenever sessions load/change
  useEffect(() => {
    if (analytics.sessions.length > 0) {
      setSelectedSessionIndex(analytics.sessions.length - 1);
    }
  }, [analytics.sessions.length]);

  // Replay podium & season animations whenever entering Today tab or changing date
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

  // Daily Recap computations for the selected session on the Today tab
  const dailyRecap = useMemo(() => {
    if (analytics.sessions.length === 0) return null;
    const safeIdx = Math.min(Math.max(0, selectedSessionIndex), analytics.sessions.length - 1);
    const session = analytics.sessions[safeIdx];
    const priorSessions = analytics.sessions.slice(0, safeIdx);
    const sessionsIncluding = analytics.sessions.slice(0, safeIdx + 1);

    const participants = players
      .filter((p) => session.scoresByPlayer[p.id] !== undefined)
      .map((p) => ({
        player: p,
        ...session.scoresByPlayer[p.id],
        rank: 1,
        pointsEarned: 0,
      }))
      .sort((a, b) => a.score - b.score);

    // Assign standard competition ranking (e.g. 1, 1, 3, 4 or 1, 2, 2, 4)
    for (let i = 0; i < participants.length; i++) {
      if (i > 0 && participants[i].score === participants[i - 1].score) {
        participants[i].rank = participants[i - 1].rank;
      } else {
        participants[i].rank = i + 1;
      }
    }

    // Points earned (matching 3-1-0 logic in lowball.ts)
    if (participants.length > 0) {
      const lowest = participants[0].score;
      const secondObj = participants.find((r) => r.score > lowest);
      const second = secondObj ? secondObj.score : null;
      for (const p of participants) {
        if (p.score === lowest) p.pointsEarned = 3;
        else if (second !== null && p.score === second) p.pointsEarned = 1;
        else p.pointsEarned = 0;
      }
    }

    const firstPlace = participants.filter((p) => p.rank === 1);
    const secondPlace = participants.filter((p) => p.rank === 2);
    const thirdPlace = participants.filter((p) => p.rank === 3);

    // Only show "Absolute Guff" callout if 4 or more players played
    let absoluteGuffPlayers: typeof participants = [];
    if (participants.length >= 4) {
      const maxScore = Math.max(...participants.map((p) => p.score));
      absoluteGuffPlayers = participants.filter((p) => p.score === maxScore);
    }

    // Season snapshots before & after this match
    const beforeSnapshot = computeSeasonSnapshot(players, priorSessions);
    const afterSnapshot = computeSeasonSnapshot(players, sessionsIncluding);

    // Group Records broken strictly on this day (compared against all prior games)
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

    // Personal Records broken on this day (only if player had >= 1 prior game)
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
      sessionIndex: safeIdx,
      totalSessions: analytics.sessions.length,
      participants,
      firstPlace,
      secondPlace,
      thirdPlace,
      absoluteGuffPlayers,
      beforeSnapshot,
      afterSnapshot,
      groupRecordsBroken,
      personalRecordsBroken,
    };
  }, [analytics.sessions, players, selectedSessionIndex]);

  function togglePlayerLine(playerName: string) {
    setHiddenPlayers((prev) => ({ ...prev, [playerName]: !prev[playerName] }));
  }

  async function handleCopyRecap() {
    const latest = analytics.sessions[analytics.sessions.length - 1];
    if (!latest) return;

    const participants = players
      .filter((p) => latest.scoresByPlayer[p.id] !== undefined)
      .map((p) => ({
        name: p.name,
        ...latest.scoresByPlayer[p.id],
      }))
      .sort((a, b) => a.score - b.score);

    const medals = ['🥇', '🥈', '🥉', '4️⃣'];
    const dateHeading = `${formatDateUK(latest.played_date)}${latest.game_label ? ` (${latest.game_label})` : ''}`;

    const lines = [
      `🏆 *LOWBALL RECAP — ${dateHeading}*`,
      '',
      ...participants.map((p, i) => {
        const tier = getLeagueForScore(p.score).name;
        const lbText = p.lowballs > 0 ? ` • ${p.lowballs} LB` : '';
        return `${medals[i] || '•'} *${p.name}*: ${p.score} (${tier}${lbText})`;
      }),
      '',
      `📊 *Group Avg:* ${latest.groupAvg !== null ? latest.groupAvg.toFixed(1) : '-'}`,
      '',
      `📋 *Season Standings (3-1-0):*`,
      ...analytics.sortedBySeason.map(
        (st) => `${st.seasonRank}. ${st.player.name} — *${st.seasonPoints} pts* (${st.dailyWins}-${st.secondPlaces}-${st.zeroPointDays})`
      ),
    ];

    await navigator.clipboard.writeText(lines.join('\n'));
    setCopiedRecap(true);
    setTimeout(() => setCopiedRecap(false), 2500);
  }

  async function handleSaveScores(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');

    const expectedPin = process.env.NEXT_PUBLIC_ADMIN_PIN || '1234';
    if (pinInput.trim() !== expectedPin) {
      setFormError('Incorrect Admin PIN.');
      return;
    }

    const rowsToInsert = players
      .filter((p) => formScores[p.id]?.score !== '' && formScores[p.id]?.score !== undefined)
      .map((p) => ({
        played_date: playedDate,
        game_label: gameLabel.trim() || null,
        player_id: p.id,
        score: Number(formScores[p.id].score),
        lowballs: Number(formScores[p.id].lowballs || 0),
      }));

    if (rowsToInsert.length === 0) {
      setFormError('Enter at least one player score.');
      return;
    }

    setSubmitting(true);
    const { error } = await supabase.from('daily_scores').insert(rowsToInsert);
    setSubmitting(false);

    if (error) {
      setFormError(error.message);
      return;
    }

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
                Daily Podiums, League Standings, Solo Profiles &amp; Records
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
              onClick={() => setShowAddModal(true)}
              className="bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold px-4 py-2 rounded-lg flex items-center gap-2 shadow transition cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              Log Scores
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
        {/* ================= TAB 1: OVERVIEW & LEADERBOARD ================= */}
        {activeTab === 'overview' && (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Overall Standings Ranked by Average Score */}
              <div className="lg:col-span-8 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm tracking-wide">
                  OVERALL STANDINGS RANKED BY AVERAGE SCORE (LOWER IS BETTER)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-700 text-white text-xs uppercase">
                      <tr>
                        <th className="px-3 py-2.5 text-center">Rank</th>
                        <th className="px-3 py-2.5">Player</th>
                        <th className="px-3 py-2.5 text-center">Played</th>
                        <th className="px-3 py-2.5 text-center">Avg Score</th>
                        <th className="px-3 py-2.5 text-center">Best</th>
                        <th className="px-3 py-2.5 text-center">Worst</th>
                        <th className="px-3 py-2.5 text-center">Wins</th>
                        <th className="px-3 py-2.5 text-center">Win %</th>
                        <th className="px-3 py-2.5 text-center">Common League</th>
                        <th className="px-3 py-2.5 text-center">Latest</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {analytics.sortedByAvg.map((st, idx) => (
                        <tr
                          key={st.player.id}
                          onClick={() => {
                            setSelectedPlayerId(st.player.id);
                            setActiveTab('profile');
                          }}
                          className={`cursor-pointer hover:bg-blue-50/70 transition ${
                            idx === 0 && st.daysPlayed > 0 ? 'bg-emerald-50/80 font-semibold text-emerald-950' : ''
                          }`}
                        >
                          <td className="px-3 py-3 text-center font-bold">{st.overallRank}</td>
                          <td className="px-3 py-3 font-bold">
                            <div className="flex items-center gap-2.5">
                              <img
                                src={getPlayerAvatar(st.player.name)}
                                alt={st.player.name}
                                className="w-8 h-8 rounded-full object-cover object-top border shrink-0 bg-slate-100"
                                style={{ borderColor: st.player.color_hex }}
                              />
                              <span>{st.player.name}</span>
                              {st.currentWinStreak >= 2 && (
                                <span
                                  title={`${st.currentWinStreak} consecutive wins`}
                                  className="text-[11px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full font-extrabold"
                                >
                                  🔥 {st.currentWinStreak}W
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-center">{st.daysPlayed}</td>
                          <td className="px-3 py-3 text-center font-bold">
                            <div className="inline-flex items-center justify-center gap-1.5">
                              <span>{st.avgScore !== null ? st.avgScore.toFixed(1) : '-'}</span>
                              {st.formVsCareer !== null && st.daysPlayed >= 3 && Math.abs(st.formVsCareer) >= 1 && (
                                <span
                                  title={`Last 5 games avg: ${st.last5Avg?.toFixed(1)} (${st.formVsCareer > 0 ? '+' : ''}${st.formVsCareer.toFixed(1)} vs career)`}
                                  className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                                    st.formVsCareer < 0
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-red-100 text-red-800'
                                  }`}
                                >
                                  {st.formVsCareer < 0 ? `↓${Math.abs(st.formVsCareer).toFixed(0)}` : `↑${st.formVsCareer.toFixed(0)}`}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-center">{st.bestScore ?? '-'}</td>
                          <td className="px-3 py-3 text-center">{st.worstScore ?? '-'}</td>
                          <td className="px-3 py-3 text-center">{st.dailyWins}</td>
                          <td className="px-3 py-3 text-center">
                            {st.daysPlayed > 0 ? `${st.winRate.toFixed(1)}%` : '-'}
                          </td>
                          <td className="px-3 py-3 text-center">{st.mostCommonLeague}</td>
                          <td className="px-3 py-3 text-center font-semibold">{st.latestScore ?? '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Season Standings (3-1-0) */}
              <div className="lg:col-span-4 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm tracking-wide">
                  SEASON STANDINGS (3 PTS 1ST, 1 PT 2ND)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-700 text-white text-xs uppercase">
                      <tr>
                        <th className="px-3 py-2.5 text-center">#</th>
                        <th className="px-3 py-2.5 text-left">Player</th>
                        <th className="px-3 py-2.5 text-center">Pts</th>
                        <th className="px-3 py-2.5 text-center">Record (3-1-0)</th>
                        <th className="px-3 py-2.5 text-center">Pts/G</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {analytics.sortedBySeason.map((st, idx) => (
                        <tr
                          key={st.player.id}
                          className={idx === 0 && st.daysPlayed > 0 ? 'bg-emerald-50/80 font-semibold' : ''}
                        >
                          <td className="px-3 py-3 text-center font-bold">{st.seasonRank}</td>
                          <td className="px-3 py-3 font-bold">
                            <div className="flex items-center gap-2.5">
                              <img
                                src={getPlayerAvatar(st.player.name)}
                                alt={st.player.name}
                                className="w-8 h-8 rounded-full object-cover object-top border shrink-0 bg-slate-100"
                                style={{ borderColor: st.player.color_hex }}
                              />
                              <span>{st.player.name}</span>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-center font-extrabold text-base">{st.seasonPoints}</td>
                          <td className="px-3 py-3 text-center font-mono text-xs">
                            <span className="text-emerald-700 font-bold">{st.dailyWins}</span>-
                            <span className="text-slate-600 font-bold">{st.secondPlaces}</span>-
                            <span className="text-red-600 font-bold">{st.zeroPointDays}</span>
                          </td>
                          <td className="px-3 py-3 text-center">
                            {st.ptsPerGame !== null ? st.ptsPerGame.toFixed(2) : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Group Daily Score Progression Chart */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-4 gap-2">
                <div>
                  <h2 className="font-bold text-slate-900 text-base sm:text-lg">
                    Daily Score Progression (All Players)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Click a player name in the legend to show/hide • Dashed lines mark League Tier thresholds
                  </p>
                </div>
              </div>

              {analytics.chartData.length === 0 ? (
                <div className="h-64 flex items-center justify-center text-slate-400 text-sm border-2 border-dashed border-slate-200 rounded-lg">
                  No scores logged yet. Click &ldquo;Log Scores&rdquo; in the top right to add your first match!
                </div>
              ) : (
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
                        formatter={(value) => (
                          <span className={hiddenPlayers[String(value)] ? 'line-through opacity-40' : 'font-semibold'}>
                            {value}
                          </span>
                        )}
                      />
                      <ReferenceLine y={200} stroke="#16A34A" strokeDasharray="4 4" />
                      <ReferenceLine y={375} stroke="#0284C7" strokeDasharray="4 4" />
                      <ReferenceLine y={500} stroke="#D97706" strokeDasharray="4 4" />
                      <ReferenceLine y={600} stroke="#DC2626" strokeDasharray="4 4" />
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

            {/* Group Records (With Automatic Joint Holders) */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm tracking-wide">
                ALL-TIME GROUP RECORDS (JOINT HOLDERS SUPPORTED)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                {[
                  { label: 'Lowest Single Score', ...analytics.records.lowestSingleScore },
                  { label: 'Highest Single Score', ...analytics.records.highestSingleScore },
                  { label: 'Most Daily Wins', ...analytics.records.mostWins },
                  { label: 'Most Total Lowballs', ...analytics.records.mostTotalLowballs },
                  { label: 'Most Lowballs (1 Day)', ...analytics.records.mostSingleDayLowballs },
                ].map((rec) => (
                  <div key={rec.label} className="p-4 text-center">
                    <div className="text-xs font-semibold uppercase text-slate-500">{rec.label}</div>
                    <div className="text-2xl font-extrabold text-slate-900 my-1">{rec.value}</div>
                    <div className="text-xs font-bold text-blue-700">{rec.holders}</div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {/* ================= TAB 2: TODAY'S SCORES ================= */}
        {activeTab === 'today' && (
          <div className="space-y-6 max-w-3xl mx-auto">
            {!dailyRecap ? (
              <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-slate-500 font-semibold">
                No games logged yet. Tap &ldquo;Log Scores&rdquo; to add your first match!
              </div>
            ) : (
              <>
                {/* Date Stepper + Animated Podium Card */}
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                  {/* Date Navigation Bar */}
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
                        Game {dailyRecap.sessionIndex + 1} of {dailyRecap.totalSessions}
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
                      {/* 2nd Place */}
                      {dailyRecap.secondPlace.length > 0 && (
                        <div className="flex-1 flex flex-col items-center justify-end h-full">
                          <div
                            className={`text-center mb-2 flex flex-col items-center transition-all duration-500 delay-300 ${
                              podiumRevealed ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
                            }`}
                          >
                            <div className="flex items-center justify-center -space-x-2 mb-1">
                              {dailyRecap.secondPlace.map((p) => (
                                <img
                                  key={p.player.id}
                                  src={getPlayerAvatar(p.player.name)}
                                  alt={p.player.name}
                                  className="w-12 h-12 sm:w-14 sm:h-14 rounded-full object-cover object-top bg-slate-200 border-2 border-slate-400 shadow"
                                />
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
                            <span className="text-[11px] font-bold opacity-80">+1 pt</span>
                          </div>
                        </div>
                      )}

                      {/* 1st Place */}
                      {dailyRecap.firstPlace.length > 0 && (
                        <div className="flex-1 flex flex-col items-center justify-end h-full">
                          <div
                            className={`text-center mb-2 flex flex-col items-center transition-all duration-500 delay-500 ${
                              podiumRevealed ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
                            }`}
                          >
                            <div className="flex items-center justify-center -space-x-2 mb-1">
                              {dailyRecap.firstPlace.map((p) => (
                                <img
                                  key={p.player.id}
                                  src={getPlayerAvatar(p.player.name)}
                                  alt={p.player.name}
                                  className="w-14 h-14 sm:w-16 sm:h-16 rounded-full object-cover object-top bg-amber-100 border-2 border-amber-500 shadow-md"
                                />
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
                            <span className="text-[11px] font-bold opacity-85">+3 pts</span>
                          </div>
                        </div>
                      )}

                      {/* 3rd Place */}
                      {dailyRecap.thirdPlace.length > 0 && (
                        <div className="flex-1 flex flex-col items-center justify-end h-full">
                          <div
                            className={`text-center mb-2 flex flex-col items-center transition-all duration-500 delay-150 ${
                              podiumRevealed ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
                            }`}
                          >
                            <div className="flex items-center justify-center -space-x-2 mb-1">
                              {dailyRecap.thirdPlace.map((p) => (
                                <img
                                  key={p.player.id}
                                  src={getPlayerAvatar(p.player.name)}
                                  alt={p.player.name}
                                  className="w-11 h-11 sm:w-12 sm:h-12 rounded-full object-cover object-top bg-orange-100 border-2 border-amber-700 shadow"
                                />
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
                            <span className="text-[11px] font-bold opacity-85">0 pts</span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Absolute Guff Callout (Hidden if fewer than 4 players played) */}
                    {dailyRecap.absoluteGuffPlayers.length > 0 && (
                      <div
                        className={`mt-5 pt-4 border-t border-slate-200 flex items-center justify-center gap-2.5 transition-all duration-500 delay-700 ${
                          podiumRevealed ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
                        }`}
                      >
                        <div className="flex items-center -space-x-2 shrink-0">
                          {dailyRecap.absoluteGuffPlayers.map((p) => (
                            <img
                              key={p.player.id}
                              src={getPlayerAvatar(p.player.name)}
                              alt={p.player.name}
                              className="w-9 h-9 rounded-full object-cover object-top bg-red-100 border-2 border-red-400 shadow-sm"
                            />
                          ))}
                        </div>
                        <p className="text-sm sm:text-base font-bold text-slate-700">
                          <span className="text-red-700 font-extrabold">
                            {dailyRecap.absoluteGuffPlayers.map((p) => p.player.name).join(' & ')}
                          </span>{' '}
                          {dailyRecap.absoluteGuffPlayers.length > 1 ? 'were' : 'was'}{' '}
                          <span className="bg-red-100 text-red-800 px-2 py-0.5 rounded font-extrabold">
                            Absolute Guff.
                          </span>
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Animated Season Standings Impact */}
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="bg-slate-800 text-white px-4 py-3 flex items-center justify-between">
                    <span className="font-bold text-sm tracking-wide">
                      SEASON TABLE IMPACT (3-1-0)
                    </span>
                    <span className="text-[11px] text-slate-300 font-semibold">
                      {seasonAfter ? 'After Match' : 'Before Match'}
                    </span>
                  </div>

                  <div className="bg-slate-700 text-white text-[11px] font-bold uppercase grid grid-cols-12 px-4 py-2">
                    <div className="col-span-2 text-center">Rank</div>
                    <div className="col-span-4">Player</div>
                    <div className="col-span-3 text-center">Record</div>
                    <div className="col-span-3 text-center">Points</div>
                  </div>

                  <div
                    className="relative w-full bg-white"
                    style={{ height: `${players.length * ROW_HEIGHT}px` }}
                  >
                    {players.map((p) => {
                      const beforeRow = dailyRecap.beforeSnapshot.find((r) => r.player.id === p.id)!;
                      const afterRow = dailyRecap.afterSnapshot.find((r) => r.player.id === p.id)!;
                      const activeRow = seasonAfter ? afterRow : beforeRow;
                      const earned = afterRow.pts - beforeRow.pts;
                      const rankDiff = beforeRow.rankIndex - afterRow.rankIndex;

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
                          <div className="col-span-2 text-center font-extrabold text-sm flex items-center justify-center gap-1">
                            <span>{activeRow.rankIndex + 1}</span>
                            {seasonAfter && rankDiff > 0 && (
                              <span className="text-[10px] text-emerald-700 font-black">▲</span>
                            )}
                            {seasonAfter && rankDiff < 0 && (
                              <span className="text-[10px] text-red-600 font-black">▼</span>
                            )}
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
                          <div className="col-span-3 text-center font-mono text-xs">
                            <span className="text-emerald-700 font-bold">{activeRow.wins}</span>-
                            <span className="text-slate-600 font-bold">{activeRow.seconds}</span>-
                            <span className="text-red-600 font-bold">{activeRow.zeros}</span>
                          </div>
                          <div className="col-span-3 flex items-center justify-center gap-1.5">
                            <span className="w-7 text-right font-extrabold text-base text-slate-900 tabular-nums">
                              {activeRow.pts}
                            </span>
                            <span className="w-8 flex justify-start">
                              {earned > 0 && (
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-extrabold transition-all duration-500 ${
                                    earned === 3
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-sky-100 text-sky-800'
                                  } ${seasonAfter ? 'opacity-100 scale-100' : 'opacity-0 scale-75'}`}
                                >
                                  +{earned}
                                </span>
                              )}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Daily Scores Breakdown Table */}
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="bg-slate-800 text-white px-4 py-3 flex items-center justify-between gap-2">
                    <span className="font-bold text-sm tracking-wide">DAILY BREAKDOWN</span>
                    <span className="text-xs bg-slate-700 px-2.5 py-1 rounded-full font-semibold text-slate-100">
                      Group Avg: {dailyRecap.session.groupAvg !== null ? dailyRecap.session.groupAvg.toFixed(1) : '-'}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs sm:text-sm">
                      <thead className="bg-slate-700 text-white text-[11px] sm:text-xs uppercase">
                        <tr>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">#</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-left">Name</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">Score</th>
                          <th className="px-1.5 sm:px-3 py-2.5 text-center">
                            <span className="sm:hidden">LB</span>
                            <span className="hidden sm:inline">Lowballs</span>
                          </th>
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
                                {p.score}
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

                {/* Group Records Broken Card (Only shows if broken on this day) */}
                {dailyRecap.groupRecordsBroken.length > 0 && (
                  <div className="bg-white rounded-xl shadow-sm border border-amber-300 overflow-hidden">
                    <div className="bg-amber-500 text-slate-900 px-4 py-3 font-extrabold text-sm tracking-wide flex items-center gap-2">
                      <Award className="w-5 h-5" />
                      GROUP RECORDS BROKEN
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

                {/* Personal Records Broken Card (Only shows below if any player hit a PB/Worst/LB record) */}
                {dailyRecap.personalRecordsBroken.length > 0 && (
                  <div className="bg-white rounded-xl shadow-sm border border-indigo-200 overflow-hidden">
                    <div className="bg-indigo-600 text-white px-4 py-2.5 font-bold text-xs uppercase tracking-wide flex items-center gap-2">
                      <Sparkles className="w-4 h-4" />
                      Personal Records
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
            {/* Player Switcher Bar */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase text-slate-500 mr-1">Select Player:</span>
                {players.map((p) => {
                  const selected = p.id === activeProfile.player.id;
                  return (
                    <button
                      key={p.id}
                      onClick={() => setSelectedPlayerId(p.id)}
                      className={`px-4 py-2 rounded-lg text-sm font-bold transition flex items-center gap-2 cursor-pointer ${
                        selected
                          ? 'bg-slate-800 text-white shadow'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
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

              {/* Currently Playing In Badge */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-500">Currently playing in:</span>
                {activeProfile.currentLeague ? (
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold ${activeProfile.currentLeague.bgClass} ${activeProfile.currentLeague.textClass}`}
                  >
                    {activeProfile.currentLeague.name}
                  </span>
                ) : (
                  <span className="text-xs text-slate-400">-</span>
                )}
              </div>
            </div>

            {/* Player Profile Hero Card */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-5 flex items-center gap-4">
              <img
                src={getPlayerAvatar(activeProfile.player.name)}
                alt={activeProfile.player.name}
                className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover object-top bg-slate-100 border-2 shadow-sm shrink-0"
                style={{ borderColor: activeProfile.player.color_hex }}
              />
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
                  {activeProfile.daysPlayed > 0 && (
                    <span className="text-xs font-semibold text-slate-500">
                      Rank #{activeProfile.overallRank} Avg • #{activeProfile.seasonRank} Season
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* 12 KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: 'Overall Avg Rank', value: activeProfile.daysPlayed ? `#${activeProfile.overallRank}` : '-' },
                { label: 'Days Played', value: activeProfile.daysPlayed },
                { label: 'Career Avg Score', value: activeProfile.avgScore?.toFixed(1) ?? '-' },
                { label: 'Best (Lowest)', value: activeProfile.bestScore ?? '-' },
                { label: 'Worst (Highest)', value: activeProfile.worstScore ?? '-' },
                { label: 'Latest Score', value: activeProfile.latestScore ?? '-' },
                { label: 'Season Rank', value: activeProfile.daysPlayed ? `#${activeProfile.seasonRank}` : '-' },
                { label: 'Season Points', value: activeProfile.seasonPoints },
                { label: 'Points / Game', value: activeProfile.ptsPerGame?.toFixed(2) ?? '-' },
                { label: 'Total Lowballs', value: activeProfile.totalLowballs },
                { label: 'Lowballs / Game', value: activeProfile.lowballsPerGame?.toFixed(2) ?? '-' },
                { label: 'Best Day Lowballs', value: activeProfile.bestDayLowballs },
              ].map((kpi) => (
                <div key={kpi.label} className="bg-white rounded-xl border border-slate-200 p-3.5 text-center shadow-sm">
                  <div className="text-[11px] font-bold uppercase text-slate-500">{kpi.label}</div>
                  <div className="text-xl font-extrabold text-slate-900 mt-1">{kpi.value}</div>
                </div>
              ))}
            </div>

            {/* Solo Progression Chart with Group Avg & Best Fit Line */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-6">
              <div className="mb-4">
                <h2 className="font-bold text-slate-900 text-base sm:text-lg flex items-center gap-2">
                  <TrendingDown className="w-5 h-5 text-emerald-600" />
                  {activeProfile.player.name}&apos;s Solo Progression vs. Group Average &amp; Best Fit
                </h2>
                <p className="text-xs text-slate-500">
                  Downward Best Fit line = improving form (lower scores are better)
                </p>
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

            {/* Bottom Two Panels: League Finish Breakdown + Form & Consistency */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm">
                  LEAGUE FINISH BREAKDOWN (0–700 TIERS)
                </div>
                <table className="w-full text-sm">
                  <thead className="bg-slate-700 text-white text-xs uppercase">
                    <tr>
                      <th className="px-3 py-2 text-left">League Tier</th>
                      <th className="px-3 py-2 text-center">Band</th>
                      <th className="px-3 py-2 text-center">Days</th>
                      <th className="px-3 py-2 text-center">Share %</th>
                      <th className="px-3 py-2 text-center">Avg</th>
                      <th className="px-3 py-2 text-center">Best</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {activeProfile.tierBreakdown.map((tb) => (
                      <tr key={tb.tier.name}>
                        <td className={`px-3 py-2.5 font-bold ${tb.tier.bgClass} ${tb.tier.textClass}`}>
                          {tb.tier.name}
                        </td>
                        <td className="px-3 py-2.5 text-center text-xs text-slate-600">{tb.tier.band}</td>
                        <td className="px-3 py-2.5 text-center font-bold">{tb.count}</td>
                        <td className="px-3 py-2.5 text-center">{tb.share.toFixed(1)}%</td>
                        <td className="px-3 py-2.5 text-center">
                          {tb.avgInTier !== null ? tb.avgInTier.toFixed(1) : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-center">{tb.bestInTier ?? '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm">
                  FORM, CONSISTENCY &amp; PODIUM SPLITS
                </div>
                <div className="divide-y divide-slate-200 text-sm">
                  {[
                    { label: 'Last 5 Games Avg', val: activeProfile.last5Avg?.toFixed(1) ?? '-', note: 'Recent 5-day rolling form' },
                    {
                      label: 'Form vs. Career Avg',
                      val:
                        activeProfile.formVsCareer !== null
                          ? `${activeProfile.formVsCareer > 0 ? '+' : ''}${activeProfile.formVsCareer.toFixed(1)}`
                          : '-',
                      note: 'Negative = playing better than career avg',
                    },
                    { label: 'Score Volatility (Std Dev)', val: activeProfile.stdDev?.toFixed(1) ?? '-', note: 'Lower = more consistent scores' },
                    { label: 'Sub-300 Games', val: activeProfile.sub300Count, note: 'Rounds under 300 points' },
                    { label: '500+ Blowout Games', val: activeProfile.blowout500Count, note: 'Non League or Sunday League days' },
                    { label: 'Podium Finish Rate', val: `${activeProfile.podiumRate.toFixed(1)}%`, note: '% of played days finishing 1st or 2nd' },
                    {
                      label: 'Vs. Group Avg (Played Days)',
                      val:
                        activeProfile.vsGroupAvg !== null
                          ? `${activeProfile.vsGroupAvg > 0 ? '+' : ''}${activeProfile.vsGroupAvg.toFixed(1)}`
                          : '-',
                      note: 'Negative = beating group average',
                    },
                  ].map((item) => (
                    <div key={item.label} className="px-4 py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-800">{item.label}</div>
                        <div className="text-xs text-slate-500">{item.note}</div>
                      </div>
                      <div className="font-extrabold text-slate-900 text-base">{item.val}</div>
                    </div>
                  ))}
                </div>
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
                      <th className="px-3 py-2.5 text-center">Group Avg</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {[...analytics.sessions].reverse().map((s) => (
                      <tr key={s.sessionKey} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-medium whitespace-nowrap">
                          {formatDateUK(s.played_date)}{' '}
                          {s.game_label && (
                            <span className="ml-1 text-xs bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded font-semibold">
                              {s.game_label}
                            </span>
                          )}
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
                                <span className="inline-flex items-center justify-center gap-1 font-bold">
                                  <span>{entry.score}</span>
                                  {entry.lowballs > 0 && (
                                    <span className="text-[10px] leading-none bg-white/85 text-slate-900 px-1.5 py-0.5 rounded-full font-extrabold shadow-xs shrink-0">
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
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-4 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden h-fit">
              <div className="bg-slate-800 text-white px-4 py-3 font-bold text-sm">
                LEAGUE TIERS &amp; SCORING RULES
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
                    <strong>Season Points:</strong> 1st place (lowest score) = <strong>3 pts</strong>, 2nd place ={' '}
                    <strong>1 pt</strong>, 3rd+ = <strong>0 pts</strong>.
                  </p>
                  <p>
                    <strong>Lowball (LB):</strong> Any single category round scored at 0 points.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ================= ADD SCORES MODAL ================= */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl overflow-hidden">
            <div className="bg-slate-800 text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                Log Daily Lowball Scores
              </h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-300 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveScores} className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-600 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={playedDate}
                    onChange={(e) => setPlayedDate(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-600 mb-1">
                    Note (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. UCL Special"
                    value={gameLabel}
                    onChange={(e) => setGameLabel(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="grid grid-cols-12 text-[11px] font-bold uppercase text-slate-500 px-1">
                  <div className="col-span-5">Player</div>
                  <div className="col-span-4">Score (0–700)</div>
                  <div className="col-span-3">Lowballs</div>
                </div>
                {players.map((p) => (
                  <div key={p.id} className="grid grid-cols-12 gap-2 items-center">
                    <div className="col-span-5 font-bold text-sm flex items-center gap-2">
                      <img
                        src={getPlayerAvatar(p.name)}
                        alt={p.name}
                        className="w-6 h-6 rounded-full object-cover object-top border shrink-0 bg-slate-100"
                        style={{ borderColor: p.color_hex }}
                      />
                      {p.name}
                    </div>
                    <div className="col-span-4">
                      <input
                        type="number"
                        min={0}
                        max={700}
                        placeholder="Skip if DNP"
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

              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 mb-1">Admin PIN</label>
                <input
                  type="password"
                  required
                  placeholder="Enter PIN (1234)"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              {formError && <p className="text-xs font-semibold text-red-600">{formError}</p>}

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
                  className="px-5 py-2 text-sm font-bold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg shadow cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Save Scores'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}