import { Request, Response } from "@elements/app";
import { isId } from "../../checks";
import { authorize, companies, contacts, currentUser, hasCompanies, hasContacts, people } from "../../configure";
import { CrmDealsAction, DealsScope, DirectoryNames, Person, Pipeline, Stage } from "../../models";
import { listPipelines, listStages } from "../../pipelines";

/**
 * What the new deal page shows. title is the page's title, for the app's
 * <title>.
 */
export interface NewData {
  title: string;

  /** The pipelines in use, and every stage in use of each, in order. */
  pipelines: Pipeline[];
  stages: Stage[];
  users: Person[];

  /** Whether the app connected a company and a contact directory. */
  hasCompanies: boolean;
  hasContacts: boolean;

  /** What the form starts with: each an id, or "" for none. */
  start: {
    stageId: string;
    ownerUserId: string;
    companyId: string;
    contactId: string;
  };

  /** The names of the company and the contact the form starts with. */
  names: DirectoryNames;
}

/**
 * The addresses the new deal page links to. The app's page passes them to
 * the template as `links`.
 */
export interface NewLinks {
  /** The page of one deal, which opens after the deal is created. */
  deal: (id: string) => string;

  /** The board, which Cancel opens. */
  board: string;
}

function nameOf(entries: { id: string; name: string }[]): Record<string, string> {
  const names: Record<string, string> = {};

  for (const entry of entries) {
    names[entry.id] = entry.name;
  }

  return names;
}

/**
 * Loads the page that adds a deal. The query can fill the form in: `stage`
 * is a stage's id, and `company` and `contact` ids of the app's directory,
 * as a link from a company's page gives them. The authorize hook is told
 * the current user as the owner, since the deal starts as theirs. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): NewData {
  const me = currentUser();

  authorize(CrmDealsAction.ManageDeals, me, DealsScope.One);

  const query = req.query ?? {};
  const pipelines = listPipelines().filter((pipeline) => pipeline.archivedAt === null);
  const inUse = listStages().filter((stage) => stage.archivedAt === null);
  const stages = pipelines.flatMap((pipeline) => inUse.filter((stage) => stage.pipelineId === pipeline.id));
  const companyId = hasCompanies() && isId(query.company) ? query.company : "";
  const contactId = hasContacts() && isId(query.contact) ? query.contact : "";

  return {
    title: "New deal",
    pipelines,
    stages,
    users: people(),
    hasCompanies: hasCompanies(),
    hasContacts: hasContacts(),
    start: {
      stageId: stages.some((stage) => stage.id === query.stage) ? String(query.stage) : stages[0]?.id ?? "",
      ownerUserId: me ?? "",
      companyId,
      contactId,
    },
    names: {
      companies: nameOf(companies({ ids: companyId === "" ? [] : [companyId] })),
      contacts: nameOf(contacts({ ids: contactId === "" ? [] : [contactId] })),
    },
  };
}
