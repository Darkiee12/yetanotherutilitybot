import { CommandGroup } from "conducord";

export default CommandGroup.meta({
  description: "Convert units, currencies, number bases (2-36), timezones, and colors",
  integrationTypes: ["guild", "user"],
  contexts: ["guild", "bot-dm", "private-channel"],
});
