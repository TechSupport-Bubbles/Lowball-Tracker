'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { supabase } from './lib/supabase';
import {
  buildAnalytics,
  formatDateUK,
  getLeagueForScore,
  LEAGUE_TIERS,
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
import { Trophy, PlusCircle, TrendingDown, User, Calendar, ShieldCheck, X, Copy, Check } from 'lucide-react';

export default function LowballDashboard() {
  const [players, setPlayers] = useState<Player[]>([]);
  const [entries, setEntries] = useState<ScoreEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'profile' | 'log'>('overview');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>('');
  const [showAddModal, setShowAddModal] = useState(false);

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

  const activeProfile = useMemo(
    () => analytics.playerStats.find((p) => p.player.id === selectedPlayerId) || analytics.playerStats[0],
    [analytics, selectedPlayerId]
  );

  // Merge solo player's Best Fit trendline into chart data for the Solo Profile chart
  const soloChartData = useMemo(() => {
    if (!activeProfile) return [];
    const pName = activeProfile.player.name;
    const trendArr = analytics.trendlines[pName] || [];
    return analytics.chartData.map((row, i) => ({
      ...row,
      bestFit: trendArr[i] ?? null,
    }));
  }, [analytics, activeProfile]);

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
        Loading Lowball League...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 pb-12">
      {/* Top Dark Slate Header */}
      <header className="bg-slate-800 text-white shadow-md">
        <div className="max-w-7xl mx-auto px-4 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
              <Trophy className="w-6 h-6 text-amber-400" />
              LOWBALL TRACKER
            </h1>
            <p className="text-xs sm:text-sm text-slate-300">
              Official League Standings, Solo Form &amp; Progression
            </p>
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
        <div className="max-w-7xl mx-auto px-4 flex gap-2 border-t border-slate-700 pt-2">
          {[
            { id: 'overview', label: 'Leaderboard & Overview', icon: Trophy },
            { id: 'profile', label: 'Solo Player Profiles', icon: User },
            { id: 'log', label: 'Match Log & Rules', icon: Calendar },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as 'overview' | 'profile' | 'log')}
                className={`px-4 py-2.5 text-sm font-semibold rounded-t-lg flex items-center gap-2 transition cursor-pointer ${
                  isActive
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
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
                            <div className="flex items-center gap-2">
                              <span
                                className="w-3 h-3 rounded-full inline-block shrink-0"
                                style={{ backgroundColor: st.player.color_hex }}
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
                          <td className="px-3 py-3 font-bold">{st.player.name}</td>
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

        {/* ================= TAB 2: SOLO PLAYER PROFILES ================= */}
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
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: p.color_hex }}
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

        {/* ================= TAB 3: MATCH LOG & RULES ================= */}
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
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.color_hex }} />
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