import { TestBed } from '@angular/core/testing';
import { StatsService } from './stats.service';
import { SettingsService } from '../../settings/services/settings.service';
import { Session } from '../../../core/db/database.service';

describe('StatsService Session Comparison & Low-Roll Safety', () => {
  let statsService: StatsService;
  let settingsService: SettingsService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    statsService = TestBed.inject(StatsService);
    settingsService = TestBed.inject(SettingsService);
  });

  it('should default minimumRollThreshold to 5 and persist updates', () => {
    expect(settingsService.minimumRollThreshold()).toBe(5);
    settingsService.setMinimumRollThreshold(10);
    expect(settingsService.minimumRollThreshold()).toBe(10);
    expect(localStorage.getItem('minimum_roll_threshold')).toBe('10');
  });

  it('should resolve earlier, specific, and range session IDs', () => {
    const now = new Date();
    const sessions: Session[] = [
      { id: 1, campaignId: 1, name: 'S1', date: '2026-01-01', createdAt: now },
      { id: 2, campaignId: 1, name: 'S2', date: '2026-01-08', createdAt: now },
      { id: 3, campaignId: 1, name: 'S3', date: '2026-01-15', createdAt: now },
      { id: 4, campaignId: 1, name: 'S4', date: '2026-01-22', createdAt: now },
    ];

    expect(statsService.resolveComparisonSessionIds(sessions, { mode: 'earlier' }, 3)).toEqual([1, 2]);
    expect(statsService.resolveComparisonSessionIds(sessions, { mode: 'specific', specificSessionId: 2 }, 4)).toEqual([2]);
    expect(
      statsService.resolveComparisonSessionIds(
        sessions,
        { mode: 'range', rangeStartSessionId: 2, rangeEndSessionId: 4 },
        4
      )
    ).toEqual([2, 3, 4]);
  });

  it('should mark comparison unreliable when either side has fewer than minRolls', () => {
    const now = new Date();
    const lowRolls = statsService.calculateStatsForRolls([
      { sessionId: 1, characterId: 1, value: 20, createdAt: now },
      { sessionId: 1, characterId: 1, value: 19, createdAt: now },
    ]);
    const enoughRolls = statsService.calculateStatsForRolls([
      { sessionId: 2, characterId: 1, value: 10, createdAt: now },
      { sessionId: 2, characterId: 1, value: 11, createdAt: now },
      { sessionId: 2, characterId: 1, value: 12, createdAt: now },
      { sessionId: 2, characterId: 1, value: 9, createdAt: now },
      { sessionId: 2, characterId: 1, value: 8, createdAt: now },
    ]);

    const unreliable = statsService.compareStats(lowRolls, enoughRolls, 5, 1);
    expect(unreliable.isReliable).toBe(false);
    expect(unreliable.averageDelta).toBeNull();

    const reliable = statsService.compareStats(enoughRolls, enoughRolls, 5, 1);
    expect(reliable.isReliable).toBe(true);
    expect(reliable.averageDelta).toBe(0);
  });
});
