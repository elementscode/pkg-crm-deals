import { AuthError, ForbiddenError, test, assert, equal, throws, db } from "@elements/app";
import { allowed, configure } from "./configure";
import {
  companyChoices,
  contactChoices,
  createDeal,
  dealNames,
  dealOutcome,
  loseDeal,
  moveDeal,
  openDealsView,
  recordWon,
  reopenDeal,
  updateDeal,
  winDeal,
} from "./deals";
import { dealsQuery, exportDeals } from "./listing";
import { CrmDealsAction, DealStatus, DealsRequest } from "./models";
import boardLoad from "./pages/board";
import dealLoad from "./pages/deal";
import dealsLoad from "./pages/deals";
import newLoad from "./pages/new";
import pipelinesLoad from "./pages/pipelines";
import {
  archiveLossReason,
  archivePipeline,
  archiveStage,
  deleteLossReason,
  deletePipeline,
  deleteStage,
  moveLossReason,
  moveStage,
  saveLossReason,
  savePipeline,
  saveStage,
} from "./pipelines";
import { ADA, BEN, RESPONSE, allowOnly, deal, pipeline, reason, request, setUp, unique } from "./test-data";

const ACTIONS = [
  CrmDealsAction.Read,
  CrmDealsAction.ManageDeals,
  CrmDealsAction.ManagePipelines,
  CrmDealsAction.Export,
];

type Calls = Record<string, () => unknown>;

/* The rows the guarded functions act on. They are written with the
   functions that check no access, so they exist whatever the hook refuses. */
function rows() {
  const made = pipeline();
  const spare = pipeline();
  const why = reason();
  const unused = reason();
  const open = deal(made.first.id);
  const other = deal(made.first.id, { name: "Other" });
  const won = recordWon(deal(made.second.id, { name: "Won" }).id);

  return { made, spare, why, unused, open, other, won };
}

type Rows = ReturnType<typeof rows>;

/* How many rows each table holds and when one was last changed, so a
   refused write that still wrote is seen. */
function counts(): unknown {
  return db.query`
    select
      (select count(*) from crmDeals.pipelines)::int as pipelines,
      (select count(*) from crmDeals.stages)::int as stages,
      (select count(*) from crmDeals.lossReasons)::int as reasons,
      (select count(*) from crmDeals.deals)::int as deals,
      (select count(*) from crmDeals.dealChanges)::int as changes,
      (select max(updatedAt) from crmDeals.pipelines) as pipelineChangedAt,
      (select max(updatedAt) from crmDeals.stages) as stageChangedAt,
      (select max(updatedAt) from crmDeals.lossReasons) as reasonChangedAt,
      (select max(updatedAt) from crmDeals.deals) as dealChangedAt
  `.firstOrThrow();
}

/* Every function a browser can reach, under the action it passes to the
   authorize hook. */
function guarded(r: Rows): Record<CrmDealsAction, Calls> {
  return {
    [CrmDealsAction.Read]: {
      "board load": () => boardLoad(request(), RESPONSE),
      "deals load": () => dealsLoad(request(), RESPONSE),
      "deal load": () => dealLoad(request({ id: r.open.id }), RESPONSE),
      dealNames: () => dealNames([], []),
      dealOutcome: () => dealOutcome(r.won.id),
      companyChoices: () => companyChoices("harbor"),
      contactChoices: () => contactChoices("mira"),
    },

    [CrmDealsAction.ManageDeals]: {
      "new load": () => newLoad(request(), RESPONSE),
      createDeal: () => createDeal({ name: "Refused", stageId: r.made.first.id }),
      updateDeal: () => updateDeal(r.open.id, { name: "Renamed" }),
      moveDeal: () => moveDeal(r.open.id, r.made.second.id),
      winDeal: () => winDeal(r.open.id),
      loseDeal: () => loseDeal(r.open.id, r.why.id),
      reopenDeal: () => reopenDeal(r.won.id),
      "a card dropped on the board": () => openDealsView().update({ ...r.open, stageId: r.made.third.id, boardRank: 9 }),
    },

    [CrmDealsAction.ManagePipelines]: {
      "pipelines load": () => pipelinesLoad(request(), RESPONSE),
      "savePipeline adds": () => savePipeline({ name: unique("Refused") }),
      "savePipeline renames": () => savePipeline({ id: r.spare.pipeline.id, name: unique("Refused") }),
      archivePipeline: () => archivePipeline(r.spare.pipeline.id, true),
      deletePipeline: () => deletePipeline(r.spare.pipeline.id),
      "saveStage adds": () => saveStage({ pipelineId: r.made.pipeline.id, name: "Refused", winProbability: 1 }),
      "saveStage changes": () => saveStage({ id: r.made.third.id, pipelineId: r.made.pipeline.id, name: "Third", winProbability: 1 }),
      moveStage: () => moveStage(r.made.third.id, "up"),
      archiveStage: () => archiveStage(r.made.third.id, true),
      deleteStage: () => deleteStage(r.made.third.id),
      "saveLossReason adds": () => saveLossReason({ name: unique("Refused") }),
      "saveLossReason renames": () => saveLossReason({ id: r.unused.id, name: unique("Refused") }),
      moveLossReason: () => moveLossReason(r.unused.id, "up"),
      archiveLossReason: () => archiveLossReason(r.unused.id, true),
      deleteLossReason: () => deleteLossReason(r.unused.id),
    },

    [CrmDealsAction.Export]: {
      exportDeals: () => exportDeals(dealsQuery({})),
    },
  };
}

/* One call of each action that returns when the hook allows it. */
function allowedCalls(r: Rows): Record<CrmDealsAction, () => unknown> {
  return {
    [CrmDealsAction.Read]: () => dealLoad(request({ id: r.other.id }), RESPONSE),
    [CrmDealsAction.ManageDeals]: () => moveDeal(r.other.id, r.made.second.id),
    [CrmDealsAction.ManagePipelines]: () => saveStage({ pipelineId: r.spare.pipeline.id, name: "Fourth", winProbability: 90 }),
    [CrmDealsAction.Export]: () => exportDeals(dealsQuery({ stage: r.made.first.id })),
  };
}

/* Checks that a hook which refuses one action refuses every function of
   that action, and no function of another action. The calls are held as
   values, so they are awaited here by hand. */
async function refusesOnly(refused: CrmDealsAction): Promise<void> {
  allowOnly(ACTIONS.filter((action) => action !== refused));

  const made = rows();
  const before = counts();

  for (const [name, call] of Object.entries(guarded(made)[refused])) {
    const err = throws(call);

    assert(err instanceof ForbiddenError, `${name} threw ${err}`);
    equal(err.message, `refused ${CrmDealsAction[refused]}`);
  }

  equal(counts(), before, "nothing was written");

  const calls = allowedCalls(made);

  for (const action of ACTIONS) {
    if (action !== refused) {
      await calls[action]();
    }
  }
}

test("authorize", () => {
  test("a hook that refuses Read refuses every read and nothing else", () => refusesOnly(CrmDealsAction.Read));

  test("a hook that refuses ManageDeals refuses every change to a deal and nothing else", () => {
    return refusesOnly(CrmDealsAction.ManageDeals);
  });

  test("a hook that refuses ManagePipelines refuses every change to the lists and nothing else", () => {
    return refusesOnly(CrmDealsAction.ManagePipelines);
  });

  test("a hook that refuses Export refuses the export and nothing else", () => refusesOnly(CrmDealsAction.Export));

  test("with no hook every function refuses", () => {
    setUp();

    const made = rows();
    const before = counts();

    configure();

    for (const calls of Object.values(guarded(made))) {
      for (const [name, call] of Object.entries(calls)) {
        assert(throws(call) instanceof ForbiddenError, `${name} is refused with no hook`);
      }
    }

    equal(counts(), before, "nothing was written");
  });

  test("an async hook that refuses after a wait stops a function before it reads or writes", () => {
    setUp();

    const made = rows();
    const before = counts();

    setUp({
      authorize: async () => {
        await new Promise((done) => setTimeout(done, 5));

        return false;
      },
    });

    for (const calls of Object.values(guarded(made))) {
      for (const [name, call] of Object.entries(calls)) {
        assert(throws(call) instanceof ForbiddenError, `${name} waits for the hook`);
      }
    }

    equal(counts(), before, "nothing was written");
  });

  test("only true allows: nothing, false and any other answer refuse", () => {
    const answers: unknown[] = [undefined, null, false, 1, "yes", {}];

    for (const answer of answers) {
      setUp({ authorize: (() => answer) as never });
      assert(throws(() => pipelinesLoad(request(), RESPONSE)) instanceof ForbiddenError, `${String(answer)} refuses`);
      equal(allowed(CrmDealsAction.Read), false);
    }

    setUp({ authorize: async () => true });
    equal(pipelinesLoad(request(), RESPONSE).title, "Pipelines");
    equal(allowed(CrmDealsAction.Read), true);

    setUp({ authorize: async () => false });
    assert(throws(() => pipelinesLoad(request(), RESPONSE)) instanceof ForbiddenError);
  });

  test("an error the hook throws is thrown on unchanged", () => {
    setUp({
      authorize: () => {
        throw new AuthError();
      },
    });

    assert(throws(() => boardLoad(request(), RESPONSE)) instanceof AuthError);
    assert(throws(() => allowed(CrmDealsAction.Read)) instanceof AuthError, "allowed answers no only for a ForbiddenError");
  });

  test("the hook is told who asks and whose deal it is", () => {
    const asked: [CrmDealsAction, DealsRequest][] = [];

    const record = (action: CrmDealsAction, about: DealsRequest) => {
      asked.push([action, about]);

      return true;
    };

    setUp({ authorize: record });

    const made = pipeline();
    const bens = deal(made.first.id, { ownerUserId: BEN.id });
    const nobodys = deal(made.first.id, { ownerUserId: null });

    asked.length = 0;
    moveDeal(bens.id, made.second.id);
    equal(asked, [[CrmDealsAction.ManageDeals, { userId: ADA.id, ownerUserId: BEN.id }]]);

    asked.length = 0;
    winDeal(nobodys.id);
    equal(asked, [[CrmDealsAction.ManageDeals, { userId: ADA.id, ownerUserId: null }]]);

    asked.length = 0;
    createDeal({ name: "Mine", stageId: made.first.id });
    createDeal({ name: "Bens", stageId: made.first.id, ownerUserId: BEN.id });
    equal(asked.map((each) => each[1].ownerUserId), [ADA.id, BEN.id], "a new deal's owner");

    asked.length = 0;
    updateDeal(bens.id, { ownerUserId: ADA.id });
    equal(asked.map((each) => each[1].ownerUserId), [BEN.id, ADA.id], "a change of owner asks for both");

    asked.length = 0;
    dealLoad(request({ id: nobodys.id }), RESPONSE);
    equal(asked[0], [CrmDealsAction.Read, { userId: ADA.id, ownerUserId: null }]);

    asked.length = 0;
    boardLoad(request(), RESPONSE, { onlyOwner: BEN.id });
    dealsLoad(request(), RESPONSE, { onlyOwner: BEN.id });
    exportDeals(dealsQuery({ owner: BEN.id }));

    const limited = asked.filter((each) => each[0] !== CrmDealsAction.ManageDeals);

    // The table also asks whether to draw its export button.
    equal(limited.map((each) => each[0]), [CrmDealsAction.Read, CrmDealsAction.Read, CrmDealsAction.Export, CrmDealsAction.Export]);
    equal(limited.map((each) => each[1].ownerUserId), [BEN.id, BEN.id, BEN.id, BEN.id]);
  });

  test("a rep manages their own deals and a manager everyone's", () => {
    let me = BEN.id;

    // The hook an app would pass: Ada is the manager.
    setUp({
      currentUserId: () => me,
      authorize: (action, about) => about.userId === ADA.id || about.ownerUserId === about.userId,
    });

    const made = pipeline();
    const why = reason();
    const bens = deal(made.first.id, { ownerUserId: BEN.id });
    const adas = deal(made.first.id, { ownerUserId: ADA.id });

    equal(moveDeal(bens.id, made.second.id).stageId, made.second.id, "a rep moves their own deal");
    assert(throws(() => moveDeal(adas.id, made.second.id)) instanceof ForbiddenError, "and not another's");
    assert(throws(() => winDeal(adas.id)) instanceof ForbiddenError);
    assert(throws(() => dealOutcome(adas.id)) instanceof ForbiddenError, "a rep is not told how another's deal ended");
    equal(dealOutcome(bens.id), DealStatus.Open);
    assert(throws(() => loseDeal(adas.id, why.id)) instanceof ForbiddenError);
    assert(throws(() => updateDeal(adas.id, { amountCents: 1 })) instanceof ForbiddenError);
    assert(throws(() => updateDeal(bens.id, { ownerUserId: ADA.id })) instanceof ForbiddenError, "a rep does not hand a deal on");
    assert(throws(() => createDeal({ name: "For Ada", stageId: made.first.id, ownerUserId: ADA.id })) instanceof ForbiddenError);
    assert(throws(() => dealLoad(request({ id: adas.id }), RESPONSE, { onlyOwner: BEN.id })) instanceof Error, "another's deal is not shown");
    assert(throws(() => boardLoad(request(), RESPONSE)) instanceof ForbiddenError, "a board of everyone's deals is refused");
    assert(throws(() => exportDeals(dealsQuery({}))) instanceof ForbiddenError, "and so is an export of everyone's");
    equal(exportDeals(dealsQuery({ owner: BEN.id })).split("\r\n").length > 1, true);

    const board = boardLoad(request(), RESPONSE, { onlyOwner: BEN.id });
    const held = board.deals.toArray();

    assert(held.some((each) => each.id === bens.id), "a rep's board holds their own deal");
    assert(!held.some((each) => each.ownerUserId !== BEN.id), "and no one else's");
    equal(board.ownerLocked, true);

    const table = dealsLoad(request({}, { owner: ADA.id }), RESPONSE, { onlyOwner: BEN.id });

    assert(!table.deals.some((each) => each.ownerUserId !== BEN.id), "the table ignores another owner in the address");

    me = ADA.id;
    equal(moveDeal(bens.id, made.third.id).stageId, made.third.id, "a manager moves anyone's deal");
    equal(updateDeal(bens.id, { ownerUserId: ADA.id }).ownerUserId, ADA.id);
    equal(winDeal(adas.id).status, DealStatus.Won);
  });

  test("a card dropped through a rep's board cannot move another person's deal", () => {
    let me = BEN.id;

    setUp({
      currentUserId: () => me,
      authorize: (action, about) => about.userId === ADA.id || about.ownerUserId === about.userId,
    });

    const made = pipeline();
    const bens = deal(made.first.id, { ownerUserId: BEN.id });
    const adas = deal(made.first.id, { ownerUserId: ADA.id });
    const view = openDealsView(BEN.id);

    equal(view.update({ ...bens, stageId: made.second.id, boardRank: 3 }).stageId, made.second.id);

    const err = throws(() => view.update({ ...adas, stageId: made.second.id, boardRank: 4 }));

    assert(err instanceof Error, "a deal outside the rep's view is refused");
    equal(db.query<{ stageId: string }>`select stageId from crmDeals.deals where id = ${adas.id}`.firstOrThrow().stageId, made.first.id);

    const forged = throws(() => view.update({ ...adas, ownerUserId: BEN.id, stageId: made.second.id, boardRank: 4 }));

    assert(forged instanceof Error, "a forged owner is refused too");
    equal(db.query<{ stageId: string }>`select stageId from crmDeals.deals where id = ${adas.id}`.firstOrThrow().stageId, made.first.id);

    me = ADA.id;
    assert(throws(() => openDealsView().insert({ name: "Sneaked in" })) instanceof ForbiddenError, "nothing is added through a view");
    assert(throws(() => openDealsView().delete(bens)) instanceof ForbiddenError, "and nothing is deleted");
  });
});
