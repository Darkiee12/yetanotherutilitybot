import { Action } from "conducord";
import { GistActionIds } from "@/commands/gist/custom-id";
import { CreateHandlers } from "@/commands/gist/handlers/create";

export default Action.modal({
  id: GistActionIds.NewModal,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => CreateHandlers.handleNewModalSubmit(interaction),
});
