import { AuthError, ForbiddenError, NotFoundError, test, assert, equal, throws, db } from "@elements/app";
import { readFileSync, readdirSync } from "#fs";
import { CrmDealsHooks, allowed, configure } from "./configure";
import {
  companyChoices,
  contactChoices,
  createDeal,
  dealChangesView,
  dealHistory,
  dealNames,
  dealOutcome,
  dealView,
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
import { CrmDealsAction, DealStatus, DealsRequest, DealsScope } from "./models";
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
import { ADA, BEN, NO_ID, RESPONSE, allowOnly, deal, pipeline, reason, request, setUp, unique } from "./test-data";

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

/* A manager, Ada, and a rep, Ben, who is signed in, with the hook an app
   passes for them: Ada may do anything and Ben only what is about his own
   deals. Each has an open deal in the first stage of one pipeline, and
   there is a second pipeline. */
function reps() {
  setUp({
    currentUserId: () => BEN.id,
    authorize: (action, about) => about.userId === ADA.id || about.ownerUserId === about.userId,
  });

  const made = pipeline();

  return {
    made,
    other: pipeline(),
    why: reason(),
    adas: deal(made.first.id, { name: "Ada's", ownerUserId: ADA.id }),
    bens: deal(made.first.id, { name: "Ben's", ownerUserId: BEN.id }),
  };
}

/* A deal's row and its history as they are stored. updatedAt is in the
   row, so a write that set a field to the value it had is seen too. */
function stored(dealId: string): unknown {
  return [findDeal(dealId), dealHistory(dealId)];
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

/* The names of the `@rpc` functions in the package's source and of its page
   folders, read from the files, so a function added later and left out of
   guarded() fails the test that compares the two. */
function browserReachable(): string[] {
  const src = `${process.cwd()}/src`;
  const names: string[] = [];

  for (const file of readdirSync(src)) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) {
      continue;
    }

    const text = readFileSync(`${src}/${file}`, "utf8");

    for (const found of text.matchAll(/@rpc\b[^/]*\*\/\s*export (?:async )?function (\w+)/g)) {
      names.push(found[1]);
    }
  }

  for (const folder of readdirSync(`${src}/pages`)) {
    names.push(`${folder} load`);
  }

  return names.sort();
}

/* The hooks a signed-out visitor is tried against. The second is the hook
   this package's README showed before the package refused nobody itself: a
   visitor who is not a manager, compared with a deal nobody owns. */
const SIGNED_OUT_HOOKS: Record<string, CrmDealsHooks["authorize"]> = {
  "a hook that allows everything": () => true,
  "a hook that compares the owner with the user": (action, about) => {
    return action !== CrmDealsAction.ManagePipelines && about.ownerUserId === about.userId;
  },
};

test("authorize", () => {
  test("guarded() names every @rpc function and every page of the package", () => {
    setUp();

    const named = new Set<string>();

    for (const calls of Object.values(guarded(rows()))) {
      for (const name of Object.keys(calls)) {
        named.add(name.endsWith(" load") ? name : name.split(" ")[0]);
      }
    }

    named.delete("a");
    equal([...named].sort(), browserReachable());
  });

  test("signed out, every function refuses before the hook is asked and writes nothing", () => {
    for (const [hookName, hook] of Object.entries(SIGNED_OUT_HOOKS)) {
      setUp();

      const made = rows();
      const nobodys = deal(made.made.first.id, { name: "Nobody's", ownerUserId: null });
      const before = counts();
      let asked = 0;

      setUp({
        currentUserId: () => null,

        authorize: (action, about) => {
          asked += 1;

          return hook!(action, about);
        },
      });

      const calls: Calls = {
        "createDeal with no owner": () => createDeal({ name: "x", ownerUserId: null }),
        "updateDeal of a deal nobody owns": () => updateDeal(nobodys.id, { name: "Taken" }),
        "winDeal of a deal nobody owns": () => winDeal(nobodys.id),
        "dealOutcome of a deal nobody owns": () => dealOutcome(nobodys.id),
        "deal load of a deal nobody owns": () => dealLoad(request({ id: nobodys.id }), RESPONSE),
        "a card of a deal nobody owns": () => openDealsView().update({ ...nobodys, stageId: made.made.second.id, boardRank: 2 }),

        // An id no deal has is refused like one a deal has, so nobody learns which ids exist.
        "updateDeal of no deal": () => updateDeal(NO_ID, { name: "Taken" }),
        "moveDeal of no deal": () => moveDeal(NO_ID, made.made.second.id),
        "winDeal of no deal": () => winDeal(NO_ID),
        "dealOutcome of no deal": () => dealOutcome(NO_ID),
        "a card of no deal": () => openDealsView().update({ ...nobodys, id: NO_ID, boardRank: 2 }),
      };

      for (const group of Object.values(guarded(made))) {
        Object.assign(calls, group);
      }

      // Nobody is refused with the error of a missing sign-in, a 401.
      for (const [name, call] of Object.entries(calls)) {
        const err = throws(call);

        assert(err instanceof AuthError, `${hookName}: ${name} threw ${err}`);
        equal(err.message, new AuthError().message, name);
      }

      assert(throws(() => allowed(CrmDealsAction.Read)) instanceof AuthError, hookName);
      equal(asked, 0, `${hookName}: the hook is not asked about nobody`);
      equal(counts(), before, `${hookName}: nothing was written`);
    }
  });

  test("a user id that is not a text with characters is nobody", () => {
    const answers: unknown[] = [undefined, null, "", 0, false];

    for (const answer of answers) {
      setUp({ currentUserId: (() => answer) as never });
      assert(throws(() => boardLoad(request(), RESPONSE)) instanceof AuthError, `${String(answer)} is nobody`);
    }

    configure({}, { authorize: () => true });
    assert(throws(() => boardLoad(request(), RESPONSE)) instanceof AuthError, "no currentUserId hook is nobody");
  });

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

    configure({}, { currentUserId: () => ADA.id });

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
    equal(asked, [[CrmDealsAction.ManageDeals, { userId: ADA.id, ownerUserId: BEN.id, scope: DealsScope.One }]]);

    asked.length = 0;
    winDeal(nobodys.id);
    equal(asked, [[CrmDealsAction.ManageDeals, { userId: ADA.id, ownerUserId: null, scope: DealsScope.One }]]);

    asked.length = 0;
    createDeal({ name: "Mine", stageId: made.first.id });
    createDeal({ name: "Bens", stageId: made.first.id, ownerUserId: BEN.id });
    equal(asked.map((each) => each[1].ownerUserId), [ADA.id, BEN.id], "a new deal's owner");

    asked.length = 0;
    updateDeal(bens.id, { ownerUserId: ADA.id });
    equal(asked.map((each) => each[1].ownerUserId), [BEN.id, ADA.id], "a change of owner asks for both");

    asked.length = 0;
    dealLoad(request({ id: nobodys.id }), RESPONSE);
    equal(asked[0], [CrmDealsAction.Read, { userId: ADA.id, ownerUserId: null, scope: DealsScope.Many }], "the page is limited to no owner");
    equal(asked[1], [CrmDealsAction.Read, { userId: ADA.id, ownerUserId: null, scope: DealsScope.One }], "the deal has no owner");

    asked.length = 0;
    boardLoad(request(), RESPONSE, { onlyOwner: BEN.id });
    dealsLoad(request(), RESPONSE, { onlyOwner: BEN.id });
    exportDeals(dealsQuery({ owner: BEN.id }));

    const limited = asked.filter((each) => each[0] !== CrmDealsAction.ManageDeals);

    // The table also asks whether to draw its export button.
    equal(limited.map((each) => each[0]), [CrmDealsAction.Read, CrmDealsAction.Read, CrmDealsAction.Export, CrmDealsAction.Export]);
    equal(limited.map((each) => each[1].ownerUserId), [BEN.id, BEN.id, BEN.id, BEN.id]);
    equal(limited.map((each) => each[1].scope), [DealsScope.Many, DealsScope.Many, DealsScope.Many, DealsScope.Many]);
  });

  test("a rep who asks for everyone's deals is told apart from a rep who asks about a deal nobody owns", () => {
    const asked: [CrmDealsAction, DealsRequest][] = [];

    // A hook that lets a rep act on their own deals and on a deal nobody
    // owns, and lets only the manager, Ada, see everyone's.
    setUp({
      currentUserId: () => BEN.id,

      authorize: (action, about) => {
        asked.push([action, about]);

        if (about.userId === ADA.id || about.ownerUserId === about.userId) {
          return true;
        }

        return about.scope === DealsScope.One && about.ownerUserId === null;
      },
    });

    const made = pipeline();
    const nobodys = deal(made.first.id, { ownerUserId: null });

    asked.length = 0;
    equal(dealOutcome(nobodys.id), DealStatus.Open);
    equal(winDeal(nobodys.id).status, DealStatus.Won);

    equal(asked, [
      [CrmDealsAction.Read, { userId: BEN.id, ownerUserId: null, scope: DealsScope.One }],
      [CrmDealsAction.ManageDeals, { userId: BEN.id, ownerUserId: null, scope: DealsScope.One }],
    ]);

    asked.length = 0;
    assert(throws(() => exportDeals(dealsQuery({}))) instanceof ForbiddenError, "an export of everyone's deals");
    assert(throws(() => boardLoad(request(), RESPONSE)) instanceof ForbiddenError, "the board of everyone's deals");
    assert(throws(() => dealsLoad(request(), RESPONSE)) instanceof ForbiddenError, "the table of everyone's deals");

    equal(asked, [
      [CrmDealsAction.Export, { userId: BEN.id, ownerUserId: null, scope: DealsScope.Many }],
      [CrmDealsAction.Read, { userId: BEN.id, ownerUserId: null, scope: DealsScope.Many }],
      [CrmDealsAction.Read, { userId: BEN.id, ownerUserId: null, scope: DealsScope.Many }],
    ]);

    // The same rep reads the pages and the export limited to their own deals.
    boardLoad(request(), RESPONSE, { onlyOwner: BEN.id });
    exportDeals(dealsQuery({ owner: BEN.id }));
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

  test("a card a rep's browser forges as their own does not move another person's deal", () => {
    const r = reps();
    const before = stored(r.adas.id);

    // Ada's deal, sent with Ben's id as its owner so it passes for a row of Ben's view.
    const forged = { ...r.adas, ownerUserId: BEN.id, stageId: r.made.second.id, boardRank: 4 };
    const err = throws(() => openDealsView(BEN.id).update(forged));

    assert(err instanceof ForbiddenError, `the stored owner decides: ${err}`);
    equal(err.message, new ForbiddenError().message);
    equal(stored(r.adas.id), before, "stage, place, status, owner and history are as they were");

    const byId = throws(() => dealView(r.adas.id, BEN.id).update(forged));

    assert(byId instanceof ForbiddenError, `the view of one deal is the same: ${byId}`);
    equal(stored(r.adas.id), before);
  });

  test("a card dropped through a view changes the stage and the place and nothing else it carries", () => {
    const r = reps();
    const before = findDeal(r.bens.id);

    const moved = openDealsView(BEN.id).update({
      ...r.bens,
      stageId: r.made.second.id,
      boardRank: 7,
      amountCents: 1,
      name: "Renamed",
      lossNote: "Written by the card",
      pipelineId: r.other.pipeline.id,
    });

    const after = findDeal(r.bens.id);

    equal(moved.stageId, r.made.second.id);
    equal([after.stageId, after.boardRank], [r.made.second.id, 7]);
    equal(
      [after.amountCents, after.name, after.status, after.lossNote, after.ownerUserId, after.pipelineId],
      [before.amountCents, before.name, before.status, before.lossNote, before.ownerUserId, before.pipelineId],
    );

    // A deal a rep hands to the manager through the card stays the rep's.
    const kept = stored(r.bens.id);
    const handed = throws(() => openDealsView(BEN.id).update({ ...after, ownerUserId: ADA.id, stageId: r.made.third.id, boardRank: 1 }));

    if (handed instanceof Error) {
      equal(stored(r.bens.id), kept, "a card refused for its owner writes nothing");
    }

    equal(findDeal(r.bens.id).ownerUserId, BEN.id, "the owner is not written through a card");
  });

  test("a card or a move into a stage of another pipeline is refused", () => {
    const r = reps();
    const before = stored(r.bens.id);
    const card = throws(() => openDealsView(BEN.id).update({ ...r.bens, stageId: r.other.first.id, boardRank: 2 }));

    assert(card instanceof ForbiddenError, `a card: ${card}`);
    equal(card.message, new ForbiddenError().message);
    equal(stored(r.bens.id), before);

    // The pipeline the card names is the browser's word, so it changes nothing.
    const named = throws(() => {
      return openDealsView(BEN.id).update({ ...r.bens, pipelineId: r.other.pipeline.id, stageId: r.other.first.id, boardRank: 2 });
    });

    assert(named instanceof ForbiddenError, `a card that names the other pipeline: ${named}`);
    assert(throws(() => moveDeal(r.bens.id, r.other.first.id)) instanceof ForbiddenError, "moveDeal");
    equal(stored(r.bens.id), before);
    equal(moveDeal(r.bens.id, r.made.third.id).stageId, r.made.third.id, "a stage of its own pipeline is allowed");
  });

  test("nothing is added to or deleted from the deals through a rep's view", () => {
    const r = reps();
    const before = [stored(r.adas.id), stored(r.bens.id), counts()];
    const added = throws(() => openDealsView(BEN.id).insert({ name: "Sneaked in", stageId: r.made.first.id, ownerUserId: BEN.id }));
    const deleted = throws(() => openDealsView(BEN.id).delete({ ...r.adas, ownerUserId: BEN.id }));
    const own = throws(() => openDealsView(BEN.id).delete(r.bens));

    assert(added instanceof ForbiddenError, `insert: ${added}`);
    assert(deleted instanceof ForbiddenError, `delete of another's deal: ${deleted}`);
    assert(own instanceof ForbiddenError, `delete of their own: ${own}`);
    equal(added.message, new ForbiddenError().message);
    equal([stored(r.adas.id), stored(r.bens.id), counts()], before);
  });

  test("nothing is written to a deal's history through its view", () => {
    const r = reps();
    const row = dealHistory(r.adas.id)[0];
    const before = [stored(r.adas.id), stored(r.bens.id), counts()];
    const mine = dealChangesView(r.bens.id);

    // Ada's row of history, sent as a row of Ben's deal so it passes for one of the view.
    const forged = { ...row, dealId: r.bens.id, toStageId: r.made.third.id };
    const added = throws(() => mine.insert({ ...forged, id: undefined }));
    const changed = throws(() => mine.update(forged));
    const deleted = throws(() => mine.delete(forged));
    const own = throws(() => mine.delete(dealHistory(r.bens.id)[0]));

    assert(added instanceof ForbiddenError, `insert: ${added}`);
    assert(changed instanceof ForbiddenError, `update: ${changed}`);
    assert(deleted instanceof ForbiddenError, `delete: ${deleted}`);
    assert(own instanceof ForbiddenError, `delete of their own deal's row: ${own}`);
    equal(changed.message, new ForbiddenError().message);
    equal([stored(r.adas.id), stored(r.bens.id), counts()], before);
  });

  test("a rep's update, win, loss, reopening and move of another person's deal write nothing", () => {
    const r = reps();
    const won = recordWon(deal(r.made.first.id, { name: "Ada's won", ownerUserId: ADA.id }).id);
    const before = [stored(r.adas.id), stored(won.id)];

    const calls: Calls = {
      updateDeal: () => updateDeal(r.adas.id, { amountCents: 1, name: "Taken" }),
      "updateDeal that takes the deal": () => updateDeal(r.adas.id, { ownerUserId: BEN.id }),
      winDeal: () => winDeal(r.adas.id),
      loseDeal: () => loseDeal(r.adas.id, r.why.id),
      moveDeal: () => moveDeal(r.adas.id, r.made.second.id),
      reopenDeal: () => reopenDeal(won.id),
    };

    for (const [name, call] of Object.entries(calls)) {
      const err = throws(call);

      assert(err instanceof ForbiddenError, `${name} threw ${err}`);
      equal(err.message, new ForbiddenError().message, name);
    }

    equal([stored(r.adas.id), stored(won.id)], before);
  });

  test("a rep's table, export and deal page never hold another person's deal", () => {
    const r = reps();
    const limit = { onlyOwner: BEN.id };

    const queries: Record<string, string>[] = [{ q: "Ada's" }, { stage: r.made.first.id }, { owner: ADA.id }, { owner: "none" }, { status: "open" }];

    for (const query of queries) {
      const table = dealsLoad(request({}, query), RESPONSE, limit);

      assert(!table.deals.some((each) => each.id === r.adas.id), `the table with ${JSON.stringify(query)}`);
      assert(table.deals.every((each) => each.ownerUserId === BEN.id));
    }

    equal(dealsLoad(request({}, { q: "Ada's" }), RESPONSE, limit).total, 0);

    const file = exportDeals(dealsQuery({ owner: BEN.id }));

    assert(file.includes("Ben's") && !file.includes("Ada's"), "an export of the rep's deals");
    assert(!exportDeals({ ...dealsQuery({ q: "Ada's" }), owner: BEN.id }).includes("Ada's"), "a search does not widen it");
    assert(throws(() => exportDeals(dealsQuery({ owner: ADA.id }))) instanceof ForbiddenError, "an export of another person's");
    assert(throws(() => exportDeals(dealsQuery({ owner: "none" }))) instanceof ForbiddenError, "and of nobody's");
    assert(throws(() => exportDeals(dealsQuery({ q: "Ada's" }))) instanceof ForbiddenError, "and of everyone's");

    const page = throws(() => dealLoad(request({ id: r.adas.id }), RESPONSE, limit));

    assert(page instanceof NotFoundError, `the page of another's deal is not found: ${page}`);
    assert(throws(() => dealLoad(request({ id: r.adas.id }), RESPONSE)) instanceof ForbiddenError, "and is refused with no limit");
    assert(throws(() => dealOutcome(r.adas.id)) instanceof ForbiddenError);

    const mine = dealLoad(request({ id: r.bens.id }), RESPONSE, limit);

    equal(mine.deals.toArray().map((each) => each.id), [r.bens.id]);
    assert(mine.changes.toArray().every((each) => each.dealId === r.bens.id), "its history is its own");
    equal(dealView(r.adas.id, BEN.id).toArray(), [], "a view of another's deal limited to the rep holds nothing");
  });

  test("a refused person gets one answer for an id that names a row and an id that names none", () => {
    const r = reps();
    const won = recordWon(deal(r.made.first.id, { name: "Ada's won", ownerUserId: ADA.id }).id);
    const limit = { onlyOwner: BEN.id };
    const card = { stageId: r.made.second.id, boardRank: 4 };
    const stage = r.other.third.id;
    const pipelineId = r.other.pipeline.id;

    /* Every function a browser reaches that takes the id of a row, as Ben
       the rep calls it: the id of a stored row he is refused, the call, the
       error he gets, and whether a manager is told an unknown id is one. */
    const named: { name: string; stored: string; answer: string; unknown: boolean; call: (id: string) => unknown }[] = [
      { name: "deal load", stored: r.adas.id, answer: "ForbiddenError", unknown: true, call: (id) => dealLoad(request({ id }), RESPONSE) },
      {
        name: "deal load limited to the rep",
        stored: r.adas.id,
        answer: "NotFoundError",
        unknown: true,
        call: (id) => dealLoad(request({ id }), RESPONSE, limit),
      },
      { name: "dealOutcome", stored: r.adas.id, answer: "ForbiddenError", unknown: true, call: (id) => dealOutcome(id) },
      { name: "updateDeal", stored: r.adas.id, answer: "ForbiddenError", unknown: true, call: (id) => updateDeal(id, { name: "Taken" }) },
      { name: "moveDeal", stored: r.adas.id, answer: "ForbiddenError", unknown: true, call: (id) => moveDeal(id, r.made.second.id) },
      { name: "winDeal", stored: r.adas.id, answer: "ForbiddenError", unknown: true, call: (id) => winDeal(id) },
      { name: "loseDeal", stored: r.adas.id, answer: "ForbiddenError", unknown: true, call: (id) => loseDeal(id, r.why.id) },
      { name: "reopenDeal", stored: won.id, answer: "ForbiddenError", unknown: true, call: (id) => reopenDeal(id) },
      {
        name: "a card dropped on the rep's board",
        stored: r.adas.id,
        answer: "ForbiddenError",
        unknown: true,
        call: (id) => openDealsView(BEN.id).update({ ...r.adas, ...card, id, ownerUserId: BEN.id }),
      },
      {
        name: "savePipeline",
        stored: pipelineId,
        answer: "ForbiddenError",
        unknown: true,
        call: (id) => savePipeline({ id, name: unique("Taken") }),
      },
      { name: "archivePipeline", stored: pipelineId, answer: "ForbiddenError", unknown: false, call: (id) => archivePipeline(id, true) },
      { name: "deletePipeline", stored: pipelineId, answer: "ForbiddenError", unknown: false, call: (id) => deletePipeline(id) },
      {
        name: "saveStage",
        stored: stage,
        answer: "ForbiddenError",
        unknown: false,
        call: (id) => saveStage({ id, pipelineId, name: "Taken", winProbability: 1 }),
      },
      { name: "moveStage", stored: stage, answer: "ForbiddenError", unknown: false, call: (id) => moveStage(id, "up") },
      { name: "archiveStage", stored: stage, answer: "ForbiddenError", unknown: false, call: (id) => archiveStage(id, true) },
      { name: "deleteStage", stored: stage, answer: "ForbiddenError", unknown: false, call: (id) => deleteStage(id) },
      {
        name: "saveLossReason",
        stored: r.why.id,
        answer: "ForbiddenError",
        unknown: true,
        call: (id) => saveLossReason({ id, name: unique("Taken") }),
      },
      { name: "moveLossReason", stored: r.why.id, answer: "ForbiddenError", unknown: false, call: (id) => moveLossReason(id, "up") },
      { name: "archiveLossReason", stored: r.why.id, answer: "ForbiddenError", unknown: false, call: (id) => archiveLossReason(id, true) },
      { name: "deleteLossReason", stored: r.why.id, answer: "ForbiddenError", unknown: false, call: (id) => deleteLossReason(id) },
    ];

    // The table names every @rpc function and page that takes a row's id,
    // so one added later and left out fails here.
    const reached = new Set([
      "board load",
      "companyChoices",
      "contactChoices",
      "createDeal",
      "dealNames",
      "deals load",
      "exportDeals",
      "new load",
      "pipelines load",
    ]);

    for (const each of named) {
      if (!each.name.startsWith("a card")) {
        reached.add(each.name.startsWith("deal load") ? "deal load" : each.name);
      }
    }

    equal([...reached].sort(), browserReachable());

    /* What an answer tells a caller: the error's class, status and text. */
    const answer = (call: () => unknown): unknown[] => {
      const err = throws(call) as (Error & { status?: number }) | null;

      return [err?.constructor.name, err?.status, err?.message];
    };

    const before = counts();

    for (const each of named) {
      const stored = answer(() => each.call(each.stored));

      equal(stored[0], each.answer, `${each.name}, an id that names a row`);
      equal(answer(() => each.call(NO_ID)), stored, `${each.name}, an id that names no row`);
      equal(answer(() => each.call("not an id")), stored, `${each.name}, a text that is no id`);
    }

    equal(counts(), before, "nothing was written");

    // A manager is told the id names no row.
    setUp();

    for (const each of named.filter((one) => one.unknown)) {
      const err = throws(() => each.call(NO_ID));

      assert(err instanceof NotFoundError, `${each.name} threw ${err}`);
    }
  });
});
