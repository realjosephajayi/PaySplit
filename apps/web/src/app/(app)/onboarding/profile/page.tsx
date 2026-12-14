import type { Metadata } from "next";
import { PageBody } from "@/components/app-shell";
import { getOrCreateProfile, requireVerifiedUser } from "@/lib/auth";
import { countryOptions } from "@/lib/phone";
import { KycFrame, StepHeading } from "../kyc-frame";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Set up your profile · PaySplit" };

/** FR-03: country and phone number. Prefilled, so onboarding resumes where it stopped (FR-02). */
export default async function ProfileSetupPage() {
  const user = await requireVerifiedUser("/onboarding/profile");
  const profile = await getOrCreateProfile(user);
  const countries = countryOptions();
  const saved = profile.phoneE164 && profile.country ? { country: profile.country, phone: profile.phoneE164 } : null;
  const done = profile.kycStatus === "approved" ? 3 : profile.profileCompletedAt ? 1 : 0;

  return (
    <PageBody>
      <KycFrame current={0} done={done}>
        <StepHeading title="Profile Basics">Select your country and add your phone number. Your country decides how we verify your identity.</StepHeading>
        <ProfileForm countries={countries} saved={saved} />
      </KycFrame>
    </PageBody>
  );
}
