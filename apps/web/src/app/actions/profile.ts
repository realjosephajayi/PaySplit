"use server";

import { profiles } from "@paysplit/db";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getOrCreateProfile, requireVerifiedUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { isSupportedCountry, normalizePhone } from "@/lib/phone";
import { field, type FormState } from "@/lib/validation";

/**
 * FR-03: saves country and phone number to the signed-in user's profile.
 * The user id comes from the verified session, never from the form.
 */
export async function saveProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireVerifiedUser("/onboarding/profile");
  const country = field(formData, "country").trim().toUpperCase();
  const phone = field(formData, "phone");
  const values = { country, phone };

  const fieldErrors: Record<string, string[]> = {};
  if (!country) fieldErrors.country = ["Choose your country."];
  else if (!isSupportedCountry(country)) fieldErrors.country = ["Choose a country from the list."];
  if (!phone.trim()) fieldErrors.phone = ["Enter your phone number."];

  let phoneE164: string | null = null;
  if (Object.keys(fieldErrors).length === 0 && isSupportedCountry(country)) {
    phoneE164 = normalizePhone(phone, country);
    if (!phoneE164) fieldErrors.phone = ["That is not a valid phone number for the country you chose."];
  }
  if (!phoneE164 || Object.keys(fieldErrors).length > 0) {
    return { status: "error", message: "Check the highlighted fields.", fieldErrors, values };
  }

  await getOrCreateProfile(user);
  await getDb()
    .update(profiles)
    .set({ country, phoneE164, profileCompletedAt: new Date() })
    .where(eq(profiles.id, user.id));

  redirect("/dashboard?profile=saved");
}
