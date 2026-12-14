import "server-only";
import { getCountries, getCountryCallingCode, getExampleNumber, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";
import examples from "libphonenumber-js/mobile/examples";

export interface CountryOption {
  code: CountryCode;
  name: string;
  callingCode: string;
  /** A sample mobile number in national format, for the placeholder. */
  example: string;
}

/** Every country libphonenumber knows, Nigeria first, then by name. Built on the server so names match in every browser. */
export function countryOptions(): CountryOption[] {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const options = getCountries().map((code) => ({
    code,
    name: names.of(code) ?? code,
    callingCode: getCountryCallingCode(code),
    example: getExampleNumber(code, examples)?.formatNational() ?? "",
  }));
  options.sort((a, b) => (a.code === "NG" ? -1 : b.code === "NG" ? 1 : a.name.localeCompare(b.name, "en")));
  return options;
}

export function isSupportedCountry(code: string): code is CountryCode {
  return (getCountries() as string[]).includes(code);
}

/**
 * FR-03: validates a phone number against the selected country's numbering
 * plan and returns it in E.164 (+2348012345678), or null if it is not valid
 * for that country.
 */
export function normalizePhone(input: string, country: CountryCode): string | null {
  const parsed = parsePhoneNumberFromString(input.trim(), country);
  if (!parsed || !parsed.isValid() || parsed.country !== country) return null;
  return parsed.number;
}
