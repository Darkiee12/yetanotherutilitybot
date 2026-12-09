import { Action } from "conducord";
import { GistActionIds } from "@/features/gist/custom-id";
import { CreateHandlers } from "@/features/gist/handlers/create";

export default Action.button({
  id: GistActionIds.InitEditButton,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => CreateHandlers.handleInitEditButton(interaction),
});
