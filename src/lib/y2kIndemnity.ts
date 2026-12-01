/** DRAFT — PENDING LEGAL REVIEW. The Y2K-WED pre-pickup indemnity bond.
 *  A separate, wedding-only bond — NOT the general booking bond in
 *  ./indemnity.ts, which governs a different, already-live flow and must
 *  not be touched by this feature.
 *
 *  Adapted directly from Bagdrop's own "Undertaking for Moving Baggage
 *  Goods & Household Goods" letter (the founder's reference PDF — same
 *  opening confirmation, the same care/liability and indemnify paragraphs,
 *  and the same 12-item "Items not allowed with BAGDROP Travelling" list
 *  with alcohol called out on its own), with three changes for this
 *  wedding-only flow:
 *   1. the wording is for a wedding family's bags, not a household move;
 *   2. the jewellery/valuables line is pulled OUT of the opening paragraph
 *      into its own prominent section with its own mandatory checkbox —
 *      per the founder's explicit instruction, never folded into the
 *      general declaration tick;
 *   3. "sign and email us the letter" becomes "sign digitally on this
 *      page" — there is no physical copy to post.
 *  Do not change this text without also bumping Y2K_BOND_VERSION, and do
 *  not rely on it in production until counsel has reviewed it (see the
 *  project plan). */

export const Y2K_BOND_VERSION = "2026-12-01.2-draft";

export interface BondItem { id: string; text: string }

/** The opening confirmation + declaration, in the reference letter's own
 *  flowing-paragraph style, adapted for a wedding family's bags rather
 *  than a household relocation. {{name}}/{{idLine}}/{{event}} are filled
 *  in by the signing page, same spirit as the original's blank lines. */
export const Y2K_OPENING = (name: string, idLine: string, event: string) =>
  `I, ${name || "the undersigned"}, hereby confirm ${idLine} and that I have engaged Bagdrop Logistics Solutions to move my family's bags for ${event || "this wedding event"}.`;

export const Y2K_DECLARATIONS: BondItem[] = [
  { id: "a.goods", text: "I declare that the bags handed to Bagdrop contain only my own or my family's personal belongings for this wedding event — clothing, footwear, gifts and personal items — and are not for sale. There is nothing illegal inside them, and nothing listed as hazardous or banned by the government." },
  { id: "a.care", text: "I understand and acknowledge that Bagdrop Logistics Solutions will take utmost care and handle the bags with care during transportation. However, I also acknowledge that any loss or breakage during transportation will not be the responsibility of Bagdrop Logistics Solutions, though they will make every effort to minimise any potential damage." },
];

/** The jewellery/valuables exclusion — pulled out of the opening
 *  declaration into its own prominent card with its own mandatory
 *  checkbox, per the founder's explicit instruction. The reference
 *  letter's own wording ("do not contain any valuables, cash, jewelry or
 *  any other expensive items") is kept, just elevated and made explicit. */
export const JEWELLERY_ACK_ID = "jewellery.ack";
export const JEWELLERY_EXCLUSION = {
  title: "Jewellery and valuables are NOT accepted",
  text: "I confirm that the bags handed to Bagdrop do not contain any valuables, cash, jewellery (real or artificial) or any other expensive items. I will carry jewellery, cash and valuables with me personally, or arrange safe-deposit with the venue/hotel — never inside a bag collected by Bagdrop. If any such item is later found inside a bag, Bagdrop has no liability for its loss, damage or theft.",
};

/** The reference letter's own "Items not allowed with BAGDROP Travelling"
 *  grid — kept verbatim as a flat list, alcohol called out separately
 *  exactly as the original highlights it on its own line. */
export const Y2K_PROHIBITED_ITEMS: string[] = [
  "Lighters, matchsticks", "Flammable liquids", "Toxic substances", "Corrosives",
  "Lithium batteries", "Flammable gas", "E-cigarettes / vapes", "Infectious substances",
  "Radioactive materials", "Explosives / ammunition", "Power banks",
];
export const ALCOHOL_LINE = "Alcohol is strictly prohibited in your baggage.";

export const Y2K_UNDERTAKINGS: BondItem[] = [
  { id: "c.indemnify", text: "I agree to indemnify and hold Bagdrop Logistics Solutions harmless from any and all claims, losses, damages, liabilities, costs and expenses arising out of or in connection with the transportation of my bags, including anything arising from a breach of the jewellery/valuables confirmation or the prohibited-items list above." },
  { id: "c.confirm", text: "I further confirm that I have read and understood the terms and conditions of this undertaking and agree to be bound by them." },
];

export const Y2K_REQUIRED_IDS: string[] = [
  ...Y2K_DECLARATIONS.map((d) => d.id),
  ...Y2K_UNDERTAKINGS.map((u) => u.id),
];

/** The exact text agreed — hashed and stored with every signature. */
export function y2kBondText(name: string, idLine: string, event: string): string {
  return [
    `Bagdrop Y2K-WED indemnity bond v${Y2K_BOND_VERSION}`,
    Y2K_OPENING(name, idLine, event),
    ...Y2K_DECLARATIONS.map((d) => `[${d.id}] ${d.text}`),
    `[${JEWELLERY_ACK_ID}] ${JEWELLERY_EXCLUSION.title}: ${JEWELLERY_EXCLUSION.text}`,
    `Items not allowed: ${Y2K_PROHIBITED_ITEMS.join(", ")}. ${ALCOHOL_LINE}`,
    ...Y2K_UNDERTAKINGS.map((u) => `[${u.id}] ${u.text}`),
  ].join("\n");
}
