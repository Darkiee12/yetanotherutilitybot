import {
  Array as Arr,
  Data,
  DateTime,
  HashMap,
  Option,
  Order,
  RegExp as EffectRegExp,
  String as Str,
} from "effect";

export type ZoneSpec = Data.TaggedEnum<{
  readonly Named: {
    readonly iana: string;
  };
  readonly Offset: {
    readonly offsetMinutes: number;
  };
}>;

export const ZoneSpec = Data.taggedEnum<ZoneSpec>();

export interface TimeZoneEntry {
  readonly code: string;
  readonly label: string;
  readonly name: string;
  readonly priority: number;
  readonly aliases: ReadonlyArray<string>;
  readonly spec: ZoneSpec;
}

const namedZone = (spec: {
  readonly code: string;
  readonly label: string;
  readonly name: string;
  readonly priority: number;
  readonly iana: string;
  readonly aliases?: ReadonlyArray<string>;
}): TimeZoneEntry => ({
  code: spec.code,
  label: spec.label,
  name: spec.name,
  priority: spec.priority,
  aliases: spec.aliases ?? [],
  spec: ZoneSpec.Named({ iana: spec.iana }),
});

const offsetZone = (spec: {
  readonly code: string;
  readonly label: string;
  readonly name: string;
  readonly priority: number;
  readonly offsetMinutes: number;
  readonly aliases?: ReadonlyArray<string>;
}): TimeZoneEntry => ({
  code: spec.code,
  label: spec.label,
  name: spec.name,
  priority: spec.priority,
  aliases: spec.aliases ?? [],
  spec: ZoneSpec.Offset({ offsetMinutes: spec.offsetMinutes }),
});

const CURATED_ZONES: ReadonlyArray<TimeZoneEntry> = [
  offsetZone({
    code: "UTC",
    label: "UTC",
    name: "Coordinated Universal Time",
    priority: 1,
    offsetMinutes: 0,
    aliases: ["zulu", "universal"],
  }),
  offsetZone({
    code: "GMT",
    label: "GMT",
    name: "Greenwich Mean Time",
    priority: 2,
    offsetMinutes: 0,
    aliases: ["greenwich"],
  }),
  offsetZone({
    code: "ICT",
    label: "ICT",
    name: "Indochina Time",
    priority: 3,
    offsetMinutes: 420,
    aliases: ["vietnam", "bangkok", "hanoi", "hcmc", "saigon"],
  }),
  namedZone({
    code: "Asia/Ho_Chi_Minh",
    label: "Asia/Ho_Chi_Minh",
    name: "Ho Chi Minh City (ICT)",
    priority: 4,
    iana: "Asia/Ho_Chi_Minh",
    aliases: ["ho chi minh", "hcmc", "saigon", "vietnam"],
  }),
  namedZone({
    code: "ET",
    label: "ET",
    name: "Eastern Time (US, DST-aware)",
    priority: 5,
    iana: "America/New_York",
    aliases: ["eastern", "us eastern"],
  }),
  offsetZone({
    code: "EST",
    label: "EST",
    name: "Eastern Standard Time",
    priority: 6,
    offsetMinutes: -300,
    aliases: ["eastern standard"],
  }),
  offsetZone({
    code: "EDT",
    label: "EDT",
    name: "Eastern Daylight Time",
    priority: 7,
    offsetMinutes: -240,
    aliases: ["eastern daylight"],
  }),
  namedZone({
    code: "PT",
    label: "PT",
    name: "Pacific Time (US, DST-aware)",
    priority: 8,
    iana: "America/Los_Angeles",
    aliases: ["pacific", "us pacific"],
  }),
  offsetZone({
    code: "PST",
    label: "PST",
    name: "Pacific Standard Time",
    priority: 9,
    offsetMinutes: -480,
    aliases: ["pacific standard"],
  }),
  offsetZone({
    code: "PDT",
    label: "PDT",
    name: "Pacific Daylight Time",
    priority: 10,
    offsetMinutes: -420,
    aliases: ["pacific daylight"],
  }),
  namedZone({
    code: "CT",
    label: "CT",
    name: "Central Time (US, DST-aware)",
    priority: 11,
    iana: "America/Chicago",
    aliases: ["central", "us central"],
  }),
  offsetZone({
    code: "CST",
    label: "CST",
    name: "Central Standard Time (US)",
    priority: 12,
    offsetMinutes: -360,
    aliases: ["central standard"],
  }),
  offsetZone({
    code: "CDT",
    label: "CDT",
    name: "Central Daylight Time (US)",
    priority: 13,
    offsetMinutes: -300,
    aliases: ["central daylight"],
  }),
  namedZone({
    code: "MT",
    label: "MT",
    name: "Mountain Time (US, DST-aware)",
    priority: 14,
    iana: "America/Denver",
    aliases: ["mountain", "us mountain"],
  }),
  offsetZone({
    code: "MST",
    label: "MST",
    name: "Mountain Standard Time",
    priority: 15,
    offsetMinutes: -420,
    aliases: ["mountain standard"],
  }),
  offsetZone({
    code: "MDT",
    label: "MDT",
    name: "Mountain Daylight Time",
    priority: 16,
    offsetMinutes: -360,
    aliases: ["mountain daylight"],
  }),
  offsetZone({
    code: "CET",
    label: "CET",
    name: "Central European Time",
    priority: 17,
    offsetMinutes: 60,
    aliases: ["central european"],
  }),
  offsetZone({
    code: "CEST",
    label: "CEST",
    name: "Central European Summer Time",
    priority: 18,
    offsetMinutes: 120,
    aliases: ["central european summer"],
  }),
  offsetZone({
    code: "EET",
    label: "EET",
    name: "Eastern European Time",
    priority: 19,
    offsetMinutes: 120,
    aliases: ["eastern european"],
  }),
  offsetZone({
    code: "EEST",
    label: "EEST",
    name: "Eastern European Summer Time",
    priority: 20,
    offsetMinutes: 180,
    aliases: ["eastern european summer"],
  }),
  offsetZone({
    code: "BST",
    label: "BST",
    name: "British Summer Time",
    priority: 21,
    offsetMinutes: 60,
    aliases: ["british summer"],
  }),
  offsetZone({
    code: "WET",
    label: "WET",
    name: "Western European Time",
    priority: 22,
    offsetMinutes: 0,
    aliases: ["western european"],
  }),
  offsetZone({
    code: "WEST",
    label: "WEST",
    name: "Western European Summer Time",
    priority: 23,
    offsetMinutes: 60,
    aliases: ["western european summer"],
  }),
  offsetZone({
    code: "IDT",
    label: "IDT",
    name: "Israel Daylight Time",
    priority: 24,
    offsetMinutes: 180,
    aliases: ["israel daylight"],
  }),
  offsetZone({
    code: "IST",
    label: "IST",
    name: "India Standard Time",
    priority: 25,
    offsetMinutes: 330,
    aliases: ["india", "india standard"],
  }),
  offsetZone({
    code: "JST",
    label: "JST",
    name: "Japan Standard Time",
    priority: 26,
    offsetMinutes: 540,
    aliases: ["japan", "tokyo"],
  }),
  offsetZone({
    code: "KST",
    label: "KST",
    name: "Korea Standard Time",
    priority: 27,
    offsetMinutes: 540,
    aliases: ["korea", "seoul"],
  }),
  offsetZone({
    code: "SGT",
    label: "SGT",
    name: "Singapore Time",
    priority: 28,
    offsetMinutes: 480,
    aliases: ["singapore"],
  }),
  offsetZone({
    code: "HKT",
    label: "HKT",
    name: "Hong Kong Time",
    priority: 29,
    offsetMinutes: 480,
    aliases: ["hong kong"],
  }),
  offsetZone({
    code: "PHT",
    label: "PHT",
    name: "Philippine Time",
    priority: 30,
    offsetMinutes: 480,
    aliases: ["philippines", "manila"],
  }),
  offsetZone({
    code: "WIB",
    label: "WIB",
    name: "Western Indonesian Time",
    priority: 31,
    offsetMinutes: 420,
    aliases: ["jakarta"],
  }),
  offsetZone({
    code: "AEST",
    label: "AEST",
    name: "Australian Eastern Standard Time",
    priority: 32,
    offsetMinutes: 600,
    aliases: ["sydney standard"],
  }),
  offsetZone({
    code: "AEDT",
    label: "AEDT",
    name: "Australian Eastern Daylight Time",
    priority: 33,
    offsetMinutes: 660,
    aliases: ["sydney daylight"],
  }),
  offsetZone({
    code: "NZST",
    label: "NZST",
    name: "New Zealand Standard Time",
    priority: 34,
    offsetMinutes: 720,
    aliases: ["auckland standard"],
  }),
  offsetZone({
    code: "NZDT",
    label: "NZDT",
    name: "New Zealand Daylight Time",
    priority: 35,
    offsetMinutes: 780,
    aliases: ["auckland daylight"],
  }),
  offsetZone({
    code: "BRT",
    label: "BRT",
    name: "Brasilia Time",
    priority: 36,
    offsetMinutes: -180,
    aliases: ["brazil", "sao paulo"],
  }),
  offsetZone({
    code: "GST",
    label: "GST",
    name: "Gulf Standard Time",
    priority: 37,
    offsetMinutes: 240,
    aliases: ["dubai", "uae"],
  }),
  offsetZone({
    code: "MSK",
    label: "MSK",
    name: "Moscow Standard Time",
    priority: 38,
    offsetMinutes: 180,
    aliases: ["moscow"],
  }),
  namedZone({
    code: "Asia/Tokyo",
    label: "Asia/Tokyo",
    name: "Tokyo (JST)",
    priority: 39,
    iana: "Asia/Tokyo",
    aliases: ["tokyo", "japan"],
  }),
  namedZone({
    code: "Asia/Seoul",
    label: "Asia/Seoul",
    name: "Seoul (KST)",
    priority: 40,
    iana: "Asia/Seoul",
    aliases: ["seoul", "korea"],
  }),
  namedZone({
    code: "Asia/Singapore",
    label: "Asia/Singapore",
    name: "Singapore (SGT)",
    priority: 41,
    iana: "Asia/Singapore",
    aliases: ["singapore"],
  }),
  namedZone({
    code: "Asia/Bangkok",
    label: "Asia/Bangkok",
    name: "Bangkok (ICT)",
    priority: 42,
    iana: "Asia/Bangkok",
    aliases: ["bangkok", "thailand"],
  }),
  namedZone({
    code: "Asia/Shanghai",
    label: "Asia/Shanghai",
    name: "Shanghai / Beijing (CST)",
    priority: 43,
    iana: "Asia/Shanghai",
    aliases: ["shanghai", "beijing", "china"],
  }),
  namedZone({
    code: "Asia/Hong_Kong",
    label: "Asia/Hong_Kong",
    name: "Hong Kong (HKT)",
    priority: 44,
    iana: "Asia/Hong_Kong",
    aliases: ["hong kong"],
  }),
  namedZone({
    code: "Asia/Taipei",
    label: "Asia/Taipei",
    name: "Taipei (CST)",
    priority: 45,
    iana: "Asia/Taipei",
    aliases: ["taipei", "taiwan"],
  }),
  namedZone({
    code: "Asia/Jakarta",
    label: "Asia/Jakarta",
    name: "Jakarta (WIB)",
    priority: 46,
    iana: "Asia/Jakarta",
    aliases: ["jakarta", "indonesia"],
  }),
  namedZone({
    code: "Asia/Manila",
    label: "Asia/Manila",
    name: "Manila (PHT)",
    priority: 47,
    iana: "Asia/Manila",
    aliases: ["manila", "philippines"],
  }),
  namedZone({
    code: "Asia/Kolkata",
    label: "Asia/Kolkata",
    name: "Kolkata / Mumbai (IST)",
    priority: 48,
    iana: "Asia/Kolkata",
    aliases: ["kolkata", "mumbai", "delhi", "india"],
  }),
  namedZone({
    code: "Asia/Dubai",
    label: "Asia/Dubai",
    name: "Dubai (GST)",
    priority: 49,
    iana: "Asia/Dubai",
    aliases: ["dubai", "uae"],
  }),
  namedZone({
    code: "Asia/Jerusalem",
    label: "Asia/Jerusalem",
    name: "Jerusalem (IST/IDT)",
    priority: 50,
    iana: "Asia/Jerusalem",
    aliases: ["jerusalem", "tel aviv", "israel"],
  }),
  namedZone({
    code: "America/New_York",
    label: "America/New_York",
    name: "New York (ET)",
    priority: 51,
    iana: "America/New_York",
    aliases: ["new york", "nyc"],
  }),
  namedZone({
    code: "America/Chicago",
    label: "America/Chicago",
    name: "Chicago (CT)",
    priority: 52,
    iana: "America/Chicago",
    aliases: ["chicago"],
  }),
  namedZone({
    code: "America/Denver",
    label: "America/Denver",
    name: "Denver (MT)",
    priority: 53,
    iana: "America/Denver",
    aliases: ["denver"],
  }),
  namedZone({
    code: "America/Los_Angeles",
    label: "America/Los_Angeles",
    name: "Los Angeles (PT)",
    priority: 54,
    iana: "America/Los_Angeles",
    aliases: ["los angeles", "san francisco"],
  }),
  namedZone({
    code: "America/Toronto",
    label: "America/Toronto",
    name: "Toronto (ET)",
    priority: 55,
    iana: "America/Toronto",
    aliases: ["toronto", "canada"],
  }),
  namedZone({
    code: "America/Sao_Paulo",
    label: "America/Sao_Paulo",
    name: "Sao Paulo (BRT)",
    priority: 56,
    iana: "America/Sao_Paulo",
    aliases: ["sao paulo", "brazil"],
  }),
  namedZone({
    code: "Europe/London",
    label: "Europe/London",
    name: "London (GMT/BST)",
    priority: 57,
    iana: "Europe/London",
    aliases: ["london", "uk"],
  }),
  namedZone({
    code: "Europe/Paris",
    label: "Europe/Paris",
    name: "Paris (CET/CEST)",
    priority: 58,
    iana: "Europe/Paris",
    aliases: ["paris", "france"],
  }),
  namedZone({
    code: "Europe/Berlin",
    label: "Europe/Berlin",
    name: "Berlin (CET/CEST)",
    priority: 59,
    iana: "Europe/Berlin",
    aliases: ["berlin", "germany"],
  }),
  namedZone({
    code: "Europe/Athens",
    label: "Europe/Athens",
    name: "Athens (EET/EEST)",
    priority: 60,
    iana: "Europe/Athens",
    aliases: ["athens", "greece"],
  }),
  namedZone({
    code: "Europe/Moscow",
    label: "Europe/Moscow",
    name: "Moscow (MSK)",
    priority: 61,
    iana: "Europe/Moscow",
    aliases: ["moscow"],
  }),
  namedZone({
    code: "Australia/Sydney",
    label: "Australia/Sydney",
    name: "Sydney (AEST/AEDT)",
    priority: 62,
    iana: "Australia/Sydney",
    aliases: ["sydney", "australia"],
  }),
  namedZone({
    code: "Pacific/Auckland",
    label: "Pacific/Auckland",
    name: "Auckland (NZST/NZDT)",
    priority: 63,
    iana: "Pacific/Auckland",
    aliases: ["auckland", "new zealand"],
  }),
];

const byPriority: Order.Order<TimeZoneEntry> = Order.mapInput(
  Order.Number,
  (entry: TimeZoneEntry) => entry.priority,
);

const ALL_ZONES = Arr.sort(CURATED_ZONES, byPriority);

const BY_EXACT_CODE = HashMap.fromIterable<string, TimeZoneEntry>(
  Arr.map(ALL_ZONES, (z) => [z.code, z] as const),
);

const BY_LOWER_TOKEN = HashMap.fromIterable<string, TimeZoneEntry>(
  Arr.flatMap(ALL_ZONES, (z) => [
    [z.code.toLowerCase(), z] as const,
    [z.name.toLowerCase(), z] as const,
    ...Arr.map(z.aliases, (alias) => [alias.toLowerCase(), z] as const),
  ]),
);

const captureGroup = (matched: RegExpMatchArray, index: number): string =>
  Option.getOrElse(Option.flatMap(Arr.get(matched, index), Option.fromNullishOr), () => "");

const UTC_OFFSET_REGEX = EffectRegExp.RegExp(
  "^(?:UTC|GMT)\\s*([+-])(\\d{1,2})(?::?(\\d{2}))?$",
  "iu",
);

const parseDynamicOffset = (raw: string): Option.Option<TimeZoneEntry> =>
  Str.match(UTC_OFFSET_REGEX)(raw).pipe(
    Option.flatMap((matched) => {
      const sign = captureGroup(matched, 1) || "+";
      const hoursStr = captureGroup(matched, 2);
      const minutesStr = captureGroup(matched, 3) || "0";
      const hours = Number.parseInt(hoursStr, 10);
      const minutes = Number.parseInt(minutesStr, 10);

      if (hours > 14 || minutes >= 60) {
        return Option.none();
      }

      const signed = (hours * 60 + minutes) * (sign === "-" ? -1 : 1);
      const paddedHours = String(hours).padStart(2, "0");
      const paddedMinutes = String(minutes).padStart(2, "0");
      const code = `UTC${sign}${paddedHours}:${paddedMinutes}`;

      return Option.some(
        offsetZone({
          code,
          label: code,
          name: `Fixed Offset (${code})`,
          priority: 999,
          offsetMinutes: signed,
        }),
      );
    }),
  );

const parseDynamicIana = (raw: string): Option.Option<TimeZoneEntry> => {
  if (!raw.includes("/")) {
    return Option.none();
  }

  return DateTime.zoneMakeNamed(raw).pipe(
    Option.map((zone) =>
      namedZone({
        code: zone.id,
        label: zone.id,
        name: `IANA Time Zone (${zone.id})`,
        priority: 999,
        iana: zone.id,
      }),
    ),
  );
};

const lookup = (token: string): Option.Option<TimeZoneEntry> => {
  const trimmed = Str.trim(token);

  if (trimmed.length === 0) {
    return Option.none();
  }

  return HashMap.get(BY_EXACT_CODE, trimmed).pipe(
    Option.orElse(() => HashMap.get(BY_EXACT_CODE, trimmed.toUpperCase())),
    Option.orElse(() => HashMap.get(BY_LOWER_TOKEN, trimmed.toLowerCase())),
    Option.orElse(() => parseDynamicOffset(trimmed)),
    Option.orElse(() => parseDynamicIana(trimmed)),
  );
};

const toEffectTimeZone = (entry: TimeZoneEntry): Option.Option<DateTime.TimeZone> =>
  ZoneSpec.$match(entry.spec, {
    Named: ({ iana }) => DateTime.zoneMakeNamed(iana),
    Offset: ({ offsetMinutes }) => Option.some(DateTime.zoneMakeOffset(offsetMinutes * 60_000)),
  });

const compatibleTargets = (from: TimeZoneEntry): ReadonlyArray<TimeZoneEntry> =>
  Arr.filter(ALL_ZONES, (candidate) => candidate.code !== from.code);

const matchesQuery = (entry: TimeZoneEntry, queryLower: string): boolean => {
  if (queryLower.length === 0) {
    return true;
  }

  return (
    entry.code.toLowerCase().includes(queryLower) ||
    entry.label.toLowerCase().includes(queryLower) ||
    entry.name.toLowerCase().includes(queryLower) ||
    "timezone".includes(queryLower) ||
    Arr.some(entry.aliases, (alias) => alias.toLowerCase().includes(queryLower))
  );
};

const scoreZone = (entry: TimeZoneEntry, queryLower: string): number => {
  const codeLower = entry.code.toLowerCase();

  if (codeLower === queryLower) {
    return entry.priority;
  }

  if (codeLower.startsWith(queryLower)) {
    return 1_000 + entry.priority;
  }

  if (entry.name.toLowerCase().startsWith(queryLower)) {
    return 2_000 + entry.priority;
  }

  return 3_000 + entry.priority;
};

const orderByScore = (queryLower: string): Order.Order<TimeZoneEntry> =>
  Order.mapInput(Order.Number, (entry: TimeZoneEntry) => scoreZone(entry, queryLower));

const search = (query: string): ReadonlyArray<TimeZoneEntry> => {
  const queryLower = Str.trim(query).toLowerCase();
  const matched = Arr.filter(ALL_ZONES, (entry) => matchesQuery(entry, queryLower));

  return Arr.sort(matched, orderByScore(queryLower));
};

type ParsedTimeInput = Data.TaggedEnum<{
  readonly Now: {};
  readonly EpochMillis: {
    readonly epochMillis: number;
  };
  readonly TimeOnly: {
    readonly hours: number;
    readonly minutes: number;
    readonly seconds: number;
  };
  readonly DateAndTime: {
    readonly year: number;
    readonly month: number;
    readonly day: number;
    readonly hours: number;
    readonly minutes: number;
    readonly seconds: number;
  };
}>;

const ParsedTimeInput = Data.taggedEnum<ParsedTimeInput>();

const DISCORD_TS_REGEX = EffectRegExp.RegExp("^<t:(-?\\d{1,13})(?::[tTdDfFR])?>$", "u");
const UNIX_EPOCH_REGEX = EffectRegExp.RegExp("^(-?\\d{9,13})$", "u");

const CLOCK_REGEX = EffectRegExp.RegExp(
  "^(?:(\\d{4})-(\\d{1,2})-(\\d{1,2})(?:[T\\s]+))?(\\d{1,2})(?::(\\d{2}))?(?::(\\d{2}))?\\s*(am|pm)?$",
  "iu",
);

const normalizeHour = (rawHour: number, meridiem: string): Option.Option<number> => {
  if (meridiem.length === 0) {
    if (rawHour < 0 || rawHour > 23) {
      return Option.none();
    }

    return Option.some(rawHour);
  }

  if (rawHour < 1 || rawHour > 12) {
    return Option.none();
  }

  const lower = meridiem.toLowerCase();

  if (lower === "am") {
    return Option.some(rawHour === 12 ? 0 : rawHour);
  }

  return Option.some(rawHour === 12 ? 12 : rawHour + 12);
};

const parseTimeInput = (raw: string): Option.Option<ParsedTimeInput> => {
  const trimmed = Str.trim(raw);

  if (trimmed.length === 0 || trimmed.toLowerCase() === "now") {
    return Option.some(ParsedTimeInput.Now());
  }

  const discordTs = Str.match(DISCORD_TS_REGEX)(trimmed).pipe(
    Option.map((matched) => {
      const secs = Number.parseInt(captureGroup(matched, 1) || "0", 10);

      return ParsedTimeInput.EpochMillis({ epochMillis: secs * 1000 });
    }),
  );

  if (Option.isSome(discordTs)) {
    return discordTs;
  }

  const unixEpoch = Str.match(UNIX_EPOCH_REGEX)(trimmed).pipe(
    Option.map((matched) => {
      const token = captureGroup(matched, 1) || "0";
      const digits = token.startsWith("-") ? token.length - 1 : token.length;
      const numeric = Number.parseInt(token, 10);
      const epochMillis = digits >= 12 ? numeric : numeric * 1000;

      return ParsedTimeInput.EpochMillis({ epochMillis });
    }),
  );

  if (Option.isSome(unixEpoch)) {
    return unixEpoch;
  }

  return Str.match(CLOCK_REGEX)(trimmed).pipe(
    Option.flatMap((matched) => {
      const yearStr = captureGroup(matched, 1);
      const monthStr = captureGroup(matched, 2);
      const dayStr = captureGroup(matched, 3);
      const hourStr = captureGroup(matched, 4);
      const minStr = captureGroup(matched, 5);
      const secStr = captureGroup(matched, 6);
      const meridiem = captureGroup(matched, 7);

      if (minStr.length === 0 && meridiem.length === 0) {
        return Option.none();
      }

      const rawHour = Number.parseInt(hourStr, 10);
      const minutes = minStr.length === 0 ? 0 : Number.parseInt(minStr, 10);
      const seconds = secStr.length === 0 ? 0 : Number.parseInt(secStr, 10);

      if (minutes < 0 || minutes > 59 || seconds < 0 || seconds > 59) {
        return Option.none();
      }

      return normalizeHour(rawHour, meridiem).pipe(
        Option.flatMap((hours) => {
          if (yearStr.length === 0) {
            return Option.some(ParsedTimeInput.TimeOnly({ hours, minutes, seconds }));
          }

          const year = Number.parseInt(yearStr, 10);
          const month = Number.parseInt(monthStr, 10);
          const day = Number.parseInt(dayStr, 10);

          if (month < 1 || month > 12 || day < 1 || day > 31) {
            return Option.none();
          }

          return Option.some(
            ParsedTimeInput.DateAndTime({ year, month, day, hours, minutes, seconds }),
          );
        }),
      );
    }),
  );
};

export type TimeZoneConversionOutcome = Data.TaggedEnum<{
  readonly Success: {
    readonly fromZoned: DateTime.Zoned;
    readonly toZoned: DateTime.Zoned;
    readonly from: TimeZoneEntry;
    readonly to: TimeZoneEntry;
  };
  readonly InvalidValueType: {
    readonly raw: string;
    readonly from: TimeZoneEntry;
    readonly to: TimeZoneEntry;
  };
}>;

export const TimeZoneConversionOutcome = Data.taggedEnum<TimeZoneConversionOutcome>();

const resolveSourceZoned = (
  parsedTime: ParsedTimeInput,
  fromZone: DateTime.TimeZone,
  referenceUtc: DateTime.Utc,
): Option.Option<DateTime.Zoned> =>
  ParsedTimeInput.$match(parsedTime, {
    Now: () => Option.some(DateTime.setZone(referenceUtc, fromZone)),
    EpochMillis: ({ epochMillis }) =>
      DateTime.make(epochMillis).pipe(Option.map((utc) => DateTime.setZone(utc, fromZone))),
    TimeOnly: ({ hours, minutes, seconds }) => {
      const todayInFrom = DateTime.toParts(DateTime.setZone(referenceUtc, fromZone));

      return DateTime.makeZoned(
        {
          year: todayInFrom.year,
          month: todayInFrom.month,
          day: todayInFrom.day,
          hour: hours,
          minute: minutes,
          second: seconds,
        },
        {
          timeZone: fromZone,
          adjustForTimeZone: true,
        },
      );
    },
    DateAndTime: ({ year, month, day, hours, minutes, seconds }) =>
      DateTime.makeZoned(
        { year, month, day, hour: hours, minute: minutes, second: seconds },
        {
          timeZone: fromZone,
          adjustForTimeZone: true,
        },
      ),
  });

const convert = (
  rawTime: string,
  from: TimeZoneEntry,
  to: TimeZoneEntry,
  referenceUtc: DateTime.Utc,
): TimeZoneConversionOutcome => {
  const parsedTimeOpt = parseTimeInput(rawTime);

  if (Option.isNone(parsedTimeOpt)) {
    return TimeZoneConversionOutcome.InvalidValueType({ raw: rawTime, from, to });
  }

  const resolvedZones = Option.all([toEffectTimeZone(from), toEffectTimeZone(to)]);

  if (Option.isNone(resolvedZones)) {
    return TimeZoneConversionOutcome.InvalidValueType({ raw: rawTime, from, to });
  }

  const [fromZone, toZone] = resolvedZones.value;
  const fromZonedOpt = resolveSourceZoned(parsedTimeOpt.value, fromZone, referenceUtc);

  if (Option.isNone(fromZonedOpt)) {
    return TimeZoneConversionOutcome.InvalidValueType({ raw: rawTime, from, to });
  }

  const fromZoned = fromZonedOpt.value;
  const toZoned = DateTime.setZone(fromZoned, toZone);

  return TimeZoneConversionOutcome.Success({ fromZoned, toZoned, from, to });
};

const pad2 = (n: number): string => String(n).padStart(2, "0");

const formatClock = (zoned: DateTime.Zoned): string => {
  const parts = DateTime.toParts(zoned);
  const base = `${pad2(parts.hour)}:${pad2(parts.minute)}`;

  return parts.second === 0 ? base : `${base}:${pad2(parts.second)}`;
};

const formatDate = (zoned: DateTime.Zoned): string => {
  const parts = DateTime.toParts(zoned);

  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
};

const formatUtcOffset = (zoned: DateTime.Zoned): string => {
  const iso = DateTime.zonedOffsetIso(zoned);

  return iso === "Z" ? "UTC+00:00" : `UTC${iso}`;
};

const formatEquation = (
  fromZoned: DateTime.Zoned,
  toZoned: DateTime.Zoned,
  from: TimeZoneEntry,
  to: TimeZoneEntry,
): string => {
  const fromDate = formatDate(fromZoned);
  const toDate = formatDate(toZoned);
  const fromClock = formatClock(fromZoned);
  const toClock = formatClock(toZoned);

  if (fromDate === toDate) {
    return `${fromClock} ${from.label} = ${toClock} ${to.label}`;
  }

  return `${fromDate} ${fromClock} ${from.label} = ${toDate} ${toClock} ${to.label}`;
};

const formatDescription = (
  fromZoned: DateTime.Zoned,
  toZoned: DateTime.Zoned,
  from: TimeZoneEntry,
  to: TimeZoneEntry,
): string => {
  const unixSeconds = Math.floor(DateTime.toEpochMillis(fromZoned) / 1000);
  const legend = `-# ${from.label}: ${from.name} (${formatUtcOffset(fromZoned)}) · ${to.label}: ${to.name} (${formatUtcOffset(toZoned)})`;

  return `Your local time: <t:${unixSeconds}:F> (<t:${unixSeconds}:R>)\n${legend}`;
};

export const TimeZoneCatalog = {
  all: ALL_ZONES,
  lookup,
  compatibleTargets,
  matchesQuery,
  scoreZone,
  orderByScore,
  search,
} as const;

export const TimeZoneConverter = {
  convert,
  formatClock,
  formatEquation,
  formatDescription,
} as const;
