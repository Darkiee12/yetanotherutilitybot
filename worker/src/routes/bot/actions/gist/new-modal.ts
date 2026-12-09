import { Action } from "conducord";
import { GistActionIds } from "@/features/gist/custom-id";
import { CreateHandlers } from "@/features/gist/handlers/create";

export default Action.modal({
  id: GistActionIds.NewModal,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => CreateHandlers.handleNewModalSubmit(interaction),
});
