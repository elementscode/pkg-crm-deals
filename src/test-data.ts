import { ForbiddenError, Request, Response, db } from "@elements/app";
import { CrmDealsHooks, CrmDealsOptions, configure } from "./configure";
import { recordDeal } from "./deals";
import { CrmDealsAction, Deal, DealsRequest, LossReason, NewDeal, Person, Pipeline, Stage } from "./models";
import { recordLossReason, recordPipeline, recordStage } from "./pipelines";

/* Invented people and directory entries for the tests. The ids are fixed so
   a test can name them. */
export const ADA: Person = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Ada Park" };

export const BEN: Person = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Ben Ortiz" };

export const HARBOR = { id: "11111111-1111-4111-8111-111111111111", name: "Harbor Dental" };

export const NORTHWIND = { id: "22222222-2222-4222-8222-222222222222", name: "Northwind Supply" };

export const MIRA = { id: "33333333-3333-4333-8333-333333333333", name: "Mira Chen" };

export const NO_ID = "00000000-0000-4000-8000-000000000000";

/* A response nothing reads. */
export const RESPONSE = {} as unknown as Response;

/** A request with route params and a query, as a load function reads it. */
export function request(params: Record<string, string> = {}, query: Record<string, string> = {}): Request {
  return { params, query } as unknown as Request;
}

/**
 * Configures the package as an app would: every action allowed, two people,
 * a company and a contact directory, and Ada signed in. `fns` replaces
 * hooks.
 */
export function setUp(fns: CrmDealsHooks = {}, opts: CrmDealsOptions = {}): void {
  configure(opts, {
    authorize: () => true,
    currentUserId: () => ADA.id,
    users: () => [ADA, BEN],
    companies: (query) => {
      return [HARBOR, NORTHWIND].filter((company) => {
        return query.ids ? query.ids.includes(company.id) : company.name.toLowerCase().includes(query.search ?? "");
      });
    },
    contacts: (query) => {
      return [MIRA].filter((contact) => {
        return query.ids ? query.ids.includes(contact.id) : contact.name.toLowerCase().includes(query.search ?? "");
      });
    },
    ...fns,
  });
}

/** Configures the package with a hook that allows only the actions named. */
export function allowOnly(actions: CrmDealsAction[], fns: CrmDealsHooks = {}): void {
  setUp({
    authorize: (action: CrmDealsAction, about: DealsRequest) => {
      if (!actions.includes(action)) {
        throw new ForbiddenError(`refused ${CrmDealsAction[action]}`);
      }

      return true;
    },
    ...fns,
  });
}

let made = 0;

/* A text no other call of a test file gets, for a name that must be unique. */
export function unique(text: string): string {
  made += 1;

  return `${text} ${Date.now()}-${made}`;
}

/** A pipeline of a test's own with three stages: First 20, Second 50, Third 80. */
export function pipeline(): { pipeline: Pipeline; first: Stage; second: Stage; third: Stage } {
  const added = recordPipeline(unique("Pipeline"));

  return {
    pipeline: added,
    first: recordStage({ pipelineId: added.id, name: "First", winProbability: 20 }),
    second: recordStage({ pipelineId: added.id, name: "Second", winProbability: 50 }),
    third: recordStage({ pipelineId: added.id, name: "Third", winProbability: 80 }),
  };
}

/** A loss reason of a test's own. */
export function reason(): LossReason {
  return recordLossReason(unique("Reason"));
}

/** A deal of Ada's in a stage. */
export function deal(stageId: string, input: Partial<NewDeal> = {}): Deal {
  return recordDeal({ name: "Fleet contract", amountCents: 1200000, stageId, ownerUserId: ADA.id, ...input }, { userId: ADA.id });
}

/* Runs the checks that wait for the end of a transaction now, as a commit
   would. */
export function commitChecks(): void {
  db.query`set constraints all immediate`;
  db.query`set constraints all deferred`;
}
