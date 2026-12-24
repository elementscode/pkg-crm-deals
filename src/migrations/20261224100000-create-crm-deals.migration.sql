-- create crm deals
--
-- The selling side of a CRM in its own schema. crmDeals.pipelines is a
-- sales process, and crmDeals.stages are its steps in order, each with the
-- chance from 0 to 100 that a deal in it is won. crmDeals.deals is a
-- possible sale: it is in one stage, and it is open, won or lost.
-- crmDeals.lossReasons is the list a person picks from when a deal is lost.
-- crmDeals.dealChanges is the history of a deal: one row each time its stage
-- or its status changed, with who changed it and when.
--
-- Money is whole cents. A column that ends in On is a calendar day, and a
-- column that ends in At is an instant. Nothing derived is stored: a deal's
-- pipeline is its stage's pipeline, its age, its time in a stage and the
-- length of its sales cycle are computed from dealChanges.
--
-- Every statement can run twice without error, and names only the crmDeals
-- schema.

create schema if not exists crmDeals;

create or replace function crmDeals.touchUpdatedAt()
returns trigger
language plpgsql
as $$
begin
  new.updatedAt = now();
  return new;
end;
$$;

create table if not exists crmDeals.pipelines (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  name text not null,

  -- The pipeline's place in the list of pipelines, counted from 1.
  position integer not null,

  -- When the pipeline was put away. An archived pipeline takes no new deal.
  archivedAt timestamptz,

  constraint pipelinesNameGiven check (btrim(name) <> ''),
  constraint pipelinesPosition check (position >= 1)
);

-- Two pipelines never share a name, whatever its capitals.
create unique index if not exists pipelinesName
  on crmDeals.pipelines (lower(name));

create index if not exists pipelinesPosition on crmDeals.pipelines (position);

create or replace trigger pipelinesTouchUpdatedAt
  before update on crmDeals.pipelines
  for each row execute function crmDeals.touchUpdatedAt();

create table if not exists crmDeals.stages (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- A stage is part of its pipeline.
  pipelineId uuid not null references crmDeals.pipelines (id) on delete cascade,
  name text not null,

  -- The stage's place in its pipeline, counted from 1. Two stages of a
  -- pipeline never share a place. The rule is checked at commit, so two
  -- stages can trade places in one transaction.
  position integer not null,

  -- The chance, from 0 to 100, that a deal in this stage is won. A forecast
  -- weighs a deal's amount by it.
  winProbability integer not null,

  -- When the stage was put away. An archived stage takes no new deal and is
  -- not a column of the board.
  archivedAt timestamptz,

  constraint stagesNameGiven check (btrim(name) <> ''),
  constraint stagesPosition check (position >= 1),
  constraint stagesWinProbability check (winProbability between 0 and 100),
  constraint stagesPipelinePosition unique (pipelineId, position)
    deferrable initially deferred
);

-- A pipeline has one stage of a name, whatever its capitals. The index also
-- serves every query that reads the stages of one pipeline.
create unique index if not exists stagesPipelineName
  on crmDeals.stages (pipelineId, lower(name));

create or replace trigger stagesTouchUpdatedAt
  before update on crmDeals.stages
  for each row execute function crmDeals.touchUpdatedAt();

create table if not exists crmDeals.lossReasons (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  name text not null,

  -- The reason's place in the list, counted from 1.
  position integer not null,

  -- When the reason was put away. An archived reason is not offered for a
  -- deal that is lost from now on.
  archivedAt timestamptz,

  constraint lossReasonsNameGiven check (btrim(name) <> ''),
  constraint lossReasonsPosition check (position >= 1)
);

create unique index if not exists lossReasonsName
  on crmDeals.lossReasons (lower(name));

create index if not exists lossReasonsPosition on crmDeals.lossReasons (position);

create or replace trigger lossReasonsTouchUpdatedAt
  before update on crmDeals.lossReasons
  for each row execute function crmDeals.touchUpdatedAt();

create table if not exists crmDeals.deals (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  name text not null,

  -- What the sale would be worth.
  amountCents bigint not null default 0,

  -- The day the deal is expected to be won. Null is no day yet.
  expectedCloseOn date,

  -- open is being worked. won and lost are closed, and have the day in
  -- closedOn. The list is the values of DealStatus in src/models.ts.
  status text not null default 'open' constraint dealsStatusCheck check (
    status in ('open', 'won', 'lost')
  ),

  -- A stage with deals cannot be deleted.
  stageId uuid not null references crmDeals.stages (id) on delete restrict,

  -- Where the deal's card is in its stage's column of the board: the cards
  -- of a column are in the order of this number. A person sets it by
  -- dropping the card, so it is a choice and not a computed value.
  boardRank double precision not null,

  -- The person who works the deal, a row of the app's users. A plain id
  -- the app fills and not a foreign key. Null is nobody.
  ownerUserId uuid,

  -- The company the sale is to, a row of the app's company directory. A
  -- plain id the app fills and not a foreign key.
  companyId uuid,

  -- The company's name as a person typed it, for an app that connects no
  -- company directory. A deal has an id or a typed name, never both, so a
  -- name is never a copy of a directory row.
  companyName text,

  -- The person the seller talks to, a row of the app's contact directory.
  -- A plain id the app fills and not a foreign key.
  contactId uuid,

  -- The contact's name as a person typed it, for an app that connects no
  -- contact directory. An id or a typed name, never both.
  contactName text,

  -- Where a deal came from. Null is not known. The list is the values of
  -- DealSource in src/models.ts.
  source text constraint dealsSourceCheck check (
    source in ('website', 'referral', 'outbound', 'event', 'partner', 'advertising', 'other')
  ),

  -- Why the deal was lost, and what the seller wrote about it.
  lossReasonId uuid references crmDeals.lossReasons (id) on delete restrict,
  lossNote text,

  -- The day the deal was won or lost.
  closedOn date,

  constraint dealsNameGiven check (btrim(name) <> ''),
  constraint dealsAmount check (amountCents >= 0),
  constraint dealsCompany check (companyId is null or companyName is null),
  constraint dealsCompanyNameGiven check (btrim(companyName) <> ''),
  constraint dealsContact check (contactId is null or contactName is null),
  constraint dealsContactNameGiven check (btrim(contactName) <> ''),

  -- A deal has a closedOn exactly when it is won or lost.
  constraint dealsClosed check ((status = 'open') = (closedOn is null)),

  -- A lost deal has a reason, and only a lost deal has a reason or a note.
  constraint dealsLossReason check ((status = 'lost') = (lossReasonId is not null)),
  constraint dealsLossNote check (lossNote is null or status = 'lost'),
  constraint dealsLossNoteGiven check (lossNote <> '')
);

-- The cards of one column of the board, in their order.
create index if not exists dealsStageIdBoardRank on crmDeals.deals (stageId, boardRank);

create index if not exists dealsStatus on crmDeals.deals (status);

create index if not exists dealsOwnerUserId on crmDeals.deals (ownerUserId);

create index if not exists dealsCompanyId on crmDeals.deals (companyId);

create index if not exists dealsContactId on crmDeals.deals (contactId);

create index if not exists dealsLossReasonId on crmDeals.deals (lossReasonId);

create index if not exists dealsExpectedCloseOn on crmDeals.deals (expectedCloseOn);

create index if not exists dealsClosedOn on crmDeals.deals (closedOn);

create index if not exists dealsAmountCents on crmDeals.deals (amountCents);

create index if not exists dealsCreatedAt on crmDeals.deals (createdAt);

create or replace trigger dealsTouchUpdatedAt
  before update on crmDeals.deals
  for each row execute function crmDeals.touchUpdatedAt();

create table if not exists crmDeals.dealChanges (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- The history is part of its deal.
  dealId uuid not null references crmDeals.deals (id) on delete cascade,

  -- When the change was made. It is the clock's time when the row is
  -- written, after the deal's row is locked, so the changes of one deal are
  -- in the order they were made even when two people change it at once.
  changedAt timestamptz not null default clock_timestamp(),

  -- Who made the change, a row of the app's users. A plain id the app fills
  -- and not a foreign key. Null is a job or a seed.
  changedByUserId uuid,

  -- The stage and status before the change. Both are null on the first row
  -- of a deal, which records that it was created.
  fromStageId uuid references crmDeals.stages (id) on delete restrict,
  fromStatus text constraint dealChangesFromStatusCheck check (
    fromStatus in ('open', 'won', 'lost')
  ),

  -- The stage and status after the change.
  toStageId uuid not null references crmDeals.stages (id) on delete restrict,
  toStatus text not null constraint dealChangesToStatusCheck check (
    toStatus in ('open', 'won', 'lost')
  ),

  constraint dealChangesFrom check ((fromStageId is null) = (fromStatus is null)),

  -- A row records a change: the stage or the status differs.
  constraint dealChangesChanged check (
    fromStageId is null
    or fromStageId <> toStageId
    or fromStatus <> toStatus
  )
);

-- The history of one deal in order.
create index if not exists dealChangesDealIdChangedAt
  on crmDeals.dealChanges (dealId, changedAt, id);

create index if not exists dealChangesFromStageId on crmDeals.dealChanges (fromStageId);

create index if not exists dealChangesToStageId on crmDeals.dealChanges (toStageId);

create index if not exists dealChangesChangedAt on crmDeals.dealChanges (changedAt);

create or replace trigger dealChangesTouchUpdatedAt
  before update on crmDeals.dealChanges
  for each row execute function crmDeals.touchUpdatedAt();

-- Keeps a deal and its history in step. At commit, the history of a deal
-- that was written, or whose history was written, must be one chain: the
-- first row has no from, each later row starts where the row before it
-- ended, and the last row ends at the deal's own stage and status. So a
-- deal never moves without a row of history, and time in a stage is always
-- computable.
create or replace function crmDeals.checkDealHistory()
returns trigger
language plpgsql
as $$
declare
  r record;
  checkedId uuid;
  deal record;
  last record;
begin
  r := coalesce(new, old);

  if tg_argv[0] = 'deal' then
    checkedId := r.id;
  else
    checkedId := r.dealId;
  end if;

  select d.stageId, d.status
  into deal
  from crmDeals.deals d
  where d.id = checkedId;

  -- The deal was deleted, and its history went with it.
  if not found then
    return null;
  end if;

  if exists (
    select 1
    from (
      select
        c.fromStageId,
        c.fromStatus,
        lag(c.toStageId) over w as beforeStageId,
        lag(c.toStatus) over w as beforeStatus,
        row_number() over w as place
      from crmDeals.dealChanges c
      where c.dealId = checkedId
      window w as (order by c.changedAt, c.id)
    ) s
    where (s.place = 1 and s.fromStageId is not null)
      or (s.place > 1 and s.fromStageId is null)
      or (s.place > 1 and (s.fromStageId <> s.beforeStageId or s.fromStatus <> s.beforeStatus))
  ) then
    raise exception 'The history of deal % is not one chain of changes.', checkedId
      using errcode = 'check_violation';
  end if;

  select c.toStageId, c.toStatus
  into last
  from crmDeals.dealChanges c
  where c.dealId = checkedId
  order by c.changedAt desc, c.id desc
  limit 1;

  if not found or last.toStageId <> deal.stageId or last.toStatus <> deal.status then
    raise exception 'The history of deal % does not end at its stage and status.', checkedId
      using errcode = 'check_violation';
  end if;

  return null;
end;
$$;

do $$
begin
  create constraint trigger dealsCheckHistory
    after insert or update of stageId, status on crmDeals.deals
    deferrable initially deferred
    for each row execute function crmDeals.checkDealHistory('deal');
exception
  when duplicate_object then null;
end;
$$;

do $$
begin
  create constraint trigger dealChangesCheckHistory
    after insert or update or delete on crmDeals.dealChanges
    deferrable initially deferred
    for each row execute function crmDeals.checkDealHistory('change');
exception
  when duplicate_object then null;
end;
$$;

-- An instant as the app's pages read one: the millisecond it is in, and the
-- microseconds after that millisecond.
create or replace function crmDeals.instantJson(at timestamptz)
returns json
language sql
immutable
as $$
  select json_build_object(
    '$type', 'Date',
    '$value', floor(extract(epoch from at) * 1000)::bigint,
    '$micros', extract(microseconds from at)::bigint % 1000
  );
$$;

-- Tells every app server that a deal was written, with the row in the field
-- names the app uses. Each app server sends the row to the open pages that
-- show it, so a board and a deal's page stay current whichever function,
-- job or session made the write. A row too large for a notification goes
-- as its id, and the app server reads the row.
create or replace function crmDeals.notifyDeal()
returns trigger
language plpgsql
as $$
declare
  r record;
  payload text;
begin
  r := coalesce(new, old);

  payload := json_build_object(
    'op', lower(tg_op),
    'data', json_build_object(
      'id', r.id,
      'createdAt', crmDeals.instantJson(r.createdAt),
      'updatedAt', crmDeals.instantJson(r.updatedAt),
      'name', r.name,
      'amountCents', r.amountCents,
      'expectedCloseOn', r.expectedCloseOn::text,
      'status', r.status,
      'stageId', r.stageId,
      'pipelineId', (select s.pipelineId from crmDeals.stages s where s.id = r.stageId),
      'boardRank', r.boardRank,
      'ownerUserId', r.ownerUserId,
      'companyId', r.companyId,
      'companyName', r.companyName,
      'contactId', r.contactId,
      'contactName', r.contactName,
      'source', r.source,
      'lossReasonId', r.lossReasonId,
      'lossNote', r.lossNote,
      'closedOn', r.closedOn::text
    )
  )::text;

  if octet_length(payload) >= 8000 then
    payload := json_build_object('op', lower(tg_op), 'id', r.id)::text;
  end if;

  perform pg_notify(channel_name('crm_deals_deals'), payload);

  return r;
end;
$$;

create or replace trigger dealsNotifyWrite
  after insert or update or delete on crmDeals.deals
  for each row execute function crmDeals.notifyDeal();

-- The same for a row of a deal's history.
create or replace function crmDeals.notifyDealChange()
returns trigger
language plpgsql
as $$
declare
  r record;
begin
  r := coalesce(new, old);

  perform pg_notify(
    channel_name('crm_deals_deal_changes'),
    json_build_object(
      'op', lower(tg_op),
      'data', json_build_object(
        'id', r.id,
        'dealId', r.dealId,
        'changedAt', crmDeals.instantJson(r.changedAt),
        'changedByUserId', r.changedByUserId,
        'fromStageId', r.fromStageId,
        'fromStatus', r.fromStatus,
        'toStageId', r.toStageId,
        'toStatus', r.toStatus
      )
    )::text
  );

  return r;
end;
$$;

create or replace trigger dealChangesNotifyWrite
  after insert or delete on crmDeals.dealChanges
  for each row execute function crmDeals.notifyDealChange();

-- A business has one pipeline to start with, and the reasons most sales are
-- lost for. They are written once, into a database that has no pipeline and
-- no reason yet, and are the business's to rename, reorder and replace.
with started as (
  insert into crmDeals.pipelines (
    name,
    position
  )
  select
    'Sales',
    1
  where not exists (select 1 from crmDeals.pipelines)
  returning id
)
insert into crmDeals.stages (
  pipelineId,
  name,
  position,
  winProbability
)
select
  started.id,
  first.name,
  first.position,
  first.winProbability
from started
cross join (
  values
    ('Lead', 1, 10),
    ('Qualified', 2, 25),
    ('Proposal', 3, 50),
    ('Negotiation', 4, 75)
) as first (name, position, winProbability);

insert into crmDeals.lossReasons (
  name,
  position
)
select
  first.name,
  first.position
from (
  values
    ('Price', 1),
    ('Chose a competitor', 2),
    ('No budget', 3),
    ('Bad timing', 4),
    ('No response', 5)
) as first (name, position)
where not exists (select 1 from crmDeals.lossReasons);
