/**
 * These tests commit for real, because they run two transactions at once
 * on two connections: inside a test's own transaction there is one
 * connection, and the two calls would run one after the other. Each test
 * uses a pipeline of its own and removes what it wrote.
 *
 * @test tx=false
 */
import { test, assert, equal, db } from "@elements/app";
import { dealHistory, findDeal, recordDeal, recordLost, recordMove, recordWon } from "./deals";
import { Deal, DealStatus } from "./models";
import { recordLossReason, recordPipeline, recordStage } from "./pipelines";
import { ADA, BEN, setUp, unique } from "./test-data";

/* What one call came to: the deal it returned, or the error it threw. */
interface Outcome {
  deal: Deal | null;
  error: unknown;
}

/* One call as a promise that keeps its error. It is marked async, so the
   build does not wait for it at the call and two of them run at once. */
async function attempt(run: () => Deal | Promise<Deal>): Promise<Outcome> {
  try {
    return { deal: await run(), error: null };
  } catch (error) {
    return { deal: null, error };
  }
}

/* A pipeline of five stages and a loss reason, committed. */
function ground() {
  const pipeline = recordPipeline(unique("Race"));
  const stages = ["One", "Two", "Three", "Four", "Five"].map((name, at) => {
    return recordStage({ pipelineId: pipeline.id, name, winProbability: at * 20 });
  });

  return { pipeline, stages, reason: recordLossReason(unique("Race reason")) };
}

function cleanUp(made: ReturnType<typeof ground>): void {
  db.query`
    delete from crmDeals.deals
    where stageId = any(${made.stages.map((stage) => stage.id)}::uuid[])
  `;

  db.query`
    delete from crmDeals.pipelines
    where id = ${made.pipeline.id}
  `;

  db.query`
    delete from crmDeals.lossReasons
    where id = ${made.reason.id}
  `;
}

/* Whether each row of a deal's history starts where the row before ended. */
function isChain(dealId: string): boolean {
  const history = dealHistory(dealId);

  return history.every((change, at) => {
    if (at === 0) {
      return change.fromStageId === null;
    }

    return change.fromStageId === history[at - 1].toStageId && change.fromStatus === history[at - 1].toStatus;
  });
}

test("two people on one deal", () => {
  test("two moves of one deal at once both land, one after the other, and the history is one chain", async () => {
    setUp();

    const made = ground();

    try {
      for (let round = 0; round < 6; round += 1) {
        const deal = recordDeal({ name: `Raced ${round}`, stageId: made.stages[0].id });

        const [ada, ben] = await Promise.all([
          attempt(() => recordMove(deal.id, made.stages[1].id, { userId: ADA.id })),
          attempt(() => recordMove(deal.id, made.stages[2].id, { userId: BEN.id })),
        ]);

        equal(ada.error, null);
        equal(ben.error, null);

        const stored = findDeal(deal.id);
        const history = dealHistory(deal.id);

        equal(history.length, 3, "the creation and both moves");
        assert(isChain(deal.id), "each move starts where the one before it ended");
        equal(stored.stageId, history[2].toStageId, "the deal is where the later move put it");
        assert([made.stages[1].id, made.stages[2].id].includes(stored.stageId));
        equal(history[1].toStageId === made.stages[1].id ? history[1].changedByUserId : history[2].changedByUserId, ADA.id);
      }
    } finally {
      cleanUp(made);
    }
  });

  test("many moves of one deal at once leave one chain that ends at the deal", async () => {
    setUp();

    const made = ground();

    try {
      const deal = recordDeal({ name: "Crowded", stageId: made.stages[0].id });
      const targets = [1, 2, 3, 4, 1, 2, 3, 4, 2, 4];

      const outcomes = await Promise.all(targets.map((stage, at) => {
        return attempt(() => recordMove(deal.id, made.stages[stage].id, { userId: at % 2 === 0 ? ADA.id : BEN.id }, at));
      }));

      equal(outcomes.filter((outcome) => outcome.error !== null).length, 0, "no move fails");

      const history = dealHistory(deal.id);

      assert(isChain(deal.id), "the history is one chain");
      equal(findDeal(deal.id).stageId, history[history.length - 1].toStageId);
      assert(history.length >= 2 && history.length <= targets.length + 1, `${history.length} rows of history`);
    } finally {
      cleanUp(made);
    }
  });

  test("a deal won and lost at once ends one way, and the other person is told", async () => {
    setUp();

    const made = ground();

    try {
      for (let round = 0; round < 6; round += 1) {
        const deal = recordDeal({ name: `Closed ${round}`, stageId: made.stages[0].id });

        const [won, lost] = await Promise.all([
          attempt(() => recordWon(deal.id, { userId: ADA.id })),
          attempt(() => recordLost(deal.id, made.reason.id, null, { userId: BEN.id })),
        ]);

        const refused = [won, lost].filter((outcome) => outcome.error !== null);
        const stored = findDeal(deal.id);

        equal(refused.length, 1, "exactly one of the two is refused");
        assert(String((refused[0].error as Error).message).includes("already"), `the refusal says why: ${refused[0].error}`);
        equal(stored.status, won.error === null ? DealStatus.Won : DealStatus.Lost);
        equal(stored.lossReasonId, won.error === null ? null : made.reason.id);
        equal(dealHistory(deal.id).length, 2);
        assert(isChain(deal.id));
      }
    } finally {
      cleanUp(made);
    }
  });

  test("a move and a win at once: the move lands first or is refused, and the deal is won", async () => {
    setUp();

    const made = ground();

    try {
      for (let round = 0; round < 6; round += 1) {
        const deal = recordDeal({ name: `Moved or won ${round}`, stageId: made.stages[0].id });

        const [moved, won] = await Promise.all([
          attempt(() => recordMove(deal.id, made.stages[3].id, { userId: ADA.id })),
          attempt(() => recordWon(deal.id, { userId: BEN.id })),
        ]);

        const stored = findDeal(deal.id);

        equal(won.error, null, "the win always lands");
        equal(stored.status, DealStatus.Won);
        equal(stored.stageId, moved.error === null ? made.stages[3].id : made.stages[0].id);
        equal(dealHistory(deal.id).length, moved.error === null ? 3 : 2);
        assert(isChain(deal.id));
      }
    } finally {
      cleanUp(made);
    }
  });
});
