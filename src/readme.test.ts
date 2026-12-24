import { AuthError, ForbiddenError, test, assert, equal, throws } from "@elements/app";
import { CrmDealsHooks } from "./configure";
import { createDeal, dealOutcome, moveDeal, winDeal } from "./deals";
import { dealsQuery, exportDeals } from "./listing";
import { CrmDealsAction, DealStatus } from "./models";
import boardLoad from "./pages/board";
import pipelinesLoad from "./pages/pipelines";
import { ADA, BEN, RESPONSE, deal, pipeline, request, setUp } from "./test-data";

/* Who is signed in, with the roles the app's users table gives them. */
let me: { id: string; roles: string[] } | undefined;

/* The two functions of `@elements/auth` the README's hooks call, with the
   same signatures, over the user of this file. The package does not depend
   on `@elements/auth`, so the tests stand in for it. */
const auth = {
  currentUser: () => me,

  requireRoles: (roles: string[]) => {
    if (me === undefined) {
      throw new AuthError();
    }

    if (!roles.every((role) => me!.roles.includes(role))) {
      throw new ForbiddenError();
    }

    return me;
  },
};

/* The hooks of the README's Setup, as the README prints them, so the build
   type checks them and the tests run them. */
const SETUP: CrmDealsHooks = {
  authorize: (action) => {
    switch (action) {
      case CrmDealsAction.Read:
      case CrmDealsAction.ManageDeals:
      case CrmDealsAction.Export:
        auth.requireRoles(["staff"]);

        return true;

      case CrmDealsAction.ManagePipelines:
        auth.requireRoles(["owner"]);

        return true;

      default:
        return false;
    }
  },
  currentUserId: () => auth.currentUser()?.id ?? null,
};

/* The hooks of the README's Hooks section, as the README prints them. */
const BY_OWNER: CrmDealsHooks = {
  authorize: (action, about) => {
    const user = auth.requireRoles(["staff"]);
    const manager = user.roles.includes("manager");

    switch (action) {
      case CrmDealsAction.Read:
      case CrmDealsAction.ManageDeals:
      case CrmDealsAction.Export:
        return manager || about.ownerUserId === user.id;

      case CrmDealsAction.ManagePipelines:
        return manager;

      default:
        return false;
    }
  },
  currentUserId: () => auth.currentUser()?.id ?? null,
};

test("readme", () => {
  test("the setup's hook refuses a visitor and a user with no role, and gives staff the deals and an owner the pipelines", () => {
    me = { id: ADA.id, roles: ["staff", "owner"] };
    setUp(SETUP);

    const made = pipeline();
    const open = deal(made.first.id, { ownerUserId: null });

    equal(pipelinesLoad(request(), RESPONSE).title, "Pipelines");

    me = { id: BEN.id, roles: ["staff"] };
    equal(boardLoad(request(), RESPONSE).title, "Pipeline");
    equal(moveDeal(open.id, made.second.id).stageId, made.second.id);
    assert(exportDeals(dealsQuery({})).length > 0);
    assert(throws(() => pipelinesLoad(request(), RESPONSE)) instanceof ForbiddenError, "staff do not manage the pipelines");

    for (const visitor of [undefined, { id: BEN.id, roles: [] }]) {
      me = visitor;

      const calls: Record<string, () => unknown> = {
        board: () => boardLoad(request(), RESPONSE),
        pipelines: () => pipelinesLoad(request(), RESPONSE),
        exportDeals: () => exportDeals(dealsQuery({})),
        createDeal: () => createDeal({ name: "x", ownerUserId: null }),
        winDeal: () => winDeal(open.id),
        dealOutcome: () => dealOutcome(open.id),
      };

      for (const [name, call] of Object.entries(calls)) {
        // A visitor is refused with a 401 and a user with no role with a 403.
        assert(throws(call) instanceof (visitor ? ForbiddenError : AuthError), `${name} for ${visitor ? "a user with no role" : "a visitor"}`);
      }
    }
  });

  test("the hook by owner refuses a visitor everything, gives a rep their own deals and a manager everyone's", () => {
    me = { id: ADA.id, roles: ["staff", "manager"] };
    setUp(BY_OWNER);

    const made = pipeline();
    const adas = deal(made.first.id, { ownerUserId: ADA.id });
    const bens = deal(made.first.id, { ownerUserId: BEN.id });
    const nobodys = deal(made.first.id, { ownerUserId: null });

    equal(boardLoad(request(), RESPONSE).title, "Pipeline");
    equal(dealOutcome(nobodys.id), DealStatus.Open);

    me = { id: BEN.id, roles: ["staff"] };
    equal(moveDeal(bens.id, made.second.id).stageId, made.second.id);
    equal(boardLoad(request(), RESPONSE, { onlyOwner: BEN.id }).ownerLocked, true);
    assert(throws(() => boardLoad(request(), RESPONSE)) instanceof ForbiddenError, "a rep and everyone's board");
    assert(throws(() => winDeal(adas.id)) instanceof ForbiddenError, "a rep and another's deal");
    assert(throws(() => winDeal(nobodys.id)) instanceof ForbiddenError, "a rep and a deal nobody owns");
    assert(throws(() => pipelinesLoad(request(), RESPONSE)) instanceof ForbiddenError, "a rep and the pipelines");

    for (const visitor of [undefined, { id: BEN.id, roles: [] }]) {
      me = visitor;

      const calls: Record<string, () => unknown> = {
        board: () => boardLoad(request(), RESPONSE),
        "a board limited to an owner": () => boardLoad(request(), RESPONSE, { onlyOwner: BEN.id }),
        exportDeals: () => exportDeals(dealsQuery({})),
        createDeal: () => createDeal({ name: "x", ownerUserId: null }),
        "createDeal with no owner named": () => createDeal({ name: "x" }),
        winDeal: () => winDeal(nobodys.id),
        dealOutcome: () => dealOutcome(nobodys.id),
      };

      for (const [name, call] of Object.entries(calls)) {
        // A visitor is refused with a 401 and a user with no role with a 403.
        assert(throws(call) instanceof (visitor ? ForbiddenError : AuthError), `${name} for ${visitor ? "a user with no role" : "a visitor"}`);
      }
    }
  });
});
