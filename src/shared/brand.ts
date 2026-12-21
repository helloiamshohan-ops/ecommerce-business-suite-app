// MERQO brand constants (v0.3.0 rebrand). User-visible names changed;
// internal identifiers that existing installs/data/activation depend on
// (appId, userData directory, database filenames, fingerprint hash salts,
// encrypted-key file format tags, demo flag/env names) deliberately keep
// their legacy "zorvian" values — see docs/ARCHITECTURE.md.
export const APP_NAME = 'MERQO e-Commerce Suite';
export const APP_SHORT_NAME = 'MERQO';
export const APP_DEMO_NAME = 'MERQO Demo';
export const LICENSE_GENERATOR_NAME = 'MERQO License Generator';
/** New license keys are issued with this prefix; legacy ZORV1. still verifies. */
export const LICENSE_PREFIX = 'MERQ1';
export const LEGACY_LICENSE_PREFIX = 'ZORV1';
/** New device tokens use this prefix; legacy ZDEV1. still parses. */
export const DEVICE_TOKEN_PREFIX = 'MDEV1';
export const LEGACY_DEVICE_TOKEN_PREFIX = 'ZDEV1';
/** New internal tracking IDs; legacy ZRV- IDs remain valid/searchable. */
export const TRACKING_PREFIX = 'MRQ';
export const LEGACY_TRACKING_PREFIX = 'ZRV';
export const BACKUP_PREFIX = 'merqo-backup';
export const AUTO_BACKUP_PREFIX = 'merqo-auto-backup';
export const LEGACY_AUTO_BACKUP_PREFIX = 'zorvian-auto-backup';
