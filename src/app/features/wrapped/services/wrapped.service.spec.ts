import { TestBed } from '@angular/core/testing';
import { WrappedService } from './wrapped.service';
import { Character, Roll, Session } from '../../../core/db/database.service';

describe('WrappedService', () => {
  let service: WrappedService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(WrappedService);
  });

  it('should compute yearly character wrapped stats, streaks, signature number, and persona', () => {
    const character: Character = {
      id: 1,
      playerId: 1,
      campaignId: 1,
      name: 'Lyra',
      color: '#3b82f6',
      isActive: true,
      createdAt: new Date('2026-01-01'),
    };

    const sessionMap = new Map<number, Session>([
      [10, { id: 10, campaignId: 1, name: 'Session 1', date: '2026-03-10', createdAt: new Date() }],
      [11, { id: 11, campaignId: 1, name: 'Session 2', date: '2026-03-20', createdAt: new Date() }],
      [12, { id: 12, campaignId: 1, name: 'Session 3', date: '2026-10-05', createdAt: new Date() }],
    ]);

    const rolls: Roll[] = [
      { id: 1, sessionId: 10, characterId: 1, value: 20, createdAt: new Date() },
      { id: 2, sessionId: 10, characterId: 1, value: 18, createdAt: new Date() },
      { id: 3, sessionId: 10, characterId: 1, value: 16, createdAt: new Date() },
      { id: 4, sessionId: 11, characterId: 1, value: 1, createdAt: new Date() },
      { id: 5, sessionId: 11, characterId: 1, value: 4, createdAt: new Date() },
      { id: 6, sessionId: 11, characterId: 1, value: 14, createdAt: new Date() },
      { id: 7, sessionId: 12, characterId: 1, value: 14, createdAt: new Date() },
      { id: 8, sessionId: 12, characterId: 1, value: 14, createdAt: new Date() },
      { id: 9, sessionId: 12, characterId: 1, value: 12, createdAt: new Date() },
      { id: 10, sessionId: 12, characterId: 1, value: 20, createdAt: new Date() },
    ];

    const result = service.computeWrappedData(
      character,
      'Alice',
      'Curse of Strahd',
      2026,
      rolls,
      sessionMap
    );

    expect(result.totalRolls).toBe(10);
    expect(result.totalSessions).toBe(3);
    expect(result.nat20Count).toBe(2);
    expect(result.nat1Count).toBe(1);
    expect(result.longestHotStreak).toBe(3); // 20, 18, 16
    expect(result.longestColdStreak).toBe(2); // 1, 4
    expect(result.signatureNumber?.value).toBe(14);
    expect(result.signatureNumber?.count).toBe(3);
    expect(result.mostActiveMonth?.monthName).toBe('March');
    expect(result.mostActiveMonth?.rollCount).toBe(6);
    expect(result.bestSession?.name).toBe('Session 1');
    expect(result.worstSession?.name).toBe('Session 2');
    expect(result.persona.title).toBe('The Crit Magnet');
    expect(result.highlights.length).toBeGreaterThan(0);
  });

  it('should handle zero rolls gracefully', () => {
    const character: Character = {
      id: 2,
      playerId: 1,
      campaignId: 1,
      name: 'Silent Bob',
      color: '#10b981',
      isActive: true,
      createdAt: new Date('2026-01-01'),
    };

    const result = service.computeWrappedData(
      character,
      'Bob',
      'Curse of Strahd',
      2026,
      [],
      new Map()
    );

    expect(result.totalRolls).toBe(0);
    expect(result.totalSessions).toBe(0);
    expect(result.signatureNumber).toBeNull();
    expect(result.bestSession).toBeNull();
    expect(result.persona.title).toBe('The Silent Watcher');
  });

  it('should assign unique best-fit archetypes across characters in a campaign', () => {
    const makeChar = (id: number, name: string, rolls: number[]) => {
      const char: Character = {
        id,
        playerId: id,
        campaignId: 1,
        name,
        color: '#3b82f6',
        isActive: true,
        createdAt: new Date('2026-01-01'),
      };
      const sessionMap = new Map<number, Session>([
        [1, { id: 1, campaignId: 1, name: 'S1', date: '2026-05-01', createdAt: new Date() }],
      ]);
      const rollObjs: Roll[] = rolls.map((value, idx) => ({
        id: idx + 1,
        sessionId: 1,
        characterId: id,
        value,
        createdAt: new Date(),
      }));
      return service.computeWrappedData(char, name, 'Test Campaign', 2026, rollObjs, sessionMap);
    };

    const party = [
      makeChar(1, 'CritHero', [20, 20, 20, 12, 11]),
      makeChar(2, 'FumbleKing', [1, 1, 1, 10, 11]),
      makeChar(3, 'Steady', [10, 11, 10, 11, 10]),
      makeChar(4, 'Workhorse', [12, 13, 14, 9, 8, 12, 13, 14, 9, 8, 11, 10]),
    ];

    const assigned = service.assignUniquePersonas(party);
    const titles = Array.from(assigned.values()).map(p => p.title);

    expect(assigned.size).toBe(4);
    expect(new Set(titles).size).toBe(4);
    expect(assigned.get(1)?.title).toBe('The Crit Magnet');
    expect(assigned.get(2)?.title).toBe('Agent of Chaos');
    expect(assigned.get(4)?.title).toBe('The Workhorse');
  });
});
