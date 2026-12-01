import type { Metadata } from "next";
import { Suspense } from "react";
import BondSignClient from "./BondSignClient";

/** /bd/[token] — the Y2K-WED indemnity bond signing page. Signed link
 *  (src/lib/trackLinks.ts#bondToken); 404s on any invalid or foreign
 *  token, same pattern as /p/[token] (Move Pass), never the older
 *  raw-booking-id approach used by /verify/[id]. Lives at /bd rather than
 *  /b because /b/[plate] already exists and Next.js refuses two dynamic
 *  segments at the same route level. */

export const metadata: Metadata = {
  title: "Indemnity bond · Bagdrop",
  robots: { index: false, follow: false },
};

export default function BondPage({ params }: PageProps<"/bd/[token]">) {
  return (
    <Suspense fallback={null}>
      <Gate params={params} />
    </Suspense>
  );
}

async function Gate({ params }: { params: PageProps<"/bd/[token]">["params"] }) {
  const { token } = await params;
  return <BondSignClient token={decodeURIComponent(token)} />;
}
