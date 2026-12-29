/**
 * Hand-corrected entity types.
 *
 * The Surveillance Watch feed classifies a company by why THEY track it, so
 * Lockheed Martin arrives as INVESTOR and General Dynamics as SURVEILLANCE. No
 * rule recovers the difference, hence a short reviewed list.
 *
 * The nightly feed sync never overwrites the type of an entity listed here.
 * `npm run fix:types` writes these values to the database.
 *
 * Not listed on purpose: Boeing HorizonX Ventures, Microsoft Accelerator London
 * and Lockheed Martin Ventures. They really are investors; what is wrong is the
 * contracts attached to them, and retyping would hide that.
 */
export const CURATED_ENTITY_TYPES: Readonly<Record<string, string>> = {
  'lockheed-martin': 'DEFENSE_PRIME',
  'northrop-grumman-corporation': 'DEFENSE_PRIME',
  'general-dynamics': 'DEFENSE_PRIME',
  'bae-systems': 'DEFENSE_PRIME',
  leidos: 'DEFENSE_PRIME',
  l3harris: 'DEFENSE_PRIME',
  anduril: 'DEFENSE_PRIME',
  'booz-allen-hamilton': 'CONSULTANCY',
  'accenture-federal-services': 'CONSULTANCY',
  'amazon-web-services': 'CLOUD_INFRA',
  'splunk-llc': 'CYBER_INTEL',
}
