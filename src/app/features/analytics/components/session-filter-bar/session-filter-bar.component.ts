import { Component, input, output, computed } from '@angular/core';
import { Session } from '../../../../core/db/database.service';

export interface FilterModeOption {
  value: string;
  label: string;
}

@Component({
  selector: 'app-session-filter-bar',
  standalone: true,
  template: `
    <div class="filter-bar">
      @if (label()) {
        <span class="filter-label">{{ label() }}</span>
      }

      <select
        class="filter-select"
        [value]="mode()"
        (change)="modeChange.emit($any($event.target).value)"
        [attr.aria-label]="label() || 'Session filter mode'"
      >
        @for (opt of modeOptions(); track opt.value) {
          <option [value]="opt.value" [selected]="opt.value === mode()">{{ opt.label }}</option>
        }
      </select>

      @if (mode() === 'specific') {
        <select
          class="filter-select"
          [value]="specificSessionId() ?? ''"
          (change)="onSessionSelect($any($event.target).value, specificSessionIdChange)"
          aria-label="Select specific session"
        >
          @if (allowEmptySpecific()) {
            <option value="">Select a session...</option>
          }
          @for (s of sortedSessionsDesc(); track s.id) {
            <option [value]="s.id" [selected]="s.id === specificSessionId()">
              {{ s.name }} ({{ s.date }})
            </option>
          }
        </select>
      }

      @if (mode() === 'range') {
        <span class="range-label">From:</span>
        <select
          class="filter-select"
          [value]="rangeStartSessionId() ?? ''"
          (change)="onSessionSelect($any($event.target).value, rangeStartSessionIdChange)"
          aria-label="Range start session"
        >
          <option value="">Start session...</option>
          @for (s of sortedSessionsDesc(); track s.id) {
            <option [value]="s.id" [selected]="s.id === rangeStartSessionId()">
              {{ s.name }} ({{ s.date }})
            </option>
          }
        </select>

        <span class="range-label">To:</span>
        <select
          class="filter-select"
          [value]="rangeEndSessionId() ?? ''"
          (change)="onSessionSelect($any($event.target).value, rangeEndSessionIdChange)"
          aria-label="Range end session"
        >
          <option value="">End session...</option>
          @for (s of sortedSessionsDesc(); track s.id) {
            <option [value]="s.id" [selected]="s.id === rangeEndSessionId()">
              {{ s.name }} ({{ s.date }})
            </option>
          }
        </select>
      }

      @if (minRollsBadge() !== undefined) {
        <span class="min-roll-badge" title="Configured in Settings">
          Min rolls: {{ minRollsBadge() }}
        </span>
      }
    </div>
  `,
  styles: [`
    .filter-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
    }

    .filter-label {
      font-weight: 500;
      font-size: 0.9rem;
      margin-right: 0.25rem;
    }

    .filter-select {
      padding: 0.35rem 0.6rem;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(15, 23, 42, 0.85);
      color: inherit;
      font-size: 0.85rem;
      line-height: 1.3;
    }

    .range-label {
      font-size: 0.82rem;
      opacity: 0.75;
      line-height: 1;
    }

    .min-roll-badge {
      font-size: 0.78rem;
      padding: 0.2rem 0.5rem;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.15);
      color: rgba(226, 232, 240, 0.85);
    }
  `],
})
export class SessionFilterBarComponent {
  public readonly label = input<string>('');
  public readonly modeOptions = input.required<FilterModeOption[]>();
  public readonly mode = input.required<string>();
  public readonly sessions = input<Session[]>([]);
  public readonly specificSessionId = input<number | undefined>(undefined);
  public readonly rangeStartSessionId = input<number | undefined>(undefined);
  public readonly rangeEndSessionId = input<number | undefined>(undefined);
  public readonly allowEmptySpecific = input<boolean>(true);
  public readonly minRollsBadge = input<number | undefined>(undefined);

  public readonly modeChange = output<string>();
  public readonly specificSessionIdChange = output<number | undefined>();
  public readonly rangeStartSessionIdChange = output<number | undefined>();
  public readonly rangeEndSessionIdChange = output<number | undefined>();

  // Order sessions from most recent to least recent for dropdown display
  public readonly sortedSessionsDesc = computed<Session[]>(() => {
    return [...this.sessions()].sort((a, b) => {
      const dateDiff = (b.date || '').localeCompare(a.date || '');
      if (dateDiff !== 0) return dateDiff;
      return (b.id ?? 0) - (a.id ?? 0);
    });
  });

  public onSessionSelect(rawValue: string, emitter: { emit: (val: number | undefined) => void }) {
    emitter.emit(rawValue === '' ? undefined : +rawValue);
  }
}
