import { getKycState } from "@paysplit/db";
import type { Metadata } from "next";
import { PageBody } from "@/components/app-shell";
import { redirect } from "next/navigation";
import { getOrCreateProfile, requireVerifiedUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { KycFrame, StepHeading } from "../kyc-frame";
import { KycFlow } from "./kyc-flow";

export const metadata: Metadata = { title: "Verify your identity · PaySplit" };

/**
 * FR-04, FR-05: Nigeria identity verification. Step 2 is BVN or NIN, step 3
 * is the liveness selfie. Resumes where the user stopped. Laid out as the
 * Figma "Complete KYC" frames.
 */
export default async function KycPage() {
  const user = await requireVerifiedUser("/onboarding/kyc");
  const profile = await getOrCreateProfile(user);
  if (!profile.profileCompletedAt) redirect("/onboarding/profile");
  const state = await getKycState(getDb(), user.id);

  const identityDone = state.identityStatus === "passed";
  const approved = state.status === "approved";

  return (
    <PageBody>
      <KycFrame current={approved ? 3 : identityDone ? 2 : 1} done={approved ? 3 : identityDone ? 2 : 1} previousHref="/onboarding/profile">
        {profile.country !== "NG" ? (
          <>
            <StepHeading title="Select Verification Region">Provide government identification credentials corresponding to your country.</StepHeading>
            <p role="status" className="rounded-xl border border-warning/50 bg-warning/5 p-4 text-gray-800">
              Identity verification is available for Nigeria in this version. International ID (passport or driver&apos;s licence) is not built yet.
            </p>
          </>
        ) : (
          <KycFlow initial={JSON.parse(JSON.stringify(state))} />
        )}
      </KycFrame>
    </PageBody>
  );
}
