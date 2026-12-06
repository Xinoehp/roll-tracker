import { Injectable, signal } from '@angular/core';

@Injectable({
  providedIn: 'root',
})
export class SettingsService {
  public readonly keyboardShortcutsEnabled = signal<boolean>(localStorage.getItem('keyboard_shortcuts_enabled') === 'true');
  public readonly minimumRollThreshold = signal<number>(this.loadMinimumRollThreshold());

  private loadMinimumRollThreshold(): number {
    const raw = localStorage.getItem('minimum_roll_threshold');
    if (raw === null) return 5;
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 5;
  }

  public setKeyboardShortcuts(enabled: boolean) {
    this.keyboardShortcutsEnabled.set(enabled);
    localStorage.setItem('keyboard_shortcuts_enabled', enabled ? 'true' : 'false');
  }

  public setMinimumRollThreshold(value: number) {
    const sanitized = Number.isFinite(value) && value >= 1 ? Math.floor(value) : 5;
    this.minimumRollThreshold.set(sanitized);
    localStorage.setItem('minimum_roll_threshold', String(sanitized));
  }
}
