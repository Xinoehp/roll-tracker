import { Injectable, inject, computed } from '@angular/core';
import { SessionStateService } from '../../tracker/services/session-state.service';
import { DatabaseService, Roll, Session, Character } from '../../../core/db/database.service';
import { RecapPlayerData } from '../../recap/components/session-recap-view/session-recap-view';

export interface RollStats {
  totalRolls: number;
  sum: number;
  average: number;
  nat1Count: number;
  nat20Count: number;
  avgNat1sPer20: number;
  avgNat20sPer20: number;
  luckPercentage: number;  // rolls > 10
  luckAmount: number;      // average of (2*roll - 21)/19
}

export type ComparisonMode = 'earlier' | 'specific' | 'range';

export interface ComparisonSelection {
  mode: ComparisonMode;
  specificSessionId?: number;
  rangeStartSessionId?: number;
  rangeEndSessionId?: number;
}

export interface SessionComparisonResult {
  baselineStats: RollStats;
  averageDelta: number | null;
  luckPctDelta: number | null;
  isReliable: boolean;
  sessionCount: number;
}

@Injectable({
  providedIn: 'root',
})
export class StatsService {
  private readonly state = inject(SessionStateService);
  private readonly db = inject(DatabaseService);

  // Computed stats for the current session (all players combined)
  public readonly sessionStats = computed<RollStats>(() => {
    return this.calculateStatsForRolls(this.state.rolls());
  });

  // Computed stats per character in the current session
  public readonly playerSessionStatsMap = computed<Map<number, RollStats>>(() => {
    const map = new Map<number, RollStats>();
    const allRolls = this.state.rolls();
    const charactersList = this.state.activeCharacters();

    for (const char of charactersList) {
      if (char.id !== undefined) {
        const charRolls = allRolls.filter(r => r.characterId === char.id);
        map.set(char.id, this.calculateStatsForRolls(charRolls));
      }
    }
    return map;
  });

  // Helper function to calculate stats for any array of rolls
  public calculateStatsForRolls(rollsList: Roll[]): RollStats {
    const totalRolls = rollsList.length;
    if (totalRolls === 0) {
      return {
        totalRolls: 0,
        sum: 0,
        average: 0,
        nat1Count: 0,
        nat20Count: 0,
        avgNat1sPer20: 0,
        avgNat20sPer20: 0,
        luckPercentage: 0,
        luckAmount: 0,
      };
    }

    let sum = 0;
    let nat1Count = 0;
    let nat20Count = 0;
    let luckyCount = 0; // rolls > 10
    let luckAmountSum = 0;

    for (const roll of rollsList) {
      const val = roll.value;
      sum += val;

      if (val === 1) nat1Count++;
      if (val === 20) nat20Count++;
      if (val > 10.5) luckyCount++; // Excel checks > 10.5, i.e., 11 or higher

      // Luck Amount formula: (2 * val - 21) / 19
      luckAmountSum += (2 * val - 21) / 19;
    }

    return {
      totalRolls,
      sum,
      average: sum / totalRolls,
      nat1Count,
      nat20Count,
      avgNat1sPer20: (nat1Count / totalRolls) * 20,
      avgNat20sPer20: (nat20Count / totalRolls) * 20,
      luckPercentage: luckyCount / totalRolls,
      luckAmount: luckAmountSum / totalRolls,
    };
  }

  // Get cumulative stats across the entire active campaign
  public async getCampaignStats(): Promise<RollStats> {
    const campaign = this.state.activeCampaign();
    if (!campaign || !campaign.id) {
      return this.calculateStatsForRolls([]);
    }

    const sessions = await this.db.sessions.where('campaignId').equals(campaign.id).toArray();
    const sessionIds = sessions.map((s: Session) => s.id).filter((id?: number): id is number => id !== undefined);

    if (sessionIds.length === 0) {
      return this.calculateStatsForRolls([]);
    }

    const rollsList = await this.db.rolls.where('sessionId').anyOf(sessionIds).toArray();
    return this.calculateStatsForRolls(rollsList);
  }

  // Get cumulative stats per character across the entire active campaign
  public async getCharacterCampaignStats(characterId: number): Promise<RollStats> {
    const campaign = this.state.activeCampaign();
    if (!campaign || !campaign.id) {
      return this.calculateStatsForRolls([]);
    }

    const sessions = await this.db.sessions.where('campaignId').equals(campaign.id).toArray();
    const sessionIds = sessions.map((s: Session) => s.id).filter((id?: number): id is number => id !== undefined);

    if (sessionIds.length === 0) {
      return this.calculateStatsForRolls([]);
    }

    const characterCampaignRolls = await this.db.rolls
      .where('characterId')
      .equals(characterId)
      .filter((roll: Roll) => sessionIds.includes(roll.sessionId))
      .toArray();

    return this.calculateStatsForRolls(characterCampaignRolls);
  }

  // Get cumulative stats globally for a player across all campaigns
  public async getPlayerGlobalStats(playerId: number): Promise<RollStats> {
    const chars = await this.db.characters.where('playerId').equals(playerId).toArray();
    const charIds = chars.map((c: Character) => c.id).filter((id?: number): id is number => id !== undefined);

    if (charIds.length === 0) {
      return this.calculateStatsForRolls([]);
    }

    const rollsList = await this.db.rolls.where('characterId').anyOf(charIds).toArray();
    return this.calculateStatsForRolls(rollsList);
  }

  // Get cumulative stats globally for all campaigns combined
  public async getGlobalOverviewStats(): Promise<RollStats> {
    const rollsList = await this.db.rolls.toArray();
    return this.calculateStatsForRolls(rollsList);
  }

  // Get sessions available for comparison in the given scope, sorted chronologically
  public async getAvailableSessionsForScope(scope: 'session' | 'campaign' | 'global'): Promise<Session[]> {
    let sessions: Session[];
    if (scope === 'global') {
      sessions = await this.db.sessions.toArray();
    } else {
      const campaign = this.state.activeCampaign();
      if (!campaign || !campaign.id) return [];
      sessions = await this.db.sessions.where('campaignId').equals(campaign.id).toArray();
    }
    return sessions.sort((a, b) => {
      const dateDiff = (a.date || '').localeCompare(b.date || '');
      if (dateDiff !== 0) return dateDiff;
      return (a.id ?? 0) - (b.id ?? 0);
    });
  }

  // Resolve which session IDs belong to the comparison baseline
  public resolveComparisonSessionIds(
    orderedSessions: Session[],
    selection: ComparisonSelection,
    currentSessionId?: number
  ): number[] {
    const validSessions = orderedSessions.filter((s): s is Session & { id: number } => s.id !== undefined);
    if (validSessions.length === 0) return [];

    if (selection.mode === 'earlier') {
      if (currentSessionId !== undefined) {
        const idx = validSessions.findIndex(s => s.id === currentSessionId);
        if (idx > 0) {
          return validSessions.slice(0, idx).map(s => s.id);
        }
        return validSessions.filter(s => s.id !== currentSessionId).map(s => s.id);
      }
      return validSessions.map(s => s.id);
    }

    if (selection.mode === 'specific') {
      if (selection.specificSessionId === undefined) return [];
      return validSessions.some(s => s.id === selection.specificSessionId)
        ? [selection.specificSessionId]
        : [];
    }

    // 'range'
    const startId = selection.rangeStartSessionId;
    const endId = selection.rangeEndSessionId;
    if (startId === undefined || endId === undefined) return [];
    const startIdx = validSessions.findIndex(s => s.id === startId);
    const endIdx = validSessions.findIndex(s => s.id === endId);
    if (startIdx === -1 || endIdx === -1) return [];
    const lo = Math.min(startIdx, endIdx);
    const hi = Math.max(startIdx, endIdx);
    return validSessions.slice(lo, hi + 1).map(s => s.id);
  }

  // Compare two RollStats objects with low-roll safety
  public compareStats(
    current: RollStats,
    baseline: RollStats,
    minRolls: number,
    sessionCount: number
  ): SessionComparisonResult {
    const isReliable = current.totalRolls >= minRolls && baseline.totalRolls >= minRolls;
    return {
      baselineStats: baseline,
      averageDelta: isReliable ? current.average - baseline.average : null,
      luckPctDelta: isReliable ? current.luckPercentage - baseline.luckPercentage : null,
      isReliable,
      sessionCount,
    };
  }

  // Compute comparison results for overview and each entity (characterId or playerId)
  public async getComparisonForScope(
    scope: 'session' | 'campaign' | 'global',
    selection: ComparisonSelection,
    minRolls: number,
    currentOverview: RollStats,
    currentEntityStats: Record<number, RollStats>,
    currentSessionId?: number,
    globalPlayerCharMap?: Record<number, number[]>
  ): Promise<{
    overview: SessionComparisonResult;
    byEntityId: Record<number, SessionComparisonResult>;
  }> {
    const sessions = await this.getAvailableSessionsForScope(scope);
    const targetSessionIds = this.resolveComparisonSessionIds(sessions, selection, currentSessionId);

    const baselineRolls = targetSessionIds.length > 0
      ? await this.db.rolls.where('sessionId').anyOf(targetSessionIds).toArray()
      : [];

    const baselineOverview = this.calculateStatsForRolls(baselineRolls);
    const overview = this.compareStats(currentOverview, baselineOverview, minRolls, targetSessionIds.length);

    const byEntityId: Record<number, SessionComparisonResult> = {};
    for (const [idStr, curStats] of Object.entries(currentEntityStats)) {
      const entityId = Number(idStr);
      let entityRolls: Roll[];
      if (scope === 'global' && globalPlayerCharMap) {
        const charIds = globalPlayerCharMap[entityId] || [];
        entityRolls = baselineRolls.filter(r => charIds.includes(r.characterId));
      } else {
        entityRolls = baselineRolls.filter(r => r.characterId === entityId);
      }
      const baselineEntity = this.calculateStatsForRolls(entityRolls);
      byEntityId[entityId] = this.compareStats(curStats, baselineEntity, minRolls, targetSessionIds.length);
    }

    return { overview, byEntityId };
  }

  public async getPlayerRecapComparisons(
    players: RecapPlayerData[],
    characters: Character[],
    selection: ComparisonSelection,
    minRolls: number,
    currentSessionId?: number
  ): Promise<Record<string, SessionComparisonResult>> {
    if (players.length === 0) {
      return {};
    }

    const entityStats: Record<number, RollStats> = {};
    const keyByCharId: Record<number, string> = {};

    for (const p of players) {
      const matchedChar = characters.find(
        c => (p.characterName && c.name === p.characterName) || c.playerName === p.playerName
      );
      if (matchedChar?.id !== undefined) {
        const [totalRolls, sum, average, luckPercentage, luckAmount, nat1Count, nat20Count] = p.stats;
        entityStats[matchedChar.id] = {
          totalRolls,
          sum,
          average,
          nat1Count,
          nat20Count,
          avgNat1sPer20: totalRolls > 0 ? (nat1Count / totalRolls) * 20 : 0,
          avgNat20sPer20: totalRolls > 0 ? (nat20Count / totalRolls) * 20 : 0,
          luckPercentage,
          luckAmount,
        };
        keyByCharId[matchedChar.id] = p.playerName;
      }
    }

    const result = await this.getComparisonForScope(
      'session',
      selection,
      minRolls,
      this.calculateStatsForRolls([]),
      entityStats,
      currentSessionId
    );

    const byName: Record<string, SessionComparisonResult> = {};
    for (const [charIdStr, cmp] of Object.entries(result.byEntityId)) {
      const name = keyByCharId[Number(charIdStr)];
      if (name) {
        byName[name] = cmp;
      }
    }

    return byName;
  }
}
