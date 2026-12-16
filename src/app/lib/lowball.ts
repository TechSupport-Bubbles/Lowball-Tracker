export interface Player {
    id: string;
    name: string;
    color_hex: string;
    sort_order: number;
  }
  
  export interface ScoreEntry {
    id: string;
    played_date: string;
    game_label: string | null;
    player_id: string;
    score: number;
    lowballs: number;
  }
  
  export interface LeagueTier {
    name: string;
    min: number;
    max: number;
    band: string;
    bgClass: string;
    textClass: string;
    badgeHex: string;
  }
  
  export const LEAGUE_TIERS: LeagueTier[] = [
    { name: 'European Giant', min: 0, max: 199, band: '0 - 199', bgClass: 'bg-emerald-100', textClass: 'text-emerald-800', badgeHex: '#166534' },
    { name: 'Premier League', min: 200, max: 374, band: '200 - 374', bgClass: 'bg-sky-100', textClass: 'text-sky-800', badgeHex: '#075985' },
    { name: 'EFL', min: 375, max: 499, band: '375 - 499', bgClass: 'bg-amber-100', textClass: 'text-amber-800', badgeHex: '#854D0E' },
    { name: 'Non League', min: 500, max: 599, band: '500 - 599', bgClass: 'bg-orange-100', textClass: 'text-orange-800', badgeHex: '#9A3412' },
    { name: 'Sunday League', min: 600, max: 700, band: '600 - 700', bgClass: 'bg-red-100', textClass: 'text-red-800', badgeHex: '#991B1B' },
  ];
  
  export function getLeagueForScore(score: number): LeagueTier {
    return LEAGUE_TIERS.find((t) => score >= t.min && score <= t.max) || LEAGUE_TIERS[LEAGUE_TIERS.length - 1];
  }
  
  export interface MatchSession {
    sessionKey: string;
    played_date: string;
    game_label: string | null;
    scoresByPlayer: Record<string, { score: number; lowballs: number; id: string }>;
    groupAvg: number | null;
  }
  
  export interface PlayerStats {
    player: Player;
    overallRank: number;
    seasonRank: number;
    daysPlayed: number;
    avgScore: number | null;
    bestScore: number | null;
    worstScore: number | null;
    latestScore: number | null;
    dailyWins: number;
    currentWinStreak: number;
    secondPlaces: number;
    zeroPointDays: number;
    seasonPoints: number;
    ptsPerGame: number | null;
    winRate: number;
    podiumRate: number;
    totalLowballs: number;
    lowballsPerGame: number | null;
    bestDayLowballs: number;
    mostCommonLeague: string;
    currentLeague: LeagueTier | null;
    last5Avg: number | null;
    formVsCareer: number | null;
    stdDev: number | null;
    sub300Count: number;
    blowout500Count: number;
    vsGroupAvg: number | null;
    tierBreakdown: {
      tier: LeagueTier;
      count: number;
      share: number;
      avgInTier: number | null;
      bestInTier: number | null;
    }[];
  }
  
  export function formatDateUK(isoDate: string): string {
  const [yyyy, mm, dd] = isoDate.split('-');
  if (!yyyy || !mm || !dd) return isoDate;
  return `${dd}/${mm}/${yyyy.slice(-2)}`;
}
    
  export function buildAnalytics(players: Player[], entries: ScoreEntry[]) {
    // Group entries into individual daily sessions (supports multiple games on the same date e.g. UCL specials)
    const sessionMap = new Map<string, MatchSession>();
    const sortedEntries = [...entries].sort((a, b) => a.played_date.localeCompare(b.played_date));
  
    for (const e of sortedEntries) {
      const key = `${e.played_date}__${e.game_label || ''}`;
      if (!sessionMap.has(key)) {
        sessionMap.set(key, {
          sessionKey: key,
          played_date: e.played_date,
          game_label: e.game_label,
          scoresByPlayer: {},
          groupAvg: null,
        });
      }
      sessionMap.get(key)!.scoresByPlayer[e.player_id] = {
        score: e.score,
        lowballs: e.lowballs,
        id: e.id,
      };
    }
  
    const sessions = Array.from(sessionMap.values()).sort((a, b) => a.sessionKey.localeCompare(b.sessionKey));
  
    // Compute group average and 3-1-0 podium points per session
    const sessionPoints: Record<string, Record<string, { pts: number; place: 1 | 2 | 0 }>> = {};
  
    for (const s of sessions) {
      const participantIds = Object.keys(s.scoresByPlayer);
      if (participantIds.length === 0) continue;
  
      const sum = participantIds.reduce((acc, pid) => acc + s.scoresByPlayer[pid].score, 0);
      s.groupAvg = sum / participantIds.length;
  
      const ranked = participantIds
        .map((pid) => ({ pid, score: s.scoresByPlayer[pid].score }))
        .sort((a, b) => a.score - b.score);
  
      const lowestScore = ranked[0].score;
      const secondLowestObj = ranked.find((r) => r.score > lowestScore);
      const secondLowestScore = secondLowestObj ? secondLowestObj.score : null;
  
      sessionPoints[s.sessionKey] = {};
      for (const r of ranked) {
        if (r.score === lowestScore) {
          sessionPoints[s.sessionKey][r.pid] = { pts: 3, place: 1 };
        } else if (secondLowestScore !== null && r.score === secondLowestScore) {
          sessionPoints[s.sessionKey][r.pid] = { pts: 1, place: 2 };
        } else {
          sessionPoints[s.sessionKey][r.pid] = { pts: 0, place: 0 };
        }
      }
    }
  
    // Build individual player stats
    const rawStats: Omit<PlayerStats, 'overallRank' | 'seasonRank'>[] = players.map((player) => {
      const playedSessions = sessions.filter((s) => s.scoresByPlayer[player.id] !== undefined);
      const scores = playedSessions.map((s) => s.scoresByPlayer[player.id].score);
      const lowballs = playedSessions.map((s) => s.scoresByPlayer[player.id].lowballs);
      const daysPlayed = scores.length;
  
      const avgScore = daysPlayed > 0 ? scores.reduce((a, b) => a + b, 0) / daysPlayed : null;
      const bestScore = daysPlayed > 0 ? Math.min(...scores) : null;
      const worstScore = daysPlayed > 0 ? Math.max(...scores) : null;
      const latestScore = daysPlayed > 0 ? scores[scores.length - 1] : null;
  
      let dailyWins = 0;
      let secondPlaces = 0;
      let zeroPointDays = 0;
      let seasonPoints = 0;
  
      for (const s of playedSessions) {
        const res = sessionPoints[s.sessionKey]?.[player.id];
        if (res) {
          seasonPoints += res.pts;
          if (res.place === 1) dailyWins++;
          else if (res.place === 2) secondPlaces++;
          else zeroPointDays++;
        }
      }

      let currentWinStreak = 0;
      for (let i = playedSessions.length - 1; i >= 0; i--) {
        const res = sessionPoints[playedSessions[i].sessionKey]?.[player.id];
        if (res && res.place === 1) {
            currentWinStreak++;
        } else {
            break;
        }
        }
  
      const totalLowballs = lowballs.reduce((a, b) => a + b, 0);
      const bestDayLowballs = lowballs.length > 0 ? Math.max(...lowballs) : 0;
  
      const tierBreakdown = LEAGUE_TIERS.map((tier) => {
        const tierScores = scores.filter((sc) => sc >= tier.min && sc <= tier.max);
        return {
          tier,
          count: tierScores.length,
          share: daysPlayed > 0 ? (tierScores.length / daysPlayed) * 100 : 0,
          avgInTier: tierScores.length > 0 ? tierScores.reduce((a, b) => a + b, 0) / tierScores.length : null,
          bestInTier: tierScores.length > 0 ? Math.min(...tierScores) : null,
        };
      });
  
      const topTier = [...tierBreakdown].sort((a, b) => b.count - a.count)[0];
      const mostCommonLeague = daysPlayed > 0 && topTier.count > 0 ? topTier.tier.name : '-';
      const currentLeague = avgScore !== null ? getLeagueForScore(Math.round(avgScore)) : null;
  
      const last5 = scores.slice(-5);
      const last5Avg = last5.length > 0 ? last5.reduce((a, b) => a + b, 0) / last5.length : null;
      const formVsCareer = last5Avg !== null && avgScore !== null ? last5Avg - avgScore : null;
  
      let stdDev: number | null = null;
      if (daysPlayed >= 2 && avgScore !== null) {
        const variance = scores.reduce((acc, val) => acc + Math.pow(val - avgScore, 2), 0) / (daysPlayed - 1);
        stdDev = Math.sqrt(variance);
      }
  
      const groupAvgsOnPlayed = playedSessions.map((s) => s.groupAvg!).filter((v) => v !== null);
      const vsGroupAvg =
        avgScore !== null && groupAvgsOnPlayed.length > 0
          ? avgScore - groupAvgsOnPlayed.reduce((a, b) => a + b, 0) / groupAvgsOnPlayed.length
          : null;
  
      return {
        player,
        daysPlayed,
        avgScore,
        bestScore,
        worstScore,
        latestScore,
        dailyWins,
        currentWinStreak,
        secondPlaces,
        zeroPointDays,
        seasonPoints,
        ptsPerGame: daysPlayed > 0 ? seasonPoints / daysPlayed : null,
        winRate: daysPlayed > 0 ? (dailyWins / daysPlayed) * 100 : 0,
        podiumRate: daysPlayed > 0 ? ((dailyWins + secondPlaces) / daysPlayed) * 100 : 0,
        totalLowballs,
        lowballsPerGame: daysPlayed > 0 ? totalLowballs / daysPlayed : null,
        bestDayLowballs,
        mostCommonLeague,
        currentLeague,
        last5Avg,
        formVsCareer,
        stdDev,
        sub300Count: scores.filter((sc) => sc < 300).length,
        blowout500Count: scores.filter((sc) => sc >= 500).length,
        vsGroupAvg,
        tierBreakdown,
      };
    });
  
    // Assign Overall Rank (lowest average score = #1) and Season Rank (highest points = #1)
    const byAvg = [...rawStats].sort((a, b) => {
      if (a.avgScore === null) return 1;
      if (b.avgScore === null) return -1;
      return a.avgScore - b.avgScore;
    });
  
    const bySeason = [...rawStats].sort((a, b) => {
      if (b.seasonPoints !== a.seasonPoints) return b.seasonPoints - a.seasonPoints;
      if (b.dailyWins !== a.dailyWins) return b.dailyWins - a.dailyWins;
      return (a.avgScore ?? 9999) - (b.avgScore ?? 9999);
    });
  
    const playerStats: PlayerStats[] = rawStats.map((st) => ({
      ...st,
      overallRank: byAvg.findIndex((x) => x.player.id === st.player.id) + 1,
      seasonRank: bySeason.findIndex((x) => x.player.id === st.player.id) + 1,
    }));
  
    // Group Records (with automatic joint-holder support!)
    const activeStats = playerStats.filter((p) => p.daysPlayed > 0);
    const getJointHolders = (items: PlayerStats[], getVal: (p: PlayerStats) => number, mode: 'min' | 'max') => {
      if (items.length === 0) return { value: '-', holders: '-' };
      const vals = items.map(getVal);
      const target = mode === 'min' ? Math.min(...vals) : Math.max(...vals);
      const holders = items.filter((p) => getVal(p) === target).map((p) => p.player.name).join(', ');
      return { value: target, holders };
    };
  
    const records = {
      lowestSingleScore: getJointHolders(activeStats, (p) => p.bestScore!, 'min'),
      highestSingleScore: getJointHolders(activeStats, (p) => p.worstScore!, 'max'),
      mostWins: getJointHolders(activeStats, (p) => p.dailyWins, 'max'),
      mostTotalLowballs: getJointHolders(activeStats, (p) => p.totalLowballs, 'max'),
      mostSingleDayLowballs: getJointHolders(activeStats, (p) => p.bestDayLowballs, 'max'),
    };
  
    // Chart data with Best Fit linear regression per player
    const chartData = sessions.map((s, idx) => {
      const shortDate = formatDateUK(s.played_date);
      const label = s.game_label ? `${shortDate} (${s.game_label})` : shortDate;
      const row: Record<string, string | number | null> = {
        index: idx,
        date: s.played_date,
        label,
        groupAvg: s.groupAvg !== null ? Number(s.groupAvg.toFixed(1)) : null,
      };
      for (const p of players) {
        row[p.name] = s.scoresByPlayer[p.id]?.score ?? null;
      }
      return row;
    });
  
    // Compute linear regression (slope & intercept over session index) per player
    const trendlines: Record<string, (number | null)[]> = {};
    for (const p of players) {
      const pts: { x: number; y: number }[] = [];
      chartData.forEach((row, idx) => {
        const val = row[p.name];
        if (typeof val === 'number') pts.push({ x: idx, y: val });
      });
  
      if (pts.length >= 2) {
        const n = pts.length;
        const sumX = pts.reduce((a, b) => a + b.x, 0);
        const sumY = pts.reduce((a, b) => a + b.y, 0);
        const sumXY = pts.reduce((a, b) => a + b.x * b.y, 0);
        const sumXX = pts.reduce((a, b) => a + b.x * b.x, 0);
        const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
        const intercept = (sumY - slope * sumX) / n;
  
        const firstX = pts[0].x;
        const lastX = pts[pts.length - 1].x;
        trendlines[p.name] = chartData.map((_, idx) =>
          idx >= firstX && idx <= lastX ? Number((slope * idx + intercept).toFixed(1)) : null
        );
      } else {
        trendlines[p.name] = chartData.map(() => null);
      }
    }
  
    return {
      sessions,
      playerStats,
      sortedByAvg: byAvg.map((b) => playerStats.find((p) => p.player.id === b.player.id)!),
      sortedBySeason: bySeason.map((b) => playerStats.find((p) => p.player.id === b.player.id)!),
      records,
      chartData,
      trendlines,
    };
  }