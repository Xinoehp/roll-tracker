import { Component, inject, signal, computed, effect } from '@angular/core';
import { DecimalPipe, PercentPipe } from '@angular/common';
import { SessionStateService } from '../../../tracker/services/session-state.service';
import { StatsService, RollStats, ComparisonMode, SessionComparisonResult } from '../../services/stats.service';
import { SettingsService } from '../../../settings/services/settings.service';
import { DatabaseService, Player, Roll, Session } from '../../../../core/db/database.service';
import { RollDistributionChartComponent } from '../roll-distribution-chart/roll-distribution-chart.component';
import { CampaignTrendChartComponent } from '../campaign-trend-chart/campaign-trend-chart.component';
import { SessionFilterBarComponent, FilterModeOption } from '../session-filter-bar/session-filter-bar.component';

@Component({
  selector: 'app-analytics-dashboard',
  standalone: true,
  imports: [DecimalPipe, PercentPipe, RollDistributionChartComponent, CampaignTrendChartComponent, SessionFilterBarComponent],
  templateUrl: './analytics-dashboard.html',
  styleUrl: './analytics-dashboard.css',
})
export class AnalyticsDashboardComponent {
  public readonly state = inject(SessionStateService);
  public readonly stats = inject(StatsService);
  public readonly settings = inject(SettingsService);
  private readonly db = inject(DatabaseService);

  public readonly scopeModeOptions: FilterModeOption[] = [
    { value: 'specific', label: 'Specific Session' },
    { value: 'range', label: 'Session Range' },
    { value: 'campaign', label: 'All Sessions' },
    { value: 'global', label: 'All Campaigns' },
  ];

  public readonly comparisonModeOptions: FilterModeOption[] = [
    { value: 'earlier', label: 'All Earlier Sessions' },
    { value: 'specific', label: 'Specific Session' },
    { value: 'range', label: 'Session Range' },
  ];

  // 'campaign' (All Sessions), 'specific' (Specific Session), 'range' (Session Range), or 'global' (All Campaigns)
  public readonly statsScope = signal<'campaign' | 'specific' | 'range' | 'global'>('specific');
  public readonly scopeSpecificSessionId = signal<number | undefined>(undefined);
  public readonly scopeRangeStartSessionId = signal<number | undefined>(undefined);
  public readonly scopeRangeEndSessionId = signal<number | undefined>(undefined);

  // Distribution chart player filter (undefined = overall)
  public readonly selectedCharacterForDistribution = signal<number | undefined>(undefined);

  // Active tab in Analytics view ('overview' | 'distribution' | 'trends')
  public readonly analyticsTab = signal<'overview' | 'distribution' | 'trends'>('overview');

  // Stats cache (reused for campaign & global scopes)
  public readonly playerCampaignStats = signal<Record<number, RollStats>>({});
  public readonly campaignOverviewStats = signal<RollStats | null>(null);
  public readonly isLoadingCampaignStats = signal<boolean>(false);

  // Rolls cache for distribution chart across scopes
  public readonly campaignRolls = signal<Roll[]>([]);
  public readonly globalRolls = signal<Roll[]>([]);
  public readonly globalPlayerCharMap = signal<Record<number, number[]>>({});

  // Global scope player listing
  public readonly globalPlayers = signal<Player[]>([]);

  // Sort State signals (Default sort by average descending)
  public readonly sortField = signal<string>('average');
  public readonly sortAscending = signal<boolean>(false);

  // Session Comparison signals
  public readonly comparisonMode = signal<ComparisonMode>('earlier');
  public readonly specificSessionId = signal<number | undefined>(undefined);
  public readonly rangeStartSessionId = signal<number | undefined>(undefined);
  public readonly rangeEndSessionId = signal<number | undefined>(undefined);
  public readonly availableSessions = signal<Session[]>([]);
  public readonly overviewComparison = signal<SessionComparisonResult | null>(null);
  public readonly entityComparisonMap = signal<Record<number, SessionComparisonResult>>({});

  public constructor() {
    effect(async () => {
      // React to changes in rolls, campaign, or scope
      this.state.rolls();
      const campaign = this.state.activeCampaign();
      const scope = this.statsScope();
      const activeSessionId = this.state.activeSession()?.id;
      if (scope === 'specific' && this.scopeSpecificSessionId() === undefined && activeSessionId !== undefined) {
        this.scopeSpecificSessionId.set(activeSessionId);
      }
      this.scopeSpecificSessionId();
      this.scopeRangeStartSessionId();
      this.scopeRangeEndSessionId();

      if (scope === 'global') {
        await this.loadGlobalStats();
      } else if (campaign) {
        await this.loadCampaignStats();
      }
    });

    effect(async () => {
      const scope = this.statsScope();
      const mode = this.comparisonMode();
      const specificId = this.specificSessionId();
      const startId = this.rangeStartSessionId();
      const endId = this.rangeEndSessionId();
      const minRolls = this.settings.minimumRollThreshold();
      const curOverview = this.currentStats();
      const activeSessionId = this.state.activeSession()?.id;
      const cmpScope: 'campaign' | 'global' = scope === 'global' ? 'global' : 'campaign';

      // Always keep available sessions up to date for the current scope
      const sessions = await this.stats.getAvailableSessionsForScope(cmpScope);
      this.availableSessions.set(sessions);

      if (!curOverview) {
        this.overviewComparison.set(null);
        this.entityComparisonMap.set({});
        return;
      }

      const entityStats: Record<number, RollStats> = { ...this.playerCampaignStats() };

      const result = await this.stats.getComparisonForScope(
        cmpScope,
        {
          mode,
          specificSessionId: specificId,
          rangeStartSessionId: startId,
          rangeEndSessionId: endId,
        },
        minRolls,
        curOverview,
        entityStats,
        activeSessionId,
        this.globalPlayerCharMap()
      );
      this.overviewComparison.set(result.overview);
      this.entityComparisonMap.set(result.byEntityId);
    });
  }

  public async setScope(scope: 'campaign' | 'specific' | 'range' | 'global') {
    this.statsScope.set(scope);
    this.selectedCharacterForDistribution.set(undefined);
    if (scope === 'global') {
      await this.loadGlobalStats();
    } else {
      await this.loadCampaignStats();
    }
  }

  private async loadCampaignStats() {
    const campaign = this.state.activeCampaign();
    if (!campaign || !campaign.id) {
      this.campaignRolls.set([]);
      return;
    }

    this.isLoadingCampaignStats.set(true);
    try {
      const scope = this.statsScope();
      const orderedSessions = await this.stats.getAvailableSessionsForScope('campaign');
      let targetSessionIds: number[];

      if (scope === 'specific') {
        const sid = this.scopeSpecificSessionId() ?? this.state.activeSession()?.id;
        targetSessionIds = sid !== undefined
          ? this.stats.resolveComparisonSessionIds(orderedSessions, { mode: 'specific', specificSessionId: sid })
          : [];
      } else if (scope === 'range') {
        targetSessionIds = this.stats.resolveComparisonSessionIds(orderedSessions, {
          mode: 'range',
          rangeStartSessionId: this.scopeRangeStartSessionId(),
          rangeEndSessionId: this.scopeRangeEndSessionId(),
        });
      } else {
        targetSessionIds = orderedSessions.map((s: Session) => s.id).filter((id?: number): id is number => id !== undefined);
      }

      const rollsList = targetSessionIds.length > 0
        ? await this.db.rolls.where('sessionId').anyOf(targetSessionIds).toArray()
        : [];

      this.campaignRolls.set(rollsList);
      this.campaignOverviewStats.set(this.stats.calculateStatsForRolls(rollsList));

      const playerStatsRecord: Record<number, RollStats> = {};
      for (const char of this.state.activeCharacters()) {
        if (char.id !== undefined) {
          const charRolls = rollsList.filter(r => r.characterId === char.id);
          playerStatsRecord[char.id] = this.stats.calculateStatsForRolls(charRolls);
        }
      }
      this.playerCampaignStats.set(playerStatsRecord);
    } catch (e) {
      console.error('Error loading campaign stats:', e);
    } finally {
      this.isLoadingCampaignStats.set(false);
    }
  }

  private async loadGlobalStats() {
    this.isLoadingCampaignStats.set(true);
    try {
      // 1. Load Global Overview (all rolls)
      const overview = await this.stats.getGlobalOverviewStats();
      this.campaignOverviewStats.set(overview);

      // 2. Load players and their global combined stats & character ID mapping
      const players = await this.db.players.toArray();
      this.globalPlayers.set(players);

      const allCharacters = await this.db.characters.toArray();
      const playerCharMapRecord: Record<number, number[]> = {};
      const playerStatsRecord: Record<number, RollStats> = {};

      for (const p of players) {
        if (p.id !== undefined) {
          playerStatsRecord[p.id] = await this.stats.getPlayerGlobalStats(p.id);
          const charIds = allCharacters.filter(c => c.playerId === p.id && c.id !== undefined).map(c => c.id!);
          playerCharMapRecord[p.id] = charIds;
        }
      }
      this.playerCampaignStats.set(playerStatsRecord);
      this.globalPlayerCharMap.set(playerCharMapRecord);

      // 3. Load all global rolls for distribution chart
      const rollsList = await this.db.rolls.toArray();
      this.globalRolls.set(rollsList);
    } catch (e) {
      console.error('Error loading global stats:', e);
    } finally {
      this.isLoadingCampaignStats.set(false);
    }
  }

  // Reactive Stats getter based on scope
  public readonly currentStats = computed<RollStats | null>(() => {
    return this.campaignOverviewStats();
  });

  // Computed rolls array for distribution chart respecting scope & player selection
  public readonly distributionRolls = computed<number[]>(() => {
    const scope = this.statsScope();
    const selectedId = this.selectedCharacterForDistribution();

    let targetRolls: Roll[];

    if (scope !== 'global') {
      targetRolls = this.campaignRolls();
      if (selectedId !== undefined) {
        targetRolls = targetRolls.filter(r => r.characterId === selectedId);
      }
    } else {
      targetRolls = this.globalRolls();
      if (selectedId !== undefined) {
        const charIdsForPlayer = new Set(this.globalPlayerCharMap()[selectedId] || []);
        targetRolls = targetRolls.filter(r => charIdsForPlayer.has(r.characterId));
      }
    }

    return targetRolls.map(r => r.value);
  });

  public readonly distributionLabel = computed<string>(() => {
    const scope = this.statsScope();
    const selectedId = this.selectedCharacterForDistribution();

    if (selectedId === undefined) {
      if (scope === 'specific') return 'Specific Session (Group Overall)';
      if (scope === 'range') return 'Session Range (Group Overall)';
      if (scope === 'campaign') return 'All Sessions (Group Overall)';
      return 'All Campaigns (Global Overall)';
    }

    if (scope === 'global') {
      const player = this.globalPlayers().find(p => p.id === selectedId);
      return player ? player.name : 'Selected Player';
    } else {
      const char = this.state.activeCharacters().find(c => c.id === selectedId);
      if (!char) return 'Selected Character';
      return char.isDM ? 'Our Dungeon Master' : (char.name || char.playerName || 'Selected Character');
    }
  });

  // Reactive computed list for standings with sorting applied
  public readonly standingsList = computed(() => {
    const scope = this.statsScope();
    let list: { player: { id: number; name: string; characterName?: string; color: string; isDM: boolean; isActive: boolean }; stats: RollStats }[];

    if (scope !== 'global') {
      const campStats = this.playerCampaignStats();
      list = this.state.activeCharacters().map(c => ({
        player: {
          id: c.id!,
          name: c.playerName || 'Unknown',
          characterName: c.name !== c.playerName ? c.name : undefined,
          color: c.color,
          isDM: !!c.isDM,
          isActive: c.isActive,
        },
        stats: campStats[c.id!] || this.stats.calculateStatsForRolls([]),
      }));
    } else {
      // Global Scope (aggregated players across all campaigns)
      const playersList = this.globalPlayers();
      const campStats = this.playerCampaignStats();

      // Look up colors/DM tags from characters list
      const chars = this.state.activeCharacters();

      list = playersList.map(p => {
        const repChar = chars.find(c => c.playerId === p.id);
        const color = repChar?.color || '#3b82f6';
        const isDM = p.name.toUpperCase() === 'DM' || !!repChar?.isDM;

        return {
          player: {
            id: p.id!,
            name: p.name,
            characterName: undefined, // no single character name globally
            color,
            isDM,
            isActive: true,
          },
          stats: campStats[p.id!] || this.stats.calculateStatsForRolls([]),
        };
      });
    }

    const field = this.sortField();
    const asc = this.sortAscending();
    const multiplier = asc ? 1 : -1;

    return [...list].sort((a, b) => {
      let valA: string | number;
      let valB: string | number;

      switch (field) {
        case 'player':
          valA = a.player.name.toLowerCase();
          valB = b.player.name.toLowerCase();
          break;
        case 'rolls':
          valA = a.stats.totalRolls;
          valB = b.stats.totalRolls;
          break;
        case 'sum':
          valA = a.stats.sum;
          valB = b.stats.sum;
          break;
        case 'average':
          valA = a.stats.average;
          valB = b.stats.average;
          break;
        case 'lucky':
          valA = a.stats.luckPercentage;
          valB = b.stats.luckPercentage;
          break;
        case 'luckFactor':
          valA = a.stats.luckAmount;
          valB = b.stats.luckAmount;
          break;
        case 'nat1':
          valA = a.stats.nat1Count;
          valB = b.stats.nat1Count;
          break;
        case 'nat1_20':
          valA = a.stats.avgNat1sPer20;
          valB = b.stats.avgNat1sPer20;
          break;
        case 'nat20':
          valA = a.stats.nat20Count;
          valB = b.stats.nat20Count;
          break;
        case 'nat20_20':
          valA = a.stats.avgNat20sPer20;
          valB = b.stats.avgNat20sPer20;
          break;
        default:
          valA = a.stats.average;
          valB = b.stats.average;
      }

      if (valA < valB) return -1 * multiplier;
      if (valA > valB) return 1 * multiplier;
      return 0;
    });
  });

  // Returns list to render in HTML
  public getStandingsList() {
    return this.standingsList();
  }

  // Toggle column sorting
  public toggleSort(field: string) {
    if (this.sortField() === field) {
      this.sortAscending.set(!this.sortAscending());
    } else {
      this.sortField.set(field);
      this.sortAscending.set(false); // Default descending for new fields
    }
  }

  // Reactive computed extremes (min/max) for column highlighting
  public readonly columnExtremes = computed(() => {
    const list = this.standingsList();
    // Only calculate extremes for players who actually have rolls logged (ignores 0 rolls skewing averages)
    const activePlayers = list.filter(item => item.stats.totalRolls > 0);
    if (activePlayers.length < 2) return null; // Need at least 2 players with data to highlight extremes

    const getExtremes = (arr: number[]) => {
      const allSame = arr.every(v => v === arr[0]);
      if (allSame) return { min: null, max: null };
      return {
        min: Math.min(...arr),
        max: Math.max(...arr),
      };
    };

    return {
      rolls: getExtremes(activePlayers.map(item => item.stats.totalRolls)),
      sum: getExtremes(activePlayers.map(item => item.stats.sum)),
      average: getExtremes(activePlayers.map(item => item.stats.average)),
      lucky: getExtremes(activePlayers.map(item => item.stats.luckPercentage)),
      luckFactor: getExtremes(activePlayers.map(item => item.stats.luckAmount)),
      nat1: getExtremes(activePlayers.map(item => item.stats.nat1Count)),
      nat1_20: getExtremes(activePlayers.map(item => item.stats.avgNat1sPer20)),
      nat20: getExtremes(activePlayers.map(item => item.stats.nat20Count)),
      nat20_20: getExtremes(activePlayers.map(item => item.stats.avgNat20sPer20)),
    };
  });

  // Calculate if cell should be highlighted as extreme best (green) or worst (red)
  public getCellClass(playerId: number, metric: string, value: number): string {
    const extremes = this.columnExtremes();
    if (!extremes) return '';

    const ext = (extremes as Record<string, { min: number | null; max: number | null }>)[metric];
    if (!ext || ext.min === null || ext.max === null) return '';

    // Ignore players with 0 rolls
    const pStats = this.standingsList().find(item => item.player.id === playerId);
    if (!pStats || pStats.stats.totalRolls === 0) return '';

    if (metric === 'nat1' || metric === 'nat1_20') {
      // Lower is best (lucky), higher is worst (unlucky)
      if (value === ext.min) return 'extreme-best';
      if (value === ext.max) return 'extreme-worst';
    } else {
      // Higher is best, lower is worst
      if (value === ext.max) return 'extreme-best';
      if (value === ext.min) return 'extreme-worst';
    }

    return '';
  }
}
