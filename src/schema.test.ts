import { test, assert, equal, throws, db } from "@elements/app";
import { findDeal, recordDeal, recordLost, recordMove, recordWon } from "./deals";
import { DEAL_SOURCES, DEAL_STATUSES, DealSource, DealStatus } from "./models";
import { ADA, HARBOR, NO_ID, commitChecks, deal, pipeline, reason, setUp, unique } from "./test-data";

/* Each test writes rows with SQL the functions would refuse, so what is
   checked is the database's own constraint or trigger. */

function refused(write: () => unknown, named: string): void {
  const err = throws(write);

  assert(String(err.message).includes(named), `expected ${named}, got ${err}`);
}

/*
 * Each column that holds one of a list of values: the column, its check
 * constraint under the name Postgres stores, which is the migration's name
 * in snake_case, and the TypeScript enum that is the list.
 */
const VALUE_COLUMNS = [
  {
    column: "crmDeals.deals.status",
    constraint: "deals_status_check",
    values: Object.values(DealStatus) as string[],
  },
  {
    column: "crmDeals.deals.source",
    constraint: "deals_source_check",
    values: Object.values(DealSource) as string[],
  },
  {
    column: "crmDeals.dealChanges.fromStatus",
    constraint: "deal_changes_from_status_check",
    values: Object.values(DealStatus) as string[],
  },
  {
    column: "crmDeals.dealChanges.toStatus",
    constraint: "deal_changes_to_status_check",
    values: Object.values(DealStatus) as string[],
  },
];

/*
 * The values each check constraint of the package's tables allows, by the
 * constraint's stored name, in the order the migration lists them. The
 * tables are named in the query, because Elements converts a name written
 * in the SQL and passes a ${} value as it is.
 */
function allowedValues(): Record<string, string[]> {
  const rows = db.query<{ name: string; definition: string }>`
    select
      held.conname as name,
      pg_get_constraintdef(held.oid) as definition
    from pg_constraint as held
    where
      held.contype = 'c'
      and held.conrelid in (
        'crmDeals.deals'::regclass,
        'crmDeals.dealChanges'::regclass
      )
  `.all();

  const allowed: Record<string, string[]> = {};

  for (const row of rows) {
    allowed[row.name] = [...row.definition.matchAll(/'((?:[^']|'')*)'::text/g)].map((found) => found[1]);
  }

  return allowed;
}

test("schema", () => {
  test("each check constraint allows exactly the values of its TypeScript enum", () => {
    const constraints = allowedValues();

    for (const each of VALUE_COLUMNS) {
      const allowed = constraints[each.constraint] ?? [];
      const where = `${each.column} (${each.constraint})`;

      for (const value of each.values) {
        equal(allowed.includes(value), true, `${where} does not allow "${value}", a value of the enum`);
      }

      for (const value of allowed) {
        equal(each.values.includes(value), true, `${where} allows "${value}", which the enum does not have`);
      }

      equal(allowed, each.values, `${where} lists its values in another order than the enum`);
    }
  });

  test("every deal status is stored and read back as its enum member", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const open = deal(made.first.id);
    const won = recordWon(deal(made.first.id).id);
    const lost = recordLost(deal(made.first.id).id, why.id);

    equal(findDeal(open.id).status, DealStatus.Open);
    equal(findDeal(won.id).status, DealStatus.Won);
    equal(findDeal(lost.id).status, DealStatus.Lost);
    equal(Object.values(DealStatus), DEAL_STATUSES);
  });

  test("every deal source is stored and read back as its enum member", () => {
    setUp();

    const made = pipeline();

    for (const source of DEAL_SOURCES) {
      equal(findDeal(deal(made.first.id, { source }).id).source, source);
    }

    equal(Object.values(DealSource), DEAL_SOURCES);
  });

  test("a status or a source outside its list is refused by the database", () => {
    setUp();

    const added = deal(pipeline().first.id);

    refused(() => db.query`
      update crmDeals.deals
      set
        status = 'stalled',
        closedOn = '2026-12-24'
      where id = ${added.id}
    `, "deals_status_check");

    refused(() => db.query`
      update crmDeals.deals
      set source = 'rumor'
      where id = ${added.id}
    `, "deals_source_check");
  });

  test("a pipeline needs a name no other pipeline has, and a place from 1", () => {
    setUp();

    const made = pipeline();

    refused(() => db.query`
      insert into crmDeals.pipelines (
        name,
        position
      ) values (
        '  ',
        50
      )
    `, "pipelines_name_given");

    refused(() => db.query`
      insert into crmDeals.pipelines (
        name,
        position
      ) values (
        ${made.pipeline.name.toUpperCase()},
        50
      )
    `, "pipelines_name");

    refused(() => db.query`
      update crmDeals.pipelines
      set position = 0
      where id = ${made.pipeline.id}
    `, "pipelines_position");
  });

  test("a stage needs a name, a place from 1 and a win probability from 0 to 100", () => {
    setUp();

    const made = pipeline();

    refused(() => db.query`
      update crmDeals.stages
      set name = ''
      where id = ${made.first.id}
    `, "stages_name_given");

    refused(() => db.query`
      update crmDeals.stages
      set position = 0
      where id = ${made.first.id}
    `, "stages_position");

    refused(() => db.query`
      update crmDeals.stages
      set winProbability = 101
      where id = ${made.first.id}
    `, "stages_win_probability");

    refused(() => db.query`
      update crmDeals.stages
      set winProbability = -1
      where id = ${made.first.id}
    `, "stages_win_probability");

    refused(() => db.query`
      update crmDeals.stages
      set name = 'FIRST'
      where id = ${made.second.id}
    `, "stages_pipeline_name");
  });

  test("two stages of a pipeline cannot share a place when the transaction ends", () => {
    setUp();

    const made = pipeline();

    db.query`
      update crmDeals.stages
      set position = ${made.second.position}
      where id = ${made.first.id}
    `;

    refused(() => commitChecks(), "stages_pipeline_position");
  });

  test("two stages of a pipeline can trade places in one transaction", () => {
    setUp();

    const made = pipeline();

    db.query`
      update crmDeals.stages
      set position = case when id = ${made.first.id} then ${made.second.position}::int else ${made.first.position}::int end
      where id in (${made.first.id}, ${made.second.id})
    `;

    commitChecks();
  });

  test("a loss reason needs a name no other reason has, and a place from 1", () => {
    setUp();

    const why = reason();

    refused(() => db.query`
      update crmDeals.lossReasons
      set name = ' '
      where id = ${why.id}
    `, "loss_reasons_name_given");

    refused(() => db.query`
      insert into crmDeals.lossReasons (
        name,
        position
      ) values (
        ${why.name.toUpperCase()},
        90
      )
    `, "loss_reasons_name");

    refused(() => db.query`
      update crmDeals.lossReasons
      set position = 0
      where id = ${why.id}
    `, "loss_reasons_position");
  });

  test("a deal needs a name and an amount of zero or more", () => {
    setUp();

    const added = deal(pipeline().first.id);

    refused(() => db.query`
      update crmDeals.deals
      set name = '  '
      where id = ${added.id}
    `, "deals_name_given");

    refused(() => db.query`
      update crmDeals.deals
      set amountCents = -1
      where id = ${added.id}
    `, "deals_amount");

    db.query`
      update crmDeals.deals
      set amountCents = 0
      where id = ${added.id}
    `;

    equal(findDeal(added.id).amountCents, 0);
  });

  test("a deal's company and contact are an id or a typed name, never both, and a typed name is not empty", () => {
    setUp();

    const added = deal(pipeline().first.id);

    refused(() => db.query`
      update crmDeals.deals
      set
        companyId = ${HARBOR.id},
        companyName = 'Harbor Dental'
      where id = ${added.id}
    `, "deals_company");

    refused(() => db.query`
      update crmDeals.deals
      set companyName = ' '
      where id = ${added.id}
    `, "deals_company_name_given");

    refused(() => db.query`
      update crmDeals.deals
      set
        contactId = ${NO_ID},
        contactName = 'Sam'
      where id = ${added.id}
    `, "deals_contact");

    refused(() => db.query`
      update crmDeals.deals
      set contactName = ''
      where id = ${added.id}
    `, "deals_contact_name_given");
  });

  test("a deal has a closed day exactly when it is won or lost", () => {
    setUp();

    const added = deal(pipeline().first.id);

    refused(() => db.query`
      update crmDeals.deals
      set closedOn = '2026-12-24'
      where id = ${added.id}
    `, "deals_closed");

    refused(() => db.query`
      update crmDeals.deals
      set status = 'won'
      where id = ${added.id}
    `, "deals_closed");
  });

  test("a lost deal has a reason, and only a lost deal has a reason or a note", () => {
    setUp();

    const why = reason();
    const added = deal(pipeline().first.id);

    refused(() => db.query`
      update crmDeals.deals
      set
        status = 'lost',
        closedOn = '2026-12-24'
      where id = ${added.id}
    `, "deals_loss_reason");

    refused(() => db.query`
      update crmDeals.deals
      set lossReasonId = ${why.id}
      where id = ${added.id}
    `, "deals_loss_reason");

    refused(() => db.query`
      update crmDeals.deals
      set lossNote = 'Too early'
      where id = ${added.id}
    `, "deals_loss_note");

    const lost = recordLost(added.id, why.id);

    refused(() => db.query`
      update crmDeals.deals
      set lossNote = ''
      where id = ${lost.id}
    `, "deals_loss_note_given");
  });

  test("a stage with a deal, and a loss reason a deal was lost for, cannot be deleted", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const added = deal(made.first.id);

    recordLost(added.id, why.id);

    refused(() => db.query`
      delete from crmDeals.stages
      where id = ${made.first.id}
    `, "stage_id");

    refused(() => db.query`
      delete from crmDeals.lossReasons
      where id = ${why.id}
    `, "loss_reason_id");
  });

  test("a stage a deal has left cannot be deleted, because the history names it", () => {
    setUp();

    const made = pipeline();
    const added = deal(made.first.id);

    recordMove(added.id, made.second.id);

    refused(() => db.query`
      delete from crmDeals.stages
      where id = ${made.first.id}
    `, "stage_id");
  });

  test("a row of history has both from fields or neither, and records a change", () => {
    setUp();

    const made = pipeline();
    const added = deal(made.first.id);

    refused(() => db.query`
      insert into crmDeals.dealChanges (
        dealId,
        fromStageId,
        toStageId,
        toStatus
      ) values (
        ${added.id},
        ${made.first.id},
        ${made.second.id},
        'open'
      )
    `, "deal_changes_from");

    refused(() => db.query`
      insert into crmDeals.dealChanges (
        dealId,
        fromStageId,
        fromStatus,
        toStageId,
        toStatus
      ) values (
        ${added.id},
        ${made.first.id},
        'open',
        ${made.first.id},
        'open'
      )
    `, "deal_changes_changed");
  });

  test("a deal written with no history is refused when the transaction ends", () => {
    setUp();

    const made = pipeline();

    db.query`
      insert into crmDeals.deals (
        name,
        stageId,
        boardRank
      ) values (
        ${unique("No history")},
        ${made.first.id},
        0
      )
    `;

    refused(() => commitChecks(), "does not end at its stage and status");
  });

  test("a deal moved with no row of history is refused when the transaction ends", () => {
    setUp();

    const made = pipeline();
    const added = deal(made.first.id);

    commitChecks();

    db.query`
      update crmDeals.deals
      set stageId = ${made.second.id}
      where id = ${added.id}
    `;

    refused(() => commitChecks(), "does not end at its stage and status");
  });

  test("a row of history that does not start where the one before it ended is refused", () => {
    setUp();

    const made = pipeline();
    const added = deal(made.first.id);

    db.query`
      insert into crmDeals.dealChanges (
        dealId,
        changedByUserId,
        fromStageId,
        fromStatus,
        toStageId,
        toStatus
      ) values (
        ${added.id},
        ${ADA.id},
        ${made.second.id},
        'open',
        ${made.first.id},
        'open'
      )
    `;

    refused(() => commitChecks(), "is not one chain of changes");
  });

  test("a deleted row of history is refused, and a deleted deal takes its history with it", () => {
    setUp();

    const made = pipeline();
    const kept = deal(made.first.id);
    const gone = recordDeal({ name: "Gone", stageId: made.first.id });

    recordMove(gone.id, made.second.id);

    db.query`
      delete from crmDeals.deals
      where id = ${gone.id}
    `;

    commitChecks();
    equal(db.query`select 1 from crmDeals.dealChanges where dealId = ${gone.id}`.length, 0);

    db.query`
      delete from crmDeals.dealChanges
      where dealId = ${kept.id}
    `;

    refused(() => commitChecks(), "does not end at its stage and status");
  });
});
