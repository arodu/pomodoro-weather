// Temporizador Pomodoro basado en timestamps (robusto ante pestañas en segundo
// plano y suspensión del móvil). Módulo puro, testeable con Node.

export const MODE_LABELS = {
  work: "Trabajo",
  break: "Descanso",
  longBreak: "Descanso largo",
};

export const ACCENT_KEYS = {
  work: "Work",
  break: "Break",
  longBreak: "LongBreak",
};

export class PomodoroTimer {
  constructor(config = {}) {
    this.config = {
      times: { work: 25, break: 5, longBreak: 15 },
      longBreakInterval: 4,
      autoStartBreak: true,
      autoStartWork: false,
      ...config,
    };
    this.mode = "work";
    this.running = false;
    this.paused = false;
    this.active = false;
    this.completedWork = 0;
    this.duration = this._duration("work");
    this.remaining = this.duration;
    this.deadline = null;
  }

  setConfig(config = {}) {
    this.config = {
      ...this.config,
      ...config,
      times: { ...this.config.times, ...(config.times || {}) },
    };
    if (!this.active) {
      this.duration = this._duration(this.mode);
      this.remaining = this.duration;
    }
  }

  _duration(mode) {
    const t = this.config.times || {};
    const mins = mode === "work" ? t.work : mode === "longBreak" ? t.longBreak : t.break;
    return Math.max(10, Math.round(Number(mins) * 60)); // segundos
  }

  _nowSeconds(nowMs = Date.now()) {
    return nowMs / 1000;
  }

  start(nowMs = Date.now()) {
    if (this.running) return;
    if (!this.active) {
      this.active = true;
      this.mode = "work";
      this.duration = this._duration("work");
      this.remaining = this.duration;
    }
    this.running = true;
    this.paused = false;
    this.deadline = this._nowSeconds(nowMs) + this.remaining;
  }

  pause(nowMs = Date.now()) {
    if (!this.running) return;
    const rem = this.deadline - this._nowSeconds(nowMs);
    this.remaining = Math.max(0, rem);
    this.running = false;
    this.paused = true;
    this.deadline = null;
  }

  toggle(nowMs = Date.now()) {
    if (this.running && !this.paused) this.pause(nowMs);
    else this.start(nowMs);
  }

  reset() {
    this.mode = "work";
    this.running = false;
    this.paused = false;
    this.active = false;
    this.completedWork = 0;
    this.duration = this._duration("work");
    this.remaining = this.duration;
    this.deadline = null;
  }

  // Devuelve {kind} si termina una fase en este tick, o null.
  tick(nowMs = Date.now()) {
    if (!this.running || this.deadline === null) return null;
    const nowS = this._nowSeconds(nowMs);
    if (nowS < this.deadline) return null;

    const finishedMode = this.mode;
    const kind = finishedMode === "work" ? "work_finished" : "break_finished";
    if (finishedMode === "work") this.completedWork += 1;

    if (finishedMode === "work") {
      const every = Math.max(1, Number(this.config.longBreakInterval) || 4);
      const next = this.completedWork % every === 0 ? "longBreak" : "break";
      this.mode = next;
      this.duration = this._duration(next);
      this.remaining = this.duration;
      if (this.config.autoStartBreak) {
        this.running = true;
        // Conserva el calendario: el descanso cuenta desde que terminó el trabajo,
        // no desde que nos enteramos (pestaña en segundo plano / tick tardío).
        this.deadline = this.deadline + this.remaining;
      } else {
        this.running = false;
        this.paused = true;
        this.active = true;
        this.deadline = null;
      }
    } else {
      if (this.config.autoStartWork) {
        this.mode = "work";
        this.duration = this._duration("work");
        this.remaining = this.duration;
        this.running = true;
        this.deadline = this.deadline + this.remaining;
      } else {
        // Vuelve a trabajo en espera (idle)
        this.mode = "work";
        this.running = false;
        this.paused = false;
        this.active = false;
        this.duration = this._duration("work");
        this.remaining = this.duration;
        this.deadline = null;
      }
    }
    return { kind, finishedMode, nextMode: this.mode };
  }

  get remainingSeconds() {
    if (this.running && this.deadline !== null) {
      const rem = this.deadline - Date.now() / 1000;
      return Math.max(0, rem);
    }
    return Math.max(0, this.remaining);
  }

  // remaining a un instante dado (sin depender del reloj global)
  remainingAt(nowMs = Date.now()) {
    if (this.running && this.deadline !== null) {
      return Math.max(0, this.deadline - nowMs / 1000);
    }
    return Math.max(0, this.remaining);
  }

  progressAt(nowMs = Date.now()) {
    if (this.duration <= 0) return 0;
    return Math.max(0, Math.min(1, 1 - this.remainingAt(nowMs) / this.duration));
  }

  timeTextAt(nowMs = Date.now()) {
    const total = Math.ceil(this.remainingAt(nowMs) - 0.001);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  get accentKey() {
    if (!this.active) return "Idle";
    if (this.paused && !this.running) return "Paused";
    return ACCENT_KEYS[this.mode] || "Idle";
  }

  get modeLabel() {
    return MODE_LABELS[this.mode] || "";
  }
}
