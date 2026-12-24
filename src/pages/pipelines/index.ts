import { Request, Response } from "@elements/app";
import { authorize } from "../../configure";
import { CrmDealsAction } from "../../models";
import { PipelineSettings, pipelineSettings } from "../../pipelines";

/**
 * What the pipelines page shows. title is the page's title, for the app's
 * <title>.
 */
export interface PipelinesData {
  title: string;

  /** The pipelines with their stages, and the loss reasons. */
  settings: PipelineSettings;
}

/**
 * The addresses the pipelines page links to. The app's page passes them to
 * the template as `links`.
 */
export interface PipelinesLinks {
  /** The board, which the back link opens. */
  board: string;
}

/**
 * Loads the page that manages pipelines, their stages and the loss
 * reasons. It has a route's signature, so an app's route passes its own
 * req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): PipelinesData {
  authorize(CrmDealsAction.ManagePipelines);

  return {
    title: "Pipelines",
    settings: pipelineSettings(),
  };
}
