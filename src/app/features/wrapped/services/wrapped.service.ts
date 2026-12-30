import { Injectable, inject } from '@angular/core';
import { DatabaseService, Character, Session, Roll } from '../../../core/db/database.service';
import { RecapService, StatHighlight, SessionContext } from '../../recap/services/recap.service';

export type WrappedScope = 'character' | 'player-campaign' | 'player-global';

export interface WrappedCharacterOption {
  character: Character;
  playerName: string;
  campaignName: string;
}

export interface WrappedPersona {
  title: string;
  emoji: string;
  description: string;
  reason?: string;
}

export interface CharacterWrappedData {
  year: number | 'all';
  characterId: number;
  characterName: string;
  characterColor: string;
  playerName: string;
  campaignName: string;
  isDM: boolean;

  totalRolls: number;
  totalSum: number;
  totalSessions: number;
  avgRollsPerSession: number;

  averageRoll: number;
  luckPct: number;
  luckScore: number;

  nat20Count: number;
  nat1Count: number;
  critRatePct: number;
  fumbleRatePct: number;

  mostActiveMonth: { monthName: string; rollCount: number } | null;
  bestSession: { name: string; date: string; average: number; rollCount: number } | null;
  worstSession: { name: string; date: string; average: number; rollCount: number } | null;

  signatureNumber: { value: number; count: number; pct: number } | null;
  topNumbers: { value: number; count: number }[];

  longestHotStreak: number;
  longestColdStreak: number;

  persona: WrappedPersona;
  highlights: StatHighlight[];
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

@Injectable({
  providedIn: 'root',
})
export class WrappedService {
  private readonly db = inject(DatabaseService);
  private readonly recapService = inject(RecapService);

  public async getAvailableYears(): Promise<number[]> {
    const sessions = await this.db.sessions.toArray();
    const years = new Set<number>();
    for (const s of sessions) {
      const y = parseInt(s.date.slice(0, 4), 10);
      if (!isNaN(y)) {
        years.add(y);
      }
    }
    if (years.size === 0) {
      years.add(new Date().getFullYear());
    }
    return Array.from(years).sort((a, b) => b - a);
  }

  public async getCharactersWithCampaigns(): Promise<WrappedCharacterOption[]> {
    const [characters, players, campaigns] = await Promise.all([
      this.db.characters.toArray(),
      this.db.players.toArray(),
      this.db.campaigns.toArray(),
    ]);

    const playerMap = new Map(players.map(p => [p.id!, p.name]));
    const campaignMap = new Map(campaigns.map(c => [c.id!, c.name]));

    return characters
      .map(character => ({
        character,
        playerName: playerMap.get(character.playerId) ?? character.playerName ?? 'Unknown Player',
        campaignName: campaignMap.get(character.campaignId) ?? 'Unknown Campaign',
      }))
      .sort((a, b) => a.character.name.localeCompare(b.character.name));
  }

  public async getPlayers(): Promise<{ id: number; name: string }[]> {
    const players = await this.db.players.toArray();
    return players
      .filter(p => p.id !== undefined)
      .map(p => ({ id: p.id!, name: p.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  public async getCampaigns(): Promise<{ id: number; name: string }[]> {
    const campaigns = await this.db.campaigns.toArray();
    return campaigns
      .filter(c => c.id !== undefined)
      .map(c => ({ id: c.id!, name: c.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  public async generatePlayerCampaignWrapped(
    playerId: number,
    campaignId: number,
    year: number | 'all'
  ): Promise<CharacterWrappedData | null> {
    const [player, campaign, allCampaignSessions, campaignChars] = await Promise.all([
      this.db.players.get(playerId),
      this.db.campaigns.get(campaignId),
      this.db.sessions.where('campaignId').equals(campaignId).toArray(),
      this.db.characters.where('campaignId').equals(campaignId).toArray(),
    ]);
    if (!player || !campaign) return null;

    const yearPrefix = year === 'all' ? '' : `${year}-`;
    const yearSessions = allCampaignSessions
      .filter(s => year === 'all' || s.date.startsWith(yearPrefix))
      .sort((a, b) => a.date.localeCompare(b.date));
    const sessionMap = new Map<number, Session>(yearSessions.map(s => [s.id!, s]));
    const sessionIds = yearSessions.map(s => s.id!).filter((id): id is number => id !== undefined);

    const allRolls = sessionIds.length > 0
      ? await this.db.rolls.where('sessionId').anyOf(sessionIds).toArray()
      : [];

    const charToPlayer = new Map<number, number>();
    const playerColorMap = new Map<number, string>();
    for (const c of campaignChars) {
      if (c.id !== undefined) {
        charToPlayer.set(c.id, c.playerId);
        if (!playerColorMap.has(c.playerId) && c.color) {
          playerColorMap.set(c.playerId, c.color);
        }
      }
    }

    const rollsByPlayer = new Map<number, Roll[]>();
    for (const r of allRolls) {
      const pid = charToPlayer.get(r.characterId);
      if (pid === undefined) continue;
      const arr = rollsByPlayer.get(pid) ?? [];
      arr.push(r);
      rollsByPlayer.set(pid, arr);
    }

    const playerIds = Array.from(new Set(campaignChars.map(c => c.playerId)));
    const allPlayers = await this.db.players.toArray();
    const playerNameMap = new Map(allPlayers.map(p => [p.id!, p.name]));

    const buildForPlayer = (pid: number): CharacterWrappedData => {
      const pName = playerNameMap.get(pid) ?? 'Unknown Player';
      const pRolls = (rollsByPlayer.get(pid) ?? []).sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      const virtualChar: Character = {
        id: pid,
        playerId: pid,
        campaignId,
        name: pName,
        color: playerColorMap.get(pid) ?? '#f59e0b',
        isActive: true,
        createdAt: new Date(),
      };
      return this.computeWrappedData(virtualChar, pName, campaign.name, year, pRolls, sessionMap);
    };

    const result = buildForPlayer(playerId);
    if (result.totalRolls > 0 && playerIds.length > 1) {
      const summaries = playerIds.map(buildForPlayer).filter(d => d.totalRolls > 0);
      const assigned = this.assignUniquePersonas(summaries);
      const myPersona = assigned.get(playerId);
      if (myPersona) result.persona = myPersona;
    }
    return result;
  }

  public async generatePlayerGlobalWrapped(
    playerId: number,
    year: number | 'all'
  ): Promise<CharacterWrappedData | null> {
    const [player, allPlayers, allChars, allSessions] = await Promise.all([
      this.db.players.get(playerId),
      this.db.players.toArray(),
      this.db.characters.toArray(),
      this.db.sessions.toArray(),
    ]);
    if (!player) return null;

    const yearPrefix = year === 'all' ? '' : `${year}-`;
    const yearSessions = allSessions
      .filter(s => year === 'all' || s.date.startsWith(yearPrefix))
      .sort((a, b) => a.date.localeCompare(b.date));
    const sessionMap = new Map<number, Session>(yearSessions.map(s => [s.id!, s]));
    const sessionIds = yearSessions.map(s => s.id!).filter((id): id is number => id !== undefined);

    const allRolls = sessionIds.length > 0
      ? await this.db.rolls.where('sessionId').anyOf(sessionIds).toArray()
      : [];

    const charToPlayer = new Map<number, number>();
    const playerColorMap = new Map<number, string>();
    for (const c of allChars) {
      if (c.id !== undefined) {
        charToPlayer.set(c.id, c.playerId);
        if (!playerColorMap.has(c.playerId) && c.color) {
          playerColorMap.set(c.playerId, c.color);
        }
      }
    }

    const rollsByPlayer = new Map<number, Roll[]>();
    for (const r of allRolls) {
      const pid = charToPlayer.get(r.characterId);
      if (pid === undefined) continue;
      const arr = rollsByPlayer.get(pid) ?? [];
      arr.push(r);
      rollsByPlayer.set(pid, arr);
    }

    const playerNameMap = new Map(allPlayers.map(p => [p.id!, p.name]));
    const buildForPlayer = (pid: number): CharacterWrappedData => {
      const pName = playerNameMap.get(pid) ?? 'Unknown Player';
      const pRolls = (rollsByPlayer.get(pid) ?? []).sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      const virtualChar: Character = {
        id: pid,
        playerId: pid,
        campaignId: 0,
        name: pName,
        color: playerColorMap.get(pid) ?? '#f59e0b',
        isActive: true,
        createdAt: new Date(),
      };
      return this.computeWrappedData(virtualChar, pName, 'All Campaigns', year, pRolls, sessionMap);
    };

    const result = buildForPlayer(playerId);
    const activePlayerIds = allPlayers.map(p => p.id!).filter((id): id is number => id !== undefined);
    if (result.totalRolls > 0 && activePlayerIds.length > 1) {
      const summaries = activePlayerIds.map(buildForPlayer).filter(d => d.totalRolls > 0);
      const assigned = this.assignUniquePersonas(summaries);
      const myPersona = assigned.get(playerId);
      if (myPersona) result.persona = myPersona;
    }
    return result;
  }

  public async generateCharacterWrapped(
    characterId: number,
    year: number | 'all'
  ): Promise<CharacterWrappedData | null> {
    const character = await this.db.characters.get(characterId);
    if (!character) {
      return null;
    }

    const [player, campaign, allCampaignSessions] = await Promise.all([
      this.db.players.get(character.playerId),
      this.db.campaigns.get(character.campaignId),
      this.db.sessions.where('campaignId').equals(character.campaignId).toArray(),
    ]);

    const yearPrefix = year === 'all' ? '' : `${year}-`;
    const yearSessions = allCampaignSessions
      .filter(s => year === 'all' || s.date.startsWith(yearPrefix))
      .sort((a, b) => a.date.localeCompare(b.date));

    const sessionMap = new Map<number, Session>(yearSessions.map(s => [s.id!, s]));
    const sessionIds = yearSessions.map(s => s.id!).filter(id => id !== undefined);

    let charRolls: Roll[] = [];
    if (sessionIds.length > 0) {
      const allCharRolls = await this.db.rolls.where('characterId').equals(characterId).toArray();
      const sessionIdSet = new Set(sessionIds);
      charRolls = allCharRolls
        .filter(r => sessionIdSet.has(r.sessionId))
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    }

    const result = this.computeWrappedData(
      character,
      player?.name ?? character.playerName ?? 'Unknown Player',
      campaign?.name ?? 'Unknown Campaign',
      year,
      charRolls,
      sessionMap
    );

    // Assign unique best-fit persona across all characters in the same campaign & year
    if (result.totalRolls > 0 && sessionIds.length > 0) {
      const campaignChars = await this.db.characters
        .where('campaignId')
        .equals(character.campaignId)
        .toArray();

      if (campaignChars.length > 1) {
        const sessionIdSet = new Set(sessionIds);
        const allCampaignRolls = await this.db.rolls
          .where('sessionId')
          .anyOf(sessionIds)
          .toArray();

        const rollsByChar = new Map<number, Roll[]>();
        for (const r of allCampaignRolls) {
          if (!sessionIdSet.has(r.sessionId)) continue;
          const arr = rollsByChar.get(r.characterId) ?? [];
          arr.push(r);
          rollsByChar.set(r.characterId, arr);
        }

        const charSummaries = campaignChars
          .map(c => {
            const cRolls = (rollsByChar.get(c.id!) ?? []).sort(
              (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
            );
            return this.computeWrappedData(
              c,
              c.playerName ?? 'Unknown Player',
              campaign?.name ?? 'Unknown Campaign',
              year,
              cRolls,
              sessionMap
            );
          })
          .filter(d => d.totalRolls > 0);

        const assigned = this.assignUniquePersonas(charSummaries);
        const myPersona = assigned.get(characterId);
        if (myPersona) {
          result.persona = myPersona;
        }
      }
    }

    return result;
  }

  public computeWrappedData(
    character: Character,
    playerName: string,
    campaignName: string,
    year: number | 'all',
    rolls: Roll[],
    sessionMap: Map<number, Session>
  ): CharacterWrappedData {
    const totalRolls = rolls.length;
    const activeSessionIds = new Set(rolls.map(r => r.sessionId));
    const totalSessions = activeSessionIds.size;
    const avgRollsPerSession = totalSessions > 0 ? totalRolls / totalSessions : 0;

    const values = rolls.map(r => r.value);
    const sum = values.reduce((acc, v) => acc + v, 0);
    const averageRoll = totalRolls > 0 ? sum / totalRolls : 0;
    const luckPct = totalRolls > 0 ? ((averageRoll - 10.5) / 10.5) * 100 : 0;
    const luckScore = sum - totalRolls * 10.5;

    const nat20Count = values.filter(v => v === 20).length;
    const nat1Count = values.filter(v => v === 1).length;
    const critRatePct = totalRolls > 0 ? (nat20Count / totalRolls) * 100 : 0;
    const fumbleRatePct = totalRolls > 0 ? (nat1Count / totalRolls) * 100 : 0;

    // Most active month
    const monthCounts = new Map<number, number>();
    for (const r of rolls) {
      const sess = sessionMap.get(r.sessionId);
      if (sess) {
        const monthIdx = parseInt(sess.date.slice(5, 7), 10) - 1;
        if (monthIdx >= 0 && monthIdx < 12) {
          monthCounts.set(monthIdx, (monthCounts.get(monthIdx) ?? 0) + 1);
        }
      }
    }
    let mostActiveMonth: { monthName: string; rollCount: number } | null = null;
    for (const [mIdx, count] of monthCounts.entries()) {
      if (!mostActiveMonth || count > mostActiveMonth.rollCount) {
        mostActiveMonth = { monthName: MONTH_NAMES[mIdx], rollCount: count };
      }
    }

    // Best & worst sessions
    const sessionRollGroups = new Map<number, number[]>();
    for (const r of rolls) {
      const arr = sessionRollGroups.get(r.sessionId) ?? [];
      arr.push(r.value);
      sessionRollGroups.set(r.sessionId, arr);
    }

    const sessionSummaries = Array.from(sessionRollGroups.entries())
      .map(([sessId, vals]) => {
        const sess = sessionMap.get(sessId);
        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
        return {
          name: sess?.name ?? 'Unknown Session',
          date: sess?.date ?? '',
          average: avg,
          rollCount: vals.length,
        };
      });

    const eligibleSessions = sessionSummaries.filter(s => s.rollCount >= 3);
    const pool = eligibleSessions.length > 0 ? eligibleSessions : sessionSummaries;

    let bestSession: CharacterWrappedData['bestSession'] = null;
    let worstSession: CharacterWrappedData['worstSession'] = null;
    if (pool.length > 0) {
      const sorted = [...pool].sort((a, b) => b.average - a.average);
      bestSession = sorted[0];
      worstSession = sorted[sorted.length - 1];
    }

    // Signature number & top 3
    const freqMap = new Map<number, number>();
    for (const v of values) {
      freqMap.set(v, (freqMap.get(v) ?? 0) + 1);
    }
    const sortedFreq = Array.from(freqMap.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || b.value - a.value);

    const signatureNumber = sortedFreq.length > 0
      ? {
        value: sortedFreq[0].value,
        count: sortedFreq[0].count,
        pct: (sortedFreq[0].count / totalRolls) * 100,
      }
      : null;
    const topNumbers = sortedFreq.slice(0, 3);

    // Streaks
    let longestHotStreak = 0;
    let currentHot = 0;
    let longestColdStreak = 0;
    let currentCold = 0;
    for (const v of values) {
      if (v >= 15) {
        currentHot++;
        if (currentHot > longestHotStreak) longestHotStreak = currentHot;
      } else {
        currentHot = 0;
      }
      if (v <= 5) {
        currentCold++;
        if (currentCold > longestColdStreak) longestColdStreak = currentCold;
      } else {
        currentCold = 0;
      }
    }

    const persona = this.determinePersona(
      totalRolls,
      averageRoll,
      critRatePct,
      fumbleRatePct,
      longestHotStreak,
      longestColdStreak
    );

    const rollDates = rolls.map(r => sessionMap.get(r.sessionId)?.date ?? '');
    const context: SessionContext = { totalRollsInSession: totalRolls };
    const allHighlights = this.recapService.generateHighlights(
      playerName,
      character.name,
      !!character.isDM,
      values,
      context,
      rollDates
    );
    const highlights = allHighlights.slice(0, 4);

    return {
      year,
      characterId: character.id ?? 0,
      characterName: character.name,
      characterColor: character.color || '#f59e0b',
      playerName,
      campaignName,
      isDM: !!character.isDM,
      totalRolls,
      totalSum: sum,
      totalSessions,
      avgRollsPerSession,
      averageRoll,
      luckPct,
      luckScore,
      nat20Count,
      nat1Count,
      critRatePct,
      fumbleRatePct,
      mostActiveMonth,
      bestSession,
      worstSession,
      signatureNumber,
      topNumbers,
      longestHotStreak,
      longestColdStreak,
      persona,
      highlights,
    };
  }

  public assignUniquePersonas(characters: CharacterWrappedData[]): Map<number, WrappedPersona> {
    const result = new Map<number, WrappedPersona>();
    const active = characters.filter(c => c.totalRolls > 0);
    if (active.length === 0) return result;

    const maxRolls = Math.max(...active.map(c => c.totalRolls), 1);
    //const maxSessions = Math.max(...active.map(c => c.totalSessions), 1);
    const maxCrit = Math.max(...active.map(c => c.critRatePct), 0.01);
    const maxFumble = Math.max(...active.map(c => c.fumbleRatePct), 0.01);
    const maxHot = Math.max(...active.map(c => c.longestHotStreak), 1);
    const maxCold = Math.max(...active.map(c => c.longestColdStreak), 1);
    const maxSigPct = Math.max(...active.map(c => c.signatureNumber?.pct ?? 0), 0.01);
    const maxAvg = Math.max(...active.map(c => c.averageRoll));
    const minAvg = Math.min(...active.map(c => c.averageRoll));
    const avgSpread = Math.max(maxAvg - minAvg, 0.01);

    const archetypes: {
      id: string;
      persona: WrappedPersona;
      score: (c: CharacterWrappedData) => number;
      reason: (c: CharacterWrappedData) => string;
    }[] = [
        {
          id: 'crit_magnet',
          persona: {
            title: 'The Crit Magnet',
            emoji: '⚡',
            description: 'Natural 20s gravitate toward your dice tray more than anyone else in the party.',
          },
          score: c => c.critRatePct / maxCrit,
          reason: c => {
            const per20 = ((c.nat20Count / c.totalRolls) * 20).toFixed(2);
            return `Highest crit rate in the party: ${per20} Nat 20s per 20 rolls (${c.critRatePct.toFixed(1)}% vs 5.0% expected).`;
          },
        },
        {
          id: 'agent_of_chaos',
          persona: {
            title: 'Agent of Chaos',
            emoji: '💀',
            description: 'You turned critical failures into an art form—and unforgettable stories.',
          },
          score: c => c.fumbleRatePct / maxFumble,
          reason: c => {
            const per20 = ((c.nat1Count / c.totalRolls) * 20).toFixed(2);
            return `Highest fumble rate in the party: ${per20} Nat 1s per 20 rolls (${c.fumbleRatePct.toFixed(1)}% vs 5.0% expected).`;
          },
        },
        {
          id: 'the_blessed',
          persona: {
            title: 'The Blessed',
            emoji: '👑',
            description: 'The dice gods smiled upon you most of all this year.',
          },
          score: c => (c.averageRoll - minAvg) / avgSpread,
          reason: c => {
            const sorted = [...active].map(x => x.averageRoll).sort((a, b) => b - a);
            const rank = sorted.indexOf(c.averageRoll) + 1;
            if (rank === 1) {
              const next = sorted[1] ?? c.averageRoll;
              const diffNext = (c.averageRoll - next).toFixed(2);
              return `Highest average in the party at ${c.averageRoll.toFixed(2)} (+${diffNext} above the next highest).`;
            }
            const ordinal = rank === 2 ? '2nd' : rank === 3 ? '3rd' : `${rank}th`;
            return `${ordinal} highest average in the party at ${c.averageRoll.toFixed(2)} (+${c.luckPct.toFixed(1)}% luck).`;
          },
        },
        {
          id: 'the_cursed',
          persona: {
            title: 'The Cursed',
            emoji: '🌧️',
            description: 'Gravity pulled your d20s down harder than anyone else, yet you kept rolling.',
          },
          score: c => (maxAvg - c.averageRoll) / avgSpread,
          reason: c => {
            const sorted = [...active].map(x => x.averageRoll).sort((a, b) => a - b);
            const rank = sorted.indexOf(c.averageRoll) + 1;
            const diffTop = (maxAvg - c.averageRoll).toFixed(2);
            if (rank === 1) {
              const next = sorted[1] ?? c.averageRoll;
              const diffNext = (next - c.averageRoll).toFixed(2);
              return `Lowest average in the party at ${c.averageRoll.toFixed(2)} (${diffNext} below the next lowest, and ${diffTop} below the highest).`;
            }
            const ordinal = rank === 2 ? '2nd' : rank === 3 ? '3rd' : `${rank}th`;
            return `${ordinal} lowest average in the party at ${c.averageRoll.toFixed(2)} (${diffTop} below the highest).`;
          },
        },
        {
          id: 'the_workhorse',
          persona: {
            title: 'The Workhorse',
            emoji: '⚒️',
            description: 'Nobody cast more d20s than you—always in the thick of the action.',
          },
          score: c => c.totalRolls / maxRolls,
          reason: c => `Most rolls cast in the party with ${c.totalRolls} total d20 rolls across ${c.totalSessions} sessions.`,
        },
        {
          id: 'the_hot_hand',
          persona: {
            title: 'The Hot Hand',
            emoji: '🔥',
            description: 'When you caught fire, you strung together the longest hot streak at the table.',
          },
          score: c => c.longestHotStreak / maxHot,
          reason: c => `Longest hot streak in the party: ${c.longestHotStreak} consecutive rolls of 15 or higher.`,
        },
        {
          id: 'the_ice_walker',
          persona: {
            title: 'The Ice Walker',
            emoji: '❄️',
            description: 'You weathered the longest cold streak of the year without flinching.',
          },
          score: c => c.longestColdStreak / maxCold,
          reason: c => `Longest cold streak in the party: ${c.longestColdStreak} consecutive rolls of 5 or lower.`,
        },
        {
          id: 'the_rollercoaster',
          persona: {
            title: 'The Rollercoaster',
            emoji: '🎢',
            description: 'Wild highs and dramatic lows—never a dull moment when you roll.',
          },
          score: c => ((c.longestHotStreak / maxHot) + (c.longestColdStreak / maxCold)) / 2,
          reason: c => `Biggest swings in the party with a ${c.longestHotStreak}-roll hot streak and a ${c.longestColdStreak}-roll cold streak.`,
        },
        {
          id: 'the_precisionist',
          persona: {
            title: 'The Precisionist',
            emoji: '🎯',
            description: 'Your dice had a favorite number and kept finding it again and again.',
          },
          score: c => (c.signatureNumber?.pct ?? 0) / maxSigPct,
          reason: c => c.signatureNumber
            ? `Rolled ${c.signatureNumber.value} ${c.signatureNumber.count} times (${c.signatureNumber.pct.toFixed(1)}% of all rolls vs 5.0% expected).`
            : 'Most concentrated roll distribution in the party.',
        },
        {
          id: 'the_clutch_player',
          persona: {
            title: 'The Clutch Player',
            emoji: '💎',
            description: 'Delivered the highest-rolling peak session when it mattered most.',
          },
          score: c => ((c.bestSession?.average ?? c.averageRoll) - 10.5) / 9.5,
          reason: c => c.bestSession
            ? `Peaked in ${c.bestSession.name} with a ${c.bestSession.average.toFixed(2)} average across ${c.bestSession.rollCount} rolls.`
            : `Strongest session performance with a ${c.averageRoll.toFixed(2)} average.`,
        },
        {
          id: 'the_tactician',
          persona: {
            title: 'The Tactician',
            emoji: '🥷',
            description: 'You roll only when absolutely necessary.',
          },
          score: c => {
            const maxAvgPerSess = Math.max(...active.map(x => x.avgRollsPerSession), 1);
            return 1 - (c.avgRollsPerSession / maxAvgPerSess);
          },
          reason: c => {
            const sorted = [...active].map(x => x.avgRollsPerSession).sort((a, b) => a - b);
            const rank = sorted.indexOf(c.avgRollsPerSession) + 1;
            const prefix = rank === 1 ? 'Fewest' : `${rank === 2 ? '2nd' : rank === 3 ? '3rd' : `${rank}th`} fewest`;
            return `${prefix} rolls per session in the party: ${c.avgRollsPerSession.toFixed(1)} rolls/session across ${c.totalSessions} sessions.`;
          },
        },
        {
          id: 'the_steady_hand',
          persona: {
            title: 'The Steady Hand',
            emoji: '⚖️',
            description: 'Balanced, reliable, and closest to true mathematical equilibrium.',
          },
          score: c => 1 - Math.min(Math.abs(c.averageRoll - 10.5) / 5, 1),
          reason: c => `Closest average to the 10.50 mathematical expectation at ${c.averageRoll.toFixed(2)} (${c.luckPct >= 0 ? '+' : ''}${c.luckPct.toFixed(1)}% luck).`,
        },
      ];

    // Build all (character, archetype, score) candidates and greedily assign best unique fit
    const candidates: { charId: number; archId: string; persona: WrappedPersona; score: number }[] = [];
    for (const c of active) {
      for (const a of archetypes) {
        candidates.push({
          charId: c.characterId,
          archId: a.id,
          persona: { ...a.persona, reason: a.reason(c) },
          score: a.score(c),
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    const usedChars = new Set<number>();
    const usedArchs = new Set<string>();

    for (const cand of candidates) {
      if (usedChars.has(cand.charId) || usedArchs.has(cand.archId)) continue;
      usedChars.add(cand.charId);
      usedArchs.add(cand.archId);
      result.set(cand.charId, cand.persona);
    }

    // Fallback if a campaign has more characters than archetypes
    for (const c of active) {
      if (!result.has(c.characterId)) {
        result.set(c.characterId, {
          title: 'The Adventurer',
          emoji: '🗺️',
          description: 'Always ready for whatever the campaign throws your way.',
        });
      }
    }

    return result;
  }

  public async compressWrapped(data: CharacterWrappedData): Promise<string> {
    const json = JSON.stringify(data);
    try {
      const stream = new Blob([json]).stream();
      const compressedStream = stream.pipeThrough(new CompressionStream('gzip'));
      const response = new Response(compressedStream);
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } catch {
      return btoa(unescape(encodeURIComponent(json)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    }
  }

  public async decompressWrapped(encoded: string): Promise<CharacterWrappedData | null> {
    try {
      let base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
      while (base64.length % 4) base64 += '=';
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      try {
        const stream = new Blob([bytes]).stream();
        const decompressedStream = stream.pipeThrough(new DecompressionStream('gzip'));
        const response = new Response(decompressedStream);
        const text = await response.text();
        return JSON.parse(text) as CharacterWrappedData;
      } catch {
        const text = decodeURIComponent(escape(binary));
        return JSON.parse(text) as CharacterWrappedData;
      }
    } catch {
      return null;
    }
  }

  private determinePersona(
    totalRolls: number,
    averageRoll: number,
    critRatePct: number,
    fumbleRatePct: number,
    hotStreak: number,
    coldStreak: number
  ): WrappedPersona {
    if (totalRolls === 0) {
      return {
        title: 'The Silent Watcher',
        emoji: '🤫',
        description: 'Not a single d20 was cast this year. Waiting in the shadows for the next adventure.',
      };
    }
    if (critRatePct >= 9) {
      return {
        title: 'The Crit Magnet',
        emoji: '⚡',
        description: 'Natural 20s practically gravitate toward your dice tray.',
      };
    }
    if (fumbleRatePct >= 9) {
      return {
        title: 'Agent of Chaos',
        emoji: '💀',
        description: 'You turned critical failures into an art form—and unforgettable stories.',
      };
    }
    if (averageRoll >= 11.8) {
      return {
        title: 'The Blessed',
        emoji: '👑',
        description: 'The dice gods smiled upon you all year long.',
      };
    }
    if (averageRoll <= 9.2) {
      return {
        title: 'The Cursed',
        emoji: '🌧️',
        description: 'Gravity pulled your d20s down, yet you kept rolling anyway.',
      };
    }
    if (hotStreak >= 5 && coldStreak >= 5) {
      return {
        title: 'The Rollercoaster',
        emoji: '🎢',
        description: 'Wild highs and dramatic lows—never a dull moment at the table.',
      };
    }
    return {
      title: 'The Steady Hand',
      emoji: '⚖️',
      description: 'Balanced, reliable, and always ready when the party needs a roll.',
    };
  }
}
