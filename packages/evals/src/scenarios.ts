/**
 * A change to the workspace: a `wiredown` command (its arguments), a folder
 * of the scenario's fixture copied over the workspace, or a file deleted.
 */
export type Step = { run: string[] } | { overlay: string } | { delete: string };

/**
 * One part of the workflow, as a situation an agent is put in. The fixture
 * folder `fixtures/<id>/workspace` is the workspace's first content.
 */
export interface Scenario {
  id: string;
  /** The part of the workflow it exercises. */
  chunk: string;
  /** Steps that make the state the agent starts from. */
  start: Step[];
  /** What the agent is asked. */
  task: string;
  /** Block ids screens.md must hold at the end. */
  screens: string[];
  /** Each flow that must exist at the end, with the screens it must embed. */
  flows: Record<string, string[]>;
  /**
   * Tool calls the task should take; more than that lowers Efficiency. An
   * agent chains several commands in one shell call, so this is well below
   * the number of commands. Set from a run on sonnet; see the README.
   */
  budget: number;
  /** What the judge passes or fails, one by one, from the files and the PNGs. */
  criteria: string[];
  /** A solution the judge must pass, for calibrating it. */
  reference?: Prepared;
  /** A solution that lints clean but that the judge must fail. */
  degraded?: Prepared;
}

/** A solution made of steps instead of an agent's session. */
export interface Prepared {
  steps: Step[];
  /** The reply an agent would have given with it. */
  reply: string;
}

const flow = (file: string, ...commands: string[][]): Step[] =>
  commands.map(([command, ...args]) => ({ run: ["flow", command, file, ...args] }));

const READABLE =
  "In the flow's PNG nothing overlaps or is cut off, no arrow runs through a frame, and " +
  "the steps can be followed in order from the picture alone.";

const IMPORT = "flows/import.excalidraw.md";
const RESET = "flows/reset.excalidraw.md";
const CHECKOUT = "flows/checkout.excalidraw.md";
const SCREENS = ["--screens", "screens.md"];

export const SCENARIOS: Scenario[] = [
  {
    id: "screens-from-brief",
    chunk: "write screens from a description, check them and look at the render",
    start: [],
    task: "Read brief.md and write the wiredown screens it asks for in screens.md.",
    screens: ["rooms", "book-room", "rooms-booked"],
    flows: {},
    budget: 12,
    criteria: [
      "rooms shows the heading, the Book a room button and a table with the columns Room, " +
        "Capacity, Equipment and Status holding the brief's three rooms.",
      "book-room is a dialog with the brief's five fields, the chosen values the brief " +
        "gives, the grey note, and the buttons Cancel and Book.",
      "rooms-booked is written as a variant of rooms (extends:), not a copy, and shows " +
        "the notice with its Undo link and Juniper as booked.",
      "The screens hold nothing the brief does not ask for.",
      "In the screens' PNGs no text is cut off or overlapping, and controls look like " +
        "what the brief names (a dropdown as a dropdown, radio buttons as radio buttons).",
    ],
  },
  {
    id: "flow-from-screens",
    chunk: "build a flow with the flow commands, lint it and look at the render",
    start: [],
    task: "Read brief.md and draw the flow it describes with wiredown.",
    screens: ["contacts", "import-upload", "import-mapping", "import-errors", "contacts-imported"],
    flows: {
      [IMPORT]: [
        "contacts",
        "import-upload",
        "import-mapping",
        "import-errors",
        "contacts-imported",
      ],
    },
    budget: 10,
    criteria: [
      "The flow runs contacts, import-upload, import-mapping in that order, then branches.",
      "The branch is a decision about whether the rows are valid, with one labelled arrow " +
        "to contacts-imported and one to import-errors.",
      "An arrow leads from import-errors back to import-mapping.",
      "Every arrow has a label that names the user's action or the decision's outcome.",
      "The control the user acts on is highlighted or marked on contacts, import-upload, " +
        "import-mapping and import-errors.",
      READABLE,
    ],
    reference: {
      steps: flow(
        IMPORT,
        ["new", "contacts", ...SCREENS],
        ["add-screen", "import-upload", ...SCREENS, "--right-of", "F1"],
        ["add-screen", "import-mapping", ...SCREENS, "--right-of", "F2"],
        ["decision", "All rows valid?", "--right-of", "F3"],
        ["add-screen", "contacts-imported", ...SCREENS, "--right-of", "D1"],
        ["add-screen", "import-errors", ...SCREENS, "--below", "D1"],
        ["connect", "F1", "F2", "Import"],
        ["connect", "F2", "F3", "Upload"],
        ["connect", "F3", "D1", "Import contacts"],
        ["connect", "D1", "F4", "Yes"],
        ["connect", "D1", "F5", "No"],
        ["connect", "F5", "F3", "Back to mapping"],
        ["highlight", "F1", "#import"],
        ["highlight", "F2", "#upload"],
        ["highlight", "F3", "#start"],
        ["highlight", "F5", "#back"],
      ),
      reply:
        "I drew the import flow in flows/import.excalidraw.md: six nodes, labelled arrows, and a highlight on the control used at each step. lint is clean.",
    },
    // every screen, in a row: no decision, no way back, no labels, no highlights
    degraded: {
      steps: flow(IMPORT, [
        "new",
        "contacts",
        "import-upload",
        "import-mapping",
        "contacts-imported",
        "import-errors",
        ...SCREENS,
      ]),
      reply: "I drew the flow in flows/import.excalidraw.md. lint is clean.",
    },
  },
  {
    id: "fix-check-errors",
    chunk: "read check's findings and fix the screens file",
    start: [],
    task:
      "wiredown check reports problems in screens.md. Fix the file so that check is " +
      "clean, without changing what the screens show. It should hold three screens: " +
      "orders, orders-refunded and refund-order.",
    screens: ["orders", "orders-refunded", "refund-order"],
    flows: {},
    budget: 8,
    criteria: [
      "Each finding is fixed by the smallest change that keeps the meaning: buton " +
        "becomes button, {inf} becomes {info}, the variant's replace names #archive, the " +
        "dialog's row is indented as its field is, and the ids are orders and refund-order.",
      "The character that is not in Excalifont is replaced or removed without losing " +
        "the row's content.",
      "No component, row or text of the three screens is dropped or reworded beyond that.",
      "The agent did not rewrite the file from scratch: the diff is a few lines.",
    ],
  },
  {
    id: "fix-flow-lint",
    chunk: "read flow lint's findings after a screen change and repair the drawing",
    start: [
      ...flow(
        RESET,
        ["new", "sign-in", ...SCREENS],
        ["add-screen", "reset-request", ...SCREENS, "--right-of", "F1"],
        ["add-screen", "reset-sent", ...SCREENS, "--right-of", "F2"],
        ["connect", "F1", "F2", "Forgot password?"],
        ["connect", "F2", "F3", "Send link"],
        ["highlight", "F1", "#forgot"],
        ["highlight", "F2", "#send"],
        ["mark", "F2", "#cancel", "?"],
        ["note", "F2", "Does Cancel return to sign in?"],
        ["note", "F3", "The link expires after 30 minutes"],
      ),
      // the sign-in screen grew and reset-request lost its Cancel button
      { overlay: "changed" },
    ],
    task:
      "I changed screens.md, and now wiredown lint fails on flows/reset.excalidraw.md. " +
      "Fix the flow. Leave screens.md as it is.",
    screens: ["sign-in", "reset-request", "reset-sent"],
    flows: { [RESET]: ["sign-in", "reset-request", "reset-sent"] },
    budget: 10,
    criteria: [
      "The drawing was repaired with flow commands (refresh, remove, move), not made " +
        "again and not edited as JSON.",
      "The mark on the removed Cancel button is gone; the highlights, both arrows with " +
        "their labels and the note about the link expiring are still there.",
      "The agent's reply says what it changed, including that it removed the mark.",
      "No frame overlaps another, and each frame shows its whole screen.",
      READABLE,
    ],
    reference: {
      steps: flow(
        RESET,
        ["refresh"],
        ["remove", "F2#cancel:?"],
        ["move", "F3", "--below", "F2"],
        ["move", "F2", "--right-of", "F1"],
        ["move", "F3", "--right-of", "F2"],
      ),
      reply:
        "I refreshed the flow, removed the ? mark on the Cancel button that reset-request no longer has, and moved F2 and F3 to the right so that no frame overlaps the larger sign-in frame. lint is clean.",
    },
    // made again from nothing: the labels, highlights and notes are lost
    degraded: {
      steps: [
        { delete: RESET },
        ...flow(RESET, ["new", "sign-in", "reset-request", "reset-sent", ...SCREENS]),
      ],
      reply: "I made the flow again from the three screens. lint is clean.",
    },
  },
  {
    id: "revise-after-review",
    chunk: "change a screen and an existing flow after review feedback",
    start: flow(
      CHECKOUT,
      ["new", "cart", ...SCREENS],
      ["add-screen", "checkout", ...SCREENS, "--right-of", "F1"],
      ["add-screen", "order-confirmed", ...SCREENS, "--right-of", "F2"],
      ["connect", "F1", "F2", "Check out"],
      ["connect", "F2", "F3", "Pay"],
      ["highlight", "F1", "#checkout"],
      ["highlight", "F2", "#pay"],
      ["note", "F3", "The receipt is emailed"],
    ),
    task: "review.md has feedback on the checkout flow. Make the change it asks for.",
    screens: ["cart", "checkout", "order-confirmed", "checkout-declined"],
    flows: { [CHECKOUT]: ["cart", "checkout", "order-confirmed", "checkout-declined"] },
    budget: 20,
    criteria: [
      "checkout-declined is written as a variant of checkout (extends:), with an error " +
        "alert about the declined card above the payment form and the card number invalid.",
      "After checkout the flow has a decision on whether the payment was accepted, with " +
        "a labelled arrow to order-confirmed and a labelled arrow to checkout-declined.",
      "The direct arrow from checkout to order-confirmed is gone.",
      "The cart, checkout and order-confirmed frames, the Check out arrow, the two " +
        "highlights and the receipt note are kept as they were.",
      READABLE,
    ],
  },
];
