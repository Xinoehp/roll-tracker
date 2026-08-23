import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { RollEntryNumpadComponent } from './roll-entry-numpad';
import { SessionStateService } from '../../services/session-state.service';
import { SettingsService } from '../../../settings/services/settings.service';
import { DatabaseService } from '../../../../core/db/database.service';

describe('RollEntryNumpadComponent Keyboard Shortcuts', () => {
  let component: RollEntryNumpadComponent;
  let state: SessionStateService;
  let settings: SettingsService;
  let loggedRolls: number[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    loggedRolls = [];

    TestBed.configureTestingModule({
      imports: [RollEntryNumpadComponent],
      providers: [
        DatabaseService,
        SessionStateService,
        SettingsService,
      ],
    });

    const fixture = TestBed.createComponent(RollEntryNumpadComponent);
    component = fixture.componentInstance;
    state = TestBed.inject(SessionStateService);
    settings = TestBed.inject(SettingsService);
    settings.keyboardShortcutsEnabled.set(true);

    // Spy on logRoll to track committed rolls
    vi.spyOn(state, 'logRoll').mockImplementation(async (val: number) => {
      loggedRolls.push(val);
    });
  });

  function pressKey(key: string, ctrlKey = false) {
    const event = new KeyboardEvent('keydown', { key, ctrlKey, cancelable: true });
    component.handleKeyDown(event);
  }

  it('should immediately commit single-digit rolls 3 through 9', () => {
    pressKey('3');
    expect(loggedRolls).toEqual([3]);

    pressKey('7');
    expect(loggedRolls).toEqual([3, 7]);

    pressKey('9');
    expect(loggedRolls).toEqual([3, 7, 9]);
  });

  it('should commit single-digit 1 and 2 after timeout if no second digit is pressed', () => {
    pressKey('1');
    expect(loggedRolls).toEqual([]);

    vi.advanceTimersByTime(400);
    expect(loggedRolls).toEqual([1]);

    pressKey('2');
    expect(loggedRolls).toEqual([1]);

    vi.advanceTimersByTime(400);
    expect(loggedRolls).toEqual([1, 2]);
  });

  it('should correctly commit two-digit rolls 10 through 20 (including 13 to 19)', () => {
    // Test 10
    pressKey('1');
    pressKey('0');
    expect(loggedRolls).toEqual([10]);

    // Test 11
    pressKey('1');
    pressKey('1');
    expect(loggedRolls).toEqual([10, 11]);

    // Test 12
    pressKey('1');
    pressKey('2');
    expect(loggedRolls).toEqual([10, 11, 12]);

    // Test 13
    pressKey('1');
    pressKey('3');
    expect(loggedRolls).toEqual([10, 11, 12, 13]);

    // Test 14
    pressKey('1');
    pressKey('4');
    expect(loggedRolls).toEqual([10, 11, 12, 13, 14]);

    // Test 15
    pressKey('1');
    pressKey('5');
    expect(loggedRolls).toEqual([10, 11, 12, 13, 14, 15]);

    // Test 16
    pressKey('1');
    pressKey('6');
    expect(loggedRolls).toEqual([10, 11, 12, 13, 14, 15, 16]);

    // Test 17
    pressKey('1');
    pressKey('7');
    expect(loggedRolls).toEqual([10, 11, 12, 13, 14, 15, 16, 17]);

    // Test 18
    pressKey('1');
    pressKey('8');
    expect(loggedRolls).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);

    // Test 19
    pressKey('1');
    pressKey('9');
    expect(loggedRolls).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);

    // Test 20
    pressKey('2');
    pressKey('0');
    expect(loggedRolls).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  });

  it('should ignore out-of-bounds two-digit values like 21 or 25', () => {
    pressKey('2');
    pressKey('5');
    expect(loggedRolls).toEqual([]);
    expect(component.inputBuffer).toBe('');
  });

  it('should ignore leading 0', () => {
    pressKey('0');
    expect(loggedRolls).toEqual([]);
    expect(component.inputBuffer).toBe('');
  });

  it('should clear buffer on escape or c', () => {
    pressKey('1');
    expect(component.inputBuffer).toBe('1');

    pressKey('escape');
    expect(component.inputBuffer).toBe('');

    vi.advanceTimersByTime(500);
    expect(loggedRolls).toEqual([]);
  });

  it('should trigger undo on backspace or ctrl+z', () => {
    const undoSpy = vi.spyOn(state, 'undoLastRoll').mockImplementation(async () => {
      // Mock undo
    });

    pressKey('backspace');
    expect(undoSpy).toHaveBeenCalledTimes(1);

    pressKey('z', true);
    expect(undoSpy).toHaveBeenCalledTimes(2);
  });

  it('should ignore keyboard shortcuts when disabled in settings', () => {
    settings.keyboardShortcutsEnabled.set(false);

    pressKey('5');
    pressKey('1');
    pressKey('3');
    vi.advanceTimersByTime(500);

    expect(loggedRolls).toEqual([]);
  });
});
