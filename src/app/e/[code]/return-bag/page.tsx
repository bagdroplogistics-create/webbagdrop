import type { Metadata } from "next";
import ReturnBag from "./ReturnBag";

/** /e/[code]/return-bag — standalone Y2K Wedding Return-Bag booking
 *  (Udaipur -> Mumbai, one way). Independent of the full wedding wizard:
 *  no onward booking required, no sign-in, no event-open gate. See
 *  src/app/api/y2k/return-bag/route.ts for why. */
export const metadata: Metadata = {
  title: "Return Bag · Y2K Wedding",
  robots: { index: false, follow: false },
};

export default function ReturnBagPage() {
  return <ReturnBag />;
}
