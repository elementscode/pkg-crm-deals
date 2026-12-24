import { NotFoundError, ValidationError, test, assert, equal, throws } from "@elements/app";
import { recordDeal, recordLost, recordMove, recordWon } from "./deals";
import {
  PipelineSettings,
  archiveLossReason,
  archivePipeline,
  archiveStage,
  deleteLossReason,
  deletePipeline,
  deleteStage,
  listLossReasons,
  listPipelines,
  listStages,
  moveLossReason,
  moveStage,
  pipelineSettings,
  recordLossReason,
  saveLossReason,
  savePipeline,
  saveStage,
} from "./pipelines";
import { NO_ID, commitChecks, deal, pipeline, reason, setUp, unique } from "./test-data";

function stageNames(settings: PipelineSettings, pipelineId: string): string[] {
  return settings.pipelines.find((each) => each.id === pipelineId)?.stages.map((stage) => stage.name) ?? [];
}

function refused(run: () => unknown, said: string): void {
  const err = throws(run);

  assert(err instanceof ValidationError, `expected a ValidationError, got ${err}`);
  assert(err.message.includes(said), `expected "${said}", got "${err.message}"`);
}

test("pipelines", () => {
  test("a new database has one pipeline with stages, and loss reasons", () => {
    setUp();

    const settings = pipelineSettings();

    assert(settings.pipelines.length >= 1, "a pipeline to start with");
    assert(settings.pipelines[0].stages.length >= 1, "with a stage");
    assert(settings.lossReasons.length >= 1, "and a loss reason");
    equal(recordDeal({ name: "First deal" }).stageId, settings.pipelines[0].stages[0].id, "a deal with no stage starts in the first");
  });

  test("a pipeline is added at the end, renamed, and needs a name of its own", () => {
    setUp();

    const name = unique("Renewals");
    const added = savePipeline({ name }).pipelines.find((each) => each.name === name);
    const last = listPipelines().filter((each) => each.archivedAt === null).pop();

    equal(last?.id, added?.id);
    equal(added?.stages, []);

    const renamed = unique("Upsells");

    assert(savePipeline({ id: added?.id, name: renamed }).pipelines.some((each) => each.name === renamed));
    refused(() => savePipeline({ name: renamed.toUpperCase() }), "Another pipeline has that name");
    refused(() => savePipeline({ name: " " }), "needs a name");
    assert(throws(() => savePipeline({ id: NO_ID, name: unique("Nobody") })) instanceof NotFoundError);
  });

  test("a stage is added at the end with its win probability, and changed", () => {
    setUp();

    const made = pipeline();
    const added = saveStage({ pipelineId: made.pipeline.id, name: "Fourth", winProbability: 90 });

    equal(stageNames(added, made.pipeline.id), ["First", "Second", "Third", "Fourth"]);

    const changed = saveStage({ id: made.first.id, pipelineId: made.pipeline.id, name: "Start", winProbability: 5 });
    const start = listStages(made.pipeline.id)[0];

    equal(stageNames(changed, made.pipeline.id), ["Start", "Second", "Third", "Fourth"]);
    equal(start.winProbability, 5);
    refused(() => saveStage({ pipelineId: made.pipeline.id, name: "second", winProbability: 10 }), "Another stage of this pipeline has that name");
    refused(() => saveStage({ pipelineId: made.pipeline.id, name: "Fifth", winProbability: 101 }), "from 0 to 100");
    refused(() => saveStage({ pipelineId: made.pipeline.id, name: "Fifth", winProbability: 12.5 }), "from 0 to 100");
    assert(throws(() => saveStage({ id: NO_ID, pipelineId: made.pipeline.id, name: "x", winProbability: 1 })) instanceof NotFoundError);
  });

  test("a stage moves up and down, and stays at an end", () => {
    setUp();

    const made = pipeline();

    equal(stageNames(moveStage(made.third.id, "up"), made.pipeline.id), ["First", "Third", "Second"]);
    commitChecks();
    equal(stageNames(moveStage(made.third.id, "up"), made.pipeline.id), ["Third", "First", "Second"]);
    equal(stageNames(moveStage(made.third.id, "up"), made.pipeline.id), ["Third", "First", "Second"]);
    equal(stageNames(moveStage(made.third.id, "down"), made.pipeline.id), ["First", "Third", "Second"]);
    equal(stageNames(moveStage(made.second.id, "down"), made.pipeline.id), ["First", "Third", "Second"]);
    commitChecks();
  });

  test("a stage counts its deals, and is archived only with no open deal", () => {
    setUp();

    const made = pipeline();
    const open = deal(made.first.id);
    const won = deal(made.first.id);

    recordWon(won.id);

    const first = listStages(made.pipeline.id).find((stage) => stage.id === made.first.id);

    equal(first?.openDeals, 1);
    equal(first?.deals, 2);
    refused(() => archiveStage(made.first.id, true), "This stage has 1 open deal. Move them to another stage first.");

    recordMove(open.id, made.second.id);

    const archived = archiveStage(made.first.id, true);

    equal(stageNames(archived, made.pipeline.id), ["Second", "Third", "First"], "an archived stage is listed last");
    refused(() => recordDeal({ name: "Late", stageId: made.first.id }), "That stage is archived");
    refused(() => recordMove(open.id, made.first.id), "That stage is archived");
    equal(stageNames(archiveStage(made.first.id, false), made.pipeline.id), ["First", "Second", "Third"]);
  });

  test("a stage that held a deal is not deleted, and a pipeline keeps a stage in use", () => {
    setUp();

    const made = pipeline();
    const moved = deal(made.first.id);

    recordMove(moved.id, made.second.id);

    refused(() => deleteStage(made.second.id), "This stage has held deals");
    refused(() => deleteStage(made.first.id), "This stage has held deals");
    equal(stageNames(deleteStage(made.third.id), made.pipeline.id), ["First", "Second"]);

    const alone = pipeline();

    deleteStage(alone.second.id);
    deleteStage(alone.third.id);
    refused(() => deleteStage(alone.first.id), "only stage in use");
    refused(() => archiveStage(alone.first.id, true), "only stage in use");
  });

  test("a pipeline with open deals is not archived, and one that held deals is not deleted", () => {
    setUp();

    const made = pipeline();
    const open = deal(made.first.id);

    refused(() => archivePipeline(made.pipeline.id, true), "This pipeline has 1 open deal");
    refused(() => deletePipeline(made.pipeline.id), "This pipeline has held deals");

    recordWon(open.id);

    const archived = archivePipeline(made.pipeline.id, true).pipelines.find((each) => each.id === made.pipeline.id);

    assert(archived?.archivedAt !== null, "archived once its deals are closed");
    assert(archivePipeline(made.pipeline.id, false).pipelines.find((each) => each.id === made.pipeline.id)?.archivedAt === null);

    const empty = pipeline();

    assert(!deletePipeline(empty.pipeline.id).pipelines.some((each) => each.id === empty.pipeline.id), "an unused pipeline is deleted");
    equal(listStages(empty.pipeline.id), [], "with its stages");
  });

  test("the last pipeline in use is neither archived nor deleted", () => {
    setUp();

    const others = listPipelines().filter((each) => each.archivedAt === null);
    const made = pipeline();

    for (const other of others) {
      if (listStages(other.id).every((stage) => stage.openDeals === 0)) {
        archivePipeline(other.id, true);
      }
    }

    if (listPipelines().filter((each) => each.archivedAt === null).length === 1) {
      refused(() => archivePipeline(made.pipeline.id, true), "only pipeline in use");
      refused(() => deletePipeline(made.pipeline.id), "only pipeline in use");
    }
  });

  test("loss reasons are added, renamed, moved, archived, and deleted when unused", () => {
    setUp();

    const first = reason();
    const second = reason();
    const places = () => listLossReasons().map((each) => each.id).filter((id) => id === first.id || id === second.id);

    equal(places(), [first.id, second.id]);
    moveLossReason(second.id, "up");
    equal(places(), [second.id, first.id]);
    moveLossReason(second.id, "down");
    equal(places(), [first.id, second.id]);

    const renamed = unique("Renamed");

    assert(saveLossReason({ id: first.id, name: renamed }).lossReasons.some((each) => each.name === renamed));
    refused(() => saveLossReason({ name: renamed.toLowerCase() }), "Another loss reason has that name");
    refused(() => recordLossReason(""), "needs a name");
    assert(throws(() => saveLossReason({ id: NO_ID, name: unique("Nobody") })) instanceof NotFoundError);

    const lost = recordLost(deal(pipeline().first.id).id, first.id);

    equal(listLossReasons().find((each) => each.id === first.id)?.deals, 1);
    refused(() => deleteLossReason(first.id), "Deals were lost for this reason");
    assert(archiveLossReason(first.id, true).lossReasons.find((each) => each.id === first.id)?.archivedAt !== null);
    equal(lost.lossReasonId, first.id, "the deal keeps an archived reason");
    assert(!deleteLossReason(second.id).lossReasons.some((each) => each.id === second.id), "an unused reason is deleted");
  });
});
