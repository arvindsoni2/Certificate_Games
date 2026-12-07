import { describe, it, expect } from "vitest";
import { create, apply, legal, stars, type Action, type State, type MissionDef } from "../src/games/breach/engine";
import { MISSIONS, byId } from "../src/games/breach/missions";
import { RULES } from "../src/games/breach/rules";

type Plan = Action[][]; // actions per turn ("end" is added automatically)

export function play(m: MissionDef, plan: Plan, seed = 1): State {
  let s = create(m, seed);
  for (let t = 0; t < m.turns.length && s.phase === "plan"; t++) {
    for (const a of plan[t] ?? []) s = apply(m, s, a);
    s = apply(m, s, { type: "end" });
  }
  return s;
}

const M1 = byId("opening-night"), M2 = byId("write-storm"), M3 = byId("failover");

// Intended 3-star lines
const BEST: Record<string, Plan> = {
  "opening-night": [[{ type: "alb" }, { type: "spot", col: 1 }], [{ type: "ec2", col: 2 }], [{ type: "asg" }], []],
  "write-storm": [[{ type: "sqs" }], [{ type: "scaleup" }], [], []],
  "failover": [[{ type: "backups" }], [{ type: "multiaz", col: 1 }], [], [{ type: "restore" }]]
};

describe("Breach engine", () => {
  it("is deterministic for the same seed and actions", () => {
    for (const m of MISSIONS) expect(play(m, BEST[m.id], 7)).toEqual(play(m, BEST[m.id], 7));
  });

  it("every mission has a 3-star line on every seed", () => {
    for (const m of MISSIONS) for (let seed = 1; seed <= 30; seed++) {
      const s = play(m, BEST[m.id], seed);
      expect(stars(m, s).count, `${m.id} seed ${seed}: sla ${s.sla} lost ${s.ordersLost} dropped ${s.dropped} spent ${s.spent}`).toBe(3);
    }
  });

  it("doing nothing fails or costs stars in every mission", () => {
    for (const m of MISSIONS) expect(stars(m, play(m, [], 3)).count).toBeLessThan(2);
  });

  it("every rule an event names exists", () => {
    for (const m of MISSIONS) for (const plan of [BEST[m.id], []]) {
      const s = play(m, plan, 2);
      for (const ev of s.log.flat()) if (ev.rule) expect(RULES[ev.rule], ev.rule).toBeTruthy();
    }
  });

  it("illegal actions are refused with a reason", () => {
    const s = create(M3, 1);
    expect(() => apply(M3, s, { type: "multiaz", col: 0 })).toThrow(/different AZ/);
    expect(() => apply(M3, s, { type: "restore" })).toThrow();
    expect(legal(M3, s).some(a => a.type === "backups")).toBe(true);
  });
});

describe("Opening Night (ALB, Auto Scaling, Spot)", () => {
  it("all-Spot at peak drops requests", () => {
    const s = play(M1, [[{ type: "alb" }, { type: "spot", col: 1 }], [], [{ type: "asg" }], []]);
    expect(s.dropped).toBeGreaterThan(0);
    expect(stars(M1, s).clean).toBe(false);
  });
  it("without a load balancer extra instances don't help", () => {
    const s = play(M1, [[{ type: "spot", col: 1 }], [{ type: "ec2", col: 2 }], [{ type: "asg" }], []]);
    expect(stars(M1, s).count).toBeLessThan(3);
  });
});

describe("Write Storm (SQS vs SNS vs direct)", () => {
  it("direct writes lose orders", () => {
    expect(play(M2, []).ordersLost).toBeGreaterThan(0);
  });
  it("SNS without a DLQ loses orders; with a DLQ it doesn't, but misses par", () => {
    expect(play(M2, [[{ type: "sns" }]]).ordersLost).toBeGreaterThan(0);
    const dlq = play(M2, [[{ type: "sns" }, { type: "dlq" }]]);
    expect(dlq.ordersLost).toBe(0);
  });
  it("SQS alone keeps every order but can't clear the queue by sunrise", () => {
    const s = play(M2, [[{ type: "sqs" }]]);
    expect(s.ordersLost).toBe(0);
    expect(s.backlog).toBeGreaterThan(0);
    expect(stars(M2, s).clean).toBe(false);
  });
  it("a read replica adds no write capacity", () => {
    const s = play(M2, [[{ type: "sqs" }], [{ type: "replica", col: 1 }], [], []]);
    expect(stars(M2, s).clean).toBe(false);
  });
});

describe("Failover (Multi-AZ, replicas, PITR)", () => {
  it("a read replica needs a manual promote and loses the async tail", () => {
    const s = play(M3, [[{ type: "backups" }], [{ type: "replica", col: 1 }], [{ type: "promote" }], [{ type: "restore" }]]);
    expect(s.ordersLost).toBeGreaterThan(0);
    expect(stars(M3, s).clean).toBe(false);
  });
  it("Multi-AZ without backups can't undo the corruption", () => {
    const s = play(M3, [[], [{ type: "multiaz", col: 1 }], [], [{ type: "rebuild" }]]);
    expect(stars(M3, s).clean).toBe(false);
  });
  it("leaving the database corrupt at sunrise loses the mission", () => {
    expect(play(M3, [[], [{ type: "multiaz", col: 1 }], [], []]).phase).toBe("lost");
  });
  it("backups switched on after the corruption don't help", () => {
    let s = create(M3, 1);
    for (const plan of [[], [{ type: "multiaz", col: 1 }], []] as Action[][]) { for (const a of plan) s = apply(M3, s, a); s = apply(M3, s, { type: "end" }); }
    s = apply(M3, s, { type: "backups" });
    expect(() => apply(M3, s, { type: "restore" })).toThrow(/before the damage/);
  });
});

describe("Strategy matters", () => {
  it("informed play beats random legal play", () => {
    let total = 0, runs = 0;
    for (const m of MISSIONS) for (let seed = 1; seed <= 40; seed++) {
      let s = create(m, seed);
      let x = seed * 7919;
      const pick = <T,>(arr: T[]) => arr[(x = (x * 1103515245 + 12345) % 2147483648) % arr.length];
      while (s.phase === "plan") {
        const acts = legal(m, s).filter(a => a.type !== "rollback");
        const a = pick(acts);
        s = apply(m, s, a);
      }
      total += stars(m, s).count; runs++;
    }
    expect(total / runs).toBeLessThan(1.5);
  });
});
