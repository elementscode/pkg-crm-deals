import { ForbiddenError, NotFoundError, ValidationError, test, assert, equal, throws, db } from "@elements/app";
import { DirectoryQuery } from "./configure";
import {
  addDeal,
  contactChoices,
  createDeal,
  dealNames,
  dealOutcome,
  findDeal,
  loseDeal,
  moveDeal,
  openDealsView,
  recordWon,
  reopenDeal,
  updateDeal,
  winDeal,
} from "./deals";
import { dealsQuery, exportDeals } from "./listing";
import { DealsRequest, DealsScope } from "./models";
import boardLoad from "./pages/board";
import dealLoad from "./pages/deal";
import dealsLoad from "./pages/deals";
import {
  archiveLossReason,
  archivePipeline,
  archiveStage,
  deleteLossReason,
  deletePipeline,
  deleteStage,
  moveLossReason,
  moveStage,
  recordLossReason,
  recordPipeline,
  recordStage,
  saveLossReason,
  savePipeline,
  saveStage,
} from "./pipelines";
import { ADA, BEN, RESPONSE, request, setUp, unique } from "./test-data";

/* The ids of this file's rows. No other test file uses them, and each has
   letters, so the id in capitals is another text. */
const PIPELINE_ID = "abcdef11-dea1-4aaa-8aaa-aaaaaaaaaaaa";

const STAGE_ID = "abcdef12-dea1-4aaa-8aaa-aaaaaaaaaaaa";

const SECOND_STAGE_ID = "abcdef13-dea1-4aaa-8aaa-aaaaaaaaaaaa";

const REASON_ID = "abcdef14-dea1-4aaa-8aaa-aaaaaaaaaaaa";

const DEAL_ID = "abcdef15-dea1-4aaa-8aaa-aaaaaaaaaaaa";

const WON_ID = "abcdef16-dea1-4aaa-8aaa-aaaaaaaaaaaa";

/* A company and a contact of the app's directory. */
const COMPANY_ID = "abcdef17-dea1-4aaa-8aaa-aaaaaaaaaaaa";

const CONTACT_ID = "abcdef18-dea1-4aaa-8aaa-aaaaaaaaaaaa";

/* A value that is not the text of an id and that code which converts it to
   text reads as the id: each with its name. */
function shapesOf(id: string): Record<string, unknown> {
  return {
    "an array that holds the id": [id],
    "an object whose toString returns the id": { toString: () => id },
    "a number": 12345,
    "the id with spaces around it": ` ${id} `,
    "the id in capitals": id.toUpperCase(),
  };
}

/* A pipeline with two stages, a loss reason, and two deals of Ada's: an
   open one and a won one. Each row gets its fixed id before another row
   names it. */
function ground(): void {
  const pipeline = recordPipeline(unique("Ids Pipeline"));

  db.query`
    update crmDeals.pipelines
    set id = ${PIPELINE_ID}
    where id = ${pipeline.id}
  `;

  const first = recordStage({ pipelineId: PIPELINE_ID, name: "Ids First", winProbability: 20 });

  db.query`
    update crmDeals.stages
    set id = ${STAGE_ID}
    where id = ${first.id}
  `;

  const second = recordStage({ pipelineId: PIPELINE_ID, name: "Ids Second", winProbability: 50 });

  db.query`
    update crmDeals.stages
    set id = ${SECOND_STAGE_ID}
    where id = ${second.id}
  `;

  const why = recordLossReason(unique("Ids Reason"));

  db.query`
    update crmDeals.lossReasons
    set id = ${REASON_ID}
    where id = ${why.id}
  `;

  addDeal({ name: "Ids Held", amountCents: 1200000, stageId: STAGE_ID, ownerUserId: ADA.id }, { userId: ADA.id }, DEAL_ID);
  addDeal({ name: "Ids Won", amountCents: 500000, stageId: STAGE_ID, ownerUserId: ADA.id }, { userId: ADA.id }, WON_ID);
  recordWon(WON_ID, { userId: ADA.id });
}

/* How many rows each table holds and this file's rows as they are stored,
   so a refused call that still wrote is seen. */
function stored(): unknown {
  const counts = db.query`
    select
      (select count(*) from crmDeals.pipelines)::int as pipelines,
      (select count(*) from crmDeals.stages)::int as stages,
      (select count(*) from crmDeals.lossReasons)::int as reasons,
      (select count(*) from crmDeals.deals)::int as deals,
      (select count(*) from crmDeals.dealChanges)::int as changes
  `.firstOrThrow();

  const pipelines = db.query`
    select
      p.id,
      p.name,
      p.position,
      p.archivedAt::text as archivedAt
    from crmDeals.pipelines p
    where p.id = ${PIPELINE_ID}
  `.all();

  const stages = db.query`
    select
      s.id,
      s.name,
      s.position,
      s.winProbability,
      s.archivedAt::text as archivedAt
    from crmDeals.stages s
    where s.pipelineId = ${PIPELINE_ID}
    order by s.id
  `.all();

  const reasons = db.query`
    select
      r.id,
      r.name,
      r.position,
      r.archivedAt::text as archivedAt
    from crmDeals.lossReasons r
    where r.id = ${REASON_ID}
  `.all();

  const deals = db.query`
    select
      d.id,
      d.name,
      d.status,
      d.stageId,
      d.boardRank,
      d.ownerUserId,
      d.companyId,
      d.contactId,
      d.lossReasonId
    from crmDeals.deals d
    where d.id in (${DEAL_ID}, ${WON_ID})
    order by d.id
  `.all();

  return { counts, pipelines, stages, reasons, deals };
}

/* What the board sends when the open deal's card is dropped on the second
   stage, with one field replaced. */
function card(field: "id" | "stageId", sent: unknown): any {
  return { ...findDeal(DEAL_ID), stageId: SECOND_STAGE_ID, boardRank: 4, [field]: sent };
}

/*
 * Every argument of a page, an @rpc function and the board's live move that
 * names a row, with the real id it is tested with and a call that sends a
 * value in its place. The ids of the other arguments are real, so only the
 * one value is wrong.
 */
function entryPoints(): Record<string, { id: string; call: (sent: any) => unknown }> {
  return {
    "createDeal ownerUserId": {
      id: BEN.id,
      call: (sent) => createDeal({ name: "Ids New", stageId: STAGE_ID, ownerUserId: sent }),
    },
    "createDeal stageId": { id: STAGE_ID, call: (sent) => createDeal({ name: "Ids New", stageId: sent }) },
    "createDeal companyId": {
      id: COMPANY_ID,
      call: (sent) => createDeal({ name: "Ids New", stageId: STAGE_ID, companyId: sent }),
    },
    "createDeal contactId": {
      id: CONTACT_ID,
      call: (sent) => createDeal({ name: "Ids New", stageId: STAGE_ID, contactId: sent }),
    },
    "updateDeal id": { id: DEAL_ID, call: (sent) => updateDeal(sent, { name: "Ids Taken" }) },
    "updateDeal ownerUserId": { id: BEN.id, call: (sent) => updateDeal(DEAL_ID, { ownerUserId: sent }) },
    "updateDeal companyId": { id: COMPANY_ID, call: (sent) => updateDeal(DEAL_ID, { companyId: sent }) },
    "updateDeal contactId": { id: CONTACT_ID, call: (sent) => updateDeal(DEAL_ID, { contactId: sent }) },
    "moveDeal id": { id: DEAL_ID, call: (sent) => moveDeal(sent, SECOND_STAGE_ID) },
    "moveDeal stageId": { id: SECOND_STAGE_ID, call: (sent) => moveDeal(DEAL_ID, sent) },
    "winDeal id": { id: DEAL_ID, call: (sent) => winDeal(sent) },
    "loseDeal id": { id: DEAL_ID, call: (sent) => loseDeal(sent, REASON_ID) },
    "loseDeal lossReasonId": { id: REASON_ID, call: (sent) => loseDeal(DEAL_ID, sent) },
    "reopenDeal id": { id: WON_ID, call: (sent) => reopenDeal(sent) },
    "dealOutcome id": { id: WON_ID, call: (sent) => dealOutcome(sent) },
    "contactChoices companyId": { id: COMPANY_ID, call: (sent) => contactChoices("mira", sent) },
    "a card dropped on the board, its id": {
      id: DEAL_ID,
      call: (sent) => openDealsView().update(card("id", sent)),
    },
    "a card dropped on the board, its stageId": {
      id: SECOND_STAGE_ID,
      call: (sent) => openDealsView().update(card("stageId", sent)),
    },
    "savePipeline id": { id: PIPELINE_ID, call: (sent) => savePipeline({ id: sent, name: unique("Ids Taken") }) },
    "archivePipeline id": { id: PIPELINE_ID, call: (sent) => archivePipeline(sent, true) },
    "deletePipeline id": { id: PIPELINE_ID, call: (sent) => deletePipeline(sent) },
    "saveStage id": {
      id: SECOND_STAGE_ID,
      call: (sent) => saveStage({ id: sent, pipelineId: PIPELINE_ID, name: "Ids Taken", winProbability: 1 }),
    },
    "saveStage pipelineId of a new stage": {
      id: PIPELINE_ID,
      call: (sent) => saveStage({ pipelineId: sent, name: "Ids New", winProbability: 1 }),
    },
    "moveStage id": { id: SECOND_STAGE_ID, call: (sent) => moveStage(sent, "up") },
    "archiveStage id": { id: SECOND_STAGE_ID, call: (sent) => archiveStage(sent, true) },
    "deleteStage id": { id: SECOND_STAGE_ID, call: (sent) => deleteStage(sent) },
    "saveLossReason id": { id: REASON_ID, call: (sent) => saveLossReason({ id: sent, name: unique("Ids Taken") }) },
    "moveLossReason id": { id: REASON_ID, call: (sent) => moveLossReason(sent, "up") },
    "archiveLossReason id": { id: REASON_ID, call: (sent) => archiveLossReason(sent, true) },
    "deleteLossReason id": { id: REASON_ID, call: (sent) => deleteLossReason(sent) },
    "deal load params.id": { id: DEAL_ID, call: (sent) => dealLoad(request({ id: sent }), RESPONSE) },
  };
}

test("ids", () => {
  test("a value that is not the text of an id is refused by every page, @rpc function and live move before the hook is asked, and nothing is written", () => {
    let asked = 0;

    setUp();
    ground();

    // Ben is signed in, the rows are Ada's, and the hook allows everything,
    // so a call that reaches a row writes it.
    setUp({
      currentUserId: () => BEN.id,

      authorize: () => {
        asked++;

        return true;
      },
    });

    const before = stored();

    for (const [name, entry] of Object.entries(entryPoints())) {
      assert(entry.id !== entry.id.toUpperCase(), `${name} is tested with an id that has letters`);

      for (const [shape, sent] of Object.entries(shapesOf(entry.id))) {
        const err = throws(() => entry.call(sent));

        assert(
          err instanceof NotFoundError || err instanceof ValidationError,
          `${name} sent ${shape} threw ${err}`,
        );

        equal([name, shape, asked], [name, shape, 0]);
        equal([name, shape, stored()], [name, shape, before]);
      }
    }
  });

  test("the real id is taken by every one of them: the hook is asked, and refuses", () => {
    let asked = 0;

    setUp();
    ground();

    setUp({
      currentUserId: () => BEN.id,

      authorize: () => {
        asked++;

        return false;
      },
    });

    const before = stored();

    for (const [name, entry] of Object.entries(entryPoints())) {
      const was = asked;
      const err = throws(() => entry.call(entry.id));

      assert(err instanceof ForbiddenError, `${name} threw ${err}`);
      equal([name, asked], [name, was + 1]);
    }

    equal(stored(), before);
  });

  test("an onlyOwner that is not the text of an id limits the board, the table and a deal's page to no deal, and the hook is asked about it", () => {
    const limits: Record<string, unknown> = {
      "the owner's id in capitals": ADA.id.toUpperCase(),
      "a text that is no id": "ada",
      "an array that holds the owner's id": [ADA.id],
    };

    setUp();
    ground();

    for (const [shape, limit] of Object.entries(limits)) {
      const asked: DealsRequest[] = [];

      setUp({
        authorize: (action, about) => {
          asked.push(about);

          return true;
        },
      });

      const options = { onlyOwner: limit as string };
      const board = boardLoad(request(), RESPONSE, options);
      const table = dealsLoad(request(), RESPONSE, options);

      equal([shape, board.deals.toArray().length, board.ownerLocked], [shape, 0, true]);
      equal([shape, table.deals.length, table.total, table.ownerLocked, table.canExport], [shape, 0, 0, true, false]);

      const page = throws(() => dealLoad(request({ id: DEAL_ID }), RESPONSE, options));

      assert(page instanceof NotFoundError, `${shape}: the deal's page threw ${page}`);

      const many = asked.filter((about) => about.scope === DealsScope.Many);

      assert(many.length >= 3, `${shape}: each page asked the hook`);
      assert(many.every((about) => about.ownerUserId === limit), `${shape}: the hook is asked about the limit`);
    }

    // With no limit the same pages hold Ada's deals.
    setUp();
    assert(boardLoad(request(), RESPONSE).deals.toArray().some((deal) => deal.id === DEAL_ID));
    assert(dealsLoad(request(), RESPONSE).deals.some((deal) => deal.id === DEAL_ID));
    equal(dealLoad(request({ id: DEAL_ID }), RESPONSE).dealId, DEAL_ID);
  });

  /* The names of the directory are read for a list of ids, and a list has
     no row to refuse: a value that is not the text of an id is left out of
     what the directory is asked for. */
  test("dealNames asks the directory for no value that is not the text of an id", () => {
    const queries: DirectoryQuery[] = [];

    const directory = (query: DirectoryQuery) => {
      queries.push(query);

      return [];
    };

    setUp({ companies: directory, contacts: directory });

    for (const [shape, sent] of Object.entries(shapesOf(COMPANY_ID))) {
      dealNames([sent as string], [sent as string]);
      equal([shape, queries], [shape, []]);
    }

    dealNames([COMPANY_ID], [CONTACT_ID]);
    equal(queries, [{ ids: [COMPANY_ID] }, { ids: [CONTACT_ID] }]);
  });

  /* A filter in an address narrows a list. A value that is not a filter's
     value is no filter, and the hook is then asked about everyone's deals,
     which is every deal the list can hold. */
  test("an owner or a stage in an address that is not the text of an id is no filter, and the hook is asked about everyone's deals", () => {
    const asked: DealsRequest[] = [];

    setUp({
      currentUserId: () => BEN.id,

      authorize: (action, about) => {
        asked.push(about);

        return false;
      },
    });

    for (const [shape, sent] of Object.entries(shapesOf(STAGE_ID))) {
      const query = dealsQuery({ owner: sent, stage: sent });

      equal([shape, query.owner, query.stage], [shape, "", ""]);

      const err = throws(() => exportDeals({ ...dealsQuery({}), owner: sent as string }));

      assert(err instanceof ForbiddenError, `exportDeals sent ${shape} threw ${err}`);
    }

    equal(asked.map((about) => about.ownerUserId), [null, null, null, null, null]);
  });
});
