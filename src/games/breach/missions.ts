import type { MissionDef } from "./engine";

// Stage 2 of the SAA-C03 cabinet: Design Resilient Architectures (26% of scored content).
export const STAGE = {
  exam: "SAA-C03",
  domain: "Domain 2 · Design Resilient Architectures",
  weight: "26%"
};

export const MISSIONS: MissionDef[] = [
  {
    id: "opening-night",
    title: "Opening Night",
    task: "Task 2.2 · Highly available, fault-tolerant",
    brief: "Tickets go on sale. One server in AZ-a is all you have. Grow it into something that survives the rush, Spot reclaims and an AZ failure.",
    start: 3, income: 3, par: 7,
    slaMax: 8, baseDemand: 4, ordersPerRequest: 0.5, writeCap: 8,
    turns: [
      [{ kind: "surge", mult: 1.5 }],
      [{ kind: "spot" }],
      [{ kind: "az", col: 0, turns: 2 }, { kind: "surge", mult: 2 }],
      [{ kind: "fail", col: 1 }, { kind: "surge", mult: 2 }]
    ],
    setup: { web: [0], rds: 0, standby: 1, intake: "sqs", backups: true, locked: ["intake", "data", "backups"] },
    allow: ["ec2", "spot", "alb", "asg", "move"]
  },
  {
    id: "write-storm",
    title: "Write Storm",
    task: "Task 2.1 · Scalable, loosely coupled",
    brief: "The web tier scales fine. The database takes 4 writes a turn. Orders are about to arrive faster than that, the order processor has a bad release queued, and every order must be recorded by sunrise.",
    start: 2, income: 2, par: 3,
    slaMax: 8, baseDemand: 4, ordersPerRequest: 1, writeCap: 4,
    turns: [
      [{ kind: "surge", mult: 2 }],
      [{ kind: "crash" }],
      [{ kind: "az", col: 1, turns: 1 }],
      []
    ],
    setup: { web: [0, 1], rds: 0, standby: 2, alb: true, asg: true, intake: "direct", backups: true, locked: ["alb", "asg", "backups"] },
    allow: ["sqs", "sns", "direct", "dlq", "scaleup", "replica", "ec2", "move"]
  },
  {
    id: "failover",
    title: "Failover",
    task: "Task 2.2 · Highly available, fault-tolerant",
    brief: "You've inherited a Single-AZ database with backups switched off to save money. Somebody has also scheduled a schema migration for tonight.",
    start: 2, income: 2, par: 6,
    slaMax: 8, baseDemand: 4, ordersPerRequest: 0.5, writeCap: 6,
    turns: [
      [{ kind: "fail", col: 2 }],
      [{ kind: "az", col: 0, turns: 2 }],
      [{ kind: "corrupt" }],
      [{ kind: "surge", mult: 2 }]
    ],
    setup: { web: [0, 1, 2], rds: 0, alb: true, asg: true, intake: "sqs", locked: ["alb", "asg", "intake"] },
    allow: ["multiaz", "replica", "backups", "promote", "restore", "rebuild", "ec2"]
  }
];

export const byId = (id: string) => MISSIONS.find(m => m.id === id)!;
