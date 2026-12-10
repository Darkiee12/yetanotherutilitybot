import { Action } from "conducord";
import { CreateHandlers } from "@/features/gist/handlers/create";

export default Action.button({
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction }) => CreateHandlers.handleInitDiffButton(interaction),
});
