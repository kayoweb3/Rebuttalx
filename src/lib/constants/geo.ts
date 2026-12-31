/**
 * Pan-African reference data (single source of truth for regions, countries
 * and languages). Regions follow the African Union's five regions; country
 * codes are ISO 3166-1 alpha-2; timezones are each country's primary IANA zone
 * (multi-zone countries list the capital's zone).
 */
import type { AfricanRegion, ContentLanguage } from "@/types/database";

export const AFRICAN_REGIONS = [
  { slug: "west-africa", label: "West Africa" },
  { slug: "east-africa", label: "East Africa" },
  { slug: "southern-africa", label: "Southern Africa" },
  { slug: "north-africa", label: "North Africa" },
  { slug: "central-africa", label: "Central Africa" },
  { slug: "pan-african", label: "Pan-African (several regions)" },
] as const satisfies readonly { slug: AfricanRegion; label: string }[];

export const AFRICAN_REGION_SLUGS = AFRICAN_REGIONS.map((r) => r.slug) as [AfricanRegion, ...AfricanRegion[]];
export const AFRICAN_REGION_LABELS = Object.fromEntries(AFRICAN_REGIONS.map((r) => [r.slug, r.label])) as Record<AfricanRegion, string>;

type Country = { code: string; name: string; region: Exclude<AfricanRegion, "pan-african">; timezone: string };

/** The 55 African Union member states, by AU region. */
export const AFRICAN_COUNTRIES: readonly Country[] = [
  // North
  { code: "DZ", name: "Algeria", region: "north-africa", timezone: "Africa/Algiers" },
  { code: "EG", name: "Egypt", region: "north-africa", timezone: "Africa/Cairo" },
  { code: "LY", name: "Libya", region: "north-africa", timezone: "Africa/Tripoli" },
  { code: "MR", name: "Mauritania", region: "north-africa", timezone: "Africa/Nouakchott" },
  { code: "MA", name: "Morocco", region: "north-africa", timezone: "Africa/Casablanca" },
  { code: "EH", name: "Sahrawi Republic (Western Sahara)", region: "north-africa", timezone: "Africa/El_Aaiun" },
  { code: "TN", name: "Tunisia", region: "north-africa", timezone: "Africa/Tunis" },
  // West
  { code: "BJ", name: "Benin", region: "west-africa", timezone: "Africa/Porto-Novo" },
  { code: "BF", name: "Burkina Faso", region: "west-africa", timezone: "Africa/Ouagadougou" },
  { code: "CV", name: "Cabo Verde", region: "west-africa", timezone: "Atlantic/Cape_Verde" },
  { code: "CI", name: "Côte d'Ivoire", region: "west-africa", timezone: "Africa/Abidjan" },
  { code: "GM", name: "Gambia", region: "west-africa", timezone: "Africa/Banjul" },
  { code: "GH", name: "Ghana", region: "west-africa", timezone: "Africa/Accra" },
  { code: "GN", name: "Guinea", region: "west-africa", timezone: "Africa/Conakry" },
  { code: "GW", name: "Guinea-Bissau", region: "west-africa", timezone: "Africa/Bissau" },
  { code: "LR", name: "Liberia", region: "west-africa", timezone: "Africa/Monrovia" },
  { code: "ML", name: "Mali", region: "west-africa", timezone: "Africa/Bamako" },
  { code: "NE", name: "Niger", region: "west-africa", timezone: "Africa/Niamey" },
  { code: "NG", name: "Nigeria", region: "west-africa", timezone: "Africa/Lagos" },
  { code: "SN", name: "Senegal", region: "west-africa", timezone: "Africa/Dakar" },
  { code: "SL", name: "Sierra Leone", region: "west-africa", timezone: "Africa/Freetown" },
  { code: "TG", name: "Togo", region: "west-africa", timezone: "Africa/Lome" },
  // Central
  { code: "BI", name: "Burundi", region: "central-africa", timezone: "Africa/Bujumbura" },
  { code: "CM", name: "Cameroon", region: "central-africa", timezone: "Africa/Douala" },
  { code: "CF", name: "Central African Republic", region: "central-africa", timezone: "Africa/Bangui" },
  { code: "TD", name: "Chad", region: "central-africa", timezone: "Africa/Ndjamena" },
  { code: "CG", name: "Congo (Republic)", region: "central-africa", timezone: "Africa/Brazzaville" },
  { code: "CD", name: "Congo (DR)", region: "central-africa", timezone: "Africa/Kinshasa" },
  { code: "GQ", name: "Equatorial Guinea", region: "central-africa", timezone: "Africa/Malabo" },
  { code: "GA", name: "Gabon", region: "central-africa", timezone: "Africa/Libreville" },
  { code: "ST", name: "São Tomé and Príncipe", region: "central-africa", timezone: "Africa/Sao_Tome" },
  // East
  { code: "KM", name: "Comoros", region: "east-africa", timezone: "Indian/Comoro" },
  { code: "DJ", name: "Djibouti", region: "east-africa", timezone: "Africa/Djibouti" },
  { code: "ER", name: "Eritrea", region: "east-africa", timezone: "Africa/Asmara" },
  { code: "ET", name: "Ethiopia", region: "east-africa", timezone: "Africa/Addis_Ababa" },
  { code: "KE", name: "Kenya", region: "east-africa", timezone: "Africa/Nairobi" },
  { code: "MG", name: "Madagascar", region: "east-africa", timezone: "Indian/Antananarivo" },
  { code: "MU", name: "Mauritius", region: "east-africa", timezone: "Indian/Mauritius" },
  { code: "RW", name: "Rwanda", region: "east-africa", timezone: "Africa/Kigali" },
  { code: "SC", name: "Seychelles", region: "east-africa", timezone: "Indian/Mahe" },
  { code: "SO", name: "Somalia", region: "east-africa", timezone: "Africa/Mogadishu" },
  { code: "SS", name: "South Sudan", region: "east-africa", timezone: "Africa/Juba" },
  { code: "SD", name: "Sudan", region: "east-africa", timezone: "Africa/Khartoum" },
  { code: "TZ", name: "Tanzania", region: "east-africa", timezone: "Africa/Dar_es_Salaam" },
  { code: "UG", name: "Uganda", region: "east-africa", timezone: "Africa/Kampala" },
  // Southern
  { code: "AO", name: "Angola", region: "southern-africa", timezone: "Africa/Luanda" },
  { code: "BW", name: "Botswana", region: "southern-africa", timezone: "Africa/Gaborone" },
  { code: "SZ", name: "Eswatini", region: "southern-africa", timezone: "Africa/Mbabane" },
  { code: "LS", name: "Lesotho", region: "southern-africa", timezone: "Africa/Maseru" },
  { code: "MW", name: "Malawi", region: "southern-africa", timezone: "Africa/Blantyre" },
  { code: "MZ", name: "Mozambique", region: "southern-africa", timezone: "Africa/Maputo" },
  { code: "NA", name: "Namibia", region: "southern-africa", timezone: "Africa/Windhoek" },
  { code: "ZA", name: "South Africa", region: "southern-africa", timezone: "Africa/Johannesburg" },
  { code: "ZM", name: "Zambia", region: "southern-africa", timezone: "Africa/Lusaka" },
  { code: "ZW", name: "Zimbabwe", region: "southern-africa", timezone: "Africa/Harare" },
];

export const AFRICAN_COUNTRY_CODES = AFRICAN_COUNTRIES.map((c) => c.code) as [string, ...string[]];
const BY_CODE = new Map(AFRICAN_COUNTRIES.map((c) => [c.code, c]));
export const countryName = (code: string | null | undefined) => (code ? (BY_CODE.get(code)?.name ?? code) : null);

export const CONTENT_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "fr", label: "French (Français)" },
  { code: "ar", label: "Arabic (العربية)" },
  { code: "pt", label: "Portuguese (Português)" },
  { code: "sw", label: "Swahili (Kiswahili)" },
  { code: "ha", label: "Hausa" },
  { code: "yo", label: "Yoruba (Yorùbá)" },
  { code: "ig", label: "Igbo" },
  { code: "am", label: "Amharic (አማርኛ)" },
  { code: "zu", label: "Zulu (isiZulu)" },
  { code: "other", label: "Other / mixed" },
] as const satisfies readonly { code: ContentLanguage; label: string }[];

export const CONTENT_LANGUAGE_CODES = CONTENT_LANGUAGES.map((l) => l.code) as [ContentLanguage, ...ContentLanguage[]];
export const CONTENT_LANGUAGE_LABELS = Object.fromEntries(CONTENT_LANGUAGES.map((l) => [l.code, l.label])) as Record<ContentLanguage, string>;

export type GeoFields = {
  region: AfricanRegion | null;
  country_code: string | null;
  language_code: ContentLanguage | null;
  location_label: string | null;
  timezone: string | null;
};

/**
 * Normalises user-chosen geo metadata. A chosen country always decides the
 * region and timezone, so a stored combination can never be inconsistent;
 * 'pan-african' or no region stays as chosen. Everything may be null.
 */
export function resolveGeo(input: { region?: AfricanRegion | null; country_code?: string | null; language_code?: ContentLanguage | null; location_label?: string | null }): GeoFields {
  const country = input.country_code ? BY_CODE.get(input.country_code) : undefined;
  return {
    region: country ? country.region : (input.region ?? null),
    country_code: country ? country.code : null,
    language_code: input.language_code ?? null,
    location_label: input.location_label?.trim().slice(0, 120) || null,
    timezone: country ? country.timezone : null,
  };
}
