# Breach · SAA-C03 · design notes

## Decisions so far (from Arvind)

- Site: professional certifications only. Arcade Hall look (dark neon, pixel type, cabinets).
- First exam: SAA-C03. First game: **Breach**. Flat 2D art.
- Runs of about 5–8 minutes. Chiptune music and effects, muted by default.
- Hosting: Cloudflare Pages, free plan, static site.

## The game in one line

Into the Breach for cloud architecture: every incident is **telegraphed one turn ahead**, so each turn is a small puzzle. With limited credits and three actions a turn, you have to build an architecture that survives the next turn.

## Loop

1. **Telegraph.** The top panel shows next turn's threats, demand versus your current capacity, and where each threat will land: AZ columns hatched, units wobbling, rows flagged.
2. **Plan.** Play cards. Each costs 1 action plus credits. You can also move or remove web instances. You get one rollback per mission.
3. **Execute.** Threats land in an animated sequence: lightning, failover, Spot reclaim, scale-out. Then traffic flows as packets from users through the load balancer, web tier and order intake to the database. Dropped and lost packets fall red.
4. **Rulings.** Each outcome shows the AWS rule that caused it, its exam task statement and a docs link. On phones this is a sheet after each turn; on desktop, a side panel.
5. **Stars.** ★ survive · ★ clean (no drops, no lost orders, SLA down at most 2) · ★ at or under par spend: the exam's "most cost-effective" answer.

## Stage 2 · Domain 2 (26% of scored content)

| Mission | Task | What it teaches | Twist |
|---|---|---|---|
| Opening Night | 2.2 | ALB health checks, multi-AZ Auto Scaling, Spot interruption | Spot is the only way to meet turn 1, and turn 2 telegraphs a Spot reclaim |
| Write Storm | 2.1 | SQS buffering and visibility timeout; SNS isn't a buffer; DLQ; replicas add no write capacity | Every order must be recorded by sunrise, so you also need to scale up the primary |
| Failover | 2.2 | Multi-AZ vs read replica (manual promotion, async loss); PITR; backups must exist before the damage | Multi-AZ copies the corruption, so only a restore from backups saves the night |

## Engine guarantees (tests/breach.test.ts)

- Deterministic for the same mission, seed and actions.
- Each mission has a 3-star line on every seed tested.
- Doing nothing fails, and random legal play averages well under the informed line.
- Each trap (all Spot at peak, no load balancer, direct writes, SNS without a DLQ, replica as failover, no backups, backups switched on after the damage, corrupt database at sunrise) costs stars or the mission.
- Every rule an event names exists.

## Sources for the rules

Each rule card links to its AWS documentation page (`src/games/breach/rules.ts`). Key facts:

- RDS Multi-AZ: synchronous standby, automatic failover typically within 60–120 s.
- RDS read replicas: asynchronous replication, promoted manually.
- RDS PITR: restores to a new instance; the latest restorable time is typically within the last 5 minutes.
- SQS: default retention 4 days (max 14); messages reappear after the visibility timeout if not deleted.
- SNS → HTTP/S: 3 retries by default, then discarded unless a dead-letter queue is set.
- EC2 Spot: two-minute interruption notice.
- SAA-C03 exam guide: Domain 2 weighting 26%, Task 2.1 (scalable, loosely coupled) and Task 2.2 (highly available, fault-tolerant).

## Next

- Stage 1 (Secure, 30%), Stage 3 (High-performing, 24%), Stage 4 (Cost-optimised, 20%).
- Boss run: a timed mock exam in arcade form.
- Shared daily run and leaderboard (Cloudflare Workers + D1) once there's traffic.
