import { NotFoundError, Sql, ValidationError, db, sql } from "@elements/app";
import { checkedId, checkedName } from "./checks";
import { authorize } from "./configure";
import {
  CrmDealsAction,
  DealStatus,
  LossReason,
  LossReasonWithCount,
  Pipeline,
  Stage,
  StageWithCounts,
} from "./models";

/** A pipeline with its stages in order, the archived ones last. */
export interface PipelineWithStages extends Pipeline {
  stages: StageWithCounts[];
}

/** Everything the pipelines page manages. */
export interface PipelineSettings {
  pipelines: PipelineWithStages[];
  lossReasons: LossReasonWithCount[];
}

/** Which way a row of a managed list moves. */
export type Direction = "up" | "down";

/** A stage to add, or with an id, the changes to a stage. */
export interface StageInput {
  id?: string;
  pipelineId: string;
  name: string;
  winProbability: number;
}

function stageColumns(): Sql {
  return sql`
    s.id,
    s.createdAt,
    s.updatedAt,
    s.pipelineId,
    s.name,
    s.position,
    s.winProbability,
    s.archivedAt
  `;
}

/**
 * The pipelines in order, the archived ones last.
 *
 * @server
 */
export function listPipelines(): Pipeline[] {
  return db.query<Pipeline>`
    select
      p.id,
      p.createdAt,
      p.updatedAt,
      p.name,
      p.position,
      p.archivedAt
    from crmDeals.pipelines p
    order by
      p.archivedAt is not null,
      p.position,
      p.id
  `.all();
}

/**
 * The stages of every pipeline, or of one, in order, the archived ones
 * last, each with how many deals are in it.
 *
 * @server
 */
export function listStages(pipelineId?: string): StageWithCounts[] {
  const where = pipelineId === undefined
    ? sql`true`
    : sql`s.pipelineId = ${checkedId(pipelineId, "A pipeline")}`;

  return listStagesWhere(where);
}

/**
 * The loss reasons in order, the archived ones last, each with how many
 * deals were lost for it.
 *
 * @server
 */
export function listLossReasons(): LossReasonWithCount[] {
  return db.query<LossReasonWithCount>`
    select
      r.id,
      r.createdAt,
      r.updatedAt,
      r.name,
      r.position,
      r.archivedAt,
      (
        select count(*)
        from crmDeals.deals d
        where d.lossReasonId = r.id
      )::int as deals
    from crmDeals.lossReasons r
    order by
      r.archivedAt is not null,
      r.position,
      r.id
  `.all();
}

/**
 * The pipelines with their stages, and the loss reasons.
 *
 * @server
 */
export function pipelineSettings(): PipelineSettings {
  const stages = listStages();

  return {
    pipelines: listPipelines().map((pipeline) => {
      return { ...pipeline, stages: stages.filter((stage) => stage.pipelineId === pipeline.id) };
    }),
    lossReasons: listLossReasons(),
  };
}

/* Refuses a name another row of the same list has, whatever its capitals.
   rows is the list as a from clause that names it `t`, and exceptId the row
   being renamed. The database holds the same rule with a unique index. */
function refuseTaken(rows: Sql, name: string, exceptId: string | null, what: string): void {
  const taken = db.query<{ id: string }>`
    select t.id
    from ${rows}
    where
      lower(t.name) = lower(${name})
      and t.id is distinct from ${exceptId}::uuid
    limit 1
  `;

  if (!taken.empty()) {
    throw new ValidationError(`Another ${what} has that name.`);
  }
}

function stagesOf(pipelineId: string): Sql {
  return sql`(select id, name from crmDeals.stages where pipelineId = ${pipelineId}) t`;
}

/**
 * Adds a pipeline at the end of the list, with no access check.
 *
 * @server
 */
export function recordPipeline(name: string): Pipeline {
  const given = checkedName(name, "A pipeline");

  refuseTaken(sql`crmDeals.pipelines t`, given, null, "pipeline");

  return db.query<Pipeline>`
    insert into crmDeals.pipelines (
      name,
      position
    ) values (
      ${given},
      (select coalesce(max(position), 0) + 1 from crmDeals.pipelines)
    )
    returning
      id,
      createdAt,
      updatedAt,
      name,
      position,
      archivedAt
  `.firstOrThrow();
}

function checkedProbability(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100) {
    throw new ValidationError("A win probability is a whole number from 0 to 100.");
  }

  return value;
}

/**
 * Adds a stage at the end of a pipeline, with no access check.
 *
 * @server
 */
export function recordStage(input: StageInput): Stage {
  const name = checkedName(input.name, "A stage");
  const winProbability = checkedProbability(input.winProbability);
  const pipelineId = checkedId(input.pipelineId, "A stage's pipeline");

  refuseTaken(stagesOf(pipelineId), name, null, "stage of this pipeline");

  return db.query<Stage>`
    insert into crmDeals.stages as s (
      pipelineId,
      name,
      position,
      winProbability
    ) values (
      ${pipelineId},
      ${name},
      (select coalesce(max(position), 0) + 1 from crmDeals.stages where pipelineId = ${pipelineId}),
      ${winProbability}::int
    )
    returning ${stageColumns()}
  `.firstOrThrow();
}

/**
 * Adds a loss reason at the end of the list, with no access check.
 *
 * @server
 */
export function recordLossReason(name: string): LossReason {
  const given = checkedName(name, "A loss reason");

  refuseTaken(sql`crmDeals.lossReasons t`, given, null, "loss reason");

  return db.query<LossReason>`
    insert into crmDeals.lossReasons (
      name,
      position
    ) values (
      ${given},
      (select coalesce(max(position), 0) + 1 from crmDeals.lossReasons)
    )
    returning
      id,
      createdAt,
      updatedAt,
      name,
      position,
      archivedAt
  `.firstOrThrow();
}

/**
 * Adds a pipeline, or with an id renames it.
 *
 * @rpc
 */
export function savePipeline(input: { id?: string; name: string }): PipelineSettings {
  // The id is read once, here, and a value that is not an id is refused
  // before the hook is asked.
  const pipelineId = input.id === undefined ? undefined : checkedId(input.id, "A pipeline");

  authorize(CrmDealsAction.ManagePipelines);

  if (pipelineId === undefined) {
    recordPipeline(input.name);

    return pipelineSettings();
  }

  const name = checkedName(input.name, "A pipeline");

  refuseTaken(sql`crmDeals.pipelines t`, name, pipelineId, "pipeline");

  const renamed = db.query<{ id: string }>`
    update crmDeals.pipelines
    set name = ${name}
    where id = ${pipelineId}
    returning id
  `;

  if (renamed.empty()) {
    throw new NotFoundError("No pipeline has that id.");
  }

  return pipelineSettings();
}

/* How many pipelines are not archived, other than one. */
function otherActivePipelines(id: string): number {
  return db.query<{ others: number }>`
    select count(*)::int as others
    from crmDeals.pipelines p
    where
      p.archivedAt is null
      and p.id <> ${id}
  `.firstOrThrow().others;
}

/**
 * Archives a pipeline, or with archived false brings it back. An archived
 * pipeline takes no new deal. The last pipeline in use stays, and so does a
 * pipeline with open deals.
 *
 * @rpc
 */
export function archivePipeline(id: string, archived: boolean): PipelineSettings {
  const pipelineId = checkedId(id, "A pipeline");

  authorize(CrmDealsAction.ManagePipelines);

  db.tx(() => {
    if (archived && otherActivePipelines(pipelineId) === 0) {
      throw new ValidationError("This is the only pipeline in use. Add another before archiving it.");
    }

    const open = listStages(pipelineId).reduce((sum, stage) => sum + stage.openDeals, 0);

    if (archived && open > 0) {
      throw new ValidationError(`This pipeline has ${open} open ${open === 1 ? "deal" : "deals"}. Close or move them first.`);
    }

    db.query`
      update crmDeals.pipelines
      set archivedAt = case when ${archived}::boolean then coalesce(archivedAt, now()) end
      where id = ${pipelineId}
    `;
  });

  return pipelineSettings();
}

/**
 * Deletes a pipeline and its stages. A pipeline that ever held a deal is
 * archived instead, and the last pipeline in use stays.
 *
 * @rpc
 */
export function deletePipeline(id: string): PipelineSettings {
  const pipelineId = checkedId(id, "A pipeline");

  authorize(CrmDealsAction.ManagePipelines);

  db.tx(() => {
    const stages = listStages(pipelineId);

    if (stages.some((stage) => stage.deals > 0) || stageHistoryCount(stages.map((stage) => stage.id)) > 0) {
      throw new ValidationError("This pipeline has held deals, so it cannot be deleted. Archive it instead.");
    }

    if (otherActivePipelines(pipelineId) === 0) {
      throw new ValidationError("This is the only pipeline in use. Add another before deleting it.");
    }

    db.query`
      delete from crmDeals.pipelines
      where id = ${pipelineId}
    `;
  });

  return pipelineSettings();
}

/* How many rows of history name any of the stages. */
function stageHistoryCount(stageIds: string[]): number {
  return db.query<{ rows: number }>`
    select count(*)::int as rows
    from crmDeals.dealChanges c
    where
      c.toStageId = any(${stageIds}::uuid[])
      or c.fromStageId = any(${stageIds}::uuid[])
  `.firstOrThrow().rows;
}

/* The stage with an id that passed checkedId, or a NotFoundError. */
function findStage(stageId: string): StageWithCounts {
  const stage = listStagesWhere(sql`s.id = ${stageId}`)[0];

  if (!stage) {
    throw new NotFoundError("No stage has that id.");
  }

  return stage;
}

function listStagesWhere(where: Sql): StageWithCounts[] {
  return db.query<StageWithCounts>`
    select
      ${stageColumns()},
      (
        select count(*)
        from crmDeals.deals d
        where
          d.stageId = s.id
          and d.status = ${DealStatus.Open}
      )::int as openDeals,
      (
        select count(*)
        from crmDeals.deals d
        where d.stageId = s.id
      )::int as deals
    from crmDeals.stages s
    where ${where}
    order by
      s.pipelineId,
      s.archivedAt is not null,
      s.position,
      s.id
  `.all();
}

/**
 * Adds a stage at the end of a pipeline, or with an id changes its name and
 * its win probability.
 *
 * @rpc
 */
export function saveStage(input: StageInput): PipelineSettings {
  // The id of the stage, or of the pipeline a new stage is added to, is
  // read once, here, and a value that is not an id is refused before the
  // hook is asked.
  if (input.id === undefined) {
    const pipelineId = checkedId(input.pipelineId, "A stage's pipeline");

    authorize(CrmDealsAction.ManagePipelines);
    recordStage({ ...input, pipelineId });

    return pipelineSettings();
  }

  const stageId = checkedId(input.id, "A stage");

  authorize(CrmDealsAction.ManagePipelines);

  const stage = findStage(stageId);
  const name = checkedName(input.name, "A stage");
  const winProbability = checkedProbability(input.winProbability);

  refuseTaken(stagesOf(stage.pipelineId), name, stage.id, "stage of this pipeline");

  db.query`
    update crmDeals.stages
    set
      name = ${name},
      winProbability = ${winProbability}::int
    where id = ${stage.id}
  `;

  return pipelineSettings();
}

/**
 * Moves a stage one place up or down among the stages in use of its
 * pipeline. A stage at the end stays.
 *
 * @rpc
 */
export function moveStage(id: string, direction: Direction): PipelineSettings {
  const stageId = checkedId(id, "A stage");

  authorize(CrmDealsAction.ManagePipelines);

  db.tx(() => {
    const stage = findStage(stageId);
    const up = direction === "up";

    const neighbor = db.query<{ id: string; position: number }>`
      select
        s.id,
        s.position
      from crmDeals.stages s
      where
        s.pipelineId = ${stage.pipelineId}
        and s.archivedAt is null
        and case when ${up}::boolean then s.position < ${stage.position} else s.position > ${stage.position} end
      order by case when ${up}::boolean then -s.position else s.position end
      limit 1
    `.first();

    if (!neighbor || stage.archivedAt !== null) {
      return;
    }

    // The two trade places. The rule that no two stages share a place is
    // checked at commit.
    db.query`
      update crmDeals.stages
      set position = case when id = ${stage.id} then ${neighbor.position}::int else ${stage.position}::int end
      where id in (${stage.id}, ${neighbor.id})
    `;
  });

  return pipelineSettings();
}

/**
 * Archives a stage, or with archived false brings it back. An archived
 * stage is not a column of the board and takes no deal. A stage with open
 * deals stays, and so does the last stage in use of a pipeline.
 *
 * @rpc
 */
export function archiveStage(id: string, archived: boolean): PipelineSettings {
  const stageId = checkedId(id, "A stage");

  authorize(CrmDealsAction.ManagePipelines);

  db.tx(() => {
    const stage = findStage(stageId);

    if (archived && stage.openDeals > 0) {
      throw new ValidationError(
        `This stage has ${stage.openDeals} open ${stage.openDeals === 1 ? "deal" : "deals"}. Move them to another stage first.`,
      );
    }

    if (archived && otherActiveStages(stage) === 0) {
      throw new ValidationError("This is the pipeline's only stage in use. Add another before archiving it.");
    }

    db.query`
      update crmDeals.stages
      set archivedAt = case when ${archived}::boolean then coalesce(archivedAt, now()) end
      where id = ${stage.id}
    `;
  });

  return pipelineSettings();
}

function otherActiveStages(stage: Stage): number {
  return db.query<{ others: number }>`
    select count(*)::int as others
    from crmDeals.stages s
    where
      s.pipelineId = ${stage.pipelineId}
      and s.archivedAt is null
      and s.id <> ${stage.id}
  `.firstOrThrow().others;
}

/**
 * Deletes a stage no deal was ever in. A stage that held a deal is archived
 * instead, because the history of that deal names it.
 *
 * @rpc
 */
export function deleteStage(id: string): PipelineSettings {
  const stageId = checkedId(id, "A stage");

  authorize(CrmDealsAction.ManagePipelines);

  db.tx(() => {
    const stage = findStage(stageId);

    if (stage.deals > 0 || stageHistoryCount([stage.id]) > 0) {
      throw new ValidationError("This stage has held deals, so it cannot be deleted. Archive it instead.");
    }

    if (stage.archivedAt === null && otherActiveStages(stage) === 0) {
      throw new ValidationError("This is the pipeline's only stage in use. Add another before deleting it.");
    }

    db.query`
      delete from crmDeals.stages
      where id = ${stage.id}
    `;
  });

  return pipelineSettings();
}

/**
 * Adds a loss reason, or with an id renames it.
 *
 * @rpc
 */
export function saveLossReason(input: { id?: string; name: string }): PipelineSettings {
  // The id is read once, here, and a value that is not an id is refused
  // before the hook is asked.
  const reasonId = input.id === undefined ? undefined : checkedId(input.id, "A loss reason");

  authorize(CrmDealsAction.ManagePipelines);

  if (reasonId === undefined) {
    recordLossReason(input.name);

    return pipelineSettings();
  }

  const name = checkedName(input.name, "A loss reason");

  refuseTaken(sql`crmDeals.lossReasons t`, name, reasonId, "loss reason");

  const renamed = db.query<{ id: string }>`
    update crmDeals.lossReasons
    set name = ${name}
    where id = ${reasonId}
    returning id
  `;

  if (renamed.empty()) {
    throw new NotFoundError("No loss reason has that id.");
  }

  return pipelineSettings();
}

/**
 * Moves a loss reason one place up or down among the reasons in use.
 *
 * @rpc
 */
export function moveLossReason(id: string, direction: Direction): PipelineSettings {
  const reasonId = checkedId(id, "A loss reason");

  authorize(CrmDealsAction.ManagePipelines);

  db.tx(() => {
    const up = direction === "up";

    const reason = db.query<{ id: string; position: number }>`
      select
        r.id,
        r.position
      from crmDeals.lossReasons r
      where
        r.id = ${reasonId}
        and r.archivedAt is null
    `.first();

    if (!reason) {
      return;
    }

    const neighbor = db.query<{ id: string; position: number }>`
      select
        r.id,
        r.position
      from crmDeals.lossReasons r
      where
        r.archivedAt is null
        and case when ${up}::boolean then r.position < ${reason.position} else r.position > ${reason.position} end
      order by case when ${up}::boolean then -r.position else r.position end
      limit 1
    `.first();

    if (!neighbor) {
      return;
    }

    db.query`
      update crmDeals.lossReasons
      set position = case when id = ${reason.id} then ${neighbor.position}::int else ${reason.position}::int end
      where id in (${reason.id}, ${neighbor.id})
    `;
  });

  return pipelineSettings();
}

/**
 * Archives a loss reason, or with archived false brings it back. An
 * archived reason is not offered for a deal lost from now on, and the deals
 * already lost for it keep it.
 *
 * @rpc
 */
export function archiveLossReason(id: string, archived: boolean): PipelineSettings {
  const reasonId = checkedId(id, "A loss reason");

  authorize(CrmDealsAction.ManagePipelines);

  db.query`
    update crmDeals.lossReasons
    set archivedAt = case when ${archived}::boolean then coalesce(archivedAt, now()) end
    where id = ${reasonId}
  `;

  return pipelineSettings();
}

/**
 * Deletes a loss reason no deal was lost for. A reason in use is archived
 * instead.
 *
 * @rpc
 */
export function deleteLossReason(id: string): PipelineSettings {
  const reasonId = checkedId(id, "A loss reason");

  authorize(CrmDealsAction.ManagePipelines);

  db.tx(() => {
    const used = db.query<{ id: string }>`
      select d.id
      from crmDeals.deals d
      where d.lossReasonId = ${reasonId}
      limit 1
    `;

    if (!used.empty()) {
      throw new ValidationError("Deals were lost for this reason, so it cannot be deleted. Archive it instead.");
    }

    db.query`
      delete from crmDeals.lossReasons
      where id = ${reasonId}
    `;
  });

  return pipelineSettings();
}
