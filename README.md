![The pipeline board: a column for each stage with its deal count and total, and a card for each deal showing its company, amount, close date and owner.](.github/crm-deals.png)

# @elements/crm-deals

The selling side of a CRM. A deal is a possible sale: it has a name, an
amount as an integer of cents, an expected close day, an owner, a stage of a
pipeline, and it is open, won or lost. The package adds a board of the open
deals by stage, a table of every deal, a page for one deal, a form that adds
a deal, and a page that manages pipelines, stages and loss reasons.

The board and a deal's page are live. When one person drags a card to
another stage, every other browser that has the board open draws the card in
its new column, with the new counts and totals, at once.

Install [Elements](https://elements.dev), then add this package to your app:

```bash Terminal
elements install @elements/crm-deals
```

Or tell your agent to add `@elements/crm-deals` to your app.

Deals refer to companies and people by id, and `@elements/work-clients`
keeps them. A person can also type a company's or a contact's name on a
deal. `@elements/metrics-sales` computes the forecast from the deals.

## Integration

### Install

```bash Terminal
elements install @elements/crm-deals
```

### Config Keys

No key has to be set. Configuration lists the one optional key.

### Setup

```ts setup/packages.ts
import * as auth from "@elements/auth";
import * as crmDeals from "@elements/crm-deals";
import { CrmDealsAction } from "@elements/crm-deals/models";

crmDeals.configure({}, {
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
});
```

`authorize` and `currentUserId` are the hooks the pages need, and this call
takes both from `@elements/auth`. Every page and function is for a signed-in
user: with nobody signed in the package throws an `AuthError`
before it asks `authorize`. With no other hook a deal's company and contact
are typed names. The install creates one pipeline, Sales, with four stages,
and five loss reasons.

### Routes

```ts index.ts
import board from "#app/pages/deals/board";
import table from "#app/pages/deals/table";
import newDeal from "#app/pages/deals/new";
import pipelines from "#app/pages/deals/pipelines";
import deal from "#app/pages/deals/deal";

app.route("/deals", board);
app.route("/deals/table", table);
app.route("/deals/new", newDeal);
app.route("/deals/pipelines", pipelines);
app.route("/deals/:id", deal);
```

```ts app/pages/deals/board/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/crm-deals/pages/board";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({ data: load(req, res) });
}
```

```ehtml app/pages/deals/board/template.ehtml
import "./style.css";
import type { BoardData } from "@elements/crm-deals/pages/board";
import { Board } from "@elements/crm-deals/pages/board/template";

<html lang="en" (data: BoardData)>
  <head>
    <title>{data.title}</title>
  </head>
  <body>
    <Board
      {data}
      links={{
        deal: (id) => `/deals/${id}`,
        deals: "/deals/table",
        newDeal: "/deals/new",
        company: null,
      }}
    />
  </body>
</html>
```

```css app/pages/deals/board/style.css
@import "#app/shared/styles/page.css";
```

Every page has the same three files, with the folder's name in the two
import paths, the tag and the data type.

| Folder | Tag and data type | Route | Required `links` | `links` that accept `null` |
|---|---|---|---|---|
| `board` | `<Board>`, `BoardData` | `/deals` | `deal`, `deals`, `newDeal` | `company` |
| `deals` | `<Deals>`, `DealsData` | `/deals/table` | `deal`, `board`, `newDeal` | `company` |
| `deal` | `<Deal>`, `DealData` | `/deals/:id` | `board` | `company`, `contact` |
| `new` | `<New>`, `NewData` | `/deals/new` | `deal`, `board` | |
| `pipelines` | `<Pipelines>`, `PipelinesData` | `/deals/pipelines` | `board` | |

`deal`, `company` and `contact` are `(id: string) => string`. `board`,
`deals` and `newDeal` are a `string`. `company` and `contact` are the app's
own pages of one company and one contact. With `null` the name is text with
no link. Route `/deals/:id` after the routes with a fixed last segment.

`<Deal>` has two named slots, `activity` and `tasks`, drawn between the
deal's facts and its history. The page in your project that shows it puts its own content for the
deal in them, and an empty slot takes no room:

```ehtml app/pages/deals/deal/template.ehtml
<Deal {data} links={{ board: "/deals", company: null, contact: null }}>
  <ActivityTimeline slot="activity" dealId={data.dealId} />
  <TaskList slot="tasks" dealId={data.dealId} />
</Deal>
```

### Menu

| Path | Label | Icon |
|---|---|---|
| `/deals` | Deals | `trending-up` |
| `/deals/pipelines` | Pipelines | `list-ordered` |

### Hooks

An app with users, a company directory and roles passes the hooks that name
them. In this example a person with the `manager` role does everything and
one with the `staff` role reads and changes the deals they own.
`listUsers`, `findCompanies` and `latestActivity` are the app's own
functions.

```ts setup/packages.ts
import * as auth from "@elements/auth";
import * as crmDeals from "@elements/crm-deals";
import { CrmDealsAction } from "@elements/crm-deals/models";

crmDeals.configure({}, {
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
  users: () => listUsers(),
  companies: (query) => findCompanies(query),
  lastActivity: (dealIds) => latestActivity(dealIds),
});
```

`about.userId` is the signed-in user, always an id, and `about.ownerUserId`
the owner of the deal a request reads or changes. For a page of many deals
`about.ownerUserId` is the owner the app limited the page to, or `null` for
everyone's deals. The app limits a rep's pages where it calls `load`, and the
load function then reads no other person's deal and the live connection sends
none:

```ts app/pages/deals/board/index.ts
const user = auth.requireRoles(["staff"]);
const limit = user.roles.includes("manager") ? {} : { onlyOwner: user.id };

return new html({ data: load(req, res, limit) });
```

The `load` of `board`, `deals` and `deal` takes `{ onlyOwner }`. `board` and
`deals` also take `{ defaultOwner }`, the owner their filter starts on, which
is how an app makes "Mine" the first view.

### Sample Data

`elements run app/scripts/sample.ts` runs this file, and `crmDeals.sample()`
writes 120 deals of the past twelve months in development only:

```ts app/scripts/sample.ts
import "../../setup";
import * as crmDeals from "@elements/crm-deals";

async function main(): Promise<void> {
  console.log(crmDeals.sample());
  process.exit(0);
}

main();
```

## Exports

Each function is exported from `@elements/crm-deals`. A day is a string such
as `"2026-12-21"`, and an id is a UUID. An app calls a function that is not
marked `@rpc` from a seed, a job or a hook.

| Function | What it does | Access |
|---|---|---|
| `createDeal(input: NewDeal): Deal` | `@rpc`. Adds an open deal. A `NewDeal` is `{ name: "Fleet contract" }` with the optional `amountCents`, `expectedCloseOn`, `stageId`, `ownerUserId`, `companyId` or `companyName`, `contactId` or `contactName`, and `source`. With no `stageId` the deal starts in the first stage, and with no `ownerUserId` it is the current user's. | checks access itself |
| `updateDeal(id, changes: DealChanges): Deal` | `@rpc`. Changes any of a deal's fields but its stage and status. A field left out keeps its value. | checks access itself |
| `moveDeal(id, stageId): Deal` | `@rpc`. Moves an open deal to a stage of the pipeline it is in. | checks access itself |
| `winDeal(id): Deal`, `loseDeal(id, lossReasonId, note?): Deal`, `reopenDeal(id): Deal` | `@rpc`. Mark an open deal won or lost, and open a closed deal again. | checks access itself |
| `recordDeal(input, actor?)`, `recordDealChanges(id, changes, actor?)`, `recordMove(id, stageId, actor?, boardRank?)`, `recordWon(id, actor?)`, `recordLost(id, lossReasonId, note?, actor?)`, `recordReopened(id, actor?)` | The same writes. `actor` is `{ userId?, at? }`: who the history names, and an instant that backdates the write for a seed. | the caller authorizes |
| `findDeal(id): Deal` | One deal, or a `NotFoundError`. | the caller authorizes |
| `listDeals(filter?, sort?, descending?): Deal[]`, `listDealsPage(filter, sort, descending, page, pageSize)` | Deals that pass a `DealFilter` of `{ status?, pipelineId?, stageId?, ownerUserId?, closeMonth?, search? }`. The second returns `{ rows, total }` for one page, counted from 1. | the caller authorizes |
| `dealHistory(dealId): DealChange[]` | Each change of a deal's stage or status, the earliest first: `{ changedAt, changedByUserId, fromStageId, fromStatus, toStageId, toStatus }`. | the caller authorizes |
| `openDealFacts(): OpenDealFact[]` | Every open deal, each as its `amountCents`, `expectedCloseOn`, `ownerUserId`, `stageId`, `stageName`, `winProbability` (0 to 100), `source` and `createdOn`. | the caller authorizes |
| `closedDealFacts(fromOn, toOn): ClosedDealFact[]` | The deals won or lost in a range of days, with `status`, `amountCents`, `createdOn`, `closedOn`, `lossReasonName` and `stages`: each stage the deal was in as `{ stageId, stageName, enteredAt, leftAt }`. | the caller authorizes |
| `stageSpells(dealIds): Record<string, StageSpell[]>` | Each stage every one of the deals was in, by deal id, in the same form, read in one query. | the caller authorizes |
| `exportDeals(query): string` | `@rpc`. The deals a table query shows as the text of a CSV file. | checks access itself |
| `listPipelines()`, `listStages(pipelineId?)`, `listLossReasons()` | The managed lists in order, archived rows last. A stage has `openDeals` and `deals`, and a loss reason `deals`. | the caller authorizes |
| `recordPipeline(name)`, `recordStage({ pipelineId, name, winProbability })`, `recordLossReason(name)` | Add a row at the end of a list. | the caller authorizes |
| `sample(options?): SampleCounts` | Writes sample deals and their history in date order and returns `{ deals, open, won, lost, changes }`. Options: `deals` (120), `months` (12), `today` (the server's local day), `owners` (user ids, taken in turn) and `companies` (`{ id, contactIds }[]` from the app's directory; with none each deal has a typed company and contact name). It throws `ForbiddenError` on a deploy machine. | the caller authorizes |

A metrics package does not import this package. The app passes it the facts:
`openDeals: () => crmDeals.openDealFacts()`. `@elements/crm-deals/models`
exports the types, the enums and the functions that also run in the browser.

## Hooks

The package awaits each hook. Every hook but `authorize` and `currentUserId`
can be left out.

| Hook | Type | What the app supplies |
|---|---|---|
| `authorize` | `(action: CrmDealsAction, about: DealsRequest) => boolean \| Promise<boolean>` | `true` to allow the action. Any other answer, and no hook, is a `ForbiddenError`. An error the hook throws is thrown on unchanged. It is asked only about a signed-in user. `about` is `{ userId, ownerUserId, scope }`. `scope` is `DealsScope.One` for a request about one deal, where a null `ownerUserId` is a deal nobody owns, and `DealsScope.Many` for every other request, where null is everyone's deals. |
| `currentUserId` | `() => string \| null` | The signed-in person's id: who the history names, and who "Mine" is. `null` is nobody, and every page and function then throws an `AuthError`. |
| `users` | `() => Person[]` | The people a deal can belong to: `{ id, name }`. |
| `companies` | `(query: DirectoryQuery) => DirectoryEntry[]` | The app's companies as `{ id, name }`. `query.ids` asks for those ids, and `query.search` for at most twenty companies whose name matches what a person typed. |
| `contacts` | `(query: DirectoryQuery) => DirectoryEntry[]` | The app's contacts, asked the same way. On a search `query.companyId` is the company chosen on the form, or `null`. |
| `lastActivity` | `(dealIds: string[]) => Record<string, Date>` | The instant of the latest activity on each deal, by deal id. A card then says "No activity in 21 days" once a deal has had none for 14 days. With no hook no card says so. |
| `onDealChanged` | `(event: DealEvent) => unknown` | Called after a deal is created, updated, moved, won, lost or reopened, with `{ kind, deal, before, byUserId }` as plain values. It runs inside the package's `db.tx()`, so a throw undoes the deal's write. |

Each hook may return a promise. An app writes an activity or a task from
`onDealChanged`:

```ts setup/packages.ts
onDealChanged: (event) => {
  if (event.kind === DealChangeKind.Won) {
    tasks.add({ title: `Send the contract for ${event.deal.name}`, dealId: event.deal.id });
  }
},
```

## Pages

`board` reads the queries `pipeline` (an id), `owner` (an id, or `none`),
`close` (a month such as `2026-12`, or `overdue`) and `q`. A card is dragged
to another stage or another place in its column, moved with Space and the
arrow keys, or moved from its menu, which also marks the deal won or lost.
In a space narrower than 40rem the board shows one stage at a time under a
row of stage buttons. A column draws 50 cards and a button that shows more.

`deals` reads `status`, `stage`, `owner`, `close`, `q`, `sort` (`name`,
`amount`, `close`, `created`, `stage` or `age`), `dir` (`asc` or `desc`) and
`page`. A month of `close` keeps the won and lost deals that closed in it
and the open deals expected to close in it, on the board, the table and the
export, so a month's won total equals `closedDealFacts`. `deal` throws a `NotFoundError` for an unknown `req.params.id`. `new`
reads `stage`, `company` and `contact`, ids that fill the form in.

## Live Data

`BoardData.deals` and `DealData.deals` are a `LiveView<Deal>`, and
`DealData.changes` a `LiveView<DealChange>`. The page is drawn on the server
with the rows, and the browser then receives each later write to a row it
shows. A trigger on `crmDeals.deals` and on `crmDeals.dealChanges` notifies
Postgres of every write, so a write from an `@rpc` function, a job, a seed or
another app server reaches every open page.

A dropped card is drawn at its new place at once and the server then writes
the move. A move the server refuses puts the card back and the page says
why. While a person drags a card, the board holds what other people do and
draws it when the card is dropped. Two people who move one deal at once are
served one after the other: the later move wins and the history has both. A
card another person moved is tinted for a moment. A deal marked won or lost
shows "Won" or "Lost" on its card on every open board, then the card closes
and the column's count and total change. The person who marked it gets a
line with Undo, which calls `reopenDeal`. With `onlyOwner`, a deal given to
another owner is removed from the page.

A card draws a count the app gives it, between the deal's name and the menu
button: `BoardData.cardBadges` holds a `CardBadge` (`{ count, label }`) by
deal id, and a count of 0 draws nothing. The app's template declares
`private board: BoardData = withCardBadges(data, () => badges(unread))`,
with `withCardBadges` from `@elements/crm-deals/models` and a function of
its own that returns the counts by deal id, and passes `board` to `<Board>`
as `data`. The board calls that function each time it draws a count, so a
function that reads live rows changes a card's count with no reload.

## Configuration

`configure(opts?: CrmDealsOptions, hooks?: CrmDealsHooks): void`. The app's
section is `crmDeals: { currency: "USD" }`, passed as `config.crmDeals`.

| Option | Default | What it sets |
|---|---|---|
| `currency` | `"USD"` | The ISO 4217 code the pages format money in. |

## Permissions

| `CrmDealsAction` | Functions it guards |
|---|---|
| `Read` | The `load` of `board`, `deals` and `deal`, and the functions that read directory names for them. |
| `ManageDeals` | `createDeal`, `updateDeal`, `moveDeal`, `winDeal`, `loseDeal`, `reopenDeal`, a card dropped on the board, and the `load` of `new`. |
| `ManagePipelines` | The `load` of `pipelines` and each function that adds, renames, moves, archives or deletes a pipeline, a stage or a loss reason. |
| `Export` | `exportDeals`. |

`updateDeal` asks twice when it changes the owner: with the owner the deal
has and with the new one. The `load` of `deal` asks `Read` twice: with
`onlyOwner` or `null`, then with the deal's owner.

## Tables

Schema `crmDeals`. Every table has `id`, `createdAt` and `updatedAt`. The id
of a user, a company or a contact has no foreign key.

| Table | Columns |
|---|---|
| `pipelines` | `name` (unique without regard to case), `position`, `archivedAt`. |
| `stages` | `pipelineId`, `name` (unique in its pipeline), `position` (unique in its pipeline, checked at commit), `winProbability` (0 to 100), `archivedAt`. A stage a deal is in, or was in, cannot be deleted. |
| `lossReasons` | `name` (unique), `position`, `archivedAt`. A reason a deal was lost for cannot be deleted. |
| `deals` | `name`, `amountCents` (0 or more), `expectedCloseOn`, `status` (default `open`), `stageId`, `boardRank` (the card's place in its column), `ownerUserId`, `companyId` or `companyName`, `contactId` or `contactName` (an id or a typed name, never both), `source`, `lossReasonId` and `lossNote` (set only on a lost deal), `closedOn` (set exactly when the deal is won or lost). |
| `dealChanges` | `dealId`, `changedAt`, `changedByUserId`, `fromStageId`, `fromStatus`, `toStageId`, `toStatus`. The first row of a deal has no from fields. |

A constraint trigger checks each written deal at commit: its history is one
chain, where each row starts at the stage and status the row before it ended
at, and the last row ends at the deal's own stage and status. Nothing derived
is stored. A deal's pipeline is its stage's pipeline, and its age, its time
in a stage and the days it took to close are computed from `createdAt`,
`closedOn` and `dealChanges`.

## Values

| Column | TypeScript enum | Values |
|---|---|---|
| `deals.status`, `dealChanges.fromStatus`, `dealChanges.toStatus` | `DealStatus` | `open`, `won`, `lost` |
| `deals.source` | `DealSource` | `website`, `referral`, `outbound`, `event`, `partner`, `advertising`, `other` |

`DealChangeKind` (`created`, `updated`, `moved`, `won`, `lost`, `reopened`)
is the `kind` of a `DealEvent`. It is not stored.

## Tests

`elements test` runs the package's tests.
