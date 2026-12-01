// The JSONPath reference panel's content: one sample document and every entry
// run on it. reference.test.ts runs each query through the core engine and
// checks the result written here, so the panel cannot drift from what the
// search really does. Plain data: the panel renders it as text nodes.

/** The document every entry's result is given for, shown at the top of the panel. */
export const SAMPLE = `{
  "store": "Corner shop",
  "open": true,
  "manager": null,
  "limit": 5,
  "first name": "Ada",
  "a.b": "dotted",
  "it's": "quoted",
  "unit-price": 2.5,
  "items": [
    {
      "name": "apple", "price": 1.5,
      "tags": ["fruit", "red"]
    },
    {
      "name": "bread", "price": 3,
      "tags": ["bakery"],
      "stock": { "count": 0 }
    },
    {
      "name": "cheese", "price": 12.0,
      "tags": [], "stock": { "count": 4 }
    },
    {
      "name": "Dates", "price": 79.0,
      "tags": ["fruit", "dried"]
    }
  ]
}`;

export type ReferenceEntry = {
  readonly query: string;
  /** One plain sentence on what the query selects. */
  readonly note: string;
  /** The values selected from SAMPLE, as compact JSON in result order. */
  readonly result?: string;
  /** A query other dialects accept: the start of the message it fails with. */
  readonly error?: string;
};

export type ReferenceGroup = {
  readonly title: string;
  readonly entries: readonly ReferenceEntry[];
  /** Points with no query of their own. */
  readonly notes?: readonly string[];
};

export const REFERENCE: readonly ReferenceGroup[] = [
  {
    title: "Basics",
    entries: [
      {
        query: "$.store",
        note: "A member of the root ($) by name.",
        result: '["Corner shop"]',
      },
      {
        query: "$['store']",
        note: "The same in brackets, which takes any name.",
        result: '["Corner shop"]',
      },
      {
        query: "$['first name']",
        note: "A name with a space needs brackets and quotes.",
        result: '["Ada"]',
      },
      {
        query: "$['a.b']",
        note: "A name with a dot: $.a.b would look for a then b.",
        result: '["dotted"]',
      },
      {
        query: `$["it's"]`,
        note: "A name with a quote: use the other quote...",
        result: '["quoted"]',
      },
      {
        query: "$['it\\'s']",
        note: "...or escape it with a backslash.",
        result: '["quoted"]',
      },
      {
        query: "$['unit-price']",
        note: "A name with a hyphen, or one starting with a digit, also needs brackets.",
        result: "[2.5]",
      },
      {
        query: "$.*",
        note: "Every top-level member; $[*] is the same, and $ alone is the whole document.",
        result:
          '["Corner shop",true,null,5,"Ada","dotted","quoted",2.5,[{"name":"apple","price":1.5,"tags":["fruit","red"]},{"name":"bread","price":3,"tags":["bakery"],"stock":{"count":0}},{"name":"cheese","price":12.0,"tags":[],"stock":{"count":4}},{"name":"Dates","price":79.0,"tags":["fruit","dried"]}]]',
      },
      {
        query: "$.items[0].*",
        note: "The wildcard * selects every member or item.",
        result: '["apple",1.5,["fruit","red"]]',
      },
      {
        query: "$..name",
        note: "Two dots (descendants, recursive descent) search at any depth.",
        result: '["apple","bread","cheese","Dates"]',
      },
      {
        query: "$..count",
        note: "Only where the name exists.",
        result: "[0,4]",
      },
      {
        query: "$..[?@.price > 10].name",
        note: "A filter at any depth: every array or object below the root.",
        result: '["cheese","Dates"]',
      },
    ],
  },
  {
    title: "Arrays",
    entries: [
      {
        query: "$.items[0].name",
        note: "Index from 0.",
        result: '["apple"]',
      },
      {
        query: "$.items[-1].name",
        note: "A negative index counts from the end.",
        result: '["Dates"]',
      },
      {
        query: "$.items[1:3].name",
        note: "A slice start:end; the end is not included.",
        result: '["bread","cheese"]',
      },
      {
        query: "$.items[:2].name",
        note: "A slice can leave out start or end: from the first or to the last.",
        result: '["apple","bread"]',
      },
      {
        query: "$.items[::2].name",
        note: "A slice with a step: every second item.",
        result: '["apple","cheese"]',
      },
      {
        query: "$.items[::-1].name",
        note: "A slice with a negative step selects backwards (reverse); the tree still lists the matches in file order.",
        result: '["Dates","cheese","bread","apple"]',
      },
      {
        query: "$.items[0,2].name",
        note: "A union lists several indexes...",
        result: '["apple","cheese"]',
      },
      {
        query: "$.items[0]['name','price']",
        note: "...or several names.",
        result: '["apple",1.5]',
      },
      {
        query: "$.items[0:2, -1].name",
        note: "A union can mix indexes, slices and filters.",
        result: '["apple","bread","Dates"]',
      },
      {
        query: "$..tags[0]",
        note: "The first item of every tags array.",
        result: '["fruit","bakery","fruit"]',
      },
    ],
  },
  {
    title: "Filters",
    entries: [
      {
        query: "$.items[?@.price > 10].name",
        note: "?filter keeps the items for which it is true; @ is the item.",
        result: '["cheese","Dates"]',
      },
      {
        query: "$.items[?@.name == 'bread'].price",
        note: "== compares; strings take single or double quotes.",
        result: "[3]",
      },
      {
        query: "$.items[?@.name != 'bread'].name",
        note: "!= is not equal.",
        result: '["apple","cheese","Dates"]',
      },
      {
        query: "$.items[?@.price <= 3].name",
        note: "< <= > >= compare numbers, or strings in code point order.",
        result: '["apple","bread"]',
      },
      {
        query: "$.items[?@.price > 1 && @.price < 10].name",
        note: "&& is and.",
        result: '["apple","bread"]',
      },
      {
        query: "$.items[?@.name == 'apple' || @.name == 'Dates'].name",
        note: "|| is or.",
        result: '["apple","Dates"]',
      },
      {
        query: "$.items[?(@.price < 2 || @.price > 10) && @.stock].name",
        note: "Parentheses group: a cheap or dear item that has stock.",
        result: '["cheese"]',
      },
      {
        query: "$.items[?@.price < 2 || @.price > 10 && @.stock].name",
        note: "Without them && binds tighter than ||, so apple passes on price alone.",
        result: '["apple","cheese"]',
      },
      {
        query: "$.items[?@.stock.count].name",
        note: "A query alone tests that it exists, even when its value is 0 (bread).",
        result: '["bread","cheese"]',
      },
      {
        query: "$.items[?@.stock.count != 4].name",
        note: "!= is also true when the member is missing; add && @.stock to exclude those.",
        result: '["apple","bread","Dates"]',
      },
      {
        query: "$.items[?!@.stock].name",
        note: "! is not: the items without stock.",
        result: '["apple","Dates"]',
      },
      {
        query: "$.items[?@.stock.count > 0].name",
        note: "@ goes as deep as needed.",
        result: '["cheese"]',
      },
      {
        query: "$.items[?@.price > $.limit].name",
        note: "$ inside a filter reads from the root.",
        result: '["cheese","Dates"]',
      },
      {
        query: "$.items[?@.tags[?@ == 'fruit']].name",
        note: "A filter inside a filter: items with a fruit tag.",
        result: '["apple","Dates"]',
      },
      {
        query: "$[?@ == true]",
        note: "Literals: true, false and null, as in JSON. A filter also tests each member of an object: this finds open.",
        result: "[true]",
      },
      {
        query: "$[?@ == null]",
        note: "null matches a null value, not a missing one: this finds manager.",
        result: "[null]",
      },
    ],
    notes: [
      "A number never equals or orders against a string: 3 is not '3'. There are no [] or {} literals: use length(@.tags) == 0.",
    ],
  },
  {
    title: "Functions",
    entries: [
      {
        query: "$.items[?length(@.tags) > 1].name",
        note: "length() of an array, an object, or a string.",
        result: '["apple","Dates"]',
      },
      {
        query: "$.items[?length(@.name) == 5].name",
        note: "length() of a string counts characters.",
        result: '["apple","bread","Dates"]',
      },
      {
        query: "$.items[?count(@.*) > 3].name",
        note: "count() is how many nodes a query selects.",
        result: '["bread","cheese"]',
      },
      {
        query: "$.items[?match(@.name, '[a-c].*')].name",
        note: "match() needs the regex to match the whole string.",
        result: '["apple","bread","cheese"]',
      },
      {
        query: "$.items[?search(@.name, 'a')].name",
        note: "search() finds the regex anywhere in the string (contains).",
        result: '["apple","bread","Dates"]',
      },
      {
        query: "$.items[?match(@.name, 'a')].name",
        note: "The same regex with match(): no name is just a.",
        result: "[]",
      },
      {
        query: "$.items[?value(@..count) == 4].name",
        note: "value() turns a query that selects one node into its value.",
        result: '["cheese"]',
      },
    ],
    notes: [
      "match() and search() take I-Regexp (RFC 9485), a small portable regex: . [a-z] * + ? {2,3} | ( ) and \\p{L} work; \\d, \\w, \\s, \\b, (?:...), lazy *? and lookarounds do not (write [0-9], [A-Za-z0-9_], [ \\t]), and ^ and $ are plain characters. There is no ignore-case flag: write [Dd]ates. A . does not match a line break.",
      "A pattern that is not I-Regexp makes match() and search() false, with no error.",
    ],
  },
  {
    title: "Notes",
    entries: [
      {
        query: "$.items[?@.price == 79].name",
        note: "Numbers compare exactly as written: 79.0 equals 79, and long numbers keep every digit.",
        result: '["Dates"]',
      },
      {
        query: "$.items.length",
        note: "There is no .length property: this looks for a member named length.",
        result: "[]",
      },
      {
        query: "$.items[?length(@.tags) == 0].name",
        note: "Use length() in a filter instead: the items with no tags.",
        result: '["cheese"]',
      },
      {
        query: "$.items[?(@.price < 10)].name",
        note: "Parentheses around a filter, as other dialects write it, are fine.",
        result: '["apple","bread"]',
      },
      {
        query: "$.items[(@.length-1)]",
        note: "Script expressions from other dialects are not supported; write $.items[-1].",
        error: "Expected a selector at column 9. Script expressions",
      },
      {
        query: "$.items[?@.name =~ /^a/]",
        note: "Regex literals are not supported; write $.items[?match(@.name, 'a.*')].",
        error: "Unexpected '=' at column 17. Regex literals",
      },
      {
        query: "$.items[?@.price * 2 > 10]",
        note: "Arithmetic is not supported; write $.items[?@.price > 5].",
        error: "Unexpected '*' at column 18. Arithmetic",
      },
      {
        query: "$.items[?@.price > 1 and @.price < 3]",
        note: "Write && and ||, not the words and, or.",
        error: "Unexpected 'a' at column 22. The words and, or",
      },
      {
        query: "$.items.length()",
        note: "There are no methods such as .length() or .sum().",
        error: "Unexpected '(' at column 15. Methods",
      },
    ],
    notes: [
      "The search lists the first 1,000 results and says 1,000+ when there are more.",
      "A query loads the whole document into memory, up to the memory limit in Settings; above it, use text search.",
      "This is RFC 9535 JSONPath. Other dialects (Goessner, Jayway, JSONPath-Plus) also allow scripts, .length, regex literals and arithmetic; the entries above show the RFC way.",
      "For Jayway's in, write @.x == 1 || @.x == 2; for contains, use search() or a nested filter @.tags[?@ == 'fruit']; empty is length(@.tags) == 0.",
      "A query selects values and cannot compute one: the number of results is shown in the search count.",
    ],
  },
];
