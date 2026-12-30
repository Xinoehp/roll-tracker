import { Component, OnInit, OnDestroy, inject, signal, computed, HostListener, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  WrappedService,
  WrappedScope,
  WrappedCharacterOption,
  CharacterWrappedData,
} from '../services/wrapped.service';
import { SessionStateService } from '../../tracker/services/session-state.service';

@Component({
  selector: 'app-wrapped-view',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './wrapped-view.html',
  styleUrls: ['./wrapped-view.css'],
})
export class WrappedViewComponent implements OnInit, OnDestroy {
  private readonly wrappedService = inject(WrappedService);
  private readonly sessionState = inject(SessionStateService);

  public readonly sharedData = input<CharacterWrappedData | null>(null);
  public readonly showSharedHeader = input<boolean>(false);

  public readonly availableYears = signal<number[]>([]);
  public readonly characters = signal<WrappedCharacterOption[]>([]);
  public readonly players = signal<{ id: number; name: string }[]>([]);
  public readonly campaigns = signal<{ id: number; name: string }[]>([]);

  public readonly selectedScope = signal<WrappedScope>('character');
  public readonly selectedYear = signal<number | 'all'>(new Date().getFullYear());
  public readonly selectedCharacterId = signal<number | null>(null);
  public readonly selectedPlayerId = signal<number | null>(null);
  public readonly selectedCampaignId = signal<number | null>(null);

  private readonly loadedWrappedData = signal<CharacterWrappedData | null>(null);
  public readonly wrappedData = computed(() => this.sharedData() ?? this.loadedWrappedData());
  public readonly isLoading = signal<boolean>(false);

  public readonly currentSlide = signal<number>(0);
  public readonly viewMode = signal<'story' | 'grid'>('story');
  public readonly copiedSummary = signal<boolean>(false);
  public readonly copiedLink = signal<boolean>(false);

  public readonly animProgress = signal<number>(1);
  public readonly autoPlayProgress = signal<number>(0);
  public readonly isAutoPlayPaused = signal<boolean>(false);
  private rafId: number | null = null;
  private progressRafId: number | null = null;
  private autoAdvanceTimer: ReturnType<typeof setTimeout> | null = null;

  public readonly totalSlides = 7;
  public readonly slideIndices = Array.from({ length: 7 }, (_, i) => i);

  public readonly hasRolls = computed(() => (this.wrappedData()?.totalRolls ?? 0) > 0);

  public async ngOnInit(): Promise<void> {
    if (this.sharedData()) {
      this.startSlideEffects();
      return;
    }

    const [years, chars, players, campaigns] = await Promise.all([
      this.wrappedService.getAvailableYears(),
      this.wrappedService.getCharactersWithCampaigns(),
      this.wrappedService.getPlayers(),
      this.wrappedService.getCampaigns(),
    ]);

    this.availableYears.set(years);
    if (years.length > 0) {
      this.selectedYear.set(years[0]);
    }

    this.characters.set(chars);
    if (chars.length > 0) {
      const activeChars = this.sessionState.activeCharacters();
      const preferred = activeChars.length > 0 ? activeChars[0].id : chars[0].character.id;
      this.selectedCharacterId.set(preferred ?? chars[0].character.id ?? null);
    }

    this.players.set(players);
    if (players.length > 0) {
      this.selectedPlayerId.set(players[0].id);
    }

    this.campaigns.set(campaigns);
    if (campaigns.length > 0) {
      const activeCamp = this.sessionState.activeCampaign();
      this.selectedCampaignId.set(activeCamp?.id ?? campaigns[0].id);
    }

    await this.loadWrapped();
    this.startSlideEffects();
  }

  public ngOnDestroy(): void {
    this.clearSlideEffects();
  }

  public animInt(target: number): number {
    return Math.round(target * this.animProgress());
  }

  public animFixed(target: number, decimals = 1): string {
    return (target * this.animProgress()).toFixed(decimals);
  }

  public toggleAutoPlay(): void {
    this.isAutoPlayPaused.update(p => !p);
    if (this.isAutoPlayPaused()) {
      if (this.autoAdvanceTimer) {
        clearTimeout(this.autoAdvanceTimer);
        this.autoAdvanceTimer = null;
      }
    } else {
      this.scheduleAutoAdvance();
    }
  }

  private clearSlideEffects(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.progressRafId !== null) {
      cancelAnimationFrame(this.progressRafId);
      this.progressRafId = null;
    }
    if (this.autoAdvanceTimer !== null) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
  }

  private startSlideEffects(): void {
    this.clearSlideEffects();
    if (this.viewMode() !== 'story' || !this.hasRolls()) {
      this.animProgress.set(1);
      return;
    }

    const duration = 1100;
    const start = performance.now();
    this.animProgress.set(0);

    const step = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(elapsed / duration, 1);
      // Ease-out cubic
      const eased = 1 - Math.pow(1 - t, 3);
      this.animProgress.set(eased);
      if (t < 1) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(step);
    this.scheduleAutoAdvance();
  }

  private scheduleAutoAdvance(): void {
    if (this.autoAdvanceTimer !== null) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
    if (this.progressRafId !== null) {
      cancelAnimationFrame(this.progressRafId);
      this.progressRafId = null;
    }
    // Pause automatically on "Moments to Remember" (slide 5) and on the final slide
    if (
      this.isAutoPlayPaused() ||
      this.viewMode() !== 'story' ||
      !this.hasRolls() ||
      this.currentSlide() === 5 ||
      this.currentSlide() >= this.totalSlides - 1
    ) {
      this.autoPlayProgress.set(1);
      return;
    }

    const duration = 5500;
    const start = performance.now();
    this.autoPlayProgress.set(0);

    const stepProgress = (now: number) => {
      const t = Math.min((now - start) / duration, 1);
      this.autoPlayProgress.set(t);
      if (t < 1) {
        this.progressRafId = requestAnimationFrame(stepProgress);
      } else {
        this.progressRafId = null;
      }
    };
    this.progressRafId = requestAnimationFrame(stepProgress);

    this.autoAdvanceTimer = setTimeout(() => {
      this.nextSlide();
    }, duration);
  }

  public async onScopeChange(event: Event): Promise<void> {
    const value = (event.target as HTMLSelectElement).value as WrappedScope;
    this.selectedScope.set(value);
    this.currentSlide.set(0);
    await this.loadWrapped();
    this.startSlideEffects();
  }

  public async onPlayerChange(event: Event): Promise<void> {
    const value = parseInt((event.target as HTMLSelectElement).value, 10);
    if (!isNaN(value)) {
      this.selectedPlayerId.set(value);
      this.currentSlide.set(0);
      await this.loadWrapped();
      this.startSlideEffects();
    }
  }

  public async onCampaignChange(event: Event): Promise<void> {
    const value = parseInt((event.target as HTMLSelectElement).value, 10);
    if (!isNaN(value)) {
      this.selectedCampaignId.set(value);
      this.currentSlide.set(0);
      await this.loadWrapped();
      this.startSlideEffects();
    }
  }

  public async onYearChange(event: Event): Promise<void> {
    const raw = (event.target as HTMLSelectElement).value;
    if (raw === 'all') {
      this.selectedYear.set('all');
      this.currentSlide.set(0);
      await this.loadWrapped();
      this.startSlideEffects();
      return;
    }
    const value = parseInt(raw, 10);
    if (!isNaN(value)) {
      this.selectedYear.set(value);
      this.currentSlide.set(0);
      await this.loadWrapped();
      this.startSlideEffects();
    }
  }

  public async onCharacterChange(event: Event): Promise<void> {
    const value = parseInt((event.target as HTMLSelectElement).value, 10);
    if (!isNaN(value)) {
      this.selectedCharacterId.set(value);
      this.currentSlide.set(0);
      await this.loadWrapped();
    }
  }

  public async loadWrapped(): Promise<void> {
    const scope = this.selectedScope();
    const year = this.selectedYear();

    this.isLoading.set(true);
    try {
      let data: CharacterWrappedData | null = null;
      if (scope === 'character') {
        const charId = this.selectedCharacterId();
        if (charId !== null) {
          data = await this.wrappedService.generateCharacterWrapped(charId, year);
        }
      } else if (scope === 'player-campaign') {
        const playerId = this.selectedPlayerId();
        const campaignId = this.selectedCampaignId();
        if (playerId !== null && campaignId !== null) {
          data = await this.wrappedService.generatePlayerCampaignWrapped(playerId, campaignId, year);
        }
      } else {
        const playerId = this.selectedPlayerId();
        if (playerId !== null) {
          data = await this.wrappedService.generatePlayerGlobalWrapped(playerId, year);
        }
      }
      this.loadedWrappedData.set(data);
    } finally {
      this.isLoading.set(false);
    }
  }

  public nextSlide(): void {
    if (this.currentSlide() < this.totalSlides - 1) {
      this.currentSlide.update(i => i + 1);
      this.startSlideEffects();
    }
  }

  public prevSlide(): void {
    if (this.currentSlide() > 0) {
      this.currentSlide.update(i => i - 1);
      this.startSlideEffects();
    }
  }

  public goToSlide(index: number): void {
    if (index >= 0 && index < this.totalSlides) {
      this.currentSlide.set(index);
      this.startSlideEffects();
    }
  }

  @HostListener('window:keydown', ['$event'])
  public handleKeydown(event: KeyboardEvent): void {
    if (this.viewMode() !== 'story' || !this.hasRolls()) return;
    if (event.key === 'ArrowRight') {
      this.nextSlide();
    } else if (event.key === 'ArrowLeft') {
      this.prevSlide();
    }
  }

  public async copySummary(): Promise<void> {
    const d = this.wrappedData();
    if (!d) return;

    const lines = [
      `🎲 ${d.characterName}'s ${d.year} Roll Wrapped (${d.campaignName})`,
      `🎭 Persona: ${d.persona.emoji} ${d.persona.title}`,
      `📊 ${d.totalRolls} rolls across ${d.totalSessions} sessions (Avg: ${d.averageRoll.toFixed(2)})`,
      `🍀 Luck: ${d.luckPct >= 0 ? '+' : ''}${d.luckPct.toFixed(1)}%`,
      `⚡ Nat 20s: ${d.nat20Count} (${d.critRatePct.toFixed(1)}%) | 💀 Nat 1s: ${d.nat1Count} (${d.fumbleRatePct.toFixed(1)}%)`,
    ];
    if (d.signatureNumber) {
      lines.push(`🔢 Signature Number: ${d.signatureNumber.value} (rolled ${d.signatureNumber.count}x)`);
    }
    if (d.bestSession) {
      lines.push(`🏆 Best Session: ${d.bestSession.name} (Avg ${d.bestSession.average.toFixed(2)})`);
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      this.copiedSummary.set(true);
      setTimeout(() => this.copiedSummary.set(false), 2500);
    } catch {
      // Clipboard API may be unavailable in some contexts
    }
  }

  public async copyShareLink(): Promise<void> {
    const d = this.wrappedData();
    if (!d) return;

    const encoded = await this.wrappedService.compressWrapped(d);
    const url = new URL(window.location.href);
    url.search = `?wrapped=${encoded}`;
    try {
      await navigator.clipboard.writeText(url.toString());
      this.copiedLink.set(true);
      setTimeout(() => this.copiedLink.set(false), 2500);
    } catch {
      // Clipboard API may be unavailable
    }
  }

  public downloadImage(): void {
    const d = this.wrappedData();
    if (!d) return;

    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 675;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Background gradient
    const grad = ctx.createLinearGradient(0, 0, 1200, 675);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e293b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1200, 675);

    // Accent border
    ctx.strokeStyle = d.characterColor || '#f59e0b';
    ctx.lineWidth = 6;
    ctx.strokeRect(20, 20, 1160, 635);

    // Kicker
    ctx.fillStyle = d.characterColor || '#f59e0b';
    ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${d.year} CHARACTER WRAPPED`, 60, 80);

    // Character Name & Campaign
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 52px system-ui, -apple-system, sans-serif';
    ctx.fillText(d.characterName, 60, 140);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '24px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${d.campaignName} • Played by ${d.playerName}`, 60, 180);

    // Persona
    ctx.fillStyle = d.characterColor || '#f59e0b';
    ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${d.persona.emoji} ${d.persona.title}`, 60, 250);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '20px system-ui, -apple-system, sans-serif';
    const reasonText = d.persona.reason || d.persona.description;
    ctx.fillText(reasonText.slice(0, 95) + (reasonText.length > 95 ? '...' : ''), 60, 288);

    // 6 Stat Boxes
    const stats = [
      { label: 'TOTAL ROLLS', value: String(d.totalRolls) },
      { label: 'SESSIONS', value: String(d.totalSessions) },
      { label: 'AVERAGE', value: d.averageRoll.toFixed(2) },
      { label: 'LUCK', value: `${d.luckPct >= 0 ? '+' : ''}${d.luckPct.toFixed(1)}%` },
      { label: 'NAT 20s', value: String(d.nat20Count) },
      { label: 'NAT 1s', value: String(d.nat1Count) },
    ];

    stats.forEach((s, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = 60 + col * 365;
      const y = 340 + row * 125;

      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fillRect(x, y, 340, 100);

      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(s.label, x + 22, y + 36);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 36px system-ui, -apple-system, sans-serif';
      ctx.fillText(s.value, x + 22, y + 78);
    });

    // Footer
    ctx.fillStyle = '#64748b';
    ctx.font = '18px system-ui, -apple-system, sans-serif';
    ctx.fillText('Generated with Roll Stats', 60, 628);

    const link = document.createElement('a');
    link.download = `${d.characterName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${d.year}-wrapped.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }
}
