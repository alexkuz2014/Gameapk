import { TRIAGE_REWARD, TRIAGE_RULES } from "../content";
import type { MiniGame, MiniGameApi, MiniGameInstance } from "./types";

/**
 * TRIAGE — the card-triples puzzle (systems-inventory.md §8.1).
 * Tap a card from the field into one of 7 slots; three identical cards in the
 * slots vanish; an eighth slot would end the stage. Helpers: Remove (eject the
 * three oldest), Recall (undo), Flip (reshuffle). Slice scope: one flat layer,
 * three stages per session.
 */

interface CardType {
  glyph: string;
  name: string;
  colour: string;
}

const TYPES: CardType[] = [
  { glyph: "✚", name: "Salve", colour: "#E8DFCE" },
  { glyph: "☘", name: "Herb", colour: "#6B7F4A" },
  { glyph: "☠", name: "Rot", colour: "#7A3B2E" },
  { glyph: "✂", name: "Blade", colour: "#4A5259" },
  { glyph: "⚗", name: "Flask", colour: "#F2B764" },
  { glyph: "◑", name: "Coin", colour: "#C9B79A" },
  { glyph: "✦", name: "Ash", colour: "#9A8CB0" },
  { glyph: "▲", name: "Tooth", colour: "#B98C6A" },
];

interface Card {
  id: number;
  type: number;
}

const SLOTS = TRIAGE_RULES.slots;
const SESSION_STAGES = TRIAGE_RULES.stages.count;

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Board size and type count ramp exactly as minigames.json specifies
 * (24 -> 60 cards, 4 -> 8 types across ten stages).
 */
export function makeTriageBoard(stage: number, rng: () => number): { field: Card[]; types: number } {
  const r = TRIAGE_RULES.stages;
  const t = Math.min(1, (stage - 1) / Math.max(1, r.count - 1));
  const cardCount = Math.round(r.cardsByStage.from + (r.cardsByStage.to - r.cardsByStage.from) * t);
  const typeCount = Math.min(
    TYPES.length,
    Math.round(r.typesByStage.from + (r.typesByStage.to - r.typesByStage.from) * t),
  );
  const triples = Math.max(1, Math.round(cardCount / 3));
  const cards: Card[] = [];
  let id = 0;
  for (let t = 0; t < triples; t++) {
    const type = Math.floor(rng() * typeCount);
    for (let k = 0; k < 3; k++) cards.push({ id: id++, type });
  }
  return { field: shuffle(cards, rng), types: typeCount };
}

/** minigames.json triage.reward: shards = 2 + floor(stages/3), antitoxin = 6. */
export function triageReward(stagesCleared: number): { shards: number; antitoxin: number } {
  if (stagesCleared <= 0) return { shards: 0, antitoxin: 0 };
  const p = TRIAGE_REWARD.shards.params;
  return {
    shards: p.base + Math.floor(stagesCleared / p.perUnit),
    antitoxin: TRIAGE_REWARD.antitoxin.params.base,
  };
}

class TriageSession implements MiniGameInstance {
  private field: Card[] = [];
  private slots: Card[] = [];
  private stage = 1;
  private stagesCleared = 0;
  private score = 0;
  private done = false;
  private won = false;
  private helpers: Record<"remove" | "recall" | "flip", number> = {
    remove: TRIAGE_RULES.helpers.remove.stock,
    recall: TRIAGE_RULES.helpers.recall.stock,
    flip: TRIAGE_RULES.helpers.flip.stock,
  };
  private history: { card: Card; fromField: boolean }[] = [];
  private root: HTMLElement;
  private api: MiniGameApi;
  private status = "";

  constructor(root: HTMLElement, api: MiniGameApi) {
    this.root = root;
    this.api = api;
    this.deal();
  }

  private deal(): void {
    const board = makeTriageBoard(this.stage, this.api.rng);
    this.field = board.field;
    this.slots = [];
    this.history = [];
    this.status = this.stage === 1 ? "Tap a card to triage it. Three of a kind clears." : `Stage ${this.stage}.`;
    this.render();
  }

  private tapField(card: Card): void {
    if (this.done) return;
    if (this.slots.length >= SLOTS) return;
    const idx = this.field.findIndex((c) => c.id === card.id);
    if (idx < 0) return;
    this.field.splice(idx, 1);
    this.slots.push(card);
    this.history.push({ card, fromField: true });
    this.resolveTriples();
    this.render();
  }

  private resolveTriples(): void {
    const counts = new Map<number, number>();
    for (const c of this.slots) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
    for (const [type, n] of counts) {
      if (n >= 3) {
        let removed = 0;
        this.slots = this.slots.filter((c) => {
          if (c.type === type && removed < 3) {
            removed++;
            return false;
          }
          return true;
        });
        this.score += 30;
        this.status = "Triaged.";
        break;
      }
    }
    if (this.field.length === 0) this.stageCleared();
    else if (this.slots.length >= SLOTS) this.fail();
  }

  private stageCleared(): void {
    this.stagesCleared++;
    this.score += 100 + this.stage * 20;
    for (const k of ["remove", "recall", "flip"] as const) {
      this.helpers[k] += TRIAGE_RULES.helpers[k]?.refillPerStageCleared ?? 0;
    }
    if (this.stagesCleared >= SESSION_STAGES) {
      this.status = "Ward cleared. Every card triaged.";
      this.won = true;
      this.finish();
      return;
    }
    this.stage++;
    this.status = `Stage ${this.stage - 1} clear. Next board.`;
    this.deal();
  }

  private fail(): void {
    this.status = "The tray is full and the field is not clear. The ward loses this one.";
    this.finish();
  }

  private finish(): void {
    if (this.done) return;
    this.done = true;
    const reward = triageReward(this.stagesCleared);
    this.render();
    this.api.finish({
      gameId: "triage",
      won: this.won,
      stagesCleared: this.stagesCleared,
      score: this.score,
      rewards: [
        { currency: "shards", amount: reward.shards },
        { currency: "antitoxin", amount: reward.antitoxin },
      ],
    });
  }

  private useRemove(): void {
    if (this.done || this.helpers.remove <= 0 || this.slots.length === 0) return;
    this.helpers.remove--;
    const eject = this.slots.slice(0, 3);
    this.slots = this.slots.slice(eject.length);
    for (const c of eject) this.field.push(c);
    this.status = "Three oldest cleared from the tray.";
    this.render();
  }

  private useRecall(): void {
    if (this.done || this.helpers.recall <= 0) return;
    const last = this.history.pop();
    if (!last) return;
    this.helpers.recall--;
    const idx = this.slots.findIndex((c) => c.id === last.card.id);
    if (idx >= 0) this.slots.splice(idx, 1);
    if (last.fromField) this.field.push(last.card);
    this.status = "One card put back.";
    this.render();
  }

  private useFlip(): void {
    if (this.done || this.helpers.flip <= 0) return;
    this.helpers.flip--;
    this.field = shuffle(this.field, this.api.rng);
    this.status = "Field reshuffled.";
    this.render();
  }

  private render(): void {
    const wrap = document.createElement("div");
    wrap.className = "triage";

    const head = document.createElement("div");
    head.className = "triage-head";
    head.innerHTML = `
      <div class="triage-stage">Stage ${Math.min(this.stage, SESSION_STAGES)} / ${SESSION_STAGES}</div>
      <div class="triage-score">${this.score} pts</div>`;
    wrap.appendChild(head);

    const status = document.createElement("div");
    status.className = "triage-status";
    status.textContent = this.status;
    wrap.appendChild(status);

    const slots = document.createElement("div");
    slots.className = "triage-slots";
    for (let i = 0; i < SLOTS; i++) {
      const slot = document.createElement("div");
      slot.className = "triage-slot" + (i < this.slots.length ? " filled" : "");
      const card = this.slots[i];
      if (card) {
        const t = TYPES[card.type];
        slot.style.borderColor = t.colour;
        slot.innerHTML = `<span style="color:${t.colour}">${t.glyph}</span>`;
        slot.title = t.name;
      }
      slots.appendChild(slot);
    }
    wrap.appendChild(slots);

    const field = document.createElement("div");
    field.className = "triage-field";
    for (const card of this.field) {
      const t = TYPES[card.type];
      const el = document.createElement("button");
      el.className = "triage-card";
      el.style.borderColor = t.colour;
      el.style.color = t.colour;
      el.textContent = t.glyph;
      el.setAttribute("aria-label", t.name);
      el.addEventListener("click", () => this.tapField(card));
      field.appendChild(el);
    }
    wrap.appendChild(field);

    const helpers = document.createElement("div");
    helpers.className = "triage-helpers";
    const mk = (label: string, key: "remove" | "recall" | "flip", fn: () => void) => {
      const b = document.createElement("button");
      b.className = "btn small";
      b.textContent = `${label} · ${this.helpers[key]}`;
      b.disabled = this.helpers[key] <= 0 || this.done;
      b.addEventListener("click", fn);
      return b;
    };
    helpers.appendChild(mk("Remove", "remove", () => this.useRemove()));
    helpers.appendChild(mk("Recall", "recall", () => this.useRecall()));
    helpers.appendChild(mk("Flip", "flip", () => this.useFlip()));
    wrap.appendChild(helpers);

    this.root.replaceChildren(wrap);
  }

  destroy(): void {
    this.root.replaceChildren();
  }
}

export const TRIAGE: MiniGame = {
  id: "triage",
  name: "Triage",
  oilCost: 1,
  rewardCurrency: "shards",
  blurb: "Seven places on the tray. Three of a kind clears. Two more triage points to hold the ward.",
  mount(root: HTMLElement, api: MiniGameApi): MiniGameInstance {
    return new TriageSession(root, api);
  },
};
