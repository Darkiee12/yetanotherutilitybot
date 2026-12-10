import { CommandGroup } from "conducord";

export default CommandGroup.meta({
  description: "Create and manage collaborative version-controlled gists",
  integrationTypes: ["guild", "user"],
  contexts: ["guild", "bot-dm", "private-channel"],
});
